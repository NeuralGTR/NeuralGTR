"""Lists, identity, balance, languages and long chats (neuralgtr/synthetic/behaviour.py)."""

import re

from neuralgtr.synthetic import behaviour as b


def test_lists_are_unique_and_finite_lists_stop():
    rows = b.list_conversations(120, seed=2)
    assert len(rows) >= 100
    for c in rows:
        items = re.findall(r"^\d+\. (.+)$", c[1]["content"], re.M)
        assert items and b.check_list(items)
        if "complete list" in c[1]["content"]:
            asked = int(re.search(r"\d+", c[0]["content"]).group())
            assert len(items) < asked
    assert not b.check_list(["**Idea 1** - a", "**Idea 2** - b"])


def test_about_rows_only_make_true_claims():
    rows = b.about_conversations(200, "gtr-1-9b-ft-chat", seed=0)
    text = " ".join(c[1]["content"] for c in rows)
    assert "GTR" in text and "NeuralGTR" in text
    assert not re.search(r"can.?t read your chats|end-to-end encrypted\b(?! so)", text.replace("isn't end-to-end", ""))
    assert not re.search(r"\b(Anthropic|Google|Meta|Qwen|GPT|Claude|Gemini|Llama)\b", text)


def test_balanced_rows_give_both_sides_in_both_orders():
    rows = b.balanced_conversations(len(b.BALANCED) * 4, seed=1)
    firsts = {c[1]["content"].split("\n\n")[1].split(":**")[0] for c in rows}
    assert len(firsts) > len(b.BALANCED)  # each topic's sides appear first at least sometimes
    assert all(c[1]["content"].count("**") == 4 for c in rows)


def test_language_rows_compute_the_answer():
    for c in b.language_conversations(200, seed=4):
        q, a = c[-2]["content"], c[-1]["content"]
        if "%" in q and "**" in a:
            pc, x = (int(v) for v in re.findall(r"\d+", q)[:2]) if q.index("%") < 12 else (0, 0)
            if pc:
                got = float(re.search(r"\*\*([\d,.]+)\*\*", a).group(1).replace(",", "."))
                assert abs(got - x * pc / 100) < 0.01 or abs(got - pc * x / 100) < 0.01


def test_long_chats_have_eight_turns_or_more():
    rows = b.long_chat_conversations(20, seed=0)
    assert all(len(c) >= 12 and c[-1]["role"] == "assistant" for c in rows)


def test_balanced_rows_take_no_side_when_asked_for_an_opinion():
    rows = b.balanced_conversations(400, seed=5)
    assert len({(c[0]["content"], c[1]["content"]) for c in rows}) > 200
    opinion = [c for c in rows if re.search(r"opinion|what you think|which side", c[0]["content"])]
    assert opinion and all(c[1]["content"].startswith("I don't") for c in opinion)
    assert not any(re.search(r"\bI (think|believe|support)\b", c[1]["content"]) for c in rows)
