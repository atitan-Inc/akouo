"""The fingerspelling model's data: hand points with the letters they spell."""
from pathlib import Path

import numpy as np
import torch

from akouo_lips import dataset

from . import hands
from .engine import pictures_needed
from .lips import together
from .networks import SpellingNet

LETTERS = " abcdefghijklmnopqrstuvwxyz0123456789'&+-./:@_#%=?,!~"
LONGEST = 1000  # pictures; longer recordings would not fit in memory


class SpellingTask:
    unit, title = "letters", "Fingerspelling model"
    name, size, use = "spelling", "small", "open"  # Google's recordings are CC BY, the rest are your own exports
    labels = ("nothing", *LETTERS)
    most_pictures = 6000

    def build(self) -> SpellingNet:
        return SpellingNet(len(self.labels))

    def batch(self, items: list[dict], rng: np.random.Generator | None):
        recordings, targets = [], []
        for item in items:
            points = hands.points_of(item)
            if rng:
                changed = hands.vary(points, rng)
                points = changed if len(changed) >= pictures_needed(item["target"]) else points
            recordings.append(points)
            targets.append(item["target"])
        return together(recordings, targets)

    def example_input(self) -> torch.Tensor:
        return torch.from_numpy(np.random.default_rng(0).normal(0, 1, (1, 40, hands.SHAPE)).astype(np.float32))

    about = {
        "input_layout": "1 x pictures x 63, 32-bit numbers: one hand's 21 points per picture, each x, y, z, in MediaPipe's order",
        "input_preparation": "x and z are multiplied by the picture's width / height first. Then, as handShape in the app does: the wrist (point 0) is "
                             "taken away from every point, and all is divided by the distance from the wrist to point 9 (1 if that is 0). For a left hand, x is "
                             "then negated. Pictures before the hand first appears and after it is last seen are cut off; in between, a picture with no hand is all zeros.",
        "picture_rate": str(hands.RATE),
    }


def split_of(signer: str) -> str:
    """train or test, the same way as the data tool. One in ten signers is kept for the test."""
    return dataset.split_of({"id": signer, "speaker": signer, "licence": "cc-by"}, test=0.1, val=0)


def examples(data: Path, why_stop=lambda: None, log=print) -> tuple[list[dict], list[dict], dict]:
    """(recordings to train on, recordings to test on, what was left out and why).

    Looks in data/spelling/google and data/spelling/signs. Nobody is in both training and test.
    """
    folder = data / "spelling"
    google, left_google = hands.read_google(folder / "google", folder / "ready", why_stop=why_stop, log=log)
    signs, left_signs = hands.read_signs(folder / "signs")
    left = {**left_google, **left_signs}
    train, test = [], []
    for item in [*google, *signs]:
        text = item["text"].lower()
        if not text or any(c not in LETTERS for c in text):
            why = "a character the model doesn't know"
        else:
            item["own"] = False
            item["target"] = [1 + LETTERS.index(c) for c in text]
            why = "too long, or too short for its letters" if not pictures_needed(item["target"]) <= item["frames"] <= LONGEST else None
        if why:
            left[why] = left.get(why, 0) + 1
        else:
            (test if split_of(item["signer"]) == "test" else train).append(item)
    notes = {"recordings": len(google) + len(signs), "signers": len({i["signer"] for i in [*train, *test]}), "train": len(train), "test, people never seen in training": len(test), "left_out": left}
    return train, test, notes
