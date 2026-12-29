"""Multiple-choice benchmarks, scored the way standard eval harnesses do.

Each choice is scored by the model's log-likelihood of the choice text given the
context (no generation, no prompt engineering). Two numbers are reported, as in
common open-model eval suites:

* ``acc``: pick the choice with the highest total log-likelihood.
* ``acc_norm``: the same, divided by the choice's length in bytes, which removes
  the bias toward short answers. This is the headline number for HellaSwag.

HellaSwag (``Rowan/hellaswag``, MIT license) asks for the most plausible
continuation of an everyday scene out of 4 endings; random chance is 25%.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass

import torch
import torch.nn.functional as F

from neuralgtr.modeling.tokenizer import Tokenizer
from neuralgtr.modeling.transformer import NeuralGTR


@dataclass
class Example:
    context: str
    choices: list[str]
    label: int


@torch.no_grad()
def choice_logprobs(model: NeuralGTR, tokenizer: Tokenizer, context: str, choices: list[str]) -> list[float]:
    """Sum of log P(choice tokens | context) for each choice, scored in one batch."""
    device = next(model.parameters()).device
    max_len = model.cfg.max_seq_len
    ctx_ids = tokenizer.encode(context) or [tokenizer.eot_id]
    rows, spans = [], []
    for choice in choices:
        cont = tokenizer.encode(choice)[: max_len - 1]
        ids = (ctx_ids + cont)[-max_len:]  # keep the end of a long context
        rows.append(ids)
        spans.append((len(ids) - len(cont), len(ids)))
    width = max(len(r) for r in rows)
    batch = torch.full((len(rows), width), tokenizer.pad_id, dtype=torch.long)
    for i, r in enumerate(rows):
        batch[i, : len(r)] = torch.tensor(r)
    logits, _ = model(batch.to(device))
    logp = F.log_softmax(logits.float(), dim=-1)
    scores = []
    for i, (start, end) in enumerate(spans):
        targets = batch[i, start:end].to(device)
        # token t is predicted by the logits at position t-1
        scores.append(logp[i, start - 1 : end - 1].gather(-1, targets[:, None]).sum().item())
    return scores


def score_example(model: NeuralGTR, tokenizer: Tokenizer, ex: Example) -> tuple[bool, bool]:
    scores = choice_logprobs(model, tokenizer, ex.context, ex.choices)
    norm = [s / max(1, len(c.encode("utf-8"))) for s, c in zip(scores, ex.choices, strict=True)]
    best = max(range(len(scores)), key=scores.__getitem__)
    best_norm = max(range(len(norm)), key=norm.__getitem__)
    return best == ex.label, best_norm == ex.label


def _clean_hellaswag(text: str) -> str:
    # WikiHow rows contain markup like "[title]" and "[step]".
    text = text.strip().replace(" [title]", ". ")
    text = re.sub(r"\[.*?\]", "", text)
    return text.replace("  ", " ")


def hellaswag_example(row: dict) -> Example:
    ctx = row["ctx_a"] + " " + row["ctx_b"].capitalize()
    context = _clean_hellaswag(row["activity_label"] + ": " + ctx)
    choices = [" " + _clean_hellaswag(e) for e in row["endings"]]
    return Example(context, choices, int(row["label"]))


def hellaswag_examples(limit: int | None = None) -> Iterator[Example]:
    from neuralgtr.training.data import stream_dataset

    rows = stream_dataset("Rowan/hellaswag", None, "validation")
    try:
        for i, row in enumerate(rows):
            if limit is not None and i >= limit:
                return
            yield hellaswag_example(row)
    finally:
        close = getattr(rows, "close", None)
        if close:
            close()


TASKS = {"hellaswag": hellaswag_examples}


def run_benchmark(
    model: NeuralGTR,
    tokenizer: Tokenizer,
    task: str,
    limit: int | None = None,
    log_every: int = 200,
    examples: list[Example] | None = None,
) -> dict:
    """Score ``task``. Pass ``examples`` to reuse a preloaded list (e.g. during training)."""
    was_training = model.training
    model.eval()
    n = correct = correct_norm = 0
    for ex in examples if examples is not None else TASKS[task](limit):
        a, b = score_example(model, tokenizer, ex)
        n += 1
        correct += a
        correct_norm += b
        if log_every and n % log_every == 0:
            print(f"[bench] {task} {n} | acc {correct / n:.4f} | acc_norm {correct_norm / n:.4f}")
    model.train(was_training)
    if n == 0:
        raise RuntimeError(f"no examples loaded for {task}")
    return {"task": task, "n": n, "acc": correct / n, "acc_norm": correct_norm / n}
