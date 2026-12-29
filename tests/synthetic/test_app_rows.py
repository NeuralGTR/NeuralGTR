"""App-context and helper rows: built with the web app's own prompt code (needs Node + web/node_modules)."""

import json
import re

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
    assert "Thursday, March 4, 2027" in block and "Asia/Tokyo" in block and "18:30" not in block
    note = app_prompts.call(
        "context",
        "timeNote",
        {"now": app_prompts.date(now), "timeZone": "Asia/Tokyo", "locale": "ja-JP", "location": ""},
    )
    assert note.endswith("local time is 18:30.)")
    assert app_prompts.call("decide", "autoDecision", "what's the date today?", "2027-03-04") == "skip"


def test_app_context_rows_use_the_app_system_prompt():
    from neuralgtr.synthetic.appctx import app_context_conversations

    rows = app_context_conversations(120, seed=3)
    assert len(rows) >= 100
    for c in rows:
        assert c[0]["role"] == "system" and "Today's date for the user:" in c[0]["content"]
        assert "\x00" not in json.dumps(c)
        assert c[-1]["role"] == "assistant"
        roles = [m["role"] for m in c[1:]]
        assert all(a != b for a, b in zip(roles, roles[1:], strict=False)), "turns must alternate"
        # The local time is on the newest user message (context.ts timeNote), never in the system prompt.
        last = [m for m in c if m["role"] == "user"][-1]["content"]
        assert re.search(r"\(Added by the app: the user's local time is \d\d:\d\d\.\)$", last)
    # date answers follow the block's date, and time answers the note's time
    dates = times = 0
    for c in rows:
        q = c[1]["content"].split("\n\n(Added by the app")[0]
        if q in ("What's the date today?", "What's today's date?"):
            day = c[0]["content"].split("Today's date for the user: ")[1].split(" (")[0]
            assert c[2]["content"] == f"Today is {day}."
            dates += 1
        if q in ("What time is it?", "what time is it right now", "Do you know the time?"):
            assert c[2]["content"].startswith(f"It's {c[1]['content'][-7:-2]} ")
            times += 1
    assert dates and times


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
    assert out[0][0]["role"] == "system" and "Today's date for the user" in out[0][0]["content"]
    assert "(Added by the app: the user's local time is" in out[0][-2]["content"]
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


def test_summary_rows_are_checkpoints_the_app_reads_back():
    # Training targets and earlier checkpoints are in web/src/lib/chat/checkpoint.ts's form: its parser reads them
    # back unchanged, so GTR learns exactly the shape the app keeps.
    from neuralgtr.synthetic.helpers import CHECKPOINT_TITLES, helper_conversations

    rows = helper_conversations(300, seed=1)
    rows = [c for c in rows if "You keep a checkpoint of an earlier part" in c[0]["content"]]
    assert rows
    for c in rows:
        target = c[1]["content"]
        assert target.startswith("## Objective\n- ")
        assert app_prompts.call("checkpoint", "cleanCheckpoint", target) == target
    earlier = [c for c in rows if "Checkpoint so far:\n" in c[0]["content"]]
    assert earlier
    for c in earlier:
        prev = c[0]["content"].split("Checkpoint so far:\n")[1].split("\n\nNew part")[0]
        assert prev.split("\n")[0][3:] in CHECKPOINT_TITLES.values()
        assert prev.split("\n- ")[1] in c[1]["content"]


def test_helper_eval_summary_prompt_matches_the_app():
    # skill_evals.py copies the app's summary prompt (evals run where Node isn't): it must stay the same.
    from neuralgtr.evals.skill_evals import summary_prompt

    for previous in ["", "## Objective\n- Plan a trip"]:
        turns = [("User", "I'm planning 5 nights in Lisbon."), ("Assistant", "Nice.")]
        msgs = [{"id": str(i), "role": who.lower(), "content": t} for i, (who, t) in enumerate(turns)]
        assert summary_prompt(previous, turns) == app_prompts.call("context", "summaryPrompt", previous, msgs, False)
