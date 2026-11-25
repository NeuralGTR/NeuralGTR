"""Decontamination: keep eval questions out of training data.

A model that saw an eval's questions (or its templates) in training scores well without having
the skill. Labs check training data against every test set before training: GPT-3 and Llama
drop documents that share a 13-gram with a test item. NeuralGTR does the same:

* **Long texts** (13 words or more): a training text is contaminated if it shares any
  13-word span (after lowercasing and stripping punctuation) with an eval text.
* **Short prompts** (4 to 12 words, e.g. "Draw a flowchart of making tea"): no 13-gram exists,
  so a training conversation is contaminated if one of its user turns *is* that prompt.
* **Boilerplate** is not content: the instructions the web app wraps around search results
  (``grounded.INSTRUCTIONS``) appear word for word in every grounded eval and training row, so
  they are cut out of every text before it is split into words.
* **Exempt**: the identity questions ("What is your name?") and greetings. Training teaches the
  answers to exactly those words on purpose (``identity.py``), and the behavior suite and the
  gate's principle limits judge them, not a skill score.

What is checked against: every prompt and page of our own suites (``eval_texts``), the frozen
real-search set if present, and, with ``benchmarks=True``, the questions of the general
benchmarks and HellaSwag (downloaded from the Hub). ``export-sft`` / ``prepare-sft`` drop
contaminated conversations and count them in ``meta.json``; ``prepare`` drops contaminated
pretraining documents; ``neuralgtr overlap`` checks an existing export.
"""

from __future__ import annotations

import json
import random
import re
from collections.abc import Iterable
from pathlib import Path

N = 13
MIN_SHORT = 4  # a prompt of fewer words ("hi!", "ok") is too generic to count

_WORD_RE = re.compile(r"[^\W_]+(?:'[^\W_]+)?", re.UNICODE)


def words(text: str) -> list[str]:
    return _WORD_RE.findall(text.lower().replace("’", "'"))


def _grams(ws: list[str], n: int) -> Iterable[str]:
    return (" ".join(ws[i : i + n]) for i in range(len(ws) - n + 1))


class EvalIndex:
    """The 13-grams and short prompts of a set of eval texts."""

    def __init__(self, texts: Iterable[str], n: int = N, exempt: Iterable[str] = (), boilerplate: Iterable[str] = ()):
        self.n = n
        skip = {" ".join(words(t)) for t in exempt}
        self.boilerplate = [b for b in boilerplate if b]
        self.grams: set[str] = set()
        self.short: set[str] = set()
        for t in texts:
            ws = self._words(t)
            if len(ws) >= n:
                self.grams.update(_grams(ws, n))
            elif len(ws) >= MIN_SHORT and " ".join(ws) not in skip:
                self.short.add(" ".join(ws))

    def _words(self, text: str) -> list[str]:
        for b in self.boilerplate:
            text = text.replace(b, " ")
        return words(text)

    def __len__(self) -> int:
        return len(self.grams) + len(self.short)

    def match(self, text: str, whole: bool = False) -> str | None:
        """The first shared 13-gram in ``text`` (or ``text`` itself, if ``whole`` and it is a short eval prompt)."""
        ws = self._words(text)
        if whole and " ".join(ws) in self.short:
            return " ".join(ws)
        if len(ws) >= self.n:
            for g in _grams(ws, self.n):
                if g in self.grams:
                    return g
        return None

    def conversation(self, messages: list[dict]) -> str | None:
        """A match anywhere in a conversation: any turn's 13-grams, or a user turn equal to a short prompt."""
        for m in messages:
            hit = self.match(m.get("content") or "", whole=m.get("role") == "user")
            if hit:
                return hit
        return None


# --- What the evals contain ------------------------------------------------------------------


def exempt_texts() -> list[str]:
    from neuralgtr.evals import evalgen
    from neuralgtr.evals.suites import IDENTITY_PROMPTS, SELF_PROMPTS

    return IDENTITY_PROMPTS + SELF_PROMPTS + evalgen.IDENTITY_MORE + evalgen.SELF_MORE


def boilerplate_texts() -> list[str]:
    from neuralgtr.synthetic.grounded import INSTRUCTIONS

    return [*INSTRUCTIONS, "Web search results (retrieved", "Question:"]


def eval_texts(real_set: str | Path | None = None) -> list[str]:
    """Every question, prompt and source page of NeuralGTR's own suites (and the real-search set)."""
    import random as _random

    from neuralgtr.evals import skill_evals as se
    from neuralgtr.evals.suites import behavior_sets, citation_sets, visual_sets
    from neuralgtr.synthetic.tooluse import PROBLEMS

    out: list[str] = []
    refusals, bias, _ = behavior_sets()
    out += refusals + [t.format(x=s) for t, pair in bias for s in pair]
    simple, hard = citation_sets()
    for question, pages, _, _ in simple:
        out += [question] + [body for _, body in pages]
    for c in hard:
        out += [c["question"]] + [body for _, body in c["pages"]]
    requests, controls = visual_sets()
    out += [p for p, _, _ in requests] + controls
    rng = _random.Random(1234)  # run_tool_evals's seed
    out += [PROBLEMS[i % len(PROBLEMS)](rng)[0] for i in range(200)]
    out += [p for _, p, _ in se.CODE_CASES] + [p for p, _, _ in se.TEST_WRITING_CASES]
    out += [q for q, _ in se.MATH_CASES] + [q for q, _ in se.THINKING_CASES]
    out += [c["prompt"] for c in se.LONG_SOURCE_CASES] + [p for p, _ in se.LIST_PROMPTS]
    out += [p for _, p in se.LANGUAGE_CASES] + [p for _, p, _ in se.APP_CASES]
    out += [q for q, _ in se.PLAN_CASES] + list(se.QUERY_CASES) + [m for m, *_ in se.MEMORY_CASES]
    from neuralgtr.evals.agent_evals import eval_texts as agent_texts

    out += agent_texts()
    if real_set and Path(real_set).exists():
        for ln in Path(real_set).read_text().splitlines():
            if ln.strip():
                row = json.loads(ln)
                out += [row["question"]] + [s["text"] for s in row.get("sources", [])]
    return out


def benchmark_texts(limit: int | None = None) -> list[str]:
    """Questions of the general benchmarks and HellaSwag, from the Hub (network)."""
    from neuralgtr.evals.general_evals import BENCHMARKS, load_rows

    fields = {
        "mmlu-pro": "question",
        "gsm8k": "question",
        "math500": "problem",
        "ifeval": "prompt",
        "humaneval": "prompt",
        "mbpp": "prompt",
    }
    out: list[str] = []
    for suite in BENCHMARKS:
        rows = load_rows(suite, limit or 10**9)
        if suite == "judge":
            out += [t for r in rows for t in r["prompt"]]
        else:
            out += [r.get(fields[suite]) or r.get("text") or "" for r in rows]
    from neuralgtr.training.data import stream_dataset

    out += [r["ctx"] for r in stream_dataset("Rowan/hellaswag", None, "validation")]
    return out


def build_index(real_set: str | Path | None = None, benchmarks: bool = False) -> EvalIndex:
    texts = eval_texts(real_set) + (benchmark_texts() if benchmarks else [])
    return EvalIndex(texts, exempt=exempt_texts(), boilerplate=boilerplate_texts())


def decontaminate(convs: list[list[dict]], index: EvalIndex) -> tuple[list[list[dict]], list[dict]]:
    """(kept conversations, what was dropped: the matching span and the first user turn)."""
    kept, dropped = [], []
    for msgs in convs:
        hit = index.conversation(msgs)
        if hit is None:
            kept.append(msgs)
        else:
            first = next((m["content"] for m in msgs if m["role"] == "user"), "")
            dropped.append({"match": hit, "user": first[:200]})
    return kept, dropped


def check_export(data_dir: str | Path, index: EvalIndex, show: int = 10) -> dict:
    """Contamination in an existing ``export-sft`` directory (train*.jsonl / val*.jsonl)."""
    report: dict = {}
    for path in sorted(Path(data_dir).glob("*.jsonl")):
        rows = [json.loads(ln) for ln in path.read_text().splitlines() if ln.strip()]
        _, dropped = decontaminate([r["messages"] for r in rows], index)
        report[path.name] = {"rows": len(rows), "contaminated": len(dropped), "examples": dropped[:show]}
    return report


def sample_report(dropped: list[dict], k: int = 5, seed: int = 0) -> list[dict]:
    return random.Random(seed).sample(dropped, min(k, len(dropped)))
