"""Both models really learn, carry on from a checkpoint, and export to a file that answers the same."""
import json
import shutil
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch", reason="the training add-on is not installed")

from akouo_models import engine, history, lips, spelling
from akouo_models.cli import main
from akouo_models.improve import best_record, export_best, improve, judge

quiet = lambda *_: None  # noqa: E731


def load_model(path: Path, task):
    state = engine.load(path, task)
    return engine.model_of(state, task), state["steps"]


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
    model, steps = load_model(folder / "best.pt", task)
    items = sorted(items, key=lambda i: i["frames"])
    for item in (items[0], items[-1]):
        x, _, _ = task.batch([item], None)
        theirs = session.run(None, {"input": x.numpy()})[0]
        with torch.no_grad():
            ours = model(x)
        assert np.abs(theirs - ours.numpy()).max() < 1e-3
        assert engine.read_labels(torch.from_numpy(theirs[0])) == engine.read_labels(ours[0])
    # one recording at a time: a file that took several would need to be told how long each one is
    with pytest.raises(Exception, match="(?i)invalid.*dimension"):
        session.run(None, {"input": np.concatenate([x.numpy()] * 2)})
    # everything the app needs to know is inside the file
    about = session.get_modelmeta().custom_metadata_map
    assert json.loads(about["labels"]) == list(task.labels) and json.loads(about["labels"])[0] == "nothing" and about["blank"] == "0"
    assert (about["picture_rate"], about["use"], about["step"], about["model"]) == ("25", "open", str(steps), name)
    assert "join labels that repeat" in about["decoding"] and "label 0" in about["decoding"] and about["input_layout"].startswith("1 x pictures x")
    assert ("point 9" in about["input_preparation"] and "cut off" in about["input_preparation"]) if name == "spelling" else "88 x 88" in about["input_preparation"]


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


def scores(monkeypatch, *rates: float) -> None:
    """The next scores the scorer will give, in order."""
    left = iter(rates)
    monkeypatch.setattr(engine, "score", lambda *_: engine.Score(next(left), 1, 2, 3))


def test_the_best_is_replaced_only_by_a_better_one(quick, monkeypatch):
    task, _, test, folder = quick
    best = folder / "best.pt"
    scores(monkeypatch, 0.5, 0.6, 0.5, 0.5, 0.5, 0.4, 0.5)
    first = judge(task, test, folder, log=quiet)  # nothing to beat yet
    assert first["new_best"] and first["best_before"] is None
    kept = best.read_bytes()

    state = engine.load(folder / "last.pt", task)
    engine.save(folder / "last.pt", {**state, "steps": 99})
    worse, same = judge(task, test, folder, log=quiet), judge(task, test, folder, log=quiet)
    assert not worse["new_best"] and not same["new_best"] and best.read_bytes() == kept
    assert best_record(folder)["steps"] == 3
    better = judge(task, test, folder, log=quiet)
    assert better["new_best"] and better["best_before"] == 0.5 and engine.load(best, task)["steps"] == 99
    record = best_record(folder)
    assert (record["score"], record["by"], record["unit"], record["steps"], record["use"]) == (0.4, "unseen", "letters", 99, "open")


def test_unseen_people_and_your_own_clips_are_scored_apart(quick, monkeypatch):
    task, _, test, folder = quick
    both = [{**i, "own": n % 2 == 0} for n, i in enumerate(test)]
    # new: 50% on unseen people, 20% on your own
    scores(monkeypatch, 0.5, 0.2)
    first = judge(task, both, folder, log=quiet)
    assert first["kinds"] == {"unseen": 0.5, "own": 0.2} and (first["score"], first["by"]) == (0.5, "unseen")
    # better on your own clips but worse on unseen people: the unseen people decide
    scores(monkeypatch, 0.6, 0.1, 0.5, 0.2)
    assert not judge(task, both, folder, log=quiet)["new_best"]
    # with only your own clips to test on, they decide, and it is said
    scores(monkeypatch, 0.1, 0.2)
    only_own = judge(task, [i for i in both if i["own"]], folder, log=quiet)
    assert only_own["new_best"] and only_own["by"] == "own"
    history.add(folder.parent, {"started": "2027-01-05T02:00:00", "finished": "2027-01-05T03:00:00", "models": {"spelling": only_own}})
    folder.rename(folder.with_name("spelling"))
    said = history.status(folder.parent)
    assert "10.0% of letters wrong on your own clips" in said and "chosen by the score on your own clips" in said and "never seen in training" not in said


def test_the_score_travels_inside_the_best_model(quick, monkeypatch):
    task, _, test, folder = quick
    scores(monkeypatch, 0.5)
    judge(task, test, folder, log=quiet)
    assert engine.load(folder / "best.pt", task)["score"]["score"] == 0.5
    # a crash between the two files: best.json still tells about the model before
    engine.save(folder / "best.pt", {**engine.load(folder / "best.pt", task), "score": {**best_record(folder), "score": 0.25}})
    assert json.loads((folder / "best.json").read_text())["score"] == 0.5
    assert best_record(folder)["score"] == 0.25 == json.loads((folder / "best.json").read_text())["score"]


def test_a_damaged_checkpoint_is_set_aside_and_training_goes_on_from_the_best(quick, monkeypatch):
    task, train, test, folder = quick
    scores(monkeypatch, 0.5)
    judge(task, test, folder, log=quiet)
    engine.train(task, train, folder, steps=2, log=quiet)
    damaged = (folder / "last.pt").read_bytes()[:-5000]
    (folder / "last.pt").write_bytes(damaged)
    said = []
    again = engine.train(task, train, folder, steps=1, log=said.append)
    assert again.total_steps == 4  # the best had 3 steps
    (aside,) = folder.glob("last-damaged-*.pt")
    assert aside.read_bytes() == damaged and "last.pt is damaged" in said[0]
    # with the best damaged too, it starts afresh, and still nothing is deleted
    for name in ("last.pt", "best.pt"):
        (folder / name).write_bytes(b"")
    assert engine.train(task, train, folder, steps=1, log=quiet).total_steps == 1
    assert len(list(folder.glob("*-damaged-*.pt"))) == 3


def test_a_checkpoint_is_on_the_disk_before_it_replaces_the_old_one(quick, monkeypatch):
    task, _, _, folder = quick
    order, sync, swap = [], engine.os.fsync, engine.os.replace
    monkeypatch.setattr(engine.os, "fsync", lambda f: order.append("on disk") or sync(f))
    monkeypatch.setattr(engine.os, "replace", lambda a, b: order.append("swapped") or swap(a, b))
    engine.save(folder / "last.pt", engine.load(folder / "last.pt", task))
    assert order == ["on disk", "swapped"]


def test_research_recordings_never_reach_the_open_model(made_data: Path, tmp_path: Path, capsys):
    research, open_ = lips.LipTask("tiny", "research, open"), lips.LipTask("tiny")
    assert (research.name, research.use, open_.name) == ("lips-tiny-research", "open,research", "lips-tiny")
    base = ["--data", str(made_data), "--runs", str(tmp_path / "runs")]
    main([*base, "lips", "--steps", "1", "--use", "open,research"])
    assert [p.name for p in (tmp_path / "runs").iterdir() if p.is_dir()] == ["lips-tiny-research"]
    folder = tmp_path / "runs" / "lips-tiny-research"
    assert engine.load(folder / "last.pt", research)["use"] == "open,research" == best_record(folder)["use"]

    # the file says what it is, in its name and inside
    import onnxruntime

    assert [p.name for p in folder.glob("*.onnx")] == ["best-research-only.onnx"]
    assert onnxruntime.InferenceSession(str(folder / "best-research-only.onnx")).get_modelmeta().custom_metadata_map["use"].startswith("research only")
    with pytest.raises(SystemExit, match="must have research-only in it"):
        main([*base, "export", "lips", "--use", "open,research", "--out", str(tmp_path / "model.onnx")])

    # copied to where the open model lives, it is refused
    shutil.copytree(folder, tmp_path / "runs" / "lips-tiny")
    for command in (["lips", "--steps", "1"], ["score", "lips"], ["export", "lips"]):
        with pytest.raises(SystemExit, match="for research only"):
            main([*base, *command])
    state = engine.load(folder / "last.pt", research)
    del state["use"]
    engine.save(tmp_path / "runs" / "lips-tiny" / "last.pt", {**state, "name": "lips-tiny"})
    with pytest.raises(ValueError, match="doesn't say which data"):
        engine.load(tmp_path / "runs" / "lips-tiny" / "last.pt", open_)
    capsys.readouterr()
    main([*base, "status"])
    assert "Lip model (tiny, research only), best so far" in capsys.readouterr().out


def test_with_nothing_to_test_on_nothing_becomes_the_best(quick):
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
