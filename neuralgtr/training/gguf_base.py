"""Rebuild Hugging Face (safetensors) weights from a GGUF derivative of a model we have in HF form.

Some open models are only published as GGUF, the llama.cpp format for running a model, not
training it. When such a model is a modified copy of a model whose safetensors weights we
have (e.g. an HauhauCS Qwen3.5-9B), this module undoes llama.cpp's conversion tensor by
tensor and writes a copy of the official checkpoint with the modified weights put in.

llama.cpp's converter (``conversion/qwen.py``) only does exact, reversible steps for the
tensors that matter: plain copies, and for the linear-attention (Gated DeltaNet) layers a
reordering of the value heads from grouped to tiled order. Those are inverted bit-exactly.
A few small float tensors go through ``+ 1`` (norms) or ``-exp`` (``A_log``); those can't be
inverted exactly, so they must match the official ones (up to bf16 rounding) and are kept,
or the rebuild stops.

The GGUF can be a local path or an https URL (read with range requests, so an 18 GB file
never has to be stored). Supports BF16 and F32 GGUF tensors and Qwen3.5-style models.
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import struct
import time
import urllib.request
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

GGUF_F32, GGUF_BF16 = 0, 30
_SCALAR = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}
_CHUNK = 256 << 20


class _Source:
    """Random access to a local GGUF file or a remote one (HTTP range requests, with retries)."""

    def __init__(self, path_or_url: str):
        self.url = path_or_url if path_or_url.startswith(("http://", "https://")) else None
        self.path = None if self.url else path_or_url

    def read(self, start: int, n: int) -> bytes:
        if self.path:
            with open(self.path, "rb") as f:
                f.seek(start)
                return f.read(n)
        out = bytearray()
        while len(out) < n:
            part = min(_CHUNK, n - len(out))
            out += self._range(start + len(out), part)
        return bytes(out)

    def _range(self, start: int, n: int) -> bytes:
        for attempt in range(5):
            try:
                req = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{start + n - 1}"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    data = r.read()
                if len(data) == n:
                    return data
            except OSError:
                pass
            time.sleep(2**attempt)
        raise OSError(f"could not read {n} bytes at {start} from {self.url}")


class _Reader:
    """Sequential reader over the GGUF header, fetching more bytes as needed."""

    def __init__(self, src: _Source):
        self.src, self.buf, self.pos = src, b"", 0

    def take(self, n: int) -> bytes:
        while self.pos + n > len(self.buf):
            more = self.src.read(len(self.buf), 8 << 20)
            if not more:
                raise ValueError("GGUF header ends early")
            self.buf += more
        b = self.buf[self.pos : self.pos + n]
        self.pos += n
        return b

    def num(self, fmt: str):
        return struct.unpack("<" + fmt, self.take(struct.calcsize(fmt)))[0]

    def string(self) -> str:
        return self.take(self.num("Q")).decode("utf-8", "replace")

    def value(self, typ: int):
        if typ in _SCALAR:
            return self.num(_SCALAR[typ])
        if typ == 8:
            return self.string()
        if typ == 9:
            elem, n = self.num("I"), self.num("Q")
            return [self.value(elem) for _ in range(n)]
        raise ValueError(f"unknown GGUF value type {typ}")


@dataclass(frozen=True)
class GGUFTensor:
    name: str
    shape: tuple[int, ...]  # PyTorch order (GGUF stores dimensions reversed)
    type: int
    offset: int  # absolute byte offset in the file


def read_gguf(path_or_url: str) -> tuple[dict, list[GGUFTensor], _Source]:
    """The metadata and tensor list of a GGUF file (only the header is read)."""
    src = _Source(path_or_url)
    r = _Reader(src)
    if r.take(4) != b"GGUF":
        raise ValueError(f"{path_or_url} is not a GGUF file")
    r.num("I")  # version
    n_tensors, n_kv = r.num("Q"), r.num("Q")
    kv = {}
    for _ in range(n_kv):
        key = r.string()
        kv[key] = r.value(r.num("I"))
    infos = []
    for _ in range(n_tensors):
        name = r.string()
        dims = [r.num("Q") for _ in range(r.num("I"))]
        typ, off = r.num("I"), r.num("Q")
        infos.append((name, tuple(reversed(dims)), typ, off))
    align = kv.get("general.alignment", 32)
    start = (r.pos + align - 1) // align * align
    return kv, [GGUFTensor(n, s, t, start + o) for n, s, t, o in infos], src


def read_tensor(src: _Source, t: GGUFTensor) -> np.ndarray:
    """A GGUF tensor as float32 (BF16 widens exactly)."""
    n = math.prod(t.shape)
    if t.type == GGUF_BF16:
        raw = np.frombuffer(src.read(t.offset, 2 * n), np.uint16)
        return (raw.astype(np.uint32) << 16).view(np.float32).reshape(t.shape)
    if t.type == GGUF_F32:
        return np.frombuffer(src.read(t.offset, 4 * n), np.float32).reshape(t.shape).copy()
    raise ValueError(f"{t.name}: GGUF type {t.type} is quantized; use the BF16 or F32 file")


# --- names -----------------------------------------------------------------------------

_LAYER = {
    "attn_norm.weight": "input_layernorm.weight",
    "post_attention_norm.weight": "post_attention_layernorm.weight",
    "ffn_down.weight": "mlp.down_proj.weight",
    "ffn_gate.weight": "mlp.gate_proj.weight",
    "ffn_up.weight": "mlp.up_proj.weight",
    "attn_q.weight": "self_attn.q_proj.weight",
    "attn_k.weight": "self_attn.k_proj.weight",
    "attn_v.weight": "self_attn.v_proj.weight",
    "attn_output.weight": "self_attn.o_proj.weight",
    "attn_q_norm.weight": "self_attn.q_norm.weight",
    "attn_k_norm.weight": "self_attn.k_norm.weight",
    "attn_qkv.weight": "linear_attn.in_proj_qkv.weight",
    "attn_gate.weight": "linear_attn.in_proj_z.weight",
    "ssm_alpha.weight": "linear_attn.in_proj_a.weight",
    "ssm_beta.weight": "linear_attn.in_proj_b.weight",
    "ssm_a": "linear_attn.A_log",
    "ssm_dt.bias": "linear_attn.dt_bias",
    "ssm_conv1d.weight": "linear_attn.conv1d.weight",
    "ssm_norm.weight": "linear_attn.norm.weight",
    "ssm_out.weight": "linear_attn.out_proj.weight",
}
_GLOBAL = {"token_embd.weight": "embed_tokens.weight", "output_norm.weight": "norm.weight"}


def kind_of(gguf_name: str) -> str:
    """The tensor kind: the GGUF name without its ``blk.N.`` prefix."""
    return re.sub(r"^blk\.\d+\.", "", gguf_name)


def hf_name(gguf_name: str, prefix: str = "model.language_model.") -> str | None:
    """The Hugging Face name of a GGUF tensor (None if unknown)."""
    if gguf_name == "output.weight":
        return "lm_head.weight"
    if gguf_name in _GLOBAL:
        return prefix + _GLOBAL[gguf_name]
    m = re.match(r"blk\.(\d+)\.(.+)", gguf_name)
    if m and m.group(2) in _LAYER:
        return f"{prefix}layers.{m.group(1)}.{_LAYER[m.group(2)]}"
    return None


# --- transforms --------------------------------------------------------------------------


@dataclass(frozen=True)
class Heads:
    """Linear-attention head layout (``linear_*`` keys of the text config)."""

    k_heads: int
    v_heads: int
    k_dim: int
    v_dim: int

    @classmethod
    def from_config(cls, cfg: dict) -> Heads:
        t = cfg.get("text_config", cfg)
        return cls(
            t["linear_num_key_heads"], t["linear_num_value_heads"], t["linear_key_head_dim"], t["linear_value_head_dim"]
        )


def _swap_heads(a: np.ndarray, dim: int, outer: int, inner: int, head_dim: int) -> np.ndarray:
    """Views axis ``dim`` as (outer, inner, head_dim) and swaps the first two."""
    a = np.moveaxis(a, dim, 0)
    s = a.shape
    a = a.reshape(outer, inner, head_dim, *s[1:]).swapaxes(0, 1).reshape(s)
    return np.moveaxis(a, 0, dim)


def to_tiled(a: np.ndarray, dim: int, h: Heads, head_dim: int) -> np.ndarray:
    """llama.cpp's ``_reorder_v_heads``: V heads grouped by K head -> tiled."""
    return _swap_heads(a, dim, h.k_heads, h.v_heads // h.k_heads, head_dim)


def to_grouped(a: np.ndarray, dim: int, h: Heads, head_dim: int) -> np.ndarray:
    """The inverse of ``to_tiled``."""
    return _swap_heads(a, dim, h.v_heads // h.k_heads, h.k_heads, head_dim)


# Exactly invertible kinds: plain copies and value-head reorderings.
PLAIN = {
    "token_embd.weight",
    "output.weight",
    "attn_q.weight",
    "attn_k.weight",
    "attn_v.weight",
    "attn_output.weight",
    "ffn_down.weight",
    "ffn_gate.weight",
    "ffn_up.weight",
}
REORDERED = {
    "attn_qkv.weight",
    "attn_gate.weight",
    "ssm_alpha.weight",
    "ssm_beta.weight",
    "ssm_dt.bias",
    "ssm_conv1d.weight",
    "ssm_out.weight",
}
# Float transforms (not exactly invertible): must match the official tensor and are kept.
NORMS_PLUS_ONE = {"attn_norm.weight", "post_attention_norm.weight", "output_norm.weight"}
NORMS_PLUS_ONE |= {"attn_q_norm.weight", "attn_k_norm.weight"}
KEPT = NORMS_PLUS_ONE | {"ssm_a", "ssm_norm.weight"}


def gguf_from_hf(kind: str, a: np.ndarray, h: Heads) -> np.ndarray:
    """What llama.cpp's converter writes for an official tensor (float32 in, float32 out)."""
    qk = 2 * h.k_heads * h.k_dim
    if kind == "attn_qkv.weight":
        return np.concatenate([a[:qk], to_tiled(a[qk:], 0, h, h.v_dim)])
    if kind == "ssm_conv1d.weight":
        a = a.reshape(a.shape[0], -1)
        return np.concatenate([a[:qk], to_tiled(a[qk:], 0, h, h.v_dim)])
    if kind == "attn_gate.weight":
        return to_tiled(a, 0, h, h.v_dim)
    if kind in ("ssm_alpha.weight", "ssm_beta.weight"):
        return to_tiled(a, 0, h, 1)
    if kind == "ssm_dt.bias":
        return to_tiled(a[:, None], 0, h, 1)[:, 0]
    if kind == "ssm_a":
        return to_tiled(-np.exp(a)[:, None], 0, h, 1)[:, 0]
    if kind == "ssm_out.weight":
        return to_tiled(a, 1, h, h.v_dim)
    if kind in NORMS_PLUS_ONE:
        return a + 1
    return a


def hf_from_gguf(kind: str, a: np.ndarray, h: Heads, hf_shape: tuple[int, ...]) -> np.ndarray:
    """The official-layout tensor for a GGUF tensor of an exactly invertible kind."""
    qk = 2 * h.k_heads * h.k_dim
    if kind in ("attn_qkv.weight", "ssm_conv1d.weight"):
        out = np.concatenate([a[:qk], to_grouped(a[qk:], 0, h, h.v_dim)])
    elif kind == "attn_gate.weight":
        out = to_grouped(a, 0, h, h.v_dim)
    elif kind in ("ssm_alpha.weight", "ssm_beta.weight"):
        out = to_grouped(a, 0, h, 1)
    elif kind == "ssm_dt.bias":
        out = to_grouped(a[:, None], 0, h, 1)[:, 0]
    elif kind == "ssm_out.weight":
        out = to_grouped(a, 1, h, h.v_dim)
    elif kind in PLAIN:
        out = a
    else:
        raise ValueError(f"{kind} is not exactly invertible")
    return np.ascontiguousarray(out).reshape(hf_shape)


# --- rebuild -----------------------------------------------------------------------------


def _bf16_exact(a: np.ndarray) -> bool:
    return not (a.view(np.uint32) & 0xFFFF).any()


def rebuild(
    gguf: str,
    hf_dir: str,
    out_dir: str,
    log: Callable[[str], None] = print,
    min_unchanged: float = 0.25,
) -> dict:
    """Writes ``out_dir``: the official checkpoint in ``hf_dir`` with the GGUF's weights put in.

    Raises if a tensor doesn't map back exactly, or if fewer than ``min_unchanged`` of the
    copied tensors are identical to the official ones (a sign the GGUF is not a derivative
    of this checkpoint, or the mapping is wrong). Returns a summary (also ``rebuild.json``).
    """
    import torch
    from safetensors.torch import load_file, save_file

    with open(f"{hf_dir}/config.json") as f:
        heads = Heads.from_config(json.load(f))
    kv, tensors, src = read_gguf(gguf)
    by_hf = {}
    for t in tensors:
        name = hf_name(t.name)
        if name is None:
            raise ValueError(f"no Hugging Face name for GGUF tensor {t.name}")
        by_hf[name] = t
    with open(f"{hf_dir}/model.safetensors.index.json") as f:
        index = json.load(f)
    missing = set(by_hf) - set(index["weight_map"])
    if missing:
        raise ValueError(f"GGUF tensors missing from the checkpoint: {sorted(missing)[:5]}")

    os.makedirs(out_dir, exist_ok=True)
    stats: Counter = Counter()
    changed: list[str] = []
    for shard in sorted(set(index["weight_map"].values())):
        weights = load_file(f"{hf_dir}/{shard}")
        for name, official in weights.items():
            t = by_hf.get(name)
            if t is None:
                stats["kept, not in GGUF"] += 1  # vision tower, MTP head
                continue
            kind = kind_of(t.name)
            ref = official.float().numpy()
            g = read_tensor(src, t)
            if kind in KEPT:
                want = gguf_from_hf(kind, ref, heads)
                if want.shape != g.shape or not np.allclose(g, want, rtol=1e-2, atol=1e-6):
                    raise ValueError(f"{t.name}: differs from the official {name}; it can't be inverted exactly")
                stats["kept, same up to rounding"] += 1
                continue
            new = hf_from_gguf(kind, g, heads, tuple(official.shape))
            if official.dtype == torch.bfloat16 and not _bf16_exact(new):
                # An F32 GGUF tensor the modification changed: store it the way the checkpoint does.
                new = torch.from_numpy(new).to(torch.bfloat16).float().numpy()
                stats["rounded to bf16"] += 1
            if np.array_equal(new, ref):
                stats["identical"] += 1
                continue
            weights[name] = torch.from_numpy(new).to(official.dtype)
            changed.append(name)
            stats["changed"] += 1
        save_file(weights, f"{out_dir}/{shard}", metadata={"format": "pt"})
        log(f"{shard}: {dict(stats)}")
        del weights

    copied = stats["identical"] + stats["changed"]
    if copied and stats["identical"] < min_unchanged * copied:
        raise ValueError(f"only {stats['identical']} of {copied} tensors match the official checkpoint")
    for f in os.listdir(hf_dir):
        if not f.endswith(".safetensors") and os.path.isfile(f"{hf_dir}/{f}"):
            shutil.copy(f"{hf_dir}/{f}", f"{out_dir}/{f}")
    summary = {
        "source": gguf,
        "architecture": kv.get("general.architecture"),
        "stats": dict(stats),
        "changed_by_kind": dict(Counter(re.sub(r"layers\.\d+\.", "", n) for n in changed)),
    }
    with open(f"{out_dir}/rebuild.json", "w") as f:
        json.dump(summary, f, indent=2)
    log(json.dumps(summary, indent=2))
    return summary
