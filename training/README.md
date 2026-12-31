# Training akouo's own models

Silent dictation today sends your camera clip to GPT-6.3 Astra or Claude. This folder is the start
of akouo's own open-source models. It holds two tools:

- **akouo-lips** builds the lip-reading training data.
- **akouo-train** trains two models, a lip-reading one and a fingerspelling one, by hand or every
  night by itself.

## What is realistic

Reading lips alone cannot be made almost 100% accurate, by anyone. Many sounds look identical on
the lips ("pat", "bat" and "mat"), so the picture does not contain the whole answer.

| Model | Training video | Words wrong on TED talks (LRS3 test) |
| --- | --- | --- |
| Best published (Google, private data) | about 100,000 hours | about 12.5% |
| Best open-source (Auto-AVSR) | 3,448 hours | 19.1% |
| Open-source with public data only | 400 to 1,700 hours | 21% to 31% |

Those numbers are for professional speakers, face on, in good light. A September 2026 benchmark
(AVSRBench, arXiv 2609.10366) ran the same open models on other kinds of video: 43% wrong on read
sentences, and more words wrong than right on video calls and fixed commands. More TED talks and
podcasts will not close that gap, because that is the kind of video the models already know.

What does move akouo towards "it just works":

1. **Train on what akouo sees.** One person, a laptop camera, mouthing without sound. Clips of you,
   with words you checked, are worth far more per hour than web video.
2. **Let a language model finish the job.** The lip model proposes several readings; a text model
   picks the one that makes sense given what you dictated before and your dictionary. This is the
   step Apple Intelligence, Qwen and anything in Ollama can do, because it is text only.
3. **Adapt to each user.** A few minutes of someone's own clips, fine-tuned on their computer.
4. **Use sound when there is any.** A whisper plus lips is far more accurate than lips alone.

A reasonable target is under 10% of words wrong for a user who has given akouo ten minutes of
practice clips. That is a goal to measure against, not a result.

Sign language is a different problem with a different model (hands and body, not lips, and its own
grammar). The app now has signing to type, with signs you teach it and fingerspelling (see the
[main README](../README.md)). This folder can train a model for fingerspelling, so that spelling
could work without each user setting up the alphabet. A model for whole signs is a later step.

## What you may train on

Every clip carries the licence of the video it came from, and the default is to use only what a
paid product may use.

| Class | What it is | Used by default |
| --- | --- | --- |
| open | CC BY, CC0, public domain, your own recordings, videos you have written permission for | yes |
| research | TED talks (CC BY-NC-ND), other non-commercial licences, LRS2 and LRS3 | only with `--use open,research` |
| closed | Everything else, including the standard YouTube licence | never |

Three things to settle with a lawyer before a model ships:

- **TED talks and most podcasts are not open.** A model trained on them is for experiments. To ship
  one, ask the owner for permission and list those videos with `licence = "permission"`.
- **The published model weights are research-only too.** Auto-AVSR's code is Apache 2.0, but its
  ready-made weights were trained on research datasets. akouo's model has to be trained from
  scratch on open data to be sold or released under MIT.
- **Faces are personal data.** The dataset keeps only a small grey mouth close-up, but privacy laws
  (GDPR, Illinois BIPA) may still apply. Publish the list of videos, not the clips, and remove a
  video when its owner asks.

## Setup

```bash
cd training
uv venv -p 3.12 && uv pip install -e ".[dev,train]" sentencepiece
```

Leave out `,train` if you only want to build data on this computer. The training add-on is large.

Both tools need `ffmpeg`. On Linux they also need `apt-get install libegl1 libgles2`. akouo-train
runs on a Mac or Linux.

## Building lip data: akouo-lips

```bash
cp sources.example.toml sources.toml             # say where to look
.venv/bin/akouo-lips find sources.toml           # list videos with licence and captions; downloads nothing
.venv/bin/akouo-lips download sources.toml --max-hours 10
.venv/bin/akouo-lips label                       # optional: listen to each video (see below)
.venv/bin/akouo-lips prepare                     # cut mouth close-ups with their words
.venv/bin/akouo-lips stats                       # hours by licence, source and split
.venv/bin/akouo-lips credits                     # CREDITS.md: the videos used
```

Run `find` and `download` from a home or office computer. YouTube refuses cloud servers.

`prepare` follows the largest face, cuts a steady 96 × 96 grey close-up of the mouth at 25 pictures
a second, and keeps a captioned moment only if the face is large enough, turned towards the camera,
alone on screen, and the lips move in time with the sound. It prints how many moments it dropped
and why. Everything lands in `data/` (not committed): `clips/`, and `manifest.jsonl` with one line
per clip.

### Speech labelling

`label` runs the Whisper speech model on each downloaded video, on your computer, and writes down
every word with its time. Install it once with `uv pip install -e ".[label]"`. Run it before
`prepare`. It does two things:

- **Checks captions.** A captioned moment is kept only if at least 80% of its caption words were
  also heard (`prepare --min-agreement`). This removes captions that are paraphrased, translated or
  out of step with the picture.
- **Labels videos that have no captions**, which is most podcasts. Take them with
  `download --captions written,automatic,none`.

```bash
.venv/bin/akouo-lips label --model large-v3      # most accurate; wants a graphics card
.venv/bin/akouo-lips label                       # "small": fine on a laptop, more mistakes
```

Words that come from speech alone carry the speech model's mistakes into the training data, so use
`large-v3` for anything you train on. Each clip's `labels` field says where its words came from:
`captions`, `captions checked by speech`, or `speech`.

### The quickest way to a first training run: GRID

[GRID](https://zenodo.org/records/3625687) is a set of recordings of 34 people (33 with video), face
on, each reading 1,000 short commands such as "bin blue at f two now". It is CC BY 4.0, so a paid
product may use it if it credits the authors. The words and their times are exact, and it downloads
from any computer.

It teaches mouth shapes, not everyday language: it has only 51 different words, always in the same
order. A good score on GRID says little about reading real speech.

Download `alignments.zip` and some speakers' zips (about 0.4 GB each) into one folder, then:

```bash
.venv/bin/akouo-lips grid ~/Downloads/grid                   # every speaker in the folder
.venv/bin/akouo-lips grid ~/Downloads/grid --speakers s2,s3  # or only these
```

Take at least one of speakers **13, 26, 27 and 28**. Those are the ones kept for the test, and
without one of them the model is trained but not scored. It can be stopped and run again.

### Your own clips

akouo keeps two kinds of clip on your computer, in the `lipreading` folder of its data folder
(Settings → Data and Privacy):

- **Practice clips.** Settings → Silent dictation → Practice shows a sentence; you mouth it and
  press Done. The words are known for certain. Sentences come from your own dictations, plus a
  built-in English set. Turn on "Have the model read each clip" to see how many words today's
  model gets right; that uses one silent dictation per clip.
- **Corrected dictations.** With **learn from my corrections** on, each silent dictation is kept,
  and fixing its text in History records the right words.

```bash
.venv/bin/akouo-lips my-score ~/path/to/lipreading   # how well akouo reads your lips today
.venv/bin/akouo-lips my-clips ~/path/to/lipreading   # add these clips to the dataset
```

`my-score` is the number to beat. It counts clips that a model read and whose right words are
known: practice clips recorded with the score switch on, and dictations you corrected.

In the dataset, your clips are split between training and test by sentence, so the model is never
tested on a sentence it trained on. It does know your face, though, so its score on your clips is
always reported apart from its score on people it has never seen.

## Training: akouo-train

All of this is akouo's own code, in `akouo_models/`. It runs on an Apple chip's graphics, an NVIDIA
card, or a plain processor, whichever it finds.

| Model | Reads | Writes | Learns from |
| --- | --- | --- | --- |
| Lip model | mouth close-ups | the sounds being said (39 English sounds) | `data/manifest.jsonl`, made by akouo-lips |
| Fingerspelling model | one hand's points over time | letters, digits, space and some symbols | Google's recordings, and akouo signs files |

The lip model stops at sounds. Turning sounds into words is a job for a text model, later, when
akouo runs.

### What to expect

- **Fingerspelling:** this model is small enough to try on a laptop, once Google's recordings are in
  place. How long it takes to become useful has not been measured.
- **Lip model, `tiny`:** small enough to try on a laptop. It shows whether the data and the code
  work. It will not be good enough to dictate with. Its speed has not been measured either.
- **Lip model, `base`:** a useful lip model needs this size, rented graphics cards and hundreds of
  hours of clips. The code is the same; use `--size base`.

A new model gets about 100% wrong. That is normal, and it can stay there for the first nights.

### Fingerspelling data

Put either or both of these in place:

- **Google's ASL Fingerspelling recordings** (CC BY 4.0, so credit Google). Download them from
  [Kaggle](https://www.kaggle.com/competitions/asl-fingerspelling/data), which needs a free account,
  into `data/spelling/google/`, so that `data/spelling/google/train.csv` and the folder
  `train_landmarks/` are there. `supplemental_metadata.csv` and `supplemental_landmarks/` are used
  too if present. **The files take about 190 GB once unpacked**, so check your disk first. They don't
  count against the nightly disk limit. The first time, each one is boiled down to a much smaller
  copy in `data/spelling/ready/`. After that the large `.parquet` files can be deleted; keep the
  `.csv` files.
- **akouo signs files** (My signs, Export). Only the letters are used. Add each one under its
  signer's name, and use the same name again for that person's newer exports:

  ```bash
  .venv/bin/akouo-train add-signs ~/Downloads/signs.json --name ann
  ```

Every recording is brought to 25 pictures a second, the rate at which akouo reads hands from the
camera. Two things had to be assumed, because the files don't say them: that Google's videos were
made at 30 pictures a second, as its paper says, and that a sign in a signs file took one second.

Each picture holds the shape of the hand, not where it is or how it moves across the screen. So a
letter made only by moving the hand, such as Z, may be mixed up with the still letter that looks
like it.

### Training by hand

```bash
.venv/bin/akouo-train lips --minutes 60        # carries on from last time
.venv/bin/akouo-train spelling --minutes 60
.venv/bin/akouo-train score lips               # how much the best model gets wrong
.venv/bin/akouo-train export spelling          # write it as an ONNX file, which an app can run
.venv/bin/akouo-train status                   # what every nightly run did, in plain words
```

After training, the new model is scored on recordings it never trained on. There are up to two
scores, always shown apart:

- **people never seen in training**, the one that counts
- **your own clips**, where it may know your face but not the sentence

The new model becomes the best one only if it gets less wrong than the best so far, on the same
recordings. People never seen in training decide that; your own clips decide only when there is
nobody else to test on, and the status then says so.

The same test recordings both pick the best model and give its score. So over many nights the score
looks a little better than the model really is.

Everything lands in `runs/` (not committed). Each model has its own folder there:

- `last.pt`: where training carries on from
- `best.pt`, `best.json` and `best.onnx`: the best model, its score, and the file an app can run. The
  `.onnx` file takes one recording at a time, and says inside what to give it and how to read the
  answer

A model file damaged by a crash is renamed, never deleted, and training goes on from the best model.

**Experiments with research-only recordings.** `--use open,research` also learns from recordings a
paid product may not use, such as TED talks. Those models are kept in folders of their own
(`runs/lips-tiny-research`), their exported files are called `best-research-only.onnx`, and akouo-train
refuses to use them as the normal model. The nightly run never uses such recordings.

Two things are reported when training starts, so you can see how much data is really used. Clips
with a word the pronouncing dictionary lacks (many names, and numbers written as digits) are left
out. And if nothing in the data has landed in the test part yet, the model is trained but not scored,
and nothing becomes the best. About 1 in 20 lip speakers and 1 in 10 signers are kept for the test,
so this can happen while there are only a few of them.

### Every night by itself

```bash
cp nightly.example.toml nightly.toml           # the limits; every line is explained in the file
cp sources.example.toml sources.toml           # where to look for video, if you haven't yet
scripts/install-nightly-mac.sh                 # start every night at 02:00
scripts/install-nightly-mac.sh --uninstall     # stop; your data and models stay
```

Run the install script again after changing `start_hour`. Other settings count from the next night.

Each night it:

1. Checks that it may run.
2. Takes in up to an hour of new video, cuts it into clips, and deletes its own downloads.
3. Trains each model that has data for an hour, carrying on from the night before.
4. Scores each one, and keeps the new one only if it is better.
5. Exports the best, and adds a line to `runs/history.jsonl`.

Read the results with `.venv/bin/akouo-train status`. It also says what was left out and why. The full
messages are in `runs/nightly.log`, and those of the six nights before in `runs/nightly.1.log` and on.

**It stays out of the way.** It is a plain program on your laptop. It never starts Claude or any
other AI service, so it uses none of your Claude limits. It also:

- runs only between 02:00 and 07:00, and stops at 07:00 whatever it is doing. If the laptop was
  asleep at 02:00 and wakes at 9, it does not run that day
- does not start on battery, and usually stops within 20 seconds of being unplugged
- takes in no more video once the files it made (clips, its own downloads and models) reach 50 GB.
  Recordings you put in place yourself, such as Google's or those in `data/raw`, are not counted
- stops if the disk has less than 20 GB free
- runs at low priority, one run at a time

What was learned before a stop is kept, and the next night goes on from there.

**Good to know:**

- The Mac must be awake at 02:00. In System Settings, search for "prevent automatic sleeping" and
  turn it on for when it is plugged in.
- macOS may block background programs from the Desktop, Documents and Downloads folders. Keep the
  akouo folder somewhere else, such as your home folder.
- New video comes only from sources with an open licence, and only with captions a person wrote.
  Videos without captions need the `label` step, which the nightly run does not do.
- A video longer than `new_video_hours` is passed over, and the status says how many were.
- A video that can't be used gets two more tries on other nights. After three failures in a row it
  takes no more video that night, because something else is probably wrong.
- Your own downloads in `data/raw` are left alone. Run `prepare` on them yourself, but not while the
  nightly run is going.
- To try it in the daytime: `.venv/bin/akouo-train nightly --now`. The other limits still apply.

### Using another trainer instead (optional)

`akouo-lips export` still writes the clips in the layout that
[Auto-AVSR](https://github.com/mpc001/auto_avsr), an open-source trainer, reads. It is useful for
comparing. None of its code or weights are part of akouo.

```bash
git clone https://github.com/mpc001/auto_avsr
.venv/bin/akouo-lips export out --tokens auto_avsr/spm/unigram
```

Score the words any model reads on the held-out test clips (people it never saw in training):

```bash
.venv/bin/akouo-lips score readings.jsonl          # lines of {"id": ..., "text": ...}
```

## What has and has not been tested

- akouo-train is tested on made-up data only (`.venv/bin/pytest`, 116 checks). Both models learn a
  small made-up dataset, on people they did not train on, using a plain processor. Two nightly runs
  in a row carry on from each other and keep the better model. Every limit is tried with made-up
  power, disk and clocks. One nightly data step cuts the test video into clips for real.
- **Not tested for akouo-train:** real talking video, Apple or NVIDIA graphics, and downloading from
  YouTube at night. No useful model has been trained.
- The reader for Google's fingerspelling files was written from the dataset's published layout and
  **has not been run on the real files**. The files don't say how wide each video was, so it assumes
  the size in Google's paper (1944 x 2592). Their total size, 190 GB, was not checked either.
- The Mac schedule **has not been run on a Mac**. A test reads the schedule file back and checks it,
  nothing more, and the install script was run with a stand-in for macOS. After the first night, look
  at `akouo-train status`.
- Tested for akouo-lips (29 checks): the GRID importer on tiny made-up zips, captions, licences, scoring, clip choosing, speech
  labelling, and the whole path from a video to the trainer's files, on a test video made from one
  photo.
- Speech labelling was run once with the real Whisper model (the smallest one) on a test clip with
  a computer voice: word times were right and the clip was cut into its three sentences, with one
  phrase misheard. It has not been run on real recordings or with the larger models.
- Listing YouTube search results works. Reading a video's licence and downloading it could not be
  tested from the cloud machine this was built on.
- Not yet run on real talking video: the "lips move with the sound" threshold (0.3) is a starting
  value. Check the first batch by eye and adjust `--min-speaking`.
- The practice screen was run in the real app with a stand-in camera: it recorded, saved the clip
  with its sentence, and `my-clips` read it. Scoring a clip with a model was not run (it needs an
  API key).

## Next steps

1. Import some GRID speakers and train the `tiny` lip model on them. Then run `find`, `download` and
   `prepare` on a first 10 hours of real talking and look at the clips.
2. Record a few minutes of practice clips in akouo, with the score switch on, for a baseline.
3. Put Google's fingerspelling recordings in place and install the nightly run.
4. When the fingerspelling model beats what the app does now, let the app load it.
5. With hundreds of hours of clips, train the `base` lip model on rented graphics cards, and let a
   text model turn its sounds into words.
