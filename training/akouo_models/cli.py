"""akouo-train: train akouo's own lip-reading and fingerspelling models."""
import argparse
import json
import os
import signal
import sys
from pathlib import Path

from . import TRAINING

NEEDS = "This needs the training add-on. From the training folder, run: uv pip install -e \".[train]\""


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="akouo-train", description=__doc__)
    p.add_argument("--data", type=Path, default=TRAINING / "data", help="where the training data is (default: training/data)")
    p.add_argument("--runs", type=Path, default=TRAINING / "runs", help="where models and the history are kept (default: training/runs)")
    sub = p.add_subparsers(dest="cmd", required=True)

    def size(s):
        s.add_argument("--size", default="tiny", choices=["tiny", "base"], help="tiny (default) for a laptop, base for graphics cards")
        s.add_argument("--use", default="open", help="open (default), or open,research for experiments that never ship; those models are kept in a folder of their own")

    for name, what in (("lips", "train the lip model, carrying on from last time"), ("spelling", "train the fingerspelling model, carrying on from last time")):
        s = sub.add_parser(name, help=what)
        s.add_argument("--minutes", type=float, help="how long to train (default: 60, unless --steps is given)")
        s.add_argument("--steps", type=int, help="or how many steps to train")
        if name == "lips":
            size(s)

    s = sub.add_parser("score", help="how much a model gets wrong on recordings it never trained on")
    s.add_argument("model", choices=["lips", "spelling"])
    s.add_argument("--which", default="best", choices=["best", "last"])
    size(s)

    s = sub.add_parser("export", help="write a model as an ONNX file an app can run")
    s.add_argument("model", choices=["lips", "spelling"])
    s.add_argument("--which", default="best", choices=["best", "last"])
    s.add_argument("--out", type=Path, help="where to write it (default: beside the model)")
    size(s)

    s = sub.add_parser("add-signs", help="add an akouo signs file (My signs, Export) to the fingerspelling data")
    s.add_argument("file", type=Path)
    s.add_argument("--name", help="whose signs they are; use the same name for the same person every time (default: the file's name)")

    s = sub.add_parser("nightly", help="one nightly run: new data, training, scoring, keep the better model")
    s.add_argument("--settings", type=Path, default=TRAINING / "nightly.toml")
    s.add_argument("--log", type=Path, help="write messages to this file and keep the last few nights' files (used by the Mac schedule)")
    s.add_argument("--now", action="store_true", help="run at any hour; the power, disk and time limits still apply")

    s = sub.add_parser("status", help="what the runs did, in plain words")
    s.add_argument("--last", type=int, default=7, help="how many runs to show (default: 7)")
    return p


def main(argv: list[str] | None = None) -> None:
    a = _parser().parse_args(argv)
    from . import history

    if a.cmd == "status":  # works without the training add-on
        print(history.status(a.runs, a.last))
        return
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")  # lets an Apple chip use the processor for anything its graphics can't do
    os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")  # idle workers sleep instead of spinning, which leaves the computer free for other programs
    try:
        import onnx, onnxruntime, pyarrow, torch  # noqa: E401, F401
    except ImportError as e:
        sys.exit(f"{NEEDS}\n({e})")
    try:
        _run(a)
    except (ValueError, RuntimeError) as e:
        sys.exit(str(e))
    except KeyboardInterrupt:
        sys.exit("Stopped. What was learned so far is saved.")


def _run(a: argparse.Namespace) -> None:
    from . import engine, hands, history, improve, limits, lips, nightly, settings, spelling
    from .export import export, file_name

    data, runs = a.data.resolve(), a.runs.resolve()
    if a.cmd == "nightly":
        if a.log:
            history.new_log(a.log)
        s = settings.read(a.settings)
        signal.signal(signal.SIGTERM, signal.default_int_handler)  # being told to end counts as Ctrl-C, so progress is saved
        sources = a.settings.resolve().parent / Path(s.sources).expanduser()
        entry = nightly.run(s, data, runs, sources, limits.Limits(s, data, runs, night_only=not a.now))
        if any("error" in part for part in (entry.get("data", {}), *entry.get("models", {}).values())):
            sys.exit(1)
        return

    if a.cmd == "add-signs":
        print(f"Added as {hands.add_signs(a.file, data / 'spelling' / 'signs', a.name)}")
        return

    name = a.cmd if a.cmd in ("lips", "spelling") else a.model
    task = lips.LipTask(a.size, a.use) if name == "lips" else spelling.SpellingTask()
    folder = runs / task.name
    if a.cmd == "export":
        source = folder / f"{a.which}.pt"
        if not source.exists():
            raise ValueError(f"There is no {a.which} model yet: {source} does not exist.")
        out = a.out or folder / file_name(a.which, task.use)
        difference = export(task, source, out)
        print(f"Wrote {out}. Its answers match the original's (largest difference {difference:.6f}).")
        return

    train, test, notes = lips.examples(data, a.use) if name == "lips" else spelling.examples(data)
    print(json.dumps(notes, indent=2))
    if a.cmd == "score":
        source = folder / f"{a.which}.pt"
        if not source.exists():
            raise ValueError(f"There is no {a.which} model yet: {source} does not exist.")
        if not test:
            raise ValueError("There are no test recordings: nobody in the data is in the test part yet.")
        got = improve.score_kinds(task, engine.load(source, task), test, most=len(test))
        if not got:
            raise ValueError("None of the test recordings could be read.")
        for kind, s in got.items():
            print(f"{100 * s.rate:.1f}% of {task.unit} wrong {history.KINDS[kind]} ({s.wrong} of {s.total}, in {s.recordings} recordings)")
        return

    if not train:
        raise ValueError(f"There are no recordings to train on in {data}. See the README for where they go.")
    minutes = a.minutes if a.minutes is not None or a.steps is not None else 60
    with limits.only_one(runs) as alone:
        if not alone:
            raise ValueError("akouo is already training in this folder. Try again when it has finished.")
        result = improve.improve(task, train, test, folder, minutes, a.steps)
        improve.export_best(task, folder)
    print(history.model_in_words(task.name, result))


if __name__ == "__main__":
    main()
