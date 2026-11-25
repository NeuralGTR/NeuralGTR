"""Device selection, precision, and checkpoint I/O."""

from __future__ import annotations

import contextlib
from pathlib import Path

import torch

from neuralgtr.config import Config, config_from_dict
from neuralgtr.modeling.transformer import NeuralGTR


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


def save_checkpoint(
    path: str | Path, model: NeuralGTR, cfg: Config, step: int, optimizer=None, extra: dict | None = None
) -> None:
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
    # weights_only=True: refuse pickled code, so a malicious .pt file cannot run anything.
    return torch.load(path, map_location=device, weights_only=True)


# Exported model directories (``neuralgtr export``) contain these files.
SAFETENSORS_FILE = "model.safetensors"
CONFIG_FILE = "config.json"
TOKENIZER_FILE = "tokenizer.json"


def export_model(checkpoint: str | Path, out_dir: str | Path, tokenizer_path: str | Path | None = None) -> Path:
    """Write weights as safetensors + config.json + tokenizer.json: the shareable format."""
    import json
    import shutil

    from safetensors.torch import save_model

    model, cfg = load_model(checkpoint, "cpu")
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    save_model(model, str(out / SAFETENSORS_FILE), metadata={"format": "neuralgtr-v1", "name": cfg.name})
    (out / CONFIG_FILE).write_text(json.dumps(cfg.to_dict(), indent=2))
    shutil.copy2(tokenizer_path or cfg.tokenizer_path, out / TOKENIZER_FILE)
    return out


def load_model(path: str | Path, device: str = "auto") -> tuple[NeuralGTR, Config]:
    """Load a training checkpoint (.pt) or an exported directory / .safetensors file."""
    device = pick_device(device)
    path = Path(path)
    if path.is_dir() or path.suffix == ".safetensors":
        import json

        from safetensors.torch import load_model as load_safetensors

        root = path if path.is_dir() else path.parent
        cfg = config_from_dict(json.loads((root / CONFIG_FILE).read_text()))
        model = NeuralGTR(cfg.model)
        load_safetensors(model, str(root / SAFETENSORS_FILE), device="cpu")
    else:
        ckpt = load_checkpoint(path, "cpu")
        cfg = config_from_dict(ckpt["config"])
        model = NeuralGTR(cfg.model)
        model.load_state_dict(ckpt["model"])
    model.to(device).eval()
    return model, cfg


def tokenizer_path_for(model_path: str | Path, cfg: Config) -> str:
    """Exported directories ship their own tokenizer; checkpoints point at one."""
    path = Path(model_path)
    root = path if path.is_dir() else path.parent
    bundled = root / TOKENIZER_FILE
    return str(bundled) if bundled.exists() else cfg.tokenizer_path
