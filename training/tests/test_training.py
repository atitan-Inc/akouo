"""Both models really learn, carry on from a checkpoint, and export to a file that answers the same."""
import json
import shutil
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch", reason="the training add-on is not installed")

from akouo_models import engine, lips, spelling
from akouo_models.cli import main
from akouo_models.improve import export_best, improve, judge

quiet = lambda *_: None  # noqa: E731


def small(task, most_pictures: int):
    task.most_pictures = most_pictures  # small steps, so the tests are quick on a plain processor
    return task


@pytest.mark.parametrize("name", ["lips-tiny", "spelling"])
def test_the_model_learns(name: str, trained):
    """The error on people the model never trained on falls far below where it started."""
    before, after = trained[1][name]
    assert before > 0.9 and after < 0.4


@pytest.mark.parametrize("name", ["lips-tiny", "spelling"])
def test_the_exported_file_answers_like_the_trained_model(name: str, made_data: Path, trained, tmp_path: Path):
    """On real recordings of two different lengths, not only on the samples `export` itself checks."""
    import onnxruntime

    task = lips.LipTask("tiny") if name == "lips-tiny" else spelling.SpellingTask()
    items = (lips if name == "lips-tiny" else spelling).examples(made_data)[1]
    folder = tmp_path / name
    shutil.copytree(trained[0] / name, folder)
    assert export_best(task, folder) and not export_best(task, folder)  # the second time there is nothing new
    session = onnxruntime.InferenceSession(str(folder / "best.onnx"))
    model, steps = engine.model_from(folder / "best.pt", task)
    items = sorted(items, key=lambda i: i["frames"])
    for item in (items[0], items[-1]):
        x, _, _ = task.batch([item], None)
        theirs = session.run(None, {"input": x.numpy()})[0]
        with torch.no_grad():
            ours = model(x)
        assert np.abs(theirs - ours.numpy()).max() < 1e-3
        assert engine.read_labels(torch.from_numpy(theirs[0])) == engine.read_labels(ours[0])
    about = session.get_modelmeta().custom_metadata_map
    assert json.loads(about["labels"]) == list(task.labels) and about["steps"] == str(steps)


@pytest.fixture()
def quick(made_data: Path, tmp_path: Path):
    """The fingerspelling model after 3 steps: (task, recordings to train on, to test on, folder)."""
    train, test, _ = spelling.examples(made_data, log=quiet)
    task = small(spelling.SpellingTask(), 300)
    engine.train(task, train, tmp_path / "m", steps=3, log=quiet)
    return task, train, test, tmp_path / "m"


def test_training_carries_on_from_the_checkpoint(quick):
    task, train, _, folder = quick
    first = engine.load(folder / "last.pt", task)
    said = []
    again = engine.train(task, train, folder, steps=2, log=said.append)
    second = engine.load(folder / "last.pt", task)
    assert (first["steps"], again.steps, again.total_steps, second["steps"]) == (3, 2, 5, 5) and "carrying on from step 3" in said[0]
    # the learner's own memory carried on as well
    assert first["learner"]["state"][0]["step"] == 3 and second["learner"]["state"][0]["step"] == 5
    # with no steps to do, what is saved is exactly what was loaded
    engine.train(task, train, folder, steps=0, log=quiet)
    third = engine.load(folder / "last.pt", task)
    assert all(torch.equal(second["model"][k], third["model"][k]) for k in second["model"])


def test_training_stops_on_time_and_when_told_to(quick):
    task, train, _, folder = quick
    ticks = iter(range(0, 100_000, 10))  # every look at the clock is 10 seconds later
    timed = engine.train(task, train, folder, minutes=2, log=quiet, clock=lambda: next(ticks))
    assert 1 <= timed.steps < 12 and timed.stopped is None
    answers = iter([None, None, "the computer is on battery"])
    told = engine.train(task, train, folder, steps=50, why_stop=lambda: next(answers), log=quiet)
    assert told.steps == 2 and told.stopped == "the computer is on battery"
    assert engine.load(folder / "last.pt", task)["steps"] == told.total_steps  # what was learned is saved


def test_stopping_by_hand_keeps_what_was_learned(quick):
    task, train, _, folder = quick
    calls = []

    def ctrl_c():
        calls.append(1)
        if len(calls) == 3:
            raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        engine.train(task, train, folder, steps=50, why_stop=ctrl_c, log=quiet)
    assert engine.load(folder / "last.pt", task)["steps"] == 5


def test_a_checkpoint_of_another_model_is_refused(quick):
    folder = quick[3]
    with pytest.raises(ValueError, match="different model"):
        engine.load(folder / "last.pt", lips.LipTask("tiny"))


def test_recordings_that_cannot_be_read_end_training_with_a_reason(tmp_path: Path):
    items = [{"id": str(i), "file": tmp_path / "gone.mp4", "frames": 10, "target": [1]} for i in range(3)]
    with pytest.raises(RuntimeError, match="could be read"):
        engine.train(lips.LipTask("tiny"), items, tmp_path / "m", steps=5, log=quiet)


def test_the_best_is_replaced_only_by_a_better_one(quick, monkeypatch):
    task, _, test, folder = quick
    best = folder / "best.pt"
    scores = iter([0.5, 0.6, 0.5, 0.5, 0.5, 0.4, 0.5])
    monkeypatch.setattr(engine, "score", lambda *_: engine.Score(next(scores), 1, 2, 3))
    first = judge(task, test, folder, log=quiet)  # nothing to beat yet
    assert first["new_best"] and first["best_before"] is None
    kept = best.read_bytes()

    state = engine.load(folder / "last.pt", task)
    engine.save(folder / "last.pt", {**state, "steps": 99})
    worse, same = judge(task, test, folder, log=quiet), judge(task, test, folder, log=quiet)
    assert not worse["new_best"] and not same["new_best"] and best.read_bytes() == kept
    assert json.loads((folder / "best.json").read_text())["steps"] == 3
    better = judge(task, test, folder, log=quiet)
    assert better["new_best"] and better["best_before"] == 0.5 and engine.load(best, task)["steps"] == 99
    assert json.loads((folder / "best.json").read_text()) | {"when": ""} == {"score": 0.4, "unit": "letters", "scored_on": 3, "steps": 99, "when": ""}


def test_with_nobody_new_to_test_on_nothing_becomes_the_best(quick):
    task, train, _, folder = quick
    result = improve(task, train, [], folder, steps=1, log=quiet)
    assert "not_scored" in result and not (folder / "best.pt").exists()


def test_the_commands(made_data: Path, tmp_path: Path, capsys):
    base = ["--data", str(made_data), "--runs", str(tmp_path / "runs")]
    with pytest.raises(SystemExit, match="no best model yet"):
        main([*base, "score", "spelling"])
    main([*base, "status"])
    assert "No model has been trained yet" in capsys.readouterr().out
    main([*base, "spelling", "--steps", "2"])
    assert "best so far" in capsys.readouterr().out
    main([*base, "score", "spelling"])
    assert "of letters wrong" in capsys.readouterr().out
    main([*base, "export", "spelling", "--which", "last", "--out", str(tmp_path / "x.onnx")])
    assert (tmp_path / "x.onnx").stat().st_size > 1e6
    main([*base, "status"])
    assert "Fingerspelling model, best so far" in capsys.readouterr().out
    main([*base, "lips", "--steps", "1"])
    main([*base, "export", "lips"])
    assert (tmp_path / "runs" / "lips-tiny" / "best.onnx").exists()
    with pytest.raises(SystemExit, match="no recordings to train on"):
        main(["--data", str(tmp_path / "empty"), "--runs", str(tmp_path / "runs"), "lips", "--steps", "1"])
