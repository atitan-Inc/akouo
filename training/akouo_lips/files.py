"""Reading and writing the tools' own small files, so that a crash or a full disk can't break the next run."""
import json
import os
from pathlib import Path

_told: set[Path] = set()


def write(path: Path, text: str) -> None:
    """Writes beside the old file, makes sure it is on the disk, then swaps. There is never half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    new = path.with_name(path.name + ".new")
    with new.open("w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(new, path)


def append(path: Path, lines: list[str]) -> None:
    """Adds lines at the end. If a crash cut the last line short, the new ones still start on their own line."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("ab+") as f:
        if f.tell():
            f.seek(-1, os.SEEK_END)
            if f.read(1) != b"\n":
                f.write(b"\n")
        f.write("".join(line + "\n" for line in lines).encode())
        f.flush()
        os.fsync(f.fileno())


def read_jsonl(path: Path, log=print) -> list[dict]:
    """One dict per line. Lines that can't be read (cut short by a crash) are left out, and that is said once."""
    out, bad = [], 0
    for line in path.read_bytes().split(b"\n"):
        if not line.strip():
            continue
        try:
            value = json.loads(line)
        except ValueError:
            value = None
        if isinstance(value, dict):
            out.append(value)
        else:
            bad += 1
    if bad and path not in _told:
        _told.add(path)
        log(f"{path.name}: left out {bad} damaged {'line' if bad == 1 else 'lines'}")
    return out
