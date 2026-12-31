"""akouo's own training code: a lip-reading model, a fingerspelling model, and a nightly run."""
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
TRAINING = HERE if (HERE / "pyproject.toml").exists() else Path.cwd()  # the training/ folder
