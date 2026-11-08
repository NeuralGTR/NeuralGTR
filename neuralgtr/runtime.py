"""Device selection, precision, and checkpoint I/O."""

from __future__ import annotations

import contextlib
from pathlib import Path

import torch

from .config import Config, config_from_dict
from .model import NeuralGTR


def pick_device(pref: str = "auto") -> str:
    if pref != "auto":
        return pref
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def pick_dtype(pref: str, device: str) -> torch.dtype:
    if pref == "auto":
        if device.startswith("cuda") and torch.cuda.is_bf16_supported():
            return torch.bfloat16
        # MPS/CPU: float32 is the most reliable choice for small models.
        return torch.float32
    return {"float32": torch.float32, "bfloat16": torch.bfloat16, "float16": torch.float16}[pref]


def autocast_ctx(device: str, dtype: torch.dtype):
    if dtype == torch.float32:
        return contextlib.nullcontext()
    return torch.autocast(device_type=device.split(":")[0], dtype=dtype)


def save_checkpoint(path: str | Path, model: NeuralGTR, cfg: Config, step: int, optimizer=None, extra: dict | None = None) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = getattr(model, "_orig_mod", model)
    raw = getattr(raw, "module", raw)
    payload = {
        "model": raw.state_dict(),
        "config": cfg.to_dict(),
        "step": step,
        "format": "neuralgtr-v1",
    }
    if optimizer is not None:
        payload["optimizer"] = optimizer.state_dict()
    if extra:
        payload.update(extra)
    tmp = path.with_suffix(path.suffix + ".tmp")
    torch.save(payload, tmp)
    tmp.replace(path)


def load_checkpoint(path: str | Path, device: str = "cpu") -> dict:
    return torch.load(path, map_location=device, weights_only=False)


def load_model(path: str | Path, device: str = "auto") -> tuple[NeuralGTR, Config]:
    device = pick_device(device)
    ckpt = load_checkpoint(path, device)
    cfg = config_from_dict(ckpt["config"])
    model = NeuralGTR(cfg.model)
    model.load_state_dict(ckpt["model"])
    model.to(device).eval()
    return model, cfg
