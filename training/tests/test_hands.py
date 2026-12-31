"""Hand points: the same numbers as the app, and the two file formats."""
import json
import math
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("torch", reason="the training add-on is not installed")

import pandas as pd

import made_up
from akouo_models import hands, spelling


def hand(**points) -> np.ndarray:
    """21 points, all at the wrist (1, 2, 3) except the ones given as p<number>."""
    out = np.tile([1.0, 2.0, 3.0], (21, 1))
    for name, at in points.items():
        out[int(name[1:])] = at
    return out


def test_a_hand_becomes_the_same_numbers_as_in_the_app():
    """Worked by hand from handShape in src/shared/signs/features.ts.

    The wrist is (1, 2, 3) and point 9 is (4, 6, 3), so the palm is the length of (3, 4, 0), which is 5.
    Point 1, (2, 4, 8), is (1, 2, 5) from the wrist: divided by 5, (0.2, 0.4, 1).
    """
    row = hands.hand_shape(hand(p1=(2, 4, 8), p9=(4, 6, 3)))
    assert row.shape == (63,)
    assert row[0:3].tolist() == [0, 0, 0]
    assert row[3:6].tolist() == pytest.approx([0.2, 0.4, 1.0])
    assert row[27:30].tolist() == pytest.approx([0.6, 0.8, 0.0])
    # a palm of no length is taken as 1, as in the app
    assert hands.hand_shape(hand(p1=(2, 4, 8)))[3:6].tolist() == [1, 2, 5]


def test_a_hand_is_the_same_near_or_far_and_wherever_it_is():
    pose = made_up.pose("a")
    assert np.allclose(hands.hand_shape(pose), hands.hand_shape(pose * 0.13 + [0.5, 0.2, 0.1]))


def test_googles_points_are_stretched_to_square_units_first():
    """In a picture 0.75 as wide as it is tall, x and z shrink to 0.75: (4, 3, 0) becomes (3, 3, 0)."""
    points = np.zeros((1, 21, 3))
    points[0, 9] = (4, 3, 0)
    missing = np.full((1, 21, 3), np.nan)
    row = hands.one_hand(points, missing, aspect=0.75)[0]
    assert row[27:30].tolist() == pytest.approx([1 / math.sqrt(2), 1 / math.sqrt(2), 0])


def test_the_hand_that_is_there_most_is_used_and_a_left_one_is_mirrored():
    pose = made_up.pose("b")
    right, left = np.full((6, 21, 3), np.nan), np.full((6, 21, 3), np.nan)
    left[1:5] = pose * [-1, 1, 1]
    left[2] = np.nan
    right[5] = pose
    got = hands.one_hand(right, left, aspect=1)
    assert got.shape == (4, 63)  # pictures 1 to 4: cut to where the hand is
    assert np.allclose(got[0], hands.hand_shape(pose), atol=1e-6) and not got[1].any()
    assert hands.one_hand(np.full((3, 21, 3), np.nan), np.full((3, 21, 3), np.nan), 1).shape == (0, 63)


def test_reading_googles_files(tmp_path: Path):
    folder, cache = tmp_path / "google", tmp_path / "ready"
    made_up.google(folder, train_people=2, test_people=1, each=3)
    items, left = hands.read_google(folder, cache, log=lambda *_: None)
    listed = pd.read_csv(folder / "train.csv")
    assert len(items) == 9 and not left and sorted(i["text"] for i in items) == sorted(listed.phrase)
    assert len({i["signer"] for i in items}) == 3
    # the first recording, compared with the file itself
    first = listed.iloc[0]
    table = pd.read_parquet(folder / first.path).loc[first.sequence_id]
    side = "left" if first.participant_id % 4 == 0 else "right"
    points = np.stack([table[[f"{a}_{side}_hand_{i}" for i in range(21)]].to_numpy() for a in "xyz"], -1)[2:-2] * [0.75, 1, 0.75]
    want = hands.hand_shape(points) * (np.tile([-1, 1, 1], 21) if side == "left" else 1)
    item = next(i for i in items if i["id"] == f"google:{first.file_id}:{first.sequence_id}")
    got = hands.points_of(item)
    assert item["frames"] == len(got) == len(want) and np.allclose(got, want, atol=2e-3)

    # the small copies are used from then on, even after the large files are deleted
    before = {p: p.stat().st_mtime_ns for p in cache.iterdir()}
    for f in folder.glob("*/*.parquet"):
        f.unlink()
    again, left = hands.read_google(folder, cache, log=lambda *_: None)
    assert len(again) == 9 and not left and before == {p: p.stat().st_mtime_ns for p in cache.iterdir()}


def test_googles_files_wait_when_told_to_stop_and_missing_ones_are_reported(tmp_path: Path):
    folder = tmp_path / "google"
    made_up.google(folder, train_people=3, test_people=0, each=2)
    next(iter(folder.glob("*/*.parquet"))).unlink()
    answers = iter([None, "the computer is on battery"])
    items, left = hands.read_google(folder, tmp_path / "ready", why_stop=lambda: next(answers), log=lambda *_: None)
    assert len(items) == 2 and left == {"file missing": 2, "waiting to be read": 2}


def test_reading_akouo_signs_files(tmp_path: Path):
    made_up.signs_file(tmp_path / "a.json", "abc", prefix="ann")
    made_up.signs_file(tmp_path / "a (1).json", "abcd", prefix="ann")  # the same person's later export
    made_up.signs_file(tmp_path / "b.json", "ab", prefix="bob", left_handed=True, seed=5)
    (tmp_path / "newer.json").write_text('{"version": 2, "signs": []}')
    (tmp_path / "other.json").write_text("[1, 2]")
    items, left = hands.read_signs(tmp_path)
    assert left == {"signs for whole words": 3, "files that aren't akouo signs files": 2}
    by_signer: dict[str, list] = {}
    for i in items:
        by_signer.setdefault(i["signer"], []).append(i["text"])
    assert {k: sorted(set(v)) for k, v in by_signer.items()} == {"akouo:ann0": ["a", "b", "c", "d"], "akouo:bob0": ["a", "b"]}
    assert len(by_signer["akouo:ann0"]) == 3 * 4  # the shared recordings are counted once
    # a left hand ends up as the right hand it mirrors
    bobs = next(i for i in items if i["signer"] == "akouo:bob0" and i["text"] == "a")
    assert np.allclose(bobs["points"][0], hands.hand_shape(made_up.pose("a")), atol=0.05) and bobs["frames"] == 24


def test_a_damaged_signs_file_is_refused(tmp_path: Path):
    made_up.signs_file(tmp_path / "a.json")
    library = json.loads((tmp_path / "a.json").read_text())
    library["signs"][0]["examples"][0]["frames"].pop()
    (tmp_path / "a.json").write_text(json.dumps(library))
    assert hands.read_signs(tmp_path) == ([], {"files that aren't akouo signs files": 1})


def test_signers_are_split_and_unknown_characters_reported(made_data: Path, tmp_path: Path):
    train, test, notes = spelling.examples(made_data, log=lambda *_: None)
    assert train and test and not {i["signer"] for i in train} & {i["signer"] for i in test}
    assert notes["train"] == len(train) and notes["signers"] == 16

    made_up.google(tmp_path / "spelling" / "google", train_people=1, test_people=0, each=2)
    table = pd.read_csv(tmp_path / "spelling" / "google" / "train.csv")
    table["phrase"] = ["Ab", "a[b"]
    table.to_csv(tmp_path / "spelling" / "google" / "train.csv", index=False)
    train, _, notes = spelling.examples(tmp_path, log=lambda *_: None)
    assert ["".join(spelling.SpellingTask.labels[n] for n in i["target"]) for i in train] == ["ab"]
    assert notes["left_out"] == {"a character the model doesn't know": 1}


def test_changes_for_training_keep_the_hand_a_hand():
    rng = np.random.default_rng(0)
    rows = np.repeat(hands.hand_shape(made_up.pose("a"))[None], 20, 0).astype(np.float32)
    rows[5:8] = 0
    for _ in range(20):
        got = hands.vary(rows, rng)
        assert 15 <= len(got) <= 26 and got.dtype == np.float32
        gone = ~got.any(1)
        assert 1 <= gone.sum() <= 5  # pictures without a hand stay without one
        palm = np.linalg.norm(got[~gone][:, 27:30], axis=1)
        assert (0.8 < palm).all() and (palm < 1.2).all()
