# NeuralGTR documentation

NeuralGTR is a free, open-source AI workspace for every model: run one on your own computer, bring any provider, or use a hosted one.
These docs cover the app, how it runs in production, and the reasoning behind it. The docs for our own GTR
models are kept at the end, archived.

**New here?** Read [Product direction](product/direction.md) for what NeuralGTR is and which
privacy promises hold today, then [Web app](product/web.md) for the app.

## Contents

- [The app](#the-app)
- [Operations](#operations)
- [Project](#project)
- [Archived: the GTR models](#archived-the-gtr-models)
- [Archived: compute](#archived-compute)

## The app

Everything a person using NeuralGTR sees: the chat, search, memory, accounts and the desktop app.

| Doc | What it covers |
| --- | --- |
| [Product direction](product/direction.md) | What NeuralGTR is, the privacy promises and their status, the plan for each channel |
| [Web app](product/web.md) | The website and the Next.js chat app: addresses, model picker, visual answers, voice mode, phones, design, layout |
| [Bring your own model](product/providers.md) | External providers and OpenAI-compatible servers: keys, per-model options, the SSRF guard |
| [Connectors](product/connectors.md) | Apps and MCP servers models can use in one click, and NeuralGTR as an MCP server for other AI apps |
| [Web search](product/search.md) | Self-hosted SearXNG and our search layer: queries, page reading, ranking, citations |
| [Memory](product/memory.md) | What the model saves, updates and forgets across chats, and how it recalls earlier chats |
| [Shared and group chats](product/sharing.md) | Live shared chats, read-only links, server-side encryption, reports and moderation |
| [Accounts](product/accounts.md) | Optional accounts, passkeys, two-step sign-in, usage limits, security design |
| [Account email](product/mail.md) | Forgot-password links and security alerts through Resend, the daily cap, privacy |
| [Account sync](product/sync.md) | Chats, projects, memories and settings on every device, encrypted per user |
| [Docs site](product/docs-site.md) | The public docs at docs.neuralgtr.com: serving, pages, search, SEO and llms.txt, stale pages, editing in the console |
| [Admin console](product/admin.md) | Staff roles, sections, Cmd+K search, CSV exports, audit log, system health |
| [Usage statistics](product/analytics.md) | First-party analytics: what is counted and stored, the off switch, the console's Analytics section |
| [Agent host](product/agent-host.md) | Design: NeuralGTR Code's loop in a background process, the protocol every client drives it with, and the SDK |
| [Local Anywhere](product/local-anywhere.md) | The computer's local models from a phone or any browser: connecting, what a device may ask, what is private, limits |
| [Code on your phone](product/phone.md) | Pairing a phone with the desktop app, the encrypted channel, the relay and what it sees |
| [Cloud coding](product/cloud-coding.md) | Code's tools in a disposable hosted sandbox: the tools-only worker, the broker and its caps, the threat model (behind a flag) |
| [Remote control of Code](product/remote.md) | The full Code workspace in any browser: access levels, how it connects, what the computer checks; `ngtr serve`; projects over SSH and in WSL |
| [Browser extension](product/browser-extension.md) | NeuralGTR for Chrome: chats, Code and `ngtr` use your own browser, with your OK per site |
| [NeuralGTR Desktop](product/desktop.md) | The desktop app: what it is, builds, updates, releases, signing in, security, and what became of the Electron app |
| [Switching the desktop app from Electron](product/desktop-switch.md) | A record: every step from the Electron app to the native one, who did it and how it was undone |
| [The native desktop app](product/desktop-core.md) | How the desktop app is built, in Rust: the protocol client, the host behind it, the keychain, session and text models, the window, `ngtr-follow` |
| [Extensions in the browser engine](product/engine-extensions.md) | Extensions in the native app's browser engine: a plan, and why they are off until the system keeps their background behind the proxy |
| [Native app parity checklist](product/desktop-parity.md) | Every feature the Electron app had, whether today's app has it, and how that was checked |
| [NeuralGTR Code](product/code.md) | The coding agent in the desktop app and `ngtr`: tools, permissions, the sandbox, sessions, skills, MCP, automations |
| [Local models](product/local-models.md) | Models on your own computer: finding and downloading them, llama-server and MLX, loading, the speed check, the local API |
| [VS Code extension](product/vscode.md) | Opens `ngtr` beside your editor with the open file or selection |
| [App scoreboard](product/scoreboard.md) | Fixed coding and chat tasks run through the real app on each model, pass rates and regressions |
| [Internationalization](product/i18n.md) | UI strings in message catalogs: keys, ICU plurals, `Intl` formatting, locales, checks, adding a language |

## Operations

How the running system is split up, hosted and protected.

| Doc | What it covers |
| --- | --- |
| [Services](operations/services.md) | The product, admin console, model and search services, and why there aren't more |
| [Hosting](operations/hosting.md) | Free hosting on Modal: web and search container, scale-to-zero GPU, hosted Postgres |
| [Security](operations/security.md) | Threat model, headers, network isolation, SSRF guard, audit results, known gaps |
| [Chromium's security releases](operations/chromium-updates.md) | How we learn of one, how it gets into the native app's browser, how long that takes |
| [Corporate networks](operations/corporate-networks.md) | Company proxies, HTTPS inspection and client certificates for the desktop app and `ngtr` |
| [Troubleshooting](operations/troubleshooting.md) | Logs, the agent host's state, CPU profiles, heap snapshots and private bug reports |

## Project

Decisions, plans and what comes next.

| Doc | What it covers |
| --- | --- |
| [Decisions](project/decisions.md) | Why things are the way they are, and every version pin, newest first |
| [Roadmap](project/roadmap.md) | What's done and what comes next |
| [Q4 2026 plan](project/plan-2026-q4.md) | The zero-budget plan: open-weight fine-tune, rented `gtr-1-mini` run, TRC |

---

Contributor and agent rules are in [AGENTS.md](../AGENTS.md). Docs are part of every change:
when behavior changes, the doc that describes it changes in the same commit.

## Archived: the GTR models

How GTR was built, trained, fine-tuned, measured and served. Archived on 2026-11-30
([decision](project/decisions.md#2026-11-30-the-gtr-models-are-archived)): kept as a record, not planned work.

| Doc | What it covers |
| --- | --- |
| [Architecture](models/architecture.md) | The decoder-only transformer, layer by layer, and why each piece is there |
| [Data](models/data.md) | Pretraining and chat datasets, tokenizer, SFT filters, dedup and decontamination |
| [Training](models/training.md) | The training loop: schedules, checkpoints, resuming, logs |
| [Scaling](models/scaling.md) | From 5M to 100M to 500M and beyond: multi-GPU, longer context, compute estimates |
| [Inference and API](models/api.md) | Terminal generation and chat, and the OpenAI-compatible HTTP server |
| [Fine-tuning](models/fine-tuning.md) | LoRA fine-tune of an open-weight model (Qwen3.5-9B to `gtr-1-9b-ft-chat`) |
| [Model spec](models/model-spec.md) | How every GTR model behaves, how each behavior is taught and measured, the release gate |
| [Evals](models/evals.md) | Our suites, public benchmarks, the gate's significance test, train/test overlap |
| [Model versions](models/model-versions.md) | Every `gtr-1-9b-ft-chat` version: what changed, how it scored, what comes next |
| [Fine-tune run log](models/fine-tune-log.md) | What happened on each fine-tune run, in detail |

## Archived: compute

Where GTR training ran when the budget was zero or small. Archived with the models.

| Doc | What it covers |
| --- | --- |
| [Kaggle](compute/kaggle.md) | Training `gtr-1-mini` for free on Kaggle's 2x T4, session by session |
| [Rented GPU](compute/rent-gpu.md) | Finishing `gtr-1-mini` on one rented GPU in a few hours |
