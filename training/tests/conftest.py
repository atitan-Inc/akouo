import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")  # as akouo-train sets it: a busy computer must not make training crawl

import pytest


@pytest.fixture(scope="session")
def made_data(tmp_path_factory):
    """One folder with made-up lip clips and fingerspelling recordings, shared by the training tests. Read only."""
    import made_up

    data = tmp_path_factory.mktemp("made") / "data"
    made_up.lip_clips(data)
    made_up.google(data / "spelling" / "google")
    made_up.signs_file(data / "spelling" / "signs" / "signs.json")
    return data


@pytest.fixture(scope="session")
def trained(made_data, tmp_path_factory):
    """Both models after a short but real training on the made-up data: (runs folder, {name: (error before, error after)}).

    Trained once and shared, because it is the slowest part of the tests. Copy the folder before changing it.
    """
    import time

    import torch

    from akouo_models import engine, lips, spelling
    from akouo_models.improve import improve

    runs, errors = tmp_path_factory.mktemp("trained") / "runs", {}
    # (model, its data, pictures per step, steps): small steps, to be quick on a plain processor
    for task, data, pictures, steps in ((lips.LipTask("tiny"), lips.examples(made_data), 200, 160),
                                        (spelling.SpellingTask(), spelling.examples(made_data, log=lambda *_: None), 1000, 150)):
        train, test, _ = data
        task.most_pictures = pictures
        torch.manual_seed(0)
        before = engine.score(task, task.build(), test).rate
        began = time.monotonic()
        after = improve(task, train, test, runs / task.name, steps=steps, warmup=30, top_rate=1e-3, log=lambda *_: None)["score"]
        errors[task.name] = (before, after)
        print(f"\n{task.title}: error went from {before:.1%} to {after:.1%} in {steps} steps, {time.monotonic() - began:.0f} s")
    return runs, errors
