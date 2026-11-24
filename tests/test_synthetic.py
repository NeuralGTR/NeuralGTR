import json

from neuralgtr.grounded import grounded_conversations, grounded_message
from neuralgtr.tools import render_messages
from neuralgtr.tooluse import PROBLEMS, RUN_PYTHON, is_tool_conversation, run_code, tool_conversations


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


def test_offered_tool_conversations_offer_but_never_call():
    from neuralgtr.data import _export_row
    from neuralgtr.tooluse import TOOLS_OFFERED, offered_tool_conversations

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

    from neuralgtr.grounded_hard import BUILDERS, hard_grounded_conversations

    names = list(BUILDERS)
    convs = hard_grounded_conversations(len(names) * 5, seed=3)
    assert convs == hard_grounded_conversations(len(names) * 5, seed=3)
    assert convs != hard_grounded_conversations(len(names) * 5, seed=4)
    unit_fig = r"\d[\d,.]*\s(?:km/h|mAh|km|kg|inches|euros|years)"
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
