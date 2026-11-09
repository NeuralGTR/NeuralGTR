import pytest
from fastapi.testclient import TestClient

from neuralgtr.generate import SamplingParams, generate, stream_text
from neuralgtr.model import NeuralGTR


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
    from neuralgtr.server import create_app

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
    from neuralgtr.generate import stream_tokens

    list(stream_tokens(model, list(range(1, 21)), SamplingParams(max_new_tokens=10_000, temperature=0.0), stats=stats))
    assert stats["prompt_tokens"] == 20
    assert stats["finish_reason"] == "length"


def test_finish_reason_and_usage(model, tokenizer):
    from neuralgtr.server import create_app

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
