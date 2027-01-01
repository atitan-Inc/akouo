"""The nightly run: take in new video, train, score, keep the better model, write it all down.

It is an ordinary program. It uses no AI service and no account, and starts nothing that does.
"""
from datetime import datetime
from pathlib import Path

from . import history, lips, newdata, spelling
from .engine import train as train_model
from .improve import export_best, improve
from .limits import Limits, keep_awake, only_one
from .settings import Settings


def _problem(e: Exception) -> str:
    return " ".join(str(e).split())[:300] or type(e).__name__


def run(settings: Settings, data: Path, runs: Path, sources: Path, limits: Limits, take_in=newdata.run_separately, trainer=train_model,
        now=datetime.now, awake=keep_awake, log=print) -> dict:
    """One night. Returns what was added to the history.

    A step that fails is written down and the next step still runs.
    """
    entry: dict = {"started": now().isoformat(timespec="seconds")}

    def done(**more) -> dict:
        entry.update(more, finished=now().isoformat(timespec="seconds"))
        history.add(runs, entry)
        log(history.in_words(entry))
        return entry

    with only_one(runs) as alone:
        why = limits.why_not_start() if alone else "akouo is already training"
        if why:
            return done(not_run=why)

        awake()
        try:
            _steps(entry, settings, data, runs, sources, limits, take_in, trainer, log)
        except KeyboardInterrupt:
            done(ended="it was stopped by hand or by the system")
            raise
        return done()


def _steps(entry: dict, settings: Settings, data: Path, runs: Path, sources: Path, limits: Limits, take_in, trainer, log) -> None:
    if settings.new_video_hours > 0:
        if not sources.exists():
            entry["data"] = {"skipped": f"there is no {sources.name}"}
        else:
            log("Taking in new video")
            try:
                entry["data"] = take_in(data, sources, settings.new_video_hours, limits, settings.new_video_minutes, log=log)
            except Exception as e:
                entry["data"] = {"error": _problem(e)}

    models = entry["models"] = {}
    jobs = [(lips.LipTask(settings.lip_size), lambda: lips.examples(data)),
            (spelling.SpellingTask(), lambda: spelling.examples(data, why_stop=limits.why_stop, log=log))]
    for n, (task, examples) in enumerate(jobs):
        why = limits.why_stop()
        if why:
            models[task.name] = {"skipped": why}
            continue
        folder = runs / task.name
        try:
            train, test, notes = examples()
            result = improve(task, train, test, folder, minutes=limits.training_minutes(len(jobs) - n), why_stop=limits.why_stop, trainer=trainer, log=log)
            models[task.name] = {**result, "left_out": notes["left_out"]}
            export_best(task, folder)
        except Exception as e:
            models[task.name] = {**models.get(task.name, {}), "error": _problem(e)}
