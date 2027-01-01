"""The record of every run, runs/history.jsonl, and how it reads in plain words."""
import json
import os
from datetime import datetime
from pathlib import Path

from akouo_lips import files

NAMES = {"lips-tiny": "Lip model (tiny)", "lips-base": "Lip model (base)", "spelling": "Fingerspelling model",
         "lips-tiny-research": "Lip model (tiny, research only)", "lips-base-research": "Lip model (base, research only)"}
KINDS = {"unseen": "on people never seen in training", "own": "on your own clips"}
KEEP_LOGS = 7  # nights
UNITS = {"spelling": "letters"}


def add(runs: Path, entry: dict) -> None:
    files.append(runs / "history.jsonl", [json.dumps(entry, ensure_ascii=False)])


def read(runs: Path) -> list[dict]:
    """Every run, oldest first. A line cut short by a crash is passed over."""
    path = runs / "history.jsonl"
    return files.read_jsonl(path) if path.exists() else []


def _percent(share: float) -> str:
    return f"{100 * share:.1f}%"


def scores_in_words(kinds: dict[str, float], unit: str) -> str:
    """For example "31.0% of sounds wrong on people never seen in training, 12.0% on your own clips"."""
    said = [f"{_percent(share)} {f'of {unit} wrong ' if n == 0 else ''}{KINDS[kind]}" for n, (kind, share) in enumerate(kinds.items())]
    return ", and ".join(said)


def model_in_words(name: str, r: dict) -> str:
    title, unit = NAMES.get(name, name), UNITS.get(name, "sounds")
    if "error" in r:
        return f"{title}: something went wrong ({r['error']})"
    said = f"trained {r['minutes']:.0f} minutes, {r['steps']} steps, on {r['recordings']} recordings. " if r.get("steps") else ""
    if "stopped" in r:
        said += f"Stopped early because {r['stopped']}."
    elif "skipped" in r:
        said += f"Not trained: {r['skipped']}."
    elif "not_scored" in r:
        said += f"Not scored: {r['not_scored']}."
    else:
        said += f"{scores_in_words(r['kinds'], unit)}. "
        by = "" if r["by"] == "unseen" else ", judged on your own clips because there is nobody else to test on yet"
        if r["best_before"] is None:
            said += f"This is the first model scored this way, so it is the best so far{by}."
        elif r["new_best"]:
            said += f"Better than the best before ({_percent(r['best_before'])}), so it is the new best{by}."
        else:
            said += f"Not better than the best ({_percent(r['best_before'])}), so the best was kept{by}."
    left = [f"{why} ({n})" for why, n in r.get("left_out", {}).items()]
    if left:
        said += f" Left out: {'; '.join(left)}."
    return f"{title}: {said[0].upper()}{said[1:]}"


def _data(r: dict) -> str:
    if "error" in r:
        return f"New video: something went wrong ({r['error']})"
    if "skipped" in r:
        return f"New video: none taken, because {r['skipped']}."
    if "stopped" in r:
        return f"New video: stopped early because {r['stopped']}. Clips finished before that are kept."
    return f"New video: {r['videos']} videos ({r['video_hours']:.1f} hours) gave {r['clips']} clips ({r['clip_hours']:.1f} hours)." + (
        f" {r['problems']} couldn't be used." if r["problems"] else "") + (
        f" {r['too_long']} were passed over because they are longer than a night may take (new_video_hours)." if r.get("too_long") else "") + (
        " It stopped after 3 failures in a row." if r.get("gave_up") else "")


def in_words(entry: dict) -> str:
    began = datetime.fromisoformat(entry["started"])
    title = f"{began.day} {began:%B %Y, %H:%M}"
    if "not_run" in entry:
        return f"{title}: did not run, because {entry['not_run']}."
    lines = [f"{title} to {datetime.fromisoformat(entry['finished']):%H:%M}"]
    if "data" in entry:
        lines.append("  " + _data(entry["data"]))
    lines += ["  " + model_in_words(name, r) for name, r in entry.get("models", {}).items()]
    if "ended" in entry:
        lines.append(f"  The run ended early: {entry['ended']}.")
    return "\n".join(lines)


def _entry(entry: dict) -> str:
    try:
        return in_words(entry)
    except (KeyError, TypeError, ValueError, AttributeError):
        return "A run whose record is damaged."


def _best(runs: Path, name: str) -> str | None:
    if (runs / name / "best.pt").exists():
        try:
            from .improve import best_record

            b = best_record(runs / name)
            kinds = scores_in_words({k: v["score"] for k, v in b["kinds"].items()}, b["unit"])
            chosen = "" if b["by"] == "unseen" else ", chosen by the score on your own clips"
            return f"{NAMES[name]}, best so far: {kinds} ({', '.join(str(v['recordings']) for v in b['kinds'].values())} test recordings, {b['when']}){chosen}"
        except Exception:  # status must always answer, whatever state the files are in
            return f"{NAMES[name]}: there is a best model, but its score can't be read"
    return f"{NAMES[name]}: trained, but not scored yet" if (runs / name / "last.pt").exists() else None


def status(runs: Path, most: int = 7) -> str:
    entries = read(runs)
    lines = [line for line in (_best(runs, name) for name in NAMES) if line] or ["No model has been trained yet."]
    if entries:
        lines += ["", f"The last {min(most, len(entries))} of {len(entries)} runs, newest first:", ""] + [_entry(e) for e in entries[::-1][:most]]
    else:
        lines += ["", "The nightly run has not run yet."]
    return "\n".join(lines)


def new_log(path: Path) -> None:
    """Gives this night its own log file and keeps the last few: nightly.log, nightly.1.log, nightly.2.log and so on.

    Everything printed from here on, also by programs this one starts, goes into the new file.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    older = [path, *(path.with_suffix(f".{n}{path.suffix}") for n in range(1, KEEP_LOGS))]
    for newer, old in list(zip(older, older[1:]))[::-1]:
        if newer.exists():
            os.replace(newer, old)
    f = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
    os.dup2(f, 1)
    os.dup2(f, 2)
    os.close(f)
