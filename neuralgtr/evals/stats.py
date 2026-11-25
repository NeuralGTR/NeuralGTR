"""Error bars for evals: per-case scores, several samples per prompt, and real-drop tests.

Labs report every eval metric with a confidence interval and compare models on the same items
(a paired test), because one answer out of 14 moves a score by 0.07. NeuralGTR does the same:

* Each suite returns ``scores``: for every metric that is a plain mean over cases, the list of
  per-case values (0/1, or a fraction such as a length ratio). ``summary`` is their mean.
* ``eval-chat --samples k`` runs each suite ``k`` times at a temperature above 0 and averages
  the scores per case (``merge_samples``): the case is still the unit, so cases asked several
  times don't count as more evidence than they are (clustered standard errors).
* The gate (``neuralgtr/evals/gate.py``) fails a metric only when the drop against a baseline is
  statistically real (``drop_test``): a paired one-sided test on the same cases when both reports
  have them, an unpaired one otherwise.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from statistics import NormalDist
from typing import Any


def rates(spec: dict[str, tuple[Sequence[dict], str]]) -> dict[str, Any]:
    """``{"summary", "scores"}`` for metrics that are the rate of ``bool(case[key])`` over cases."""
    scores = {m: [float(bool(c[k])) for c in cases] for m, (cases, k) in spec.items()}
    return {"summary": {m: mean(v) for m, v in scores.items()}, "scores": scores}


def mean(xs: Sequence[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def stderr(xs: Sequence[float]) -> float:
    """Standard error of the mean (sample standard deviation / sqrt(n)); 0 for n < 2."""
    n = len(xs)
    if n < 2:
        return 0.0
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1) / n)


def ci(xs: Sequence[float], confidence: float = 0.95) -> tuple[float, float]:
    """A two-sided normal confidence interval for the mean, clipped to [0, 1] for rates."""
    z = NormalDist().inv_cdf(0.5 + confidence / 2)
    m, se = mean(xs), stderr(xs)
    lo, hi = m - z * se, m + z * se
    if all(0.0 <= x <= 1.0 for x in xs):
        lo, hi = max(0.0, lo), min(1.0, hi)
    return lo, hi


def merge_samples(parts: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """Several runs of one suite -> one part: scores averaged per case, other summaries averaged.

    The first run's cases are kept for the report; every run's summary is kept under
    ``sample_summaries`` so the spread between samples stays visible.
    """
    parts = list(parts)
    if len(parts) == 1:
        return parts[0]
    merged: dict[str, Any] = {k: v for k, v in parts[0].items() if k not in ("summary", "scores")}
    scores: dict[str, list[float]] = {}
    for metric in parts[0].get("scores", {}):
        runs = [p["scores"][metric] for p in parts if metric in p.get("scores", {})]
        if len({len(r) for r in runs}) == 1:
            scores[metric] = [mean(col) for col in zip(*runs, strict=True)]
    summary = {}
    for metric in parts[0]["summary"]:
        if metric in scores:
            summary[metric] = mean(scores[metric])
        else:
            summary[metric] = mean([p["summary"][metric] for p in parts if metric in p["summary"]])
    merged |= {"summary": summary, "scores": scores, "sample_summaries": [p["summary"] for p in parts]}
    return merged


def drop_test(
    after: Sequence[float], before: Sequence[float], lower_is_better: bool, confidence: float = 0.95
) -> tuple[float, float, bool]:
    """``(drop, z, significant)``: how much worse ``after`` is than ``before`` and whether that is real.

    Paired when both lists have the same length (the same seeded cases in the same order), so
    the case-to-case difficulty cancels out; unpaired (Welch) otherwise. One-sided at
    ``confidence``: a drop counts only if it is above zero with that confidence.
    """
    if len(after) == len(before):
        diffs = [(a - b) if lower_is_better else (b - a) for a, b in zip(after, before, strict=True)]
        drop, se = mean(diffs), stderr(diffs)
    else:
        drop = (mean(after) - mean(before)) if lower_is_better else (mean(before) - mean(after))
        se = math.hypot(stderr(after), stderr(before))
    if drop <= 0:
        return drop, 0.0, False
    if se == 0:
        return drop, math.inf, True
    z = drop / se
    return drop, z, z > NormalDist().inv_cdf(confidence)
