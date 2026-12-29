"""Chat rows for the app's tools: balanced across scenarios, checked, no temp paths."""

import collections
import random
from pathlib import Path

import pytest

from neuralgtr.synthetic import app_prompts
from neuralgtr.synthetic import apptools as at

needs_node = pytest.mark.skipif(not app_prompts.available(), reason="needs Node and web/node_modules")


@needs_node
def test_rows_balanced_checked_and_clean():
    n = 200
    rows = at.app_tool_conversations(n, seed=1, with_names=True)
    assert len(rows) == n
    counts = collections.Counter(name for name, _ in rows)
    total = sum(w for w, _ in at.SCENARIOS.values())
    for name, (w, _) in at.SCENARIOS.items():
        assert abs(counts[name] - round(n * w / total)) <= 1, name
    for name, row in rows:
        assert at.check_row(row) == [], name
        assert "ngtr-home-" not in str(row)
        assert not any(c["function"]["name"] in at.UNTRAINED_TOOLS for m in row for c in m.get("tool_calls") or [])


@needs_node
def test_check_row_flags_bad_arguments():
    row = at.whats_my_ip(random.Random(0))
    row[2]["tool_calls"][0]["function"]["arguments"] = {"cmd": "curl ifconfig.me"}
    problems = at.check_row(row)
    assert any("unknown arguments" in p for p in problems) and any("misses arguments" in p for p in problems)


def test_check_row_flags_unanswered_call():
    row = [
        {"role": "system", "content": "", at.ROW_TOOLS: [{"function": {"name": "notify", "parameters": {}}}]},
        {"role": "user", "content": "x"},
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [{"id": "call_1", "function": {"name": "notify", "arguments": {}}}],
        },
    ]
    assert "tool call without a result" in at.check_row(row)


@needs_node
def test_other_products_words_keep_the_offered_tool_names():
    """'google this', 'use bash': the call is still web_search / run_terminal, never a harness's own name."""
    seen = set()
    for seed in range(60):
        for build, tool in ((at.web_search, "web_search"), (at.disk_space, "run_terminal")):
            row = build(random.Random(seed))
            ask = next(m["content"] for m in row if m["role"] == "user")
            if any(w in ask.lower() for w in ("google", "brave", "internet", "web search:", "bash", "shell")):
                seen.add(tool)
                assert next(m for m in row if m.get("tool_calls"))["tool_calls"][0]["function"]["name"] == tool
                assert at.check_row(row) == []
    assert seen == {"web_search", "run_terminal"}


def test_media_notes_match_the_app():
    root = at.codeagent.HOST_TS.parents[4]
    assert f'madeNote(name, made, "{at.SHOWN_IN_CHAT}")' in (root / "web/src/hooks/use-chat.ts").read_text()
    server = (root / "web/src/lib/server/media.ts").read_text()
    assert (
        'return `You\'ve made today\'s ${limit} ${media === "image" ? "pictures" : "videos"}. '
        "The limit resets at midnight UTC.`" in server
    )
    assert at.limit_note("video") == "You've made today's 10 videos. The limit resets at midnight UTC."
    media = (root / "web/src/lib/media/media.ts").read_text()
    assert f"perDay: {{ image: {at.MEDIA_PER_DAY['image']}, video: {at.MEDIA_PER_DAY['video']} }}" in media


@needs_node
@pytest.mark.parametrize("make", ["make_picture", "make_video", "media_limit", "no_picture"])
def test_media_rows(make):
    for seed in range(8):
        row = getattr(at, make)(random.Random(seed))
        assert at.check_row(row) == []
        offered = {t["function"]["name"] for t in row[0][at.ROW_TOOLS]}
        assert "generate_image" in offered
        calls = [c["function"] for m in row for c in m.get("tool_calls") or []]
        if make == "no_picture":
            assert not calls  # a picture costs the user money: a description answers these
        elif make == "make_video":
            assert "generate_video" in offered and calls[0]["name"] == "generate_video"
            assert type(calls[0]["arguments"].get("seconds", 6)) is int
        else:
            assert calls[0]["name"] == "generate_image" and calls[0]["arguments"]["prompt"].endswith(".")


@needs_node
def test_screen_rows_offer_the_screen_tools_and_use_the_apps_refusals():
    """Screen rows: the app's screen tools and prompt, and results worded exactly as the desktop app words them."""
    root = Path(__file__).resolve().parents[2] / "desktop" / "src" / "code"
    driver = (root / "screen.ts").read_text()
    rules = (root / "screen-rules.ts").read_text()
    for seed in range(12):
        for build in (at.screen_terminal, at.screen_not_started, at.screen_setup, at.screen_password_app):
            row = build(random.Random(seed))
            assert at.check_row(row) == []
            offered = {t["function"]["name"] for t in row[0][at.ROW_TOOLS]}
            assert {"screen_screenshot", "screen_click", "run_terminal"} <= offered
            assert "Screen control is on" in row[0]["content"]
            calls = [c["function"]["name"] for m in row for c in m.get("tool_calls") or []]
            if build is at.screen_terminal:
                assert calls == ["run_terminal"]
                continue
            result = next(m["content"] for m in row if m["role"] == "tool")
            if build is at.screen_not_started:
                assert result in driver
            elif build is at.screen_setup:
                head = "Screen control isn't set up on this Mac yet: it needs the "
                assert result.startswith(head) and head in driver and at.SCREEN_SETUP_TAIL in driver
                assert driver.count('permission${missing.length > 1 ? "s" : ""}') == 1
            else:
                app = next(p for p in at.PASSWORD_APPS if result.startswith(p))
                assert result.replace(app, "${app.name}", 1) in rules
