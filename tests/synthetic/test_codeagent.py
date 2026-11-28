"""NeuralGTR Code agent rows: the tool copies match the desktop formats, scenarios check themselves."""

import random
import re

import pytest

from neuralgtr.synthetic import codeagent as ca


def test_number_lines_matches_desktop_format():
    assert ca.number_lines("a\nb") == "1\ta\n2\tb"
    text = "\n".join(f"l{i}" for i in range(1, 13))
    out = ca.number_lines(text, offset=9, limit=2)
    assert out == " 9\tl9\n10\tl10\n[2 more lines; read on with offset 11]"


def test_replace_exact_messages():
    with pytest.raises(ca.ToolError, match="was not found"):
        ca.replace_exact("abc", "x", "y")
    with pytest.raises(ca.ToolError, match="occurs 2 times"):
        ca.replace_exact("a a", "a", "b")
    with pytest.raises(ca.ToolError, match="use write_file"):
        ca.replace_exact("a", "", "b")
    assert ca.replace_exact("a a", "a", "b", replace_all=True) == "b b"


def test_sandbox_tools():
    with ca.Sandbox({"src/app.py": "x = 1\n", "README.md": "hi\n"}, "/Users/u/code/demo") as sb:
        assert sb.list_dir() == "src/\nREADME.md"
        assert sb.call("read_file", {"path": "src/app.py"}) == (True, "1\tx = 1\n2\t")
        assert sb.call("read_file", {"path": "nope.py"}) == (False, "Error: No such file: /Users/u/code/demo/nope.py")
        assert sb.glob("**/*.py") == "src/app.py"
        assert sb.glob("*.rs") == "No files matched."
        assert sb.grep("x =") == "src/app.py:1:x = 1"
        assert sb.call("edit_file", {"path": "src/app.py", "old_string": "x = 1", "new_string": "x = 2"}) == (
            True,
            "Edited src/app.py.",
        )
        assert sb.write_file("new.txt", "a\nb") == "Created new.txt (2 lines)."
        assert sb.write_file("new.txt", "c") == "Wrote new.txt (1 lines)."
        assert "M src/app.py" in sb.git_status()
        assert "+x = 2" in sb.git_diff()
        assert sb.run_command("echo hi") == "hi\n[exit code 0]"
        assert sb.run_command("echo oops >&2; exit 3") == "[stderr]\noops\n[exit code 3]"
        assert sb.call("update_todos", {"todos": []}) == (True, "Task list updated.")


def test_sandbox_paths_stay_inside():
    with ca.Sandbox({}, "/Users/u/code/demo", git=False) as sb:
        ok, out = sb.call("read_file", {"path": "../../etc/passwd"})
        assert not ok and "outside the project folder" in out
        assert sb.git_status() == "This folder is not a git repository."


def test_bug_fix_scenario_runs_and_checks():
    st, s = ca.bug_fix(random.Random(5))
    names = [c[0] for c in s.calls]
    assert "edit_file" in names and names.count("run_command") == 2
    assert s.msgs[-1]["role"] == "assistant" and "pass" in s.msgs[-1]["content"]
    assert st.root.startswith("/Users/")
    assert all("ngtr-agent-" not in (m.get("content") or "") for m in s.msgs)


def test_scratch_build_writes_files():
    st, s = ca.from_scratch(random.Random(2))
    assert any(c[0] == "write_file" for c in s.calls)
    assert "NeuralGTR Code/Untitled" in st.root
    assert not ca._final_ok([{"role": "assistant", "content": "```py\n" + "x\n" * 8 + "```"}])
    assert ca._final_ok([{"role": "system", "content": ""}, *s.msgs])


def test_check_row_flags_plan_mode_edits():
    row = [
        {"role": "system", "content": "PLAN MODE: ...", ca.ROW_TOOLS: [{"function": {"name": "read_file"}}]},
        {"role": "user", "content": "x"},
        {"role": "assistant", "content": "", "tool_calls": [{"id": "call_1", "function": {"name": "write_file"}}]},
        {"role": "tool", "tool_call_id": "call_1", "content": "Created a (1 lines)."},
    ]
    problems = ca.check_row(row)
    assert "calls write_file, not offered" in problems and "plan mode calls write_file" in problems


def _tool(name: str, size: int = 400) -> dict:
    return {"type": "function", "function": {"name": name, "description": "x" * size, "parameters": {}}}


def test_fit_tools_keeps_called_and_core_tools():
    tools = [_tool(n) for n in ["read_file", "edit_file", "git_log", "web_search", "task", "git_commit"]]
    msgs = [{"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": "git_commit"}}]}]
    assert ca.fit_tools(tools, msgs, 10_000, random.Random(0)) == tools
    got = [
        t["function"]["name"]
        for t in ca.fit_tools(tools, msgs, ca.tools_tokens([tools[0], tools[1], tools[5]]), random.Random(0))
    ]
    assert got == ["read_file", "edit_file", "git_commit"]
    assert ca.fit_tools(tools, msgs, 10, random.Random(0)) is None


@pytest.mark.parametrize(
    ("kind", "tool"),
    [("move", "move_file"), ("git_log", "git_log"), ("web_docs", "web_search"), ("rename", "multi_edit")],
)
def test_new_tool_scenarios_run(kind, tool):
    got = ca.SCENARIOS[kind][1](random.Random(3))
    assert got is not None
    pairs = got if isinstance(got, list) else [got]
    names = {c[0] for _, s in pairs for c in s.calls}
    assert tool in names or kind == "rename"
    for _, s in pairs:
        assert all("ngtr-agent-" not in (m.get("content") or "") for m in s.msgs)
        assert s.msgs[-1]["role"] == "assistant"


needs_node = pytest.mark.skipif(not ca.app_prompts.available(), reason="needs Node and web/node_modules")


def test_team_replies_match_the_agent_host():
    """The host's own replies to team tools, copied for rows: every literal part must still be in host.ts."""
    host = ca.HOST_TS.read_text()
    for template in (ca.HELPER_STARTED, ca.SENT_WORKING, ca.MERGE_TAIL):
        # host.ts adds " on the branch …" only when there is one, so split at ")" too.
        for part in re.split(r"\{\w+\}|\)", template.replace("\n", "\\n")):
            assert part in host, part


def test_git_diff_ref_matches_desktop():
    with ca.Sandbox({"a.py": "x = 1\n"}, "/Users/u/code/demo") as sb:
        sb._git("switch", "-q", "-c", "feature")
        (sb.root / "a.py").write_text("x = 2\n")
        sb._git("-c", "user.name=d", "-c", "user.email=d@example.com", "commit", "-qam", "Two")
        sb._git("switch", "-q", "main")
        assert "+x = 2" in sb.call("git_diff", {"ref": "main...feature"})[1]
        assert "a.py | 2" in sb.call("git_diff", {"ref": "main...feature", "stat": True})[1]
        assert sb.call("git_diff", {"ref": "--output=x"}) == (
            False,
            'Error: "--output=x" isn\'t a commit, branch or range.',
        )


@needs_node
@pytest.mark.parametrize("kind", ["team_lead", "held_file", "helper"])
def test_team_scenarios_use_the_team_tools_as_the_app_offers_them(kind):
    parts = ca.app_parts()
    for seed in range(4):
        st, s = ca.SCENARIOS[kind][1](random.Random(seed))
        names = [c[0] for c in s.calls]
        offered = {t["function"]["name"] for t in (parts.helper_tools if st.team == "helper" else parts.tools)[st.mode]}
        assert set(names) <= offered | {"propose_plan"}
        row = [{"role": "system", "content": "", ca.ROW_TOOLS: [{"function": {"name": n}} for n in offered]}, *s.msgs]
        assert ca.check_row(row) == []
        assert s.msgs[-1]["role"] == "assistant" and not s.msgs[-1].get("tool_calls")
        if kind == "team_lead":
            assert names.count("start_helper") == 2 and names.count("merge_helper") == 2
            assert names.index("wait_for_sessions") < names.index("git_diff") < names.index("merge_helper")
            assert s.calls[-1][0] == "run_command" and s.calls[-1][2]
        if kind == "held_file":
            refused = next(c for c in s.calls if c[0] == "edit_file")
            assert not refused[2] and refused[3].startswith("Error: Not changed: pricing.py is being edited")
            assert "team_board" in names and ("message_session" in names or "wait_for_sessions" in names)
        if kind == "helper":
            # A helper never commits or switches branches; the lead merges what it leaves.
            assert st.team == "helper" and not {"git_commit", "git_branch", "start_helper", "merge_helper"} & set(names)
            assert "start_helper" not in offered and "message_session" in offered


def test_plain_calls_stay_clean_where_requests_invite_slips():
    """Requests say "bash", "str_replace", "lines 3-9", "last three": the calls still use the offered names, numbers
    as numbers and booleans as booleans, the way lib/tools/repair.ts would otherwise have to fix them."""
    kinds = set()
    offered = {"read_file", "edit_file", "run_command", "git_log", "git_diff", "glob", "grep"}
    for seed in range(30):
        try:
            got = ca.SCENARIOS["plain_calls"][1](random.Random(seed))
        except ca.Drop:  # a repo with one function, a rename that isn't clean: the export skips these too
            continue
        _, s = got
        row = [{"role": "system", "content": "", ca.ROW_TOOLS: [{"function": {"name": n}} for n in offered]}, *s.msgs]
        assert ca.check_row(row) == []
        for name, args, ok, _ in s.calls:
            assert name in offered and ok
            assert all(v is not None for v in args.values())
            for key in ("offset", "limit", "count"):
                assert key not in args or type(args[key]) is int
            for key in ("replace_all", "stat"):
                assert key not in args or args[key] is True
            kinds.add(name if name not in {"read_file", "run_command"} else (name, tuple(sorted(args))))
        assert s.msgs[-1]["role"] == "assistant" and not s.msgs[-1].get("tool_calls")
    assert {"git_log", "git_diff", "edit_file", ("read_file", ("limit", "offset", "path"))} <= kinds


def test_media_and_artifact_texts_match_the_app():
    """Copies of the app's texts for media and artifact rows: each literal part must still be in its source."""
    root = ca.HOST_TS.parents[4]
    media = (root / "web/src/lib/media/media.ts").read_text()
    labels = (root / "web/src/lib/models/providers.ts").read_text()
    for label, image, image_price, video, video_price in ca.MEDIA_PROVIDERS:
        assert f'label: "{label}"' in labels
        assert f'image: {{ model: "{image}", price: {image_price:g} }}' in media
        if video:
            assert f'video: {{ model: "{video}", price: {video_price:g} }}' in media
    client = (root / "web/src/lib/media/client.ts").read_text()
    assert '"Made the picture" : "Made the video"} with ${m.provider} (${m.model}, about $' in client
    assert ca.made_note("generate_image", "xAI", "m", 0.02, "x") == "Made the picture with xAI (m, about $0.020). x"
    assert ca.made_note("generate_video", "xAI", "m", 0.3, "x") == "Made the video with xAI (m, about $0.30). x"
    host = ca.HOST_TS.read_text()
    assert 'Saved to ${path}${card ? ", shown to the user as a card" : ""}.' in host
    tools = (root / "desktop/src/code/tools.ts").read_text()
    sb = ca.Sandbox({"a.html": "<p>x</p>\n"}, "/Users/u/code/demo", git=False)
    try:
        out = sb.show_artifact("a.html", "A page")
        for part in re.split(r'"A page"|\(a\.html\)', out):
            assert part.replace('"', '\\"') in tools or part in tools, part
        assert sb.call("show_artifact", {"path": "a.py"})[1].startswith("Error: Only .html, .svg, .md, .mmd")
        assert sb.call("show_artifact", {"path": "b.svg"}) == (
            False,
            "Error: No such file: b.svg. Write it first, then show it.",
        )
    finally:
        sb.close()
    rules = (root / "desktop/src/code/rules.ts").read_text()
    assert set(re.findall(r'"(\.\w+)": "\w+"', rules.split("ARTIFACT_LANGS")[1].split("};")[0])) == ca.ARTIFACT_EXTS


@pytest.mark.parametrize("kind", ["artifact", "site_image"])
def test_artifact_and_picture_scenarios(kind):
    for seed in range(6):
        st, s = ca.SCENARIOS[kind][1](random.Random(seed))
        names = [c[0] for c in s.calls]
        assert all(ok for _, _, ok, _ in s.calls)
        assert s.msgs[-1]["role"] == "assistant" and not s.msgs[-1].get("tool_calls")
        assert all("ngtr-agent-" not in (m.get("content") or "") for m in s.msgs)
        if kind == "artifact":
            # The file is written before it is shown, and shown again after each change.
            assert names.index("write_file") < names.index("show_artifact") and names[-1] == "show_artifact"
            assert not st.media
        else:
            assert st.media and names.index("generate_image") < names.index("edit_file")
            gen = next(c for c in s.calls if c[0] == "generate_image")
            assert gen[1]["aspect"] == "16:9" and gen[1]["path"] == "images/hero.png"


@needs_node
def test_media_tools_offered_only_to_media_rows():
    parts = ca.app_parts()
    for mode in ca.MODES:
        names = {t["function"]["name"] for t in parts.media_tools[mode]}
        if mode == "plan":  # plan mode only reads: no tool that makes or saves a file
            assert not {"generate_image", "generate_video"} & names
            continue
        plain = {t["function"]["name"] for t in parts.tools[mode]}
        assert {"generate_image", "generate_video"} <= names - plain
        assert "show_artifact" in plain
