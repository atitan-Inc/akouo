"""Words to sounds, reading lip clips, and what the two networks promise."""
import json
from itertools import product
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch", reason="the training add-on is not installed")

import made_up
from akouo_lips import dataset, media
from akouo_models import engine, lips
from akouo_models.networks import LipNet, SpellingNet
from akouo_models.sounds import SOUNDS, to_sounds


def test_words_become_sounds_without_stress_marks():
    assert to_sounds("report") == ["R", "IY", "P", "AO", "R", "T"]
    assert to_sounds("Don't see") == ["D", "OW", "N", "T", "S", "IY"]
    assert to_sounds("send zzqqx") is None and to_sounds("") is None


def test_the_dictionary_is_akouos_own_copy_with_its_licence_beside_it():
    from akouo_models import sounds

    every = {s for said in sounds._dictionary().values() for s in said}
    assert len(SOUNDS) == 39 and set(SOUNDS) == every and len(sounds._dictionary()) > 100_000
    assert "Carnegie Mellon University" in sounds.DICTIONARY.with_name("cmudict.LICENSE").read_text()
    assert "import cmudict" not in Path(sounds.__file__).read_text()
    assert to_sounds("aalborg") == ["AO", "L", "B", "AO", "R", "G"]  # a line with a remark at its end


def test_in_grid_an_a_is_the_letters_name():
    assert to_sounds("at a one") == ["AE", "T", "AH", "W", "AH", "N"]
    assert to_sounds("at a one", letter_names=True) == ["AE", "T", "EY", "W", "AH", "N"]


def clip(name: str, **more) -> dict:
    return {"id": name, "path": f"clips/{name}.mp4", "frames": 50, "seconds": 2, "text": "see me", "language": "en", "video": name, "speaker": "person1", "licence": "cc-by", "use": "open", **more}


def test_reading_the_manifest_reports_what_is_left_out(tmp_path: Path):
    train, test, val = (made_up.people(part, 1, made_up.lip_split)[0] for part in ("train", "test", "val"))
    clips = [clip("a", speaker=train), clip("b", speaker=test), clip("c", speaker=val), clip("d", speaker=train, use="research", licence="cc-by-nc-nd"),
             clip("e", speaker=train, text="see zzqqx"), clip("f", speaker=train, language="fr"), clip("g", speaker=train, frames=3), clip("gone", speaker=train)]
    (tmp_path / "clips").mkdir()
    for c in clips[:-1]:
        (tmp_path / c["path"]).touch()
    (tmp_path / "manifest.jsonl").write_text("".join(json.dumps(c) + "\n" for c in clips))
    to_train, to_test, notes = lips.examples(tmp_path)
    assert [i["id"] for i in to_train] == ["a"] and [i["id"] for i in to_test] == ["b"]
    assert notes["left_out"] == {"licence not allowed": 1, "a word the dictionary doesn't know": 1, "not English": 1, "too long, or too short for its words": 1, "file missing": 1}
    assert notes["unknown_word_share"] == round(1 / 8, 3)
    assert [lips.LipTask.labels[n] for n in to_train[0]["target"]] == ["S", "IY", "M", "IY"]
    assert (notes["test, people never seen in training"], notes["test, your own clips"]) == (1, 0)
    assert "d" in [i["id"] for i in lips.examples(tmp_path, use="open,research")[0]]


def test_your_own_test_clips_are_marked_and_their_sentences_are_not_trained_on(tmp_path: Path):
    (tmp_path / "clips").mkdir()
    texts = [f"see me {' '.join(w)}" for w in product(["bob", "you", "at"], repeat=4)]
    mine = [clip(f"me{n}", text=texts[n % len(texts)], licence="own", speaker="me") for n in range(3 * len(texts))]
    for c in mine:
        (tmp_path / c["path"]).touch()
    (tmp_path / "manifest.jsonl").write_text("".join(json.dumps(c) + "\n" for c in mine))
    train, test, notes = lips.examples(tmp_path)
    assert test and all(i["own"] for i in test) and notes["test, your own clips"] == len(test) and notes["test, people never seen in training"] == 0
    assert not {tuple(i["target"]) for i in train} & {tuple(i["target"]) for i in test}


def test_nobody_is_in_both_training_and_test(made_data: Path):
    train, test, _ = lips.examples(made_data)
    who = {c["id"]: c["speaker"] for c in dataset.load(made_data / "manifest.jsonl")}
    assert train and test and not {who[i["id"]] for i in train} & {who[i["id"]] for i in test}


def test_clips_are_cut_at_random_for_training_and_from_the_middle_for_scoring(tmp_path: Path):
    ramp = np.tile(np.arange(96, dtype=np.uint8) * 2, (10, 96, 1))  # brighter to the right
    media.write_gray_mp4(tmp_path / "a.mp4", ramp)
    pictures = lips.read_clip(tmp_path / "a.mp4")
    assert pictures.shape == (10, 96, 96)
    middle = lips.cut(pictures, None)
    assert middle.shape == (10, 88, 88) and np.array_equal(middle, pictures[:, 4:92, 4:92])
    rng = np.random.default_rng(0)
    cuts = [lips.cut(pictures, rng) for _ in range(40)]
    flipped = [c for c in cuts if c[0, 0, 0] > c[0, 0, -1]]
    assert 5 < len(flipped) < 35 and len({int(c[0, 0, 0]) for c in cuts}) > 5
    assert len(lips.read_clip(tmp_path / "missing.mp4")) == 0


@pytest.mark.parametrize("size, millions", [("tiny", (0.5, 3)), ("base", (20, 80))])
def test_lip_network_sizes_and_shapes(size: str, millions: tuple):
    net = LipNet(size, 40).eval()
    assert millions[0] < sum(p.numel() for p in net.parameters()) / 1e6 < millions[1]
    with torch.no_grad():
        out = net(torch.rand(2, 7, 88, 88) * 255)
    assert out.shape == (2, 7, 40) and torch.allclose(out.exp().sum(-1), torch.ones(2, 7), atol=1e-4)


@pytest.mark.parametrize("net, picture", [(LipNet("tiny", 40), (88, 88)), (SpellingNet(54), (63,))])
def test_filling_up_a_short_recording_never_changes_its_answer(net, picture: tuple):
    net.eval()
    short = torch.rand(1, 9, *picture) * 100
    filled = torch.zeros(2, 15, *picture)
    filled[0, :9] = short
    filled[1] = torch.rand(15, *picture) * 100
    with torch.no_grad():
        alone, together = net(short), net(filled, torch.tensor([9, 15]))
    assert torch.allclose(alone[0], together[0, :9], atol=1e-4)


def test_reading_labels_and_what_ctc_needs():
    guess = torch.nn.functional.one_hot(torch.tensor([0, 3, 3, 0, 3, 5, 5, 0]), 6).float()
    assert engine.read_labels(guess) == [3, 3, 5]
    assert engine.pictures_needed([3, 3, 5]) == 4


def test_the_error_rate_counts_wrong_missing_and_extra_labels():
    class Fixed(torch.nn.Module):
        def forward(self, x, lengths):
            return torch.nn.functional.one_hot(x.long(), 6).float()

    class Task:
        def batch(self, items, rng):
            return torch.tensor([i["said"] for i in items]), torch.tensor([i["frames"] for i in items]), [i["target"] for i in items]

    items = [{"id": "a", "frames": 4, "said": [1, 2, 0, 0], "target": [1, 2]}, {"id": "b", "frames": 4, "said": [1, 0, 4, 5], "target": [1, 2, 4, 3, 3, 3]}]
    got = engine.score(Task(), Fixed(), items)
    assert (got.wrong, got.total, got.recordings) == (4, 8, 2) and got.rate == 0.5


def test_the_same_recordings_are_picked_for_scoring_each_time():
    items = [{"id": str(i)} for i in range(50)]
    assert engine.pick(items, 10) == engine.pick(items[::-1], 10) and len(engine.pick(items, 10)) == 10
