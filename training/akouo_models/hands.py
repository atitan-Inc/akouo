"""Hand points for the fingerspelling model: making them comparable, and reading them from files.

Every hand becomes 63 numbers the same way the app does it (src/shared/signs/features.ts,
`handShape`): the wrist is moved to zero, and everything is divided by the palm's length, from the
wrist (point 0) to the base of the middle finger (point 9). A left hand is mirrored, so the model
only ever sees right hands. A picture with no hand is all zeros.
"""
import csv
import hashlib
import json
import math
import os
import re
from functools import lru_cache
from pathlib import Path

import numpy as np

from akouo_lips import files

SHAPE = 63  # 21 points of x, y, z
WRIST, MIDDLE_BASE = 0, 9
STEPS, FEATURES = 24, 132  # the size of one example in an akouo signs file

# Google's points are parts of the picture's width and height. The app stretches x and z by width /
# height so all three are in the same unit, and so does this reader. Google's paper (FSboard, arXiv
# 2407.15806) says the phones mostly recorded 1944 x 2592; the files don't give each video's size.
GOOGLE_ASPECT = 1944 / 2592

RATE = 25  # pictures a second, as the app's camera reads hands. Every recording is brought to this.
GOOGLE_RATE = 30  # Google's paper says the videos were recorded at 30; the files don't say it themselves
SIGN_SECONDS = 1.0  # a signs file holds 24 evenly spaced moments but not how long they took; this is a guess
CACHE_VERSION = 2


def hand_shape(points: np.ndarray) -> np.ndarray:
    """(..., 21, 3) points to (..., 63) numbers, as the app's `handShape`."""
    moved = points - points[..., WRIST : WRIST + 1, :]
    size = np.linalg.norm(moved[..., MIDDLE_BASE, :], axis=-1)[..., None, None]
    return (moved / np.where(size == 0, 1, size)).reshape(*points.shape[:-2], SHAPE)


def mirror(shape: np.ndarray) -> np.ndarray:
    """A left hand as the right hand it is the mirror image of."""
    return shape * np.tile([-1.0, 1.0, 1.0], SHAPE // 3)


def at_rate(shape: np.ndarray, seconds: np.ndarray) -> np.ndarray:
    """Pictures taken at the given times, brought to RATE pictures a second.

    A moment between two pictures is a mix of both, unless the hand is missing in one: then the nearer one counts.
    """
    if len(shape) < 2:
        return shape
    wanted = seconds[0] + np.arange(int((seconds[-1] - seconds[0]) * RATE + 1e-6) + 1) / RATE
    after = np.clip(np.searchsorted(seconds, wanted), 1, len(shape) - 1)
    before = after - 1
    gap = seconds[after] - seconds[before]
    part = np.clip((wanted - seconds[before]) / np.where(gap > 0, gap, 1), 0, 1)
    seen = (shape != 0).any(1)
    part = np.where(seen[before] & seen[after], part, np.round(part))[:, None]
    return (shape[before] * (1 - part) + shape[after] * part).astype(np.float32)


def one_hand(right: np.ndarray, left: np.ndarray, aspect: float, seconds: np.ndarray | None = None) -> np.ndarray:
    """The spelling hand of a recording, from pictures x 21 x 3 points where missing hands are NaN.

    The hand seen in more pictures is taken. Pictures before it appears and after it goes are cut off.
    With `seconds`, when each picture was taken, the result has RATE pictures a second.
    """
    seen_right, seen_left = (np.isfinite(h).all((1, 2)) for h in (right, left))
    is_left = seen_left.sum() > seen_right.sum()
    points, seen = (left, seen_left) if is_left else (right, seen_right)
    where = np.flatnonzero(seen)
    if not len(where):
        return np.zeros((0, SHAPE), np.float32)
    shape = np.zeros((len(points), SHAPE), np.float32)
    shape[seen] = hand_shape(points[seen] * np.array([aspect, 1.0, aspect]))
    if is_left:
        shape = mirror(shape)
    part = slice(where[0], where[-1] + 1)
    shape = shape[part].astype(np.float32)
    return shape if seconds is None else at_rate(shape, seconds[part])


# ---- Google's ASL Fingerspelling recordings ------------------------------------------------------

def _columns(side: str) -> list[str]:
    return [f"{axis}_{side}_hand_{i}" for i in range(21) for axis in "xyz"]


def _shrink(source: Path, ready: Path, aspect: float) -> None:
    """Reads one of Google's large files once and keeps only the finished hand shapes."""
    import pyarrow.parquet as pq

    table = pq.read_table(source, columns=["sequence_id", "frame", *_columns("right"), *_columns("left")])
    order = np.lexsort((table["frame"].to_numpy(), table["sequence_id"].to_numpy()))
    ids = table["sequence_id"].to_numpy()[order]
    seconds = table["frame"].to_numpy()[order] / GOOGLE_RATE
    hands = [np.stack([table[c].to_numpy() for c in _columns(side)], 1)[order].reshape(-1, 21, 3) for side in ("right", "left")]
    starts = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1]]) if len(ids) else []
    pieces, where, at = [np.zeros((0, SHAPE), np.float16)], {}, 0
    for a, b in zip(starts, [*starts[1:], len(ids)]):
        shape = one_hand(hands[0][a:b], hands[1][a:b], aspect, seconds[a:b])
        where[str(int(ids[a]))] = [at, at + len(shape)]
        pieces.append(shape.astype(np.float16))
        at += len(shape)
    ready.parent.mkdir(parents=True, exist_ok=True)
    new = ready.with_name(ready.stem + ".new.npy")
    with new.open("wb") as f:
        np.save(f, np.concatenate(pieces))
        f.flush()
        os.fsync(f.fileno())
    os.replace(new, ready)
    # written last: a file without it is not finished
    files.write(ready.with_suffix(".json"), json.dumps({"version": CACHE_VERSION, "aspect": aspect, "size": source.stat().st_size, "where": where}))


def _finished(source: Path, ready: Path, aspect: float) -> dict | None:
    """What is in the small copy, if there is a good one. It still counts after Google's large file is deleted."""
    info = ready.with_suffix(".json")
    if not (info.exists() and ready.exists()):
        return None
    try:
        got = json.loads(info.read_text())
        same = got["version"] == CACHE_VERSION and got["aspect"] == aspect and (not source.exists() or got["size"] == source.stat().st_size)
        return got["where"] if same else None
    except (ValueError, KeyError, TypeError):  # damaged: made again
        return None


def read_google(folder: Path, cache: Path, aspect: float = GOOGLE_ASPECT, why_stop=lambda: None, log=print) -> tuple[list[dict], dict]:
    """The recordings listed in Google's train.csv (and supplemental_metadata.csv, if there).

    Returns recordings of {id, signer, text, frames, points} and why others were left out. The first
    time, each large file is boiled down to a small one under `cache`; if `why_stop` says to stop,
    the files done so far are used and the rest wait for next time. The small copies hold RATE pictures a second.
    """
    rows: list[dict] = []
    for name in ("train.csv", "supplemental_metadata.csv"):
        if (folder / name).exists():
            with (folder / name).open(newline="", encoding="utf-8") as f:
                rows += csv.DictReader(f)
    by_file: dict[str, list[dict]] = {}
    for r in rows:
        by_file.setdefault(r["path"], []).append(r)
    found, left = [], {"file missing": 0, "no hand seen": 0}
    stopped, waiting = None, 0
    for path, listed in by_file.items():
        source, ready = folder / path, cache / f"{Path(path).parent.name}-{Path(path).stem}.npy"
        where = _finished(source, ready, aspect)
        if where is None:
            if not source.exists():
                left["file missing"] += len(listed)
                continue
            stopped = stopped or why_stop()
            if stopped:
                waiting += len(listed)
                continue
            log(f"  reading {path} for the first time")
            _shrink(source, ready, aspect)
            where = _finished(source, ready, aspect)
        for r in listed:
            a, b = where.get(r["sequence_id"], (0, 0))
            if a == b:
                left["no hand seen"] += 1
                continue
            found.append({"id": f"google:{r['file_id']}:{r['sequence_id']}", "signer": f"google:{r['participant_id']}",
                          "text": r["phrase"], "frames": b - a, "points": (ready, a, b)})
    if waiting:
        left[f"still waiting to be read, because {stopped}"] = waiting
    return found, {k: n for k, n in left.items() if n}


@lru_cache(maxsize=256)
def _open(path: Path, _when: float) -> np.ndarray:
    return np.load(path, mmap_mode="r")  # read from disk piece by piece, so memory stays free


def points_of(item: dict) -> np.ndarray:
    """A recording's pictures x 63 numbers."""
    points = item["points"]
    if isinstance(points, np.ndarray):
        return points
    path, a, b = points
    return np.asarray(_open(path, path.stat().st_mtime)[a:b], np.float32)


# ---- akouo's own signs files ---------------------------------------------------------------------

def read_signs(folder: Path) -> tuple[list[dict], dict]:
    """The letters in akouo signs files (My signs, Export): folder/*.json.

    The file's name is the signer's name: `akouo-train add-signs` files each export under one. Two
    files that share a sign must come from the same person, so they count as the first one's.
    Signs for whole words are not spelling, so they are left out.
    """
    found: dict[str, dict] = {}
    left = {"signs for whole words": 0, "files that aren't akouo signs files": 0}
    people: dict[str, str] = {}  # sign id -> signer
    for path in sorted(folder.glob("*.json")):
        try:
            signs = _signs(json.loads(path.read_text(encoding="utf-8")))
        except (ValueError, TypeError, KeyError, AttributeError):
            left["files that aren't akouo signs files"] += 1
            continue
        ids = [s["id"] for s in signs]
        known = sorted({people[i] for i in ids if i in people})
        signer = known[0] if known else f"akouo:{path.stem}"
        for old in known[1:]:  # this file shows that two signers are the same person
            people.update({i: signer for i, who in people.items() if who == old})
        people.update({i: signer for i in ids})
        for s in signs:
            if s["kind"] != "letter":
                left["signs for whole words"] += 1
                continue
            for rows in s["examples"]:
                shape = _spelling_hand(rows)
                if shape is not None:
                    name = f"akouo:{hashlib.sha1(shape.tobytes() + s['text'].encode()).hexdigest()[:16]}"
                    found[name] = {"id": name, "signer": s["id"], "text": s["text"], "frames": len(shape), "points": shape}
    items = [{**item, "signer": people[item["signer"]]} for item in found.values()]
    return items, {k: n for k, n in left.items() if n}


def add_signs(file: Path, folder: Path, name: str | None = None) -> Path:
    """Files an export under its signer's name, by default the file's own. Returns where it went.

    Giving a name that is already there replaces that person's earlier export with this newer one.
    """
    if not file.exists():
        raise ValueError(f"There is no file {file}.")
    try:
        ids = {s["id"] for s in _signs(json.loads(file.read_text(encoding="utf-8")))}
    except (ValueError, TypeError, KeyError, AttributeError):
        raise ValueError(f"{file} isn't a signs file this version can read, or it is damaged.") from None
    signer = (name or file.stem).strip()
    if not re.fullmatch(r"\w[\w .()-]*", signer):
        raise ValueError("A signer's name can have letters, digits, spaces and - _ . ( ) in it.")
    target = folder / f"{signer}.json"
    if target.exists() and name is None:
        raise ValueError(f"There is already an export called {signer}. If this is a newer one from the same person, add --name \"{signer}\". If it is someone else, give another --name.")
    for other in sorted(folder.glob("*.json")):
        try:
            shared = other != target and ids & {s["id"] for s in _signs(json.loads(other.read_text(encoding="utf-8")))}
        except (ValueError, TypeError, KeyError, AttributeError):
            continue
        if shared:
            raise ValueError(f"This export has the same signs in it as {other.stem}, so it is the same person. Add --name \"{other.stem}\".")
    files.write(target, file.read_text(encoding="utf-8"))
    return target


def _signs(library: dict) -> list[dict]:
    """The signs in a file, checked the way the app checks them (src/shared/signs/library.ts)."""
    if library["version"] != 1 or not isinstance(library["signs"], list):
        raise ValueError("not a version 1 signs file")
    out = []
    for s in library["signs"]:
        examples = [np.array(e["frames"], np.float32) for e in s["examples"]]
        if s["kind"] not in ("sign", "letter") or not s["id"] or any(e.shape != (STEPS, FEATURES) or not np.isfinite(e).all() for e in examples):
            raise ValueError("damaged signs file")
        out.append({"id": str(s["id"]), "kind": s["kind"], "text": str(s["text"]).strip().lower(), "examples": examples})
    return out


def _spelling_hand(rows: np.ndarray) -> np.ndarray | None:
    """The hand that spells, from an example's [right 63][left 63][positions 6] rows, already made comparable by the app."""
    right, left = rows[:, :SHAPE], rows[:, SHAPE : 2 * SHAPE]
    in_right, in_left = ((h != 0).any(1).sum() for h in (right, left))
    if not in_right and not in_left:
        return None
    return at_rate((mirror(left) if in_left > in_right else right).astype(np.float32), np.linspace(0, SIGN_SECONDS, STEPS))


# ---- small changes that make training harder -----------------------------------------------------

def vary(shape: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """The same recording a little turned, a little faster or slower, and a little shaky."""
    faster = rng.uniform(0.8, 1.25)
    n = max(1, round(len(shape) * faster))
    shape = shape[np.minimum((np.arange(n) / faster).astype(int), len(shape) - 1)]
    seen = (shape != 0).any(1)
    angle = math.radians(rng.uniform(-12, 12))
    turn = np.array([[math.cos(angle), -math.sin(angle), 0], [math.sin(angle), math.cos(angle), 0], [0, 0, 1]])
    out = shape.reshape(-1, 21, 3) @ turn.T
    out = out * rng.uniform(0.92, 1.08, (1, 1, 3)) + rng.normal(0, 0.01, out.shape)
    return np.where(seen[:, None], out.reshape(-1, SHAPE), 0).astype(np.float32)
