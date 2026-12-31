"""Takes in new lip video at night, through the data tool (akouo_lips).

It works in its own folder, data/nightly-raw. What you download by hand into data/raw is never
prepared or deleted here. Videos are taken one at a time: download, cut into clips, delete the
download, next. Only videos with an open licence and captions written by a person are taken.

The work runs as a separate program (`python -m akouo_models.newdata`), so that the nightly run can
end it at once when the laptop is unplugged, even halfway through a long video.
"""
import argparse
import json
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from collections.abc import Iterator
from pathlib import Path

from akouo_lips import collect, dataset, media

GB_PER_HOUR = 2.0  # a generous guess for 720p video, so a download can't overshoot the disk limit
USE, CAPTIONS = {"open"}, {"written"}


def prepare(raw: Path, data: Path) -> dict:
    from akouo_lips import mouth
    from akouo_lips.prepare import prepare_folder

    return prepare_folder(raw, data, mouth.model_path(data / "models"))


def already_used(data: Path) -> set[str]:
    """Videos that are in the dataset, were found to have nothing usable, or that you downloaded yourself."""
    used: set[str] = set()
    if (data / "manifest.jsonl").exists():
        used |= {c["video"] for c in dataset.load(data / "manifest.jsonl")}
    for name in ("prepared.txt", "nightly-skipped.txt"):
        if (data / name).exists():
            used |= set((data / name).read_text().splitlines())
    if (data / "raw").exists():
        used |= {p.name for p in (data / "raw").iterdir()}
    return used


def _listed(data: Path, sources_file: Path, sources: list[dict], find, log) -> Iterator[dict]:
    """YouTube videos to consider: first those left from the last search, then a new search."""
    kept = data / "found.jsonl"
    if kept.exists() and kept.stat().st_mtime > sources_file.stat().st_mtime:
        yield from dataset.load(kept)
    found: list[dict] = []
    for source in sources:
        if source["kind"] != "youtube":
            continue
        log(f"{source['name']}: looking for videos")
        try:
            found += find(source, log=log)
        except Exception as e:  # one source that doesn't answer must not stop the others
            log(f"  couldn't look at {source['url']}: {str(e)[:200]}")
    if found:
        kept.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in found))
    yield from found


def take_in(data: Path, sources_file: Path, hours: float, room_gb: float, log=print, find=collect.find, download=collect.download, prepare=prepare) -> dict:
    """Takes up to `hours` hours of new video, using at most about `room_gb` of disk along the way."""
    raw = data / "nightly-raw"
    raw.mkdir(parents=True, exist_ok=True)
    sources = collect.read_sources(sources_file)
    used, tried = already_used(data), set()
    total = {"videos": 0, "video_hours": 0.0, "clips": 0, "clip_hours": 0.0, "problems": 0}

    def fits(seconds: float) -> bool:
        return total["video_hours"] + seconds / 3600 <= hours and seconds / 3600 * GB_PER_HOUR <= room_gb

    def finish(video: str, seconds: float) -> None:
        """Cuts one download into clips, then deletes it."""
        try:
            made = prepare(raw, data)
            total["clips"] += made["clips"]
            total["clip_hours"] += made["hours"]
        except Exception as e:  # a damaged video: leave it out from now on
            log(f"  {video} couldn't be prepared: {str(e)[:200]}")
            total["problems"] += 1
            never_again(video)
        total["videos"] += 1
        total["video_hours"] += seconds / 3600
        shutil.rmtree(raw / video, ignore_errors=True)

    def never_again(video: str) -> None:
        with (data / "nightly-skipped.txt").open("a") as f:
            f.write(video + "\n")

    # What a night that was cut short left behind: finish whole downloads, delete half ones.
    for folder in sorted(p for p in raw.iterdir() if p.is_dir()):
        if (folder / "video.mp4").exists() and (folder / "meta.json").exists() and folder.name not in used:
            finish(folder.name, json.loads((folder / "meta.json").read_text()).get("seconds", 0))
            tried.add(folder.name)
        else:
            shutil.rmtree(folder)

    for source in sources:  # videos of your own, with captions beside them
        if source["kind"] != "folder" or collect.licence_class(source["licence"]) not in USE:
            continue
        for file in sorted(Path(source["path"]).expanduser().glob("*.mp4")):
            video = f"{source['name']}-{file.stem}"
            if video in used | tried or not file.with_suffix(".vtt").exists():
                continue
            tried.add(video)
            try:
                seconds = media.probe(file)[2]
            except (subprocess.CalledProcessError, KeyError, IndexError, ValueError):
                log(f"  {file} can't be opened as a video")
                total["problems"] += 1
                continue
            if fits(seconds):
                collect.take_folder(source, raw, only=file.stem)
                finish(video, seconds)

    for v in _listed(data, sources_file, sources, find, log):
        if total["video_hours"] >= hours:
            break
        if v["id"] in used | tried or not collect.usable(v, USE, CAPTIONS) or not fits(v["seconds"]):
            continue
        tried.add(v["id"])
        log(f"  downloading {v['title'][:60]}")
        try:
            came = download(v, raw)
        except Exception as e:  # no internet, or the video was removed: it may work another night
            log(f"  couldn't download {v['id']}: {str(e)[:200]}")
            total["problems"] += 1
            shutil.rmtree(raw / v["id"], ignore_errors=True)
            continue
        if came:
            finish(v["id"], v["seconds"])
        else:
            never_again(v["id"])  # it came without its captions
            shutil.rmtree(raw / v["id"], ignore_errors=True)
    return {k: round(n, 2) for k, n in total.items()}


def run_separately(data: Path, sources: Path, hours: float, limits, minutes: float, log=print, check_every_s: float = 20) -> dict:
    """Runs `take_in` as its own program and ends it if a limit is reached."""
    room = limits.room_gb()
    if room <= 0:
        return {"skipped": limits.no_room()}
    began = time.monotonic()
    with tempfile.TemporaryDirectory() as tmp:
        result = Path(tmp) / "result.json"
        work = subprocess.Popen([sys.executable, "-m", "akouo_models.newdata", str(data), str(sources), str(hours), str(room), str(result)])
        stopped, full = None, None
        try:
            while True:
                try:
                    code = work.wait(check_every_s)
                    break
                except subprocess.TimeoutExpired:
                    full = limits.no_room()
                    stopped = limits.why_stop() or full or ("its time for tonight was up" if time.monotonic() - began > minutes * 60 else None)
                    if stopped:
                        log(f"New video: stopping, because {stopped}")
                        break
        finally:  # also when the nightly run itself is ended
            if work.poll() is None:
                work.terminate()
                try:
                    work.wait(15)
                except subprocess.TimeoutExpired:
                    work.kill()
                    work.wait()
        if stopped:
            if full:  # half a download must not keep akouo over its limit
                shutil.rmtree(data / "nightly-raw", ignore_errors=True)
            return {"stopped": stopped}
        if code or not result.exists():
            raise RuntimeError("taking in new video ended with an error; the messages above say why")
        return json.loads(result.read_text())


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("data", type=Path)
    p.add_argument("sources", type=Path)
    p.add_argument("hours", type=float)
    p.add_argument("room_gb", type=float)
    p.add_argument("result", type=Path)
    a = p.parse_args(argv)
    from akouo_lips import mouth

    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # end tidily, so files being written are closed whole
    mouth.model_path(a.data / "models")  # fetched once, before any video, so that having no internet doesn't look like a bad video
    a.result.write_text(json.dumps(take_in(a.data, a.sources, a.hours, a.room_gb, log=lambda m: print(m, flush=True))))


if __name__ == "__main__":
    main()
