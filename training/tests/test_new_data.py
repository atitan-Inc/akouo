"""Taking in new video at night: what is taken, what is deleted, and how it is stopped."""
import json
import os
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from akouo_lips import dataset
from akouo_models import newdata
from test_real_video import CACHE, VTT, video  # noqa: F401


class Fake:
    """Stands in for YouTube and for cutting clips."""

    def __init__(self, data: Path, videos: list[dict], fails: set = frozenset(), no_captions: set = frozenset(), damaged: set = frozenset()):
        self.data, self.videos, self.fails, self.no_captions, self.damaged = data, videos, fails, no_captions, damaged
        self.searches, self.downloads, self.most_on_disk = 0, [], 0
        self.sources = data.parent / "sources.toml"
        if not self.sources.exists():
            self.sources.write_text('[[source]]\nname = "talks"\nkind = "youtube"\nurl = "https://example.org"\n')

    def find(self, source, log=print):
        self.searches += 1
        return self.videos

    def download(self, v, raw):
        self.downloads.append(v["id"])
        (raw / v["id"]).mkdir()
        if v["id"] in self.fails:
            raise OSError("no internet")
        if v["id"] in self.no_captions:
            return False
        (raw / v["id"] / "video.mp4").write_bytes(b"video")
        (raw / v["id"] / "meta.json").write_text(json.dumps(v))
        return True

    def prepare(self, raw, data):
        here = [p.name for p in raw.iterdir()]
        self.most_on_disk = max(self.most_on_disk, len(here))
        if set(here) & self.damaged:
            raise ValueError("moov atom not found")
        with (data / "manifest.jsonl").open("a") as f:
            f.writelines(json.dumps({"id": f"{v}_0", "video": v}) + "\n" for v in here)
        return {"clips": 10, "hours": 0.1}

    def night(self, hours=1.0, room=100.0) -> dict:
        self.downloads = []
        return newdata.take_in(self.data, self.sources, hours, room, log=lambda *_: None, find=self.find, download=self.download, prepare=self.prepare)


def yt(name: str, minutes: float = 20, licence: str = "cc-by", captions: str = "written") -> dict:
    return {"id": name, "title": name, "seconds": minutes * 60, "licence": licence, "captions": captions, "language": "en"}


@pytest.fixture()
def data(tmp_path: Path) -> Path:
    (tmp_path / "data").mkdir()
    return tmp_path / "data"


def test_it_takes_up_to_the_hours_asked_for_and_deletes_each_download(data: Path):
    fake = Fake(data, [yt(f"v{i}") for i in range(8)])
    assert fake.night() == {"videos": 3, "video_hours": 1.0, "clips": 30, "clip_hours": 0.3, "problems": 0}
    assert fake.downloads == ["v0", "v1", "v2"] and fake.most_on_disk == 1
    assert list((data / "nightly-raw").iterdir()) == []


def test_the_next_night_takes_other_videos_without_searching_again(data: Path):
    fake = Fake(data, [yt(f"v{i}") for i in range(5)])
    fake.night()
    fake.night()
    assert fake.downloads == ["v3", "v4"]  # nothing twice, though the downloads are long gone
    assert fake.searches == 2  # the second search only came once the list from the first had run out
    fake.night()
    assert fake.downloads == []


def test_only_open_videos_with_written_captions_that_fit(data: Path):
    fake = Fake(data, [yt("ted", licence="cc-by-nc-nd"), yt("plain", licence="all-rights-reserved"), yt("auto", captions="automatic"), yt("none", captions="none"), yt("long", minutes=61), yt("ok")])
    fake.night()
    assert fake.downloads == ["ok"]


def test_a_video_too_big_for_the_room_left_is_not_downloaded(data: Path):
    fake = Fake(data, [yt("half-hour", minutes=30), yt("short", minutes=6)])
    fake.night(room=0.5)  # at 2 GB an hour, half an hour needs 1 GB
    assert fake.downloads == ["short"]


def test_one_bad_video_does_not_stop_the_rest(data: Path):
    fake = Fake(data, [yt("offline"), yt("wordless"), yt("broken"), yt("fine")], fails={"offline"}, no_captions={"wordless"}, damaged={"broken"})
    got = fake.night()
    assert fake.downloads == ["offline", "wordless", "broken", "fine"] and got["clips"] == 10 and got["problems"] == 2
    assert list((data / "nightly-raw").iterdir()) == []
    fake.night()
    assert fake.downloads == ["offline"]  # tried again another night; the other two never again


def test_your_own_downloads_are_left_alone(data: Path):
    (data / "raw" / "v0").mkdir(parents=True)
    (data / "raw" / "v0" / "video.mp4").write_bytes(b"mine")
    fake = Fake(data, [yt("v0"), yt("v1")])
    fake.night()
    assert fake.downloads == ["v1"] and (data / "raw" / "v0" / "video.mp4").read_bytes() == b"mine"


def test_what_a_cut_short_night_left_is_finished_or_deleted(data: Path):
    fake = Fake(data, [])
    for name, files in (("whole", ["video.mp4", "meta.json"]), ("half", ["video.mp4.part"])):
        (data / "nightly-raw" / name).mkdir(parents=True)
        for f in files:
            (data / "nightly-raw" / name / f).write_text(json.dumps(yt(name)))
    got = fake.night()
    assert got["videos"] == 1 and [c["video"] for c in dataset.load(data / "manifest.jsonl")] == ["whole"]
    assert list((data / "nightly-raw").iterdir()) == []


def limits(stop=None, room=10.0, full=None):
    return SimpleNamespace(why_stop=lambda: stop, room_gb=lambda: room, no_room=lambda: full)


def test_with_no_room_nothing_starts(data: Path):
    assert newdata.run_separately(data, Path("x"), 1, limits(room=0, full="the limit is reached"), 10) == {"skipped": "the limit is reached"}


@pytest.mark.parametrize("why, wiped", [("battery", False), ("full", True), ("time", False)])
def test_the_separate_program_is_ended_when_a_limit_is_reached(data: Path, monkeypatch, why: str, wiped: bool):
    """The work here is a program that would run for a minute."""
    (data / "nightly-raw" / "half").mkdir(parents=True)
    started, real = [], newdata.subprocess.Popen
    monkeypatch.setattr(newdata.subprocess, "Popen", lambda _: started.append(real(["sleep", "60"])) or started[0])
    asked = limits(stop="the computer is on battery" if why == "battery" else None, full="the limit is reached" if why == "full" else None)
    began = time.monotonic()
    got = newdata.run_separately(data, Path("x"), 1, asked, 0 if why == "time" else 10, log=lambda *_: None, check_every_s=0.1)
    assert got == {"stopped": {"battery": "the computer is on battery", "full": "the limit is reached", "time": "its time for tonight was up"}[why]}
    assert time.monotonic() - began < 10 and started[0].poll() is not None
    with pytest.raises(ProcessLookupError):
        os.kill(started[0].pid, 0)
    assert (data / "nightly-raw").exists() != wiped


def test_an_error_in_the_separate_program_is_reported(data: Path):
    (data / "models").mkdir()
    (data / "models" / "face_landmarker.task").touch()
    with pytest.raises(RuntimeError, match="ended with an error"):
        newdata.run_separately(data, data / "no-such-sources.toml", 1, limits(), 10)


def test_a_real_video_goes_all_the_way_to_clips(video: Path, data: Path, tmp_path: Path):  # noqa: F811
    """Nothing pretended: the separate program runs the data tool's own steps on the test video."""
    mine = tmp_path / "mine"
    mine.mkdir()
    (mine / "talk.mp4").write_bytes(video.read_bytes())
    (mine / "talk.vtt").write_text(VTT)
    (mine / "wordless.mp4").write_bytes(video.read_bytes())  # no captions beside it: left alone
    sources = tmp_path / "sources.toml"
    sources.write_text(f'[[source]]\nname = "mine"\nkind = "folder"\npath = "{mine}"\nlicence = "own"\n')
    (data / "models").mkdir()
    (data / "models" / "face_landmarker.task").write_bytes((CACHE / "face_landmarker.task").read_bytes())
    got = newdata.run_separately(data, sources, 1, limits(), 10)
    assert got == {"videos": 1, "video_hours": 0.01, "clips": 2, "clip_hours": 0.0, "problems": 0}
    clips = dataset.load(data / "manifest.jsonl")
    assert len(clips) == 2 and all((data / c["path"]).exists() for c in clips)
    assert not (data / "nightly-raw" / "mine-talk").exists() and (mine / "talk.mp4").exists()
    assert newdata.run_separately(data, sources, 1, limits(), 10)["videos"] == 0
