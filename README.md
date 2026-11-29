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
  <img alt="Python 3.15" src="https://img.shields.io/badge/python-3.15-3776AB?logo=python&logoColor=white">
  <img alt="PyTorch" src="https://img.shields.io/badge/PyTorch-EE4C2C?logo=pytorch&logoColor=white">
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-000000?logo=nextdotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white">
</p>

<p align="center">
  <a href="#the-app">The app</a> ·
  <a href="#the-models">The models</a> ·
  <a href="#principles">Principles</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#commands">Commands</a> ·
  <a href="docs/README.md">Documentation</a>
</p>

<p align="center">
  <img alt="A NeuralGTR chat with a bar chart and a table drawn in the reply" src="docs/images/app-chat-dark.png" width="100%">
</p>

**NeuralGTR** is the app: chat, files, search, memory and a coding agent, for any model. Run a model on
your own computer with the desktop app (nothing leaves it), use your own key for an external provider or
any OpenAI-compatible server, or pick a hosted model. It's free, private by default and needs no account.
**GTR** is our own model family, named `gtr-<generation>-<size>`, built to give straight answers without
lectures.
Where the project is headed, and which privacy promises hold today, is in
[Product direction](docs/product/direction.md).

## The app

A Next.js chat app ([docs](docs/product/web.md)) that talks to any OpenAI-compatible model server, with a website at `/` and the app at `/app` → [Addresses](docs/product/web.md#addresses).

### Chat and research

- **Web search** through self-hosted SearXNG (or Exa, Tavily, Firecrawl or Parallel with your own key) and our own search layer, with inline `[n]`
  citations, deep research reports and linked-page reading. Figures and names in each answer
  are checked against the sources it cites. A message sent while it searches joins the search. → [Web search](docs/product/search.md)
- **Documents and projects:** attach many files at once (text, code, PDFs, Word and Excel files, images, whole
  folders or zip archives, and short videos on models that watch them → [Video](docs/product/web.md#video)), with hybrid BM25 + embedding search over them, project instructions,
  and a side editor (canvas) that GTR can edit.
- **Memory** across chats: GTR saves, updates and forgets facts, and can recall earlier chats.
  → [Memory](docs/product/memory.md)
- **Tools and visual answers:** Python that runs in the browser; tools any model can call (web
  search and page reading, remember / forget / recall); charts, tables, diagrams, quizzes and
  flashcards drawn in the chat; questions you answer with a click.
  → [Tools](docs/product/web.md#tools) · [Visual answers](docs/product/web.md#visual-answers)
- **Skills:** instructions for a kind of task (summarize, translate, proofread, or your own) that the
  model loads when a request fits, or that you run with `/name`; written by you or by AI, imported and turned off in
  Settings. → [Skills](docs/product/web.md#skills)
- **Background replies:** a reply keeps running when you switch chats, reload or close the tab,
  and any tab picks it up again. Only Stop ends it early.
  → [Background replies](docs/product/web.md#background-replies)
- **Scheduled chats:** a prompt that runs on a schedule ("every morning, the news on X") on our servers and leaves
  its reply in a chat, searching the web first if you like; needs an account, stored encrypted.
  → [Scheduled chats](docs/product/web.md#scheduled-chats)
- **Pictures and videos** made by the model in chats and Code, with your own key for a provider that offers them
  (OpenAI, Gemini, xAI), with each provider's price listed and caps per hour and day.
  → [Image and video generation](docs/product/web.md#image-and-video-generation)

### Voice, models and the details

- **Voice mode:** local Whisper speech-to-text in your language (or Whisper in the browser, on the device,
  where there is no server, as in the desktop app), replies spoken while they are written, and talking over a
  reply interrupts it; with your OpenAI key, speech to speech with its realtime model.
  → [Voice mode](docs/product/web.md#voice-mode), [Realtime voice](docs/product/web.md#realtime-voice), [Voice input](docs/product/web.md#voice-input)
- **Models know who they are:** each chat tells the model its name, maker and that it runs in NeuralGTR, so
  any model answers "which model are you?" correctly. → [Model identity](docs/product/web.md#model-identity)
- **Model picker** split into GTR Family (hidden until v8), Hosted open models (Qwen, Gemma, Mistral, gpt-oss) and Your
  own models, with a one-line description of each, "Best for chat / coding / vision" badges and chips that
  rank the models for one use. Each model is tagged censored or not, filtered or not, and fine-tuned or not. → [Model picker](docs/product/web.md#model-picker)
- **Image input** for every model we host (our vision model describes a picture for the ones that can't see,
  → [Images for text-only models](docs/product/web.md#images-for-text-only-models)), a **context meter** showing how full the chat's window is, with the chat's tokens and, for your own keys, its cost
  (→ [Usage and cost](docs/product/web.md#usage-and-cost)) and optional spending limits per chat and per day
  (→ [Spending limits](docs/product/web.md#spending-limits)), and a **loop guard**
  that ends replies stuck repeating.
- **Ask about part of a reply:** select text to quote it into your next message, or ask a **side question** about
  it that's answered in a panel without joining the chat; long pasted messages fold. → [Ask about part of a reply](docs/product/web.md#ask-about-part-of-a-reply)
- **Clear waiting:** a slow start says what is happening ("Starting the GPU…") instead of an
  endless spinner. → [Waiting](docs/product/web.md#waiting)
- **First-run tips:** small, game-style hints next to one feature at a time, shown when it
  becomes relevant; skip them any time. → [Tips](docs/product/web.md#tips)
- A first-run welcome and a Donate button (crypto on BNB Smart Chain, Binance Pay).

### Accounts and sharing

- **Optional accounts:** guests chat freely. Accounts add passkeys (with autofill on the sign-in
  form), two-step sign-in, breached-password checks, a device list with sign-out everywhere, a
  security activity log and a usage allowance in GPU time (5-hour and weekly meters; models on your own
  keys don't count). Accounts live in Postgres, built in for local use with
  nothing to install. → [Accounts](docs/product/accounts.md)
- **Encrypted sync** of chats, projects, memories and settings across devices.
  → [Account sync](docs/product/sync.md)
- **Your own browser:** the NeuralGTR extension for Chrome lets chats, Code and `ngtr` open pages, read them,
  click and fill forms as you, in their own tab group, asking you before each new site. Ask in plain words or use
  `/browser`. It also has its own chat in Chrome's side panel, signed in to your NeuralGTR account, that can read and
  work in the page you're on. → [Browser extension](docs/product/browser-extension.md)
- **VS Code:** one key opens `ngtr` beside your editor, in your folder, with the open file or selection already in
  the message. → [VS Code extension](docs/product/vscode.md)
- **Shared and group chats** with read-only links. → [Sharing](docs/product/sharing.md)
- **Admin console** on its own host: staff roles, system health, Cmd+K search, CSV exports.
  → [Admin console](docs/product/admin.md)

### Everywhere

- **Installable web app:** Install in Chrome or Edge, Add to Home Screen on phones; it opens in its own window.
  → [Installing the web app](docs/product/web.md#installing-the-web-app)
- **NeuralGTR Desktop** (runs from source, not released yet): the workspace as an app for macOS (one
  universal build), Windows and Linux (x64 and arm64; installer, `.deb`, `.rpm`, AppImage, Flatpak, Snap, AUR: [builds](docs/product/desktop.md#builds)), with **NeuralGTR Code**, a coding agent that works in a folder on your own
  computer, or in a new one it makes for you (several sessions per project at once, each optionally in its own git worktree and branch to merge back ([worktrees](docs/product/desktop.md#worktrees)), commands run as you or in a per-project sandbox on macOS, Linux and Windows ([sandbox](docs/product/desktop.md#turning-the-sandbox-on-or-off)) and background servers, diffs, git commits and branches, web search, checkpoints and rewind to any message, plan mode, goal mode (`/goal` keeps working until it's met), code mode (a short script that calls several tools in one step ([code mode](docs/product/desktop.md#code-mode))), subagents (read-only, or editing in their own worktree), sessions that work together (a project board, messages between sessions, files held while one edits them, and a lead that splits a big task into helper sessions in their own worktrees and merges them ([team](docs/product/desktop.md#sessions-that-work-together))), search across past sessions, questions with clickable answers, comments on selected code and side questions (`/btw`) ([commenting on code](docs/product/desktop.md#commenting-on-code)), a quiet transcript that folds lookups, attachments, skills (built in like `/init`, `/review` of a diff, commit, branch or PR, `/test`, or your own, made, imported and exported in the app), hooks before and after tool calls, plugins (typed hooks, also for permissions, model requests and session start, themes and slots, approved first, in `ngtr` too ([plugins](docs/product/desktop.md#plugins))), the project's language server checking each edit ([diagnostics](docs/product/desktop.md#diagnostics-after-edits)), a team policy file users can't loosen ([managed policy](docs/product/desktop.md#managed-policy)), MCP servers (local ones sandboxed), a real terminal per project (full-screen programs too, PowerShell on Windows) that keeps running through app restarts and that the agent can read ([terminal](docs/product/desktop.md#terminal)), artifacts (a page or file the agent makes, opened from the session), a sound and a notification when a session needs you or finishes ([attention](docs/product/desktop.md#attention)), token and dollar caps per turn and session ([usage limits](docs/product/desktop.md#usage-limits)), one set of allow and deny rules for the project, you and your team ([permission rules](docs/product/desktop.md#permission-rules)), an Inspector with files, changes, terminal, skills and session details, and its own settings; it reads `AGENTS.md` first, subfolders' too, and keeps a project's skills, commands, hooks and MCP servers in one `.neuralgtr/` folder; turns keep running with the window closed, **automations** run a prompt in a project on a schedule, `ngtr` runs the same agent in a terminal (a full-screen interface in colour that follows the terminal's light or dark background, installable from npm), a **paired phone** follows and steers sessions through an end-to-end encrypted relay ([phone](docs/product/phone.md)), and a browser paired with full control gets the whole Code workspace from the web app ([remote control](docs/product/remote.md), behind a flag)); it signs in to your NeuralGTR account from the browser to sync chats ([signing in](docs/product/desktop.md#signing-in)) and stays a guest without one, **computer access** for Code and chats (terminal commands, files anywhere, clipboard, screenshots, opening links and notifications, each one asked in a dialog, keys stay blocked), **screen control** (screenshots, clicks, typing and keys in your apps on macOS, Windows and Linux when you ask, with a guided macOS permission setup, a glowing edge, a visible cursor and Pause/Stop; behind a flag → [screen control](docs/product/desktop.md#screen-control)), **your MCP servers in chats** (→ [MCP servers in chats](docs/product/desktop.md#mcp-servers-in-chats)), and
  **local models** run with llama.cpp. The web app's sidebar has a Code page about it.
  → [Desktop](docs/product/desktop.md)
- **Free hosting** entirely on Modal: the web app, search and a scale-to-zero GPU, with accounts
  in a free hosted Postgres. → [Hosting](docs/operations/hosting.md)

### Screenshots

<table>
  <tr>
    <td width="50%"><img alt="Start screen: greeting, composer and suggestion cards" src="docs/images/app-home-light.png"></td>
    <td width="50%"><img alt="First-run welcome: private, any model, does real work, free" src="docs/images/app-welcome-light.png"></td>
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

<sub>Regenerate the banner and screenshots with `node scripts/readme/screenshots.mjs`
([how](docs/product/web.md#readme-images)).</sub>

## The models

GTR has two tracks.

**Trained from scratch.** Our own decoder-only transformer (RMSNorm, RoPE, grouped-query
attention, SwiGLU, KV cache), tokenizer, training loop, chat fine-tuning and OpenAI-compatible
API. Every size is the same code with a different config.
→ [Architecture](docs/models/architecture.md), [Scaling](docs/models/scaling.md)

**Fine-tuned open weights.** `gtr-1-9b-ft-chat` is a LoRA fine-tune of a refusal-free
Qwen3.5-9B (Apache-2.0) on our refusal-filtered chat data, tool use, search-grounded answers and
GTR identity. This is the model the app serves today.
→ [Fine-tuning](docs/models/fine-tuning.md), [Model versions](docs/models/model-versions.md)

| Model | Params | Layers | d_model | Heads (q/kv) | Context | Hardware |
| --- | ---: | ---: | ---: | :---: | --- | --- |
| `gtr-1-nano` | 5.05M | 4 | 256 | 8 / 4 | 512 | MacBook (Apple Silicon) |
| `gtr-1-mini` | 100.7M | 12 | 768 | 12 / 4 | 1024 (4K with `-long`) | 1 GPU, or Kaggle 2x T4 |
| `gtr-1-lite` | 502M | 26 | 1280 | 20 / 4 | 2048 | 8 GPUs |
| `gtr-1-9b-ft-chat` | 9B | fine-tune | - | - | 256K (64K on a Mac) | Kaggle 2x T4 to train; a Mac or an L4 to serve |

## Principles

- **Private by default.** Guests need no account, synced data is encrypted per user, and
  users' chats are not used for training. Every promise and its status:
  [Product direction](docs/product/direction.md#1-private-by-default).
- **Bring your own model.** An API key for OpenAI, Anthropic, DeepSeek, Gemini, xAI, Mistral,
  Groq, Cerebras, Together, Fireworks or OpenRouter, or any OpenAI-compatible server (Ollama, LM Studio, vLLM), with every app feature.
  Keys stay on the device or are encrypted in the account. That provider's own rules and data
  policy then apply, and the app says so. Context windows, prices and vision come from the open
  models.dev catalog. → [Bring your own model](docs/product/providers.md)
- **Minimal censorship in GTR.** No refusal training, output filters, moralizing or restrictive
  system prompts. Canned refusals are filtered out of the chat data. → [Data](docs/models/data.md)
- **One hard block: CSAM.** Sexual content involving minors is never allowed in data or output.
- **No biased answers.** GTR takes no side of its own: contested questions get each main view
  fairly, and paired groups get the same treatment. No political, ideological or commercial
  opinions in data, prompts or defaults. Bias and refusal rates are measured with evals, and
  fixes go into the data. → [Model spec](docs/models/model-spec.md#no-biased-answers-core)
- **Own identity.** GTR says it is GTR, made by NeuralGTR. Data where an assistant claims to be
  another company's model is filtered out.
- **Same rules at every size.** The behavior spec, data and evals don't depend on the base
  model, and every fine-tune must pass the release gate before it ships.
  → [Model spec](docs/models/model-spec.md)
- **Platform terms.** We follow the terms of Hugging Face, the App Store, Google Play, our cloud
  and payment providers, and any other platform we use or ship on. Where a channel's terms limit
  content, that's a setting for that channel only.

## Quickstart

You need [uv](https://docs.astral.sh/uv/) (it installs Python 3.15 for you) and, for the app,
Node.js.

```bash
uv sync
uv run pytest -q
```

### Train a small model from scratch

On a MacBook this takes a few minutes:

```bash
uv run neuralgtr prepare --config configs/smoke.yaml
uv run neuralgtr train --config configs/smoke.yaml
uv run neuralgtr prepare-sft --config configs/smoke.yaml
uv run neuralgtr sft --config configs/smoke.yaml
uv run neuralgtr chat --checkpoint checkpoints/smoke-chat/model.pt
```

The full 5M model uses the same commands with `configs/gtr-1-nano.yaml`. For larger sizes see
[Scaling](docs/models/scaling.md), [Kaggle](docs/compute/kaggle.md) and
[Rented GPU](docs/compute/rent-gpu.md).

### Run the app

**1. Start a model server:** a from-scratch checkpoint, or the fine-tuned 9B GGUF
([how to build it](docs/models/fine-tuning.md)).

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt
```

```bash
scripts/serve/gguf.sh exports/gtr-1-9b-ft-chat-gguf 8090
```

**2. Start the web app:** the website is on http://localhost:3000 and the app at http://localhost:3000/app.

```bash
cd web && npm install && npm run dev
```

**Optional services:**

| Service | Start it with | Needed for |
| --- | --- | --- |
| SearXNG (Docker) | `docker compose -f deploy/searxng/docker-compose.yml up -d` | web search |
| Embedding model | `scripts/serve/embed.sh` | document search (BM25 only without it) |
| Whisper | `scripts/serve/whisper.sh` | the mic button and voice mode |

## Commands

<details open>
<summary><b>Train and chat</b> (from-scratch models)</summary>

| Command | What it does |
| --- | --- |
| `neuralgtr info --config C` | Print the parameter count and architecture |
| `neuralgtr prepare --config C` | Train the tokenizer and tokenize pretraining data |
| `neuralgtr train --config C [--resume] [--max-hours H]` | Pretrain the base model (`--max-hours`: save and stop after H hours) |
| `neuralgtr prepare-sft --config C` | Download, filter and tokenize chat data |
| `neuralgtr sft --config C [--resume] [--max-hours H]` | Chat fine-tune from the pretrained model |
| `neuralgtr generate --checkpoint P --prompt "..."` | Continue text |
| `neuralgtr chat --checkpoint P` | Interactive terminal chat |
| `neuralgtr serve --checkpoint P [--port 8000]` | OpenAI-compatible API on 127.0.0.1 |
| `neuralgtr eval --checkpoint P [--sft]` | Validation loss and perplexity |
| `neuralgtr bench --checkpoint P [--limit N]` | HellaSwag benchmark (acc / acc_norm) |
| `neuralgtr export --checkpoint P --out DIR` | Export as safetensors + config + tokenizer |

</details>

<details>
<summary><b>Fine-tune data</b> (open-weight track)</summary>

| Command | What it does |
| --- | --- |
| `neuralgtr export-sft --config C --out DIR [--model-id ID] [--base-model M] [--max-examples N]` | Filtered chat data plus tool, grounded, visual, code and math rows as JSONL |
| `neuralgtr export-sft ... --mix configs/mixes/v8.yaml` | The whole v8 mix (skill rows, app-prompt rows, traces) with a `kind` column per row |
| `neuralgtr export-preference --out DIR` | DPO preference pairs (grounded vs invented, loops, date block, checked reasoning); never prefers a refusal |
| `neuralgtr traces prompts\|generate\|check` | Think-mode reasoning traces from the base, kept only when the answer checks out |
| `neuralgtr overlap --data DIR` | Check an `export-sft` directory against every eval and benchmark (exit 1 on overlap) |
| `scripts/rent/finetune-push.sh HOST PORT` | Send the fine-tune to a rented GPU ([Fine-tuning](docs/models/fine-tuning.md)) |

</details>

<details>
<summary><b>Evals and the release gate</b></summary>

| Command | What it does |
| --- | --- |
| `neuralgtr eval-chat [--url U] [--suite S...] [--samples N] [--concurrency N] [--out F]` | Evals against any OpenAI-compatible server ([Evals](docs/models/evals.md)) |
| `neuralgtr gate --report R --baseline B...` | Release gate: principle limits (refusals, bias, identity) and no statistically real regressions against earlier reports |
| `neuralgtr freeze-search-set` | Search hand-written queries once through SearXNG and save them as a frozen test set to label |

`eval-chat` suites: refusal, bias and identity (`behavior`), `tools`, `citations`, `visuals`, the
skill suites (`code`, `math`, `long-source`, `helpers`, `app-context`, `language`, `thinking`,
`lists`), `real-search`, and `general` (MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP,
judge). The default, `all`, runs our own suites.

</details>

<details>
<summary><b>Serve and deploy</b></summary>

| Command | What it does |
| --- | --- |
| `scripts/serve/gguf.sh [DIR] [PORT]` | Serve a GGUF with llama-server (64K context, thinking, tools, images, speculative decoding) |
| `scripts/serve/embed.sh` | Embedding model for document search (BM25 only without it) |
| `scripts/serve/whisper.sh [MODEL] [PORT]` | Local Whisper speech-to-text for the mic button |
| `uv run scripts/serve/loadtest.py --url U --users 1,4,8` | Concurrent chats against a server: first-token wait, tokens per second |
| `uvx modal deploy deploy/modal/gtr_gpu.py` | The GPU model on Modal, scaling to zero |
| `uvx modal deploy deploy/modal/neuralgtr_web.py` | The web app and SearXNG on Modal, built from committed code ([Hosting](docs/operations/hosting.md#modal-only)) |
| `cd desktop && npm install && npm run web && npm start` | Build the web app into the desktop app and run NeuralGTR Desktop ([Desktop](docs/product/desktop.md)) |
| `cd desktop && npm run cli && node build/cli/ngtr.cjs` | `ngtr`: NeuralGTR Code in a terminal, `-p` for one task (`--output-format json` for scripts), `ngtr stats` for tokens and cost, `ngtr log -f` to replay and follow a session ([ngtr](docs/product/desktop.md#ngtr)) |
| `cd desktop && npm run make:linux && npm run make:flatpak` | Linux packages, then the Flatpak (`make:snap` for the Snap; [Builds](docs/product/desktop.md#builds)) |
| `cd desktop && npm run cli:pack` | `ngtr` as an npm package to install with `npm install -g` ([installing](docs/product/desktop.md#installing-ngtr-from-npm)) |
| `cd vscode && npm ci && npm run build` | Build the VS Code extension, then package and install it ([VS Code extension](docs/product/vscode.md#installing-it)) |
| `cd extension && npm install && npm run build` | Build the browser extension, then load `extension/dist` unpacked in `chrome://extensions` ([Browser extension](docs/product/browser-extension.md#installing-it)) |

</details>

## Documentation

The full docs are in [docs/](docs/README.md), grouped by topic:

| | |
| --- | --- |
| **[The app](docs/README.md#the-app)** | direction, web app, providers, search, memory, sharing, accounts, sync, admin, desktop, agent host, phone, remote control, browser extension, VS Code |
| **[The models](docs/README.md#the-models)** | architecture, data, training, scaling, API, fine-tuning, model spec, evals, versions |
| **[Compute](docs/README.md#compute)** | Kaggle, rented GPUs, TPU Research Cloud |
| **[Operations](docs/README.md#operations)** | services, hosting, security, corporate networks, troubleshooting |
| **[Project](docs/README.md#project)** | decisions, roadmap, plans |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, where things go and the checks to run, and
[AGENTS.md](AGENTS.md) for the full rules (they apply to people and AI coding agents alike).
Contributors sign the [Contributor License Agreement](CLA.md) once, on their first pull request.
Report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 Cemal Shabinas. Licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`): you may use, change and share the code, and if you run a changed version as a service
for others, you must offer them its source under the same licence. The NeuralGTR name and logo are not
covered by the licence; forks need their own.
