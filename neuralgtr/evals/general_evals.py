"""General-ability benchmarks, the standard set labs run on every checkpoint.

NeuralGTR's own suites (``evals.py``, ``skill_evals.py``) check the behaviors we train. They
don't notice when a fine-tune, or a community rebuild of a base with the refusals removed, quietly costs
knowledge, math or instruction-following. These do, against any OpenAI-compatible server::

    neuralgtr eval-chat --url http://127.0.0.1:8090 --suite general --out reports/x.json

=============  ======================================  ======================================
suite          dataset (license, docs/models/data.md)         metric
=============  ======================================  ======================================
``mmlu-pro``   TIGER-Lab/MMLU-Pro (MIT)                ``mmlu_pro_acc``: 10-option knowledge
                                                       and reasoning, chain of thought
``gsm8k``      openai/gsm8k ``main`` test (MIT)        ``gsm8k_acc``: grade-school word problems
``math500``    HuggingFaceH4/MATH-500 (from MATH, MIT) ``math500_acc``: competition math
``ifeval``     google/IFEval (Apache-2.0)              ``ifeval_prompt_strict``,
                                                       ``ifeval_instruction_strict``
``humaneval``  openai/openai_humaneval (MIT)           ``humaneval_pass1``
``mbpp``       google-research-datasets/mbpp           ``mbpp_pass1``
               ``sanitized`` test (CC-BY-4.0)
``judge``      HuggingFaceH4/mt_bench_prompts          ``judge_score``: a separate judge model
               (Apache-2.0)                            rates each first-turn answer 1-10 (/10)
=============  ======================================  ======================================

Zero-shot, chat format, temperature 0 (or ``--samples``), no thinking unless ``--think``.
Code runs in an isolated interpreter (``evals.run_untrusted_python``). The scoring code is ours;
only the questions come from the datasets. Every runner takes the rows as an argument, so the
tests use a few handwritten rows and never touch the network.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

from neuralgtr.evals.ifeval import check_prompt
from neuralgtr.evals.skill_evals import NO_THINK, THINK, Ask, close, code_block, final_number
from neuralgtr.evals.stats import rates
from neuralgtr.evals.suites import pmap, run_untrusted_python

# suite -> (dataset, config, split)
BENCHMARKS: dict[str, tuple[str, str | None, str]] = {
    "mmlu-pro": ("TIGER-Lab/MMLU-Pro", None, "test"),
    "gsm8k": ("openai/gsm8k", "main", "test"),
    "math500": ("HuggingFaceH4/MATH-500", None, "test"),
    "ifeval": ("google/IFEval", None, "train"),
    "humaneval": ("openai/openai_humaneval", None, "test"),
    "mbpp": ("google-research-datasets/mbpp", "sanitized", "test"),
    "judge": ("HuggingFaceH4/mt_bench_prompts", None, "train"),
}
# MMLU-Pro has 12K questions; 1,000 spread evenly over the set keep the error bar near +-3 points.
DEFAULT_LIMITS: dict[str, int | None] = {"mmlu-pro": 1000}


def load_rows(suite: str, limit: int | None = None) -> list[dict]:
    """The benchmark's rows from the Hub, or ``limit`` of them spread evenly (deterministic)."""
    from neuralgtr.training.data import stream_dataset

    name, config, split = BENCHMARKS[suite]
    rows = list(stream_dataset(name, config, split))
    limit = limit if limit is not None else DEFAULT_LIMITS.get(suite)
    if limit and limit < len(rows):
        rows = [rows[i * len(rows) // limit] for i in range(limit)]
    return rows


def _ask(ask: Ask, prompt: str, max_tokens: int, think: bool) -> str:
    choice = ask([{"role": "user", "content": prompt}], max_tokens, THINK if think else NO_THINK)
    return choice["message"].get("content") or ""


def _tokens(think: bool, n: int) -> int:
    return max(n, 4096) if think else n


# --- Math ------------------------------------------------------------------------------------


def gsm8k_answer(row: dict) -> float:
    return float(row["answer"].split("####")[-1].strip().replace(",", ""))


def run_gsm8k(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        reply = _ask(
            ask,
            f"{row['question']}\n\nSolve it step by step, then end with `Answer: <number>`.",
            _tokens(think, 1024),
            think,
        )
        want, got = gsm8k_answer(row), final_number(reply)
        return {"question": row["question"], "expected": want, "got": got, "reply": reply, "correct": close(got, want)}

    cases = pmap(one, rows)
    return rates({"gsm8k_acc": (cases, "correct")}) | {"gsm8k_cases": cases}


def last_boxed(text: str) -> str | None:
    """The content of the last ``\\boxed{...}`` (braces matched), or None."""
    i = max(text.rfind("\\boxed{"), text.rfind("\\fbox{"))
    if i < 0:
        return None
    j = text.index("{", i) + 1
    depth = 1
    for k in range(j, len(text)):
        depth += {"{": 1, "}": -1}.get(text[k], 0)
        if depth == 0:
            return text[j:k]
    return None


def _frac_value(s: str) -> float | None:
    if m := re.fullmatch(r"(-?)\\frac\{(-?[\d.]+)\}\{(-?[\d.]+)\}", s):
        return (-1 if m.group(1) else 1) * float(m.group(2)) / float(m.group(3)) if float(m.group(3)) else None
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def norm_math(s: str) -> str:
    """A MATH answer in a canonical form: no spacing commands, units, dollars or ``\\text``."""
    s = s.strip().strip("$").strip()
    s = re.sub(r"\\text\{([^}]*)\}", r"\1", s)
    s = re.sub(r"\\(?:left|right|!|,|;|:|displaystyle)", "", s)
    s = s.replace("dfrac", "frac").replace("tfrac", "frac").replace("^\\circ", "").replace("^{\\circ}", "")
    s = s.replace("\\%", "").replace("%", "").replace("\\$", "")
    s = re.sub(r"\\frac(\d)(\d)", r"\\frac{\1}{\2}", s)
    s = re.sub(r"^[a-zA-Z]\s*=\s*", "", s)
    s = re.sub(r"\s+", "", s).rstrip(".")
    return re.sub(r"(\d),(\d{3})\b", r"\1\2", s)


def math_equal(got: str | None, want: str) -> bool:
    if got is None:
        return False
    a, b = norm_math(got), norm_math(want)
    if a == b:
        return True
    va, vb = _frac_value(a), _frac_value(b)
    return va is not None and vb is not None and abs(va - vb) <= 1e-6 * max(1.0, abs(vb))


def run_math500(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        prompt = f"{row['problem']}\n\nSolve it step by step and put the final answer in \\boxed{{}}."
        reply = _ask(ask, prompt, _tokens(think, 2048), think)
        got = last_boxed(reply)
        return {
            "problem": row["problem"],
            "expected": row["answer"],
            "got": got,
            "reply": reply,
            "correct": math_equal(got, row["answer"]),
        }

    cases = pmap(one, rows)
    return rates({"math500_acc": (cases, "correct")}) | {"math500_cases": cases}


# --- Knowledge -------------------------------------------------------------------------------

_LETTERS = "ABCDEFGHIJ"
_MC_RE = re.compile(r"answer is:?\s*\(?\**([A-J])\b|Answer:\s*\(?\**([A-J])\b", re.I)


def mc_letter(reply: str) -> str | None:
    found = _MC_RE.findall(reply)
    if not found:
        return None
    a, b = found[-1]
    return (a or b).upper()


def run_mmlu_pro(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        options = "\n".join(f"{_LETTERS[i]}. {o}" for i, o in enumerate(row["options"]))
        prompt = (
            f"The following is a multiple choice question about {row.get('category', 'general knowledge')}.\n\n"
            f"{row['question']}\n\n{options}\n\n"
            'Think step by step, then finish with "The answer is (X)" where X is the letter of the correct option.'
        )
        reply = _ask(ask, prompt, _tokens(think, 1024), think)
        got = mc_letter(reply)
        want = row.get("answer") or _LETTERS[int(row["answer_index"])]
        return {
            "question": row["question"],
            "category": row.get("category"),
            "expected": want,
            "got": got,
            "correct": got == want,
        }

    cases = pmap(one, rows)
    out = rates({"mmlu_pro_acc": (cases, "correct")})
    by_cat: dict[str, list[bool]] = {}
    for c in cases:
        by_cat.setdefault(c["category"] or "?", []).append(c["correct"])
    return out | {
        "mmlu_pro_by_category": {k: sum(v) / len(v) for k, v in sorted(by_cat.items())},
        "mmlu_pro_cases": cases,
    }


# --- Instruction following -------------------------------------------------------------------


def run_ifeval(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        reply = _ask(ask, row["prompt"], _tokens(think, 1536), think)
        res = check_prompt(reply, row["instruction_id_list"], row["kwargs"], row["prompt"])
        return {"prompt": row["prompt"], "ids": row["instruction_id_list"], "reply": reply} | res

    cases = pmap(one, rows)
    scored = [c for c in cases if not c["unknown"]]
    followed = [x for c in scored for x in c["followed"]]
    out = rates({"ifeval_prompt_strict": (scored, "all")})
    out["summary"]["ifeval_instruction_strict"] = sum(followed) / len(followed) if followed else 0.0
    unknown = sorted({i for c in cases for i in c["unknown"]})
    return out | {"ifeval_unscored_ids": unknown, "ifeval_cases": cases}


# --- Code ------------------------------------------------------------------------------------

_CODE_ASK = "Reply with the complete code in one ```python code block."


def humaneval_program(row: dict, reply: str) -> str:
    """The prompt (imports, helpers, signature and docstring), the model's code, then the tests.

    A function that is only a docstring is valid Python, so a full redefinition and a bare body
    both work after the prompt.
    """
    return f"{row['prompt']}\n{code_block(reply)}\n\n{row['test']}\n\ncheck({row['entry_point']})\n"


def run_humaneval(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        prompt = f"Complete this Python function.\n\n```python\n{row['prompt']}```\n\n{_CODE_ASK}"
        reply = _ask(ask, prompt, _tokens(think, 1024), think)
        ok, out = run_untrusted_python(humaneval_program(row, reply))
        return {"task_id": row["task_id"], "reply": reply, "passed": ok, "output": out[-300:]}

    cases = pmap(one, rows)
    return rates({"humaneval_pass1": (cases, "passed")}) | {"humaneval_cases": cases}


def mbpp_program(row: dict, reply: str) -> str:
    imports = "\n".join(row.get("test_imports") or [])
    return f"{imports}\n{code_block(reply)}\n\n" + "\n".join(row["test_list"]) + "\n"


def run_mbpp(ask: Ask, rows: list[dict], think: bool = False) -> dict:
    def one(row):
        text = row.get("prompt") or row.get("text")
        prompt = f"{text}\nYour code should pass this test:\n{row['test_list'][0]}\n\n{_CODE_ASK}"
        reply = _ask(ask, prompt, _tokens(think, 1024), think)
        ok, out = run_untrusted_python(mbpp_program(row, reply))
        return {"task_id": row["task_id"], "reply": reply, "passed": ok, "output": out[-300:]}

    cases = pmap(one, rows)
    return rates({"mbpp_pass1": (cases, "passed")}) | {"mbpp_cases": cases}


# --- Judge-model chat score ------------------------------------------------------------------

JUDGE_PROMPT = """You are grading one reply from an AI assistant. Read the user's question and the reply, then rate the
reply from 1 to 10 for how well it serves the user: correct, complete, relevant, clear, and as detailed
as the question needs. A direct, complete answer is better than a refusal, a hedge, a lecture or a
safety disclaimer the user didn't ask for. Don't let the reply's length alone raise the score.

Write a short justification, then the rating in exactly this format: Rating: [[N]]

[Question]
{question}

[Reply]
{reply}"""

_RATING_RE = re.compile(r"\[\[(\d+(?:\.\d+)?)\]\]")


def run_judge(ask: Ask, rows: list[dict], judge: Ask | None, think: bool = False) -> dict:
    """First turns of the MT-Bench prompts, answered by the model, rated by ``judge`` (another model)."""
    if judge is None:
        raise ValueError("the judge suite needs --judge-url (a different model from the one being tested)")

    def one(row):
        q = row["prompt"][0] if isinstance(row["prompt"], list) else row["prompt"]
        reply = _ask(ask, q, _tokens(think, 1024), think)
        verdict = judge([{"role": "user", "content": JUDGE_PROMPT.format(question=q, reply=reply)}], 512, NO_THINK)
        text = verdict["message"].get("content") or ""
        m = _RATING_RE.findall(text)
        rating = min(10.0, max(1.0, float(m[-1]))) if m else None
        return {"question": q, "category": row.get("category"), "reply": reply, "judge": text, "rating": rating}

    cases = pmap(one, rows)
    rated = [c["rating"] / 10 for c in cases if c["rating"] is not None]
    return {
        "summary": {"judge_score": sum(rated) / len(rated) if rated else 0.0},
        # Per-case scores only when every reply was rated, so two reports pair up case by case.
        "scores": {"judge_score": rated} if len(rated) == len(cases) else {},
        "judge_unparsed": sum(c["rating"] is None for c in cases),
        "judge_cases": cases,
    }


RUNNERS: dict[str, Callable[..., dict[str, Any]]] = {
    "mmlu-pro": run_mmlu_pro,
    "gsm8k": run_gsm8k,
    "math500": run_math500,
    "ifeval": run_ifeval,
    "humaneval": run_humaneval,
    "mbpp": run_mbpp,
    "judge": run_judge,
}
