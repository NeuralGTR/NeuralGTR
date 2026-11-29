# Inference and API

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

Two ways to use a trained checkpoint: from the terminal, or through an OpenAI-compatible HTTP
server that the web app (and any OpenAI client) can talk to.

## CLI

```bash
uv run neuralgtr generate --checkpoint checkpoints/gtr-1-nano/model.pt --prompt "Once upon a time"
uv run neuralgtr chat --checkpoint checkpoints/gtr-1-nano-chat/model.pt [--system "..."]
```

Chat commands: `/reset` clears history, `/exit` quits.

`--checkpoint` accepts a training checkpoint (`.pt`) or an exported directory.

## Exporting (safetensors)

```bash
uv run neuralgtr export --checkpoint checkpoints/gtr-1-nano-chat/model.pt --out exports/gtr-1-nano-chat
uv run neuralgtr serve  --checkpoint exports/gtr-1-nano-chat
```

An export directory holds `model.safetensors` (weights only), `config.json` and
`tokenizer.json`, so it is self-contained. Use exports, not `.pt` files, to share
or deploy a model: safetensors cannot contain code. Training checkpoints are
also loaded with `torch.load(weights_only=True)`, which refuses embedded code.
`exports/` is gitignored.

Sampling flags (shared by `generate`, `chat`, `serve`):

| Flag | Default | Meaning |
| --- | --- | --- |
| `--max-tokens` | 256 | maximum new tokens (a prompt is only truncated if it does not fit; at most half the window is reserved for generation) |
| `--temperature` | 0.8 | 0 = greedy |
| `--top-k` | 50 | keep the k most likely tokens (0 = off) |
| `--top-p` | 0.95 | nucleus sampling |
| `--repetition-penalty` | 1.1 | penalize already-seen tokens (1.0 = off) |
| `--seed` | none | make sampling reproducible |
| `--device` | auto | cuda / mps / cpu |

## HTTP server (OpenAI-compatible)

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt --port 8000
```

Binds to `127.0.0.1` by default (use `--host 0.0.0.0` to expose it; there is no auth).
Requests are processed one at a time. The sampling flags passed to `serve` are the defaults for any field a request omits.
Messages may use the `developer` role (treated as `system`) and either string or text-part array `content`.
`finish_reason` is `stop` when the model ended its reply and `length` when it hit `max_tokens` or the context window.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | status, parameter count, `api_version`, `server_version` |
| GET | `/v1/models` | lists the loaded model, with `context_length` (max tokens per request) |
| POST | `/v1/chat/completions` | `messages`, `max_tokens`, `temperature`, `top_p`, `top_k`, `repetition_penalty`, `seed`, `stream`, `tools`, `tool_choice` |
| POST | `/v1/completions` | raw text continuation with `prompt` |

The server describes itself in OpenAPI, the standard format for HTTP APIs: `GET /openapi.json` is
the schema (its `info.version` is the API version), and `/docs` (Swagger UI) and `/redoc` show it in
a browser, where requests can also be tried. FastAPI builds them from the code, so they can't drift
from it. The hosted GTR runs on llama-server (docs/operations/hosting.md), which has no such page; its API is
the same OpenAI format. The web app's internal `/api/*` routes are not published this way.

### Versioning

The major API version is in the URL: `/v1`. Within `/v1` the API only grows: new
endpoints, new optional request fields, new response fields. Nothing a client relies
on is renamed, removed or changes meaning; a change that would break clients ships
as `/v2`, and `/v1` keeps working alongside it until clients have moved. Every
response carries `X-NeuralGTR-API-Version: <major>.<minor>` (now `1.1`; the minor
goes up with each addition), and `/health` reports `api_version` and the package
`server_version`. This is how OpenAI-compatible servers version (`/v1` in the
path), so existing clients and SDKs keep working.

**Experimental parts.** An endpoint or field that isn't settled yet is marked experimental here
and named under an `experimental` key or path. It may change or go away without a `/v2` until
it graduates, which this page notes. None are experimental today.

### The web app's routes

The web app's own routes (`web/src/app/api/*`) aren't a public API and have no `/v1`: the page that calls them
ships with them, and a browser tab is moved onto a new build by the update card
([web.md](../product/web.md#updates)). Two clients are installed apart from the site and keep calling these
routes after a deploy: NeuralGTR Desktop (account, sync, schedules, shared chats) and `ngtr`. They name
themselves in the User-Agent (`NeuralGTR-Desktop/<version>`, `NeuralGTR-ngtr/<version>`), and the server can
refuse versions too old for it: `NEURALGTR_MIN_CLIENT=desktop=0.3.0,ngtr=0.3.0` answers older ones with
`426 {"error": "...", "upgrade": true}` saying how to update (`web/src/lib/server/accounts/client-version.ts`).
Browsers and dev builds are never refused. So a change to a route these clients call either stays compatible
with the versions out there, or raises the minimum in the same deploy.

Metered `/api/chat` replies carry the IETF `RateLimit-Policy` and `RateLimit` headers for the usage allowance
([accounts.md](../product/accounts.md#usage-allowance)).

```bash
curl http://127.0.0.1:8000/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"Hello!"}],"max_tokens":64}'
```

`"stream": true` returns server-sent events in the OpenAI chunk format, ending with
`data: [DONE]`. With `"stream_options": {"include_usage": true}` the stream sends one
more chunk before `[DONE]` with `"choices": []` and the `usage` token counts, as OpenAI does.

**Continuing a reply (prefill).** If the last message has role `assistant`, the server
does not start a new turn: it leaves that message open and generates its continuation
(the same idea as `continue_final_message` in Hugging Face chat templates). The web UI's
**Continue** button uses this to extend a reply that hit `max_tokens`.

When a chat doesn't fit the context window (minus room for the reply), the server drops the
oldest non-system messages first, keeping the system prompt and the latest turn; a reply
being continued keeps its question, its header and its most recent tokens. Raw tokens are
only cut from the front as a last resort, so the chat format is never broken.



```bash
curl http://127.0.0.1:8000/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"Hi"},{"role":"assistant","content":"Hello! I am"}],"max_tokens":32}'
```

**Tool (function) calling.** Send OpenAI `tools` (and optionally `tool_choice: "none"` to
turn them off for one request). The server renders them in the Hermes/Qwen format
(`neuralgtr/serving/tools.py`): the specs go into the system prompt inside `<tools>` tags, the
model calls one with `<tool_call>{"name": ..., "arguments": {...}}</tool_call>`, and
results come back as `role: "tool"` messages (rendered as `<tool_response>` user turns).
A reply that calls tools has `finish_reason: "tool_calls"` and `message.tool_calls`
(OpenAI format, `arguments` a JSON string); when streaming, the reply is generated in
full first and then sent as one content chunk plus one `tool_calls` chunk. Models learn
the format from the synthetic `run_python` examples in SFT data (`sft.tool_examples`,
[data.md](data.md)).

**GGUF exports (llama-server).** `scripts/serve/gguf.sh [DIR] [PORT]` serves a GGUF export
with llama.cpp's `llama-server` on the same API: 64K context with a q8_0 KV cache (`CTX=32768`, `KV=f16` etc. to change),
thinking off by default (`chat_template_kwargs: {"enable_thinking": true}` per request
turns it on; reasoning streams as `delta.reasoning_content`), native tool calling
(`--jinja`), and image input when a `*mmproj*.gguf` vision projector sits next to the model
(`MMPROJ=none` for text only). Speculative decoding is on by default: the Qwen3.5-based
fine-tune drafts tokens with its own multi-token-prediction head (`SPEC=draft-mtp`, 3 per
step) and the full model verifies them, so output is unchanged and generation is about
1.6x faster (M4: 17.3 → 28.4 tok/s on the 9B Q4_K_M, with vision on).
`SPEC=draft-simple` uses a small same-family draft model from `exports/draft/` instead
(Qwen3.5-0.8B: 27.5 tok/s); `SPEC=none` turns it off.

Any OpenAI-compatible client works by pointing its base URL at
`http://127.0.0.1:8000/v1`.
