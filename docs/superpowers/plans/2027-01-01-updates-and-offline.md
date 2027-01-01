# Automatic updates and working offline: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The official app updates itself from GitHub Releases, and a dictation made offline is cleaned (and, where possible, transcribed) by what is on the computer.

**Architecture:** Offline cleanup reuses the Auto chooser with the scope forced to the computer. Updates live in one main-process module (`src/main/updates.ts`) wrapping `electron-updater`, with a small pure state machine in shared code so the wording and rules are testable.

**Tech Stack:** Electron, React, TypeScript, vitest, electron-builder, electron-updater (new).

**Spec:** `docs/superpowers/specs/2027-01-01-updates-and-offline-design.md` (binding).

## Global Constraints

- No new path may send dictated text off the computer. Existing privacy tests are not weakened.
- Online behaviour of cleanup is unchanged. No network probe is added before the first attempt; offline is `net.isOnline() === false` or a could-not-reach failure of a cloud attempt.
- At most two AI attempts per dictation.
- The updater never restarts akouo by itself and never during a recording or while a dictation is being processed.
- Builds from source (`OFFICIAL` false) never check for updates. Mac builds not signed with a Developer ID never download or install; they only notify.
- Existing installer names (`akouo-mac-apple-silicon.dmg`, `akouo-windows-setup.exe`) and the release upload of those two files keep working. The no-secrets build path keeps working.
- All new user-facing text goes through i18n in all seven languages, in plain words. `npm test` and `npm run typecheck` pass after every task.

## Review Focus

- Offline with Auto off and a cloud usual service, one local model installed: expect that model, with the note.
- Offline with nothing on the computer: expect basic cleanup and today's note, no crash.
- Network drops mid-request (first attempt throws could-not-reach): expect the on-computer fallback, not a second cloud service.
- Update downloaded while recording: expect no restart; Restart button refused with a plain message.
- Unsigned Mac build with a newer release: expect a notice and the download page, never a download.

---

### Task 1: Working offline

**Files:**
- Modify: `src/shared/auto.ts`, `src/main/cleanup.ts`, `src/main/ai.ts`, `src/main/transcribe/index.ts`, `src/main/dictation.ts`, `src/shared/autoRows.ts`, `src/renderer/src/components/AutoPanel.tsx`, `src/renderer/src/pages/Settings.tsx`, i18n files
- Test: `tests/auto.test.ts`, `tests/cleanup.test.ts`, `tests/engine.test.ts` or a new `tests/offline.test.ts`

**Interfaces:**
- `AiError` gains `readonly unreachable?: boolean`, set by `networkError` (could not reach the service) and never for HTTP errors.
- `chooseAttempts(settings, language, available, opts?: { offline?: boolean; skip?: ... })`: with `offline: true` it returns only on-computer attempts (the device-scope pick for the language, then the usual service if it is on the computer), whether Auto is on or off. Keep whatever `skip` parameter already exists.
- `cleanup()` decides offline from an injected `isOnline(): boolean` (default Electron `net.isOnline`), so tests can set it.
- `transcribe()` gains the same injected check; returns `{ text, language, note? }`.

- [ ] **Step 1: Failing tests** for each Review Focus case that concerns offline, plus: online results identical to before for every existing case (run the existing suite unchanged); offline never yields a provider for which `onDevice` is false (extend the exhaustive sweep with `offline: true`, Auto on and off, both scopes); an HTTP 500 from a cloud service is not treated as offline; cloud speech-to-text offline with engine and model present uses the local engine and returns a note; without them the existing error.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement. Notes and the one-line explanation in the Auto panel and Settings go through i18n.
- [ ] **Step 4:** `npm test && npm run typecheck && npx electron-vite build`.
- [ ] **Step 5:** Commit.

### Task 2: Automatic updates

**Files:**
- Create: `src/shared/updates.ts` (pure state and wording rules), `src/main/updates.ts`, `tests/updates.test.ts`
- Modify: `package.json` (add `electron-updater` to dependencies), `electron-builder.yml`, `.github/workflows/build.yml`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `src/shared/types.ts`, `src/shared/defaults.ts`, `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/App.tsx` (the notice), i18n files, `README.md`

**Interfaces:**
- `Settings.autoUpdate: boolean` (default true).
- `src/shared/updates.ts`: `type UpdateState = { kind: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'notify-only' | 'error'; version?: string; percent?: number; message?: string; checkedAt?: number }`; `canInstall(build: { official: boolean; platform: string; macSigned: boolean }): 'install' | 'notify' | 'never'`; `canRestartNow(dictationState: string): boolean`.
- `src/main/updates.ts`: `startUpdates(deps)`, `checkNow()`, `restartToUpdate()`; IPC `updates:state` (get), `updates:check`, `updates:restart`, and a pushed `updates:changed` event.
- The build records Mac signing: the workflow's signed branch sets `MAIN_VITE_AKOUO_MAC_SIGNED=1` for the vite build; the app reads it as `macSigned`.

- [ ] **Step 1: Failing tests** for `canInstall` (source build never; unsigned Mac notify; signed Mac, Windows install; Linux notify), `canRestartNow` (false while recording or processing), and the state reducer/wording for each event the updater emits (checking, available, not available, progress, downloaded, error), including that with `autoUpdate` off an available update is not downloaded until asked.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement the module around `electron-updater`'s `autoUpdater` with `autoDownload` set from the setting and `autoInstallOnAppQuit = true`; check after a 15-second delay at launch and every six hours; all failures logged, none shown except after "Check now". Confirm every config key and event name against the installed `electron-updater` and `app-builder-lib` packages, not memory.
- [ ] **Step 4:** Build config: `publish` to GitHub (`owner: caydencolasse`, `repo: akouo`); Mac targets `dmg` and `zip` (arm64); keep `artifactName` for the dmg and give the zip a fixed name; Windows nsis unchanged apart from what the updater needs. The workflow keeps `--publish never` and uploads, on a version tag only, the dmg, the zip, `latest-mac.yml`, the exe, `latest.yml` and the blockmaps with the existing release action. Verify with electron-builder's own config validation that both the signed and no-secrets flag sets still pass.
- [ ] **Step 5:** UI: the notice with Restart and "What's new"; the tray item; the Settings rows. i18n in all seven languages.
- [ ] **Step 6:** `npm test && npm run typecheck && npx electron-vite build`. Launch the built app as earlier tasks did and screenshot the Settings rows and, by forcing the state through a test hook available only when `AKOUO_TEST_UPDATE_STATE` is set in the environment, the "Update ready" notice. Say plainly in the report that a real update was not performed.
- [ ] **Step 7:** Commit.
