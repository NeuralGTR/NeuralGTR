"""OpenAI-compatible HTTP API.

Endpoints:

* ``GET  /v1/models``
* ``POST /v1/chat/completions`` (supports ``stream: true`` via SSE, and ``tools``)
* ``POST /v1/completions``      (raw text continuation)
* ``GET  /health``

Versioning: the URL carries the major version (``/v1``). Within a major version the
API only grows (new endpoints, new optional fields); anything that would break a
client goes to ``/v2`` while ``/v1`` keeps working. Every response carries
``X-NeuralGTR-API-Version: <API_VERSION>``, and ``/health`` reports it too.

Run::

    neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt --port 8000

The server binds to 127.0.0.1 by default. Generation is serialized with a
lock: one request runs on the model at a time. Sampling fields omitted from a
request fall back to the server defaults (the ``serve`` CLI flags).
"""

from __future__ import annotations

import dataclasses
import json
import threading
import time
import uuid
from importlib.metadata import PackageNotFoundError
from importlib.metadata import version as package_version
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from neuralgtr.modeling.generate import SamplingParams, prompt_budget, stream_text
from neuralgtr.modeling.tokenizer import Tokenizer
from neuralgtr.modeling.transformer import NeuralGTR
from neuralgtr.serving.tools import parse_tool_calls, render_messages


class ChatMessage(BaseModel):
    # "developer" is OpenAI's newer name for the system role.
    role: Literal["system", "developer", "user", "assistant", "tool"]
    # Plain string, or OpenAI's array of content parts ({"type": "text", "text": ...}).
    content: str | list[dict[str, Any]] | None = None
    # Assistant turns that called tools, and the id a tool result answers (OpenAI format).
    tool_calls: list[dict[str, Any]] | None = None
    tool_call_id: str | None = None

    def text(self) -> str:
        if self.content is None:
            return ""
        if isinstance(self.content, str):
            return self.content
        return "".join(p.get("text", "") for p in self.content if p.get("type") == "text")


class _SamplingFields(BaseModel):
    model: str | None = None
    max_tokens: int | None = Field(None, ge=1, le=8192)
    temperature: float | None = Field(None, ge=0.0, le=5.0)
    top_p: float | None = Field(None, gt=0.0, le=1.0)
    top_k: int | None = Field(None, ge=0)
    repetition_penalty: float | None = Field(None, gt=0.0)
    seed: int | None = None
    stream: bool = False


class StreamOptions(BaseModel):
    include_usage: bool = False


class ChatRequest(_SamplingFields):
    messages: list[ChatMessage]
    stream_options: StreamOptions | None = None
    # OpenAI function calling: [{"type": "function", "function": {name, description, parameters}}].
    tools: list[dict[str, Any]] | None = None
    tool_choice: str | dict[str, Any] | None = None


class CompletionRequest(_SamplingFields):
    prompt: str


def _params(req: _SamplingFields, defaults: SamplingParams) -> SamplingParams:
    overrides = {
        "max_new_tokens": req.max_tokens,
        "temperature": req.temperature,
        "top_k": req.top_k,
        "top_p": req.top_p,
        "repetition_penalty": req.repetition_penalty,
        "seed": req.seed,
    }
    return dataclasses.replace(defaults, **{k: v for k, v in overrides.items() if v is not None})


def _usage(stats: dict) -> dict:
    p, c = stats.get("prompt_tokens", 0), stats.get("completion_tokens", 0)
    return {"prompt_tokens": p, "completion_tokens": c, "total_tokens": p + c}


def fit_chat_prompt(tokenizer: Tokenizer, msgs: list[dict[str, str]], budget: int, prefill: bool) -> list[int]:
    """Encode a chat so it fits ``budget`` tokens without breaking the chat format.

    Cutting raw tokens from the front would drop the system prompt, the question and
    the turn headers. Instead the oldest non-system messages go first, keeping the
    final turn (and, when continuing a reply, the user message it answers). A reply
    being continued that is still too long keeps its header and only its latest tokens.
    """

    def encode(ms: list[dict[str, str]]) -> list[int]:
        return tokenizer.encode_chat(ms, add_generation_prompt=not prefill, continue_final_message=prefill)[0]

    msgs = list(msgs)
    ids = encode(msgs)
    keep = 2 if prefill and len(msgs) >= 2 and msgs[-2]["role"] == "user" else 1
    while len(ids) > budget:
        drop = next((i for i, m in enumerate(msgs[: len(msgs) - keep]) if m["role"] != "system"), None)
        if drop is None:
            break
        del msgs[drop]
        ids = encode(msgs)
    if len(ids) > budget and prefill:
        head = encode(msgs[:-1] + [{"role": "assistant", "content": ""}])
        room = budget - len(head)
        if room > 0:
            ids = head + tokenizer.encode(msgs[-1]["content"])[-room:]
    return ids  # stream_tokens still front-truncates if even this doesn't fit


# Major.minor of the HTTP API: the major is the URL prefix (/v1); the minor goes up
# with each backwards-compatible addition. See docs/models/api.md#versioning.
API_VERSION = "1.1"
API_VERSION_HEADER = "X-NeuralGTR-API-Version"

try:
    SERVER_VERSION = package_version("neuralgtr")
except PackageNotFoundError:  # running from a source tree without an install
    SERVER_VERSION = "0.0.0"


def create_app(
    model: NeuralGTR,
    tokenizer: Tokenizer,
    model_name: str = "neuralgtr",
    defaults: SamplingParams | None = None,
) -> FastAPI:
    app = FastAPI(title="NeuralGTR API", version=API_VERSION)

    @app.middleware("http")
    async def api_version_header(request: Request, call_next):
        response = await call_next(request)
        response.headers[API_VERSION_HEADER] = API_VERSION
        return response

    lock = threading.Lock()
    created = int(time.time())
    defaults = defaults or SamplingParams()

    def _locked(gen):
        with lock:
            yield from gen

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "model": model_name,
            "params": model.num_params(),
            "api_version": API_VERSION,
            "server_version": SERVER_VERSION,
        }

    @app.get("/v1/models")
    def models():
        return {
            "object": "list",
            "data": [
                {
                    "id": model_name,
                    "object": "model",
                    "created": created,
                    "owned_by": "neuralgtr",
                    "context_length": model.cfg.max_seq_len,
                }
            ],
        }

    @app.post("/v1/chat/completions")
    def chat(req: ChatRequest):
        if not req.messages:
            raise HTTPException(400, "messages must not be empty")
        raw = [
            {"role": "system" if m.role == "developer" else m.role, "content": m.text(), "tool_calls": m.tool_calls}
            for m in req.messages
        ]
        tools = req.tools if req.tools and req.tool_choice != "none" else None
        msgs = render_messages(raw, tools)
        # A trailing assistant message is a prefix to continue (like llama.cpp's server
        # and Hugging Face's continue_final_message), e.g. a reply cut off by max_tokens.
        prefill = msgs[-1]["role"] == "assistant"
        params = _params(req, defaults)
        ids = fit_chat_prompt(tokenizer, msgs, prompt_budget(model.cfg.max_seq_len, params.max_new_tokens), prefill)
        stop = {tokenizer.im_end_id, tokenizer.eot_id}
        rid = f"chatcmpl-{uuid.uuid4().hex[:24]}"
        now = int(time.time())
        stats: dict = {}
        gen = stream_text(tokenizer, model, ids, params, stop, stats)

        def chunk(delta: dict, finish: str | None) -> str:
            body = {
                "id": rid,
                "object": "chat.completion.chunk",
                "created": now,
                "model": model_name,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            return f"data: {json.dumps(body)}\n\n"

        def finish_reason(calls: list) -> str:
            return "tool_calls" if calls else stats.get("finish_reason", "stop")

        if req.stream:

            def sse():
                yield chunk({"role": "assistant"}, None)
                calls: list = []
                if tools:
                    # A tool call is only known once it is complete, so with tools the
                    # reply is generated first and then sent as content plus tool_calls.
                    text, calls = parse_tool_calls("".join(_locked(gen)))
                    if text:
                        yield chunk({"content": text}, None)
                    if calls:
                        yield chunk({"tool_calls": [c | {"index": i} for i, c in enumerate(calls)]}, None)
                else:
                    for delta in _locked(gen):
                        yield chunk({"content": delta}, None)
                yield chunk({}, finish_reason(calls))
                if req.stream_options and req.stream_options.include_usage:
                    # OpenAI's format: a last chunk with empty choices and the usage totals.
                    body = {"id": rid, "object": "chat.completion.chunk", "created": now, "model": model_name}
                    yield f"data: {json.dumps(body | {'choices': [], 'usage': _usage(stats)})}\n\n"
                yield "data: [DONE]\n\n"

            return StreamingResponse(sse(), media_type="text/event-stream")

        text = "".join(_locked(gen))
        calls: list = []
        if tools:
            text, calls = parse_tool_calls(text)
        message: dict[str, Any] = {"role": "assistant", "content": text or (None if calls else "")}
        if calls:
            message["tool_calls"] = calls
        return {
            "id": rid,
            "object": "chat.completion",
            "created": now,
            "model": model_name,
            "choices": [{"index": 0, "message": message, "finish_reason": finish_reason(calls)}],
            "usage": _usage(stats),
        }

    @app.post("/v1/completions")
    def completions(req: CompletionRequest):
        ids = tokenizer.encode(req.prompt) or [tokenizer.eot_id]
        rid = f"cmpl-{uuid.uuid4().hex[:24]}"
        now = int(time.time())
        stats: dict = {}
        gen = stream_text(tokenizer, model, ids, _params(req, defaults), {tokenizer.eot_id}, stats)

        def chunk(text: str, finish: str | None) -> str:
            body = {
                "id": rid,
                "object": "text_completion",
                "created": now,
                "model": model_name,
                "choices": [{"index": 0, "text": text, "finish_reason": finish}],
            }
            return f"data: {json.dumps(body)}\n\n"

        if req.stream:

            def sse():
                for delta in _locked(gen):
                    yield chunk(delta, None)
                yield chunk("", stats.get("finish_reason", "stop"))
                yield "data: [DONE]\n\n"

            return StreamingResponse(sse(), media_type="text/event-stream")

        text = "".join(_locked(gen))
        return {
            "id": rid,
            "object": "text_completion",
            "created": now,
            "model": model_name,
            "choices": [{"index": 0, "text": text, "finish_reason": stats.get("finish_reason", "stop")}],
            "usage": _usage(stats),
        }

    return app
