# Lip model (tiny), first real training

The best lip model so far, kept here so it is not lost between training machines.

- `best.onnx`: the model in the format an app can run.
- `best.pt`: the same model in the format training carries on from. To continue it, copy this folder
  to `training/runs/lips-tiny/` and also copy `best.pt` there as `last.pt`.
- `best.json`: its score.

**Score:** 29.5% of sounds wrong on a person never seen in training (400 recordings of one speaker,
31 December 2026).

**Trained on:** ten speakers of the GRID corpus (Cooke, Barker, Cunningham and Shao; CC BY 4.0),
about 9,800 three-second recordings of short command sentences, for 223 minutes without a graphics card.

**Not ready for the app.** It has only seen command phrases such as "bin blue at f two now", so it
knows mouth shapes but not everyday speech, and it gives sounds, not finished words.
