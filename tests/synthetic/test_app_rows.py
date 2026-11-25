"""App-context and helper rows: built with the web app's own prompt code (needs Node + web/node_modules)."""

import json

import pytest

from neuralgtr.synthetic import app_prompts

pytestmark = pytest.mark.skipif(not app_prompts.available(), reason="needs node and web/node_modules")


def test_bridge_renders_the_apps_blocks():
    from datetime import UTC, datetime

    now = datetime(2027, 3, 4, 9, 30, tzinfo=UTC)
    block = app_prompts.call(
        "context",
        "localityBlock",
        {"now": app_prompts.date(now), "timeZone": "Asia/Tokyo", "locale": "ja-JP", "location": ""},
    )
    assert "Thursday, March 4, 2027" in block and "18:30" in block and "Asia/Tokyo" in block
    assert app_prompts.call("decide", "autoDecision", "what's the date today?", "2027-03-04") == "skip"


def test_app_context_rows_use_the_app_system_prompt():
    from neuralgtr.synthetic.appctx import app_context_conversations

    rows = app_context_conversations(120, seed=3)
    assert len(rows) >= 100
    for c in rows:
        assert c[0]["role"] == "system" and "Current date and time for the user:" in c[0]["content"]
        assert "\x00" not in json.dumps(c)
        assert c[-1]["role"] == "assistant"
        roles = [m["role"] for m in c[1:]]
        assert all(a != b for a, b in zip(roles, roles[1:], strict=False)), "turns must alternate"
    # date answers follow the block's date
    for c in rows:
        if c[1]["content"] in ("What's the date today?", "What's today's date?"):
            day = c[0]["content"].split("Current date and time for the user: ")[1].split(" (")[0]
            assert c[2]["content"] == f"Today is {day}."


def test_with_app_system_skips_rows_about_now_and_rows_with_a_system_prompt():
    from neuralgtr.synthetic.appctx import with_app_system

    rows = [
        [{"role": "user", "content": "Explain recursion."}, {"role": "assistant", "content": "..."}],
        [{"role": "user", "content": "What's the latest news?"}, {"role": "assistant", "content": "..."}],
        [
            {"role": "system", "content": "Be brief."},
            {"role": "user", "content": "Hi"},
            {"role": "assistant", "content": "Hi!"},
        ],
    ]
    out = with_app_system(rows, share=1.0, seed=0)
    assert out[0][0]["role"] == "system" and "Current date and time" in out[0][0]["content"]
    assert out[1] == rows[1] and out[2] == rows[2]


def test_helper_targets_pass_the_apps_parsers():
    from neuralgtr.synthetic.helpers import helper_conversations

    rows = helper_conversations(300, seed=1)
    assert len(rows) >= 250
    assert all(len(c) == 2 and c[0]["role"] == "user" and "\x00" not in json.dumps(c) for c in rows)
    memory = [c for c in rows if "memory of lasting facts" in c[0]["content"]]
    assert memory and all("changes" in json.loads(c[1]["content"]) for c in memory)
    edits = [c for c in rows if c[1]["content"].startswith("```python\n")]
    assert edits
