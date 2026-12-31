"""Takes in new lip video at night, through the data tool (akouo_lips).

It works in its own folder, data/nightly-raw. What you download by hand into data/raw is never
prepared or deleted here. Videos are taken one at a time: download, cut into clips, delete the
download, next. Nothing outside that folder is ever deleted. Only videos with an open licence and captions written by a person are taken.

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

from akouo_lips import collect, dataset, files, media

IN_A_ROW = 3  # failures one after another that end the night: something is wrong that more videos won't fix
MOST_TRIES = 3  # nights a video that can't be prepared is tried before it is left out for good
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
        files.write(kept, "".join(json.dumps(v, ensure_ascii=False) + "\n" for v in found))
    yield from found


def _inside(raw: Path, video: str) -> bool:
    """Whether this name is a plain folder inside akouo's own downloads folder, and so safe to write and delete."""
    folder = raw / video
    return folder != raw and not folder.is_symlink() and folder.resolve().parent == raw.resolve()


def _delete(raw: Path, video: str) -> None:
    if not _inside(raw, video):
        raise ValueError(f"{raw / video} is not inside akouo's own downloads folder, so it was not deleted")
    shutil.rmtree(raw / video, ignore_errors=True)


def _read_failed(path: Path) -> dict[str, int]:
    """How many nights each video could not be used. A damaged file only means that counting starts again."""
    try:
        return {str(k): int(n) for k, n in json.loads(path.read_text()).items()}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


class _Enough(Exception):
    """Too many failures one after another."""


def take_in(data: Path, sources_file: Path, hours: float, room_gb: float, log=print, find=collect.find, download=collect.download, prepare=prepare) -> dict:
    """Takes up to `hours` hours of new video, using at most about `room_gb` of disk along the way."""
    raw = data / "nightly-raw"
    raw.mkdir(parents=True, exist_ok=True)
    sources = collect.read_sources(sources_file)
    used, tried = already_used(data), set()
    failed = _read_failed(data / "nightly-failed.json")
    total = {"videos": 0, "video_hours": 0.0, "clips": 0, "clip_hours": 0.0, "problems": 0, "too_long": 0}
    in_a_row = 0

    def fits(video: str, seconds: float) -> bool:
        if seconds / 3600 > hours:
            total["too_long"] += 1
            tried.add(video)
            log(f"  {video} is {seconds / 3600:.1f} hours long, more than the {hours:g} hours a night may take (new_video_hours), so it is passed over")
            return False
        return total["video_hours"] + seconds / 3600 <= hours and seconds / 3600 * GB_PER_HOUR <= room_gb

    def never_again(video: str) -> None:
        files.append(data / "nightly-skipped.txt", [video])

    def failure(video: str, why: str, for_good: bool) -> None:
        """Notes a video that failed. Damaged ones are given up after MOST_TRIES nights; failed downloads never are."""
        nonlocal in_a_row
        total["problems"] += 1
        in_a_row += 1
        failed[video] = failed.get(video, 0) + 1
        if for_good and failed[video] >= MOST_TRIES:
            log(f"  {why}. That was night {failed[video]}, so it is left out from now on")
            never_again(video)
            del failed[video]
        else:
            log(f"  {why}. It is tried again another night")
        files.write(data / "nightly-failed.json", json.dumps(failed))
        if in_a_row >= IN_A_ROW:
            raise _Enough

    def finish(video: str, seconds: float) -> None:
        """Cuts one download into clips, then deletes it."""
        nonlocal in_a_row
        try:
            made = prepare(raw, data)
        except Exception as e:
            _delete(raw, video)
            failure(video, f"{video} couldn't be prepared: {str(e)[:200]}", for_good=True)
            return
        _delete(raw, video)
        in_a_row = 0
        if failed.pop(video, None):
            files.write(data / "nightly-failed.json", json.dumps(failed))
        total["clips"] += made["clips"]
        total["clip_hours"] += made["hours"]
        total["videos"] += 1
        total["video_hours"] += seconds / 3600

    def take(v: dict) -> None:
        tried.add(v["id"])
        log(f"  downloading {v['title'][:60]}")
        try:
            came = download(v, raw)
        except Exception as e:  # no internet, or the video was removed
            _delete(raw, v["id"])
            failure(v["id"], f"couldn't download {v['id']}: {str(e)[:200]}", for_good=False)
            return
        if came:
            finish(v["id"], v["seconds"])
        else:
            log(f"  {v['id']} came without its captions, so it is left out from now on")
            never_again(v["id"])
            _delete(raw, v["id"])

    def all_of_it() -> None:
        # What a night that was cut short left behind: finish whole downloads, delete half ones.
        for folder in sorted(p for p in raw.iterdir() if p.is_dir() and _inside(raw, p.name)):
            whole = (folder / "video.mp4").exists() and folder.name not in used
            try:
                seconds = json.loads((folder / "meta.json").read_text()).get("seconds", 0) if whole else 0
            except (OSError, ValueError, AttributeError):
                whole = False
            if whole:
                tried.add(folder.name)
                finish(folder.name, seconds)
            else:
                _delete(raw, folder.name)

        for source in sources:  # videos of your own, with captions beside them
            if source["kind"] != "folder" or collect.licence_class(source["licence"]) not in USE:
                continue
            for file in sorted(Path(source["path"]).expanduser().glob("*.mp4")):
                video = f"{source['name']}-{file.stem}"
                if video in used | tried or not file.with_suffix(".vtt").exists():
                    continue
                if not _inside(raw, video):
                    log(f"  the source name {source['name']!r} can't be used for a folder: leave out / and .. in sources.toml")
                    total["problems"] += 1
                    break
                try:
                    seconds = media.probe(file)[2]
                except (subprocess.CalledProcessError, KeyError, IndexError, ValueError):
                    tried.add(video)
                    failure(video, f"{file} can't be opened as a video", for_good=True)
                    continue
                if fits(video, seconds):
                    tried.add(video)
                    collect.take_folder(source, raw, only=file.stem)
                    finish(video, seconds)

        again = []  # videos that failed before go last, so they can't hold up the others
        for v in _listed(data, sources_file, sources, find, log):
            if total["video_hours"] >= hours:
                return
            if v["id"] in used | tried or not collect.usable(v, USE, CAPTIONS) or not _inside(raw, v["id"]):
                continue
            if v["id"] in failed:
                tried.add(v["id"])
                again.append(v)
            elif fits(v["id"], v["seconds"]):
                take(v)
        for v in again:
            if fits(v["id"], v["seconds"]):
                take(v)

    try:
        all_of_it()
    except _Enough:
        log(f"  {IN_A_ROW} videos in a row failed, so no more are tried tonight")
        total["gave_up"] = True
    return {k: round(n, 2) if isinstance(n, float) else n for k, n in total.items()}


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
