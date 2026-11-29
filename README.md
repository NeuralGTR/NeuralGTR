<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png">
    <img alt="NeuralGTR: a free, open-source AI workspace for every model. Run one on your computer, or bring any model." src="docs/images/banner-dark.png" width="100%">
  </picture>
</p>

<p align="center">
  <b>A free, open-source AI workspace for every model.</b> Run one on your own computer, or bring any model.
</p>

<p align="center">
  <a href="https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/yourscemal/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#the-models">Models</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img alt="A NeuralGTR chat with a bar chart and a table drawn in the reply" src="docs/images/app-chat-dark.png" width="100%">
</p>

**NeuralGTR** is an AI workspace (chat, files, search, memory and a coding agent) that works with any model:
one running on your own computer, your own key for a provider or any OpenAI-compatible server, or a hosted
model. It's free, private by default and needs no account. **GTR** is our own model family.
→ [Product direction](docs/product/direction.md)

## Features

| | |
| --- | --- |
| **Any model** | Local models with llama.cpp, your own keys (OpenAI, Anthropic, Gemini, OpenRouter and more) or any OpenAI-compatible server. → [Providers](docs/product/providers.md) |
| **Chat** | Web search with citations, attached files and folders, memory across chats, charts and tables in replies, voice mode, skills. → [Web app](docs/product/web.md) · [Search](docs/product/search.md) · [Memory](docs/product/memory.md) |
| **NeuralGTR Code** | A coding agent in a folder on your computer: sandboxed commands, diffs and git, plan mode, subagents, MCP, a real terminal; also `ngtr` in a terminal. → [Desktop](docs/product/desktop.md) |
| **Desktop app** | macOS, Windows and Linux, with local models, computer access and screen control. Not released yet; runs from source. → [Desktop](docs/product/desktop.md) |
| **Everywhere else** | Installable web app, a Chrome extension, VS Code, and your phone paired to the desktop. → [Extension](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Phone](docs/product/phone.md) |
| **Accounts (optional)** | Passkeys, encrypted sync across devices, shared chats, scheduled chats. → [Accounts](docs/product/accounts.md) · [Sync](docs/product/sync.md) |
| **Hosting** | The whole stack on Modal, with a GPU that scales to zero. → [Hosting](docs/operations/hosting.md) |

## The models

GTR is trained two ways: **from scratch** (our own transformer, tokenizer and training loop; every size is
the same code with a different config) and as **fine-tuned open weights** (`gtr-1-9b-ft-chat`). Every
version follows one [model spec](docs/models/model-spec.md): straight answers, no lectures, no side taken
on contested questions.

| Model | Params | Trains on |
| --- | ---: | --- |
| `gtr-1-nano` | 5M | a MacBook |
| `gtr-1-mini` | 100M | one GPU, or Kaggle's free T4s |
| `gtr-1-lite` | 502M | 8 GPUs |
| `gtr-1-9b-ft-chat` | 9B | a LoRA fine-tune on Kaggle |

→ [Architecture](docs/models/architecture.md) · [Fine-tuning](docs/models/fine-tuning.md) · [Model versions](docs/models/model-versions.md)

## Quickstart

You need [uv](https://docs.astral.sh/uv/) and Node.js.

```bash
uv sync
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt   # or any OpenAI-compatible server
cd web && npm install && npm run dev                                       # the app at http://localhost:3000/app
```

<details>
<summary><b>Train a small model from scratch</b> (a few minutes on a MacBook)</summary>

```bash
uv run neuralgtr prepare --config configs/smoke.yaml
uv run neuralgtr train --config configs/smoke.yaml
uv run neuralgtr prepare-sft --config configs/smoke.yaml
uv run neuralgtr sft --config configs/smoke.yaml
uv run neuralgtr chat --checkpoint checkpoints/smoke-chat/model.pt
```

Larger sizes: [Scaling](docs/models/scaling.md).
</details>

<details>
<summary><b>Desktop app, extensions and more commands</b></summary>

```bash
cd desktop && npm install && npm run web && npm start   # NeuralGTR Desktop
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Every command, with what it does: [AGENTS.md](AGENTS.md#commands). Optional services (web search,
document search, voice): [Web app](docs/product/web.md).
</details>

## Documentation

| | |
| --- | --- |
| **[The app](docs/README.md#the-app)** | web app, desktop, providers, search, memory, accounts, sync, extensions |
| **[The models](docs/README.md#the-models)** | architecture, data, training, fine-tuning, model spec, evals |
| **[Compute](docs/README.md#compute)** | Kaggle, rented GPUs |
| **[Operations](docs/README.md#operations)** | hosting, services, security |
| **[Project](docs/README.md#project)** | decisions, roadmap |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributors sign the [Contributor License Agreement](CLA.md) once,
on their first pull request. Report security problems privately: [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). The NeuralGTR name and logo
are not covered by the license.
