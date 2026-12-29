"""Autoregressive sampling with a KV cache."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass

import torch

from neuralgtr.modeling.transformer import KVCache, NeuralGTR


@dataclass
class SamplingParams:
    max_new_tokens: int = 256
    temperature: float = 0.8
    top_k: int = 50
    top_p: float = 0.95
    repetition_penalty: float = 1.1
    seed: int | None = None


def sample_next(
    logits: torch.Tensor, params: SamplingParams, history: torch.Tensor | None, generator=None
) -> torch.Tensor:
    """logits: [B, V] -> next ids [B, 1]."""
    logits = logits.float()
    if history is not None and params.repetition_penalty != 1.0 and history.numel() > 0:
        prev = logits.gather(1, history)
        prev = torch.where(prev > 0, prev / params.repetition_penalty, prev * params.repetition_penalty)
        logits = logits.scatter(1, history, prev)
    if params.temperature <= 0:
        return logits.argmax(dim=-1, keepdim=True)
    logits = logits / params.temperature
    if params.top_k and params.top_k > 0:
        k = min(params.top_k, logits.size(-1))
        kth = torch.topk(logits, k, dim=-1).values[..., -1:]
        logits = logits.masked_fill(logits < kth, float("-inf"))
    if params.top_p and params.top_p < 1.0:
        sorted_logits, sorted_idx = torch.sort(logits, descending=True, dim=-1)
        probs = torch.softmax(sorted_logits, dim=-1)
        cum = probs.cumsum(dim=-1)
        remove = cum - probs > params.top_p  # always keep the top token
        sorted_logits = sorted_logits.masked_fill(remove, float("-inf"))
        logits = torch.full_like(logits, float("-inf")).scatter(1, sorted_idx, sorted_logits)
    probs = torch.softmax(logits, dim=-1)
    # Sample on CPU so seeded generation is reproducible across devices.
    return torch.multinomial(probs.cpu(), 1, generator=generator).to(logits.device)


@torch.inference_mode()
def prompt_budget(max_seq_len: int, max_new_tokens: int) -> int:
    """Most prompt tokens that fit while leaving room to generate.

    The reserve is never more than half the window, so a large ``max_new_tokens``
    can't wipe out the prompt; generation stops at the context limit anyway.
    """
    return max_seq_len - max(1, min(max_new_tokens, max_seq_len // 2))


def stream_tokens(
    model: NeuralGTR,
    prompt_ids: list[int],
    params: SamplingParams,
    stop_ids: set[int] | None = None,
    stats: dict | None = None,
) -> Iterator[int]:
    """Yield generated token ids one at a time (batch size 1).

    If ``stats`` is given it is filled with ``prompt_tokens``, ``completion_tokens``
    and ``finish_reason`` ("stop" for a stop token, "length" for the token or
    context limit).
    """
    cfg = model.cfg
    device = next(model.parameters()).device
    dtype = next(model.parameters()).dtype
    stop_ids = stop_ids or set()

    if not prompt_ids:
        raise ValueError("prompt must contain at least one token")
    # Only truncate (from the front) when the prompt doesn't fit. Chat callers trim
    # whole messages first (see server.fit_chat_prompt); this is the last resort.
    max_prompt = prompt_budget(cfg.max_seq_len, params.max_new_tokens)
    if len(prompt_ids) > max_prompt:
        prompt_ids = prompt_ids[-max_prompt:]
    if stats is not None:
        stats.update(prompt_tokens=len(prompt_ids), completion_tokens=0, finish_reason="length")

    generator = None
    if params.seed is not None:
        generator = torch.Generator().manual_seed(params.seed)

    cache = KVCache.empty(cfg, 1, device, dtype)
    idx = torch.tensor([prompt_ids], dtype=torch.long, device=device)
    logits, _ = model(idx, cache=cache)
    history = idx
    for _ in range(params.max_new_tokens):
        nxt = sample_next(logits[:, -1, :], params, history, generator)
        tid = int(nxt.item())
        if tid in stop_ids:
            if stats is not None:
                stats["finish_reason"] = "stop"
            return
        if stats is not None:
            stats["completion_tokens"] += 1
        yield tid
        if cache.pos >= cfg.max_seq_len:
            return
        history = torch.cat([history, nxt], dim=1)
        logits, _ = model(nxt, cache=cache)


def generate(
    model: NeuralGTR, prompt_ids: list[int], params: SamplingParams, stop_ids: set[int] | None = None
) -> list[int]:
    return list(stream_tokens(model, prompt_ids, params, stop_ids))


def stream_text(
    tokenizer,
    model: NeuralGTR,
    prompt_ids: list[int],
    params: SamplingParams,
    stop_ids: set[int] | None = None,
    stats: dict | None = None,
) -> Iterator[str]:
    """Yield decoded text deltas, never splitting a multi-byte UTF-8 character."""
    ids: list[int] = []
    emitted = ""
    for tid in stream_tokens(model, prompt_ids, params, stop_ids, stats):
        ids.append(tid)
        text = tokenizer.decode(ids)
        if text.endswith("�"):
            continue  # incomplete UTF-8 sequence; wait for more bytes
        if len(text) > len(emitted):
            yield text[len(emitted) :]
            emitted = text
    text = tokenizer.decode(ids)
    if len(text) > len(emitted):
        yield text[len(emitted) :]
