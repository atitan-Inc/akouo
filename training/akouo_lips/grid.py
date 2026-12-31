"""Takes in the GRID corpus: 34 people reading short command sentences, face on, with exact words.

GRID (Cooke, Barker, Cunningham and Shao) is CC BY 4.0. Download alignments.zip and the speakers'
zips (s1.zip, s2.zip and so on) from https://zenodo.org/records/3625687 into one folder.
"""
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

import numpy as np

from . import dataset, files, media, mouth

CREDIT = {"title": "The Grid Audio-Visual Speech Corpus", "channel": "Cooke, Barker, Cunningham, Shao", "url": "https://zenodo.org/records/3625687"}
SILENCE = {"sil", "sp"}


def words(align: str) -> str:
    """The words in an .align file: lines of "start end word"."""
    parts = [line.split() for line in align.splitlines()]
    return " ".join(p[2] for p in parts if len(p) == 3 and p[2] not in SILENCE)


def speakers(folder: Path) -> list[str]:
    """The speakers whose zips are in the folder, in order: s1, s2, ... s34."""
    return sorted((p.stem for p in folder.glob("s*.zip") if re.fullmatch(r"s\d+", p.stem)), key=lambda s: int(s[1:]))


def _close_up(video: Path, model: Path) -> tuple[np.ndarray, float] | None:
    """The mouth close-up of a whole recording and how far apart the eyes are in it, or None if the face can't be followed almost all the time."""
    track = mouth.track(media.frames(video), model, max_faces=1)
    if len(track) < 50 or track.ok.mean() < 0.95:
        return None
    seen = np.flatnonzero(track.ok)
    for name in ("cx", "cy", "eyes", "roll"):  # the odd missed picture is filled in from its neighbours
        values = getattr(track, name)
        values[:] = np.interp(np.arange(len(track)), seen, values[seen])
    track.ok[:] = True
    s = mouth.steady(track)
    pictures = np.stack([mouth.crop(bgr, s.cx[i], s.cy[i], s.eyes[i], s.roll[i]) for i, bgr in enumerate(media.frames(video)) if i < len(s)])
    return pictures, round(float(np.median(track.eyes)), 1)


def _words_folder(aligned: zipfile.ZipFile, speaker: str, stems: set[str]) -> str:
    """Which folder of alignments.zip holds this speaker's words.

    In the published archive the folder numbers do not always match the video archives: speakers 5
    and 6 are swapped, and 13's words are under 12. Every recording's name is unique to one speaker,
    so the right folder is the one whose file names match.
    """
    shared: dict[str, int] = {}
    for name in aligned.namelist():
        parts = name.split("/")
        if len(parts) == 3 and parts[0] == "alignments" and name.endswith(".align") and Path(name).stem in stems:
            shared[parts[1]] = shared.get(parts[1], 0) + 1
    if shared.get(speaker, 0) >= max(shared.values(), default=0):
        return speaker
    return max(shared, key=shared.get)


def take(folder: Path, data: Path, wanted: list[str] | None = None, log=print) -> dict:
    """Adds the speakers' recordings to the dataset. Safe to stop and run again: what is done is not done twice."""
    if not (folder / "alignments.zip").exists():
        raise ValueError(f"There is no alignments.zip in {folder}. It holds the words, so download it first.")
    todo = wanted or speakers(folder)
    if not todo:
        raise ValueError(f"There are no speaker zips (s1.zip, s2.zip and so on) in {folder}.")
    manifest = data / "manifest.jsonl"
    have = {c["id"] for c in dataset.load(manifest)} if manifest.exists() else set()
    model = mouth.model_path(data / "models")
    total = {"speakers": 0, "clips": 0, "already there": 0, "dropped": 0}
    with zipfile.ZipFile(folder / "alignments.zip") as aligned, tempfile.TemporaryDirectory() as tmp:
        for speaker in todo:
            path = folder / f"{speaker}.zip"
            if not zipfile.is_zipfile(path):
                log(f"{speaker}: {path.name} is missing or did not download properly")
                continue
            kept = dropped = 0
            who = f"grid-{speaker}"
            with zipfile.ZipFile(path) as recordings:
                names = sorted(n for n in recordings.namelist() if n.endswith(".mpg") and not n.startswith("__MACOSX"))
                words_in = _words_folder(aligned, speaker, {Path(n).stem for n in names})
                if words_in != speaker:
                    log(f"{speaker}: its words are filed under {words_in} in alignments.zip")
                for name in names:
                    stem = Path(name).stem
                    clip = f"{who}_{stem}"
                    if clip in have:
                        total["already there"] += 1
                        continue
                    try:
                        text = words(aligned.read(f"alignments/{words_in}/{stem}.align").decode())
                        video = Path(tmp) / "recording.mpg"
                        video.write_bytes(recordings.read(name))
                        found = _close_up(video, model) if text else None
                    except (KeyError, IndexError, ValueError, subprocess.CalledProcessError, zipfile.BadZipFile):  # no words for it, or a damaged recording: GRID has a few of both
                        found = None
                    if found is None:
                        dropped += 1
                        continue
                    pictures, eyes = found
                    target = data / "clips" / who / f"{stem}.mp4"
                    target.parent.mkdir(parents=True, exist_ok=True)
                    media.write_gray_mp4(target, pictures)
                    files.append(manifest, [json.dumps({
                        "id": clip, "path": f"clips/{who}/{stem}.mp4", "frames": len(pictures), "seconds": round(len(pictures) / media.FPS, 2),
                        "text": text, "written": text, "language": "en", "labels": "aligned", "speaking": None, "eyes_px": eyes, "video": clip, "start": 0,
                        "speaker": who, "source": "grid", "licence": "cc-by", "use": "open", "credit": CREDIT})])
                    kept += 1
            total["speakers"] += 1
            total["clips"] += kept
            total["dropped"] += dropped
            log(f"{speaker}: kept {kept} recordings, dropped {dropped}")
    return total
