# NeuralGTR documentation

| Doc | Contents |
| --- | --- |
| [direction.md](direction.md) | what NeuralGTR is: a private AI workspace with GTR by default or any model you bring; privacy promises and their status; channels |
| [providers.md](providers.md) | bring your own model: providers, where keys are kept, per-model options, helper model, setup file, the SSRF guard |
| [architecture.md](architecture.md) | the transformer, layer by layer, and why each piece is there |
| [data.md](data.md) | pretraining and chat datasets, tokenizer, SFT filters, on-disk format |
| [training.md](training.md) | the training loop, schedules, checkpoints, resuming, logs |
| [rent-gpu.md](rent-gpu.md) | finishing gtr-1-mini on a rented GPU in a few hours |
| [fine-tuning.md](fine-tuning.md) | LoRA fine-tune of an open-weight model (Qwen3.5-9B -> gtr-1-9b-ft-chat), `export-sft`, `eval-chat` |
| [model-spec.md](model-spec.md) | how every GTR model behaves, whatever its base or size: principles as behaviors, how each is taught and measured, the release gate |
| [evals.md](evals.md) | how models are measured: set sizes, several samples, the gate's significance test, general benchmarks (MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, judge), the frozen real-search set, train/test overlap |
| [model-versions.md](model-versions.md) | every gtr-1-9b-ft-chat version: what changed, results, and the changes the next versions need |
| [fine-tune-log.md](fine-tune-log.md) | what happened on each fine-tune run: Kaggle quirks, T4 speed, next steps |
| [kaggle.md](kaggle.md) | training gtr-1-mini for free on Kaggle 2x T4, session by session |
| [trc-application.md](trc-application.md) | draft TPU Research Cloud application and what TRC requires |
| [scaling.md](scaling.md) | going from 5M to 100M to 500M+, multi-GPU, compute estimates |
| [api.md](api.md) | CLI generation/chat and the OpenAI-compatible HTTP server |
| [web.md](web.md) | the browser chat UI (Next.js + TypeScript) and how it talks to the API |
| [services.md](services.md) | how the running system is split into services (product, admin console, models, search) and why not more |
| [admin.md](admin.md) | the admin console: staff roles, bookmarkable sections, Cmd+K search, CSV exports, the Staff page, system health |
| [accounts.md](accounts.md) | optional accounts (guests chat freely), two-step sign-in, usage limits, the admin console on its own host, security design |
| [security.md](security.md) | threat model, headers, network isolation, SSRF guard, audit results, known gaps |
| [sharing.md](sharing.md) | shared and group chats: live updates, read-only links, encryption on the server, reports and moderation |
| [sync.md](sync.md) | account sync: chats, projects, memories and settings on every device, encrypted per user on the server |
| [memory.md](memory.md) | memory across chats: what GTR saves, updates and forgets, how it picks what to use, recalling earlier chats |
| [search.md](search.md) | web search: self-hosted SearXNG plus our own search layer (queries, page reading, ranking, citations) |
| [hosting.md](hosting.md) | free hosting on Modal: web app + search container, a GPU that scales to zero, hosted Postgres; content rules for that channel |
| [desktop.md](desktop.md) | plan (draft): the NeuralGTR Desktop app, Electron + TypeScript core + Rust parts, local coding agent, phases |
| [decisions.md](decisions.md) | why things are the way they are; version pins |
| [roadmap.md](roadmap.md) | what comes next |
| [plan-2026-q4.md](plan-2026-q4.md) | zero-budget plan: free open-weight fine-tune, rented gtr-1-mini run, TRC |

Keep these in sync with the code: every change that alters behavior updates the relevant doc.
