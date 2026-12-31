"""Trains and scores a model. The same code serves both models.

Training uses CTC: the model is told which sounds (or letters) happen in a recording and in what
order, but not when. It works out the timing itself.

A `Task` (see lips.py and spelling.py) says what is being learned: `name`, `size`, `use` (the licence
classes it may learn from), `labels` (label 0 is "nothing"), `build()`, `batch(items, rng)` and `most_pictures`, how many pictures to look at in
one step. An item is a dict with at least `id`, `frames` and `target` (label numbers).
"""
import hashlib
import os
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from akouo_lips.text import edit_distance

Stop = Callable[[], str | None]  # why to stop right now, in plain words, or None to go on


def never() -> str | None:
    return None


def device() -> torch.device:
    """The fastest thing this computer has: an NVIDIA card, an Apple chip's graphics, or the processor."""
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("mps" if torch.backends.mps.is_available() else "cpu")


def pictures_needed(target: list[int]) -> int:
    """CTC needs a picture per label, and one more between two that are the same."""
    return len(target) + sum(a == b for a, b in zip(target, target[1:]))


# ---- checkpoints -------------------------------------------------------------------------------

class Damaged(RuntimeError):
    """A checkpoint that can't be read, for example because the disk was full when it was written."""


def save(path: Path, state: dict) -> None:
    """Writes beside the old file, makes sure it is on the disk, then swaps. There is never half a checkpoint."""
    path.parent.mkdir(parents=True, exist_ok=True)
    new = path.with_name(path.name + ".new")
    with new.open("wb") as f:
        torch.save(state, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(new, path)


def research(use: str) -> bool:
    """Whether a model with this `use` learned from anything a paid product may not use."""
    return set(use.split(",")) != {"open"}


def load(path: Path, task) -> dict:
    """The checkpoint, if it is one of this task's. Raises Damaged if it can't be read, ValueError if it may not be used."""
    try:
        state = torch.load(path, map_location="cpu", weights_only=True)
        state["name"], state["size"], state["labels"], state["steps"], state["model"], state["learner"]
    except OSError:
        raise
    except Exception as e:  # torch reports damage in many different ways
        raise Damaged(f"{path} is damaged") from e
    use = state.get("use")
    if use is None:
        raise ValueError(f"{path} doesn't say which data it learned from, so it can't be used. Move it away, or give another --runs folder.")
    if not set(use.split(",")) <= set(task.use.split(",")):
        raise ValueError(f"{path} learned from data that this run may not use ({use}; this run allows {task.use}). It is for research only.")
    if (state["name"], state["size"], state["labels"]) != (task.name, task.size, list(task.labels)):
        raise ValueError(f"{path} holds a different model ({state['name']}, {state['size']}), so it can't be used here. Give another --runs folder.")
    return state


def set_aside(path: Path, log=print) -> None:
    """Renames a damaged checkpoint, so it is out of the way but never lost."""
    kept = path.with_name(f"{path.stem}-damaged-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}{path.suffix}")
    os.replace(path, kept)
    log(f"  {path.name} is damaged. It is kept as {kept.name}.")


def load_or_set_aside(path: Path, task, log=print) -> dict | None:
    """The checkpoint, or None if there is none or it was damaged."""
    if not path.exists():
        return None
    try:
        return load(path, task)
    except Damaged:
        set_aside(path, log)
        return None


def newest(folder: Path, task, log=print) -> dict | None:
    """Where training carries on from: last.pt, or best.pt if that is gone or damaged, or None to start afresh."""
    state = load_or_set_aside(folder / "last.pt", task, log)
    if state is None:
        state = load_or_set_aside(folder / "best.pt", task, log)
        if state:
            log("  starting again from the best model")
    return state


def model_of(state: dict, task) -> torch.nn.Module:
    """The saved model, ready to read with."""
    model = task.build()
    model.load_state_dict(state["model"])
    return model.eval()


# ---- training ----------------------------------------------------------------------------------

def groups(items: list[dict], most_pictures: int, rng: np.random.Generator) -> Iterator[list[dict]]:
    """Endless groups of recordings of similar length, in a new order each time round."""
    while True:
        order = rng.permutation(len(items))
        made: list[list[dict]] = []
        for start in range(0, len(order), 256):
            group: list[dict] = []
            for i in sorted(order[start : start + 256], key=lambda i: items[i]["frames"]):
                if group and (len(group) + 1) * items[i]["frames"] > most_pictures:
                    made.append(group)
                    group = []
                group.append(items[i])
            made.append(group)
        for i in rng.permutation(len(made)):
            yield made[i]


def _learning_rate(step: int, top: float, warmup: int) -> float:
    """Climbs gently, holds, then falls slowly. Depends only on the total steps, so nights join up."""
    return top * min(1.0, (step + 1) / warmup) * min(1.0, (20_000 / (step + 1)) ** 0.5)


@dataclass
class Trained:
    steps: int  # in this session
    total_steps: int  # since the model began
    seconds: float
    loss: float | None  # how far off it was at the end; lower is better
    stopped: str | None  # why it ended early, if it did


def train(task, items: list[dict], folder: Path, minutes: float | None = None, steps: int | None = None, why_stop: Stop = never,
          top_rate: float = 5e-4, warmup: int = 300, save_every_s: float = 600, log=print, clock=time.monotonic) -> Trained:
    """Trains for `minutes` or `steps`, whichever ends first, carrying on from folder/last.pt."""
    if minutes is None and steps is None:
        raise ValueError("Say how long to train: a number of minutes or of steps.")
    if not items:
        raise ValueError("There are no recordings to train on.")
    began = clock()
    dev = device()
    state = newest(folder, task, log)
    before = state["steps"] if state else 0
    torch.manual_seed(before)
    model = task.build().to(dev)
    learner = torch.optim.AdamW(model.parameters(), lr=top_rate, weight_decay=0.01)
    if state:
        model.load_state_dict(state["model"])
        learner.load_state_dict(state["learner"])
        log(f"  carrying on from step {before}")

    # what the model has ever learned from: what it had seen before, and what this run allows
    use = ",".join(sorted({*task.use.split(","), *(state["use"].split(",") if state else [])}))

    def keep() -> None:
        save(folder / "last.pt", {"name": task.name, "size": task.size, "labels": list(task.labels), "steps": before + done, "use": use, "id": uuid.uuid4().hex,
                    "model": model.state_dict(), "learner": learner.state_dict()})

    rng = np.random.default_rng(before)
    done, unread, loss_now, stopped = 0, 0, None, None
    saved = told = clock()
    model.train()
    try:
        for group in groups(items, task.most_pictures, rng):
            if (steps is not None and done >= steps) or (minutes is not None and clock() - began >= minutes * 60):
                break
            stopped = why_stop()
            if stopped:
                break
            batch = task.batch(group, rng)
            if batch is None:
                unread += len(group)
                if unread >= len(items):  # a whole round and not one could be read
                    raise RuntimeError("None of the training recordings could be read.")
                continue
            unread = 0
            x, lengths, targets = batch
            for g in learner.param_groups:
                g["lr"] = _learning_rate(before + done, top_rate, warmup)
            guess = model(x.to(dev), lengths.to(dev))
            # the CTC sum runs on the processor: Apple's graphics can't do it
            loss = F.ctc_loss(guess.float().cpu().transpose(0, 1), torch.tensor([n for t in targets for n in t]), lengths,
                              torch.tensor([len(t) for t in targets]), zero_infinity=True)
            learner.zero_grad(set_to_none=True)
            loss.backward()
            size = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            if torch.isfinite(size):  # one bad recording must not ruin the model
                learner.step()
                now = float(loss.detach())
                loss_now = now if loss_now is None else 0.95 * loss_now + 0.05 * now
            done += 1
            if clock() - told >= 60 and loss_now is not None:
                told = clock()
                log(f"  step {before + done}: off by {loss_now:.2f} (lower is better)")
            if clock() - saved >= save_every_s:
                saved = clock()
                keep()
    finally:  # also when it is ended by hand: what was learned is kept
        if done:
            keep()
    return Trained(done, before + done, round(clock() - began, 1), None if loss_now is None else round(loss_now, 3), stopped)


# ---- scoring -----------------------------------------------------------------------------------

def read_labels(guess: torch.Tensor) -> list[int]:
    """The labels in one recording: the likeliest at each picture, repeats joined, "nothing" dropped."""
    best = guess.argmax(-1).tolist()
    return [n for n, before in zip(best, [0, *best]) if n != before and n != 0]


@dataclass
class Score:
    rate: float  # wrong labels as a share of the true ones; above 1 is possible when it invents many
    wrong: int
    total: int
    recordings: int


def pick(items: list[dict], most: int) -> list[dict]:
    """At most `most` recordings to score on: always the same ones while the data stays the same."""
    return sorted(items, key=lambda i: hashlib.sha1(i["id"].encode()).hexdigest())[:most]


@torch.no_grad()
def score(task, model: torch.nn.Module, items: list[dict], why_stop: Stop = never) -> Score | None:
    """How many labels the model gets wrong. None if it was told to stop, or nothing could be read."""
    dev = device()
    model = model.to(dev).eval()
    wrong = total = read = 0
    items = sorted(items, key=lambda i: i["frames"])
    for start in range(0, len(items), 8):
        if why_stop():
            return None
        batch = task.batch(items[start : start + 8], None)
        if batch is None:
            continue
        x, lengths, targets = batch
        guesses = model(x.to(dev), lengths.to(dev)).cpu()
        for guess, n, target in zip(guesses, lengths.tolist(), targets):
            wrong += edit_distance(target, read_labels(guess[:n]))
            total += len(target)
            read += 1
    return Score(wrong / total, wrong, total, read) if total else None
