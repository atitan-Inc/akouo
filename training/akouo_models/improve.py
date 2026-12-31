"""One session for one model: train, score, and keep the new model only if it is better.

A model's folder (runs/lips-tiny, runs/spelling) holds:
  last.pt    where training carries on from next time
  best.pt    the best one so far
  best.json  its score
  best.onnx  the best one, as a file an app can run
"""
import json
import os
import shutil
import time
from pathlib import Path

from . import engine
from .engine import Stop, never
from .export import export

MOST_TEST = 400  # recordings scored each time, to keep it to a few minutes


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


def judge(task, test: list[dict], folder: Path, why_stop: Stop = never, log=print) -> dict:
    """Scores the newest model beside the best one, on the same recordings, and keeps the better.

    The best one is scored again every time because the test recordings grow as data arrives: its
    old score may be for an easier or harder set.
    """
    if not test:
        return {"not_scored": "no recordings of people it hasn't seen yet"}
    items = engine.pick(test, MOST_TEST)
    last, best = folder / "last.pt", folder / "best.pt"
    log(f"{task.title}: scoring on {len(items)} recordings it never trained on")
    model, steps = engine.model_from(last, task)
    new = engine.score(task, model, items, why_stop)
    old = engine.score(task, engine.model_from(best, task)[0], items, why_stop) if new and best.exists() else None
    if new is None or (best.exists() and old is None):
        why = why_stop()
        return {"stopped": why} if why else {"not_scored": "none of the test recordings could be read"}
    better = old is None or new.rate < old.rate
    result = {"score": round(new.rate, 4), "best_before": round(old.rate, 4) if old else None, "scored_on": new.recordings, "new_best": better}
    if better:
        copy = folder / "best.pt.new"
        shutil.copyfile(last, copy)
        os.replace(copy, best)
    kept = new if better else old
    kept_steps = steps if better else json.loads((folder / "best.json").read_text())["steps"] if (folder / "best.json").exists() else None
    (folder / "best.json").write_text(json.dumps({"score": round(kept.rate, 4), "unit": task.unit, "scored_on": kept.recordings, "steps": kept_steps,
                                                  "when": time.strftime("%Y-%m-%d %H:%M")}))
    return result


def export_best(task, folder: Path) -> bool:
    """Writes best.onnx if the best model has changed since the last time. True if it wrote one."""
    best, out = folder / "best.pt", folder / "best.onnx"
    if not best.exists() or (out.exists() and out.stat().st_mtime >= best.stat().st_mtime):
        return False
    export(task, best, out)
    return True
