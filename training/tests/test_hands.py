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


def test_every_recording_is_brought_to_25_pictures_a_second():
    ramp = np.repeat(np.arange(1.0, 8.0)[:, None], 63, 1)  # 7 pictures at 30 a second: 0.2 seconds
    got = hands.at_rate(ramp, np.arange(7) / 30)
    assert got.shape == (6, 63) and got[:, 0].tolist() == pytest.approx([1, 2.2, 3.4, 4.6, 5.8, 7])
    # a picture the camera skipped leaves its time: pictures 0, 1, 2 and 6
    assert len(hands.at_rate(ramp[:4], np.array([0, 1, 2, 6]) / 30)) == 6
    # a hand that is gone stays gone, never mixed into half a hand
    ramp[3] = 0
    assert set(np.unique(hands.at_rate(ramp, np.arange(7) / 30)[2:4, 0]).tolist()) <= {0.0, 3.0, 5.0}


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
    at_30 = hands.hand_shape(points) * (np.tile([-1, 1, 1], 21) if side == "left" else 1)
    want = hands.at_rate(at_30, np.arange(len(at_30)) / 30)
    assert len(want) == int((len(at_30) - 1) / 30 * 25) + 1  # 30 pictures a second became 25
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
    assert len(items) == 2 and left == {"file missing": 2, "still waiting to be read, because the computer is on battery": 2}


def test_reading_akouo_signs_files(tmp_path: Path):
    made_up.signs_file(tmp_path / "ann.json", "abc", prefix="ann")
    made_up.signs_file(tmp_path / "ann2.json", "abcd", prefix="ann")  # put there by hand: shares signs, so it is the same person
    made_up.signs_file(tmp_path / "bob.json", "ab", prefix="bob", left_handed=True, seed=5)
    (tmp_path / "newer.json").write_text('{"version": 2, "signs": []}')
    (tmp_path / "other.json").write_text("[1, 2]")
    items, left = hands.read_signs(tmp_path)
    assert left == {"signs for whole words": 3, "files that aren't akouo signs files": 2}
    by_signer: dict[str, list] = {}
    for i in items:
        by_signer.setdefault(i["signer"], []).append(i["text"])
    assert {k: sorted(set(v)) for k, v in by_signer.items()} == {"akouo:ann": ["a", "b", "c", "d"], "akouo:bob": ["a", "b"]}
    assert sorted(len(v) for v in by_signer.values()) == [6, 12]  # recordings in both files are counted once
    # a left hand ends up as the right hand it mirrors
    bobs = next(i for i in items if i["signer"] == "akouo:bob" and i["text"] == "a")
    assert np.allclose(bobs["points"][0], hands.hand_shape(made_up.pose("a")), atol=0.05) and bobs["frames"] == 26  # one second at 25 a second


def test_a_signer_keeps_their_name_from_export_to_export(tmp_path: Path):
    folder, mine = tmp_path / "signs", tmp_path / "signs-export.json"
    made_up.signs_file(mine, "abc", prefix="m")
    assert hands.add_signs(mine, folder, "ann").name == "ann.json"
    made_up.signs_file(mine, "bcd", prefix="n")  # later: the first sign was removed, and every id is new
    with pytest.raises(ValueError, match="already an export called ann"):
        hands.add_signs(mine.rename(tmp_path / "ann.json"), folder)
    hands.add_signs(tmp_path / "ann.json", folder, "ann")
    items, _ = hands.read_signs(folder)
    assert {i["signer"] for i in items} == {"akouo:ann"} and {i["text"] for i in items} == {"b", "c", "d"}

    made_up.signs_file(tmp_path / "bob.json", "a", prefix="b")
    assert hands.add_signs(tmp_path / "bob.json", folder).name == "bob.json"  # no name given: the file's own
    with pytest.raises(ValueError, match="same person"):
        hands.add_signs(tmp_path / "bob.json", folder, "carl")
    with pytest.raises(ValueError, match="letters, digits"):
        hands.add_signs(tmp_path / "bob.json", folder, "../bob")
    (tmp_path / "x.json").write_text("{}")
    with pytest.raises(ValueError, match="isn't a signs file"):
        hands.add_signs(tmp_path / "x.json", folder)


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
