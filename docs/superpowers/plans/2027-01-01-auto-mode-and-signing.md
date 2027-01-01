# Auto mode, more AI services and Mac signing: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With Auto on, each dictation is cleaned by the best model the person has for the language spoken; regional AI services can be connected; the Mac app is signed with a Developer ID and notarized.

**Architecture:** A pure chooser in shared code (`src/shared/auto.ts`) takes the language, settings and what is available, and returns an ordered list of attempts. `src/main/cleanup.ts` runs that list through the existing `chat()`. A routing table and language-rule blocks live in `src/shared/routing.ts`. Signing is configuration in `electron-builder.yml`, the build workflow and `scripts/install-mac.sh`.

**Tech Stack:** Electron, React, TypeScript, vitest, electron-builder. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2027-01-01-auto-mode-and-signing-design.md` (binding; read it, including "Decisions made while writing this up").

## Global Constraints

- Auto is off by default; when turned on its scope defaults to "only models on my computer".
- With scope "only my computer", no code path may call a service that is not on the computer. On the computer means: `apple`; and `local` or `custom` only when the address host is `localhost`, `127.0.0.1` or `::1`. Installed model names containing `cloud` as a tag or suffix (`:cloud`, `-cloud`) are never on the computer.
- At most two AI attempts per dictation. The Auto-chosen attempt has a 20 second limit; the usual service keeps 60 seconds.
- Every service address and model name added must be taken from `verified-services.md` (Task 1). Nothing unverified ships.
- The owner's routing reference file must not be added to the repository, quoted at length, or named.
- Plain language in all user-facing text and code comments, matching the existing style. No new dependencies.
- Three words or fewer still skip AI cleanup (`needsAi` unchanged).
- `npm test` and `npm run typecheck` pass after every task.

## Review Focus

- A cloud "usual service" with scope "only my computer": expect basic cleanup, never a network call.
- `local` pointed at another machine (`http://192.168.1.5:11434/v1`): expect it treated as not on the computer.
- Language unknown (`auto`, empty, or a code not in the table): expect the usual service, no crash.
- A pinned model whose key was removed: expect Auto to continue down the ranked list.
- Settings saved by an older version (no `ai.auto`): expect defaults filled in, Auto off.

---

### Task 1: Verify services and model names (research, no product code)

**Files:**
- Create: `<scratchpad>/verified-services.md` (path given in dispatch; not in the repository)

- [ ] **Step 1:** For each candidate service (Sarvam, Maritaca, Cohere, Moonshot, Alibaba Cloud Model Studio, Yandex, Preferred Networks PLaMo, Krutrim, Core42/Jais) find, from the service's own documentation: chat API base address, whether it accepts the OpenAI `chat/completions` format with a Bearer key (or the Anthropic format), the page where a key is created, one to three current model names, and whether anything beyond key and model is required. Record the documentation URL for each fact.
- [ ] **Step 2:** For each open-weight family (Qwen, Llama, Gemma, Mistral, DeepSeek, SeaLLM, Sahabat-AI, InkubaLM, Aya Expanse, Kumru, Trendyol-LLM, CroissantLLM, ALLaM, Jais, N-ATLaS, UlizaLlama, Sarvam open models) record whether the Ollama library lists it, under what exact name, with URL.
- [ ] **Step 3:** Re-check the model names already in `src/shared/providers.ts` for `anthropic`, `openai`, `gemini`, `xai`, `mistral`, `deepseek`, `groq` against each service's model list page; record any that no longer exist.
- [ ] **Step 4:** Write the file: a "confirmed" table, a "not confirmed, left out" list with what was checked, and a "needs more than key and model" list. Mark anything taken from memory and not from a fetched page as NOT CONFIRMED.

### Task 2: Settings shape and the chooser

**Files:**
- Modify: `src/shared/types.ts`, `src/shared/defaults.ts`
- Create: `src/shared/auto.ts`, `src/shared/routing.ts` (table may start with English, French, Hindi and the default list; Task 3 fills it)
- Test: `tests/auto.test.ts`

**Interfaces:**
- Produces in `types.ts`, inside `Settings.ai`:
  `auto: { on: boolean; scope: 'device' | 'any'; pins: Record<string, { provider: AiProviderId; model: string }>; excluded: AiProviderId[] }`
  and on `HistoryEntry`: `cleanupBy?: { provider: AiProviderId; model: string }`.
- Produces in `routing.ts`: `export interface Candidate { provider: AiProviderId; model: string }`, `export const ROUTES: Record<string, Candidate[]>`, `export const DEFAULT_ROUTE: Candidate[]`, `export function routeFor(language: string): Candidate[]`.
- Produces in `auto.ts`:
  - `export interface Available { keys: Partial<Record<AiProviderId, boolean>>; appleReady: boolean; localModels: string[]; customModels: string[] }`
  - `export function isLoopback(url: string): boolean`
  - `export function onDevice(settings: Settings, provider: AiProviderId): boolean`
  - `export function matchInstalled(wanted: string, installed: string[], preferred?: string): string | null`
  - `export interface Attempt { provider: AiProviderId; model: string; auto: boolean }`
  - `export function chooseAttempts(settings: Settings, language: string, available: Available): Attempt[]` returns zero, one or two attempts in order. Empty means basic cleanup.

- [ ] **Step 1: Write failing tests** in `tests/auto.test.ts`, each asserting `chooseAttempts` output:
  - Auto off: one attempt, the usual service and its model, `auto: false`.
  - Auto on, scope `any`, French, Mistral key saved and ranked first: `[mistral (auto), usual]`.
  - Same but the Auto pick equals the usual service: one attempt only.
  - Scope `device`, usual service `anthropic`, nothing local installed: `[]`.
  - Scope `device`, `local` address `http://192.168.1.5:11434/v1`: local is not used.
  - Scope `device`, installed `['qwen3:8b', 'qwen3:cloud']`: picks `qwen3:8b`, never the cloud tag.
  - Pin for `fr` to `openai` with no OpenAI key: falls through to the ranked list.
  - Pin to a cloud service under scope `device`: ignored.
  - A service in `excluded`: never chosen by Auto (still allowed as the usual service under scope `any`).
  - Language `auto`, `''`, `'xx'`: usual service only.
  - `matchInstalled('qwen3', ['qwen/qwen3-8b-mlx'])` returns that name; `matchInstalled('qwen3', ['qwen30'])` returns null; with `preferred` in the same family the preferred one wins.
  - `withDefaults({ ai: { provider: 'local', models: {}, baseUrls: {}, customPrompt: '' } } as never).ai.auto` equals `{ on: false, scope: 'device', pins: {}, excluded: [] }`.
  - A property-style test: for every language in `ROUTES` and every combination of saved keys tried, scope `device` never yields a provider for which `onDevice` is false.
- [ ] **Step 2:** Run `npx vitest run tests/auto.test.ts`; expect failures for missing modules.
- [ ] **Step 3:** Implement types, defaults (including `withDefaults` deep-merge of `ai.auto`), `routing.ts` starter table and `auto.ts`.
- [ ] **Step 4:** `npm test && npm run typecheck`; expect pass.
- [ ] **Step 5:** Commit.

### Task 3: New services, the full routing table and language rules

**Files:**
- Modify: `src/shared/providers.ts`, `src/shared/routing.ts`, `src/shared/text.ts`, `src/shared/keys.ts` (if key names are listed there), `src/renderer/src/components/ProviderLogo.tsx` (plain-tile fallback for services without a logo)
- Test: `tests/routing.test.ts`, extend `tests/text.test.ts`

**Interfaces:**
- Consumes: `verified-services.md` from Task 1; `Candidate`, `ROUTES` from Task 2.
- Produces: new `AiProviderId` members and `AI_PROVIDERS` entries for confirmed services only; `export const LANGUAGE_RULES: Record<string, string>` and `export function languageRules(language: string): string` in `routing.ts`; `buildCleanupPrompt` gains optional `language?: string` and adds the block after the base text and before the word list.

- [ ] **Step 1: Write failing tests:**
  - Every `provider` in `ROUTES` and `DEFAULT_ROUTE` exists in `AI_PROVIDERS`.
  - `ROUTES` has entries for: en, zh, hi, es, ar, fr, bn, pt, id, ur, ru, de, ja, mr, vi, te, sw, ha, tr (each only if `SPOKEN_LANGUAGES` gains or has the code; add bn, te, ha to `SPOKEN_LANGUAGES` if the speech engine supports them, which Whisper does).
  - Every route starts with at least one on-device candidate (`apple` or `local`) somewhere in the list, so scope `device` can be satisfied.
  - `buildCleanupPrompt({ vocabulary: [], outputLanguage: 'same', language: 'fr' })` contains the French block text; with `outputLanguage: 'de'` it contains the German block and not the French one; with no `language` it is unchanged from today.
  - `languageRules('ar')` mentions keeping dialect words; `languageRules('en')` mentions keeping Pidgin phrasing; every block is under 400 characters.
  - Each new provider has a non-empty `baseUrl` beginning `https://`, a `keyUrl`, and a `defaultModel` that appears in `verified-services.md`'s confirmed table (assert against a constant list copied into the test).
- [ ] **Step 2:** Run the two test files; expect failures.
- [ ] **Step 3:** Add confirmed services (regional-address ones with `editableUrl: true`), correct any stale model names Task 1 found, fill `ROUTES` with specialists first, write `LANGUAGE_RULES`, extend `buildCleanupPrompt`. Update the "Open-source models" blurb and `OPEN_MODELS` only with Ollama names Task 1 confirmed.
- [ ] **Step 4:** `npm test && npm run typecheck`; expect pass.
- [ ] **Step 5:** Commit.

### Task 4: Cleanup runs the chosen attempts

**Files:**
- Modify: `src/main/ai.ts`, `src/main/cleanup.ts`, `src/main/dictation.ts`, `src/main/index.ts`
- Create: `src/main/available.ts`
- Test: extend `tests/cleanup.test.ts`, `tests/ai.test.ts`

**Interfaces:**
- Consumes: `chooseAttempts`, `Available`, `Attempt`; `buildCleanupPrompt({ ..., language })`.
- Produces:
  - `chat(settings, providerId, system, user, opts?: { model?: string; timeoutMs?: number })` (existing callers unchanged).
  - `available.ts`: `export async function refreshAvailable(settings: Settings): Promise<Available>` (reads saved keys, Apple status, and `GET <base>/models` for `local` and `custom` with an 3 second limit; failures give empty lists) and `export function currentAvailable(): Available` (last value; empty before the first refresh).
  - `CleanupResult` gains `by?: { provider: AiProviderId; model: string }`; `cleanup(settings, raw, language, signed?, effectiveLanguage?)`.
  - History entries written by dictation and re-clean carry `cleanupBy`.

- [ ] **Step 1: Write failing tests** (mock `chat` and `currentAvailable`):
  - Auto off: exactly one `chat` call to the usual service, result `by` names it.
  - Auto on, first attempt throws: second attempt (usual) is called, its text returned, `by` names the usual service, no note.
  - Both throw: basic text, note present, `by` undefined.
  - `chooseAttempts` returns `[]` (scope device, nothing local): `chat` never called, basic text, note says no model on this computer was available.
  - The Auto attempt is called with `timeoutMs: 20000`; the usual one without.
  - A local attempt failing triggers `refreshAvailable` once.
  - The prompt passed to `chat` for French speech contains the French block; with `translateToEnglish` true the language used for routing and rules is `en`.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Implement. Call `refreshAvailable` at app start and whenever settings change the keys, addresses or Auto settings; expose it over IPC for the Connections page (`auto:available`, returning `Available` plus, for a list of languages, what `chooseAttempts` picks).
- [ ] **Step 4:** `npm test && npm run typecheck`; expect pass.
- [ ] **Step 5:** Commit.

### Task 5: The Auto panel, Settings choice and History label

**Files:**
- Modify: `src/renderer/src/pages/Connections.tsx`, `src/renderer/src/pages/Settings.tsx`, `src/renderer/src/pages/History.tsx`, `src/renderer/src/i18n/en.ts`, `src/renderer/src/i18n/others.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/src/styles.css`
- Create: `src/renderer/src/components/AutoPanel.tsx`
- Test: `tests/auto-panel.test.ts` (logic only: the rows the panel shows)

**Interfaces:**
- Consumes: IPC `auto:available`; `Settings.ai.auto`; `HistoryEntry.cleanupBy`.
- Produces: `export function autoRows(settings, recentLanguages: string[], picks): { language: string; label: string; pinned: boolean; pinIgnored: boolean }[]` in a shared helper so it can be tested without a browser.

- [ ] **Step 1: Write failing tests** for `autoRows`: shows the spoken-language setting plus recent languages without duplicates; a pin ignored by scope is marked `pinIgnored`; when nothing better is connected the label says the usual service is used; under scope `device` with a cloud usual service and nothing local the label says basic cleanup is used.
- [ ] **Step 2:** Run; expect failures.
- [ ] **Step 3:** Build the panel as the spec sketches it: the One service / Auto choice, the scope choice, per-service switches (scope `any`), the language rows with Change (a service and model picker limited to what is available) and Unpin, and "All languages". Add the same One service / Auto choice to the cleanup control in Settings. Show "Cleaned by <service> · <model>" on History entries that have `cleanupBy`. All new strings go through the existing i18n files, English written in full and the other six languages translated.
- [ ] **Step 4:** `npm test && npm run typecheck && npx electron-vite build`; expect pass.
- [ ] **Step 5:** Start the app as earlier sessions did for the Practice screen, open Connections, turn Auto on, and confirm by screenshot that the panel renders, the rows update when the scope changes, and a pin sticks after reopening. Save the screenshots to the scratchpad and name them in the report.
- [ ] **Step 6:** Commit.

### Task 6: Sign and notarize the Mac app

**Files:**
- Modify: `electron-builder.yml`, `.github/workflows/build.yml`, `scripts/install-mac.sh`, `README.md` (build section, if it describes signing)
- Create: `resources/entitlements.mac.plist`, `scripts/check-signing.sh`, `docs/signing-the-mac-app.md`

**Interfaces:**
- Produces: repository secrets read by the workflow, exactly: `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`, `APPLE_API_KEY_P8_BASE64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`. The workflow maps them to what electron-builder reads (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY` as a file path, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`).

- [ ] **Step 1:** `electron-builder.yml`: remove the fixed `identity: "-"`; set `hardenedRuntime: true`, `entitlements` and `entitlementsInherit` to the new plist, `notarize: true`; keep everything else. The plist allows JIT, unsigned executable memory, microphone (`com.apple.security.device.audio-input`) and camera (`com.apple.security.device.camera`); add `disable-library-validation` only if the native keyboard module needs it.
- [ ] **Step 2:** Workflow, Mac job: a step that counts how many of the five secrets are set. Zero: export `CSC_IDENTITY_AUTO_DISCOVERY=false`, pass `-c.mac.identity=- -c.mac.notarize=false -c.mac.hardenedRuntime=false` to the build, and print a `::warning::` saying the app is signed for this Mac only. Five: write the `.p8` to the runner's temp folder and export the variables. One to four: fail with a message naming which are missing. Secrets never appear in logs.
- [ ] **Step 3:** `scripts/check-signing.sh <app> <dmg>`: runs `codesign --verify --deep --strict`, `spctl --assess --type execute`, `xcrun stapler validate` on both, and prints the signing authority. The workflow runs it only when all five secrets are set; failure fails the job.
- [ ] **Step 4:** `scripts/install-mac.sh`: if `security find-identity -v -p codesigning` lists a "Developer ID Application" identity, sign with it (hardened runtime and the entitlements file) in place of the ad-hoc signature; otherwise behave as now.
- [ ] **Step 5:** `docs/signing-the-mac-app.md`: step-by-step for a non-technical owner: create the Developer ID Application certificate, export the `.p12`, create the App Store Connect API key, turn each into the text GitHub needs (`base64 -i file | pbcopy`), add the five secrets by name, run the build, and what to expect on first launch (one keychain prompt, permissions asked once more). States that secrets are never pasted into a chat.
- [ ] **Step 6:** Verify what can be verified here: `npx js-yaml electron-builder.yml` parses (or `node -e` with the yaml reader electron-builder ships), `plutil`-free XML check of the plist with `python3 -c "import plistlib,sys;plistlib.load(open(sys.argv[1],'rb'))"`, `bash -n` on both scripts, and `actionlint` if available. State in the report that the signed build itself is proven only by the GitHub Mac job.
- [ ] **Step 7:** `npm test && npm run typecheck`; commit.
