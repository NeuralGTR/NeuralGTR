import json

import pytest

from neuralgtr.modeling.transformer import NeuralGTR
from neuralgtr.serving.tools import parse_tool_calls, render_messages

TOOL = {
    "type": "function",
    "function": {"name": "get_weather", "description": "Weather for a city", "parameters": {"type": "object"}},
}


def test_render_puts_tools_in_system_prompt():
    out = render_messages([{"role": "system", "content": "Be brief."}, {"role": "user", "content": "hi"}], [TOOL])
    assert out[0]["role"] == "system" and out[0]["content"].startswith("Be brief.")
    assert '"name": "get_weather"' in out[0]["content"] and "<tool_call>" in out[0]["content"]
    assert render_messages([{"role": "user", "content": "hi"}], None) == [{"role": "user", "content": "hi"}]


def test_render_tool_calls_and_results():
    call = {"id": "c1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city": "Oslo"}'}}
    msgs = [
        {"role": "user", "content": "Weather?"},
        {"role": "assistant", "content": "", "tool_calls": [call]},
        {"role": "tool", "content": "5C"},
        {"role": "tool", "content": "rain"},
    ]
    out = render_messages(msgs, [TOOL])
    assert out[2]["content"] == '<tool_call>\n{"name": "get_weather", "arguments": {"city": "Oslo"}}\n</tool_call>'
    assert out[3] == {
        "role": "user",
        "content": "<tool_response>\n5C\n</tool_response>\n<tool_response>\nrain\n</tool_response>",
    }


def test_parse_tool_calls():
    text, calls = parse_tool_calls(
        'Let me check.\n<tool_call>\n{"name": "get_weather", "arguments": {"city": "Oslo"}}\n</tool_call>'
    )
    assert text == "Let me check."
    assert calls[0]["function"]["name"] == "get_weather"
    assert json.loads(calls[0]["function"]["arguments"]) == {"city": "Oslo"}
    # Unclosed at the end of generation still counts; broken JSON stays text.
    assert parse_tool_calls('<tool_call>{"name": "f", "arguments": {}}')[1]
    assert parse_tool_calls("<tool_call>{oops</tool_call>") == ("<tool_call>{oops</tool_call>", [])


@pytest.fixture
def model(tiny_cfg):
    return NeuralGTR(tiny_cfg).eval()


def test_server_accepts_tools(model, tokenizer):
    from fastapi.testclient import TestClient

    from neuralgtr.serving.server import create_app

    client = TestClient(create_app(model, tokenizer, "m"))
    body = {
        "messages": [
            {"role": "user", "content": "Weather?"},
            {
                "role": "assistant",
                "content": None,
                "tool_calls": [{"id": "c", "type": "function", "function": {"name": "get_weather", "arguments": "{}"}}],
            },
            {"role": "tool", "tool_call_id": "c", "content": "5C"},
        ],
        "tools": [TOOL],
        "max_tokens": 4,
    }
    r = client.post("/v1/chat/completions", json=body)
    assert r.status_code == 200 and r.json()["choices"][0]["finish_reason"] in {"stop", "length", "tool_calls"}
    r = client.post("/v1/chat/completions", json=body | {"stream": True})
    assert r.status_code == 200 and r.text.rstrip().endswith("data: [DONE]")
