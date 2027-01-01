"""The nightly run's settings, from nightly.toml. See nightly.example.toml for what each one means."""
import tomllib
from dataclasses import dataclass, fields
from pathlib import Path

from .networks import LIP_SIZES


@dataclass(frozen=True)
class Settings:
    start_hour: int = 2
    finish_hour: int = 7
    train_minutes: float = 60
    new_video_hours: float = 1
    new_video_minutes: float = 90
    max_disk_gb: float = 50
    min_free_gb: float = 20
    on_battery: bool = False
    lip_size: str = "tiny"
    sources: str = "sources.toml"


def read(path: Path) -> Settings:
    """Raises ValueError, with a message in plain words, if something in the file can't be used."""
    if not path.exists():
        raise ValueError(f"There is no {path}. Copy nightly.example.toml to nightly.toml first.")
    try:
        given = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as e:
        raise ValueError(f"{path} can't be read: {e}") from None
    known = {f.name: f.type for f in fields(Settings)}
    for name, value in given.items():
        if name not in known:
            raise ValueError(f"{path}: there is no setting called {name}. The settings are: {', '.join(known)}.")
        kind = {int: int, float: (int, float), bool: bool, str: str}[known[name]]
        if not isinstance(value, kind) or (isinstance(value, bool) and known[name] is not bool):
            words = {int: "a whole number", float: "a number", bool: "true or false", str: "text in quotes"}[known[name]]
            raise ValueError(f"{path}: {name} should be {words}.")
        if known[name] in (int, float) and not 0 <= value < float("inf"):
            raise ValueError(f"{path}: {name} can't be below zero or endless.")
    s = Settings(**given)
    if s.start_hour > 23 or s.finish_hour > 23 or s.start_hour == s.finish_hour:
        raise ValueError(f"{path}: start_hour and finish_hour are hours from 0 to 23, and can't be the same.")
    if s.lip_size not in LIP_SIZES:
        raise ValueError(f"{path}: lip_size can be {' or '.join(LIP_SIZES)}.")
    return s
