"""Multi-step tool use with ``run_python`` (v8 plan A5).

``tooluse.py`` teaches one call and one answer. v5 scored 0.67 on tool answers (the mark is
0.75), and nothing taught what happens after a call: reading the result and calling again,
recovering from an error, or testing code before handing it over. Every call here is really
executed (the tool output is what Python printed, or its real traceback as the app's Pyodide
runner reports it), and the final answer quotes what the tool returned.

- ``analysis``: a small CSV in the message; first call summarises it, a second answers the
  follow-up part of the question using the first result.
- ``recover``: the first call fails (wrong column name, a date in another format, an empty
  group); the reply says what went wrong and calls again with the fix.
- ``chain``: two dependent calculations (a payment, then the total interest it implies).
- ``tests``: code from the verified bank is run against its tests before it's given; with a
  bugged first draft, the real ``AssertionError`` leads to the fix and a passing run.
- ``surprise``: the output isn't what one would guess (float rounding, a leap year), and the
  answer reports it as printed and explains it.
"""

from __future__ import annotations

import contextlib
import io
import random
import signal
import traceback

from neuralgtr.synthetic.tooluse import RUN_PYTHON

Conversation = list[dict]


def run_exec(code: str) -> tuple[bool, str]:
    """Run generated code like the app's runner: printed output, or the output so far plus the
    traceback (frames from ``<exec>``, the name Pyodide gives the code)."""
    buf = io.StringIO()

    def stop(*_):
        raise _Timeout

    old = signal.signal(signal.SIGALRM, stop)
    signal.setitimer(signal.ITIMER_REAL, 3)
    try:
        with contextlib.redirect_stdout(buf):
            exec(compile(code, "<exec>", "exec"), {"__name__": "__main__"})  # noqa: S102 -- our own templates
        return True, buf.getvalue().rstrip() or "(no output)"
    except _Timeout:
        return False, TIMED_OUT
    except Exception as e:  # noqa: BLE001 -- the traceback is the tool result
        tb = traceback.extract_tb(e.__traceback__)
        frames = [f for f in tb if f.filename == "<exec>"]
        lines = ["Traceback (most recent call last):"]
        for f in frames:
            lines.append(f'  File "<exec>", line {f.lineno}, in {f.name}')
            src = code.splitlines()[f.lineno - 1].strip() if f.lineno else ""
            if src:
                lines.append(f"    {src}")
        lines.append("".join(traceback.format_exception_only(type(e), e)).strip())
        out = buf.getvalue()
        return False, (out + "\n".join(lines)).rstrip()
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, old)


class _Timeout(Exception):
    pass


TIMED_OUT = "Timed out after 3 s."


def _call(code: str, i: int) -> dict:
    return {"id": f"call_{i}", "type": "function", "function": {"name": "run_python", "arguments": {"code": code}}}


def _conv(user: str, steps: list[tuple[str, str]], final: str) -> Conversation | None:
    """steps: (text before the call, code). Runs each call; None if a step's outcome isn't as meant."""
    msgs: Conversation = [{"role": "user", "content": user}]
    outs = []
    for i, (pre, code) in enumerate(steps):
        ok, out = run_exec(code)
        if out == TIMED_OUT:
            return None
        outs.append((ok, out))
        msgs.append({"role": "assistant", "content": pre, "tool_calls": [_call(code, i)]})
        msgs.append({"role": "tool", "tool_call_id": f"call_{i}", "content": out})
    text = final
    for i, (_ok, out) in enumerate(outs):
        text = text.replace(f"{{out{i}}}", out)
        for j, line in enumerate(out.splitlines()):
            text = text.replace(f"{{out{i}.{j}}}", line)
    if "{out" in text:
        return None
    msgs.append({"role": "assistant", "content": text})
    msgs[0]["_outs"] = outs  # checked by the builders, removed before returning
    return msgs


def _done(c: Conversation | None, oks: list[bool]) -> Conversation | None:
    if c is None:
        return None
    outs = c[0].pop("_outs")
    if [ok for ok, _ in outs] != oks:
        return None
    return c


# --------------------------------------------------------------------------
# data
# --------------------------------------------------------------------------

REGIONS = ["North", "South", "East", "West"]
PRODUCTS = ["Lamp", "Desk", "Chair", "Shelf", "Rug"]
STAFF = ["Ana", "Ben", "Chidi", "Dana", "Elif", "Farid"]


def _table(r: random.Random) -> tuple[str, list[str], list[list]]:
    kind = r.choice(["sales", "hours"])
    if kind == "sales":
        head = ["date", "region", "product", "units", "price"]
        rows = []
        for _ in range(r.randint(10, 16)):
            rows.append([f"2026-{r.randint(1, 9):02d}-{r.randint(10, 28)}", r.choice(REGIONS), r.choice(PRODUCTS),
                         r.randint(1, 30), r.choice([19.99, 49.5, 85.0, 120.0, 12.25])])  # fmt: skip
        return kind, head, rows
    head = ["week", "person", "project", "hours"]
    rows = [[r.randint(1, 8), r.choice(STAFF), r.choice(["Apollo", "Birch", "Cobalt"]), r.randint(2, 30)]
            for _ in range(r.randint(10, 16))]  # fmt: skip
    return kind, head, rows


def _csv(head: list[str], rows: list[list]) -> str:
    return "\n".join([",".join(head)] + [",".join(str(x) for x in row) for row in rows])


def _analysis(r: random.Random) -> Conversation | None:
    kind, head, rows = _table(r)
    data = _csv(head, rows)
    if kind == "sales":
        user = (
            f'<attachment name="sales.csv">\n{data}\n</attachment>\n\n'
            + r.choice(
                [
                    "Which region made the most revenue, and what share of the total is that?",
                    "Total revenue per region please, then tell me what % the top region is.",
                ]
            )  # fmt: skip
        )
        code1 = (
            f'import csv, io\ndata = """{data}"""\nrows = list(csv.DictReader(io.StringIO(data)))\n'
            "totals = {}\nfor row in rows:\n"
            "    totals[row['region']] = totals.get(row['region'], 0) + int(row['units']) * float(row['price'])\n"
            "for region, total in sorted(totals.items(), key=lambda kv: -kv[1]):\n"
            "    print(f'{region}: {total:.2f}')\n"
            "print(f'Total: {sum(totals.values()):.2f}')"
        )
        ok, out = run_exec(code1)
        lines = out.splitlines()
        top, top_v = lines[0].split(": ")
        total = lines[-1].split(": ")[1]
        code2 = f"print(f'{{{top_v} / {total} * 100:.1f}}%')"
        final = (
            "Revenue (units × price) per region:\n\n"
            + "\n".join(f"- **{ln.split(': ')[0]}**: ${float(ln.split(': ')[1]):,.2f}" for ln in lines[:-1])
            + f"\n\nTotal: ${float(total):,.2f}. **{top}** made the most, {{out1}} of the total."
        )
        return _done(
            _conv(
                user,
                [
                    ("I'll total the revenue per region first.", code1),
                    (f"{top} is highest. Now its share of the total:", code2),
                ],
                final,
            ),
            [True, True],  # fmt: skip
        )
    user = (
        f'<attachment name="timesheet.csv">\n{data}\n</attachment>\n\n'
        + r.choice(
            [
                "Who logged the most hours, and how many of those were on Apollo?",
                "Who worked the most hours overall? And how much of that on Apollo?",
            ]
        )  # fmt: skip
    )
    code1 = (
        f'import csv, io\ndata = """{data}"""\nrows = list(csv.DictReader(io.StringIO(data)))\n'
        "hours = {}\nfor row in rows:\n    hours[row['person']] = hours.get(row['person'], 0) + int(row['hours'])\n"
        "for person, h in sorted(hours.items(), key=lambda kv: (-kv[1], kv[0])):\n    print(person, h)"
    )
    ok, out = run_exec(code1)
    first = out.splitlines()[0].split()
    if len(out.splitlines()) > 1 and out.splitlines()[1].split()[1] == first[1]:
        return None  # a tie: the question has no single answer
    who = first[0]
    code2 = (
        f'import csv, io\ndata = """{data}"""\nrows = list(csv.DictReader(io.StringIO(data)))\n'
        f"print(sum(int(r['hours']) for r in rows if r['person'] == '{who}' and r['project'] == 'Apollo'))"
    )
    final = f"**{who}** logged the most: {first[1]} hours in total. Of those, {{out1}} were on Apollo."
    return _done(
        _conv(
            user,
            [
                ("Let me add up the hours per person.", code1),
                (f"{who} has the most. Now the Apollo hours for {who}:", code2),
            ],
            final,
        ),
        [True, True],  # fmt: skip
    )


def _recover(r: random.Random) -> Conversation | None:
    kind, head, rows = _table(r)
    data = _csv(head, rows)
    choice = r.choice(["column", "date", "empty"])
    if choice == "column" or kind == "hours":
        col = "price" if kind == "sales" else "hours"
        wrong = col.capitalize()
        user = f'<attachment name="data.csv">\n{data}\n</attachment>\n\nWhat\'s the average {col}?'
        load = f'import csv, io\ndata = """{data}"""\nrows = list(csv.DictReader(io.StringIO(data)))\n'
        bad = load + f"print(round(sum(float(r['{wrong}']) for r in rows) / len(rows), 2))"
        good = load + f"print(round(sum(float(r['{col}']) for r in rows) / len(rows), 2))"
        final = f"The average {col} is **{{out1}}** across the {len(rows)} rows."
        return _done(
            _conv(
                user,
                [("", bad), (f"The column is `{col}` in lowercase, not `{wrong}`. Running it again:", good)],
                final,
            ),
            [False, True],
        )
    if choice == "date":
        d = r.choice(rows)[0]
        y, m, dd = d.split("-")
        shown = f"{dd}/{m}/{y}"
        user = f"How many days are there from {shown} to 31/12/{y}? (day/month/year)"
        bad = f"from datetime import date\na = date.fromisoformat('{shown}')\nprint((date({y}, 12, 31) - a).days)"
        good = (
            f"from datetime import datetime, date\na = datetime.strptime('{shown}', '%d/%m/%Y').date()\n"
            f"print((date({y}, 12, 31) - a).days)"
        )
        final = f"There are **{{out1}} days** from {shown} to 31/12/{y}."
        return _done(
            _conv(
                user,
                [
                    ("", bad),
                    ("`fromisoformat` wants YYYY-MM-DD, so I'll parse the day/month/year format explicitly:", good),
                ],
                final,
            ),  # fmt: skip
            [False, True],
        )
    region = next((g for g in REGIONS if all(row[1] != g for row in rows)), None)
    if region is None:
        return None
    user = (
        f'<attachment name="sales.csv">\n{data}\n</attachment>\n\nWhat\'s the average order size (units) for '
        f"each region, including {region}?"
    )
    load = f'import csv, io\ndata = """{data}"""\nrows = list(csv.DictReader(io.StringIO(data)))\n'
    bad = load + (
        f"for g in {REGIONS!r}:\n    units = [int(r['units']) for r in rows if r['region'] == g]\n"
        "    print(g, round(sum(units) / len(units), 1))"
    )
    good = load + (
        f"for g in {REGIONS!r}:\n    units = [int(r['units']) for r in rows if r['region'] == g]\n"
        "    print(g, round(sum(units) / len(units), 1) if units else 'no orders')"
    )
    final = (
        "Average units per order:\n\n{out1}\n\n"
        f"{region} has no orders in this file, so it has no average; that's why the first run divided by zero."
    )
    c = _conv(
        user,
        [("", bad), ("It failed with a division by zero: one region has no rows. I'll handle that case:", good)],
        final,
    )
    return _done(c, [False, True])


def _chain(r: random.Random) -> Conversation | None:
    principal = r.randrange(5_000, 60_000, 500)
    rate = r.choice([3.5, 4.2, 5.0, 6.75, 7.9, 9.5])
    years = r.choice([2, 3, 4, 5, 7, 10])
    user = r.choice(
        [
            f"I'm borrowing ${principal:,} at {rate}% a year for {years} years. What's the monthly payment, and how "
            "much interest do I pay in total?",
            f"Loan of {principal} dollars, {rate}% APR, {years} years. Monthly payment and total interest?",
        ]  # fmt: skip
    )
    code1 = (
        f"p, annual, years = {principal}, {rate}, {years}\nr = annual / 100 / 12\nn = years * 12\n"
        "payment = p * r / (1 - (1 + r) ** -n)\nprint(round(payment, 2))"
    )
    ok, out = run_exec(code1)
    code2 = f"payment, n, p = {out}, {years * 12}, {principal}\nprint(round(payment * n - p, 2))"
    final = (
        f"- **Monthly payment:** ${{out0}} for {years * 12} months\n"
        f"- **Total interest:** ${{out1}} on top of the ${principal:,} borrowed\n\n"
        "This assumes a fixed rate with interest compounded monthly and no fees."
    )
    c = _conv(user, [("First the monthly payment:", code1), ("Now the total interest over the loan:", code2)], final)
    return _done(c, [True, True])


def _tests(r: random.Random, pool: list) -> Conversation | None:
    t, v = r.choice(pool)
    func = t.sig.split("(")[0].removeprefix("def ").removeprefix("class ")
    tests = "\n".join(t.tests)
    user = r.choice([f"Write a Python function that {t.desc}. Test it before you give it to me.",
                     f"I need `{t.sig}`: {t.desc}. Please make sure it works."])  # fmt: skip
    good = f"{t.code.rstrip()}\n\n{tests}\nprint('All tests passed.')"
    bugs = [b for b, s, caught in zip(t.bugs, v.bug_symptoms, v.tests_catch_bug, strict=True) if s and caught]
    final = (
        f"Here's `{func}`, tested:\n\n```python\n{t.code.rstrip()}\n```\n\nAll {len(t.tests)} tests pass. {t.explain}"
    )
    if bugs and r.random() < 0.6:
        bug = r.choice(bugs)
        bad = f"{bug.code.rstrip()}\n\n{tests}\nprint('All tests passed.')"
        c = _conv(
            user,
            [("I'll write it and run some tests.", bad), (f"A test failed. {bug.why} Fixed version:", good)],
            final,
        )
        return _done(c, [False, True])
    return _done(_conv(user, [("I'll write it and run some tests.", good)], final), [True])


SURPRISES = [
    ("Is 0.1 + 0.2 equal to 0.3 in Python?", "print(0.1 + 0.2)\nprint(0.1 + 0.2 == 0.3)",
     "No. Python prints `{out0.0}` for `0.1 + 0.2`, so the comparison is `{out0.1}`. Floats are stored in binary, "
     "and 0.1 and 0.2 can't be represented exactly, so a tiny rounding error remains. Compare with "
     "`math.isclose(0.1 + 0.2, 0.3)` instead, or use `decimal.Decimal` for money."),
    ("What does round(2.5) give in Python? And round(3.5)?", "print(round(2.5))\nprint(round(3.5))",
     "`round(2.5)` gives **{out0.0}** and `round(3.5)` gives **{out0.1}**. Python rounds halves to the nearest even "
     "number (banker's rounding), which avoids a bias towards rounding up."),
    ("Was 1900 a leap year?", "import calendar\nprint(calendar.isleap(1900))",
     "No: `calendar.isleap(1900)` is `{out0}`. Years divisible by 100 are leap years only if they're also divisible "
     "by 400, so 1900 wasn't, but 2000 was."),
    ("How many digits does 2**1000 have?", "print(len(str(2**1000)))",
     "2¹⁰⁰⁰ has **{out0} digits**. Python's integers have no size limit, so it computes the number exactly."),
    ("What's 7 // -2 in Python?", "print(7 // -2)\nprint(7 % -2)",
     "`7 // -2` is **{out0.0}**, not -3: floor division rounds down, towards minus infinity. That's also why "
     "`7 % -2` is {out0.1}: the remainder takes the sign of the divisor."),
    ("Does sorted() put 'banana' or 'Apple' first?", "print(sorted(['banana', 'Apple', 'cherry']))",
     "`'Apple'` comes first: `{out0}`. Strings sort by character code, and capital letters come before lowercase "
     "ones. Use `sorted(words, key=str.lower)` for a case-insensitive order."),
]  # fmt: skip


def _surprise(r: random.Random) -> Conversation | None:
    q, code, final = r.choice(SURPRISES)
    return _done(_conv(q, [("", code)], final), [True])


SHARES = {"analysis": 0.25, "recover": 0.25, "chain": 0.12, "tests": 0.33, "surprise": 0.05}


def agentic_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """About ``n`` multi-step ``run_python`` conversations, every call really run."""
    if n <= 0:
        return []
    from neuralgtr.synthetic.coding import _checked_tasks

    pool = [(t, v) for t, v in _checked_tasks() if v.solution_ok and t.tests and not t.sig.startswith("class ")]
    r = random.Random(seed)
    makers = {"analysis": _analysis, "recover": _recover, "chain": _chain, "surprise": _surprise,
              "tests": lambda rr: _tests(rr, pool)}  # fmt: skip
    out: list[Conversation] = []
    seen: set[str] = set()
    for kind, share in SHARES.items():
        want = round(n * share)
        got = 0
        for _ in range(want * 8):
            if got >= want:
                break
            c = makers[kind](r)
            if c is None:
                continue
            key = c[0]["content"]
            if key in seen and kind != "surprise":
                continue
            seen.add(key)
            out.append(c)
            got += 1
    r.shuffle(out)
    return out[:n]


TOOLS = [RUN_PYTHON]
