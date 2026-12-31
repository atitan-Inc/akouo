"""The record of every run, runs/history.jsonl, and how it reads in plain words."""
import json
from datetime import datetime
from pathlib import Path

NAMES = {"lips-tiny": "Lip model (tiny)", "lips-base": "Lip model (base)", "spelling": "Fingerspelling model"}
UNITS = {"spelling": "letters"}


def add(runs: Path, entry: dict) -> None:
    runs.mkdir(parents=True, exist_ok=True)
    with (runs / "history.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def read(runs: Path) -> list[dict]:
    """Every run, oldest first. A line cut short by a crash is passed over."""
    path = runs / "history.jsonl"
    out = []
    for line in path.read_text(encoding="utf-8").splitlines() if path.exists() else []:
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out


def _percent(share: float) -> str:
    return f"{100 * share:.1f}%"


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
        said += f"{_percent(r['score'])} of {unit} wrong on people it never trained on. "
        if r["best_before"] is None:
            said += "This is the first scored model, so it is the best so far."
        elif r["new_best"]:
            said += f"Better than the best before ({_percent(r['best_before'])}), so it is the new best."
        else:
            said += f"Not better than the best ({_percent(r['best_before'])}), so the best was kept."
    return f"{title}: {said[0].upper()}{said[1:]}"


def _data(r: dict) -> str:
    if "error" in r:
        return f"New video: something went wrong ({r['error']})"
    if "skipped" in r:
        return f"New video: none taken, because {r['skipped']}."
    if "stopped" in r:
        return f"New video: stopped early because {r['stopped']}. Clips finished before that are kept."
    return f"New video: {r['videos']} videos ({r['video_hours']:.1f} hours) gave {r['clips']} clips ({r['clip_hours']:.1f} hours)." + (
        f" {r['problems']} couldn't be used." if r["problems"] else "")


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


def status(runs: Path, most: int = 7) -> str:
    entries = read(runs)
    lines = []
    for name, title in NAMES.items():
        best = runs / name / "best.json"
        if best.exists():
            b = json.loads(best.read_text())
            lines.append(f"{title}, best so far: {_percent(b['score'])} of {b['unit']} wrong ({b['scored_on']} test recordings, {b['when']})")
        elif (runs / name / "last.pt").exists():
            lines.append(f"{title}: trained, but not scored yet")
    lines = lines or ["No model has been trained yet."]
    if entries:
        lines += ["", f"The last {min(most, len(entries))} of {len(entries)} runs, newest first:", ""] + [in_words(e) for e in entries[::-1][:most]]
    else:
        lines += ["", "The nightly run has not run yet."]
    return "\n".join(lines)
