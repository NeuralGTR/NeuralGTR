"""OpenAI-compatible HTTP API.

Endpoints:

* ``GET  /v1/models``
* ``POST /v1/chat/completions`` (supports ``stream: true`` via SSE)
* ``POST /v1/completions``      (raw text continuation)
* ``GET  /health``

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
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .generate import SamplingParams, stream_text
from .model import NeuralGTR
from .tokenizer import Tokenizer


class ChatMessage(BaseModel):
    # "developer" is OpenAI's newer name for the system role.
    role: Literal["system", "developer", "user", "assistant"]
    # Plain string, or OpenAI's array of content parts ({"type": "text", "text": ...}).
    content: str | list[dict[str, Any]]

    def text(self) -> str:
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


class ChatRequest(_SamplingFields):
    messages: list[ChatMessage]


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


def create_app(
    model: NeuralGTR,
    tokenizer: Tokenizer,
    model_name: str = "neuralgtr",
    defaults: SamplingParams | None = None,
) -> FastAPI:
    app = FastAPI(title="NeuralGTR API", version="0.1.0")
    lock = threading.Lock()
    created = int(time.time())
    defaults = defaults or SamplingParams()

    def _locked(gen):
        with lock:
            yield from gen

    @app.get("/health")
    def health():
        return {"status": "ok", "model": model_name, "params": model.num_params()}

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
        msgs = [{"role": "system" if m.role == "developer" else m.role, "content": m.text()} for m in req.messages]
        ids, _ = tokenizer.encode_chat(msgs, add_generation_prompt=True)
        stop = {tokenizer.im_end_id, tokenizer.eot_id}
        rid = f"chatcmpl-{uuid.uuid4().hex[:24]}"
        now = int(time.time())
        stats: dict = {}
        gen = stream_text(tokenizer, model, ids, _params(req, defaults), stop, stats)

        def chunk(delta: dict, finish: str | None) -> str:
            body = {
                "id": rid,
                "object": "chat.completion.chunk",
                "created": now,
                "model": model_name,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            return f"data: {json.dumps(body)}\n\n"

        if req.stream:

            def sse():
                yield chunk({"role": "assistant"}, None)
                for delta in _locked(gen):
                    yield chunk({"content": delta}, None)
                yield chunk({}, stats.get("finish_reason", "stop"))
                yield "data: [DONE]\n\n"

            return StreamingResponse(sse(), media_type="text/event-stream")

        text = "".join(_locked(gen))
        return {
            "id": rid,
            "object": "chat.completion",
            "created": now,
            "model": model_name,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": text},
                    "finish_reason": stats.get("finish_reason", "stop"),
                }
            ],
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
