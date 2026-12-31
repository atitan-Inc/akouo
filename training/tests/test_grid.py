"""The GRID corpus importer, on tiny made-up zips in the real layout."""
import json
import subprocess
import zipfile
from pathlib import Path

import pytest

from akouo_lips import dataset, grid, media
from akouo_lips.cli import main
from test_real_video import CACHE, video  # noqa: F401

ALIGN = "0 23750 sil\n23750 29500 bin\n29500 34000 blue\n34000 34250 sp\n34250 35500 at\n35500 41000 f\n41000 47250 two\n47250 53000 now\n53000 74500 sil\n"


@pytest.fixture()
def corpus(video: Path, tmp_path: Path) -> Path:  # noqa: F811
    """s1 and s2 with one good recording each. s1 also has one with no face and one with no words. s3's download failed."""
    folder = tmp_path / "grid"
    folder.mkdir()
    good, empty = tmp_path / "good.mpg", tmp_path / "empty.mpg"
    for out, start in ((good, "1"), (empty, "21")):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", start, "-t", "3", "-i", str(video), "-an", "-c:v", "mpeg1video", "-q:v", "3", str(out)], check=True)
    with zipfile.ZipFile(folder / "alignments.zip", "w") as z:
        for name in ("s1/bbaf2n", "s1/lgwm5a", "s2/bbaf2n"):
            z.writestr(f"alignments/{name}.align", ALIGN)
    with zipfile.ZipFile(folder / "s1.zip", "w") as z:
        z.write(good, "s1/bbaf2n.mpg")
        z.write(empty, "s1/lgwm5a.mpg")
        z.write(good, "s1/wordless.mpg")
        z.writestr("__MACOSX/s1/._bbaf2n.mpg", b"x")
    with zipfile.ZipFile(folder / "s2.zip", "w") as z:
        z.write(good, "s2/bbaf2n.mpg")
    (folder / "s3.zip").write_text("<html>too many requests</html>")
    return folder


def test_silence_is_not_a_word():
    assert grid.words(ALIGN) == "bin blue at f two now"


def test_grid_recordings_become_clips(corpus: Path, tmp_path: Path, capsys):
    data = tmp_path / "data"
    (data / "models").mkdir(parents=True)
    (data / "models" / "face_landmarker.task").write_bytes((CACHE / "face_landmarker.task").read_bytes())
    main(["--data", str(data), "grid", str(corpus), "--speakers", "s1"])
    (c,) = dataset.load(data / "manifest.jsonl")
    assert (c["id"], c["path"], c["text"]) == ("grid-s1_bbaf2n", "clips/grid-s1/bbaf2n.mp4", "bin blue at f two now")
    assert (c["speaker"], c["source"], c["licence"], c["use"], c["labels"]) == ("grid-s1", "grid", "cc-by", "open", "aligned")
    assert c["credit"] == {"title": "The Grid Audio-Visual Speech Corpus", "channel": "Cooke, Barker, Cunningham, Shao", "url": "https://zenodo.org/records/3625687"}
    assert media.probe(data / c["path"])[:2] == (96, 96) and c["frames"] == 75
    assert '"dropped": 2' in capsys.readouterr().out

    main(["--data", str(data), "grid", str(corpus)])  # everyone: s1 is not done twice, and s3's bad download is said
    said = capsys.readouterr().out
    assert [c["id"] for c in dataset.load(data / "manifest.jsonl")] == ["grid-s1_bbaf2n", "grid-s2_bbaf2n"]
    assert "s3: s3.zip is missing or did not download properly" in said and '"already there": 1' in said
    assert dataset.credits(dataset.load(data / "manifest.jsonl")).count("zenodo") == 1  # credited once, not per recording
    json.dumps(dataset.stats(dataset.load(data / "manifest.jsonl")))


def test_what_is_missing_is_explained(corpus: Path, tmp_path: Path, capsys):
    (corpus / "alignments.zip").unlink()
    with pytest.raises(SystemExit):
        main(["--data", str(tmp_path / "data"), "grid", str(corpus)])
    assert "no alignments.zip" in capsys.readouterr().err


def test_words_filed_under_another_speakers_number_are_still_found(corpus: Path, tmp_path: Path, capsys):
    """In the published archive some speakers' words sit in a folder with a different number."""
    good = tmp_path / "good.mpg"
    with zipfile.ZipFile(corpus / "alignments.zip", "a") as z:
        z.writestr("alignments/s9/prwq3s.align", ALIGN)  # s4's words, filed under s9
        z.writestr("alignments/s4/other.align", ALIGN)  # s4's folder holds someone else's
    with zipfile.ZipFile(corpus / "s4.zip", "w") as z:
        z.write(good, "s4/prwq3s.mpg")
    data = tmp_path / "data"
    (data / "models").mkdir(parents=True)
    (data / "models" / "face_landmarker.task").write_bytes((CACHE / "face_landmarker.task").read_bytes())
    result = grid.take(corpus, data, ["s4"])
    assert result["clips"] == 1 and result["dropped"] == 0
    (clip,) = dataset.load(data / "manifest.jsonl")
    assert clip["speaker"] == "grid-s4" and clip["text"] == "bin blue at f two now"
    assert "filed under s9" in capsys.readouterr().out
