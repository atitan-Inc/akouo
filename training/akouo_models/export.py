"""Writes a trained model as an ONNX file, which an app can run without PyTorch, and checks it."""
import json
import logging
import os
import warnings
from pathlib import Path

import numpy as np
import torch

from .engine import load, model_of, research

MOST_DIFFERENCE = 1e-3  # between PyTorch's answer and the exported file's
RESEARCH = "research only: made with recordings that a paid product may not use"
DECODING = ("Greedy CTC: take the likeliest label of every picture, join labels that repeat in a row into one, "
            "then drop every label 0, the blank, which means nothing new.")


def file_name(which: str, use: str) -> str:
    return f"{which}-research-only.onnx" if research(use) else f"{which}.onnx"


def export(task, checkpoint: Path, out: Path) -> float:
    """Exports the checkpoint. Returns the largest difference from PyTorch's own answers on two samples.

    The file takes one recording at a time, of any length, and gives each label's log-likelihood per
    picture. What the input must look like and how to read the answer are written inside the file.
    """
    import onnx

    state = load(checkpoint, task)
    model = model_of(state, task)
    if research(state["use"]) and "research-only" not in out.name:
        raise ValueError("This model learned from research-only recordings, so its file name must have research-only in it.")
    sample = task.example_input()
    out.parent.mkdir(parents=True, exist_ok=True)
    new = out.with_name(out.name + ".new")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # the exporter's notes to programmers
        logging.getLogger("torch.onnx").setLevel(logging.ERROR)
        torch.onnx.export(model, (sample,), str(new), input_names=["input"], output_names=["output"], opset_version=17, dynamo=False,
                          dynamic_axes={"input": {1: "pictures"}, "output": {1: "pictures"}})
    file = onnx.load(str(new))
    onnx.helper.set_model_props(file, {
        **task.about, "model": task.name, "use": RESEARCH if research(state["use"]) else state["use"], "step": str(state["steps"]), "model_id": state["id"],
        "labels": json.dumps(list(task.labels)), "blank": "0", "output": "1 x pictures x labels: the natural log of how likely each label is", "decoding": DECODING})
    onnx.checker.check_model(file)
    with new.open("wb") as f:
        f.write(file.SerializeToString())
        f.flush()
        os.fsync(f.fileno())
    # a second sample of another length, to show the file isn't tied to the first
    longer = torch.cat([sample, sample.flip(1)[:, : sample.shape[1] // 2]], 1)
    difference = max(compare(model, new, s) for s in (sample, longer))
    if not difference < MOST_DIFFERENCE:
        new.unlink()
        raise RuntimeError(f"The exported file gives different answers (off by {difference:.4f}), so it was not kept.")
    os.replace(new, out)
    return difference


def exported_id(file: Path) -> str | None:
    """Which model an exported file holds. None if it can't be read."""
    import onnx

    try:
        return {p.key: p.value for p in onnx.load(str(file)).metadata_props}.get("model_id")
    except Exception:  # missing or damaged: it will be made again
        return None


def compare(model: torch.nn.Module, file: Path, sample: torch.Tensor) -> float:
    """The largest difference between the model's answers and the exported file's."""
    import onnxruntime

    session = onnxruntime.InferenceSession(str(file), providers=["CPUExecutionProvider"])
    theirs = session.run(None, {"input": sample.numpy()})[0]
    with torch.no_grad():
        ours = model(sample).numpy()
    return float(np.abs(ours - theirs).max())
