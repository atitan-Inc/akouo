"""The lip model's data: the data tool's clips, with their words turned into sounds."""
from pathlib import Path

import cv2
import numpy as np
import torch

from akouo_lips import dataset

from .engine import pictures_needed, research
from .networks import LIP_PICTURE, LIP_SIZES, LipNet
from .sounds import SOUNDS, to_sounds

LONGEST = 600  # pictures (24 seconds); longer clips would not fit in memory


class LipTask:
    unit, title = "sounds", "Lip model"
    labels = ("nothing", *SOUNDS)

    def __init__(self, size: str = "tiny", use: str = "open"):
        if size not in LIP_SIZES:
            raise ValueError(f"The lip model comes in these sizes: {', '.join(LIP_SIZES)}. There is no {size!r}.")
        classes = {c.strip() for c in use.split(",")}
        if not classes <= {"open", "research"}:
            raise ValueError("--use can be open, or open,research for experiments that never ship.")
        self.use = ",".join(sorted(classes))
        self.size, self.name = size, f"lips-{size}" + ("-research" if research(self.use) else "")  # kept apart in its own folder
        self.most_pictures = 600 if size == "tiny" else 1200

    def build(self) -> LipNet:
        return LipNet(self.size, len(self.labels))

    def batch(self, items: list[dict], rng: np.random.Generator | None):
        """The clips as one block. With `rng` (training) each is cut and flipped at random; without, cut from the middle."""
        clips, targets = [], []
        for item in items:
            pictures = read_clip(item["file"])
            if len(pictures) >= pictures_needed(item["target"]):
                clips.append(cut(pictures, rng))
                targets.append(item["target"])
        return together(clips, targets)

    def example_input(self) -> torch.Tensor:
        return torch.from_numpy(np.random.default_rng(0).integers(0, 255, (1, 30, LIP_PICTURE, LIP_PICTURE)).astype(np.float32))

    about = {
        "input_layout": "1 x pictures x 88 x 88, 32-bit numbers: grey pictures, 0 (black) to 255 (white), top row first",
        "input_preparation": "the middle 88 x 88 of the 96 x 96 mouth close-up that akouo-lips makes: head tilt removed, centred on the mouth, "
                             "1.5 times as wide as the distance between the eyes. Do not scale the numbers: the model evens out brightness itself.",
        "picture_rate": "25",
    }


def read_clip(path: Path) -> np.ndarray:
    """Every picture of a clip, grey. Empty if the file is missing or damaged."""
    video = cv2.VideoCapture(str(path))
    pictures = []
    while True:
        ok, picture = video.read()
        if not ok:
            break
        pictures.append(picture[:, :, 0])  # a grey video: all three colours are the same
    video.release()
    return np.stack(pictures) if pictures else np.zeros((0, 96, 96), np.uint8)


def cut(pictures: np.ndarray, rng: np.random.Generator | None) -> np.ndarray:
    spare = pictures.shape[1] - LIP_PICTURE
    y, x = rng.integers(0, spare + 1, 2) if rng else (spare // 2, spare // 2)
    out = pictures[:, y : y + LIP_PICTURE, x : x + LIP_PICTURE]
    return out[:, :, ::-1] if rng and rng.random() < 0.5 else out


def together(recordings: list[np.ndarray], targets: list[list[int]]):
    """Recordings of different lengths as one block, filled up with zeros. None if there are none."""
    if not recordings:
        return None
    lengths = [len(r) for r in recordings]
    block = np.zeros((len(recordings), max(lengths), *recordings[0].shape[1:]), np.float32)
    for row, r in zip(block, recordings):
        row[: len(r)] = r
    return torch.from_numpy(block), torch.tensor(lengths), targets


def examples(data: Path, use: str = "open") -> tuple[list[dict], list[dict], dict]:
    """(clips to train on, clips to test on, what was left out and why).

    Only clips with an allowed licence are used. Test clips are of two kinds. Most show people who are
    in no training clip. Those marked `own` are yours: the model may know your face, but not the sentence.
    """
    manifest = data / "manifest.jsonl"
    clips = dataset.load(manifest) if manifest.exists() else []
    allowed = set(use.split(","))
    train, test = [], []
    left: dict[str, int] = {}

    def leave(why: str) -> None:
        left[why] = left.get(why, 0) + 1

    for c in clips:
        if c["use"] not in allowed:
            leave("licence not allowed")
            continue
        if not c.get("language", "en").startswith("en"):
            leave("not English")
            continue
        sounds = to_sounds(c["text"], letter_names=c.get("source") == "grid")  # GRID says "bin blue at A one now"
        if sounds is None:
            leave("a word the dictionary doesn't know")
            continue
        target = [LipTask.labels.index(s) for s in sounds]
        if c["frames"] > LONGEST or c["frames"] < pictures_needed(target):
            leave("too long, or too short for its words")
            continue
        file = data / c["path"]
        if not file.exists():
            leave("file missing")
            continue
        part = dataset.split_of(c)
        if part != "val":  # the data tool's third part is kept aside, for tuning by hand
            (train if part == "train" else test).append({"id": c["id"], "file": file, "frames": c["frames"], "target": target, "own": c["licence"] == "own"})
    unknown = left.get("a word the dictionary doesn't know", 0)
    notes = {"clips": len(clips), "train": len(train), "test, people never seen in training": sum(not i["own"] for i in test),
             "test, your own clips": sum(i["own"] for i in test), "left_out": left,
             "unknown_word_share": round(unknown / len(clips), 3) if clips else 0.0}
    return train, test, notes
