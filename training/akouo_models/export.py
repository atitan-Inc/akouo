"""Writes a trained model as an ONNX file, which an app can run without PyTorch, and checks it."""
import json
import logging
import os
import warnings
from pathlib import Path

import numpy as np
import torch

from .engine import model_from

MOST_DIFFERENCE = 1e-3  # between PyTorch's answer and the exported file's


def export(task, checkpoint: Path, out: Path) -> float:
    """Exports the checkpoint. Returns the largest difference from PyTorch's own answers on two samples.

    The file takes one or more recordings of any length and gives each label's log-likelihood per
    picture. The labels, and what the input must look like, are written inside the file.
    """
    import onnx

    model, steps = model_from(checkpoint, task)
    sample = task.example_input()
    out.parent.mkdir(parents=True, exist_ok=True)
    new = out.with_name(out.name + ".new")
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # the exporter's notes to programmers
        logging.getLogger("torch.onnx").setLevel(logging.ERROR)
        torch.onnx.export(model, (sample,), str(new), input_names=["input"], output_names=["output"], opset_version=17, dynamo=False,
                          dynamic_axes={"input": {0: "recordings", 1: "pictures"}, "output": {0: "recordings", 1: "pictures"}})
    file = onnx.load(str(new))
    onnx.helper.set_model_props(file, {"model": task.name, "steps": str(steps), "labels": json.dumps(list(task.labels)), **{k: str(v) for k, v in task.about.items()}})
    onnx.checker.check_model(file)
    onnx.save(file, str(new))
    # a second sample of another length, to show the file isn't tied to the first
    longer = torch.cat([sample, sample.flip(1)[:, : sample.shape[1] // 2]], 1)
    difference = max(compare(model, new, s) for s in (sample, longer))
    if not difference < MOST_DIFFERENCE:
        new.unlink()
        raise RuntimeError(f"The exported file gives different answers (off by {difference:.4f}), so it was not kept.")
    os.replace(new, out)
    return difference


def compare(model: torch.nn.Module, file: Path, sample: torch.Tensor) -> float:
    """The largest difference between the model's answers and the exported file's."""
    import onnxruntime

    session = onnxruntime.InferenceSession(str(file), providers=["CPUExecutionProvider"])
    theirs = session.run(None, {"input": sample.numpy()})[0]
    with torch.no_grad():
        ours = model(sample).numpy()
    return float(np.abs(ours - theirs).max())
