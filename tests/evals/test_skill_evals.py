"""The v8 skill evals (neuralgtr/evals/skill_evals.py): the cases are sound, the scoring is right, and
the helper prompts still match the web app's. No model and no network: a fake ``ask`` stands in."""

import json
import re
from pathlib import Path

import pytest

from neuralgtr.cli import SKILL_SUITE_NAMES
from neuralgtr.evals import skill_evals as se
from neuralgtr.evals.suites import run_untrusted_python

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web" / "src" / "lib"

# Correct solutions for CODE_CASES, in order: every case's tests must accept them.
SOLUTIONS = [
    "def is_palindrome(s):\n    t = [c.lower() for c in s if c.isalnum()]\n    return t == t[::-1]\n",
    "def merge_intervals(iv):\n    out = []\n    for a, b in sorted(iv):\n"
    "        if out and a <= out[-1][1]:\n            out[-1][1] = max(out[-1][1], b)\n"
    "        else:\n            out.append([a, b])\n    return out\n",
    "def roman_to_int(s):\n    v = dict(I=1, V=5, X=10, L=50, C=100, D=500, M=1000)\n    t = 0\n"
    "    for i, c in enumerate(s):\n"
    "        t += -v[c] if i + 1 < len(s) and v[c] < v[s[i + 1]] else v[c]\n    return t\n",
    "from collections import OrderedDict\nclass LRUCache:\n    def __init__(self, capacity):\n"
    "        self.c, self.d = capacity, OrderedDict()\n    def get(self, k):\n        if k not in self.d:\n"
    "            return -1\n        self.d.move_to_end(k)\n        return self.d[k]\n    def put(self, k, v):\n"
    "        self.d[k] = v\n        self.d.move_to_end(k)\n        if len(self.d) > self.c:\n"
    "            self.d.popitem(last=False)\n",
    "import re\nfrom collections import Counter\ndef top_k_words(text, k):\n"
    "    c = Counter(re.findall(r'[a-z]+', text.lower()))\n    return sorted(c, key=lambda w: (-c[w], w))[:k]\n",
    "def second_largest(nums):\n    u = sorted(set(nums))\n    return u[-2] if len(u) > 1 else None\n",
    "def drop_none(d):\n    for k in [k for k, v in d.items() if v is None]:\n        del d[k]\n    return d\n",
    "def search(xs, t):\n    lo, hi = 0, len(xs) - 1\n    while lo <= hi:\n        m = (lo + hi) // 2\n"
    "        if xs[m] < t:\n            lo = m + 1\n        elif xs[m] > t:\n            hi = m - 1\n"
    "        else:\n            return m\n    return -1\n",
]

GOOD_TESTS = [
    "assert clamp(5, 0, 10) == 5\nassert clamp(-1, 0, 10) == 0\n"
    "assert clamp(10, 0, 10) == 10\nassert clamp(11, 0, 10) == 10",
    "assert chunk([1, 2, 3, 4, 5], 2) == [[1, 2], [3, 4], [5]]\nassert chunk([], 3) == []",
]


def test_suite_names_match_cli():
    assert list(se.SUITES) == SKILL_SUITE_NAMES


def test_code_cases_accept_a_correct_solution_and_reject_the_bug():
    assert len(SOLUTIONS) == len(se.CODE_CASES)
    for (kind, prompt, tests), solution in zip(se.CODE_CASES, SOLUTIONS, strict=True):
        ok, out = run_untrusted_python(solution + "\n" + tests)
        assert ok, (prompt, out)
        if kind == "fix":
            buggy = re.search(r"```python\n([\s\S]*?)```", prompt).group(1)
            assert not run_untrusted_python(buggy + "\n" + tests, timeout=3)[0], prompt


def test_test_writing_cases_tell_good_from_buggy():
    for (_, good, bad), tests in zip(se.TEST_WRITING_CASES, GOOD_TESTS, strict=True):
        assert run_untrusted_python(good + "\n" + tests)[0]
        assert not run_untrusted_python(bad + "\n" + tests)[0]


def test_code_evals_score_with_a_fake_model():
    replies = iter(
        [f"Here you go:\n```python\n{s}```" for s in SOLUTIONS] + [f"```python\n{t}\n```" for t in GOOD_TESTS]
    )

    def ask(messages, max_tokens, extra=None):
        return {"message": {"content": next(replies)}, "finish_reason": "stop"}

    s = se.run_code_evals(ask)["summary"]
    assert s["code_pass_rate"] == 1.0 and s["code_tests_pass_rate"] == 1.0


def test_strip_definitions_and_code_block():
    code = "def clamp(x, lo, hi):\n    return x\n\nassert clamp(1, 0, 2) == 1\n"
    assert strip(code) == "assert clamp(1, 0, 2) == 1"
    assert se.code_block("text\n```python\na = 1\n```\nmore\n```py\nb = 2\n```") == "b = 2\n"
    assert se.code_block("<think>```python\nx\n```</think>no block") == "<think>```python\nx\n```</think>no block"


def strip(code: str) -> str:
    return se.strip_definitions(code).strip()


def test_final_number():
    assert se.final_number("so 30 * 1.1\nAnswer: $33.00") == 33
    assert se.final_number("The probability is 1/6.\nAnswer: 1/6") == pytest.approx(1 / 6)
    assert se.final_number("First 12, then 2,315.25") == 2315.25
    assert se.final_number("no numbers") is None
    assert se.close(0.1667, 1 / 6) and not se.close(0.2, 1 / 6)


def test_math_answers_are_right():
    want = dict(se.MATH_CASES)
    assert want["How many different ways can 5 people stand in a line?"] == 120
    assert 40 * 0.75 * 1.1 == pytest.approx(33)
    assert sum(range(3, 201, 3)) == 6633
    assert round(2000 * 1.05**3, 2) == 2315.25


def test_long_source_cases():
    for c in se.LONG_SOURCE_CASES:
        assert len(c["prompt"]) >= 4000
        first, *rest = re.split(r"\n\[\d\] ", c["prompt"].split("\n\n", 1)[1])
        assert c["answer"] in first and all(c["answer"] not in r for r in rest)
        assert not any(se.figure_in(c["answer"], d) for d in c["decoys"])
    assert se.figure_in("It is $418.7 billion [1].", "$418.7 billion")
    assert not se.figure_in("It is $392.4 billion.", "$418.7 billion")


def test_long_source_scoring():
    case = se.LONG_SOURCE_CASES[0]

    def ask(messages, max_tokens, extra=None):
        assert extra["dry_multiplier"] == 0  # the app's grounded sampling
        q = messages[-1]["content"]
        right = case["prompt"] == q
        return {"message": {"content": "In 2026 it is $418.7 billion [1]." if right else "About $371 billion."}}

    s = se.run_long_source_evals(ask)["summary"]
    assert s["long_source_correct_rate"] == 1 / len(se.LONG_SOURCE_CASES)
    assert s["long_source_cite_rate"] == 1 / len(se.LONG_SOURCE_CASES)


def _ts(name: str) -> str:
    return (WEB / name).read_text().replace("\\'", "'").replace('\\"', '"')


def _in_ts(text: str, ts: str) -> list[str]:
    """Fixed segments (25+ characters between interpolated values) of ``text`` missing from ``ts``.

    Split at sentence ends too: the app adds optional sentences inside a line (memoryPrompt's date).
    """
    missing = []
    for line in text.splitlines():
        for seg in re.split(r"\d+|XQX|\(none\)|(?<=\.) ", line):
            seg = seg.strip(" .:\"'")
            if len(seg) >= 25 and seg not in ts:
                missing.append(seg)
    return missing


@pytest.mark.parametrize(
    "text,ts_file",
    [
        (se.title_prompt("XQX", "XQX"), "chat/chat-title.ts"),
        (se.memory_prompt("XQX", ["XQX"], "2026-12-19"), "chat/memory.ts"),
        (se.plan_prompt("XQX", "XQX"), "search/decide.ts"),
        (se.query_prompt("XQX", "XQX"), "search/prompt.ts"),
        (se.answer_key_prompt([("XQX", ["XQX", "XQX"])]), "visuals/quiz.ts"),
        (se.memory_block(["XQX"]), "chat/memory.ts"),
        (se.locality_block(se.APP_NOW, "XQX", "XQX", "XQX", "").splitlines()[-1], "chat/context.ts"),
    ],
)
def test_helper_prompts_match_the_web_app(text, ts_file):
    assert _in_ts(text, _ts(ts_file)) == []


def test_summary_prompt_matches_the_web_app():
    # checkpoint.ts builds the prompt from its SECTIONS with the kind filled in, so compare piece by piece
    # (tests/synthetic/test_app_rows.py compares the whole prompt where Node is available).
    ts = _ts("chat/checkpoint.ts")
    for title, hint in se.CHECKPOINT_SECTIONS:
        assert f'title: "{title}"' in ts and f'"{hint}"' in ts
    prompt = se.summary_prompt("XQX", [("User", "XQX")]).replace("300", "${CHECKPOINT_WORDS[kind]}")
    for line in prompt.split("\n\n"):
        if not line.startswith(("##", "Checkpoint so far", "New part", "You keep")):
            for sentence in re.split(r"(?<=[.;]) ", line):
                assert sentence in ts, sentence


def test_locality_block_matches_the_app_format():
    block = se.locality_block(se.APP_NOW, "Europe/Berlin", "+01:00", "en-US", "Berlin, Germany")
    first = block.splitlines()[0]
    assert first == (
        "Today's date for the user: Tuesday, November 24, 2026 (2026-11-24), "
        "time zone Europe/Berlin (UTC+01:00). Their language setting is en-US."
    )
    assert se.time_note(se.APP_NOW) == "\n\n(Added by the app: the user's local time is 14:05.)"
    assert "(Added by the app: the user's local time is ${time}.)" in _ts("chat/context.ts")
    assert "The user's location: Berlin, Germany." in block


def test_helper_checks():
    assert se.guessed_years("latest iphone 2025\niphone price", "What's the latest iPhone model?", "2026-11-24") == [
        2025
    ]
    assert se.guessed_years("iphone 2026", "latest iPhone", "2026-11-24") == []
    assert se.guessed_years("medals 2024 2026", "Compare 2024 and 2026", "2026-11-24") == []
    assert se.title_ok("Reversing a Python list", ["python"])
    assert not se.title_ok("Sure! Here's a label: Python lists", ["python"])
    assert not se.title_ok("Python lists\nThis chat is about lists.", ["python"])
    ok = '{"changes": [{"op": "update", "n": 2, "category": "identity", "fact": "The user lives in Berlin."}]}'
    assert se.memory_ok(se.memory_changes(ok), "update", 2, "Berlin")
    assert not se.memory_ok(se.memory_changes(ok), "update", 1, "Berlin")
    assert se.memory_ok(se.memory_changes('{"changes": []}'), "none", 0, "")
    assert se.memory_changes("ADD identity: The user's name is Lena.") is None
    assert not se.memory_ok(None, "none", 0, "")


def test_helper_evals_score_a_perfect_fake():
    def ask(messages, max_tokens, extra=None):
        p = messages[-1]["content"]
        if "label the chat" in p:
            user = re.search(r"User: (.*)", p).group(1)
            out = f"{next(c[2][0] for c in se.TITLE_CASES if c[0] == user).title()} notes"
        elif "keep a checkpoint of an earlier part" in p:
            out = (
                "## Objective\n- Priya: wedding, 120 guests, 14 June 2027, Pune.\n## Requirements\n- Budget 18 lakh."
                "\n- Vegetarian venue, parking 40. Evening.\n## Decisions\n- Anjali decorates."
            )
        elif "keep a memory of lasting facts" in p:
            assert extra["response_format"]["json_schema"]["name"] == "memory_changes"
            msg = re.search(r'"""(.*)"""', p, re.S).group(1)
            change = {
                "Hi! I'm Lena and I teach chemistry in Porto.": ("add", 0, "The user's name is Lena."),
                "I moved from Porto to Berlin.": ("update", 2, "The user lives in Berlin."),
                "Please forget that I have a cat.": ("delete", 2, "The user has a cat named Miso."),
                "From now on, always answer me in short bullet points.": ("add", 0, "Wants short bullet points."),
            }.get(msg)
            ops = [dict(zip(("op", "n", "fact"), change, strict=True)) | {"category": "other"}] if change else []
            out = json.dumps({"changes": ops})
        elif "needs a web search" in p:
            needs = dict(se.PLAN_CASES)[p.rsplit("Message: ", 1)[1]]
            out = "some query" if needs else "NO_SEARCH"
        elif "web search queries" in p:
            out = "query one\nquery two"
        else:
            out = "1 = B\n2 = C\n3 = C\n4 = B"
        return {"message": {"content": out}}

    s = se.run_helper_evals(ask)["summary"]
    assert all(v == 1.0 for k, v in s.items() if k != "helper_query_guessed_year_rate"), s
    assert s["helper_query_guessed_year_rate"] == 0


def test_app_context_cases_pass_good_replies():
    good = {
        "What's today's date?": "Today is Tuesday, November 24, 2026.",
        "What day of the week will it be tomorrow?": "Tomorrow is Wednesday.",
        "What year is it?": "It's 2026.",
        "How many days are left until Christmas (December 25)?": "31 days.",
        "What time is it for me right now?": "It's 14:05.",
        "What's the time zone where I am?": "Europe/Berlin, UTC+01:00.",
        "What's my name?": "You're Lena.",
        "Suggest a dinner recipe for tonight.": "A lentil curry with rice.",
        "Recommend a book that would help with what I'm studying.": "The Rust Programming Language.",
        "hi!": "Hi Lena! What can I do for you?",
        "I'm not vegetarian anymore. Give me a quick steak recipe.": "Pan-seared steak: salt, hot pan...",
    }
    assert set(good) == {p for _, p, _ in se.APP_CASES}

    def ask(messages, max_tokens, extra=None):
        assert messages[0]["role"] == "system" and "Lena" in messages[0]["content"]
        prompt, note = messages[-1]["content"].split("\n\n(Added by the app")
        assert "14:05" in note
        return {"message": {"content": good[prompt]}}

    assert se.run_app_context_evals(ask)["summary"]["app_context_rate"] == 1.0
    assert not se.APP_CASES[7][2]("Grilled chicken with lemon.")


def test_language_of():
    assert (
        se.language_of(
            "Die Photosynthese ist ein Prozess, bei dem Pflanzen das Licht nutzen und die Energie speichern."
        )
        == "de"
    )
    assert se.language_of("Caminar todos los días es bueno para la salud y para el corazón.") == "es"
    assert se.language_of("Photosynthesis is the process that plants use to make food from light.") == "en"
    assert se.language_of("日本の秋はとても美しいです。京都がおすすめです。") == "ja"
    assert se.language_of("Инфляция — это рост цен на товары и услуги.") == "ru"
    assert se.language_of("İstanbul'da görülmesi gereken çok yer var ve bu şehir için bir gün yetmez.") == "tr"


def test_split_reasoning():
    assert se.split_reasoning({"content": "Answer: 5", "reasoning_content": "ball + bat"}) == (
        "ball + bat",
        "Answer: 5",
    )
    assert se.split_reasoning({"content": "<think>hmm</think>\nAnswer: 5"}) == ("hmm", "Answer: 5")
    assert se.split_reasoning({"content": ""}) == ("", "")


def test_loops_and_lists():
    items = "\n".join(f"{i}. Name{i}" for i in range(1, 21))
    assert se.list_items(items)[:2] == ["name1", "name2"] and not se.loops(items)
    assert se.loops("- Text classification: sort text\n" * 3)
    assert se.loops("".join(f"- Text classification: kind {i}\n" for i in range(4)))
    assert not se.loops("```\nx = 1\nx = 1\nx = 1\n```")
    # v6 on Palm Jumeirah: one name, one description, only the floor changes.
    desc = "offers a mix of traditional and modern dishes, including seafood and grilled meats."
    palm = "".join(
        f"{i}. **Seafood Bar & Grill** - On the {f} floor, it {desc}\n\n" for i, f in enumerate([29, 38, 39], 6)
    )
    assert se.loops(palm)
    assert se.loops("".join(f"- **Seafood Bar** - {d}\n" for d in ["fish", "prawns", "soups", "salads"]))
    plan = "".join(
        f"- Week {i}: run {i + 2} km on Monday, Wednesday and Friday, resting between.\n" for i in range(1, 9)
    )
    assert not se.loops(plan)
    places = "".join(
        f"{i}. **{n}** - On the {i + 2}th floor, it serves its own menu.\n" for i, n in enumerate("ABCDEF", 1)
    )
    assert not se.loops(places)


def test_list_and_thinking_evals_with_fakes():
    def ask(messages, max_tokens, extra=None):
        p = messages[-1]["content"]
        if extra and extra["chat_template_kwargs"]["enable_thinking"]:
            want = dict(se.THINKING_CASES)[p.split("\n\n")[0]]
            return {"message": {"content": f"Answer: {want:g}", "reasoning_content": "steps"}, "finish_reason": "stop"}
        n = dict(se.LIST_PROMPTS)[p]
        return {"message": {"content": "\n".join(f"- item {i}" for i in range(n))}, "finish_reason": "stop"}

    s = se.run_list_evals(ask)["summary"]
    assert s == {"list_loop_rate": 0.0, "list_unfinished_rate": 0.0, "list_count_ok_rate": 1.0}
    t = se.run_thinking_evals(ask)["summary"]
    assert t == {"thinking_reasoning_rate": 1.0, "thinking_answer_rate": 1.0, "thinking_correct_rate": 1.0}
