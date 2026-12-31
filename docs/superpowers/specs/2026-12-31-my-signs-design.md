# Signing to type: My signs with fingerspelling

Design, 31 December 2026. Status: waiting for approval.

## Intent

Deaf and hard-of-hearing people should be able to type in akouo by signing, the way hearing
people type by speaking. A signer raises their hands, signs, and the text appears wherever their
cursor is.

akouo cannot translate ASL sentences into English: no model exists that a paid product may ship,
and research accuracy is low. A keyboard already types English letters faster than fingerspelling.
So the first version gives a signer something a keyboard does not: **one sign types a whole word or
phrase, in their own signing**, with fingerspelling for names and anything not taught yet.

It is also the start of akouo's own signing data: every taught sign is an example with known
meaning, given with consent.

## Goals

- A third way to dictate, beside voice and silent dictation: **signing**.
- **My signs:** the user teaches akouo a sign for a word or phrase by signing it 3 to 5 times.
  Signing it later types that text.
- **Fingerspelling fallback:** after a guided setup where the user signs the manual alphabet once
  (about 3 minutes), holding a letter types that letter.
- Everything runs on the user's computer. In this version no video and no hand data leaves it.
- Works on Mac, Windows and Linux, offline.
- All recognition code is akouo's own.

## Non-goals

- Translating ASL sentences, grammar, facial expression or body movement.
- A built-in alphabet or sign vocabulary that works without setup. That is the next project
  (a model trained on Google's CC BY 4.0 fingerspelling recordings and on shared examples).
- Teaching people to sign.
- Sharing taught examples with akouo for training. It needs a server change, new Terms and Privacy
  text and a decision on private phrases, so it is its own later step. This version is app-only.

## Anti-goals

- Typing wrong text with confidence. When akouo is unsure it types nothing and says so.
- Calling this "ASL translation" anywhere in the app or on the website.
- Sending camera pictures off the device.

## Constraints

- No code from the reference projects (liplight, asl-flashcards, Uni-Sign, sign/translate,
  sign-language-translator, VALLR, Visual Speech Recognition for Multiple Languages). They informed
  the approach only.
- Hand tracking uses Google's MediaPipe Hand Landmarker (`@mediapipe/tasks-vision`, Apache 2.0):
  21 points per hand, per picture. Its program files and model are bundled in the app so it works
  offline. It must be added to `THIRD_PARTY_NOTICES.md`.
- Follow the app as it is: Electron main process, React settings pages, the floating pill
  (`overlay.tsx`), settings in `src/shared/types.ts` and `defaults.ts`, tests in `tests/` with
  vitest, strings in `i18n/en.ts`.

## Approaches considered

1. **Match against the user's own examples.** Works from the first day with no training run, and
   fits each person's signing, including regional and home signs. Only knows what was taught.
2. **A trained model for everyone.** No setup, but needs a training run on rented hardware before
   launch, and there is no open dataset of whole signs confirmed as usable in a paid product.
3. **Both, in stages (chosen).** Launch with 1. Shared examples and open fingerspelling data then
   train a built-in model, released when it beats the previous one on a held-out test.

Cayden chose 3, with the guided alphabet setup (not a built-in alphabet) for launch, and the
built-in alphabet as the project that follows.

## What the user sees

### Signing to type

- Signing is off until the user turns it on in Settings → Signing. Its shortcut (default
  `Control+Alt+S`, changeable; my call) is registered only while signing is on, so upgrading takes
  no key away from anyone.
- The pill opens with a small mirrored camera view and the text typed so far.
- A recognised sign adds its word or phrase. A recognised letter adds that letter to the word
  being spelled. Lowering the hand, or a pause of about a second, ends a spelled word.
- A spelled word is typed with a capital first letter and the rest lower case (`Kate`), since
  spelling is mostly used for names (my call). Letters are stored lower case (`a`).
- When akouo is unsure, nothing is added and the pill shows "Not sure" briefly.
- A taught **undo** gesture is not in this version. Stopping pastes the text; Esc cancels.
- On stop, the text is pasted at the cursor and saved in History like any dictation, marked as
  signed. The user's usual cleanup setting applies (basic rules, or their AI model, which can turn
  a run of words into a sentence).

```
┌──────────────────────────────────────────────┐
│ (camera)  Signing                             │
│           running late, see you at Kate▍      │
└──────────────────────────────────────────────┘
```

### Settings → Signing

- **Turn on signing**, shortcut, camera (shared with silent dictation).
- **Alphabet setup:** shows each letter's handshape picture in turn; the user holds it until it is
  captured. Can be redone for single letters. Signing works without it; spelling does not.
- **My signs:** a list of taught signs (text, number of examples, last used) with **Teach a sign**:
  type the word or phrase, sign it 3 to 5 times, then try it. akouo warns when a new sign is too
  close to an existing sign or letter. Signs can be re-taught, renamed and deleted.
- **Export and import** of signs as one file, so they move between computers.

## How it works

Left to the builder except where stated.

- **Tracking.** In the pill's window, each camera picture (about 25 a second) goes through the hand
  tracker: up to two hands, 21 points each, and which hand is which.
- **Making hands comparable.** Each hand's points are moved so the wrist is the origin and scaled
  by palm size, so distance from the camera and hand size do not matter. Where the hands are in the
  picture, relative to each other and to where the movement started, is kept as well. Signs that
  differ only by where on the body they are made may be confused; adding body tracking later would
  fix that.
- **One library.** A letter is a taught sign whose text is a letter. Letters and signs live in one
  library and are matched together; the closest match wins.
- **Finding a sign in the stream.** A sign starts when a hand comes up or starts moving and ends
  when it holds still for a moment or drops.
- **Matching.** The movement is compared with every stored example, allowing for speed
  differences. It is accepted only if the best match is close enough and clearly better than the
  runner-up for a different text. Thresholds are set from the user's own examples: how alike their
  repeats of one sign are.
- **Letters J and Z** move, so they are matched as movements like any sign.
- **Double letters** need the hand to move or re-form between them.
- **Pure logic** (normalising, segmenting, matching, building the text) lives in `src/shared` with
  no camera or browser dependency, so it is tested with made-up hand movements.

## Data

- `signs.json` in akouo's data folder: for each sign, its text, and for each example the hand
  points over time. No pictures or video are stored.
- History entries get a new source, "sign", beside "local", "cloud" and "silent".
- Nothing is uploaded. The existing "Help train akouo's lip reading" switch does not cover signing.

## Plans and limits

Signing is unlimited on every plan (my call): it runs on the user's computer and costs akouo
nothing, and it is an accessibility feature.

## Testing

- Unit tests for normalising, segmenting, matching, the unsure case and text building, using
  made-up movements.
- The settings screens and the pill are run in the real app with a stand-in camera. A stand-in
  camera shows no hands, so recognition from a real camera must be checked by a person, and before
  launch by Deaf signers.
- The build includes a small developer tool that saves the hand points of a real signing session
  to a file, so real movements can become test cases and the thresholds can be tuned from them.
- **What "done" means for this build:** unit tests pass, the screens work in the real app, and the
  matching works on made-up movements. Thresholds ship as untuned starting values until someone
  signs at a real camera. That check is Cayden's (or a signer he asks) after the build, and it comes
  before any public release.

## Left to the builder

- The exact distance measure, thresholds and timing values.
- Whether the hand tracker runs in the pill's window or a worker.
- Layout details of the Signing settings and the alphabet pictures (they must be public domain or
  CC0, with the source recorded).
- Whether body tracking is worth adding now for sign location.

## Calls made here for Cayden to check

1. Signing is off until turned on, with default shortcut `Control+Alt+S`.
2. Signing is unlimited on all plans.
3. Sharing signing examples is not in this version at all.
4. When unsure, akouo types nothing; it does not offer guesses to pick from.
5. A letter is stored as a taught sign, so the alphabet setup and My signs are one system.
6. Spelled words are typed like `Kate`.
7. Recognition from a real camera is checked by a person after the build, before release.
