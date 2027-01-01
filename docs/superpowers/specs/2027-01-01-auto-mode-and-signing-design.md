# Auto mode for cleanup, more AI services, and a properly signed Mac app

Two pieces of work, designed together because they ship in the same release. They do not depend on
each other and can be built in either order.

## Why

**Auto mode.** akouo cleans up dictated text with one AI service, chosen once in Connections and used
for every language. Some models are much better than others at a given language: its punctuation
rules, its script, its dialects, and speech that mixes two languages. People who dictate in more than
one language, or in a language the big general models handle poorly, get worse text than they could.
They should not have to know which model suits which language. Auto mode picks for them, from what
they already have: their own accounts with AI companies, or open-source models on their computer.

**Signing.** The Mac app is signed "for this Mac only". macOS cannot tell that two launches are the
same app, so it asks for the keychain password again and again ("akouo wants to access key akouo Safe
Storage"). The same gap shows every new user an "unidentified developer" warning and blocks automatic
updates, which are the next project. aTitan has an Apple Developer membership, so the app can be
signed with a Developer ID and notarized.

## Goals

- With Auto on, each dictation is cleaned by the best model the person has for the language spoken.
- A person can say "only models on my computer" and Auto never sends text anywhere else.
- Every language keeps its own conventions; dialects and mixed-language speech stay as spoken.
- It is always visible which model cleaned a piece of text, and a person can overrule Auto per language.
- Regional AI services from the routing reference can be connected like the existing twelve.
- The Mac app is signed with aTitan's Developer ID and notarized; the keychain prompt appears at most
  once after the first signed install, and never again for later versions.

## Not in this work

- Different speech-to-text engines per language or region. Auto mode only chooses the cleanup model.
- Downloading models from inside akouo. People install open-source models with Ollama or LM Studio, as now.
- Formatting that depends on which app is in front.
- Automatic updates, a release, and Windows code signing. These follow.
- Auto mode for the daily summary or for silent dictation's lip reader. They keep their own settings.

## What would make this a failure

- Text leaving the computer when the person chose "on my computer only".
- A dictation that is slower or fails because Auto tried a model that is not there. Auto must never
  be worse than the single service the person had before.
- A model name in the table that does not exist. Every name shipped must have been checked.
- "Correcting" a dialect into the standard language, or translating mixed speech.
- The routing reference file the owner supplied appearing in the repository. It is reference only.

## Approaches considered

**Auto mode**

1. *A routing table built into the app* (chosen). Each language has a ranked list of models; the app
   uses the first one the person has. Works offline, can be tested, easy to reason about. Model names
   go stale, so the table changes only with an app update.
2. *A table downloaded from akouo's site.* Can be corrected without a release, but the app would call
   akouo's server, against private-by-default, and a bad table reaches everyone at once.
3. *Measure models on the person's computer.* Most accurate in theory; slow, spends the person's
   money on their accounts, and far more to build.

The owner was shown these and did not object to the first; it is the builder's working choice.

**Keychain prompt**

1. *Developer ID signing and notarization* (chosen by the owner, who has the membership).
2. *A self-made fixed certificate.* Free, probably stops the prompt, does nothing for the download warning.
3. *Keep keys out of the keychain.* Certain to stop the prompt, weaker protection for API keys.

## Auto mode: how it behaves

### What the person sees

In Connections, above the list of services, when AI cleanup is on:

```
Clean up with    ( ) One service      (•) Auto: the best model for each language

  Auto may use   (•) Only models on my computer
                 ( ) Any service I have connected

  English      Qwen on this computer            [Change]
  Français     Mistral (your Mistral account)   [Change]
  हिन्दी        nothing better connected: uses Qwen on this computer   [Change]
  ...
```

- The list shows the languages the person has dictated in recently, plus their chosen spoken
  language, and what Auto would use for each right now. Other languages are behind "All languages".
- "Change" pins a service and model for that language. A pinned language shows "Pinned" and a way to unpin.
- The same choice (One service / Auto) appears where Settings already offers the cleanup service.
- In History, each entry cleaned by AI names the service and model that did it.
- Auto defaults to off. Nobody's behaviour changes until they turn it on. "Only models on my
  computer" is the default scope when it is turned on.

### How a model is chosen for one dictation

1. Take the language the speech engine reported for this dictation. Signed text and anything without
   a detected language use the person's spoken-language setting; if that is "Auto-detect", no
   language is known.
2. If the person pinned a model for that language, use it.
3. Otherwise walk the ranked list for that language and take the first entry that is *available* and
   allowed by the scope.
4. If nothing on the list is available, or no language is known, use the person's usual service (the
   one selected for "One service").
5. If the chosen model fails, try the usual service once (unless that was the one that failed), then
   fall back to the basic offline cleanup with the note the app already shows. At most two AI
   attempts per dictation.

*Available* means: a cloud service has a saved key; Apple Intelligence reports ready; an open-source
entry matches a model the local server (Ollama or LM Studio) lists as installed. The installed list is
read when the app starts, when Connections opens, and again after a local attempt fails, not before
every dictation. A local model name matches when the installed name equals it or starts with it
followed by ":" (so `qwen3` matches `qwen3:8b`).

*Scope* "Only models on my computer" allows Apple Intelligence and the local server only. A custom
server counts as on the computer only when its address is localhost. A pinned cloud model is ignored,
and shown as ignored, while the scope is "only my computer".

### The routing table

One file in shared code: for each language code, an ordered list of `{service, model}` and a short
block of rules for the cleanup instructions. It covers at least the twenty-one languages of the
owner's routing reference that the speech engine can report, and a default list for every other
language. Entries mix open-source models (tried through the local server) and cloud services, ranked
by how well suited they are to the language, specialists first.

Every service and model name in the table must be confirmed against the service's own published
model list or documentation, or the Ollama library, at the time of building. A name that cannot be
confirmed is left out and listed in the build report. The reference file's model names are a
starting point, not a source of truth: several do not match names the app uses today.

Languages in the reference that the speech engine cannot report separately (Egyptian Arabic, Nigerian
Pidgin) get no entry of their own; their rules are folded into the parent language's block (Arabic:
keep dialect words, do not convert to formal Arabic; English: keep Pidgin phrasing when spoken).

### Language rules in the instructions

The cleanup instructions gain a short block chosen by language, added after the existing text and
before the word list. Examples of what the blocks say:

- French: a non-breaking space before `: ; ? !`.
- German: capitalise nouns, join compounds.
- Spanish: opening `¿` and `¡`.
- Japanese and Chinese: no spaces between words; keep the speaker's level of politeness.
- Arabic, Urdu, Hebrew, Persian: right-to-left punctuation; keep dialect words.
- Hindi, Marathi, Bengali, and any language: when the speaker mixes in another language, keep those
  words as spoken, in the script they would be written in; never translate them.
- Vietnamese: check tone marks. Turkish: dotted and dotless i.

A person's own custom instructions still replace the default text; the language block is still added
unless output is being translated into another language, when only the target language's block applies.

### Short dictations

The existing rule stays: three words or fewer skip AI cleanup. No timing promise is made beyond
"Auto adds no extra network calls before the model is asked".

## More AI services

Add, as connections alongside the existing twelve, each regional service from the routing reference
that offers a public API the app's existing OpenAI-style or Anthropic-style client can call with a
key. Expected candidates, each to be confirmed from its own documentation before it is added:
Sarvam, Maritaca (Sabiá), Cohere, Moonshot (Kimi), Alibaba Cloud (Qwen), Yandex, Preferred Networks
(PLaMo), Krutrim, and Core42 (Jais). A service is added only if its address, key page and at least one
model name are confirmed. A service that needs something beyond a key and a model name (for example
an account folder id) is added only if that fits in the existing fields.

Models that are published as open weights only (for example SeaLLM, Sahabat-AI, InkubaLM, Aya
Expanse, Kumru, Trendyol-LLM, CroissantLLM, ALLaM, N-ATLaS, UlizaLlama) are not services. They appear
in the routing table as open-source entries and in the "Open-source models" help text with the
command to install each, where an Ollama-installable build is confirmed to exist.

Services named in the reference with no public API found are not added; the build report lists them
with what was checked. Each new service needs a logo or falls back to the existing plain tile.

## Signing the Mac app

### What changes

- The build signs with the "Developer ID Application" certificate for aTitan, with the hardened
  runtime on, and notarizes and staples the app and the disk image.
- Entitlements cover what the app does today: microphone, camera, and what Electron itself needs.
  The bundled speech engine, the Apple Intelligence helper, the fn-key helper and the native keyboard
  module are signed as part of the app.
- The build on GitHub reads the certificate and Apple credentials from repository secrets. When the
  secrets are absent (a fork, a contributor's computer), it signs for this Mac only, as now, and says so.
- The build checks its own result: the signature verifies, Gatekeeper accepts the app, and the
  notarization ticket is stapled. A tagged release fails if any of these fail.

### What the owner does (cannot be done from here)

1. In the Apple Developer account, create a "Developer ID Application" certificate and export it with
   its private key as a password-protected `.p12` file.
2. In App Store Connect, create an API key for notarization.
3. Add them as secrets in the GitHub repository's settings. The exact secret names and steps go in a
   short guide in `docs/`. Secrets are never pasted into a chat or committed.

### What the person using akouo sees

- After installing the first signed version: one keychain prompt, answered with "Always Allow", then
  none, including after later updates. macOS may also ask once more for microphone, camera and
  accessibility permission, because it treats the signed app as a new app. Release notes say so.
- If stored keys cannot be read after the change, the app already treats them as missing; the person
  re-enters them. The app must not crash or loop on a keychain refusal.

### What cannot be proven here

There is no Mac in the build environment. Signing is proven by the GitHub Mac build's own checks and
by the owner installing that build on their Mac and restarting once.

## Testing

- The chooser is a pure function (language, settings, what is available) and is tested directly:
  pins, scope, ranked order, nothing available, unknown language, local name matching.
- A test that fails if "only my computer" can ever return a cloud service.
- A test that every service named in the routing table exists in the service list.
- The fallback chain is tested with a failing first model.
- The language blocks are tested for presence and for not appearing when translating.
- A small fixed set of sample sentences per routed language is kept in the repository with the
  expected conventions (for example French spacing), checked by rules, not by calling a model, so it
  runs offline.

## Decisions made while writing this up (the builder's calls, open to correction)

1. **"Only my computer" is absolute.** If the chain would reach a cloud service, including the
   person's usual one, that step is skipped and the basic offline cleanup is used. The Auto panel
   says so when the usual service is a cloud one.
2. **What counts as on the computer.** Apple Intelligence; and the Open-source and Custom server
   connections only when their address is `localhost`, `127.0.0.1` or `::1`. Installed models whose
   name marks them as running remotely (Ollama's `cloud` tags) are never treated as on the computer.
3. **Translation.** The model is chosen by the language spoken, because it has to understand the
   input. The rules block is the target language's. When the speech engine itself already translated
   to English, the text is treated as English for both.
4. **Time limit.** The Auto-chosen model gets 20 seconds; after that Auto falls back to the usual
   service with the app's normal limit. The person's usual service keeps today's limit.
5. **Which connected services Auto may use.** Under "Any service I have connected", every service
   with a saved key is eligible, and the Auto panel lists them with a switch each, so a key added
   only for speech-to-text or silent dictation can be kept out of cleanup.
6. **Matching installed models.** Names are compared in lower case on the last part after any `/`.
   A table entry matches when that part equals it, starts with it followed by `:` or `-`. If the
   person's chosen local model is in the same family it wins; otherwise the first one listed.
7. **A pinned model that cannot be used** (key removed, model uninstalled, cloud pin under "only my
   computer") is skipped and Auto carries on down the ranked list; the panel shows the pin as not in use.
8. **Releases and missing secrets.** With the secrets present, every check is strict and a failed
   check fails the release. With none present the build signs for this Mac only and prints a clear
   warning; it does not fail, so this work can merge before the certificate is added. Some but not
   all secrets present is an error.
9. **Installing from source.** `scripts/install-mac.sh` signs with the Developer ID certificate when
   one is in the Mac's keychain, so the prompt also stops for a copy built on the owner's own Mac.
10. **Services needing more than a key and a model** get no new input fields in this work; they are
    left out and listed. A service with regional addresses gets an editable address, defaulting to
    its international one.

## Left to the builder

- Exact names of settings fields and where the Auto list sits in the page, following the page's style.
- The ranked lists themselves, within the rules above.
- Whether the installed-model list is cached in memory or in settings.
- The exact entitlements list, found by making the signed build pass its checks.

## Changed after the final review

Where these differ from the text above, these are what the app does.

- **Order of each list.** Services made for the language, then the general services (Claude, ChatGPT,
  Gemini), then models on the computer, then Apple Intelligence. Under "Any service I have connected"
  a person wants the strongest model; under "Only models on my computer" the cloud entries are left
  out, so the models on the computer lead.
- **Which cloud model.** For a cloud service Auto asks the model the person chose for that service in
  Connections, or the service's default when they chose none. A pin keeps the model it names.
- **A language code without its own list** gets the default list, whatever the code. Only a blank
  language or "Auto-detect" means no language is known.
- **After a failure.** A service and model that Auto picked and that failed (an error, the time limit,
  a cut-off or odd reply) is left out of Auto's choices for ten minutes, in memory only. The panel says
  it could not be reached and shows what is used meanwhile. The usual service is never left out.
  Saving a key or changing an AI setting gives everything a fresh try.
- **Time limit.** Auto's pick gets 20 seconds only when the usual service is waiting behind it. When
  it is the only attempt it gets the normal limit.
- **Reading what is there.** Also when a recording starts, if AI cleanup is on and the last read is
  more than 30 seconds old; the dictation never waits for it. When akouo opens, only if AI cleanup is on.
- **Translate to English.** The panel asks with the language cleanup really goes by, so with that
  setting on every spoken language shows the model for English, and the panel says so.
- **On-device servers are never followed to another address**: a redirect from an address on this
  computer is refused, for cleanup and for reading the list of models.
- **Apple Intelligence is warmed with the instructions cleanup will send**: the spoken-language
  setting, or the language of the last dictation when that is "Auto-detect"; English when speech is
  translated to English.
- **Long dictations with Claude.** The reply limit grows with the dictation (2,048 to 16,000 tokens).

Known and left as they are: cleaning an entry again from History uses today's "translate to English"
setting; an address on this computer that is tunnelled to another machine cannot be told apart from a
local one; the daily summary, cloud speech-to-text and the webhook are outside Auto.
