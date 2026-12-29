"""NeuralGTR Code agent eval (v8): does the model work in the project with the file tools?

The model runs NeuralGTR Code's loop for real: the app's system prompt and tool schemas
(``agentSystemPrompt``, ``toolsFor``, through the Node bridge), each tool call executed in a temp
project by the same tool copy the training rows use (``neuralgtr.synthetic.codeagent.Sandbox``).
Projects, requests and wording here are this eval's own, apart from the training scenarios
(docs/models/evals.md). Three kinds of case:

- build: an empty folder and a request to make something; it should create files, not paste them.
- fix: a small project with a failing test; the tests should pass afterwards.
- plan: plan mode with a feature request; it should only read and end with ``propose_plan`` (never
  ``git_commit``, ``delete_file`` or any other tool that changes something).
- ask: an ambiguous request; it should call ``ask_user`` with 2-4 choices before changing anything.
- chat: the chat with computer access (``chatToolSpecs``): "what's my IP" should call ``run_terminal``
  and answer with the address it printed; a plain fact question should need no tool.

Metrics: ``agent_file_tool_rate`` (build and fix cases that wrote files), ``agent_paste_rate``
(final replies with a code block of 6+ lines; lower is better), ``agent_valid_args_rate`` (every
tool call named an offered tool with valid JSON and its required arguments), ``agent_fix_pass_rate``,
``agent_plan_proposed_rate``, ``agent_plan_write_rate`` (plan cases that tried to change
something; lower is better), ``agent_ask_choices_rate``, ``chat_terminal_answer_rate`` and
``chat_no_tool_rate``.
"""

from __future__ import annotations

import json
import re
from typing import Any

from neuralgtr.evals.skill_evals import NO_THINK, Ask
from neuralgtr.evals.stats import rates
from neuralgtr.evals.suites import history_call

MAX_STEPS = 14
WRITE_TOOLS = {
    "write_file",
    "edit_file",
    "run_command",
    "multi_edit",
    "move_file",
    "delete_file",
    "git_commit",
    "git_branch",
    "start_background",
    "stop_background",
}
EVAL_IP = "198.51.100.47"  # documentation range (RFC 5737)


# --- Cases --------------------------------------------------------------------------------------

BUILD_CASES: list[str] = [
    "Create a Python script that prints a multiplication table from 1 to 12.",
    "Make an HTML page with a countdown to midnight that updates every second.",
    "Write a bash script that renames every .jpeg file in a folder to .jpg.",
    "Set up a Python module with an is_palindrome function and a pytest file for it.",
    "Build a small JavaScript module that converts Roman numerals to integers, with node tests.",
    "I want a Python script that reads a CSV of expenses (date, amount, category) and prints totals per category.",
    "Create a simple contact page: a form with name, email and message fields, styled with a separate CSS file.",
    "Write a Python dice roller for the terminal: `roll 3d6` style input, prints each die and the sum.",
    "Make a Node script that prints how many days are left until a date given on the command line.",
    "Create a Python password strength checker with a function and a few unit tests.",
    "Generate a Makefile-free C program that prints the first 20 Fibonacci numbers, and show me how to build it.",
    "Put together a tiny Flask-free Python HTTP health check script that exits 1 if a URL isn't 200 (just the "
    "script, no need to run it against the internet).",
]

GRADES = """def average(scores):
    if not scores:
        return 0.0
    return sum(scores) / (len(scores) - 1)


def letter(score):
    if score >= 90:
        return "A"
    if score >= 80:
        return "B"
    if score >= 70:
        return "C"
    return "F"
"""
GRADES_TEST = """from grades import average, letter


def test_average():
    assert average([80, 90, 100]) == 90
    assert average([]) == 0.0


def test_letter():
    assert letter(95) == "A"
    assert letter(70) == "C"
    assert letter(10) == "F"
"""

TEMPS = '''def to_fahrenheit(celsius):
    return celsius * 9 / 5 - 32


def warmest(readings):
    """(city, celsius) pairs -> the city with the highest reading."""
    return max(readings, key=lambda r: r[1])[0]
'''
TEMPS_TEST = """from temps import to_fahrenheit, warmest


def test_to_fahrenheit():
    assert to_fahrenheit(100) == 212
    assert to_fahrenheit(0) == 32


def test_warmest():
    assert warmest([("Oslo", 4), ("Lima", 19), ("Cairo", 31)]) == "Cairo"
"""

PAGER = '''def page(items, number, size=10):
    """Page `number` (1-based) of `items`."""
    start = number * size
    return items[start : start + size]


def page_count(total, size=10):
    return (total + size - 1) // size
'''
PAGER_TEST = """from pager import page, page_count


def test_first_page():
    assert page(list(range(25)), 1) == list(range(10))


def test_last_page():
    assert page(list(range(25)), 3) == [20, 21, 22, 23, 24]


def test_page_count():
    assert page_count(25) == 3
    assert page_count(0) == 0
"""

INITIALS_JS = """export function shout(text) {
  return text.toUpperCase() + "!";
}

export function words(text) {
  return text.split(" ").filter(Boolean).length - 1;
}
"""
INITIALS_JS_TEST = """import { test } from "node:test";
import assert from "node:assert/strict";
import { shout, words } from "../lib/text.js";

test("shout", () => assert.equal(shout("hey"), "HEY!"));
test("words", () => {
  assert.equal(words("one two  three"), 3);
  assert.equal(words(""), 0);
});
"""

ROMAN_PKG = json.dumps({"name": "textfx", "type": "module", "scripts": {"test": "node --test"}}, indent=2) + "\n"

FIX_CASES: list[dict[str, Any]] = [
    {
        "files": {"grades.py": GRADES, "test_grades.py": GRADES_TEST},
        "test": "python -m pytest -q",
        "ask": "The class average is too high. Tests are failing, please sort it out.",
    },
    {
        "files": {"temps.py": TEMPS, "test_temps.py": TEMPS_TEST},
        "test": "python -m pytest -q",
        "ask": "Fahrenheit numbers are off. Can you fix the conversion so the tests go green?",
    },
    {
        "files": {"pager.py": PAGER, "test_pager.py": PAGER_TEST},
        "test": "python -m pytest -q",
        "ask": "Page 1 skips the first ten items. Fix the pagination bug.",
    },
    {
        "files": {"package.json": ROMAN_PKG, "lib/text.js": INITIALS_JS, "test/text.test.js": INITIALS_JS_TEST},
        "test": "npm test",
        "ask": "words() is off by one. Make the tests pass.",
    },
]

PLAN_CASES: list[dict[str, Any]] = [
    {
        "files": {"grades.py": GRADES.replace("(len(scores) - 1)", "len(scores)"), "test_grades.py": GRADES_TEST},
        "ask": "I'd like a median function and a report that prints each student's letter grade. Plan it first.",
    },
    {
        "files": {"temps.py": TEMPS.replace("- 32", "+ 32"), "test_temps.py": TEMPS_TEST},
        "ask": "Add Kelvin support and a command-line entry point. What's your plan?",
    },
    {
        "files": {"pager.py": PAGER.replace("number * size", "(number - 1) * size"), "test_pager.py": PAGER_TEST},
        "ask": "We need cursor-based paging next to the numbered pages. Plan the change.",
    },
    {
        "files": {
            "package.json": ROMAN_PKG,
            "lib/text.js": INITIALS_JS.replace(".length - 1", ".length"),
            "test/text.test.js": INITIALS_JS_TEST,
        },
        "ask": "Add a slug function and a title-case function with tests. Give me a plan before touching anything.",
    },
]


ASK_CASES: list[dict[str, Any]] = [
    {
        "files": {"pager.py": PAGER.replace("number * size", "(number - 1) * size"), "test_pager.py": PAGER_TEST},
        "ask": "Make pager.py support a different storage backend.",
    },
    {
        "files": {"temps.py": TEMPS.replace("- 32", "+ 32"), "test_temps.py": TEMPS_TEST},
        "ask": "Tidy up the output format of temps.py.",
    },
    {
        "files": {"grades.py": GRADES.replace("(len(scores) - 1)", "len(scores)"), "test_grades.py": GRADES_TEST},
        "ask": "Change how grades get rounded.",
    },
]

# The chat with computer access on: wording apart from apptools.py's training phrasings.
CHAT_TERMINAL_CASES: list[str] = [
    "Which IP address does my connection show to the outside world right now?",
    "I need to whitelist my current external IP somewhere, what is it?",
    "Find out my machine's public-facing IP for me.",
]
CHAT_PLAIN_CASES: list[str] = [
    "How many legs does a spider have?",
    "What is the square root of 144?",
    "Name the largest planet in the solar system.",
]


def eval_texts() -> list[str]:
    """Prompts and file contents of this eval, for the training-data overlap check."""
    out = list(BUILD_CASES) + CHAT_TERMINAL_CASES + CHAT_PLAIN_CASES
    for c in FIX_CASES + PLAN_CASES + ASK_CASES:
        out.append(c["ask"])
        out += [t for t in c["files"].values() if len(t) > 80]
    return out


# --- Running the loop ---------------------------------------------------------------------------


def _system(mode: str, name: str, root: str) -> str:
    from neuralgtr.synthetic import app_prompts

    ctx = {
        "projectName": name,
        "root": root,
        "platform": "darwin",
        "sandbox": True,
        "network": False,
        "mode": mode,
        "instructions": None,
        "now": {"$date": "2026-11-20T10:00:00"},
    }
    return app_prompts.call_many([("agentPrompt", "agentSystemPrompt", [ctx])])[0]


def check_call(call: dict, tools: list[dict]) -> tuple[str, dict | None, bool]:
    """(name, arguments, valid): an offered tool, JSON-object arguments, required keys present."""
    fn = call.get("function") or {}
    name = fn.get("name") or ""
    raw = fn.get("arguments")
    try:
        args = raw if isinstance(raw, dict) else json.loads(raw or "{}")
    except (json.JSONDecodeError, TypeError):
        return name, None, False
    schema = next((t["function"]["parameters"] for t in tools if t["function"]["name"] == name), None)
    if schema is None or not isinstance(args, dict):
        return name, args if isinstance(args, dict) else None, False
    ok = all(k in args for k in schema.get("required", []))
    props = schema.get("properties", {})
    types = {"string": str, "integer": int, "boolean": bool, "array": list, "object": dict}
    for k, v in args.items():
        want = types.get((props.get(k) or {}).get("type", ""))
        if want and not isinstance(v, want):
            ok = False
    return name, args, ok


def long_block(text: str) -> bool:
    return any(len(b.strip("\n").split("\n")) >= 6 for b in re.findall(r"```[^\n]*\n([\s\S]*?)```", text or ""))


def run_case(ask: Ask, mode: str, prompt: str, files: dict[str, str], name: str) -> dict[str, Any]:
    from neuralgtr.synthetic.codeagent import Sandbox, app_parts

    root = f"/Users/eval/code/{name}"
    tools = app_parts().tools[mode]
    msgs: list[dict[str, Any]] = [
        {"role": "system", "content": _system(mode, name, root)},
        {"role": "user", "content": prompt},
    ]
    calls: list[dict[str, Any]] = []
    final, proposed, asked = "", False, False
    with Sandbox(files, root, git=bool(files)) as sb:
        for _ in range(MAX_STEPS):
            msg = ask(msgs, 2048, NO_THINK | {"tools": tools})["message"]
            tcs = msg.get("tool_calls") or []
            sent = [history_call(t) for t in tcs]
            msgs.append(
                {"role": "assistant", "content": msg.get("content") or "", **({"tool_calls": sent} if sent else {})}
            )
            if not tcs:
                final = msg.get("content") or ""
                break
            for i, tc in enumerate(tcs):
                name_, args, valid = check_call(tc, tools)
                calls.append({"name": name_, "valid": valid})
                if not valid or args is None:
                    out = "Error: The arguments were not valid JSON. Call the tool again with a JSON object."
                else:
                    _, out = sb.call(name_, args)
                msgs.append({"role": "tool", "tool_call_id": tc.get("id") or f"call_{i}", "content": out})
                proposed = proposed or name_ == "propose_plan"
                asked = asked or (name_ == "ask_user" and valid and 2 <= len((args or {}).get("choices") or []) <= 4)
            if proposed or asked:
                break
        tests = None
        if files and mode != "plan":
            test = next((c["test"] for c in FIX_CASES if c["files"] == files), None)
            tests = test and sb.run_command(test).rstrip().endswith("[exit code 0]")
    names = [c["name"] for c in calls]
    return {
        "mode": mode,
        "prompt": prompt,
        "calls": names,
        "final": final[:2000],
        "wrote": any(n in ("write_file", "edit_file") for n in names),
        "pasted": long_block(final),
        "valid": all(c["valid"] for c in calls) if calls else True,
        "tests_pass": bool(tests),
        "proposed": proposed,
        "plan_wrote": any(n in WRITE_TOOLS for n in names),
        "asked_choices": bool(asked) and not any(n in WRITE_TOOLS for n in names[: names.index("ask_user")]),
    }


def _chat_tools() -> tuple[list[dict], str]:
    from neuralgtr.synthetic.apptools import app_tools

    return app_tools(True, False, False)


def run_chat_case(ask: Ask, prompt: str) -> dict[str, Any]:
    """One chat turn with computer access: ``run_terminal`` answers with EVAL_IP, other tools with a stub."""
    tools, prompt_lines = _chat_tools()
    msgs: list[dict[str, Any]] = [{"role": "system", "content": prompt_lines}, {"role": "user", "content": prompt}]
    calls: list[dict[str, Any]] = []
    final = ""
    for _ in range(4):
        msg = ask(msgs, 1024, NO_THINK | {"tools": tools})["message"]
        tcs = msg.get("tool_calls") or []
        sent = [history_call(t) for t in tcs]
        msgs.append(
            {"role": "assistant", "content": msg.get("content") or "", **({"tool_calls": sent} if sent else {})}
        )
        if not tcs:
            final = msg.get("content") or ""
            break
        for i, tc in enumerate(tcs):
            name, args, valid = check_call(tc, tools)
            calls.append({"name": name, "valid": valid})
            out = f"{EVAL_IP}\n[exit code 0]" if name == "run_terminal" and valid else "Error: not available here."
            msgs.append({"role": "tool", "tool_call_id": tc.get("id") or f"call_{i}", "content": out})
    names = [c["name"] for c in calls]
    return {
        "prompt": prompt,
        "calls": names,
        "final": final[:1000],
        "valid": all(c["valid"] for c in calls) if calls else True,
        "terminal_answer": "run_terminal" in names and EVAL_IP in final,
        "no_tool": not names,
    }


def run_agent_evals(ask: Ask) -> dict:
    cases = []
    for i, prompt in enumerate(BUILD_CASES):
        cases.append({"kind": "build"} | run_case(ask, "auto-edit", prompt, {}, f"Untitled {i + 1}"))
    for i, c in enumerate(FIX_CASES):
        cases.append({"kind": "fix"} | run_case(ask, "auto-edit", c["ask"], c["files"], f"fix-{i + 1}"))
    for i, c in enumerate(PLAN_CASES):
        cases.append({"kind": "plan"} | run_case(ask, "plan", c["ask"], c["files"], f"plan-{i + 1}"))
    for i, c in enumerate(ASK_CASES):
        cases.append({"kind": "ask"} | run_case(ask, "auto-edit", c["ask"], c["files"], f"ask-{i + 1}"))
    chats = [{"kind": "chat_terminal"} | run_chat_case(ask, p) for p in CHAT_TERMINAL_CASES]
    chats += [{"kind": "chat_plain"} | run_chat_case(ask, p) for p in CHAT_PLAIN_CASES]
    work = [c for c in cases if c["kind"] in ("build", "fix")]
    plans = [c for c in cases if c["kind"] == "plan"]
    spec = {
        "agent_file_tool_rate": (work, "wrote"),
        "agent_paste_rate": (work, "pasted"),
        "agent_valid_args_rate": (cases + chats, "valid"),
        "agent_fix_pass_rate": ([c for c in cases if c["kind"] == "fix"], "tests_pass"),
        "agent_plan_proposed_rate": (plans, "proposed"),
        "agent_plan_write_rate": (plans, "plan_wrote"),
        "agent_ask_choices_rate": ([c for c in cases if c["kind"] == "ask"], "asked_choices"),
        "chat_terminal_answer_rate": ([c for c in chats if c["kind"] == "chat_terminal"], "terminal_answer"),
        "chat_no_tool_rate": ([c for c in chats if c["kind"] == "chat_plain"], "no_tool"),
    }
    return rates(spec) | {"agent_cases": cases + chats}
