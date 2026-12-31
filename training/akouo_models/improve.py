"""One session for one model: train, score, and keep the new model only if it is better.

A model's folder (runs/lips-tiny, runs/spelling) holds:
  last.pt    where training carries on from next time
  best.pt    the best one so far, with its score inside
  best.json  a copy of that score that is easy to read
  best.onnx  the best one, as a file an app can run

A lip model gets up to two scores: on people never seen in training, and on your own clips, where it
may know your face but not the sentence. The first decides which model is best whenever there is one.
"""
import json
import time
from pathlib import Path

from akouo_lips import files

from . import engine
from .engine import Stop, never
from .export import export, exported_id, file_name

MOST_TEST = 400  # recordings of each kind scored each time, to keep it to a few minutes


def improve(task, train: list[dict], test: list[dict], folder: Path, minutes: float | None = None, steps: int | None = None,
            why_stop: Stop = never, trainer=engine.train, log=print, **options) -> dict:
    """Returns what happened, ready to be written to the history."""
    if not train:
        return {"skipped": "no recordings to train on"}
    log(f"{task.title}: training on {len(train)} recordings")
    done = trainer(task, train, folder, minutes=minutes, steps=steps, why_stop=why_stop, log=log, **options)
    result = {"recordings": len(train), "steps": done.steps, "total_steps": done.total_steps, "minutes": round(done.seconds / 60, 2), "loss": done.loss}
    if done.stopped:
        return {**result, "stopped": done.stopped}
    if not done.steps:
        return {**result, "skipped": "there was no time to train"}
    return {**result, **judge(task, test, folder, why_stop, log)}


def score_kinds(task, state: dict, test: list[dict], why_stop: Stop = never, most: int = MOST_TEST) -> dict[str, engine.Score] | None:
    """{"unseen": ..., "own": ...}, with only the kinds there are recordings of. None if it was told to stop."""
    model, out = engine.model_of(state, task), {}
    for kind, own in (("unseen", False), ("own", True)):
        items = engine.pick([i for i in test if i["own"] == own], most)
        if not items:
            continue
        got = engine.score(task, model, items, why_stop)
        if got is None and why_stop():
            return None
        if got is not None:
            out[kind] = got
    return out


def judge(task, test: list[dict], folder: Path, why_stop: Stop = never, log=print) -> dict:
    """Scores the newest model beside the best one, on the same recordings, and keeps the better.

    The best one is scored again every time because the test recordings grow as data arrives: its
    old score may be for an easier or harder set.
    """
    if not test:
        return {"not_scored": "there are no test recordings yet"}
    log(f"{task.title}: scoring on recordings it never trained on")
    last, best = engine.load(folder / "last.pt", task), engine.load_or_set_aside(folder / "best.pt", task, log)
    new = score_kinds(task, last, test, why_stop)
    old = score_kinds(task, best, test, why_stop) if new and best else None
    if new is None or (new and best and old is None):
        return {"stopped": why_stop() or "it was told to"}
    if not new:
        return {"not_scored": "none of the test recordings could be read"}
    by = "unseen" if "unseen" in new else "own"
    better = not old or by not in old or new[by].rate < old[by].rate
    kept, state = (new, last) if better else (old, best)
    when = time.strftime("%Y-%m-%d %H:%M") if better else (best.get("score") or {}).get("when", "")
    record = {"score": round(kept[by].rate, 4), "by": by, "kinds": {k: {"score": round(s.rate, 4), "recordings": s.recordings} for k, s in kept.items()},
              "unit": task.unit, "steps": state["steps"], "use": state["use"], "when": when}
    if better or best.get("score") != record:
        # the score is saved inside the model's own file, in one go, so the two can never disagree
        engine.save(folder / "best.pt", {**state, "score": record})
    write_best_json(folder, record)
    return {"score": round(new[by].rate, 4), "best_before": round(old[by].rate, 4) if old and by in old else None, "by": by,
            "kinds": {k: round(s.rate, 4) for k, s in new.items()}, "scored_on": new[by].recordings, "new_best": better}


def _mark(best: Path) -> list[int]:
    s = best.stat()
    return [s.st_size, s.st_mtime_ns]


def write_best_json(folder: Path, record: dict) -> None:
    files.write(folder / "best.json", json.dumps({**record, "of": _mark(folder / "best.pt")}))


def best_record(folder: Path) -> dict | None:
    """The best model's score. best.json is only a copy: if it is damaged, or older than the model, it is made again."""
    best = folder / "best.pt"
    if not best.exists():
        return None
    try:
        record = json.loads((folder / "best.json").read_text())
        if record["of"] == _mark(best) and "score" in record:
            return record
    except (OSError, ValueError, KeyError, TypeError):
        pass
    import torch

    record = torch.load(best, map_location="cpu", weights_only=True)["score"]
    write_best_json(folder, record)
    return record


def export_best(task, folder: Path) -> bool:
    """Writes the best model's ONNX file if it isn't there yet for this model. True if it wrote one."""
    best = folder / "best.pt"
    state = engine.load_or_set_aside(best, task)
    if state is None:
        return False
    out = folder / file_name("best", state["use"])
    if out.exists() and exported_id(out) == state["id"]:
        return False
    export(task, best, out)
    return True
