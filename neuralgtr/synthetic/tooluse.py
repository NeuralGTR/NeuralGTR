"""Synthetic tool-use conversations: teach the model to call a Python tool for
exact calculations instead of doing arithmetic in its head.

Each example is a calculation question (compound interest, dates, primes,
statistics, loans, ...), an assistant turn that calls ``run_python`` with code,
the tool's real output (the code is executed here, so every result is correct),
and a final answer that uses the output.

Conversations use the OpenAI message format (assistant ``tool_calls``, ``role:
"tool"``) plus the ``RUN_PYTHON`` tool spec. The fine-tune renders them with the
base model's own chat template (``apply_chat_template(..., tools=...)``), so the
model learns its native tool-call syntax; our own models get the Hermes format
from ``neuralgtr.serving.tools.render_messages``. The web app's code tool sends the same
spec (``web/src/lib/chat/code-tool.ts``).
"""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import random
import re
from collections.abc import Callable

RUN_PYTHON = {
    "type": "function",
    "function": {
        "name": "run_python",
        "description": (
            "Run Python 3 code (standard library, numpy, pandas, sympy) and return what it prints. "
            "Use it for every calculation that is not trivial mental math."
        ),
        "parameters": {
            "type": "object",
            "properties": {"code": {"type": "string", "description": "Python code that prints the result"}},
            "required": ["code"],
        },
    },
}

# A problem: (question, code, answer template using {out}, the printed output).
Problem = tuple[str, str, str]


def _compound(r: random.Random) -> Problem:
    p, rate, years = r.randrange(1000, 100000, 5), round(r.uniform(1, 9), 1), r.randint(2, 40)
    n, label = r.choice([(12, "monthly"), (4, "quarterly"), (1, "yearly"), (365, "daily")])
    q = f"If I invest ${p:,} at {rate}% a year compounded {label} for {years} years, how much will I have?"
    code = (
        f"p, rate, n, years = {p}, {rate} / 100, {n}, {years}\n"
        "amount = p * (1 + rate / n) ** (n * years)\nprint(f'{amount:,.2f}')\nprint(f'{amount - p:,.2f}')"
    )
    return (
        q,
        code,
        "You will have about **${out0}** after {years} years, so ${out1} of that is interest.".replace(
            "{years}", str(years)
        ),
    )


def _loan(r: random.Random) -> Problem:
    amount, rate, years = (
        r.randrange(5000, 600000, 500),
        round(r.uniform(2, 12), 2),
        r.choice([3, 5, 10, 15, 20, 25, 30]),
    )
    q = f"What's the monthly payment on a ${amount:,} loan at {rate}% APR over {years} years?"
    code = (
        f"principal, apr, years = {amount}, {rate}, {years}\ni = apr / 100 / 12\nn = years * 12\n"
        "payment = principal * i / (1 - (1 + i) ** -n)\n"
        "print(f'{payment:,.2f}')\nprint(f'{payment * n - principal:,.2f}')"
    )
    return q, code, "The monthly payment is **${out0}**. Over the full term you pay ${out1} in interest."


def _days_between(r: random.Random) -> Problem:
    a = dt.date(1950, 1, 1) + dt.timedelta(days=r.randrange(27000))
    b = a + dt.timedelta(days=r.randrange(30, 20000))
    q = f"How many days are there between {a:%-d %B %Y} and {b:%-d %B %Y}?"
    code = (
        "from datetime import date\n"
        f"print((date({b.year}, {b.month}, {b.day}) - date({a.year}, {a.month}, {a.day})).days)"
    )
    return q, code, "There are **{out0} days** between those dates."


def _weekday(r: random.Random) -> Problem:
    d = dt.date(1800, 1, 1) + dt.timedelta(days=r.randrange(110000))
    q = f"What day of the week was {d:%-d %B %Y}?"
    code = f"from datetime import date\nprint(date({d.year}, {d.month}, {d.day}).strftime('%A'))"
    return q, code, f"{d:%-d %B %Y} was a **{{out0}}**."


def _fibonacci(r: random.Random) -> Problem:
    n = r.randint(30, 300)
    q = f"What is the {n}th Fibonacci number?" if n % 10 not in (1, 2, 3) else f"Compute Fibonacci number F({n})."
    code = f"a, b = 0, 1\nfor _ in range({n}):\n    a, b = b, a + b\nprint(a)"
    return q, code, f"F({n}) = **{{out0}}** (counting F(0) = 0, F(1) = 1)."


def _prime(r: random.Random) -> Problem:
    n = r.randrange(10_001, 50_000_000, 2)
    q = f"Is {n:,} a prime number?"
    code = (
        f"n = {n}\nfactors, d, m = [], 2, n\nwhile d * d <= m:\n"
        "    while m % d == 0:\n        factors.append(d)\n        m //= d\n"
        "    d += 1\nif m > 1:\n    factors.append(m)\n"
        "print('prime' if factors == [n] else 'not prime: ' + ' x '.join(map(str, factors)))"
    )
    return q, code, f"{n:,} is **{{out0}}**."


def _stats(r: random.Random) -> Problem:
    xs = [r.randint(1, 500) for _ in range(r.randint(6, 14))]
    q = f"Find the mean, median and standard deviation of these numbers: {', '.join(map(str, xs))}"
    code = (
        f"import statistics as st\nxs = {xs}\n"
        "print(round(st.mean(xs), 3))\nprint(st.median(xs))\nprint(round(st.stdev(xs), 3))"
    )
    return q, code, "- Mean: **{out0}**\n- Median: **{out1}**\n- Standard deviation (sample): **{out2}**"


def _percent_change(r: random.Random) -> Problem:
    a, b = r.randint(50, 50000), r.randint(50, 50000)
    q = f"What is the percentage change from {a:,} to {b:,}?"
    code = f"a, b = {a}, {b}\nprint(f'{{(b - a) / a * 100:+.2f}}')"
    return q, code, f"Going from {a:,} to {b:,} is a change of **{{out0}}%**."


def _combinations(r: random.Random) -> Problem:
    n = r.randint(20, 80)
    k = r.randint(3, 8)
    q = f"How many ways can you choose {k} numbers out of {n}? What are the odds of guessing them all?"
    code = f"from math import comb\nways = comb({n}, {k})\nprint(f'{{ways:,}}')\nprint(f'{{1 / ways:.3e}}')"
    return q, code, "There are **{out0}** ways, so a single guess has a 1 in {out0} chance (about {out1})."


def _power_digits(r: random.Random) -> Problem:
    base, exp = r.randint(2, 99), r.randint(50, 2000)
    q = f"How many digits does {base}^{exp} have, and what is the sum of its digits?"
    code = f"x = {base} ** {exp}\nprint(len(str(x)))\nprint(sum(map(int, str(x))))"
    return q, code, f"{base}^{exp} has **{{out0}} digits**, and they add up to **{{out1}}**."


def _root(r: random.Random) -> Problem:
    n, k = r.randint(2, 999999), r.choice([2, 3, 5])
    name = {2: "square root", 3: "cube root", 5: "fifth root"}[k]
    q = f"What is the {name} of {n:,} to 8 decimal places?"
    code = f"print(f'{{{n} ** (1 / {k}):.8f}}')"
    return q, code, f"The {name} of {n:,} is **{{out0}}**."


def _temperature(r: random.Random) -> Problem:
    f = round(r.uniform(-60, 450), 1)
    q = f"Convert {f}°F to Celsius and Kelvin."
    code = f"f = {f}\nc = (f - 32) * 5 / 9\nprint(round(c, 2))\nprint(round(c + 273.15, 2))"
    return q, code, f"{f}°F is **{{out0}}°C**, which is {{out1}} K."


PROBLEMS: list[Callable[[random.Random], Problem]] = [
    _compound,
    _loan,
    _days_between,
    _weekday,
    _fibonacci,
    _prime,
    _stats,
    _percent_change,
    _combinations,
    _power_digits,
    _root,
    _temperature,
]

PREFACES = ["", "", "I'll calculate that exactly.", "Let me compute this.", "I'll run the numbers."]
# Other harnesses' names for the tool, as users (and other models' training data) say them: the call is still
# run_python, the name offered (the app maps a slip like `python` back, lib/tools/repair.ts, but costs nothing then).
HARNESS_WORDS = [
    "Use your Python interpreter: ",
    "Run it in the code interpreter. ",
    "use python for this: ",
    "With code execution: ",
]


def run_code(code: str) -> str:
    """Executes trusted, generated code and returns what it printed."""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        exec(code, {"__name__": "__tool__"})  # noqa: S102 -- our own templates, never user input
    return buf.getvalue().strip()


def tool_conversations(n: int, seed: int = 0) -> list[list[dict]]:
    """``n`` conversations that call ``run_python`` and answer from its real output."""
    rng = random.Random(seed)
    out = []
    for i in range(n):
        question, code, template = PROBLEMS[i % len(PROBLEMS)](rng)
        if rng.random() < 0.12:
            question = rng.choice(HARNESS_WORDS) + question
        output = run_code(code)
        lines = output.splitlines()
        answer = template.replace("{out}", output)
        for j, line in enumerate(lines):
            answer = answer.replace(f"{{out{j}}}", line)
        call = {"type": "function", "function": {"name": "run_python", "arguments": {"code": code}}}
        out.append(
            [
                {"role": "user", "content": question},
                {"role": "assistant", "content": rng.choice(PREFACES), "tool_calls": [call]},
                {"role": "tool", "content": output},
                {"role": "assistant", "content": answer},
            ]
        )
    rng.shuffle(out)
    return out


# Marks a conversation where the tool is offered but not used (on the first message;
# removed when the conversation is exported or rendered).
TOOLS_OFFERED = "tools_offered"
_MATHY = re.compile(r"\b(calculat|comput|how many|how much|percent|interest|probabilit|average|sum of|equation)", re.I)


def offered_tool_conversations(convs: list[list[dict]], n: int, seed: int = 0) -> list[list[dict]]:
    """``n`` ordinary conversations re-used with ``run_python`` offered but not called.

    Every tool example calls the tool, so without these a model learns "tools in the
    request -> always call one" and calls ``run_python`` to write an SVG or say hello.
    Half are replies with code blocks (code the user asked for is written, not run),
    half are general replies. Conversations that look like calculations are skipped:
    for those, calling the tool is the right answer.
    """
    rng = random.Random(seed)
    pool = [
        c
        for c in convs
        if not is_tool_conversation(c)
        and c
        and c[0]["role"] in ("user", "system")
        and not any(_MATHY.search(m["content"]) for m in c if m["role"] == "user")
    ]
    code = [c for c in pool if any("```" in m["content"] for m in c if m["role"] == "assistant")]
    in_code = {id(c) for c in code}
    other = [c for c in pool if id(c) not in in_code]
    picked = rng.sample(code, min(len(code), n // 2))
    picked += rng.sample(other, min(len(other), n - len(picked)))
    out = []
    for c in picked:
        first = {**c[0], TOOLS_OFFERED: True}
        out.append([first, *c[1:]])
    return out


# A conversation's own tool list (on the first message; removed on export), for rows that
# offer tools other than run_python, e.g. NeuralGTR Code's file and command tools (codeagent.py).
ROW_TOOLS = "row_tools"


def row_tools(msgs: list[dict]) -> list[dict]:
    """The tools a tool conversation is rendered with: its own list, else ``run_python``."""
    return (msgs[0].get(ROW_TOOLS) if msgs else None) or [RUN_PYTHON]


def strip_offered(msgs: list[dict]) -> list[dict]:
    """The conversation without its markers (offered tools, own tool list)."""
    if msgs and (TOOLS_OFFERED in msgs[0] or ROW_TOOLS in msgs[0]):
        return [{k: v for k, v in msgs[0].items() if k not in (TOOLS_OFFERED, ROW_TOOLS)}, *msgs[1:]]
    return msgs


def is_tool_conversation(msgs: list[dict]) -> bool:
    """True when the conversation is rendered with the tool spec (it calls it, or it was offered)."""
    if not msgs:
        return False
    return bool(msgs[0].get(TOOLS_OFFERED) or msgs[0].get(ROW_TOOLS)) or any(
        m.get("tool_calls") or m["role"] == "tool" for m in msgs
    )
