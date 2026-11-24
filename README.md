# NeuralGTR

[![CI](https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml/badge.svg)](https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml)

A general-purpose language model built from scratch: our own architecture,
tokenizer, training loop, chat fine-tuning, and OpenAI-compatible API.

The model is a decoder-only transformer in the same design family as Llama,
Mistral, and Qwen (RMSNorm, RoPE, grouped-query attention, SwiGLU, KV cache).
Every model size is the same code with a different config:

**NeuralGTR** is the app; **GTR** is the model family (`gtr-<generation>-<size>`).

| Model | Params | Layers | d_model | Heads (q/kv) | Context | Hardware |
| --- | --- | --- | --- | --- | --- | --- |
| `gtr-1-nano` | 5.05M | 4 | 256 | 8 / 4 | 512 | MacBook (Apple Silicon) |
| `gtr-1-mini` | 100.7M | 12 | 768 | 12 / 4 | 1024 | 1 GPU |
| `gtr-1-lite` | 502M | 26 | 1280 | 20 / 4 | 2048 | 8 GPUs |

## Principles

- **From scratch.** No pretrained weights; the tokenizer is trained on our own data.
- **No refusal training.** The chat stage filters canned refusals and moralizing out of
  its data. See [docs/data.md](docs/data.md).
- **One hard block: CSAM.** Sexual content involving minors is never allowed in data or output.
- **Platform terms.** We follow the terms of Hugging Face, the App Store, Google Play, and any
  other platform we use or ship on.
- **Own identity.** Conversations where the assistant claims to be another company's
  model are filtered out.

## Quickstart (MacBook, ~5M model)

Requires [uv](https://docs.astral.sh/uv/). Python 3.12 is installed automatically.

```bash
uv sync
uv run pytest -q
```

End-to-end smoke test (a few minutes):

```bash
uv run neuralgtr prepare --config configs/smoke.yaml
uv run neuralgtr train --config configs/smoke.yaml
uv run neuralgtr prepare-sft --config configs/smoke.yaml
uv run neuralgtr sft --config configs/smoke.yaml
uv run neuralgtr chat --checkpoint checkpoints/smoke-chat/model.pt
```

Full 5M model: the same commands with `configs/gtr-1-nano.yaml` (checkpoints land in
`checkpoints/gtr-1-nano/` and `checkpoints/gtr-1-nano-chat/`).

Chat in the browser (needs Node.js; see [docs/web.md](docs/web.md)):

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt
cd web && npm install && npm run dev      # open http://localhost:3000
```

Web search (the **Search** button in the chat) needs Docker for the self-hosted
SearXNG: `docker compose -f searxng/docker-compose.yml up -d` ([docs/search.md](docs/search.md)).

## Commands

| Command | What it does |
| --- | --- |
| `neuralgtr info --config C` | print the parameter count and architecture |
| `neuralgtr prepare --config C` | train the tokenizer, tokenize pretraining data |
| `neuralgtr train --config C [--resume] [--max-hours H]` | pretrain the base model (`--max-hours`: save and stop after H hours) |
| `neuralgtr prepare-sft --config C` | download, filter, tokenize chat data |
| `neuralgtr export-sft --config C --out DIR [--model-id ID] [--base-model M] [--max-examples N]` | filtered chat data as JSONL (fine-tuning open-weight models) |
| `neuralgtr eval-chat [--url U] [--suite S] [--out F]` | refusal, bias and identity evals (`--suite behavior`), tool use (`tools`), citations (`citations`) and visual answers (`visuals`) against any OpenAI-compatible server; `all` by default |
| `neuralgtr sft --config C [--resume] [--max-hours H]` | chat fine-tune from the pretrained model |
| `neuralgtr generate --checkpoint P --prompt "..."` | continue text |
| `neuralgtr chat --checkpoint P` | interactive terminal chat |
| `neuralgtr serve --checkpoint P [--port 8000]` | OpenAI-compatible API on 127.0.0.1 |
| `neuralgtr eval --checkpoint P [--sft]` | validation loss and perplexity |
| `neuralgtr bench --checkpoint P [--limit N]` | HellaSwag benchmark (acc / acc_norm) |
| `neuralgtr export --checkpoint P --out DIR` | export as safetensors + config + tokenizer |
| `scripts/serve/gguf.sh [DIR] [PORT]` | serve a GGUF export with llama-server (32K context, Think, tools, images) |
| `scripts/serve/whisper.sh [MODEL] [PORT]` | local Whisper speech-to-text for the web UI's mic |
| `deploy/oracle/setup.sh [DOMAIN]` | host the app on a free Oracle VM, with a Modal GPU in front ([docs/hosting.md](docs/hosting.md)) |

## Documentation

See [docs/](docs/README.md): architecture, data, training, scaling, API, web UI, services, accounts and admin console, security, web search, decisions, roadmap.
Contributor and agent rules are in [AGENTS.md](AGENTS.md).

## License

Proprietary. Copyright (c) 2026 Cemal Shabinas. All rights reserved. No use without
permission. See [LICENSE](LICENSE).
