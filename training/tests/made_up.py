"""Small made-up datasets in the real file formats, for the training tests.

Lip clips: every sound has its own mouth shape (an ellipse with its own width, height and
brightness), held for a few pictures. Hands: every letter has its own pose. People differ in size,
brightness, position and pace, so the test people really are new to the model.
"""
import json
import math
from pathlib import Path

import cv2
import numpy as np
import pandas as pd

from akouo_lips import dataset, media
from akouo_models import spelling
from akouo_models.hands import mirror
from akouo_models.sounds import to_sounds

WORDS = ["me", "shoe", "bob", "see", "at", "you"]


def people(part: str, n: int, split) -> list[str]:
    """Names that land in the wanted part of the data."""
    out, i = [], 0
    while len(out) < n:
        i += 1
        if split(f"person{i}") == part:
            out.append(f"person{i}")
    return out


def lip_split(speaker: str) -> str:
    return dataset.split_of({"id": "", "speaker": speaker, "licence": "cc-by"})


def mouth(sound: str | None, person: np.random.Generator, look: dict) -> np.ndarray:
    known = sorted({s for w in WORDS for s in to_sounds(w)})
    n = known.index(sound) if sound else 0
    wide, high, light = (8 + 7 * (n % 4), 5 + 9 * (n // 4), 250 if n % 2 else 10) if sound else (18, 1, 60)
    picture = np.full((96, 96), look["skin"], np.float32)
    cv2.ellipse(picture, (48 + look["x"], 48 + look["y"]), (int(wide * look["size"]), int(high * look["size"])), 0, 0, 360, float(light), -1)
    return np.clip(picture + person.normal(0, 4, picture.shape), 0, 255).astype(np.uint8)


def lip_clips(data: Path, train_people: int = 20, test_people: int = 4, each: int = 5, use: str = "open") -> None:
    """data/manifest.jsonl and data/clips/..., as `akouo-lips prepare` writes them."""
    rng = np.random.default_rng(1)
    lines = []
    for speaker in people("train", train_people, lip_split) + people("test", test_people, lip_split):
        look = {"skin": rng.uniform(120, 170), "x": int(rng.integers(-3, 4)), "y": int(rng.integers(-3, 4)), "size": rng.uniform(0.9, 1.1)}
        for n in range(each):
            text = " ".join(rng.choice(WORDS, 2))
            pictures = [mouth(None, rng, look)] * 2
            for sound in to_sounds(text):
                pictures += [mouth(sound, rng, look) for _ in range(int(rng.integers(3, 5)))] + [mouth(None, rng, look)]
            path = f"clips/{speaker}/{n}.mp4"
            (data / path).parent.mkdir(parents=True, exist_ok=True)
            media.write_gray_mp4(data / path, np.stack(pictures))
            lines.append(json.dumps({"id": f"{speaker}_{n}", "path": path, "frames": len(pictures), "seconds": round(len(pictures) / 25, 2), "text": text, "written": text,
                                     "language": "en", "labels": "captions", "video": speaker, "speaker": speaker, "source": "made-up", "licence": "cc-by", "use": use, "credit": {}}))
    with (data / "manifest.jsonl").open("a") as f:
        f.write("\n".join(lines) + "\n")


def pose(letter: str) -> np.ndarray:
    """21 x 3 points of a right hand, its own for every letter, with the wrist at 0 and a palm of length 1."""
    rng = np.random.default_rng(ord(letter))
    points = np.zeros((21, 3))
    for finger in range(5):
        lean, curl = (finger - 2) * 0.25, rng.uniform(0, 2.6)
        base = np.array([math.sin(lean), -math.cos(lean), 0.0])
        for joint in range(4):
            bend = curl * joint / 3
            points[1 + finger * 4 + joint] = base * (1 + 0.25 * joint * math.cos(bend)) + np.array([0, 0, -0.3 * joint * math.sin(bend)])
    points /= np.linalg.norm(points[9])
    return points


def spell(text: str, rng: np.random.Generator, hold: tuple[int, int] = (3, 6)) -> np.ndarray:
    """Pictures x 21 x 3 points of a right hand spelling `text`, with quick changes between the letters."""
    poses = []
    for letter in text:
        poses += [pose(letter)] * int(rng.integers(*hold))
        poses.append(poses[-1] * 0.6)  # the hand relaxes a little between letters
        poses[-1] = poses[-1] + rng.normal(0, 0.15, (21, 3))
    return np.stack(poses) + rng.normal(0, 0.02, (len(poses), 21, 3))


def google(folder: Path, train_people: int = 12, test_people: int = 3, each: int = 12, letters: str = "abcdefgh ", aspect: float = 0.75) -> None:
    """train.csv and one Parquet file per person, laid out like Google's ASL Fingerspelling data."""
    rng = np.random.default_rng(2)
    listed = []
    signers = [p for p in range(1000) if spelling.split_of(f"google:{p}") == "train"][:train_people] + [p for p in range(1000) if spelling.split_of(f"google:{p}") == "test"][:test_people]
    (folder / "train_landmarks").mkdir(parents=True, exist_ok=True)
    columns = [f"{a}_{part}_{i}" for a in "xyz" for part, n in (("face", 2), ("left_hand", 21), ("pose", 2), ("right_hand", 21)) for i in range(n)]
    for person in signers:
        size, left_handed, tables = rng.uniform(0.1, 0.2), person % 4 == 0, []
        for n in range(each):
            sequence = person * 1000 + n
            text = "".join(rng.choice(list(letters), int(rng.integers(3, 6)))).strip().replace("  ", " ") or "a"
            points = spell(text, rng) * size
            if left_handed:
                points[..., 0] *= -1
            points = (points + [0.4, 0.6, 0]) / [aspect, 1, aspect]  # as parts of the picture's width and height
            values = np.full((len(points) + 4, len(columns)), np.nan, np.float32)  # no hand in the first and last two pictures
            side = "left_hand" if left_handed else "right_hand"
            for i in range(21):
                for k, axis in enumerate("xyz"):
                    values[2:-2, columns.index(f"{axis}_{side}_{i}")] = points[:, i, k]
            t = pd.DataFrame(values, index=pd.Index([sequence] * len(values), name="sequence_id"), columns=columns)
            t.insert(0, "frame", np.arange(len(t), dtype="int16"))
            tables.append(t)
            listed.append({"path": f"train_landmarks/{person}.parquet", "file_id": person, "sequence_id": sequence, "participant_id": person, "phrase": text})
        pd.concat(tables).to_parquet(folder / "train_landmarks" / f"{person}.parquet")
    pd.DataFrame(listed).to_csv(folder / "train.csv", index=False)


def signs_file(path: Path, texts: str = "abc", prefix: str = "id", left_handed: bool = False, seed: int = 0) -> None:
    """An akouo signs export: every letter taught three times, plus one sign for a whole word."""
    rng = np.random.default_rng(seed)
    signs = []
    for n, text in enumerate([*texts, "hello"]):
        examples = []
        for _ in range(3):
            rows = np.zeros((24, 132))
            shape = (pose(text[0]) - pose(text[0])[0] + rng.normal(0, 0.01, (21, 3)) * (np.arange(21) > 0)[:, None]).reshape(63)
            rows[:, 63:126] = mirror(shape) if left_handed else 0
            rows[:, :63] = 0 if left_handed else shape
            examples.append({"frames": np.round(rows, 3).tolist()})
        signs.append({"id": f"{prefix}{n}", "text": text, "kind": "letter" if len(text) == 1 else "sign", "examples": examples, "createdAt": 1})
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"version": 1, "signs": signs}))
