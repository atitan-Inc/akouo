#!/usr/bin/env bash
# Checks that the Mac app and disk image are signed with a Developer ID and notarized, and that
# the app inside the update .zip (what akouo installs when it updates itself) is too.
# Usage: scripts/check-signing.sh <path to akouo.app> <path to the .dmg> [<path to the update .zip>]
set -euo pipefail
APP="${1:?Usage: check-signing.sh <app> <dmg> [<zip>]}"
DMG="${2:?Usage: check-signing.sh <app> <dmg> [<zip>]}"
ZIP="${3:-}"

echo "› Checking the signatures…"
codesign --verify --deep --strict --verbose=2 "$APP"
codesign --verify --strict --verbose=2 "$DMG"

echo "› Who signed the app:"
DETAILS="$(codesign --display --verbose=2 "$APP" 2>&1)"
echo "$DETAILS" | grep -E '^(Authority|TeamIdentifier)='
if [[ "$DETAILS" != *"Authority=Developer ID Application:"* ]]; then
  echo "The app is not signed with a Developer ID Application certificate." >&2
  exit 1
fi

echo "› Asking Gatekeeper…"
spctl --assess --type execute --verbose=2 "$APP"
# The disk image is what people download and open, so Gatekeeper is asked about it too.
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"

echo "› Checking Apple's notarization tickets…"
xcrun stapler validate "$APP"
xcrun stapler validate "$DMG"

if [ -n "$ZIP" ]; then
  echo "› Checking the app inside the update .zip…"
  if [ ! -s "$ZIP" ]; then
    echo "The update .zip is missing: $ZIP" >&2
    exit 1
  fi
  UNPACKED="$(mktemp -d)"
  trap 'rm -rf "$UNPACKED"' EXIT
  ditto -x -k "$ZIP" "$UNPACKED"
  ZIPPED_APP="$UNPACKED/$(basename "$APP")"
  codesign --verify --deep --strict --verbose=2 "$ZIPPED_APP"
  if [[ "$(codesign --display --verbose=2 "$ZIPPED_APP" 2>&1)" != *"Authority=Developer ID Application:"* ]]; then
    echo "The app inside the update .zip is not signed with a Developer ID Application certificate." >&2
    exit 1
  fi
  spctl --assess --type execute --verbose=2 "$ZIPPED_APP"
  xcrun stapler validate "$ZIPPED_APP"
fi
echo "✓ Signed and notarized."
