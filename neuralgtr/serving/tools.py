"""Function (tool) calling in the Hermes / Qwen chat format.

Open models trained for tools (Qwen, Hermes, many Llama fine-tunes) all read and
write the same plain-text protocol inside ChatML, so we use it too:

* the available tools go into the system prompt as JSON inside ``<tools>`` tags;
* the model calls one by writing ``<tool_call>{"name": ..., "arguments": {...}}</tool_call>``;
* a tool's result comes back as a user turn wrapped in ``<tool_response>`` tags.

``render_messages`` turns OpenAI-style messages (``tools``, assistant ``tool_calls``,
``role: "tool"``) into plain ChatML messages, and ``parse_tool_calls`` turns the
model's output back into OpenAI ``tool_calls``.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

TOOL_CALL_RE = re.compile(r"<tool_call>\s*(.*?)\s*(?:</tool_call>|$)", re.DOTALL)


def tools_prompt(tools: list[dict[str, Any]]) -> str:
    """The system-prompt block that tells the model which functions it can call."""
    specs = "\n".join(json.dumps(t.get("function", t), ensure_ascii=False) for t in tools)
    return (
        "# Tools\n\n"
        "You may call one or more functions to assist with the user query.\n\n"
        "You are provided with function signatures within <tools></tools> XML tags:\n"
        f"<tools>\n{specs}\n</tools>\n\n"
        "For each function call, return a json object with function name and arguments "
        "within <tool_call></tool_call> XML tags:\n"
        '<tool_call>\n{"name": <function-name>, "arguments": <args-json-object>}\n</tool_call>'
    )


def _call_text(call: dict[str, Any]) -> str:
    fn = call.get("function", call)
    args = fn.get("arguments", {})
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except json.JSONDecodeError:
            pass
    return f"<tool_call>\n{json.dumps({'name': fn.get('name'), 'arguments': args}, ensure_ascii=False)}\n</tool_call>"


def render_messages(msgs: list[dict[str, Any]], tools: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    """OpenAI-style messages (with tools) -> plain ``{role, content}`` ChatML messages."""
    out: list[dict[str, str]] = []
    if tools:
        block = tools_prompt(tools)
        if msgs and msgs[0]["role"] == "system":
            out.append({"role": "system", "content": f"{msgs[0]['content']}\n\n{block}"})
            msgs = msgs[1:]
        else:
            out.append({"role": "system", "content": block})
    for m in msgs:
        role, content = m["role"], m.get("content") or ""
        if role == "assistant" and m.get("tool_calls"):
            calls = "\n".join(_call_text(c) for c in m["tool_calls"])
            out.append({"role": "assistant", "content": f"{content}\n{calls}".strip()})
        elif role == "tool":
            response = f"<tool_response>\n{content}\n</tool_response>"
            # Consecutive tool results share one user turn, as in Qwen's template.
            if out and out[-1]["role"] == "user" and out[-1]["content"].startswith("<tool_response>"):
                out[-1] = {"role": "user", "content": f"{out[-1]['content']}\n{response}"}
            else:
                out.append({"role": "user", "content": response})
        else:
            out.append({"role": role, "content": content})
    return out


def parse_tool_calls(text: str) -> tuple[str, list[dict[str, Any]]]:
    """Splits model output into its text and OpenAI ``tool_calls`` (unparseable calls stay text)."""
    calls: list[dict[str, Any]] = []
    for raw in TOOL_CALL_RE.findall(text):
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if not isinstance(obj, dict) or not isinstance(obj.get("name"), str):
            continue
        args = obj.get("arguments", {})
        calls.append(
            {
                "id": f"call_{uuid.uuid4().hex[:24]}",
                "type": "function",
                "function": {
                    "name": obj["name"],
                    "arguments": args if isinstance(args, str) else json.dumps(args, ensure_ascii=False),
                },
            }
        )
    if not calls:
        return text, []
    return TOOL_CALL_RE.sub("", text).strip(), calls
