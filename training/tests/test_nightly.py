"""Whole nightly runs on made-up data, what they write down, and the Mac schedule."""
import json
import plistlib
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

torch = pytest.importorskip("torch", reason="the training add-on is not installed")

from akouo_models import engine, history, lips, nightly, spelling
from akouo_models.cli import main
from akouo_models.limits import only_one
from akouo_models.settings import Settings
from test_nightly_limits import limits

HERE = Path(__file__).parents[1]
TASKS = {"lips-tiny": lips.LipTask("tiny"), "spelling": spelling.SpellingTask()}
quiet = lambda *_: None  # noqa: E731


def three_steps(task, items, folder, **more):
    """The real training, but three small steps instead of an hour."""
    task.most_pictures = 200
    return engine.train(task, items, folder, **{**more, "minutes": None, "steps": 3})


def three_steps_then_ruined(task, items, folder, **more):
    done = three_steps(task, items, folder, **more)
    state = engine.load(folder / "last.pt", task)
    engine.save(folder / "last.pt", {**state, "model": {k: v * 0 for k, v in state["model"].items()}})
    return done


@pytest.fixture()
def place(made_data: Path, trained, tmp_path: Path) -> tuple[Path, Path]:
    """(data, runs), as they are after some earlier nights of training that nobody has scored yet."""
    data, runs = tmp_path / "data", tmp_path / "runs"
    shutil.copytree(made_data, data)
    for name in TASKS:
        (runs / name).mkdir(parents=True)
        shutil.copyfile(trained[0] / name / "last.pt", runs / name / "last.pt")
    return data, runs


def test_two_nights_the_second_one_worse(place, trained):
    data, runs = place
    sources = data.parent / "sources.toml"
    sources.touch()
    asked = []

    def take_in(data, sources, hours, limits, minutes, log):
        asked.append((hours, minutes))
        return {"videos": 2, "video_hours": 0.9, "clips": 40, "clip_hours": 0.2, "problems": 0}

    before = {n: engine.load(runs / n / "last.pt", t)["steps"] for n, t in TASKS.items()}
    first = nightly.run(Settings(), data, runs, sources, limits(), take_in, three_steps, log=quiet)
    best = {n: (runs / n / "best.pt").read_bytes() for n in TASKS}
    exported = {n: (runs / n / "best.onnx").read_bytes() for n in TASKS}
    second = nightly.run(Settings(), data, runs, sources, limits(), take_in, three_steps_then_ruined, log=quiet)

    assert asked == [(1, 90), (1, 90)]
    for n, task in TASKS.items():
        a, b = first["models"][n], second["models"][n]
        # each night carried on from the one before
        assert (a["total_steps"], b["total_steps"]) == (before[n] + 3, before[n] + 6)
        assert engine.load(runs / n / "last.pt", task)["steps"] == before[n] + 6
        # the good night's model is the best; the ruined one did not replace it
        assert a["new_best"] and a["score"] < 0.6 and a["best_before"] is None
        assert not b["new_best"] and b["score"] > a["score"] and b["best_before"] == a["score"]
        assert (runs / n / "best.pt").read_bytes() == best[n] and (runs / n / "best.onnx").read_bytes() == exported[n]
        assert json.loads((runs / n / "best.json").read_text())["score"] == a["score"]

    lines = (runs / "history.jsonl").read_text().splitlines()
    assert len(lines) == 2 and [json.loads(line) for line in lines] == [first, second]
    said = history.status(runs)
    assert "so the best was kept" in said and "it is the best so far" in said and "2 videos (0.9 hours) gave 40 clips" in said
    assert "Lip model (tiny), best so far" in said and "letters wrong" in said


def test_the_command_runs_a_night_with_nothing_pretended(made_data: Path, tmp_path: Path, capsys):
    data, runs = tmp_path / "data", tmp_path / "runs"
    shutil.copytree(made_data, data)
    (tmp_path / "nightly.toml").write_text("train_minutes = 0.03\nmin_free_gb = 0\n")
    main(["--data", str(data), "--runs", str(runs), "nightly", "--now", "--settings", str(tmp_path / "nightly.toml")])
    (entry,) = history.read(runs)
    assert entry["data"] == {"skipped": "there is no sources.toml"}
    assert all(m["steps"] >= 1 and m["new_best"] for m in entry["models"].values())
    assert all((runs / n / "best.onnx").exists() for n in TASKS)
    capsys.readouterr()
    main(["--runs", str(runs), "status"])
    assert "none taken, because there is no sources.toml" in capsys.readouterr().out


@pytest.mark.parametrize("change, says", [({"mains": False}, "on battery"), ({"free": 1}, "disk is free"), ({"at": (2027, 1, 5, 12, 0)}, "not between 02:00 and 07:00")])
def test_a_night_that_may_not_start_only_writes_down_why(tmp_path: Path, change: dict, says: str):
    def never(*_, **__):
        raise AssertionError("nothing may start")

    entry = nightly.run(Settings(), tmp_path / "data", tmp_path / "runs", tmp_path / "sources.toml", limits(**change), never, never, log=quiet)
    assert says in entry["not_run"] and "models" not in entry and "did not run" in history.status(tmp_path / "runs")


def test_a_night_does_not_start_while_another_is_training(tmp_path: Path):
    with only_one(tmp_path / "runs"):
        entry = nightly.run(Settings(), tmp_path / "data", tmp_path / "runs", tmp_path / "s", limits(), None, None, log=quiet)
    assert entry["not_run"] == "akouo is already training"


def test_unplugging_halfway_stops_the_night_and_keeps_what_was_learned(place):
    data, runs = place
    night = limits(check_every_s=0)

    def unplugged_after_two_steps(task, items, folder, why_stop, **more):
        calls = []

        def check():
            calls.append(1)
            night.fake.mains = len(calls) < 3
            return why_stop()

        return three_steps(task, items, folder, why_stop=check, **more)

    entry = nightly.run(Settings(new_video_hours=0), data, runs, data / "none", night, None, unplugged_after_two_steps, log=quiet)
    lip, spell = entry["models"]["lips-tiny"], entry["models"]["spelling"]
    assert lip["steps"] == 2 and lip["stopped"] == "the computer is on battery" and "score" not in lip
    assert spell == {"skipped": "the computer is on battery"} and "data" not in entry
    assert engine.load(runs / "lips-tiny" / "last.pt", TASKS["lips-tiny"])["steps"] == lip["total_steps"]


def test_a_step_that_fails_is_written_down_and_the_rest_goes_on(place):
    data, runs = place
    (data.parent / "sources.toml").touch()
    (runs / "lips-tiny" / "last.pt").write_bytes(b"damaged")

    def no_internet(*_, **__):
        raise RuntimeError("no internet")

    entry = nightly.run(Settings(), data, runs, data.parent / "sources.toml", limits(), no_internet, three_steps, log=quiet)
    assert entry["data"] == {"error": "no internet"} and entry["models"]["lips-tiny"]["error"] and entry["models"]["spelling"]["new_best"]


def test_with_no_data_it_says_so(tmp_path: Path):
    entry = nightly.run(Settings(), tmp_path / "data", tmp_path / "runs", tmp_path / "sources.toml", limits(), None, log=quiet)
    assert {m["skipped"] for m in entry["models"].values()} == {"no recordings to train on"}


def test_ending_it_by_hand_is_written_down(place):
    data, runs = place

    def ctrl_c(*_, **__):
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        nightly.run(Settings(), data, runs, data / "none", limits(), None, ctrl_c, log=quiet)
    assert "stopped by hand" in history.status(runs)


def test_the_system_ending_it_saves_the_model_and_writes_it_down(made_data: Path, tmp_path: Path):
    """The real program, told to end the way launchd does it, in the middle of training."""
    (tmp_path / "nightly.toml").write_text("train_minutes = 10\nmin_free_gb = 0\nnew_video_hours = 0\n")
    command = [sys.executable, "-u", "-m", "akouo_models.cli", "--data", str(made_data), "--runs", str(tmp_path / "runs"), "nightly", "--now", "--settings", str(tmp_path / "nightly.toml")]
    work = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert "training on" in work.stdout.readline()
    time.sleep(4)
    work.terminate()
    _, said = work.communicate(timeout=30)
    assert work.returncode == 1 and "What was learned so far is saved" in said
    assert engine.load(tmp_path / "runs" / "lips-tiny" / "last.pt", TASKS["lips-tiny"])["steps"] >= 1
    assert "stopped by hand" in history.status(tmp_path / "runs")


def test_a_history_line_cut_short_by_a_crash_is_passed_over(tmp_path: Path):
    history.add(tmp_path, {"started": "2027-01-05T02:00:00", "not_run": "the computer is on battery", "finished": "2027-01-05T02:00:00"})
    with (tmp_path / "history.jsonl").open("a") as f:
        f.write('{"started": "2027-')
    assert "5 January 2027, 02:00: did not run, because the computer is on battery." in history.status(tmp_path)


def test_no_ai_service_is_ever_used():
    code = "\n".join(p.read_text() for p in [*(HERE / "akouo_models").glob("*.py"), *(HERE / "scripts").iterdir()]).lower()
    assert not re.search(r"claude|anthropic|openai|api[_ ]key|requests|urllib|http\.client", code)


def test_the_mac_schedule(tmp_path: Path):
    """The installer's own output, read back the way a Mac would read it."""
    script = HERE / "scripts" / "install-nightly-mac.sh"
    (tmp_path / "nightly.toml").write_text("start_hour = 3\n")
    env = {"PATH": "/usr/bin:/bin:/usr/local/bin", "HOME": str(tmp_path), "AKOUO_NIGHTLY_SETTINGS": str(tmp_path / "nightly.toml")}
    made = subprocess.run([str(script), "--print"], capture_output=True, env=env, check=True).stdout
    p = plistlib.loads(made)
    assert p["Label"] == "ai.akouo.training" and p["StartCalendarInterval"] == {"Hour": 3, "Minute": 0} and p["RunAtLoad"] is False
    assert p["Nice"] == 10 and p["LowPriorityIO"] is True
    command = p["ProgramArguments"]
    assert command[:5] == ["/usr/bin/caffeinate", "-i", "/usr/bin/nice", "-n", "10"] and Path(command[5]).exists()
    assert command[6:8] == ["-m", "akouo_models.cli"] and command[-3:] == ["nightly", "--settings", str(tmp_path / "nightly.toml")]
    assert p["StandardOutPath"] == p["StandardErrorPath"] == str(HERE / "runs" / "nightly.log")
    assert "/opt/homebrew/bin" in p["EnvironmentVariables"]["PATH"].split(":") and p["WorkingDirectory"] == str(HERE)
    # the command it names is one akouo-train understands
    shown = subprocess.run([*command[5:], "--help"], capture_output=True, text=True, cwd=HERE)
    assert shown.returncode == 0 and "--settings" in shown.stdout

    (tmp_path / "nightly.toml").write_text("start_hour = 30\n")
    bad = subprocess.run([str(script), "--print"], capture_output=True, text=True, env=env)
    assert bad.returncode != 0 and "hours from 0 to 23" in bad.stderr and not bad.stdout
