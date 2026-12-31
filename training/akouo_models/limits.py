"""Everything that keeps the nightly run out of the way: power, disk, time, and one run at a time."""
import fcntl
import os
import platform
import shutil
import subprocess
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

from .settings import Settings

GB = 1e9
RESERVE_MINUTES = 15  # kept free before the finish hour, so a trained model still gets scored


def on_mains(system: str = platform.system(), run=subprocess.run) -> bool:
    """Whether the computer is plugged in. Macs are asked; anything else is taken to be plugged in.

    A Mac that gives no clear answer counts as being on battery, to be safe.
    """
    if system != "Darwin":
        return True
    try:
        said = run(["/usr/bin/pmset", "-g", "batt"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return "'AC Power'" in said


def free_gb(folder: Path) -> float:
    """Free disk space where `folder` is (or will be)."""
    while not folder.exists():
        folder = folder.parent
    return shutil.disk_usage(folder).free / GB


def used_gb(*folders: Path) -> float:
    """How much the folders hold."""
    total = 0
    for folder in folders:
        for where, _, names in os.walk(folder):
            for name in names:
                try:
                    total += os.lstat(os.path.join(where, name)).st_size
                except OSError:
                    pass  # deleted while we were counting
    return total / GB


def written(data: Path, runs: Path) -> list[Path]:
    """The folders that akouo's own tools fill. Recordings you put in place yourself, such as Google's, are not
    counted against the disk limit, and nor is data/raw, where your downloads by hand go."""
    return [data / "clips", data / "nightly-raw", data / "spelling" / "ready", runs]


def keep_awake(system: str = platform.system(), start=subprocess.Popen):
    """Stops a Mac falling asleep for as long as this program runs. Does nothing elsewhere."""
    if system == "Darwin":
        try:
            start(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())])
        except OSError:
            pass  # the run still works; the Mac may just fall asleep


@contextmanager
def only_one(runs: Path):
    """Yields True if nothing else is training in this folder, False if something is.

    The computer drops the lock by itself when a program ends, so a crash can't leave it stuck.
    """
    runs.mkdir(parents=True, exist_ok=True)
    with (runs / "training.lock").open("w") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


class Limits:
    """Answers "may it start?" and, all through the night, "must it stop?".

    The checks on power, disk and the clock are passed in, so tests can use made-up ones.
    With `night_only` off, the hours don't matter but everything else still does.
    """

    def __init__(self, settings: Settings, data: Path, runs: Path, night_only: bool = True, mains=on_mains, free=free_gb, used=used_gb,
                 now=datetime.now, tick=time.monotonic, check_every_s: float = 20):
        self.s, self.data, self.runs, self.night_only = settings, data, runs, night_only
        self.mains, self.free, self.used, self.now, self.tick, self.check_every_s = mains, free, used, now, tick, check_every_s
        self.finish = self._next_finish(now()) if night_only else None
        self._checked, self._answer = None, None

    def _next_finish(self, now: datetime) -> datetime:
        finish = now.replace(hour=self.s.finish_hour, minute=0, second=0, microsecond=0)
        return finish if finish > now else finish + timedelta(days=1)

    def why_not_start(self) -> str | None:
        if self.night_only:
            # hours counted from the start hour, so a night that crosses midnight works too
            if (self.now().hour - self.s.start_hour) % 24 >= (self.s.finish_hour - self.s.start_hour) % 24:
                return f"it is not between {self.s.start_hour:02}:00 and {self.s.finish_hour:02}:00"
        return self._look()

    def why_stop(self) -> str | None:
        """Asked at every step of training, so the answer is remembered for a few seconds."""
        if self._checked is None or self._answer or self.tick() - self._checked >= self.check_every_s:
            self._answer = self._look()
            self._checked = self.tick()
        return self._answer

    def _look(self) -> str | None:
        if self.finish and self.now() >= self.finish:
            return f"it is past {self.s.finish_hour:02}:00"
        if not self.s.on_battery and not self.mains():
            return "the computer is on battery"
        if self.free(self.data) < self.s.min_free_gb or self.free(self.runs) < self.s.min_free_gb:
            return f"less than {self.s.min_free_gb:g} GB of disk is free"
        return None

    def room_gb(self) -> float:
        """How much more akouo's tools may put on the disk. Below zero when they are over the limit."""
        return self.s.max_disk_gb - self.used(*written(self.data, self.runs))

    def no_room(self) -> str | None:
        return f"the files akouo made have reached their limit of {self.s.max_disk_gb:g} GB" if self.room_gb() <= 0 else None

    def training_minutes(self, models_left: int) -> float:
        """How long the next model may train, leaving time for the others and for scoring."""
        if not self.finish:
            return self.s.train_minutes
        left = (self.finish - self.now()).total_seconds() / 60 - RESERVE_MINUTES
        return max(0.0, min(self.s.train_minutes, left / models_left))
