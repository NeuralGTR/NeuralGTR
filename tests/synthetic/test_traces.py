"""Reasoning traces (A4): only right answers are kept."""

import json

from neuralgtr.synthetic import traces


def test_math_ok_reads_the_final_line():
    assert traces.math_ok("Work...\n\n**Answer: $80.33**", "$80.33")
    assert traces.math_ok("So the price is **80.325 dollars**.", "$80.33")  # a rounding step
    assert traces.math_ok("x = 3 or x = -2\n\n**x = -2 or x = 3**", "-2 or 3")
    assert not traces.math_ok("**Answer: 81**", "$80.33")
    assert not traces.math_ok("", "4%")


def test_check_keeps_right_answers_only(tmp_path):
    prompts = [
        {"id": "m1", "kind": "math", "prompt": "2+2?", "answer": "4"},
        {"id": "m2", "kind": "math", "prompt": "3+3?", "answer": "6"},
        {"id": "c1", "kind": "code", "prompt": "Write add.", "tests": "assert add(2, 3) == 5\n"},
        {"id": "c2", "kind": "code", "prompt": "Write add.", "tests": "assert add(2, 3) == 5\n"},
        {"id": "m3", "kind": "math", "prompt": "1+1?", "answer": "2"},
    ]
    raw = [
        {"id": "m1", "reasoning": "2 and 2 make 4.", "content": "**4**", "finish": "stop"},
        {"id": "m2", "reasoning": "hmm", "content": "**7**", "finish": "stop"},
        {
            "id": "c1",
            "reasoning": "Sum them.",
            "content": "```python\ndef add(a, b):\n    return a + b\n```",
            "finish": "stop",
        },
        {
            "id": "c2",
            "reasoning": "Oops.",
            "content": "```python\ndef add(a, b):\n    return a - b\n```",
            "finish": "stop",
        },
        {"id": "m3", "reasoning": "1 and 1", "content": "**2", "finish": "length"},
    ]
    (tmp_path / "p.jsonl").write_text("".join(json.dumps(x) + "\n" for x in prompts))
    (tmp_path / "r.jsonl").write_text("".join(json.dumps(x) + "\n" for x in raw))
    stats = traces.check(tmp_path / "p.jsonl", tmp_path / "r.jsonl", tmp_path / "t.jsonl")
    assert stats["kept"] == 2 and stats["wrong"] == 2 and stats["not_finished"] == 1
    convs = traces.trace_conversations(tmp_path / "t.jsonl")
    assert convs[0][1]["content"].startswith("<think>\n2 and 2 make 4.\n</think>\n\n")
