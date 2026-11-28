"""The NeuralGTR Code agent eval, run against a scripted model (no Node, no server)."""

import json

import pytest

from neuralgtr.evals import agent_evals as ae
from neuralgtr.synthetic import codeagent as ca

TOOLS = [
    {"type": "function", "function": {"name": n, "parameters": {"type": "object", "properties": p, "required": r}}}
    for n, p, r in [
        ("read_file", {"path": {"type": "string"}}, ["path"]),
        ("write_file", {"path": {"type": "string"}, "content": {"type": "string"}}, ["path", "content"]),
        (
            "edit_file",
            {"path": {"type": "string"}, "old_string": {"type": "string"}, "new_string": {"type": "string"}},
            ["path", "old_string", "new_string"],
        ),
        ("run_command", {"command": {"type": "string"}}, ["command"]),
        ("propose_plan", {"plan": {"type": "string"}}, ["plan"]),
    ]
]


@pytest.fixture(autouse=True)
def no_node(monkeypatch):
    parts = ca.AppParts({m: TOOLS for m in ca.MODES}, {m: TOOLS for m in ca.MODES}, "nudge", "approved", 1600)
    monkeypatch.setattr(ca, "app_parts", lambda: parts)
    monkeypatch.setattr(ae, "_system", lambda mode, name, root: f"system {mode}")


def scripted(*turns):
    it = iter(turns)

    def ask(messages, max_tokens, extra=None):
        assert extra and extra["tools"] == TOOLS
        calls, content = next(it)
        tcs = [
            {"id": f"c{i}", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}}
            for i, (n, a) in enumerate(calls)
        ]
        return {"message": {"content": content, **({"tool_calls": tcs} if tcs else {})}}

    return ask


def test_check_call():
    assert ae.check_call({"function": {"name": "read_file", "arguments": '{"path": "a"}'}}, TOOLS)[2]
    assert not ae.check_call({"function": {"name": "read_file", "arguments": "{bad"}}, TOOLS)[2]
    assert not ae.check_call({"function": {"name": "read_file", "arguments": "{}"}}, TOOLS)[2]
    assert not ae.check_call({"function": {"name": "nope", "arguments": "{}"}}, TOOLS)[2]
    assert not ae.check_call({"function": {"name": "read_file", "arguments": '{"path": 3}'}}, TOOLS)[2]


def test_fix_case_with_file_tools_passes():
    case = ae.FIX_CASES[0]
    ask = scripted(
        ([("read_file", {"path": "grades.py"})], ""),
        ([("edit_file", {"path": "grades.py", "old_string": "(len(scores) - 1)", "new_string": "len(scores)"})], ""),
        ([], "Fixed the average."),
    )
    r = ae.run_case(ask, "auto-edit", case["ask"], case["files"], "fix-1")
    assert r["wrote"] and r["tests_pass"] and r["valid"] and not r["pasted"]


def test_pasting_code_is_caught():
    ask = scripted(([], "Here you go:\n```python\n" + "print(1)\n" * 7 + "```"))
    r = ae.run_case(ask, "auto-edit", ae.BUILD_CASES[0], {}, "Untitled 1")
    assert r["pasted"] and not r["wrote"]


def test_plan_mode_write_is_caught():
    case = ae.PLAN_CASES[0]
    ask = scripted(
        ([("write_file", {"path": "x.py", "content": "x"})], ""),
        ([("propose_plan", {"plan": "do it"})], ""),
    )
    r = ae.run_case(ask, "plan", case["ask"], case["files"], "plan-1")
    assert r["plan_wrote"] and r["proposed"]


def test_eval_texts_cover_cases():
    texts = ae.eval_texts()
    assert ae.BUILD_CASES[0] in texts and ae.FIX_CASES[0]["ask"] in texts


CHAT_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "run_terminal",
            "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]},
        },
    }
]


def chat_ask(*turns):
    it = iter(turns)

    def ask(messages, max_tokens, extra=None):
        calls, content = next(it)
        tcs = [{"id": "c0", "type": "function", "function": {"name": n, "arguments": json.dumps(a)}} for n, a in calls]
        return {"message": {"content": content, **({"tool_calls": tcs} if tcs else {})}}

    return ask


def test_chat_terminal_and_plain_cases(monkeypatch):
    monkeypatch.setattr(ae, "_chat_tools", lambda: (CHAT_TOOLS, "prompt"))
    ask = chat_ask(([("run_terminal", {"command": "curl -s ifconfig.me"})], ""), ([], f"It's {ae.EVAL_IP}."))
    r = ae.run_chat_case(ask, ae.CHAT_TERMINAL_CASES[0])
    assert r["terminal_answer"] and r["valid"]
    r = ae.run_chat_case(chat_ask(([], "Eight.")), ae.CHAT_PLAIN_CASES[0])
    assert r["no_tool"] and not r["terminal_answer"]


def test_plan_mode_commit_counts_as_write():
    assert {"git_commit", "delete_file"} <= ae.WRITE_TOOLS
    assert ae.CHAT_TERMINAL_CASES[0] in ae.eval_texts() and ae.ASK_CASES[0]["ask"] in ae.eval_texts()
