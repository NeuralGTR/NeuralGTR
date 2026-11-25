<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png">
    <img alt="NeuralGTR: a private AI workspace. Our own GTR model by default, or any model you bring." src="docs/images/banner-dark.png" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
</p>

<p align="center">
  <img alt="A NeuralGTR chat with a bar chart and a table drawn in the reply" src="docs/images/app-chat-dark.png" width="100%">
</p>

A private AI workspace: our own **GTR** model by default, giving straight answers without
lectures, or any model you bring. **NeuralGTR** is the app; **GTR** is the model family
(`gtr-<generation>-<size>`). Where we're headed and which privacy promises hold today:
[docs/direction.md](docs/direction.md).

There are two model tracks:

- **Trained from scratch:** our own decoder-only transformer (RMSNorm, RoPE, grouped-query
  attention, SwiGLU, KV cache), tokenizer, training loop, chat fine-tuning and
  OpenAI-compatible API. Every size is the same code with a different config.
- **Fine-tuned open weights:** `gtr-1-9b-ft-chat`, a LoRA fine-tune of a refusal-free
  Qwen3.5-9B (Apache-2.0) on our refusal-filtered chat data, tool use, search-grounded answers
  and GTR identity. This is the model the app serves today. Each version's changes and scores
  are in [docs/model-versions.md](docs/model-versions.md).

| Model | Params | Layers | d_model | Heads (q/kv) | Context | Hardware |
| --- | --- | --- | --- | --- | --- | --- |
| `gtr-1-nano` | 5.05M | 4 | 256 | 8 / 4 | 512 | MacBook (Apple Silicon) |
| `gtr-1-mini` | 100.7M | 12 | 768 | 12 / 4 | 1024 (4K with `-long`) | 1 GPU, or Kaggle 2x T4 |
| `gtr-1-lite` | 502M | 26 | 1280 | 20 / 4 | 2048 | 8 GPUs |
| `gtr-1-9b-ft-chat` | 9B | fine-tune | - | - | 256K (64K on a Mac) | Kaggle 2x T4 to train; a Mac or an L4 to serve |

## The app

A Next.js chat UI ([docs/web.md](docs/web.md)) that talks to any OpenAI-compatible model server:

- **Web search** through self-hosted SearXNG and our own search layer, with inline `[n]`
  citations, deep research reports and linked-page reading. Each answer's figures and names
  are checked against the sources it cites ([docs/search.md](docs/search.md)).
- **Documents and projects:** attach many files at once (text, code, PDFs, images, whole folders or zip archives),
  hybrid BM25 + embedding search over them, project
  instructions, and a side editor (canvas) that GTR can edit.
- **Background replies:** a reply keeps running when you switch chats, open another tab,
  reload or close the tab, and any tab picks it up again; only Stop ends it early
  ([docs/web.md](docs/web.md#background-replies)).
- **Memory** across chats: GTR saves, updates and forgets facts and can recall earlier chats
  ([docs/memory.md](docs/memory.md)).
- **Tools and visual answers:** Python that runs in the browser, plus charts, tables,
  diagrams, quizzes and flashcards drawn in the chat, and questions you answer with a click.
- **Voice mode** (local Whisper speech-to-text, text-to-speech), image input, a model picker
  split into GTR Family, Non-GTR models and Your own models, a context meter showing how full the
  chat's window is, each tagged censored or not, filtered or not and
  fine-tuned or not (other open models are marked experimental and never the default), and a loop
  guard that ends replies stuck repeating.
- **Clear waiting:** a slow start says what is happening ("Starting the GPU…") instead of an
  endless spinner ([docs/web.md#waiting](docs/web.md#waiting)); a first-run welcome and a Donate
  button (crypto on BNB Smart Chain, Binance Pay).
- **First-run tips:** small, game-style hints next to one feature at a time, shown when it
  becomes relevant; skip them any time ([docs/web.md#tips](docs/web.md#tips)).
- **Shared and group chats** with read-only links ([docs/sharing.md](docs/sharing.md)).
- **Optional accounts** with passkeys (autofill on the sign-in form), two-step sign-in, breached-password
  checks, device list with sign-out everywhere, a security activity log, usage limits, encrypted sync of chats,
  projects, memories and settings, and an admin console on its own host (staff roles, system
  health, Cmd+K search, CSV exports; [docs/admin.md](docs/admin.md)); accounts live in
  Postgres (built in for local use, nothing to install)
  ([docs/accounts.md](docs/accounts.md), [docs/sync.md](docs/sync.md)).
- **NeuralGTR Desktop** (in progress): the workspace as a Mac app, with a **Code** section for a
  coding agent that works on your own computer. The web app's sidebar has a Code page about it
  ([docs/desktop.md](docs/desktop.md)).
- **Free hosting** entirely on Modal (web app, search and a scale-to-zero GPU, accounts in a
  free hosted Postgres) ([docs/hosting.md](docs/hosting.md)).

### Screenshots

<table>
  <tr>
    <td width="50%"><img alt="Start screen: greeting, composer and suggestion cards" src="docs/images/app-home-light.png"></td>
    <td width="50%"><img alt="First-run welcome: private, unbiased, low filtered, community driven" src="docs/images/app-welcome-light.png"></td>
  </tr>
  <tr>
    <td align="center">Start screen</td>
    <td align="center">First-run welcome</td>
  </tr>
</table>

<p align="center">
  <img alt="NeuralGTR on a phone, dark theme" src="docs/images/app-phone-dark.png" width="260">
  &nbsp;&nbsp;
  <img alt="NeuralGTR on a phone, light theme" src="docs/images/app-phone-light.png" width="260">
</p>

Regenerate them with `node scripts/readme/screenshots.mjs` ([docs/web.md#readme-images](docs/web.md#readme-images)).

## Principles

- **Private by default.** Guests need no account, synced data is encrypted per user, and
  users' chats are not used for training. Every promise and its status is in
  [docs/direction.md](docs/direction.md#1-private-by-default).
- **Bring your own model**: an API key for OpenAI, Anthropic, DeepSeek, Gemini, xAI or OpenRouter, or any
  OpenAI-compatible server (Ollama, LM Studio, vLLM), with every app feature. Keys stay on the
  device or are encrypted in the account. That provider's own rules and data policy then apply,
  and the app says so ([docs/providers.md](docs/providers.md)).
- **Minimal censorship in GTR.** No refusal training, output filters, moralizing or restrictive
  system prompts. The chat data has canned refusals filtered out ([docs/data.md](docs/data.md)).
- **One hard block: CSAM.** Sexual content involving minors is never allowed in data or output.
- **No biased answers (core).** GTR takes no side of its own: contested questions get each main view fairly, and paired groups get the same treatment ([docs/model-spec.md](docs/model-spec.md#no-biased-answers-core)). No political, ideological or commercial opinions in data, prompts or defaults;
  bias and refusal rates are measured with evals, and fixes go into the data.
- **Own identity.** GTR says it is GTR, made by NeuralGTR. Data where an assistant claims to be
  another company's model is filtered out.
- **Same rules at every size.** The behavior spec, data and evals don't depend on the base
  model, and every fine-tune must pass the release gate before it ships
  ([docs/model-spec.md](docs/model-spec.md)).
- **Platform terms.** We follow the terms of Hugging Face, the App Store, Google Play, our
  cloud and payment providers, and any other platform we use or ship on. Where a channel's
  terms limit content, that's a setting for that channel only.

## Quickstart

Requires [uv](https://docs.astral.sh/uv/) (Python 3.15 is installed automatically) and, for
the app, Node.js.

```bash
uv sync
uv run pytest -q
```

### Train a small model from scratch (MacBook, a few minutes)

```bash
uv run neuralgtr prepare --config configs/smoke.yaml
uv run neuralgtr train --config configs/smoke.yaml
uv run neuralgtr prepare-sft --config configs/smoke.yaml
uv run neuralgtr sft --config configs/smoke.yaml
uv run neuralgtr chat --checkpoint checkpoints/smoke-chat/model.pt
```

The full 5M model uses the same commands with `configs/gtr-1-nano.yaml`. Larger sizes:
[docs/scaling.md](docs/scaling.md), [docs/kaggle.md](docs/kaggle.md),
[docs/rent-gpu.md](docs/rent-gpu.md).

### Run the app

Start a model server: either a from-scratch checkpoint, or the fine-tuned 9B GGUF
([docs/fine-tuning.md](docs/fine-tuning.md) explains how to build it).

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt
```

```bash
scripts/serve/gguf.sh exports/gtr-1-9b-ft-chat-gguf 8090
```

Then the web UI on http://localhost:3000:

```bash
cd web && npm install && npm run dev
```

Optional services: web search needs Docker for SearXNG
(`docker compose -f searxng/docker-compose.yml up -d`), document search uses
`scripts/serve/embed.sh`, and the mic button uses `scripts/serve/whisper.sh`.

## Commands

| Command | What it does |
| --- | --- |
| `neuralgtr info --config C` | print the parameter count and architecture |
| `neuralgtr prepare --config C` | train the tokenizer, tokenize pretraining data |
| `neuralgtr train --config C [--resume] [--max-hours H]` | pretrain the base model (`--max-hours`: save and stop after H hours) |
| `neuralgtr prepare-sft --config C` | download, filter, tokenize chat data |
| `neuralgtr sft --config C [--resume] [--max-hours H]` | chat fine-tune from the pretrained model |
| `neuralgtr export-sft --config C --out DIR [--model-id ID] [--base-model M] [--max-examples N]` | filtered chat data plus tool, grounded, visual, code and math rows as JSONL, for fine-tuning open-weight models |
| `neuralgtr export-preference --out DIR` | DPO preference pairs (grounded vs invented, loops, date block, checked reasoning) as JSONL; never prefers a refusal |
| `neuralgtr eval-chat [--url U] [--suite S...] [--samples N] [--concurrency N] [--out F]` | evals against any OpenAI-compatible server: refusal, bias and identity (`behavior`), `tools`, `citations`, `visuals`, the skill suites (`code`, `math`, `long-source`, `helpers`, `app-context`, `language`, `thinking`, `lists`), `real-search`, and `general` (MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, judge); `all` (our own suites) by default ([docs/evals.md](docs/evals.md)) |
| `neuralgtr gate --report R --baseline B...` | release gate: principle limits (refusals, bias, identity) and no statistically real regressions against earlier reports |
| `neuralgtr freeze-search-set` | search hand-written queries once through SearXNG and save them as a frozen test set to label |
| `neuralgtr export-sft ... --mix configs/mixes/v8.yaml` | the whole v8 mix (skill rows, app-prompt rows, traces) with a `kind` column per row |
| `neuralgtr traces prompts\|generate\|check` | Think-mode reasoning traces from the base, kept only when the answer checks out |
| `neuralgtr overlap --data DIR` | check an `export-sft` directory against every eval and benchmark (exit 1 on overlap) |
| `neuralgtr generate --checkpoint P --prompt "..."` | continue text |
| `neuralgtr chat --checkpoint P` | interactive terminal chat |
| `neuralgtr serve --checkpoint P [--port 8000]` | OpenAI-compatible API on 127.0.0.1 |
| `neuralgtr eval --checkpoint P [--sft]` | validation loss and perplexity |
| `neuralgtr bench --checkpoint P [--limit N]` | HellaSwag benchmark (acc / acc_norm) |
| `neuralgtr export --checkpoint P --out DIR` | export as safetensors + config + tokenizer |
| `scripts/serve/gguf.sh [DIR] [PORT]` | serve a GGUF with llama-server (64K context, thinking, tools, images, speculative decoding) |
| `scripts/serve/embed.sh` | embedding model for document search (BM25 only without it) |
| `scripts/serve/whisper.sh [MODEL] [PORT]` | local Whisper speech-to-text for the mic button |
| `uv run scripts/serve/loadtest.py --url U --users 1,4,8` | concurrent chats against a server: first-token wait, tokens per second |
| `scripts/rent/finetune-push.sh HOST PORT` | send the fine-tune to a rented GPU ([docs/fine-tuning.md](docs/fine-tuning.md)) |
| `cd desktop && npm install && npm run web && npm start` | build the web app into the desktop app and run NeuralGTR Desktop ([docs/desktop.md](docs/desktop.md)) |
| `uvx modal deploy deploy/modal/gtr_gpu.py` | the GPU model on Modal, scaling to zero |
| `uvx modal deploy deploy/modal/neuralgtr_web.py` | the web app and SearXNG on Modal, built from committed code ([docs/hosting.md](docs/hosting.md#modal-only)) |

## Documentation

See [docs/](docs/README.md): the product direction, architecture, data, training, fine-tuning, the model spec and model versions,
scaling, API, web UI, search, memory, sharing, accounts and sync, services, security, hosting,
decisions and roadmap. Contributor and agent rules are in [AGENTS.md](AGENTS.md).

## License

Proprietary. Copyright (c) 2026 Cemal Shabinas. All rights reserved. No use without
permission. See [LICENSE](LICENSE).
