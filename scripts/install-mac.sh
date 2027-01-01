#!/usr/bin/env bash
# Builds akouo as a normal Mac app, puts it in /Applications and opens it.
# Run it again any time after pulling new code to update the installed app.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ "$(uname)" != "Darwin" ]; then echo "This installer is for Mac. On Windows or Linux run: npm run dist"; exit 1; fi

echo "› Installing building blocks…"
npm install --include=dev --no-audit --no-fund
node node_modules/electron/install.js >/dev/null 2>&1 || true

mkdir -p bin
if [ ! -x bin/akouo-engine ]; then
  if ! command -v cmake >/dev/null && command -v brew >/dev/null; then
    echo "› Installing cmake (needed once to build the speech engine)…"
    brew install cmake
  fi
  echo "› Building the akouo speech engine into the app (one time, a few minutes)…"
  bash scripts/setup-engine.sh || echo "  Couldn't build the speech engine. Install cmake (brew install cmake) and run this again."
fi
bash scripts/setup-apple.sh || echo "  Apple Intelligence helper skipped (needs macOS 26 and Xcode)."

echo "› Checking the hand tracker (for signing)…"
node scripts/setup-hands.mjs --strict

echo "› Building akouo.app…"
npx electron-vite build
ARCH="$(uname -m)"; [ "$ARCH" = "x86_64" ] && ARCH="x64"
# With an Apple "Developer ID Application" certificate in the keychain, electron-builder signs
# everything inside the app with it. Without one, it signs for this Mac only.
DEVELOPER_ID=0
if [[ "$(security find-identity -v -p codesigning)" == *'"Developer ID Application:'* ]]; then DEVELOPER_ID=1; fi
if [ "$DEVELOPER_ID" = 1 ]; then
  # Notarizing is only needed for downloads, not for a copy built on this Mac.
  npx electron-builder --mac dir --"$ARCH" --publish never -c.mac.notarize=false -c.mac.forceCodeSigning=true
else
  npx electron-builder --mac dir --"$ARCH" --publish never \
    -c.mac.identity=- -c.mac.notarize=false -c.mac.hardenedRuntime=false
fi

APP="$(ls -d dist/mac*/akouo.app | head -1)"

# macOS remembers Microphone and Accessibility permission per code signature. A plain local
# signature changes with every build, which silently cancels those permissions after each
# update. Signing with a fixed identity requirement keeps one approval working across builds.
# A Developer ID signature already stays the same across builds, so it is left as it is.
if [ "$DEVELOPER_ID" = 1 ]; then
  echo "› Checking the Developer ID signature…"
  codesign --verify --deep --strict "$APP"
else
  echo "› Signing akouo so macOS keeps its permissions across updates…"
  codesign --force --sign - \
    --requirements '=designated => identifier "tech.atitan.akouo"' \
    "$APP"
  codesign --verify "$APP"
fi
echo "› Installing to /Applications…"
osascript -e 'tell application "akouo" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf /Applications/akouo.app
cp -R "$APP" /Applications/

# Clear any Accessibility entry left by an earlier build, so the approval below sticks.
if [ ! -f "$HOME/.akouo-signing-v2" ]; then
  tccutil reset Accessibility tech.atitan.akouo >/dev/null 2>&1 || true
  touch "$HOME/.akouo-signing-v2"
  echo "  macOS will ask once for Accessibility. Switch akouo on in the window that opens."
fi
open /Applications/akouo.app
echo "✓ akouo is installed. Open it from Launchpad, Spotlight (⌘ Space, type akouo) or drag it to your Dock."
