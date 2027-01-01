"""Every limit that keeps the nightly run out of the way, tried with made-up power, disk and clocks."""
import os
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("torch", reason="the training add-on is not installed")

from akouo_models import settings
from akouo_models.limits import Limits, free_gb, keep_awake, on_mains, only_one, used_gb
from akouo_models.settings import Settings

HERE = Path(__file__).parents[1]


class Clock:
    def __init__(self, *when: int):
        self.when = datetime(*when)

    def __call__(self) -> datetime:
        return self.when


def limits(s: Settings = Settings(), at=(2027, 1, 5, 2, 0), mains=True, free=100.0, used=1.0, **more) -> Limits:
    """All well, unless told otherwise. Values can be changed later through `.fake`."""
    fake = SimpleNamespace(mains=mains, free=free, used=used, tick=0.0, clock=Clock(*at))
    made = Limits(s, Path("/data"), Path("/runs"), mains=lambda: fake.mains, free=lambda _: fake.free, used=lambda *_: fake.used, now=fake.clock, tick=lambda: fake.tick, **more)
    made.fake = fake
    return made


def test_it_starts_when_all_is_well():
    assert limits().why_not_start() is None and limits().why_stop() is None


def test_it_does_not_start_on_battery_unless_allowed():
    assert limits(mains=False).why_not_start() == "the computer is on battery"
    assert limits(Settings(on_battery=True), mains=False).why_not_start() is None


def test_it_does_not_start_when_the_disk_is_nearly_full():
    assert limits(free=19.9).why_not_start() == "less than 20 GB of disk is free"
    assert limits(Settings(min_free_gb=5), free=19.9).why_not_start() is None


@pytest.mark.parametrize("start, finish, hour, runs", [(2, 7, 2, True), (2, 7, 6, True), (2, 7, 7, False), (2, 7, 9, False), (2, 7, 1, False),
                                                      (22, 5, 23, True), (22, 5, 3, True), (22, 5, 5, False), (22, 5, 12, False)])
def test_it_runs_only_at_night_even_if_the_laptop_wakes_late(start: int, finish: int, hour: int, runs: bool):
    s = Settings(start_hour=start, finish_hour=finish)
    assert (limits(s, at=(2027, 1, 5, hour, 30)).why_not_start() is None) == runs
    assert limits(s, at=(2027, 1, 5, hour, 30), night_only=False).why_not_start() is None


def test_it_stops_at_the_finish_hour():
    night = limits(at=(2027, 1, 5, 2, 0))
    night.fake.clock.when = datetime(2027, 1, 5, 6, 59)
    assert night.why_stop() is None
    night.fake.clock.when = datetime(2027, 1, 5, 7, 0)
    night.fake.tick = 60
    assert night.why_stop() == "it is past 07:00"
    late = limits(Settings(start_hour=22, finish_hour=5), at=(2027, 1, 5, 23, 0))  # finishes tomorrow
    late.fake.clock.when = datetime(2027, 1, 6, 4, 59)
    assert late.why_stop() is None


def test_it_stops_when_unplugged_or_when_the_disk_fills_up():
    night = limits(check_every_s=20)
    assert night.why_stop() is None
    night.fake.mains = False
    night.fake.tick = 19  # looked less than 20 seconds ago: the last answer still counts
    assert night.why_stop() is None
    night.fake.tick = 20
    assert night.why_stop() == "the computer is on battery"
    night.fake.mains, night.fake.free = True, 1
    assert night.why_stop() == "less than 20 GB of disk is free"


def test_the_most_disk_to_use():
    assert limits(used=49).no_room() is None and limits(used=49).room_gb() == 1
    assert limits(used=51).no_room() == "the files akouo made have reached their limit of 50 GB"


def test_recordings_you_put_there_do_not_count_against_the_disk_limit(tmp_path: Path):
    """Real files: 3 MB of source recordings under a limit of 2 MB, measured for real."""
    data, runs = tmp_path / "data", tmp_path / "runs"
    for place, size in (("spelling/google/train_landmarks/1.parquet", 3_000_000), ("raw/mine/video.mp4", 3_000_000), ("clips/a/0.mp4", 400_000),
                        ("spelling/ready/1.npy", 300_000), ("nightly-raw/v/video.mp4", 200_000)):
        (data / place).parent.mkdir(parents=True, exist_ok=True)
        (data / place).write_bytes(b"1" * size)
    runs.mkdir()
    (runs / "last.pt").write_bytes(b"1" * 100_000)
    night = Limits(Settings(max_disk_gb=0.002), data, runs)
    assert night.no_room() is None and night.room_gb() == pytest.approx(0.001)  # 1 MB of 2 is used
    (data / "clips" / "a" / "1.mp4").write_bytes(b"1" * 1_100_000)
    assert "reached their limit" in night.no_room()


def test_a_mac_is_kept_awake_only_while_this_program_runs():
    started = []
    keep_awake("Darwin", started.append)
    keep_awake("Linux", started.append)
    assert started == [["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())]]


def test_training_time_is_shared_and_leaves_time_for_scoring():
    assert limits().training_minutes(2) == 60  # plenty of time
    assert limits(at=(2027, 1, 5, 6, 0)).training_minutes(2) == 22.5  # 60 left, less 15 for scoring, for 2 models
    assert limits(at=(2027, 1, 5, 6, 50)).training_minutes(1) == 0
    assert limits(at=(2027, 1, 5, 6, 50), night_only=False).training_minutes(1) == 60


def test_only_one_at_a_time(tmp_path: Path):
    with only_one(tmp_path) as first:
        with only_one(tmp_path) as second:
            assert first and not second
    (tmp_path / "training.lock").write_text("left behind by a crash")
    with only_one(tmp_path) as again:
        assert again


@pytest.mark.parametrize("said, plugged_in", [
    ("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true", True),
    ("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t83%; discharging; 5:12 remaining present: true", False),
    ("", False),
])
def test_asking_a_mac_whether_it_is_plugged_in(said: str, plugged_in: bool):
    asked = []

    def run(command, **_):
        asked.append(command)
        return SimpleNamespace(stdout=said)

    assert on_mains("Darwin", run) == plugged_in and asked == [["/usr/bin/pmset", "-g", "batt"]]


def test_power_on_other_systems_and_when_the_mac_does_not_answer():
    def fails(*_, **__):
        raise FileNotFoundError

    assert on_mains("Linux", fails) and not on_mains("Darwin", fails)


def test_measuring_the_disk(tmp_path: Path):
    (tmp_path / "a" / "b").mkdir(parents=True)
    (tmp_path / "a" / "b" / "x").write_bytes(b"1" * 3000)
    (tmp_path / "a" / "y").write_bytes(b"1" * 2000)
    assert used_gb(tmp_path / "a", tmp_path / "missing") == pytest.approx(5e-6)
    assert free_gb(tmp_path / "not" / "there" / "yet") == pytest.approx(free_gb(tmp_path), rel=0.1)


def test_the_example_settings_are_the_built_in_ones():
    assert settings.read(HERE / "nightly.example.toml") == Settings()


@pytest.mark.parametrize("text, says", [
    ("start_hour = 25", "hours from 0 to 23"), ("start_hour = 7", "can't be the same"), ("start_hour = 2.5", "a whole number"), ("train_minutes = -1", "below zero"),
    ("train_minutes = true", "a number"), ('on_battery = "no"', "true or false"), ('lip_size = "huge"', "tiny or base"), ("max_disk = 5", "no setting called max_disk"), ("start_hour =", "can't be read"),
])
def test_a_mistake_in_the_settings_is_explained(tmp_path: Path, text: str, says: str):
    (tmp_path / "nightly.toml").write_text(text)
    with pytest.raises(ValueError, match=says):
        settings.read(tmp_path / "nightly.toml")
    with pytest.raises(ValueError, match="Copy nightly.example.toml"):
        settings.read(tmp_path / "missing.toml")
