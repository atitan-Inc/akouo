# akouo's own training code: lip reading, fingerspelling, and a nightly run

Design, 31 December 2026. Cayden asked for this to be built ("start building the training model…
then do the same for ASL… training daily without ever affecting my limits"). The calls below are
mine unless marked as his.

## Intent

akouo should have models of its own for silent dictation and signing, trained by its own code, that
get better as data arrives, without sending anyone's video to an outside AI company. Today silent
dictation sends clips to GPT-6.3 Astra or Claude, and signing only knows what each user taught it.

This step builds the training code and the nightly job. It does not produce a good model by itself:
that needs data (the first batch is being collected on Cayden's laptop) and, for the lip model,
rented graphics cards.

## Goals

- **Lip model, stage one:** mouth close-up video → the sounds being made (phonemes). akouo's own
  design and code. Stage two, sounds → words, is done by a text model at run time and is not
  trained here.
- **Fingerspelling model:** hand points over time → letters, so spelling works without each user
  setting up the alphabet.
- **A nightly run** on Cayden's always-on laptop: take in new data, train for a fixed time, score
  the result on clips it never trained on, and keep the new model only if it beats the last one.
- **Never in the way** (Cayden's requirement): the nightly run is an ordinary scheduled program. It
  never starts a Claude session, so it uses none of his Claude limits. It runs at night at low
  priority, stops after a time limit, stops when the laptop is on battery, and stays under a disk
  limit.
- A file the app can load later (ONNX), and a record of every run.

## Non-goals

- Shipping a model into the app. That happens when a model beats what the app uses now, measured
  on practice clips, and needs the app to run models on the device. Next project.
- Sounds → words. Measured here only as "how many sounds are wrong".
- Full ASL sentence translation.
- Renting graphics cards. The code runs on them unchanged, but spending is Cayden's decision.

## Anti-goals

- Code or weights from the reference projects (Cayden's rule): liplight, Auto-AVSR, VALLR, Visual
  Speech Recognition for Multiple Languages, Uni-Sign, sign/translate, sign-language-translator,
  asl-flashcards. Ideas only.
- Training on anything not licensed for a paid product. The lip data keeps its licence filter
  (`--use open`). Fingerspelling data: Google's ASL Fingerspelling recordings (CC BY 4.0) and
  examples users export themselves.
- A nightly job that can fill the disk, drain the battery, or replace a good model with a worse one.

## Design

New Python package `training/akouo_models/`, beside the existing data tool `training/akouo_lips/`.
PyTorch. Runs on Apple silicon (MPS), NVIDIA cards (CUDA) or a plain processor.

### Lip model

- **Labels:** each clip's words become phonemes using the CMU Pronouncing Dictionary (the `cmudict`
  package; 39 phonemes, stress marks dropped). A clip with a word the dictionary lacks is left out,
  and the share left out is reported.
- **Network:** a 3D convolution over time and space at the front, a small residual image network
  per picture, then a Transformer over time, then one output per picture over 39 phonemes plus
  "nothing". Trained with CTC, which needs no timing for each sound. Two sizes: `tiny` (for tests
  and a laptop) and `base` (for graphics cards).
- **Input:** the data tool's clips: 96 × 96 grey, 25 pictures a second. Training crops 88 × 88 at
  random and flips left to right; scoring crops the centre.
- **Score:** phoneme error rate on the `test` split, which holds speakers never seen in training.

### Fingerspelling model

- **Input:** one hand's 21 points per picture, made comparable the same way the app does it (wrist
  at the origin, divided by palm size), so a model trained here fits the app.
- **Network:** a small Transformer over time, CTC output over a–z, 0–9, space and a few symbols.
- **Data:** a reader for Google's ASL Fingerspelling files (Parquet hand points with a phrase per
  recording) and a reader for akouo `signs.json` exports. Split by signer.
- **Score:** character error rate on signers never seen in training.

### Nightly run

`akouo-train nightly` does, in order, each step skipped if it has nothing to do:

1. Checks it may run: on mains power, enough free disk, not already running.
2. Lip data: asks the data tool for up to a set number of new hours, prepares them, and deletes the
   raw downloads it has finished with.
3. Trains each model that has data, continuing from its last checkpoint, for a set number of
   minutes.
4. Scores the result. If it beats the best so far it becomes `best`; otherwise the previous best
   stays.
5. Exports `best` as ONNX and appends one line to `runs/history.jsonl`.

Limits live in one settings file (`training/nightly.toml`): start hour, minutes of training, new
hours of video per night, most disk to use, and whether to run on battery (default no). A script
installs it as a macOS scheduled job (launchd) that starts at 02:00 and runs at low priority.

## Testing

- Unit tests for phoneme conversion, both networks' shapes, the readers (with small made-up files
  in the real formats), the scoring, the "keep only if better" rule and every limit check.
- Each model must learn a tiny made-up dataset on a plain processor (the error falls well below
  where it started), which proves the training loop works end to end.
- A full nightly run on made-up data in a temporary folder, twice, to show it continues from the
  checkpoint and records both runs.
- Not tested here: real video, the real Google files, Apple silicon, graphics cards, launchd.

## Left to the builder

Layer sizes, learning rate schedule, batch sizes, file layout inside the package, and the wording
of command-line messages (plain words).
