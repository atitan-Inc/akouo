#!/bin/bash
# Makes the nightly training run start by itself on a Mac.
#
#   scripts/install-nightly-mac.sh              install, or update after changing nightly.toml
#   scripts/install-nightly-mac.sh --uninstall  remove it (models, data and history stay)
#   scripts/install-nightly-mac.sh --print      only show the schedule file; changes nothing
set -euo pipefail

training="$(cd "$(dirname "$0")/.." && pwd)"
settings="${AKOUO_NIGHTLY_SETTINGS:-$training/nightly.toml}"
python="$training/.venv/bin/python"
label="ai.akouo.training"
plist="$HOME/Library/LaunchAgents/$label.plist"

make_plist() {
  if [ ! -x "$python" ]; then
    echo "The training tool isn't set up yet. See Setup in training/README.md." >&2
    exit 1
  fi
  (cd "$training" && "$python" -m akouo_models.launchd "$settings" "$training/runs")
}

case "${1:-}" in
  --print)
    make_plist
    exit 0
    ;;
  "" | --uninstall) ;;
  *)
    echo "Use no option to install, --uninstall to remove, or --print to look." >&2
    exit 2
    ;;
esac

if [ "$(uname)" != "Darwin" ]; then
  echo "This only works on a Mac. Elsewhere, have your system's scheduler run: akouo-train nightly" >&2
  exit 1
fi

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$plist"
  echo "The nightly run is removed. Your data, models and history are still in $training."
  exit 0
fi

made="$(make_plist)" # made first, so a mistake in nightly.toml leaves the old schedule alone
mkdir -p "$training/runs" "$(dirname "$plist")"
printf '%s\n' "$made" > "$plist"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Installed. It starts every night at the start_hour in $settings."
echo "What it did:  .venv/bin/akouo-train status"
echo "Its messages: $training/runs/nightly.log"
