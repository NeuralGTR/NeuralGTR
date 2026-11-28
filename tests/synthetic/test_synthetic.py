import json

from neuralgtr.serving.tools import render_messages
from neuralgtr.synthetic.grounded import grounded_conversations, grounded_message
from neuralgtr.synthetic.tooluse import PROBLEMS, RUN_PYTHON, is_tool_conversation, run_code, tool_conversations


def test_tool_conversations_use_real_outputs():
    convs = tool_conversations(len(PROBLEMS) * 2, seed=1)
    assert len(convs) == len(PROBLEMS) * 2
    for msgs in convs:
        assert is_tool_conversation(msgs)
        call = msgs[1]["tool_calls"][0]["function"]
        assert call["name"] == "run_python"
        assert run_code(call["arguments"]["code"]) == msgs[2]["content"]
        assert "{out" not in msgs[3]["content"]
        # Every printed line made it into the final answer.
        for line in msgs[2]["content"].splitlines():
            assert line in msgs[3]["content"]
        # Our own models get the Hermes text format.
        plain = render_messages(msgs, [RUN_PYTHON])
        assert all(set(m) == {"role", "content"} for m in plain)
        json.dumps(msgs)


def test_known_results():
    assert run_code("print(sum(range(10)))") == "45"
    convs = tool_conversations(len(PROBLEMS), seed=0)
    fib = next(c for c in convs if "Fibonacci" in c[0]["content"])
    n = int("".join(ch for ch in fib[3]["content"].split("=")[0] if ch.isdigit()))
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    assert str(a) in fib[3]["content"]


def _conv(q, paras):
    return [{"role": "user", "content": q}, {"role": "assistant", "content": "\n\n".join(paras)}]


def test_grounded_conversations_cite_their_sources():
    para = "This is a sentence about topic {i} with enough words to look real. It continues for a while here."
    pool = [_conv(f"Question number {k}?", [para.format(i=f"{k}-{j}") for j in range(5)]) for k in range(20)]
    out = grounded_conversations(pool, 40, seed=3)
    assert len(out) == 40
    cited = 0
    for user, reply in out:
        assert user["content"].startswith("Web search results (retrieved 20")
        assert "Cite the sources you use inline as [1], [2]" in user["content"]
        assert user["content"].rstrip().split("\n")[-1].startswith("Question: Question number")
        assert ".example/" in user["content"]
        for n in {int(x) for x in __import__("re").findall(r"\[(\d+)\]", reply["content"])}:
            cited += 1
            # A cited source holds text of the answer.
            block = (
                user["content"].split(f"\n[{n}] ")[1]
                if f"\n[{n}] " in user["content"]
                else user["content"].split(f"[{n}] ")[1]
            )
            assert "topic" in block
    assert cited > 20


def test_grounded_message_matches_web_format():
    msg = grounded_message("Why?", [{"n": 1, "title": "T", "url": "https://a.example/x", "text": "Body"}], "2026-01-02")
    assert msg.startswith(
        "Web search results (retrieved 2026-01-02):\n\n[1] T\nURL: https://a.example/x\nBody\n\nAnswer the question"
    )
    assert msg.endswith("\n\nQuestion: Why?")
    dated = {"n": 1, "title": "T", "url": "https://a.example/x", "text": "Body", "published": "2026-11-20"}
    msg = grounded_message("Why?", [dated], "2026-11-24")
    assert "\nURL: https://a.example/x\nPublished: 2026-11-20\nBody\n" in msg


def test_grounded_instructions_match_web_app():
    """Training rows see the exact instructions the web app sends (groundedMessage in prompt.ts)."""
    from pathlib import Path

    from neuralgtr.synthetic.grounded import INSTRUCTIONS

    ts = (Path(__file__).parents[2] / "web/src/lib/search/prompt.ts").read_text()
    for line in INSTRUCTIONS:
        assert f'"{line}"' in ts, line


def test_offered_tool_conversations_offer_but_never_call():
    from neuralgtr.synthetic.tooluse import TOOLS_OFFERED, offered_tool_conversations
    from neuralgtr.training.data import _export_row

    pool = [_conv(f"Write an SVG of shape {k}", ["```svg\n<svg></svg>\n```"]) for k in range(10)]
    pool += [_conv(f"Hello there {k}", ["Hi!"]) for k in range(10)]
    pool += [_conv("Calculate 17% interest on 2,400", ["408"])]  # calculations should call the tool: skipped
    out = offered_tool_conversations(pool, 12, seed=0)
    assert len(out) == 12
    assert sum("SVG" in c[0]["content"] for c in out) == 6
    assert not any("interest" in c[0]["content"] for c in out)
    for c in out:
        assert is_tool_conversation(c)
        row = _export_row(c)
        assert json.loads(row["tools"])[0]["function"]["name"] == "run_python"
        msgs = json.loads(row["tool_messages"])
        assert TOOLS_OFFERED not in msgs[0] and not any(m.get("tool_calls") for m in msgs)
        # Our own models see the tool spec in the system prompt, and no call.
        assert "run_python" in row["messages"][0]["content"] and "<tool_call>" not in row["messages"][-1]["content"]
    assert TOOLS_OFFERED not in pool[0][0]  # the source conversations are untouched


def test_hard_grounded_conversations_stick_to_sources():
    import re

    from neuralgtr.synthetic.grounded_hard import BUILDERS, hard_grounded_conversations

    names = list(BUILDERS)
    convs = hard_grounded_conversations(len(names) * 5, seed=3)
    assert convs == hard_grounded_conversations(len(names) * 5, seed=3)
    assert convs != hard_grounded_conversations(len(names) * 5, seed=4)
    unit_fig = r"\d[\d,.]*\s(?:km/h|mAh|km|kg|inches|euros|years|billion euros)|\d[\d.]*%"
    for i, (user, answer) in enumerate(convs):
        name = names[i % len(names)]
        assert user["role"] == "user" and answer["role"] == "assistant"
        prompt, reply = user["content"], answer["content"]
        assert prompt.startswith("Web search results (retrieved ") and "\nQuestion: " in prompt
        question = prompt.split("\nQuestion: ")[1]
        blocks = dict(re.findall(r"^\[(\d+)\] .*\nURL: .*\n(?:Published: .*\n)?(.*)$", prompt, re.MULTILINE))
        cited = re.findall(r"\[(\d+)\]", reply)
        assert cited and all(n in blocks for n in cited), name
        # Every figure in the reply is on a page cited right after it.
        for line in reply.split("\n"):
            for part in re.split(r"(?<=\]),? ", line):
                ns = re.findall(r"\[(\d+)\]", part)
                for fig in re.findall(unit_fig, part):
                    assert any(fig in blocks[n] for n in ns), (name, fig, part)
        # The finetune notebook finds these rows by their page titles (scripts/kaggle/finetune.py _kind).
        assert re.search(r": (specifications and status|comparison|latest figures)\nURL:", prompt), name
        if name == "partial":
            assert "don't mention" in reply and "can't tell you" in reply
        if name == "none":
            target = re.search(r"the (\S+ \w\d+)[.?]$", question).group(1)
            assert target not in "".join(blocks.values()) and not re.search(unit_fig, reply)
        if name == "conflict":
            dates = re.findall(r"Published: (\S+)", prompt)
            assert reply.index(max(dates)) < reply.index(min(dates))
        if name == "premise":
            wrong = re.search(r"(?:of|is) (.+?)(?:\?|, how)", question).group(1)
            assert wrong not in reply
        if name == "namesake":
            assert reply.endswith("Which one did you mean?")
        if name == "list":
            rival = re.search(r"made by (.+?) \[\d+\], not", reply).group(1)
            assert rival not in reply.split("\n\n")[1]
        if name == "fiscal":
            # The fiscal-year figure is never given as the calendar year's.
            fy = re.search(r"([\d.]+) billion euros for fiscal year", prompt).group(1)
            first = reply.split("\n\n")[0]
            assert ("fiscal year" in first) == (fy in first), first
        if name == "two_figures":
            assert not re.search(r"billion euros \[\d+\],? or ", reply) and " or " not in reply.split("\n\n")[0]
            assert len(set(cited)) == 2
        if name == "period":
            if "fourth quarter" in question:
                assert reply.startswith("The results don't give a figure for the fourth quarter")
            yearly = re.search(r"grow ([\d.]+)% in", prompt).group(1)
            assert re.search(rf"{re.escape(yearly)}% (?:growth for|over) \d{{4}} as a whole", reply)
        if name == "headline":
            rank = re.search(r"is now the (\w+)-largest", prompt).group(1)
            assert f"the {rank}-largest" in reply and "don't mention" in reply
            assert not re.search(r"\b\d+(?:st|nd|rd|th)\b", reply)
        if name == "filtered":
            # Every listed company fits the question's condition, each once; every other one is
            # named only in the "Not included" line.
            profiles = dict(
                re.findall(r"\n(\w+ \w+) is a \w+ company (based in \w+\. It was founded in \d+ by [^.]+)\.", prompt)
            )
            listed = re.findall(r"^- \*\*(.+?)\*\*", reply, re.MULTILINE)
            assert listed and len(listed) == len(set(listed)) and len(profiles) == 5
            body, excluded = reply.split("\n\nNot included")
            for company, facts in profiles.items():
                where, year, founders = re.match(r"based in (\w+)\. It was founded in (\d+) by (.+)", facts).groups()
                if m := re.search(r"based in (\w+)\?$", question):
                    fits = where == m.group(1)
                elif m := re.search(r"before (\d+)\?$", question):
                    fits = int(year) < int(m.group(1))
                else:
                    fits = " and " not in founders
                assert (company in listed) == fits, (company, question)
                assert (company in excluded) != fits and body.count(company) == int(fits)


def test_visual_conversations_are_right_and_parse():
    import re

    from neuralgtr.synthetic.visuals import (
        CAPITALS,
        ELEMENTS,
        KINDS,
        WORDS,
        chart_blocks,
        markdown_tables,
        mermaid_blocks,
        parse_flashcards,
        parse_text_quiz,
        roman,
        same_number,
        solve_arithmetic,
        visual_conversations,
    )

    convs = visual_conversations(400, seed=5)
    assert len(convs) == 400
    symbols = {name.lower(): sym for name, sym, _ in ELEMENTS}
    words = {w: m for lang in WORDS.values() for pairs in lang.values() for w, m in pairs}
    seen, checked = set(), 0
    for user, reply in convs:
        assert user["role"] == "user" and reply["role"] == "assistant"
        text = reply["content"]
        if quiz := parse_text_quiz(text):
            seen.add("quiz")
            assert 5 <= len(quiz) <= 10 and "### Quiz: " in text
            for q in quiz:
                assert q["answer"] is not None and len(q["options"]) == len(set(q["options"])) >= 3
                given, question = q["options"][q["answer"]], q["question"]
                if (v := solve_arithmetic(question)) is not None:
                    assert same_number(given, v), (question, given)
                elif m := re.search(r"capital of (.+)\?", question):
                    assert given == CAPITALS[m.group(1)]
                elif m := re.search(r"symbol for (\w+)\?", question):
                    assert given == symbols[m.group(1)]
                elif m := re.search(r'word "(.+)" mean', question):
                    assert given == words[m.group(1)]
                elif m := re.search(r"How is (\d+) written", question):
                    assert given == roman(int(m.group(1)))
                elif m := re.search(r"What is (\d+)% of (\d+)", question):
                    assert int(given) * 100 == int(m.group(1)) * int(m.group(2))
                else:
                    continue
                checked += 1
        elif cards := parse_flashcards(text):
            seen.add("flashcards")
            assert len(cards) >= 6
        elif charts := chart_blocks(text):
            seen.add("chart")
            data = [v for c in charts for s in c["series"] for v in s["data"]]
            # Numbers the user gave are the numbers charted.
            given = [int(x.replace(",", "")) for x in re.findall(r": \$?([\d,]+)", user["content"])]
            assert all(g in data for g in given)
        elif mermaid_blocks(text):
            seen.add("diagram")
        else:
            assert markdown_tables(text), text
            seen.add("table")
    assert seen == set(KINDS) and checked > 500


def test_visual_helpers():
    from neuralgtr.synthetic.visuals import ordinal, roman, solve_arithmetic

    assert solve_arithmetic("What is 7 x 6?") == 42
    assert solve_arithmetic("What is 3 + 4 × 2?") == 11
    assert solve_arithmetic("What is 1,200 - 200?") == 1000
    assert solve_arithmetic("What is 56 ÷ 7?") == 8
    assert solve_arithmetic("What is the capital of France?") is None
    assert solve_arithmetic("How many minutes are in 3 hours?") is None
    assert roman(1994) == "MCMXCIV" and roman(4) == "IV" and roman(2026) == "MMXXVI"
    assert [ordinal(n) for n in (1, 2, 3, 4, 11, 12, 13, 21, 22)] == [
        "1st",
        "2nd",
        "3rd",
        "4th",
        "11th",
        "12th",
        "13th",
        "21st",
        "22nd",
    ]


def test_harness_words_still_call_run_python():
    """'Use the code interpreter' names another product's tool: the row still calls run_python."""
    from neuralgtr.synthetic.tooluse import HARNESS_WORDS

    convs = tool_conversations(200, seed=2)
    worded = [c for c in convs if any(c[0]["content"].startswith(w) for w in HARNESS_WORDS)]
    assert 5 < len(worded) < 60
    assert all(c[1]["tool_calls"][0]["function"]["name"] == "run_python" for c in worded)
