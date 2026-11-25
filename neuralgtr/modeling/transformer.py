"""NeuralGTR transformer.

A decoder-only transformer in the style of Llama / Mistral / Qwen:

* pre-norm residual blocks with RMSNorm
* rotary position embeddings (RoPE)
* grouped-query attention (GQA) via ``scaled_dot_product_attention``
* SwiGLU feed-forward
* optional weight tying between the token embedding and the LM head
* a pre-allocated KV cache for fast autoregressive decoding

The same module is used at every scale; only :class:`ModelConfig` changes.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import torch
import torch.nn as nn
import torch.nn.functional as F

from neuralgtr.config import ModelConfig


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float = 1e-5) -> None:
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # Normalize in float32 for stability under bf16/fp16 autocast.
        xf = x.float()
        xf = xf * torch.rsqrt(xf.pow(2).mean(-1, keepdim=True) + self.eps)
        return xf.type_as(x) * self.weight


def _yarn_inv_freq(
    inv_freq: torch.Tensor,
    head_dim: int,
    theta: float,
    factor: float,
    orig_len: int,
    beta_fast: float,
    beta_slow: float,
) -> torch.Tensor:
    """YaRN's NTK-by-parts (Peng et al., 2023): fast-rotating dims (which see many full turns
    within the original context) keep their frequency, slow ones are interpolated by
    ``factor``, and a linear ramp blends the band between them."""

    def correction_dim(rotations: float) -> float:
        return head_dim * math.log(orig_len / (rotations * 2 * math.pi)) / (2 * math.log(theta))

    low = max(math.floor(correction_dim(beta_fast)), 0)
    high = min(math.ceil(correction_dim(beta_slow)), head_dim // 2 - 1)
    if high <= low:
        high = low + 1e-3
    ramp = ((torch.arange(head_dim // 2, dtype=torch.float32) - low) / (high - low)).clamp(0, 1)
    return inv_freq * (1 - ramp) + (inv_freq / factor) * ramp


def precompute_rope(
    head_dim: int,
    max_seq_len: int,
    theta: float,
    scaling: str = "none",
    factor: float = 1.0,
    original_max_seq_len: int = 0,
    beta_fast: float = 32.0,
    beta_slow: float = 1.0,
) -> tuple[torch.Tensor, torch.Tensor]:
    """Return (cos, sin), each of shape [max_seq_len, head_dim].

    ``scaling`` stretches a model to a longer context than it was pretrained at
    (``ModelConfig.rope_scaling``); with "none" or factor 1 this is plain RoPE.
    """
    inv_freq = 1.0 / (theta ** (torch.arange(0, head_dim, 2, dtype=torch.float32) / head_dim))
    mscale = 1.0
    if scaling == "linear":
        inv_freq = inv_freq / factor
    elif scaling == "yarn" and factor > 1.0:
        orig = original_max_seq_len or max(1, round(max_seq_len / factor))
        inv_freq = _yarn_inv_freq(inv_freq, head_dim, theta, factor, orig, beta_fast, beta_slow)
        # Attention temperature: sharpens attention that longer contexts would otherwise blur.
        mscale = 0.1 * math.log(factor) + 1.0
    t = torch.arange(max_seq_len, dtype=torch.float32)
    freqs = torch.outer(t, inv_freq)  # [T, head_dim/2]
    emb = torch.cat([freqs, freqs], dim=-1)  # [T, head_dim]
    return emb.cos() * mscale, emb.sin() * mscale


def _rotate_half(x: torch.Tensor) -> torch.Tensor:
    x1, x2 = x.chunk(2, dim=-1)
    return torch.cat([-x2, x1], dim=-1)


def apply_rope(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
    """x: [B, H, T, D]; cos/sin: [T, D]."""
    cos = cos[None, None].to(x.dtype)
    sin = sin[None, None].to(x.dtype)
    return x * cos + _rotate_half(x) * sin


@dataclass
class KVCache:
    """Pre-allocated per-layer key/value buffers.

    ``k[i]`` / ``v[i]`` have shape [B, n_kv_heads, max_seq_len, head_dim].
    ``pos`` is the number of positions already written.
    """

    k: list[torch.Tensor]
    v: list[torch.Tensor]
    pos: int = 0

    @classmethod
    def empty(
        cls,
        cfg: ModelConfig,
        batch_size: int,
        device: torch.device | str,
        dtype: torch.dtype,
        max_seq_len: int | None = None,
    ) -> KVCache:
        length = max_seq_len or cfg.max_seq_len
        shape = (batch_size, cfg.n_kv_heads, length, cfg.head_dim)
        k = [torch.zeros(shape, device=device, dtype=dtype) for _ in range(cfg.n_layers)]
        v = [torch.zeros(shape, device=device, dtype=dtype) for _ in range(cfg.n_layers)]
        return cls(k=k, v=v, pos=0)

    @property
    def capacity(self) -> int:
        return self.k[0].shape[2]


class Attention(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.n_heads = cfg.n_heads
        self.n_kv_heads = cfg.n_kv_heads
        self.head_dim = cfg.head_dim
        self.n_rep = cfg.n_heads // cfg.n_kv_heads
        self.dropout = cfg.dropout
        self.wq = nn.Linear(cfg.d_model, cfg.n_heads * cfg.head_dim, bias=False)
        self.wk = nn.Linear(cfg.d_model, cfg.n_kv_heads * cfg.head_dim, bias=False)
        self.wv = nn.Linear(cfg.d_model, cfg.n_kv_heads * cfg.head_dim, bias=False)
        self.wo = nn.Linear(cfg.n_heads * cfg.head_dim, cfg.d_model, bias=False)

    def forward(
        self,
        x: torch.Tensor,
        cos: torch.Tensor,
        sin: torch.Tensor,
        cache: KVCache | None = None,
        layer_idx: int = 0,
    ) -> torch.Tensor:
        B, T, _ = x.shape
        q = self.wq(x).view(B, T, self.n_heads, self.head_dim).transpose(1, 2)
        k = self.wk(x).view(B, T, self.n_kv_heads, self.head_dim).transpose(1, 2)
        v = self.wv(x).view(B, T, self.n_kv_heads, self.head_dim).transpose(1, 2)
        q = apply_rope(q, cos, sin)
        k = apply_rope(k, cos, sin)

        start = 0
        if cache is not None:
            start = cache.pos
            cache.k[layer_idx][:, :, start : start + T] = k
            cache.v[layer_idx][:, :, start : start + T] = v
            k = cache.k[layer_idx][:, :, : start + T]
            v = cache.v[layer_idx][:, :, : start + T]

        if self.n_rep > 1:
            k = k.repeat_interleave(self.n_rep, dim=1)
            v = v.repeat_interleave(self.n_rep, dim=1)

        dropout_p = self.dropout if self.training else 0.0
        if start == 0:
            # Fresh sequence: standard causal mask.
            y = F.scaled_dot_product_attention(q, k, v, is_causal=True, dropout_p=dropout_p)
        elif T == 1:
            # Single-token decode: the new token may attend to everything cached.
            y = F.scaled_dot_product_attention(q, k, v, dropout_p=dropout_p)
        else:
            # Chunked prefill on top of an existing cache: causal with an offset.
            S = start + T
            mask = torch.ones(T, S, dtype=torch.bool, device=x.device).tril(diagonal=start)
            y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask, dropout_p=dropout_p)

        y = y.transpose(1, 2).contiguous().view(B, T, self.n_heads * self.head_dim)
        return self.wo(y)


class SwiGLU(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.w_gate = nn.Linear(cfg.d_model, cfg.ffn_hidden, bias=False)
        self.w_up = nn.Linear(cfg.d_model, cfg.ffn_hidden, bias=False)
        self.w_down = nn.Linear(cfg.ffn_hidden, cfg.d_model, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.w_down(F.silu(self.w_gate(x)) * self.w_up(x))


class Block(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.attn_norm = RMSNorm(cfg.d_model, cfg.norm_eps)
        self.attn = Attention(cfg)
        self.ffn_norm = RMSNorm(cfg.d_model, cfg.norm_eps)
        self.ffn = SwiGLU(cfg)
        self.drop = nn.Dropout(cfg.dropout)

    def forward(self, x, cos, sin, cache=None, layer_idx=0):
        x = x + self.drop(self.attn(self.attn_norm(x), cos, sin, cache, layer_idx))
        x = x + self.drop(self.ffn(self.ffn_norm(x)))
        return x


class NeuralGTR(nn.Module):
    def __init__(self, cfg: ModelConfig) -> None:
        super().__init__()
        self.cfg = cfg
        self.tok_emb = nn.Embedding(cfg.vocab_size, cfg.d_model)
        self.drop = nn.Dropout(cfg.dropout)
        self.layers = nn.ModuleList([Block(cfg) for _ in range(cfg.n_layers)])
        self.norm = RMSNorm(cfg.d_model, cfg.norm_eps)
        self.lm_head = nn.Linear(cfg.d_model, cfg.vocab_size, bias=False)
        if cfg.tie_embeddings:
            self.lm_head.weight = self.tok_emb.weight

        cos, sin = precompute_rope(
            cfg.head_dim,
            cfg.max_seq_len,
            cfg.rope_theta,
            cfg.rope_scaling,
            cfg.rope_factor,
            cfg.rope_original_max_seq_len,
            cfg.yarn_beta_fast,
            cfg.yarn_beta_slow,
        )
        self.register_buffer("rope_cos", cos, persistent=False)
        self.register_buffer("rope_sin", sin, persistent=False)

        self.apply(self._init_weights)
        # GPT-2 style: scale residual output projections by depth.
        resid_std = 0.02 / math.sqrt(2 * cfg.n_layers)
        for name, p in self.named_parameters():
            if name.endswith("wo.weight") or name.endswith("w_down.weight"):
                nn.init.normal_(p, mean=0.0, std=resid_std)

    @staticmethod
    def _init_weights(module: nn.Module) -> None:
        if isinstance(module, nn.Linear):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)
        elif isinstance(module, nn.Embedding):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)

    def num_params(self, non_embedding: bool = False) -> int:
        n = sum(p.numel() for p in self.parameters())
        if non_embedding:
            n -= self.tok_emb.weight.numel()
            if not self.cfg.tie_embeddings:
                n -= self.lm_head.weight.numel()
        return n

    def forward(
        self,
        idx: torch.Tensor,
        targets: torch.Tensor | None = None,
        cache: KVCache | None = None,
    ) -> tuple[torch.Tensor, torch.Tensor | None]:
        """idx: [B, T] token ids. targets: [B, T] with -100 for ignored positions.

        Returns (logits, loss). When ``targets`` is None and no cache is used,
        logits are returned for every position; with a cache, only the last
        position's logits are returned (shape [B, 1, V]).
        """
        B, T = idx.shape
        start = cache.pos if cache is not None else 0
        limit = cache.capacity if cache is not None else self.cfg.max_seq_len
        if start + T > min(limit, self.cfg.max_seq_len):
            raise ValueError(f"sequence length {start + T} exceeds max_seq_len {min(limit, self.cfg.max_seq_len)}")

        cos = self.rope_cos[start : start + T]
        sin = self.rope_sin[start : start + T]

        x = self.drop(self.tok_emb(idx))
        for i, layer in enumerate(self.layers):
            x = layer(x, cos, sin, cache, i)
        x = self.norm(x)

        if cache is not None:
            cache.pos += T

        if targets is not None:
            logits = self.lm_head(x)
            loss = F.cross_entropy(
                logits.float().view(-1, logits.size(-1)),
                targets.reshape(-1),
                ignore_index=-100,
            )
            return logits, loss

        if cache is not None:
            return self.lm_head(x[:, -1:, :]), None
        return self.lm_head(x), None

    def configure_optimizer(self, lr: float, weight_decay: float, betas: tuple[float, float], device_type: str):
        """AdamW with decay on matrices only (not norms)."""
        decay, no_decay = [], []
        seen: set[int] = set()
        for p in self.parameters():
            if not p.requires_grad or id(p) in seen:
                continue
            seen.add(id(p))
            (decay if p.dim() >= 2 else no_decay).append(p)
        groups = [
            {"params": decay, "weight_decay": weight_decay},
            {"params": no_decay, "weight_decay": 0.0},
        ]
        fused = device_type == "cuda"
        return torch.optim.AdamW(groups, lr=lr, betas=betas, fused=fused)
