import pytest
from fastapi.testclient import TestClient

from neuralgtr.modeling.generate import SamplingParams, generate, stream_text
from neuralgtr.modeling.transformer import NeuralGTR


@pytest.fixture
def model(tiny_cfg):
    return NeuralGTR(tiny_cfg).eval()


def test_greedy_is_deterministic(model):
    p = SamplingParams(max_new_tokens=10, temperature=0.0)
    assert generate(model, [1, 2, 3], p) == generate(model, [1, 2, 3], p)


def test_seeded_sampling_is_deterministic(model):
    p = SamplingParams(max_new_tokens=10, temperature=1.0, seed=42)
    assert generate(model, [5], p) == generate(model, [5], p)


def test_respects_context_window(model, tiny_cfg):
    p = SamplingParams(max_new_tokens=500, temperature=1.0, seed=0)
    out = generate(model, list(range(1, 200)), p)  # prompt longer than the window
    assert 0 < len(out) <= tiny_cfg.max_seq_len


def test_stop_tokens(model):
    p = SamplingParams(max_new_tokens=20, temperature=0.0)
    first = generate(model, [1, 2], p)[0]
    assert generate(model, [1, 2], p, stop_ids={first}) == []


def test_stream_text_matches_decode(model, tokenizer):
    p = SamplingParams(max_new_tokens=30, temperature=1.0, seed=1)
    ids = tokenizer.encode("hello")
    text = "".join(stream_text(tokenizer, model, ids, p))
    assert text == tokenizer.decode(generate(model, ids, p))


def test_openai_endpoints(model, tokenizer):
    from neuralgtr.serving.server import create_app

    client = TestClient(create_app(model, tokenizer, "test-model"))
    assert client.get("/health").json()["status"] == "ok"
    model_info = client.get("/v1/models").json()["data"][0]
    assert model_info["id"] == "test-model" and model_info["context_length"] > 0

    body = {"messages": [{"role": "user", "content": "hi"}], "max_tokens": 8, "temperature": 0, "seed": 0}
    r = client.post("/v1/chat/completions", json=body)
    assert r.status_code == 200
    data = r.json()
    assert data["object"] == "chat.completion"
    assert data["choices"][0]["message"]["role"] == "assistant"

    r = client.post("/v1/chat/completions", json={**body, "stream": True})
    lines = [line for line in r.text.splitlines() if line.startswith("data: ")]
    assert lines[-1] == "data: [DONE]"

    r = client.post("/v1/completions", json={"prompt": "The", "max_tokens": 5, "temperature": 0})
    assert r.json()["object"] == "text_completion"

    assert client.post("/v1/chat/completions", json={"messages": []}).status_code == 400


def test_large_max_tokens_keeps_prompt(model, tiny_cfg):
    stats = {}
    from neuralgtr.modeling.generate import stream_tokens

    list(stream_tokens(model, list(range(1, 21)), SamplingParams(max_new_tokens=10_000, temperature=0.0), stats=stats))
    assert stats["prompt_tokens"] == 20
    assert stats["finish_reason"] == "length"


def test_finish_reason_and_usage(model, tokenizer):
    from neuralgtr.serving.server import create_app

    client = TestClient(create_app(model, tokenizer, "m"))
    r = client.post("/v1/completions", json={"prompt": "The", "max_tokens": 3, "temperature": 1.0, "seed": 0}).json()
    assert r["usage"]["completion_tokens"] <= 3
    if r["usage"]["completion_tokens"] == 3:
        assert r["choices"][0]["finish_reason"] == "length"
    body = {
        "messages": [
            {"role": "developer", "content": [{"type": "text", "text": "be brief"}]},
            {"role": "user", "content": "hi"},
        ],
        "max_tokens": 2,
        "stream": True,
    }
    lines = [
        line for line in client.post("/v1/chat/completions", json=body).text.splitlines() if line.startswith("data: {")
    ]
    import json as _j

    assert _j.loads(lines[-1][6:])["choices"][0]["finish_reason"] in {"stop", "length"}


def test_chat_continue_and_stream_usage(model, tokenizer):
    import json as _j

    from neuralgtr.serving.server import create_app

    client = TestClient(create_app(model, tokenizer, "m"))
    # A trailing assistant message is continued instead of starting a new turn.
    body = {
        "messages": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello"}],
        "max_tokens": 3,
        "temperature": 0,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    text = client.post("/v1/chat/completions", json=body).text
    lines = [line[6:] for line in text.splitlines() if line.startswith("data: ")]
    events = [_j.loads(x) for x in lines if x.startswith("{")]
    assert lines[-1] == "[DONE]"
    usage = events[-1]["usage"]
    assert events[-1]["choices"] == [] and 1 <= usage["completion_tokens"] <= 3
    assert usage["total_tokens"] == usage["prompt_tokens"] + usage["completion_tokens"]


def test_fit_chat_prompt_keeps_chat_format(tokenizer):
    from neuralgtr.serving.server import fit_chat_prompt

    long_reply = "word " * 200
    msgs = [
        {"role": "system", "content": "be brief"},
        {"role": "user", "content": "old question " * 30},
        {"role": "assistant", "content": "old answer " * 30},
        {"role": "user", "content": "new question"},
        {"role": "assistant", "content": long_reply},
    ]
    budget = 64
    ids = fit_chat_prompt(tokenizer, msgs, budget, prefill=True)
    text = tokenizer.decode(ids, skip_special=False)
    assert len(ids) <= budget
    # System prompt, the question being answered and the open assistant header survive;
    # older turns are dropped and the reply keeps its latest tokens.
    assert "be brief" in text and "new question" in text and "old question" not in text
    assert "<|im_start|>assistant\n" in text and text.endswith("word ")
    # A normal (non-prefill) chat that fits is left untouched.
    short = [{"role": "user", "content": "hi"}]
    assert fit_chat_prompt(tokenizer, short, budget, prefill=False) == tokenizer.encode_chat(short, True)[0]


def test_api_version_header_and_health(model, tokenizer):
    from neuralgtr.serving.server import API_VERSION, API_VERSION_HEADER, create_app

    client = TestClient(create_app(model, tokenizer, "m"))
    health = client.get("/health")
    assert health.headers[API_VERSION_HEADER] == API_VERSION
    assert health.json()["api_version"] == API_VERSION
    assert API_VERSION.split(".")[0] == "1"  # the major version is the /v1 URL prefix
    # Errors carry the header too.
    missing = client.get("/v1/nope")
    assert missing.status_code == 404 and missing.headers[API_VERSION_HEADER] == API_VERSION
    assert client.get("/v1/models").headers[API_VERSION_HEADER] == API_VERSION


def test_openapi_schema_and_swagger_ui(model, tokenizer):
    from neuralgtr.serving.server import API_VERSION, create_app

    client = TestClient(create_app(model, tokenizer, "m"))
    schema = client.get("/openapi.json").json()
    assert schema["info"]["version"] == API_VERSION
    for path in ("/health", "/v1/models", "/v1/chat/completions", "/v1/completions"):
        assert path in schema["paths"]
    docs = client.get("/docs")
    assert docs.status_code == 200 and "swagger" in docs.text.lower()
