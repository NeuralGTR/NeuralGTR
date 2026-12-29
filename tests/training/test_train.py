import json

import numpy as np
import torch

from neuralgtr.config import Config, DataConfig, TrainConfig
from neuralgtr.modeling.runtime import load_checkpoint
from neuralgtr.training.train import run


def _cfg(tmp_path, tiny_cfg) -> Config:
    data = tmp_path / "data"
    data.mkdir()
    rng = np.random.default_rng(0)
    for split in ("train", "val"):
        rng.integers(0, tiny_cfg.vocab_size, 4096, dtype=np.uint16).tofile(data / f"{split}.bin")
    (data / "meta.json").write_text(json.dumps({"dtype": "uint16"}))
    train = TrainConfig(
        batch_size=2,
        max_steps=20,
        warmup_steps=2,
        eval_interval=1000,
        eval_steps=1,
        log_interval=1000,
        ckpt_interval=1000,
        out_dir=str(tmp_path / "ckpt"),
        dtype="float32",
        device="cpu",
    )
    return Config(name="test", model=tiny_cfg, data=DataConfig(out_dir=str(data)), train=train)


def test_max_hours_stops_early_and_resumes(tmp_path, tiny_cfg):
    cfg = _cfg(tmp_path, tiny_cfg)
    out = run(cfg, max_hours=0.0)  # budget already spent: stop after the first step
    assert out.name == "latest.pt"
    assert not (tmp_path / "ckpt" / "model.pt").exists()
    assert load_checkpoint(out, "cpu")["step"] == 1

    final = run(cfg, resume=True)
    assert final.name == "model.pt"
    assert load_checkpoint(final, "cpu")["step"] == cfg.train.max_steps
    assert torch.isfinite(
        torch.tensor(json.loads((tmp_path / "ckpt" / "pretrain_log.jsonl").read_text().splitlines()[-1])["val_loss"])
    )
