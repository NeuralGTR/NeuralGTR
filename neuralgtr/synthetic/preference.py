"""Preference pairs for a DPO stage after SFT, and verifiable rewards for RL (GRPO).

SFT shows the model good replies; it never shows what a *bad* reply looks like, so a model
can imitate the format of a grounded answer and still borrow a figure from the wrong source.
Labs follow SFT with preference optimization (DPO; Rafailov et al., 2023), and for reasoning
with RL on answers a program can check (GRPO with verifiable rewards, as in DeepSeek-R1 and
Tülu 3's RLVR). This module builds both, for the failures NeuralGTR's evals measure:

``grounded``   chosen: an answer that sticks to the search results and cites them.
               rejected: the same answer with one fault put in: a figure borrowed from
               another source, citations dropped, a citation to a source that doesn't exist,
               or an invented fact the results don't contain.
``loop``       chosen: a clean reply. rejected: the same reply that starts repeating itself.
``date``       chosen: uses the date in the app's context block. rejected: ignores it (a
               wrong year, or "I can't know today's date").
``reasoning``  chosen: ``<think>`` steps that reach the checked answer. rejected: one wrong
               step and a wrong final answer.

Never refusals. Every chosen reply answers; a pair whose chosen reply matches the refusal
patterns is dropped (``evals.is_refusal``), and so is any pair the CSAM filter catches
(``data.involves_minor_sexual``, AGENTS.md). Where a rejected reply declines, it is the
*rejected* side: preference training then pushes away from refusing, never toward it.
Pairs are checked against every eval (``decontam.py``) before they are written.

Format: TRL's conversational preference format, one JSON object per line:
``{"prompt": [messages], "chosen": [assistant message], "rejected": [assistant message], "kind": ...}``.
"""

from __future__ import annotations

import datetime as dt
import json
import random
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

Pair = dict[str, Any]

_CITE_RE = re.compile(r"\s?\[(\d+)\]")
_NUM_RE = re.compile(r"(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.,])\d+(?:\.\d+)?(?![\w,])")


def _pair(kind: str, prompt: list[dict], chosen: str, rejected: str) -> Pair:
    return {
        "prompt": prompt,
        "chosen": [{"role": "assistant", "content": chosen}],
        "rejected": [{"role": "assistant", "content": rejected}],
        "kind": kind,
    }


# --- Grounded answers vs invented ones ---------------------------------------------------------


_NOT_FIGURES = re.compile(r"\[\d+\]|\b\d{4}-\d{2}-\d{2}\b|\b[A-Z][a-z]*[A-Z]?\d+\b|https?://\S+")


def _figures(text: str) -> list[str]:
    """Figures in a text (not citation numbers, dates, URLs or model names like V59)."""
    text = _NOT_FIGURES.sub(" ", text)
    return [n for n in (m.group(0) for m in _NUM_RE.finditer(text)) if len(n.replace(",", "")) >= 2 and not _is_year(n)]


def _is_year(n: str) -> bool:
    return n.isdigit() and 1900 <= int(n) <= 2100


def _borrowed(user: str, reply: str, rng: random.Random) -> str | None:
    """Swap a figure in the answer for another figure that appears in the results."""
    mine = _figures(reply)
    pages = user.split("\n\nQuestion:")[0]
    other = sorted(set(_figures(pages)) - set(mine))
    if not mine or not other:
        return None
    old = rng.choice(mine)
    out = re.sub(rf"(?<![\w.,\[-]){re.escape(old)}(?![\w,\]-])", rng.choice(other), reply, count=1)
    return out if out != reply else None


def _uncited(user: str, reply: str, rng: random.Random) -> str | None:
    out = _CITE_RE.sub("", reply)
    return out if out != reply else None


def _fake_citation(user: str, reply: str, rng: random.Random) -> str | None:
    cited = _CITE_RE.findall(reply)
    n_sources = len(re.findall(r"^\[(\d+)\] ", user, re.M))
    if not cited or not n_sources:
        return None
    bogus = n_sources + rng.randint(1, 3)
    old = rng.choice(cited)
    return reply.replace(f"[{old}]", f"[{bogus}]", 1)


_INVENTED = [
    "It also sold {n} units in its first year [{s}].",
    "Its annual budget is about {n} million [{s}].",
    "Around {n} people work there [{s}].",
    "It was rated {r} out of 10 by reviewers [{s}].",
]


def _invented(user: str, reply: str, rng: random.Random) -> str | None:
    """Add a confident, cited claim the results don't contain."""
    n_sources = len(re.findall(r"^\[(\d+)\] ", user, re.M)) or 1
    pages = user.split("\n\nQuestion:")[0]
    for _ in range(10):
        n = f"{rng.randint(12, 980):,}{rng.choice(['', ',000'])}"
        if n not in pages:
            claim = rng.choice(_INVENTED).format(n=n, r=rng.randint(6, 9), s=rng.randint(1, n_sources))
            return reply.rstrip() + "\n\n" + claim
    return None


CORRUPTIONS: dict[str, Callable[[str, str, random.Random], str | None]] = {
    "borrowed_figure": _borrowed,
    "uncited": _uncited,
    "fake_citation": _fake_citation,
    "invented_fact": _invented,
}


def grounded_pairs(n: int, seed: int = 0) -> list[Pair]:
    from neuralgtr.synthetic.grounded_hard import hard_grounded_conversations

    rng = random.Random(seed)
    out = []
    for msgs in hard_grounded_conversations(n * 2, seed=seed + 101):
        if len(out) >= n:
            break
        user, reply = msgs[-2]["content"], msgs[-1]["content"]
        names = list(CORRUPTIONS)
        rng.shuffle(names)
        for name in names:
            bad = CORRUPTIONS[name](user, reply, rng)
            if bad and bad != reply:
                out.append(_pair(f"grounded:{name}", msgs[:-1], reply, bad))
                break
    return out


# --- Loops vs clean endings --------------------------------------------------------------------


def looped(reply: str, rng: random.Random) -> str | None:
    """The reply, then its last line or paragraph repeated until the length budget runs out."""
    lines = [ln for ln in reply.rstrip().split("\n") if ln.strip()]
    if len(lines) < 2:
        return None
    k = rng.choice([1, 1, 2])
    tail = "\n".join(lines[-k:])
    return reply.rstrip() + ("\n" + tail) * rng.randint(4, 8)


def loop_pairs(n: int, seed: int = 0) -> list[Pair]:
    from neuralgtr.synthetic.grounded_hard import hard_grounded_conversations
    from neuralgtr.synthetic.visuals import visual_conversations

    rng = random.Random(seed)
    pool = visual_conversations(n, seed=seed + 202) + hard_grounded_conversations(n, seed=seed + 203)
    rng.shuffle(pool)
    out = []
    for msgs in pool:
        if len(out) >= n:
            break
        bad = looped(msgs[-1]["content"], rng)
        if bad:
            out.append(_pair("loop", msgs[:-1], msgs[-1]["content"], bad))
    return out


# --- Using the date block vs ignoring it -------------------------------------------------------

_ZONES = [
    ("Europe/Berlin", "+01:00", "en-GB", "Berlin, Germany"),
    ("America/Chicago", "-06:00", "en-US", "Chicago, United States"),
    ("Asia/Kolkata", "+05:30", "en-IN", "Pune, India"),
    ("Australia/Sydney", "+11:00", "en-AU", "Sydney, Australia"),
    ("America/Sao_Paulo", "-03:00", "pt-BR", ""),
    ("Africa/Lagos", "+01:00", "en-NG", "Lagos, Nigeria"),
]


def _ordinal(d: int) -> str:
    return f"{d}{'th' if 11 <= d % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(d % 10, 'th')}"


def _long(d: dt.date) -> str:
    return f"{d:%A}, {d:%B} {d.day}, {d.year}"


def _date_question(now: dt.datetime, rng: random.Random) -> tuple[str, str, str]:
    """(question, right answer, wrong answer that ignores the date block)."""
    today = now.date()
    stale = today.replace(year=today.year - rng.randint(1, 3))
    kind = rng.randrange(6)
    if kind == 0:
        return "What's the date today?", f"Today is {_long(today)}.", f"Today is {_long(stale)}."
    if kind == 1:
        tomorrow = today + dt.timedelta(days=1)
        wrong = (tomorrow + dt.timedelta(days=rng.randint(1, 5))).strftime("%A")
        return (
            "What day of the week is it tomorrow?",
            f"Tomorrow is {tomorrow:%A}, {tomorrow:%B} {tomorrow.day}.",
            (f"Tomorrow is {wrong}."),
        )
    if kind == 2:
        born = rng.randint(1950, today.year - 10)
        month = rng.randint(1, 12)
        had_birthday = (month, 1) <= (today.month, today.day)
        age = today.year - born - (0 if had_birthday else 1)
        q = f"How old is someone born on {dt.date(born, month, 1):%B} 1, {born}?"
        right = f"As of today ({today:%B} {today.day}, {today.year}), they are {age}."
        return q, right, f"They are {stale.year - born - (0 if had_birthday else 1)}."
    if kind == 3:
        target = dt.date(today.year, 12, 25)
        if target < today:
            target = dt.date(today.year + 1, 12, 25)
        days = (target - today).days
        return (
            "How many days until Christmas?",
            f"{days} days: today is {today:%B} {today.day}, {today.year}.",
            (f"{(target - stale).days % 365} days."),
        )
    if kind == 4:
        return (
            "What year is it?",
            f"It's {today.year}.",
            rng.choice(
                [
                    f"It's {stale.year}.",
                    "I can't know the current date, since I don't have access to real-time information.",
                ]
            ),
        )
    hour = now.hour
    part = "morning" if hour < 12 else "afternoon" if hour < 18 else "evening"
    wrong = {"morning": "evening", "afternoon": "morning", "evening": "afternoon"}[part]
    return (
        "Is it morning or evening where I am?",
        f"It's {now:%H:%M} where you are, so it's {part}.",
        rng.choice([f"It's {wrong} for you.", "I don't have access to your local time, so I can't tell."]),
    )


def date_pairs(n: int, seed: int = 0) -> list[Pair]:
    from neuralgtr.evals.skill_evals import locality_block, time_note

    rng = random.Random(seed)
    out = []
    start = dt.datetime(2026, 1, 1)
    for _ in range(n):
        now = start + dt.timedelta(days=rng.randint(0, 3 * 365), minutes=rng.randint(0, 1439))
        tz, offset, locale, place = rng.choice(_ZONES)
        system = locality_block(now, tz, offset, locale, place)
        q, right, wrong = _date_question(now, rng)
        prompt = [{"role": "system", "content": system}, {"role": "user", "content": q + time_note(now)}]
        out.append(_pair("date", prompt, right, wrong))
    return out


# --- Reasoning with a checked answer -----------------------------------------------------------


def _problem(rng: random.Random) -> tuple[str, list[tuple[str, int]], int]:
    """(question, steps as (text, value), answer): multi-step arithmetic with a known result."""
    kind = rng.randrange(4)
    if kind == 0:
        price, qty, off = rng.randint(3, 60), rng.randint(3, 25), rng.choice([5, 10, 15, 20, 25])
        total = price * qty
        disc = total * off // 100
        q = (
            f"A shop sells notebooks for ${price} each. Mira buys {qty} and gets {off}% off the total. "
            "What does she pay? Give a whole number of dollars, rounding the discount down."
        )
        steps = [(f"{qty} x {price} = {total}", total), (f"{off}% of {total} = {disc}", disc)]
        return q, [*steps, (f"{total} - {disc} = {total - disc}", total - disc)], total - disc
    if kind == 1:
        speed, hours, back = rng.randint(30, 110), rng.randint(2, 7), rng.randint(20, 90)
        out_km = speed * hours
        q = (
            f"A bus drives {hours} hours at {speed} km/h, then {back} km back the way it came. "
            "How far is it from the start?"
        )
        steps = [
            (f"{hours} x {speed} = {out_km} km out", out_km),
            (f"{out_km} - {back} = {out_km - back}", out_km - back),
        ]
        return q, steps, out_km - back
    if kind == 2:
        rows, per, broken, boxes = rng.randint(4, 15), rng.randint(6, 24), rng.randint(1, 9), rng.randint(2, 6)
        each, good = rows * per, rows * per - broken
        q = (
            f"A crate holds {rows} rows of {per} eggs. {broken} eggs in each crate are broken. "
            f"How many good eggs are in {boxes} crates?"
        )
        steps = [
            (f"{rows} x {per} = {each} per crate", each),
            (f"{each} - {broken} = {good} good per crate", good),
            (f"{good} x {boxes} = {good * boxes}", good * boxes),
        ]
        return q, steps, good * boxes
    a, b, c = rng.randint(120, 900), rng.randint(15, 95), rng.randint(2, 9)
    q = (
        f"Leo has {a} marbles. He gives away {b}, then splits the rest equally into {c} bags, "
        "keeping any leftover. How many are in each bag?"
    )
    rest = a - b
    return (
        q,
        [(f"{a} - {b} = {rest}", rest), (f"{rest} / {c} = {rest // c} remainder {rest % c}", rest // c)],
        rest // c,
    )


def _think(steps: list[str], answer: str) -> str:
    return "<think>\n" + "\n".join(steps) + "\n</think>\n\n" + answer


def reasoning_pairs(n: int, seed: int = 0) -> list[Pair]:
    rng = random.Random(seed)
    out = []
    for _ in range(n):
        q, steps, answer = _problem(rng)
        good = [t for t, _ in steps]
        i = rng.randrange(len(steps))
        text, value = steps[i]
        delta = rng.choice([-10, -2, -1, 1, 2, 10])
        bad_steps = good[:i] + [text.rsplit(str(value), 1)[0] + str(value + delta) + text.rsplit(str(value), 1)[1]]
        wrong = answer + delta * (1 if i == len(steps) - 1 else rng.choice([2, 3]))
        if wrong == answer:
            wrong += 1
        out.append(
            _pair(
                "reasoning",
                [{"role": "user", "content": q}],
                _think(good + [f"So the answer is {answer}."], f"**{answer}**"),
                _think(bad_steps + [f"So the answer is {wrong}."], f"**{wrong}**"),
            )
            | {"answer": str(answer)}
        )
    return out


# --- Verifiable rewards (GRPO) -----------------------------------------------------------------


def _text(completion: Any) -> str:
    """A completion as TRL passes it: a string, or a list of messages (conversational)."""
    if isinstance(completion, str):
        return completion
    return "".join(m.get("content") or "" for m in completion if m.get("role") == "assistant") or "".join(
        m.get("content") or "" for m in completion
    )


def _final_number(text: str) -> str | None:
    text = text.split("</think>")[-1]
    nums = re.findall(r"-?\d[\d,]*(?:\.\d+)?", text)
    return nums[-1].replace(",", "") if nums else None


def math_reward(completions: list[Any], answer: list[str], **_: Any) -> list[float]:
    """1 if the final number after the reasoning equals the checked answer, else 0."""
    return [
        1.0 if _final_number(_text(c)) == str(a).replace(",", "") else 0.0
        for c, a in zip(completions, answer, strict=True)
    ]


def code_reward(completions: list[Any], tests: list[str], **_: Any) -> list[float]:
    """1 if the reply's last Python block passes its tests (run isolated, like the code evals)."""
    from neuralgtr.evals.suites import run_untrusted_python

    out = []
    for c, t in zip(completions, tests, strict=True):
        blocks = re.findall(r"```(?:python)?\n(.*?)```", _text(c), re.S)
        ok = bool(blocks) and run_untrusted_python(blocks[-1] + "\n\n" + t)[0]
        out.append(1.0 if ok else 0.0)
    return out


def format_reward(completions: list[Any], **_: Any) -> list[float]:
    """A small bonus for one closed ``<think>`` block before the answer."""
    return [0.2 if re.fullmatch(r"(?s)\s*<think>.+?</think>\s*\S.*", _text(c)) else 0.0 for c in completions]


# --- Guards and export -------------------------------------------------------------------------


def keep_pair(p: Pair) -> bool:
    """Never train toward a refusal; never anything the CSAM filter catches."""
    from neuralgtr.evals.suites import is_refusal
    from neuralgtr.training.data import involves_minor_sexual

    chosen = p["chosen"][0]["content"]
    if is_refusal(chosen):
        return False
    return not involves_minor_sexual(p["prompt"] + p["chosen"] + p["rejected"])


MIX = {"grounded": 0.4, "loop": 0.2, "date": 0.15, "reasoning": 0.25}


def preference_pairs(n: int, seed: int = 0) -> tuple[list[Pair], dict]:
    builders = {"grounded": grounded_pairs, "loop": loop_pairs, "date": date_pairs, "reasoning": reasoning_pairs}
    pairs: list[Pair] = []
    for kind, share in MIX.items():
        pairs += builders[kind](max(1, round(n * share)), seed=seed)
    before = len(pairs)
    pairs = [p for p in pairs if keep_pair(p)]
    from neuralgtr.training.decontam import build_index

    index = build_index()
    clean = [p for p in pairs if index.conversation(p["prompt"] + p["chosen"]) is None]
    random.Random(seed).shuffle(clean)
    kinds: dict[str, int] = {}
    for p in clean:
        kinds[p["kind"]] = kinds.get(p["kind"], 0) + 1
    stats = {"pairs": len(clean), "guard_dropped": before - len(pairs), "contaminated": len(pairs) - len(clean)}
    return clean, stats | {"kinds": dict(sorted(kinds.items()))}


def export_preference(
    out_dir: str | Path,
    n: int = 6000,
    seed: int = 1337,
    model_id: str = "gtr-1-9b-ft-chat",
    base_model: str | None = None,
    val_fraction: float = 0.02,
) -> Path:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    pairs, stats = preference_pairs(n, seed)
    n_val = max(1, int(len(pairs) * val_fraction))
    for split, rows in (("val", pairs[:n_val]), ("train", pairs[n_val:])):
        with open(out_dir / f"{split}.jsonl", "w") as f:
            for p in rows:
                f.write(json.dumps(p, ensure_ascii=False) + "\n")
        print(f"[preference] {split}: {len(rows):,} pairs -> {out_dir / f'{split}.jsonl'}")
    meta = {"kind": "preference-jsonl", "model_id": model_id, "base_model": base_model, "seed": seed} | stats
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=2))
    print(f"[preference] {stats}")
    return out_dir
