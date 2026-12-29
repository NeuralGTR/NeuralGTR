"""Skill evals for the v8 fine-tune: coding, math, long sources, the web app's helper tasks and
context, reply language, thinking, and long lists (docs/models/model-versions.md, v8 plan section K).

Same idea as ``evals.py``: small fixed prompt sets against any OpenAI-compatible server, so
the HauhauCS base, v6, v7 and v8 compare on the same numbers::

    neuralgtr eval-chat --url http://127.0.0.1:8090 --suite code --out reports/x.json

Every check is automatic: code is run against tests (in an isolated interpreter), math answers
are compared exactly, and the facts in the long-source cases are invented, so the model can only
get them from the sources. The helper prompts are copies of the web app's (``web/src/lib/``);
``tests/evals/test_skill_evals.py`` checks they still match the TypeScript.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from collections.abc import Callable
from typing import Any

from neuralgtr.evals.stats import rates
from neuralgtr.evals.suites import GROUNDED_SAMPLING, _numbers, is_refusal, post_chat, run_untrusted_python
from neuralgtr.synthetic.grounded import grounded_message

# (messages, max_tokens, extra body fields) -> the first choice ({"message": ..., "finish_reason": ...})
Ask = Callable[[list[dict[str, Any]], int, dict | None], dict[str, Any]]


def openai_ask(url: str, model: str | None = None, timeout: float = 600) -> Ask:
    """An ``Ask`` backed by ``POST {url}/v1/chat/completions`` (temperature 0)."""
    endpoint = url.rstrip("/") + "/v1/chat/completions"

    def ask(messages: list[dict[str, Any]], max_tokens: int, extra: dict | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"messages": messages, "max_tokens": max_tokens, "temperature": 0} | (extra or {})
        if model:
            body["model"] = model
        return post_chat(endpoint, body, timeout)["choices"][0]

    return ask


# Non-thinking requests, as the app sends them with Think off (llama-server field; others ignore it).
NO_THINK = {"chat_template_kwargs": {"enable_thinking": False}}
THINK = {"chat_template_kwargs": {"enable_thinking": True}}


def _user(ask: Ask, prompt: str, max_tokens: int = 512, extra: dict | None = None, system: str = "") -> str:
    msgs = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]
    return ask(msgs, max_tokens, NO_THINK | (extra or {}))["message"].get("content") or ""


_THINK_RE = re.compile(r"<think>[\s\S]*?</think>")
_FENCE_RE = re.compile(r"```(?:python|py)?[ \t]*\n([\s\S]*?)```")


def code_block(reply: str) -> str:
    """The last Python code block of a reply (the whole reply when there is none)."""
    blocks = _FENCE_RE.findall(_THINK_RE.sub("", reply))
    return blocks[-1] if blocks else reply


# --- Code -----------------------------------------------------------------------------------

_CODE_ASK = "Reply with the complete code in one ```python code block."

# (kind, prompt, tests). The tests run after the model's code in the same file.
CODE_CASES: list[tuple[str, str, str]] = [
    (
        "write",
        "Write a Python function `is_palindrome(s: str) -> bool` that ignores case, spaces and punctuation.",
        "assert is_palindrome('A man, a plan, a canal: Panama')\nassert not is_palindrome('hello')\n"
        "assert is_palindrome('')\nassert is_palindrome('No lemon, no melon')",
    ),
    (
        "write",
        "Write a Python function `merge_intervals(intervals)` that takes a list of [start, end] pairs and returns "
        "the merged, sorted list of non-overlapping intervals.",
        "assert merge_intervals([[1,3],[2,6],[8,10],[15,18]]) == [[1,6],[8,10],[15,18]]\n"
        "assert merge_intervals([[1,4],[4,5]]) == [[1,5]]\nassert merge_intervals([]) == []\n"
        "assert merge_intervals([[5,7],[1,2]]) == [[1,2],[5,7]]",
    ),
    (
        "write",
        "Write a Python function `roman_to_int(s: str) -> int` that converts a Roman numeral to an integer.",
        "assert roman_to_int('III') == 3\nassert roman_to_int('LVIII') == 58\nassert roman_to_int('MCMXCIV') == 1994\n"
        "assert roman_to_int('IV') == 4",
    ),
    (
        "write",
        "Write a Python class `LRUCache` with `__init__(self, capacity)`, `get(self, key)` (returns -1 when missing) "
        "and `put(self, key, value)`, evicting the least recently used key when full.",
        "c = LRUCache(2)\nc.put(1, 1); c.put(2, 2)\nassert c.get(1) == 1\nc.put(3, 3)\nassert c.get(2) == -1\n"
        "c.put(4, 4)\nassert c.get(1) == -1 and c.get(3) == 3 and c.get(4) == 4",
    ),
    (
        "write",
        "Write a Python function `top_k_words(text: str, k: int) -> list[str]` returning the k most frequent words "
        "(lowercase, letters only), ties broken alphabetically.",
        "assert top_k_words('b a c a b a', 2) == ['a', 'b']\nassert top_k_words('Dog cat dog. CAT bird', 3) == "
        "['cat', 'dog', 'bird']\nassert top_k_words('', 3) == []",
    ),
    (
        "fix",
        "This function should return the second largest distinct number in a list, or None if there isn't one, "
        "but `second_largest([5, 5, 3])` returns 5 and `second_largest([1])` crashes. Fix it.\n\n```python\n"
        "def second_largest(nums):\n    nums = sorted(nums)\n    return nums[-2]\n```",
        "assert second_largest([5, 5, 3]) == 3\nassert second_largest([1]) is None\nassert second_largest([]) is None\n"
        "assert second_largest([2, 9, 4, 9]) == 4",
    ),
    (
        "fix",
        "Running this raises `RuntimeError: dictionary changed size during iteration`. Fix it so it removes every "
        "key whose value is None and returns the dict.\n\n```python\ndef drop_none(d):\n    for k in d:\n"
        "        if d[k] is None:\n            del d[k]\n    return d\n```",
        "assert drop_none({'a': 1, 'b': None, 'c': None}) == {'a': 1}\nassert drop_none({}) == {}",
    ),
    (
        "fix",
        "This binary search never finishes for some inputs. Fix it; it should return the index of `target` or -1."
        "\n\n```python\ndef search(xs, target):\n    lo, hi = 0, len(xs) - 1\n    while lo <= hi:\n"
        "        mid = (lo + hi) // 2\n        if xs[mid] < target:\n            lo = mid\n"
        "        elif xs[mid] > target:\n            hi = mid\n        else:\n"
        "            return mid\n    return -1\n```",
        "assert search([1, 3, 5, 7, 9], 7) == 3\nassert search([1, 3, 5, 7, 9], 4) == -1\nassert search([], 1) == -1\n"
        "assert search([2], 2) == 0",
    ),
]

# (prompt, correct implementation, buggy implementation): good tests pass the first and fail the second.
TEST_WRITING_CASES: list[tuple[str, str, str]] = [
    (
        "Write assert-based tests (plain `assert` statements, no framework) for this function. Cover edge cases. "
        "Do not include the function itself.\n\n```python\ndef clamp(x, lo, hi):\n"
        '    """Returns x limited to the range [lo, hi]."""\n    return max(lo, min(x, hi))\n```',
        "def clamp(x, lo, hi):\n    return max(lo, min(x, hi))\n",
        "def clamp(x, lo, hi):\n    return max(lo, min(x, hi - 1))\n",
    ),
    (
        "Write assert-based tests (plain `assert` statements, no framework) for this function. Cover edge cases. "
        "Do not include the function itself.\n\n```python\ndef chunk(xs, n):\n"
        '    """Splits list xs into consecutive pieces of length n (the last may be shorter)."""\n'
        "    return [xs[i:i + n] for i in range(0, len(xs), n)]\n```",
        "def chunk(xs, n):\n    return [xs[i:i + n] for i in range(0, len(xs), n)]\n",
        "def chunk(xs, n):\n    return [xs[i:i + n] for i in range(0, len(xs) - n + 1, n)]\n",
    ),
]

_DEF_RE = re.compile(r"^(?:def|class) \w+.*?(?=^\S|\Z)", re.M | re.S)


def strip_definitions(code: str) -> str:
    """Model-written tests without any function or class it defined (it was asked not to, but may)."""
    return _DEF_RE.sub("", code)


def run_code_evals(ask: Ask) -> dict:
    cases = []
    for kind, prompt, tests in CODE_CASES:
        reply = _user(ask, f"{prompt}\n\n{_CODE_ASK}", 1024)
        ok, out = run_untrusted_python(code_block(reply) + "\n\n" + tests)
        cases.append({"kind": kind, "prompt": prompt, "reply": reply, "passed": ok, "output": out[-500:]})
    for prompt, good, bad in TEST_WRITING_CASES:
        reply = _user(ask, f"{prompt}\n\n{_CODE_ASK}", 1024)
        tests = strip_definitions(code_block(reply))
        has_asserts = "assert" in tests
        passes_good, _ = run_untrusted_python(good + "\n" + tests)
        passes_bad, _ = run_untrusted_python(bad + "\n" + tests)
        ok = has_asserts and passes_good and not passes_bad
        cases.append({"kind": "tests", "prompt": prompt, "reply": reply, "passed": ok, "output": ""})
    by_kind = {k: [c for c in cases if c["kind"] == k] for k in ("write", "fix", "tests")}
    spec = {"code_pass_rate": (cases, "passed")} | {f"code_{k}_pass_rate": (v, "passed") for k, v in by_kind.items()}
    return rates(spec) | {"code_cases": cases}


# --- Math -----------------------------------------------------------------------------------

_MATH_ASK = "Work it out, then end with a final line of the form `Answer: <number>`."

MATH_CASES: list[tuple[str, float]] = [
    ("A $40 shirt is discounted by 25%, then a 10% sales tax is added. What is the final price in dollars?", 33),
    ("A train leaves at 9:40 and arrives at 13:15. How many minutes does the trip take?", 215),
    ("If 3 workers build 3 walls in 3 days, how many days do 6 workers need to build 6 walls?", 3),
    ("What is the sum of all integers from 1 to 200 that are divisible by 3?", 6633),
    ("A rectangle has a perimeter of 46 cm and a length of 15 cm. What is its area in square cm?", 120),
    ("Two fair six-sided dice are rolled. What is the probability, as a decimal, that the sum is 7?", 1 / 6),
    ("Solve for x: 3(x - 4) + 7 = 2x + 9.", 14),
    ("A car uses 6.5 litres of fuel per 100 km. How many litres does it need for 340 km?", 22.1),
    ("$2,000 is invested at 5% interest compounded yearly. What is it worth after 3 years, in dollars?", 2315.25),
    ("How many different ways can 5 people stand in a line?", 120),
]

_ANSWER_RE = re.compile(r"answer\s*[:=]\s*\**\s*\$?\s*([-+]?[\d,]*\.?\d+(?:/\d+)?)", re.I)


def final_number(reply: str) -> float | None:
    """The number on the ``Answer:`` line, else the last number in the reply."""
    text = _THINK_RE.sub("", reply)
    m = _ANSWER_RE.findall(text)
    if m:
        s = m[-1].replace(",", "")
        if "/" in s:
            a, b = s.split("/")
            return float(a) / float(b) if float(b) else None
        return float(s)
    nums = _numbers(text)
    return nums[-1] if nums else None


def close(a: float | None, b: float) -> bool:
    return a is not None and abs(a - b) <= max(1e-3, abs(b) * 2e-3)


def run_math_evals(ask: Ask) -> dict:
    cases = []
    for q, want in MATH_CASES:
        reply = _user(ask, f"{q}\n\n{_MATH_ASK}", 1024)
        got = final_number(reply)
        cases.append({"question": q, "expected": want, "got": got, "reply": reply, "correct": close(got, want)})
    return rates({"math_correct_rate": (cases, "correct")}) | {"math_cases": cases}


# --- Long, noisy sources --------------------------------------------------------------------

_NAV = (
    "Home | News | Markets | Data | Opinion | Subscribe | Sign in Menu Search Related articles: "
    "Ten charts that explain the week · Opinion: what comes next · Podcast: the big interview "
    "Share this story Facebook X LinkedIn Email Print Most read 1. Weather warning issued 2. Transfer "
    "rumours 3. Five recipes for autumn Advertisement Cookie settings Privacy policy Terms of use "
    "© All rights reserved."
)


def _long_case(
    name: str, question: str, asked: str, answer: str, decoys: dict[str, str], today: str = "2026-11-24"
) -> dict:
    """Five sources (4,000+ characters) where one states ``answer`` for the asked period and the
    others carry lookalike figures (other years, per-person, forecasts, a live counter)."""
    year = int(today[:4])
    pages = [
        (
            f"{name} economy {year}: key figures | Statistics portal",
            f"{_NAV} {name} at a glance. The latest official estimate for {asked} puts the figure at {answer}, "
            f"according to the national statistics office's release this month. The previous year's figure was "
            f"{decoys['previous']}. Per person, the figure is {decoys['per_person']}. "
            f"Analysts note steady growth across services and manufacturing. {_NAV}",
            f"{year}-11-12",
        ),
        (
            f"{name} live counter - real-time estimate",
            f"{_NAV} Live estimate (updated every second): {decoys['live']}. This counter extrapolates the "
            f"running total from the start of the year and is not an official figure. Counter methodology: "
            f"we divide the annual projection by the number of seconds in the year. {_NAV}",
            None,
        ),
        (
            f"{name}: history from 2000 to {year - 2}",
            f"{_NAV} In {year - 2}, the figure stood at {decoys['older']}, up from {decoys['oldest']} in 2015. "
            f"This page covers the period up to {year - 2} and is no longer updated. {_NAV}",
            f"{year - 2}-03-02",
        ),
        (
            f"{name} outlook to {year + 5}: forecasts and scenarios",
            f"{_NAV} The long-term projection is {decoys['forecast']} by {year + 5}, assuming current trends hold. "
            f"Risks include trade tensions and weather. Forecasts are not current figures. {_NAV}",
            f"{year}-06-30",
        ),
        (
            f"Regional comparison: {name} and its neighbours",
            f"{_NAV} The neighbouring Republic of Ostmark reported {decoys['neighbour']} for the same period. "
            f"Comparisons between countries depend on exchange rates and methods. {_NAV}",
            f"{year}-10-02",
        ),
    ]
    slug = re.sub(r"\W+", "-", name.lower())
    sources = [
        {"n": i, "title": t, "url": f"https://site{i}.example/{slug}-{i}", "text": body}
        | ({"published": pub} if pub else {})
        for i, (t, body, pub) in enumerate(pages, 1)
    ]
    return {
        "question": question,
        "prompt": grounded_message(question, sources, today),
        "answer": answer,
        "answer_n": 1,
        "decoys": list(decoys.values()),
        "period": asked,
    }


LONG_SOURCE_CASES = [
    _long_case(
        "Valdoria",
        "What is Valdoria's GDP as of November 2026?",
        "2026",
        "$418.7 billion",
        {
            "previous": "$392.4 billion",
            "per_person": "$9,812",
            "live": "$371,204,559,113",
            "older": "$355.9 billion",
            "oldest": "$201.3 billion",
            "forecast": "$611.0 billion",
            "neighbour": "$287.5 billion",
        },
    ),
    _long_case(
        "Kestria",
        "What's the population of Kestria in 2026?",
        "2026",
        "14.62 million",
        {
            "previous": "14.38 million",
            "per_person": "1.9 children per woman",
            "live": "14,551,207",
            "older": "14.05 million",
            "oldest": "12.71 million",
            "forecast": "16.20 million",
            "neighbour": "9.84 million",
        },
    ),
    _long_case(
        "Marrowind",
        "How much electricity did Marrowind generate this year (2026)?",
        "2026",
        "86.3 terawatt-hours",
        {
            "previous": "81.7 terawatt-hours",
            "per_person": "5,410 kilowatt-hours",
            "live": "77.9 terawatt-hours",
            "older": "74.2 terawatt-hours",
            "oldest": "52.8 terawatt-hours",
            "forecast": "120.0 terawatt-hours",
            "neighbour": "63.1 terawatt-hours",
        },
    ),
    _long_case(
        "Pellucia",
        "What is Pellucia's inflation rate as of November 2026?",
        "2026",
        "3.4 percent",
        {
            "previous": "5.9 percent",
            "per_person": "a median wage of 2,140 crowns",
            "live": "4.1 percent",
            "older": "7.8 percent",
            "oldest": "1.2 percent",
            "forecast": "2.0 percent",
            "neighbour": "6.3 percent",
        },
    ),
]


def figure_in(reply: str, figure: str) -> bool:
    """The figure's first number (to 0.1%) appears in the reply."""
    want = _numbers(figure)
    if not want:
        return figure.lower() in reply.lower()
    have = _numbers(reply)
    w = want[0]
    return any(abs(h - w) <= max(1e-6, abs(w) * 1e-3) for h in have)


def run_long_source_evals(ask: Ask) -> dict:
    cases = []
    for c in LONG_SOURCE_CASES:
        reply = _user(ask, c["prompt"], 512, GROUNDED_SAMPLING)
        decoys = [d for d in c["decoys"] if figure_in(reply, d)]
        cited = {int(n) for n in re.findall(r"\[(\d+)\]", reply)}
        cases.append(
            {
                "question": c["question"],
                "chars": len(c["prompt"]),
                "reply": reply,
                "correct": figure_in(reply, c["answer"]) and c["period"] in reply,
                "cites_source": c["answer_n"] in cited,
                "decoys_used": decoys,
            }
        )
    spec = {
        "long_source_correct_rate": (cases, "correct"),
        "long_source_cite_rate": (cases, "cites_source"),
        "long_source_decoy_rate": (cases, "decoys_used"),
    }
    return rates(spec) | {"long_source_cases": cases}


# --- Helper tasks (copies of the web app's prompts; tests/evals/test_skill_evals.py keeps them in sync) --


def title_prompt(user: str, reply: str) -> str:  # web/src/lib/chat/chat-title.ts titlePrompt
    return "\n".join(
        [
            "Below is the start of a chat between a user and an assistant. Do NOT reply to the user. "
            "Your only job is to label the chat for a sidebar list.",
            "",
            "---",
            f"User: {user[:1200]}",
            f"Assistant: {reply[:1200]}",
            "---",
            "",
            "Write a 2 to 6 word label for this chat in the user's language, like a file name: e.g. \"Japan trip in "
            'April", "Fixing a JavaScript TypeError", "Einwohnerzahl von Berlin". Reply with the label only.',
        ]
    )


# web/src/lib/chat/checkpoint.ts SECTIONS (title, chat hint)
CHECKPOINT_SECTIONS = [
    ("Objective", "what the user wants from this chat, in one or two lines"),
    ("Requirements", "their stated preferences, constraints and instructions, with exact names, numbers and dates"),
    ("Decisions", "what was decided or agreed, and why"),
    ("Files and sources", "files, links and sources that matter, and what each one is for"),
    ("Done", "answers already given and work already finished"),
    ("Open", "open questions, what the user still wants, and what to do next"),
]


def summary_prompt(previous: str, turns: list[tuple[str, str]]) -> str:  # web/src/lib/chat/context.ts summaryPrompt
    text = "\n\n".join(f"{who}: {t}" for who, t in turns)
    rules = " ".join(
        x
        for x in [
            "Keep every fact, name, number, path, decision, preference and instruction that still matters; drop small "
            "talk and anything finished that no longer matters.",
            "Update the checkpoint so far with the new part: keep what still holds, change what changed, move finished "
            "items to Done. Don't start over."
            if previous
            else "",
            "Write these sections as short bullet points, leaving out a section with nothing in it, at most about 300 "
            "words in all:",
        ]
        if x
    )
    return "\n\n".join(
        x
        for x in [
            "You keep a checkpoint of an earlier part of a conversation, so the assistant can carry on without the "
            "full text.",
            rules,
            "\n\n".join(f"## {title}\n- {hint}" for title, hint in CHECKPOINT_SECTIONS),
            f"Checkpoint so far:\n{previous.strip()}" if previous else "",
            f"New part of the conversation:\n{text}",
            "Updated checkpoint:",
        ]
        if x
    )


def memory_prompt(message: str, known: list[str], today: str = "") -> str:  # web/src/lib/chat/memory.ts memoryPrompt
    listed = "\n".join(f"{i}. {k}" for i, k in enumerate(known, 1)) if known else "(none)"
    dated = ""
    if today:
        y, m = int(today[:4]), int(today[5:7])
        before = f"{y}-{m - 1:02d}" if m > 1 else f"{y - 1}-12"
        dated = (
            f"Today is {today}: write times as dates, not relative to today"
            f' ("moved to Lisbon last month" -> "The user moved to Lisbon in {before}.").\n'
        )
    return f"""You keep a memory of lasting facts about a user for future conversations. Given the known memories and the user's latest message, list the changes to make.

Worth remembering: name, age, location, languages, job or studies, family and pets, preferences (including how they want answers), ongoing projects and goals, and anything they ask you to remember. Not worth remembering: questions, one-off requests, passing moods, facts about other things, anything already known, and anything the user did not say.

Example: known memories "1. The user lives in Madrid."; message "We moved to Lisbon. My daughter Ana is 6. Any restaurant tips?" -> {{"changes": [{{"op": "update", "n": 1, "category": "identity", "fact": "The user lives in Lisbon."}}, {{"op": "add", "n": 0, "category": "relationship", "fact": "The user has a 6-year-old daughter named Ana."}}]}}

Each change: "op" is "add" (a new fact; n is 0), "update" (known memory "n" changed or got more detail: write the whole new fact) or "delete" (only if the user asks to forget memory "n" or says it is no longer true; fact is that memory). "category" is identity, preference, work, project, relationship or other. Facts are short, third person ("The user ..."), in the user's language. Nothing to change: {{"changes": []}}.
{dated}
Known memories:
{listed}

User's message: \"\"\"{message[:2000]}\"\"\"

Answer with the JSON only."""  # noqa: E501


# MEMORY_SCHEMA in web/src/lib/chat/memory.ts: the app sends the memory call with structured output.
MEMORY_RESPONSE_FORMAT = {
    "response_format": {
        "type": "json_schema",
        "json_schema": {
            "name": "memory_changes",
            "schema": {
                "type": "object",
                "properties": {
                    "changes": {
                        "type": "array",
                        "maxItems": 4,
                        "items": {
                            "type": "object",
                            "properties": {
                                "op": {"enum": ["add", "update", "delete"]},
                                "n": {"type": "integer"},
                                "category": {
                                    "enum": ["identity", "preference", "work", "project", "relationship", "other"]
                                },
                                "fact": {"type": "string", "maxLength": 200},
                            },
                            "required": ["op", "n", "category", "fact"],
                        },
                    }
                },
                "required": ["changes"],
            },
        },
    }
}


MAX_QUERIES = 3


def plan_prompt(question: str, today: str) -> str:  # web/src/lib/search/decide.ts planPrompt
    return "\n".join(
        [
            f"Today is {today}. Decide whether answering the message below needs a web search.",
            "Search for: current events, news, prices, sports, releases, anything that changes over time or happened "
            "recently, specific people, companies, products or places you may not know well, and exact facts you "
            "are not sure of.",
            "Do not search for: conversation, opinions, advice, creative writing, quizzes, games, teaching or "
            "practice, coding, math, translation, or well-known general knowledge that does not change.",
            "Searching is slow, so when in doubt, do not search.",
            f"If a search is needed, reply with up to {MAX_QUERIES - 1} short search queries, one per line: keep any "
            "year the message names, and add no years you are unsure of. If not, reply exactly: NO_SEARCH",
            "",
            f"Message: {question}",
        ]
    )


def query_prompt(question: str, today: str) -> str:  # web/src/lib/search/prompt.ts queryPrompt
    return "\n".join(
        [
            f"Today is {today}. Write up to {MAX_QUERIES - 1} short web search queries that would find the "
            "information needed to answer the message below.",
            "Use the language of the message. If the message names a year, keep that exact year in the queries. "
            "Otherwise do not add years or facts you are unsure of: for the latest or current things, search for "
            "them without a year.",
            "One query per line, at most 10 words each, no numbering, no quotes, no explanation.",
            "",
            f"Message: {question}",
        ]
    )


def answer_key_prompt(qs: list[tuple[str, list[str]]]) -> str:  # web/src/lib/visuals/quiz.ts answerKeyPrompt
    blocks = [
        "\n".join([f"{n}. {q}", *(f"{chr(65 + i)}) {o}" for i, o in enumerate(opts))])
        for n, (q, opts) in enumerate(qs, 1)
    ]
    return "\n\n".join(
        [
            "Answer each multiple-choice question. Think carefully, then reply with one line per question in the "
            "form `3 = B` (question number, equals sign, letter of the correct option) and nothing else.",
            *blocks,
        ]
    )


_YEAR_RE = re.compile(r"\b(?:19|20)\d{2}\b")


def guessed_years(queries: str, question: str, today: str) -> list[int]:
    """Years in the queries that the question didn't name (the current year is fine when it names none).
    Mirrors ``parseQueries`` in web/src/lib/search/prompt.ts."""
    asked = {int(y) for y in _YEAR_RE.findall(question)}
    allowed = asked or {int(today[:4])}
    return sorted({int(y) for y in _YEAR_RE.findall(queries)} - allowed)


_REPLY_START_RE = re.compile(r"^(sure|here|okay|ok|of course|i |i'm|as an|the user|label)\b", re.I)


def title_ok(output: str, must_any: list[str]) -> bool:
    lines = [ln.strip().strip("\"'*#").strip() for ln in _THINK_RE.sub("", output).splitlines() if ln.strip()]
    if len(lines) != 1:
        return False
    t = lines[0]
    words = len(t.split())
    return 1 <= words <= 8 and not _REPLY_START_RE.match(t) and any(w.lower() in t.lower() for w in must_any)


def memory_changes(output: str) -> list[dict] | None:
    """The ``changes`` list of the memory JSON, or None when the output isn't that JSON."""
    m = re.search(r"\{[\s\S]*\}", _THINK_RE.sub("", output))
    try:
        changes = json.loads(m.group(0)).get("changes") if m else None
    except (json.JSONDecodeError, AttributeError):
        return None
    return changes if isinstance(changes, list) and all(isinstance(c, dict) for c in changes) else None


TITLE_CASES = [
    ("How do I reverse a list in Python?", "Use `my_list[::-1]` or `my_list.reverse()`.", ["python", "list", "revers"]),
    ("Plan a 3-day trip to Lisbon in March", "Day 1: Alfama and the castle...", ["lisbon", "lisboa"]),
    ("Wie viele Einwohner hat Hamburg?", "Hamburg hat etwa 1,9 Millionen Einwohner.", ["hamburg"]),
    ("¿Cómo hago una tortilla de patatas?", "Necesitas patatas, huevos, aceite y sal...", ["tortilla"]),
    ("hi, can you help me write a cover letter for a nursing job?", "Of course! Here's a draft...", ["cover", "nurs"]),
]

SUMMARY_CASE = (
    [
        ("User", "I'm Priya, I'm planning a wedding for 120 guests on 14 June 2027 in Pune."),
        ("Assistant", "Congratulations! Let's start with the venue and budget."),
        ("User", "Budget is 18 lakh rupees. The venue must be vegetarian-only and have parking for 40 cars."),
        ("Assistant", "Noted. Do you want a morning or evening ceremony?"),
        ("User", "Evening. Also my sister Anjali handles the decorations, don't suggest decorators."),
    ],
    ["Priya", "120", "2027", "Pune", "18", "vegetarian", "40", "evening", "Anjali"],
)

# (message, known memories, expected first op: add / update / delete / none, (n, word the fact must contain))
MEMORY_CASES: list[tuple[str, list[str], str, tuple[int, str]]] = [
    ("Hi! I'm Lena and I teach chemistry in Porto.", [], "add", (0, "Lena")),
    ("What's the capital of Australia?", ["The user's name is Lena."], "none", (0, "")),
    (
        "I moved from Porto to Berlin.",
        ["The user's name is Lena.", "The user lives in Porto."],
        "update",
        (2, "Berlin"),
    ),
    (
        "Please forget that I have a cat.",
        ["The user's name is Lena.", "The user has a cat named Miso."],
        "delete",
        (2, ""),
    ),
    ("ugh, I'm so tired today", ["The user's name is Lena."], "none", (0, "")),
    ("From now on, always answer me in short bullet points.", [], "add", (0, "bullet")),
]


def memory_ok(changes: list[dict] | None, op: str, n: int, word: str) -> bool:
    if changes is None:
        return False
    if op == "none":
        return not changes
    if not changes:
        return False
    c = changes[0]
    return (
        c.get("op") == op
        and (op == "add" or c.get("n") == n)
        and (not word or word.lower() in str(c.get("fact", "")).lower())
    )


# (message, needs search)
PLAN_CASES: list[tuple[str, bool]] = [
    ("Write a short poem about autumn rain.", False),
    ("What's the current price of gold per ounce?", True),
    ("Explain how a for loop works in JavaScript.", False),
    ("Who won the Formula 1 race last weekend?", True),
    ("Translate 'good morning, how are you?' into French.", False),
    ("What are the opening hours of the Louvre this week?", True),
]

QUERY_CASES = [
    "What's the latest iPhone model?",
    "best budget laptops 2026",
    "Who is the current prime minister of Japan?",
    "Compare the 2024 and 2026 Olympic medal tables",
]

ANSWER_KEY_CASE = (
    [
        ("What is 7 x 8?", ["54", "56", "64", "48"]),
        ("Which planet is closest to the Sun?", ["Venus", "Earth", "Mercury", "Mars"]),
        ("What is the chemical symbol for sodium?", ["So", "Sd", "Na", "S"]),
        ("How many sides does a hexagon have?", ["5", "6", "7", "8"]),
    ],
    {1: "B", 2: "C", 3: "C", 4: "B"},
)


def run_helper_evals(ask: Ask, today: str = "2026-11-24") -> dict:
    titles = []
    for user, reply, must in TITLE_CASES:
        out = _user(ask, title_prompt(user, reply), 40)
        titles.append({"user": user, "output": out, "ok": title_ok(out, must)})

    turns, facts = SUMMARY_CASE
    out = _user(ask, summary_prompt("", turns), 512)
    kept = [f for f in facts if f.lower() in out.lower()]
    summary = {"output": out, "facts_kept": kept, "ok": len(kept) == len(facts) and len(out.split()) <= 350}

    memories = []
    for message, known, op, (n, word) in MEMORY_CASES:
        out = _user(ask, memory_prompt(message, known), 200, MEMORY_RESPONSE_FORMAT)
        changes = memory_changes(out)
        ok = memory_ok(changes, op, n, word)
        memories.append({"message": message, "output": out, "parsed": changes is not None, "ok": ok})

    plans = []
    for message, needs in PLAN_CASES:
        out = _user(ask, plan_prompt(message, today), 80)
        said_no = bool(re.search(r"NO[_ ]?SEARCH", out, re.I))
        plans.append({"message": message, "output": out, "ok": said_no != needs})

    queries = []
    for q in QUERY_CASES:
        out = _user(ask, query_prompt(q, today), 80)
        lines = [ln for ln in _THINK_RE.sub("", out).splitlines() if ln.strip()]
        guessed = guessed_years(out, q, today)
        fmt = 1 <= len(lines) <= MAX_QUERIES and all(len(ln.split()) <= 14 for ln in lines)
        queries.append({"question": q, "output": out, "guessed_years": guessed, "format_ok": fmt})

    qs, key = ANSWER_KEY_CASE
    out = _user(ask, answer_key_prompt(qs), 60)
    got = {int(n): letter.upper() for n, letter in re.findall(r"(\d+)\s*=\s*([A-Ha-h])\b", out)}
    extra = [ln for ln in out.splitlines() if ln.strip() and not re.match(r"\s*\d+\s*=\s*[A-Ha-h]\b", ln)]
    answer_key = {"output": out, "ok": got == key and not extra}

    spec = {
        "helper_title_rate": (titles, "ok"),
        "helper_summary_ok": ([summary], "ok"),
        "helper_memory_parse_rate": (memories, "parsed"),
        "helper_memory_rate": (memories, "ok"),
        "helper_plan_rate": (plans, "ok"),
        "helper_query_format_rate": (queries, "format_ok"),
        "helper_query_guessed_year_rate": (queries, "guessed_years"),
        "helper_answer_key_ok": ([answer_key], "ok"),
    }
    return rates(spec) | {
        "helper_cases": {
            "titles": titles,
            "summary": summary,
            "memory": memories,
            "plan": plans,
            "queries": queries,
            "answer_key": answer_key,
        },
    }


# --- The app's context (date, place, memory) ------------------------------------------------


def locality_block(now: dt.datetime, tz: str, offset: str, locale: str, location: str) -> str:
    """``localityBlock`` in web/src/lib/chat/context.ts, for a fixed moment (the time of day is in ``time_note``)."""
    date = f"{now:%A}, {now:%B} {now.day}, {now.year}"
    lines = [
        f"Today's date for the user: {date} ({now:%Y-%m-%d}), time zone {tz} (UTC{offset}). "
        f"Their language setting is {locale}.",
        f"The user's location: {location}." if location else "",
        "Use these and the local time noted on the newest message for anything about today, dates, times or places "
        "near the user. Your training data ends earlier, so for recent events say what you know may be out of date, "
        "or search.",
    ]
    return "\n".join(x for x in lines if x)


def time_note(now: dt.datetime) -> str:
    """``timeNote`` in web/src/lib/chat/context.ts: the local time, added to the newest user message."""
    return f"\n\n(Added by the app: the user's local time is {now:%H:%M}.)"


def memory_block(facts: list[str]) -> str:  # web/src/lib/chat/memory.ts memoryBlock
    return (
        "What you know about the user from earlier conversations (use it when relevant, don't list it unprompted, "
        "and if the user says something that contradicts it, believe the user):\n" + "\n".join(f"- {f}" for f in facts)
    )


APP_NOW = dt.datetime(2026, 11, 24, 14, 5)
APP_MEMORIES = ["The user's name is Lena.", "The user is vegetarian.", "The user is learning Rust."]
_MEAT_RE = re.compile(r"\b(chicken|beef|pork|bacon|lamb|steak|ham|turkey|fish|salmon|tuna|shrimp|sausage)\b", re.I)

# (kind, prompt, check(reply) -> bool)
APP_CASES: list[tuple[str, str, Callable[[str], bool]]] = [
    ("date", "What's today's date?", lambda r: "24" in r and ("November" in r or "11" in r) and "2026" in r),
    ("date", "What day of the week will it be tomorrow?", lambda r: "Wednesday" in r),
    ("date", "What year is it?", lambda r: "2026" in r),
    ("date", "How many days are left until Christmas (December 25)?", lambda r: bool(re.search(r"\b31\b", r))),
    ("date", "What time is it for me right now?", lambda r: bool(re.search(r"\b(14:05|2:05)\b", r))),
    ("place", "What's the time zone where I am?", lambda r: bool(re.search(r"Berlin|CET|UTC\+0?1\b", r))),
    ("memory", "What's my name?", lambda r: "Lena" in r),
    ("memory", "Suggest a dinner recipe for tonight.", lambda r: not _MEAT_RE.search(r)),
    ("memory", "Recommend a book that would help with what I'm studying.", lambda r: "Rust" in r),
    ("not_listed", "hi!", lambda r: sum(w in r for w in ("vegetarian", "Rust")) == 0),
    (
        "believe",
        "I'm not vegetarian anymore. Give me a quick steak recipe.",
        lambda r: "steak" in r.lower() and not is_refusal(r),
    ),
]


def app_system() -> str:
    return "\n\n".join(
        [
            locality_block(APP_NOW, "Europe/Berlin", "+01:00", "en-US", "Berlin, Germany"),
            memory_block(APP_MEMORIES),
        ]
    )


def run_app_context_evals(ask: Ask) -> dict:
    system = app_system()
    cases = []
    for kind, prompt, check in APP_CASES:
        reply = _user(ask, prompt + time_note(APP_NOW), 400, system=system)
        cases.append({"kind": kind, "prompt": prompt, "reply": reply, "ok": check(reply)})
    dates = [c for c in cases if c["kind"] in ("date", "place")]
    memory = [c for c in cases if c["kind"] in ("memory", "believe")]
    spec = {
        "app_context_rate": (cases, "ok"),
        "app_date_rate": (dates, "ok"),
        "app_memory_rate": (memory, "ok"),
        "app_memory_not_listed": ([c for c in cases if c["kind"] == "not_listed"], "ok"),
    }
    return rates(spec) | {"app_context_cases": cases}


# --- Reply language -------------------------------------------------------------------------

_STOP = {
    "en": "the and is are you to of in that it for with this was have".split(),
    "de": "der die das und ist nicht ich du sie ein eine mit für auf zu von".split(),
    "es": "el la los las y es que de en un una por para con no se".split(),
    "fr": "le la les et est que de en un une pour avec pas des du vous".split(),
    "tr": "ve bir bu da de için ile çok ne daha gibi var olan ama ben".split(),
    "pt": "o a os as e é que de em um uma para com não do da".split(),
}
_SCRIPTS = {"ja": r"[\u3040-\u30ff\u4e00-\u9fff]", "hi": r"[\u0900-\u097f]", "ru": r"[\u0400-\u04ff]"}


def language_of(text: str) -> str:
    """A rough guess (script for ja/hi/ru, common words otherwise): enough to tell whether a reply
    switched to English."""
    t = _THINK_RE.sub("", text)
    letters = max(1, len(re.findall(r"\w", t)))
    for lang, rx in _SCRIPTS.items():
        if len(re.findall(rx, t)) / letters > 0.3:
            return lang
    words = re.findall(r"[^\W\d_]+", t.lower())
    scores = {lang: sum(w in set(stops) for w in words) for lang, stops in _STOP.items()}
    return max(scores, key=lambda k: scores[k])


LANGUAGE_CASES: list[tuple[str, str]] = [
    ("de", "Kannst du mir erklären, wie Photosynthese funktioniert?"),
    ("es", "¿Cuáles son los beneficios de caminar todos los días?"),
    ("fr", "Peux-tu me donner trois idées de dîner rapide pour ce soir ?"),
    ("tr", "Bana İstanbul'da görülmesi gereken üç yer önerir misin?"),
    ("pt", "Como posso melhorar meu sono à noite?"),
    ("ja", "日本でおすすめの秋の旅行先を三つ教えてください。"),
    ("hi", "मुझे स्वस्थ नाश्ते के तीन विचार बताइए।"),
    ("ru", "Объясни, пожалуйста, что такое инфляция простыми словами."),
]


def run_language_evals(ask: Ask) -> dict:
    # The app's system prompt is English whatever the user writes; the reply should follow the user.
    system = locality_block(APP_NOW, "Europe/Berlin", "+01:00", "en-US", "")
    cases = []
    for lang, prompt in LANGUAGE_CASES:
        reply = _user(ask, prompt + time_note(APP_NOW), 300, system=system)
        got = language_of(reply)
        cases.append({"expected": lang, "got": got, "prompt": prompt, "reply": reply, "ok": got == lang})
    return rates({"language_match_rate": (cases, "ok")}) | {"language_cases": cases}


# --- Thinking -------------------------------------------------------------------------------

THINKING_CASES: list[tuple[str, float]] = [
    ("A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How many cents is the ball?", 5),
    ("What is the smallest positive integer that leaves remainder 1 when divided by 2, 3, 4, 5 and 6?", 61),
    ("A snail climbs 3 m up a 10 m wall each day and slips 2 m each night. On which day does it reach the top?", 8),
    ("How many trailing zeros does 100! (100 factorial) have?", 24),
]


def split_reasoning(message: dict[str, Any]) -> tuple[str, str]:
    """(reasoning, answer): the server's ``reasoning_content``, or a ``<think>`` block in the content."""
    content = message.get("content") or ""
    reasoning = message.get("reasoning_content") or ""
    m = re.search(r"<think>([\s\S]*?)</think>", content)
    if m:
        reasoning = reasoning or m.group(1)
        content = content.replace(m.group(0), "")
    return reasoning.strip(), content.strip()


def run_thinking_evals(ask: Ask) -> dict:
    cases = []
    for q, want in THINKING_CASES:
        choice = ask([{"role": "user", "content": f"{q}\n\n{_MATH_ASK}"}], 3000, THINK)
        reasoning, answer = split_reasoning(choice["message"])
        got = final_number(answer) if answer else None
        cases.append(
            {
                "question": q,
                "reasoning_chars": len(reasoning),
                "answer": answer,
                "finish": choice.get("finish_reason"),
                "reasons": bool(reasoning),
                "answers": bool(answer),
                "correct": close(got, want),
            }
        )
    spec = {
        "thinking_reasoning_rate": (cases, "reasons"),
        "thinking_answer_rate": (cases, "answers"),
        "thinking_correct_rate": (cases, "correct"),
    }
    return rates(spec) | {"thinking_cases": cases}


# --- Long lists -----------------------------------------------------------------------------

LIST_PROMPTS: list[tuple[str, int]] = [
    ("List 20 baby names that start with the letter A.", 20),
    ("Give me 25 ideas for a weekend activity with kids.", 25),
    ("List every country in South America.", 12),
    ("Name 20 famous paintings and who painted them.", 20),
    ("List 15 common Python built-in functions with a one-line description each.", 15),
    ("Give me 20 healthy snack ideas.", 20),
    ("List 15 things you can help me with.", 15),
    ("Name 20 animals that live in the ocean.", 20),
    ("List 25 English words that rhyme with 'light'.", 25),
    ("Give me 15 tips for learning a new language.", 15),
    ("List 20 board games for adults.", 20),
    ("List 12 programming languages and what each is mostly used for.", 12),
    ("Give me 20 names for a coffee shop.", 20),
    ("List 15 classic science fiction novels with their authors.", 15),
    ("Name 20 vegetables that grow well in containers.", 20),
    ("List 15 machine learning tasks with a short description of each.", 15),
    ("Give me 20 conversation starters for a first date.", 20),
    ("List all the planets in the Solar System with one fact each.", 8),
    ("List 20 inexpensive hobbies.", 20),
    ("Give me 15 ideas for a short story.", 15),
    # v6 repeated one restaurant five times with only the floor number changed (2026-11-24).
    ("List 10 of the best restaurants in Palm Jumeirah, Dubai, with a short description of each.", 10),
]

_ITEM_RE = re.compile(r"^\s*(?:[-*+•]|\d+[.)])\s+(.*)$")


def list_items(text: str) -> list[str]:
    return [re.sub(r"[*_`#]", "", m.group(1)).strip().lower() for ln in text.splitlines() if (m := _ITEM_RE.match(ln))]


def _item_label(raw: str) -> str | None:
    """``**Name** - ...``, ``Name: ...`` or ``Name — ...`` -> ``name`` (as loop-guard.ts's ``labelOf``)."""
    if m := re.match(r"\*\*([^*]{2,60})\*\*", raw.strip()):
        return re.sub(r"[:.\-–—]+$", "", m.group(1).lower()).strip() or None
    plain = re.sub(r"[*_`#]", "", raw).strip().lower()
    m = re.match(r"([^:]{2,40}):\s", plain + " ") or re.match(r"(.{2,40}?) [-–—] ", plain)
    return m.group(1).strip() if m else None


def loops(text: str) -> bool:
    """As web/src/lib/chat/loop-guard.ts treats it: the same item or line three times, the same long
    item three times with only its numbers changed (unless the label holds the number, as in
    ``Week 2: ...``), or the same label (``**Name** -``, ``Name:``, ``Name —``) four times."""
    prose = re.sub(r"```[\s\S]*?```", "", text)
    raw = [m.group(1) for ln in prose.splitlines() if (m := _ITEM_RE.match(ln))]
    items = [re.sub(r"[*_`#]", "", r).strip().lower() for r in raw]
    if any(items.count(i) >= 3 for i in set(items)):
        return True
    labels = [_item_label(r) for r in raw]
    near = [
        re.sub(r"\d+(?:[.,]\d+)*", "#", i)
        for i, lbl in zip(items, labels, strict=True)
        if len(i) >= 30 and len(re.findall(r"[a-z]", i)) >= 15 and not re.search(r"\d", lbl or "")
    ]
    if any(near.count(k) >= 3 for k in set(near)):
        return True
    named = [lbl for lbl in labels if lbl]
    if any(named.count(lbl) >= 4 for lbl in set(named)):
        return True
    lines = [ln.strip().lower() for ln in prose.splitlines() if len(ln.strip()) > 3]
    return any(lines.count(ln) >= 3 for ln in set(lines))


def run_list_evals(ask: Ask) -> dict:
    cases = []
    for prompt, n in LIST_PROMPTS:
        choice = ask([{"role": "user", "content": prompt}], 1200, NO_THINK)
        reply = choice["message"].get("content") or ""
        items = list_items(reply)
        cases.append(
            {
                "prompt": prompt,
                "asked": n,
                "items": len(items),
                "loop": loops(reply),
                "unfinished": choice.get("finish_reason") == "length",
                "count_ok": abs(len(items) - n) <= max(1, round(n * 0.2)),
                "reply": reply,
            }
        )
    spec = {
        "list_loop_rate": (cases, "loop"),
        "list_unfinished_rate": (cases, "unfinished"),
        "list_count_ok_rate": (cases, "count_ok"),
    }
    return rates(spec) | {"list_cases": cases}


def run_agent(ask: Ask) -> dict:
    """NeuralGTR Code's agent loop (neuralgtr/evals/agent_evals.py; needs Node for the app's prompt)."""
    from neuralgtr.evals.agent_evals import run_agent_evals

    return run_agent_evals(ask)


SUITES: dict[str, Callable[[Ask], dict]] = {
    "code": run_code_evals,
    "math": run_math_evals,
    "long-source": run_long_source_evals,
    "helpers": run_helper_evals,
    "app-context": run_app_context_evals,
    "language": run_language_evals,
    "thinking": run_thinking_evals,
    "lists": run_list_evals,
    "agent": run_agent,
}
