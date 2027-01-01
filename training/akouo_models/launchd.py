"""Writes the macOS schedule (a launchd "plist" file) for the nightly run.

Used by scripts/install-nightly-mac.sh: python -m akouo_models.launchd <nightly.toml> <runs folder>
"""
import plistlib
import shutil
import sys
from pathlib import Path

from . import TRAINING
from .settings import read

LABEL = "ai.akouo.training"


def plist(settings_file: Path, runs: Path, training: Path = TRAINING, python: str = sys.executable) -> bytes:
    log = str(runs / "nightly.log")
    # launchd starts programs with a bare PATH, which would not find a Homebrew ffmpeg
    ffmpeg = shutil.which("ffmpeg")
    folders = [str(Path(ffmpeg).parent)] if ffmpeg else []
    folders += ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    return plistlib.dumps({
        "Label": LABEL,
        # Python is the job itself, with nothing around it, so being told to stop reaches it and it can save
        "ProgramArguments": [python, "-m", "akouo_models.cli", "--data", str(training / "data"), "--runs", str(runs),
                             "nightly", "--settings", str(settings_file), "--log", log],
        "ExitTimeOut": 60,  # seconds it gets to save before it is cut off
        "WorkingDirectory": str(training),
        "StartCalendarInterval": {"Hour": read(settings_file).start_hour, "Minute": 0},
        "RunAtLoad": False,
        "Nice": 15,
        "LowPriorityIO": True,
        "StandardOutPath": log,
        "StandardErrorPath": log,
        "EnvironmentVariables": {"PATH": ":".join(dict.fromkeys(folders)), "PYTHONUNBUFFERED": "1"},
    })


if __name__ == "__main__":
    try:
        sys.stdout.buffer.write(plist(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()))
    except ValueError as e:
        sys.exit(str(e))
