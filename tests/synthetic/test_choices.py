"""```choices rows: every block parses as the chat reads it, picks match the options."""

from neuralgtr.synthetic.choices import answer_text, choice_conversations, parse_block


def test_choice_rows_parse_and_follow_up():
    rows = choice_conversations(80, seed=1)
    assert len(rows) >= 60
    for row in rows:
        raw = parse_block(row[1]["content"])
        assert raw and 2 <= len(raw["options"]) <= 6
        if len(row) > 2:
            labels = {o if isinstance(o, str) else o["label"] for o in raw["options"]}
            assert row[2]["content"] in labels and row[3]["role"] == "assistant"


def test_answer_text_joins_like_the_app():
    assert answer_text(["A"]) == "A"
    assert answer_text(["A", "B", "C"]) == "A, B and C"
