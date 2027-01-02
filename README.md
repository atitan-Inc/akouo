# akouo

[![Latest release](https://img.shields.io/github/v/release/atitan-Inc/akouo?label=release)](https://github.com/atitan-Inc/akouo/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/atitan-Inc/akouo/total?label=downloads)](https://github.com/atitan-Inc/akouo/releases)
[![Build](https://github.com/atitan-Inc/akouo/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/atitan-Inc/akouo/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/github/license/atitan-Inc/akouo)](LICENSE)
![Mac, Windows and Linux](https://img.shields.io/badge/platform-Mac%20%7C%20Windows%20%7C%20Linux-1b1b1b)

**Speak, point, work.** Use your computer with your voice, lips and hands. Talk, mouth the words silently or make your own signs, and the text is typed wherever your cursor is: email, Slack, docs, the terminal, anything. On Mac and Windows, your hands can be the mouse too.

akouo is made by aTitan. Speech and hand tracking run on your own computer. Silent dictation sends a short clip to OpenAI, and AI cleanup or cloud speech-to-text, if you turn them on, use the service you pick. The downloadable app also shares silent dictation clips with aTitan unless you turn that off: see [Privacy and training data](#privacy-and-training-data).

- **Dictate anywhere.** Hold **fn, control, option or cmd** (or any key you pick) to talk, or press **Ctrl/⌘ + Shift + Space** to start and stop hands-free. **Esc** cancels.
- **Dictate silently.** Mouth the words without a sound and akouo reads your lips with the camera, using OpenAI and your own API key.
- **Type by signing.** Teach akouo your own signs for words and phrases, and fingerspell the rest. Camera pictures and hand movements never leave this computer. The text is handled like any other dictation. It is not sign language translation.
- **Use your hands as the mouse (Mac and Windows).** Point to move, pinch to click, tilt your thumb to scroll. Other gestures start dictation, switch desktops, move windows, open apps or press any keys, and you can change what each one does. Teach it your hands in about two minutes. Camera pictures never leave this computer.
- **99 languages supported.** Works best in widely spoken languages; larger speech models do better in the rest. Auto-detects what you're speaking, or pin a language. Optionally translate into English (offline) or into any language (with AI cleanup).
- **Clean text, not raw transcripts.** Fillers ("um", "euh", "えーと"…) are removed, spacing and capitals fixed. Say "new line" or "new paragraph". Turn on AI cleanup to fix grammar, drop false starts and format lists.
- **Your choice of AI.** Apple Intelligence on your Mac, open-source models on your own computer (Qwen, Llama, Gemma, Mistral, DeepSeek via Ollama or LM Studio), or Claude, ChatGPT, Gemini, Grok, Perplexity, Mistral, DeepSeek, Groq and OpenRouter with your own API key. Keys are stored in your system keychain.
- **Transcription history.** Search, filter by language, copy, re-clean, see the original, export to Markdown, CSV or JSON.
- **Dictionary.** Custom vocabulary (names, brands, jargon) and replacements ("my email" → `you@company.com`).
- **Connections.** Use cloud speech-to-text (OpenAI or Groq with your key, or your own server) instead of the on-device engine, pick your AI model, and send every transcription to a webhook (Zapier, Make, n8n).
- **App in 7 languages.** English, Español, Français, Deutsch, Português, 日本語, 中文.
- **Mac, Windows and Linux.** Light and dark mode, tray icon, floating recording pill, start/stop sounds, launch at login.

## Download

- **Mac (Apple silicon, M1 and later):** [akouo-mac-apple-silicon.dmg](https://github.com/atitan-Inc/akouo/releases/latest/download/akouo-mac-apple-silicon.dmg)
- **Windows:** [akouo-windows-setup.exe](https://github.com/atitan-Inc/akouo/releases/latest/download/akouo-windows-setup.exe)

The Mac app is signed and notarized by Apple. The Windows installer isn't signed by Microsoft yet: the first time you open it, choose More info → Run anyway.

### Updates

The downloadable app updates itself. It looks at this repository's releases shortly after it opens and every six hours, downloads a newer version in the background, and installs it the next time akouo quits. It never restarts by itself: when an update is ready you get a **Restart** button (in the app and in the tray menu), which is refused while you are dictating. The check sends no information about you or what you dictate; GitHub sees what any download shows (your computer's internet address), and the request can name the akouo version you have. Turn it off with **Settings → System → Update automatically** (in a copy that can only tell you about a new version, the switch reads **Check for new versions automatically**); with it off akouo does not check by itself. **Check now** is in the same place and still works.

- **Windows:** updates install by themselves. The desktop shortcut is made when akouo is first installed; if you delete it, neither an update nor installing again puts it back.
- **Mac:** updates install by themselves. If your copy is from before the Mac app was signed, download the new version and install it by hand once; later updates install by themselves.
- **A copy you build from this source** never checks for updates.

## Plans

The downloadable app has a Free plan (2,000 words and 10 silent dictations a week), **Pro** ($4.99 a month billed yearly, or $7.49 monthly) and **Ultra** ($9.99 a month billed yearly, or $12.49 monthly). Upgrade in Settings → Plans and Billing.

**Building akouo yourself from this repo is free, with everything unlocked.** Limits apply only to the official downloads, which are built with `MAIN_VITE_AKOUO_OFFICIAL=1`.

## Privacy and training data

Your dictations, audio, history and summaries stay on your computer. In the downloadable app, silent dictation clips (with what akouo read and your correction) are shared to train akouo's own lip-reading model, as the [Terms of Service](https://akouo-ai.vercel.app/terms#training) explain. Turn it off anytime in Settings → Data and Privacy. A copy you build from this source never shares anything.

## MCP

akouo can run an MCP server on your computer, so AI tools such as Claude, Claude Code and Cursor can read your daily summaries and search what you dictated. Turn it on in Settings → MCP and copy the setup for your app. It listens on `127.0.0.1` only and needs the access key shown there.

Website: the landing page and akouo's small server (sign-in codes, billing) live in [`site/`](site) and are deployed on Vercel by Cloud Build ([`cloudbuild.vercel.yaml`](cloudbuild.vercel.yaml)): merging to `main` puts it live, and commenting `/gcbrun(<commit id>)` on a pull request builds a preview (its Cloud Build check shows the exact text). To release the app, set the version in `package.json`, merge, and push a matching tag such as `v0.3.0`; it is published only if both the Mac and Windows builds pass.

## Quick start (from source)

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/atitan-Inc/akouo.git
cd akouo
npm install
npm run dev
```

`npm install` also fetches the hand tracker's model, which signing uses. If that download failed, run `npm run setup:hands` to fetch it again.

Then set up the akouo speech engine (one time). On a Mac the easiest way is `npm run app:mac` (below), which builds the engine into the app. On Windows or Linux run `npm run setup:engine` (needs `git`, `cmake` and a C++ compiler). For hand mouse on Windows, also run `npm run setup:windows`, which needs nothing else.

Open **Models** and download a model. **Base** (142 MB) is fast and a good first try; **Large v3 Turbo (compressed)** (574 MB) is the most accurate multilingual choice for everyday use.

**Apple Intelligence (optional, Mac).** On macOS 26 or later with Apple Intelligence turned on, run `npm run setup:apple` once, then pick **Apple Intelligence** in **Connections → AI cleanup**.

**Permissions on a Mac.** Allow **Microphone** when asked, and add akouo (or your Terminal while developing) under **System Settings → Privacy & Security → Accessibility** so it can paste and hear the hold-to-talk key. The Home page shows a checklist with a **Fix** button for each.

### Install it as a Mac app

```bash
npm run app:mac
```

This builds akouo, puts it in your **Applications** folder and opens it. From then on, open it like any app: Launchpad, Spotlight (⌘ Space, type "akouo"), or drag it to your Dock. Run the same command after `git pull` to update it. If you have `cmake` (`brew install cmake`), the speech engine is built into the app so it doesn't need Homebrew.

Because each build is a new copy, macOS may ask again for **Microphone** and **Accessibility** after an update. In **System Settings → Privacy & Security → Accessibility**, remove the old akouo entry and add the new one.

### Installers for other people

```bash
npm run dist:mac        # or dist:win / dist:linux
```

**On a Mac without a Developer ID certificate, plain `npm run dist:mac` leaves the app unsigned, and macOS may refuse to open it:** use `npm run app:mac`, or run `npm run dist:mac -- -c.mac.identity=- -c.mac.notarize=false -c.mac.hardenedRuntime=false`.

Installers land in `dist/`. GitHub also builds the Mac installer on every push (Actions → Build Mac app → Artifacts), and attaches it to a Release when you push a version tag like `v0.2.0`. GitHub signs and notarizes the Mac app with an Apple Developer ID when the five signing secrets are set ([how to set them](docs/signing-the-mac-app.md)); without them it is signed for one Mac only. The Windows installer adds a desktop shortcut.

A version tag also attaches the files the app reads to update itself: `latest-mac.yml`, `akouo-mac-apple-silicon.zip` and its `.blockmap` for the Mac, and `latest.yml` and `akouo-windows-setup.exe.blockmap` for Windows. The build stops if one is missing, or if the tag is not `v` + the version in `package.json`. Nothing is published from a build without a tag.

## How it works

```
 hold key ──▶ floating pill records the mic (16 kHz WAV)
                    │
                    ▼
   speech-to-text: akouo speech engine on your computer   (or OpenAI / Groq / your own server)
                    │  text + detected language
                    ▼
   cleanup: offline rules ─▶ optional AI model (Apple / open-source / Claude, ChatGPT, Gemini, Grok…)
                    │  dictionary, voice commands, translation
                    ▼
   paste at your cursor · save to history · optional webhook
```

| Folder | What's in it |
| --- | --- |
| `src/main/` | The background app: hotkeys (`hotkeys.ts`), the dictation pipeline (`dictation.ts`), speech engines (`transcribe/`), cleanup (`cleanup.ts`), pasting (`paste.ts`), model downloads (`models.ts`), saved data (`store.ts`) |
| `src/preload/` | The safe bridge between the UI and the background app |
| `src/renderer/` | The UI (React): Home, History, Dictionary, Models, Connections, Settings, and the recording pill (`overlay.tsx`, `recorder.ts`) |
| `src/shared/` | Code used on both sides: settings, languages, model list, text cleanup, WAV encoding |
| `tests/` | Unit tests (`npm test`) |
| `training/` | Builds training data and trains akouo's own lip-reading and fingerspelling models, by hand or every night ([read more](training/README.md)) |

**Your data** lives in the app's data folder (Settings → Open data folder): `settings.json`, `history.json`, downloaded models, and `secrets.json` with any API keys, encrypted with your system keychain. Audio is deleted right after transcription unless you turn on **Keep audio recordings**.

## Design

Simple and monochrome: a #f9f9f9 background, #1b1b1b text, #3f4142 for secondary text and #c3c3c3 for the quietest details, white cards and black pill buttons. DM Sans for the akouo name, titles and buttons; Inter for everything you read. Both fonts are bundled, so they work offline. The app icon is akouo's waveform mark on black-to-grey glass. A dark theme is in Settings. The layout adapts from small windows (the sidebar shrinks to icons) to large screens. All colours are tokens at the top of `src/renderer/src/styles.css`.

## Development

```bash
npm run dev        # run with live reload
npm test           # unit tests
npm run typecheck  # type check everything
npm run build      # production build into out/
```

## Roadmap ideas

- Edit mode: highlight text and say "make this shorter" or "turn this into bullets"
- Per-app styles (casual in Slack, formal in email) using the focused app's name
- Streaming transcription so words appear while you speak
- Voice activity detection to trim silence before transcribing
- Bundled speech engine builds for Windows and Linux installers

## License

MIT. akouo includes open-source components under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
