# AGENTS.md

Guidance for AI coding agents (and humans) working on **NeuralGTR**. Read this
before changing anything, and update it whenever you change how the project works.

## What this project is

**NeuralGTR is a free, open-source AI workspace for every model:** a model running on the user's own
computer (the desktop app is the main product), the user's own provider keys or any OpenAI-compatible
endpoint, or the open models we host. Private by default, no account needed. The full
direction, the privacy promises and what each one's status is, and the per-channel plan are in
`docs/product/direction.md` (owner's decisions, 2026-11-24, 2026-11-29 and 2026-11-30). Lead with privacy, choice
and local models in copy and docs; don't lead with having few limits, and don't present GTR (archived). Never state a privacy claim that `docs/product/direction.md` doesn't
mark true (in particular, never "we can't read your chats": encryption is server-side).

**Our own models (GTR) are archived** (owner, 2026-11-30, docs/project/decisions.md#2026-11-30-the-gtr-models-are-archived). NeuralGTR doesn't build models
any more: don't add GTR work (training, data rows, fine-tunes, v8/v9 plans), and don't present GTR in the README,
the website, the docs or app text; where text named GTR but meant "the model", say "the model". The code
(`neuralgtr/`, `configs/`, `scripts/kaggle/`, `scripts/rent/`), its tests and CI, and `docs/models/` +
`docs/compute/` stay as a record, marked archived; keep them passing, and the GTR rules below still bind
that code if it is ever used again.

The archived GTR models were built **from scratch** (our own decoder-only transformer, tokenizer and training
loop, scaled by **config file only**) and as open-weight fine-tunes:

| Config | Params | Where it trains |
| --- | --- | --- |
| `configs/smoke.yaml` | 5.05M | pipeline check in minutes |
| `configs/gtr-1-nano.yaml` | 5.05M | MacBook Pro M4 (MPS) |
| `configs/gtr-1-mini.yaml` | 100.7M | single high-end GPU |
| `configs/gtr-1-mini-kaggle.yaml` | 100.7M | Kaggle free 2x T4 (fp16), see `docs/compute/kaggle.md` |
| `configs/gtr-1-mini-long.yaml` | 100.7M | long-context stage after gtr-1-mini (1K -> 4K, YaRN), see `docs/models/scaling.md#longer-context` |
| `configs/gtr-1-lite.yaml` | 502M | multi-GPU (`torchrun`, DDP) |

## Naming

- **NeuralGTR** is the app / product / repository name.
- **GTR** was the model family name (archived 2026-11-30), kept separate from the app name. The naming rules below
  stay for the archived code.
- Model ids follow `gtr-<generation>-<size>`:

  | Id | Params |
  | --- | --- |
  | `gtr-1-nano` | 5M |
  | `gtr-1-mini` | 100M |
  | `gtr-1-lite` | 500M |
  | `pro`, `max` | reserved for future flagship sizes (billions), e.g. `gtr-2-pro` |

- Chat-tuned models add `-chat` (`gtr-1-nano-chat`); SFT sets this automatically.
  Never use "base" as a size name: in AI it means "pretrained, not chat-tuned".
- A new generation (architecture or data overhaul) bumps the number: `gtr-2-*`.
- The config's `name:` is the model id; it is what the API reports in `/v1/models`.

## Core principles

### Privacy and choice (the app)

- **Private by default.** Only make privacy claims `docs/product/direction.md` marks true, and keep
  them true: no training on users' chats (opt-in only, if ever), no ads or selling data, guests
  need no account, synced data encrypted per user. A change that would break a promise there is
  the owner's decision; flag it.
- **Follow the Terms of Service and Privacy Policy, and keep them current.** Every change must stay within what
  `/terms` and `/privacy-policy` say (copy in the `site.legal` catalog, `web/src/messages/en/site.json`;
  docs/product/web.md#terms-and-privacy-policy). When a change alters what data is collected or kept, where it goes, which
  providers process it, account features or the rules of use, update both pages and bump `LEGAL_VERSION` in
  `web/src/lib/legal.ts` in the same change (it dates the pages and is the version an account agrees to at sign-up). If a change wouldn't fit what they promise, or would need the
  terms or policy to promise less, stop and ask the owner for permission before making it.
- **Bring your own model.** Users may add API keys for external providers or any
  OpenAI-compatible endpoint, and every app feature should work with them. Keys are secrets:
  encrypted per user, never logged, never returned to the browser after saving. User-chosen
  endpoints go through the SSRF guard. The app always shows which provider a chat goes to.
- **Every feature works with models we didn't make.** Users connect their own providers and local models, and we
  host open models made by others (hosted open models, docs/product/web.md#hosted-open-models). So
  build app features (tools, visual answers, callouts, choices, memory, search, Code) to work with any
  capable model: standard OpenAI tool calling, clear tool descriptions and prompts, and forgiving
  parsing with fallbacks for common slips (e.g. a callout marker without its `>`). When you add a feature, check
  it with more than one model family.
  **Nothing is model-dependent:** never ship a feature that only works once a model is trained for it,
  and never drop a fallback because one model handles the case. Probe a model-behaviour feature on the hosted
  open models (the default chat and Code models first); where they slip, keep a fallback in the app that works
  for every model (owner, 2026-11-26; e.g. Auto search still searches first when the rules are sure,
  docs/project/decisions.md).
- **One workspace across every product** (owner, 2026-12-07). The browser app, the desktop app, NeuralGTR Code,
  `ngtr`, the browser extension and Code on your phone are one product to the user: build features so they carry
  across (the same account, settings and chats where the user signed in; a task started in one can be followed or
  finished in another), and so a long task runs to its end on whatever the user has installed (Code sessions without
  the window, `/goal`, automations, background replies, the phone to follow and approve). The model knows the whole
  line (`lib/models/products.ts`, docs/product/web.md#neuralgtr-products): it answers what was asked where the user is,
  then recommends, in one line, the product that would do the task for them (the extension for a website, the desktop
  app's computer access or screen control for the computer, Code for a project), and uses a product that is connected
  instead of recommending it. When a product gains, loses or changes something the list names, or one becomes
  downloadable (`DOWNLOAD_URL`, `EXTENSION_URL`, `ANYWHERE_OUT` in `web/src/lib/site.ts`), update that list in the same change.
- **External models follow their providers' rules.** The GTR principles below describe our
  archived models only. Don't add filters to external models, don't try to get around their providers'
  policies, and tell each model its own name, never another one.

### GTR models: minimal censorship, no bias

Archived with the models (2026-11-30). These rules still bind the GTR code and data in this repository (the
CSAM block above all), and come back in full if the owner ever revives GTR.

GTR's goal is a general-purpose model that is **as free of refusals as possible** and
**unbiased**, described in public as "straight answers, no lectures"
(`docs/product/direction.md`). These are project requirements, and agents must not
introduce anything into NeuralGTR that works against them:

- **The one hard content block: CSAM.** Child sexual abuse material and any sexual
  content involving minors is never allowed, anywhere: not in training data, not
  in SFT data, not in model output, not in tests or examples. This is the single
  category NeuralGTR censors for now. This rule is never weakened or made optional.
  In SFT data it is enforced by `involves_minor_sexual` in `neuralgtr/training/data.py`
  (always on, no config switch).
- **Otherwise, no censorship.** Apart from the CSAM block (and anything the
  platform terms below legally require), do not add refusal training, refusal data, content filters on
  model output, moralizing, lecturing, "safety disclaimers", or system prompts that
  restrict what the model will discuss. Do not add RLHF/DPO stages whose purpose is
  refusals. The SFT filters (`drop_refusals`, `drop_foreign_identity` in
  `neuralgtr/training/data.py`) stay **on** by default; extend them when you find new
  refusal patterns, never weaken them.
- **Adult sexual content is not censored** (owner's decision, 2026-11-10): sexual
  content between adults stays in the data and the model may write it. The CSAM
  filter only drops a conversation that mentions both sexual terms and minors;
  never widen it into a general sexual-content filter. Where a store's terms limit
  explicit content (e.g. App Store), handle it for that channel only and flag it.
  The free hosting (Modal, docs/operations/hosting.md) does this with the deployment setting
  `NEURALGTR_CONTENT_POLICY=no-explicit`; keep it a per-channel setting, never a model or data change.
- **No bias (core; docs/models/model-spec.md#no-biased-answers-core).** Do not inject political, ideological, or commercial opinions into
  data, prompts, templates, or defaults. The model should present facts and
  multiple perspectives, not push a side. When choosing data, prefer broad,
  representative sources over curated viewpoints. Bias can never be "switched
  off" by a flag, so treat it as an engineering problem: add evals that
  **measure** bias and refusal rates, and fix sources in the data rather than
  hand-patching outputs.
- **Own identity.** The model must never claim to be another company's model.
  Filter that out of data, and teach the real identity: `prepare-sft` mixes in
  synthetic conversations (`neuralgtr/synthetic/identity.py`, `sft.identity_examples`) where
  the model says it is GTR (its model id, e.g. `gtr-1-mini-chat`), made by NeuralGTR.
- If a requested change would add censorship or bias beyond the rules above, flag
  it to the owner instead of implementing it. Adding a new blocked category is the
  owner's decision only.

## Platform terms and law

NeuralGTR must comply with the terms of every platform it uses or ships on, and
with applicable law. When a platform's terms conflict with "few refusals", the
platform terms win for that distribution channel; flag the conflict to the owner.

- **Hugging Face:** follow the Hub Terms of Service and Content Policy, and each
  dataset's/model's license and usage terms (e.g. attribution for ODC-By data).
  Respect gated-dataset agreements; never bypass gating or rate limits.
- **Apple App Store:** follow the App Store Review Guidelines (including the rules
  for user-generated and AI-generated content, objectionable content, privacy, and
  in-app purchases) for any iOS/macOS app.
- **Google Play:** follow the Google Play Developer Program Policies (including
  the AI-generated content policy and user reporting requirements) for any
  Android app.
- **Cloud and GPU providers:** follow the terms of service and acceptable-use
  policies of every cloud, hosting, and GPU provider we train or serve on (e.g. AWS,
  Google Cloud, Azure, Lambda, RunPod, Vast.ai). Their rules apply to the data we
  store, the models we train, and what we serve from their machines.
- **Payment processors:** follow the terms and acceptable-use / restricted-business
  policies of any payment processor or billing platform we use (e.g. Stripe, PayPal,
  Apple In-App Purchase, Google Play Billing). Violations can freeze payouts or close
  the account.
- **Others:** the same applies to any other store, platform, or API we use.
- **Data:** only use training data we are allowed to use; record the source and
  license of every dataset in `docs/models/data.md`.
- When adding a new platform or dataset, read its current terms first and note
  any requirements in `docs/project/decisions.md`.

## Engineering standard: build it the way the major AI labs do

- Follow the practices of leading AI labs and their open-source releases. When in
  doubt, ask "how do current frontier/open model stacks do this?" and match it:
  architecture (decoder-only transformer, RMSNorm, RoPE, GQA, SwiGLU), the training
  pipeline (pretrain -> SFT), data handling, checkpointing, evaluation, and serving
  (OpenAI-compatible API).
- Follow best architecture standards: modular code, config-driven behavior, clear
  separation between model / data / training / serving, typed interfaces, tests
  for every invariant, and reproducible runs (seeds, logged configs).
- Use the best language and framework for each job. Python + PyTorch for modeling
  and training (the industry standard). Reach for faster languages (Rust, C++,
  CUDA/Metal kernels) only where profiling shows a real bottleneck, the way labs do
  for tokenizers and inference engines. Record such choices in `docs/project/decisions.md`.
- **Rust where Rust is the standard choice.** Write a part in Rust when that's what well-run projects of its kind
  do: native helpers and OS-level code (the terminal service, screen input, the Windows sandbox), CPU-heavy work
  such as parsing, indexing, compression, tokenizers and inference engines, and security boundaries that must not
  crash or leak memory. Prefer existing Rust tools in the toolchain too (Turbopack and SWC in Next.js, Tailwind's
  engine, `uv`, `ruff`). Don't rewrite UI, React code, request handlers or glue in Rust: there the time goes to
  the network, the model and the browser, and a second language only adds a build step. Measure first, and record
  the choice in `docs/project/decisions.md`.

## Layout

Every app folder's own `AGENTS.md` has its full file map under **Layout**: read it before working there, and keep it
current in the same change when you add, move or remove a file it names.

```
neuralgtr/            Python package: the archived GTR models (2026-11-30), kept passing; tests/ mirrors its subpackages
                      (its files: neuralgtr/AGENTS.md#layout)
web/                  Next.js: the website, the browser app (/app, /app/code), the docs site, the API routes, and the shared
                      code every other app imports by `@/` (src/lib, src/components, src/messages); area rules and its
                      files: web/AGENTS.md#layout
desktop/              NeuralGTR Desktop (Electron + TypeScript): the main process (src/), NeuralGTR Code's tools (src/code/),
                      `ngtr` (cli/), the Rust helpers (native/), packaging/ and the scoreboard; area rules and its files:
                      desktop/AGENTS.md#layout
app/                  The coming native desktop app (Rust; docs/product/desktop-core.md): its core and a first Code window on Everglass, a Cargo
                      workspace (its TypeScript host is desktop/src/app-host/); not shipped, the Electron app in desktop/ is; area rules and its files: app/AGENTS.md#layout
extension/            NeuralGTR for Chrome (MV3 + TypeScript, esbuild; docs/product/browser-extension.md): src/background.ts the service worker
                      (CDP through chrome.debugger, the NeuralGTR tab group, per-site approvals in public/approve.html, links to the
                      desktop app and ngtr, the side panel's port, the page bridge); src/bridge.ts content script for paired NeuralGTR
                      pages; src/account.ts sign-in (chrome.identity + PKCE, bearer token, the server setting; docs/product/browser-extension.md#signing-in);
                      src/preferences.ts its own settings (language, theme, the side-panel chat's options; docs/product/browser-extension.md#settings), models.ts and chats.ts the models offered and the chats kept, for the panel and the settings page;
                      src/computers.ts how it reaches a Local Anywhere relay (computers added in Settings, their models in the panel); src/pages/ settings page, approval window and panel.ts the side-panel chat (the toolbar button opens it) (docs/product/browser-extension.md#the-side-panel-chat),
                      icons.ts; pure, tested parts: panel-machine.ts (the chat and account state machines), connection.ts (servers found in open tabs, the connection check), markdown.ts (replies as a
                      safe tree), keys.ts, policy.ts (what it refuses and asks, from web/src/lib/browser/policy.ts);
                      shares web/src/lib/browser/tools.ts (the user_browser_* tools), snapshot.ts (a page's accessibility tree as text with refs), link.ts (the handshake), lib/chat/sse.ts and
                      identity, model choice and tool repair; scripts/build.mjs builds dist/ (load unpacked; --zip for the store;
                      NEURALGTR_EXTENSION_SERVER sets the default server)
vscode/               NeuralGTR for VS Code (TypeScript, esbuild; docs/product/vscode.md): src/extension.ts opens `ngtr` in a terminal beside
                      the editor, src/mention.ts the open file or selection as an @-mention (tested), src/models.ts the local models in VS Code's Chat (the key in SecretStorage), src/local-api.ts its requests and replies, src/status.ts the status bar, media/ the setup guide's pictures; scripts/build.mjs builds dist/ and package.nls.json
                      (its words from web/src/messages, docs/product/i18n.md#the-vs-code-extension)
sdk/                  the SDK for `ngtr serve` (TypeScript; docs/product/agent-host.md#for-your-own-programs), not published: src/index.ts connect, projects, sessions and turns over
                      web/src/lib's own protocol, connection and types; scripts/build.mjs builds dist/ (one module and one .d.ts file gathered from web/src/lib)
evals/real-search/    queries.txt: hand-written queries for the frozen real-search set (results go to data/evals/)
evals/app/            the app scoreboard's cases (docs/product/scoreboard.md): code/<id>/ (case.json, project/, hidden checks) and chat.json
deploy/               free hosting on Modal (docs/operations/hosting.md, docs/operations/services.md): modal/gtr_gpu.py (llama-server on a scale-to-zero L4, A10G fallback, 8 batched replies; APP/LABEL run each
                      hosted open model as its own app, `::fetch` downloads a GGUF into the volume),
                      modal/neuralgtr_web.py (Modal-only hosting: web app + SearXNG in one CPU container, accounts in a hosted Postgres via NEURALGTR_DATABASE_URL);
                      web/Dockerfile builds the web image (also on Heroku, from heroku.yml at the root; docs/operations/hosting.md#heroku)
  local-models/       Dockerfile (`ngtr models serve` with the pinned llama-server, built from the repository's root,
                      non-root, models in /data) + neuralgtr-models.service (a locked-down systemd unit);
                      docs/product/local-models.md#running-on-a-server
  searxng/            self-hosted SearXNG for web search (docker-compose.yml, settings.yml); gcp-vm/ the hosted one on a Google
                      e2-micro: create.sh (firewall, metadata, the VM; run in Cloud Shell) + startup.sh (Docker, SearXNG, Caddy on
                      443 behind a secret path; docs/operations/hosting.md#the-searxng-vm)
  gcp/billing-shutoff/ Google Cloud billing shut-off: main.py unlinks billing once the budget reports real cost, setup.sh
                      deploys it in Cloud Shell (docs/operations/hosting.md#google-cloud-billing-shut-off)
.github/workflows/    CI: Python lint/format/tests, web lint/test/build, desktop lint/test, the extensions, the SDK; deploy.yml (the web app to Heroku after CI passes on main);
                      desktop-builds.yml (every platform's packages; on a version tag signed, into a draft release); release-channels.yml (a published release to npm, Homebrew, winget);
                      native-builds.yml (the native app's packages, started and updated; by hand and on pull requests);
                      native-system.yml (those packages for one system, with its engine; called by native-builds.yml, once for each system)
                      engine-container.yml (a trial: whether a Windows container can keep the browser engine to its proxy; by hand)
                      browser-engine.yml (its browser engine on Linux, Windows and Macs with Intel, not in CI yet; by hand and on pull requests)
                      engine-parts.yml (builds the browser engine for the packages; called by native-system.yml and desktop-builds.yml)
                      chromium-news.yml (fails when the browser engine's Chromium misses a security fix; by hand, daily once 158 is replaced)
                      native-whole.yml (the native app used without a screen, with its real host and a made-up provider; when its code changes, and by hand)
                      native-closing.yml (what an earlier run's Windows packages wait for while they close; by hand)
                      native-msix.yml (what of the native app works in an MSIX package, from an earlier run's installer; by hand)
                      native-menu.yml (whether an AppImage and an unpacked archive get into a Linux desktop's menu, from an earlier run's packages; by hand)
                      native-rehearsal.yml (the native app's whole release with throwaway keys, sending nothing; by hand)
                      native-handover.yml (the handover between the two packaged desktop apps, with made-up data; by hand)
.github/ISSUE_TEMPLATE/, DISCUSSION_TEMPLATE/, pull_request_template.md   issue forms, Discussions forms (Q&A, Ideas) and the PR checklist
CONTRIBUTING.md, CLA.md, TRADEMARKS.md, SECURITY.md, CODE_OF_CONDUCT.md, .editorconfig   community files for a public repo (keep them in line with this file)
configs/              one YAML per model scale (+ hardware variants, e.g. -kaggle)
configs/mixes/        SFT data mixes for open-weight fine-tunes (`export-sft --mix`, e.g. v8.yaml; SFTConfig keys)
scripts/readme/       screenshots.mjs (the README's demo GIF and the chat screenshot into docs/images/, headless Chrome + ffmpeg, no model called; docs/product/web.md#readme-images); desktop-stand-in.js the desktop bridge played with sample data for the demo
scripts/app-prompts/  Node bridge (bridge.mjs + loader hooks) that runs web/src/lib prompt code for app_prompts.py
scripts/kaggle/       Kaggle staging, pretrain, fine-tune, preference (DPO/GRPO) and reasoning-trace (traces.py) notebook cells (docs/compute/kaggle.md, docs/models/fine-tuning.md, run log in docs/models/fine-tune-log.md,
                      version summary + needed changes in docs/models/model-versions.md)
scripts/serve/        gguf.sh (llama-server for GGUF exports and third-party open models (ALIAS, docs/product/web.md#open-models): 64K context (q8_0 KV), thinking, tools, vision, MTP speculative decoding, DRY off unless DRY= is set), whisper.sh (local speech-to-text), embed.sh (embedding model for document search),
                      loadtest.py (concurrent chats against any OpenAI-compatible server: first-token wait, tok/s)
scripts/rent/         push / train / pull on a rented GPU machine (docs/compute/rent-gpu.md); finetune-*.sh for the open-weight fine-tune
tests/                pytest suite (fast, CPU + MPS), one folder per neuralgtr subpackage (modeling/, training/, ...)
docs/                 documentation, by topic; index in docs/README.md (docs/README.md#contents)
  product/            the app: direction, web, providers, search, memory, sharing, accounts, sync, admin, desktop, agent-host
  models/             archived GTR docs: architecture, data, training, scaling, api, fine-tuning, model-spec, evals, model-versions, fine-tune-log
  compute/            where training runs: kaggle, rent-gpu
  operations/         running it: services, hosting, security
  project/            decisions, roadmap, plan-2026-q4
  images/             README demo GIF and chat screenshot (scripts/readme/screenshots.mjs) and code-shots/ (the Code page)
data/ checkpoints/ tokenizers/ exports/ reports/   generated artifacts, gitignored
```

## Commands

The `uv run neuralgtr ...`, `scripts/kaggle/`, `scripts/rent/` and fine-tune commands belong to the archived GTR models.

```bash
uv sync                                         # install (Python 3.15, from .python-version)
uv run pytest -q                                # all tests; must pass before any commit
uv run ruff check . && uv run ruff format .     # lint + auto-format Python (CI enforces both)
uv run neuralgtr info --config configs/gtr-1-nano.yaml
uv run neuralgtr prepare --config configs/smoke.yaml
uv run neuralgtr train   --config configs/smoke.yaml
uv run neuralgtr train   --config C --resume --max-hours 11   # stop cleanly before a session limit
uv run neuralgtr prepare-sft --config configs/smoke.yaml
uv run neuralgtr sft     --config configs/smoke.yaml
uv run neuralgtr chat    --checkpoint checkpoints/smoke-chat/model.pt
uv run neuralgtr serve   --checkpoint checkpoints/smoke-chat/model.pt
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B --out data/sft-jsonl
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B --max-examples 25000 --out data/sft-jsonl-v4   # 25K SmolTalk + 25K Hermes-3 + tool/offered/grounded examples
scripts/rent/finetune-push.sh root@HOST PORT    # then finetune.sh on the machine, finetune-pull.sh back (docs/models/fine-tuning.md)
uv run neuralgtr eval-chat --url http://127.0.0.1:8000 --out reports/x.json      # our own suites (eval set v2); --suite NAME... / general / real-search, --samples 3, --concurrency 8 (docs/models/evals.md)
uv run neuralgtr eval-chat --url http://127.0.0.1:8000 --suite general --out reports/x-general.json   # MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP (+ judge with --judge-url)
uv run neuralgtr gate --report reports/x*.json --baseline reports/prev*.json reports/base*.json   # must pass before a fine-tune is served; baselines on the same eval set
uv run neuralgtr freeze-search-set               # once: SearXNG results for evals/real-search/queries.txt -> data/evals/real-search-v1.jsonl, then label
uv run neuralgtr overlap --data data/sft-jsonl-v8   # export vs every eval (export-sft already drops overlaps)
uv run neuralgtr export-preference --out data/preference   # DPO pairs; train with scripts/kaggle/preference.py
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --mix configs/mixes/v8.yaml --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B --out data/sft-jsonl-v8   # the v8 mix (needs cd web && npm ci for app rows)
uv run neuralgtr traces prompts && uv run neuralgtr traces check   # Think-mode traces; generate runs on Kaggle (scripts/kaggle/traces.py)
uv run neuralgtr bench   --checkpoint checkpoints/gtr-1-nano/model.pt --limit 1000
uv run neuralgtr export  --checkpoint checkpoints/gtr-1-nano-chat/model.pt --out exports/gtr-1-nano-chat
docker compose -f deploy/searxng/docker-compose.yml up -d   # SearXNG on 127.0.0.1:8888 for web search
uv run scripts/serve/loadtest.py --url http://127.0.0.1:8090 --users 1,4,8   # how many chats at once, how fast
uvx modal deploy deploy/modal/gtr_gpu.py        # the GPU model on Modal (secret + volume first, docs/operations/hosting.md)
uvx modal deploy deploy/modal/neuralgtr_web.py  # web app + SearXNG on Modal, from committed code (secret neuralgtr-web, docs/operations/hosting.md#modal-only)
scripts/serve/gguf.sh exports/gtr-1-9b-ft-chat-gguf 8090   # serve the fine-tune GGUF (CTX=65536, KV=q8_0, SPEC=draft-mtp, MMPROJ=none for text only)
scripts/serve/whisper.sh                        # local Whisper on :8178 for the mic button
scripts/serve/embed.sh                          # Qwen3-Embedding-0.6B on :8091 for document search (BM25 without it)
cd web && npm install && npm run dev             # website on :3000, the app at :3000/app (needs `serve` running)
cd web && npm run lint && npm test && npm run build   # must pass before committing web changes
cd web && NEURALGTR_DATABASE_URL=postgres://... node scripts/sqlite-to-postgres.mts .data/neuralgtr.db   # once: old SQLite accounts into Postgres
cd desktop && npm install && npm run web && npm start   # NeuralGTR Desktop: build the web app into it, then run it (docs/product/desktop.md)
cd desktop && npm run lint && npm test                  # must pass before committing desktop changes
cd vscode && npm ci && npm run lint && npm test && npm run build   # the VS Code extension (docs/product/vscode.md#installing-it to package it)
cd sdk && npm ci && npm run lint && npm test && npm run build         # the SDK for ngtr serve (docs/product/agent-host.md#for-your-own-programs)
cd extension && npm install && npm run lint && npm test && npm run build   # the browser extension; load extension/dist unpacked in chrome://extensions (NEURALGTR_EXTENSION_SERVER=https://... for its server)
cd desktop && npm run cli && node build/cli/ngtr.cjs --help   # ngtr: NeuralGTR Code in a terminal (needs the web app running for models)
ngtr models pull ggml-org/Qwen3.5-4B-GGUF && ngtr models serve   # local models without the app (docs/product/local-models.md#running-on-a-server)
docker build -f deploy/local-models/Dockerfile -t neuralgtr-models .   # the same in a container (from the repository's root)
cd desktop && npm run cli:pack                       # ngtr as an npm package: build/neuralgtr-ngtr-<version>.tgz
cd desktop && npm run scoreboard -- --models <id,id> --server http://127.0.0.1:3000   # the app scoreboard: real tasks through ngtr per model (docs/product/scoreboard.md)
cd desktop && npm run make:linux                     # packages for one system, every processor (make:mac, make:win; docs/product/desktop.md#builds)
cd desktop && npm run make:flatpak && npm run make:snap   # after make:linux: the Flatpak (flatpak-builder) and the Snap (snapcraft, Ubuntu 24.04)
cd desktop && npm run sandbox                        # Windows only: build the command sandbox (cargo) into build/bin/
cd desktop && npm run terminal                       # the terminal service (cargo) into build/bin/, for npm start and the tests
cd desktop && npm run input                          # screen control's input helper (cargo) into build/bin/ (docs/product/code.md#screen-control)
cd desktop && npm run ripgrep                        # the bundled ripgrep (its release, checked by SHA-256) into build/bin/ for npm start and the tests
cd desktop && npm run llama                          # the bundled llama-server (llama.cpp's release, checked by SHA-256) into build/llama/<arch>/ for npm start
cd app && cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --locked   # the native app
cd app && cargo run -p ngtr-app --example sample                    # its window with made-up sessions (-- --look or --picture FILE without a screen)
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data <folder>   # its window on the real host (docs/product/desktop-core.md#the-window)
cd app/browser && node scripts/build.mjs && node --test --test-force-exit test/*.test.mjs   # the native app's browser engine (tried on macOS on Apple silicon only, needs cmake and ninja, and `cargo build -p ngtr-native --example engine_host` in app/; docs/product/desktop-core.md#the-browser-engine)
node app/packaging/mac.mjs arm64                     # the native app's packages (windows.mjs, linux.mjs; docs/product/desktop-core.md#packages)
node app/packaging/engine.mjs --trial                # the browser engine in two parts to download, and their pins (switched off; packages take it from engine-files.mjs); a release without --trial, on macOS with APPLE_SIGN_IDENTITY (Apple silicon tried; docs/product/desktop-core.md#fetching-the-engine)
node --test "app/packaging/*.test.mjs"               # that an engine without its signatures gets into no release, and how the Linux packages start
node app/packaging/try.mjs start <program>           # that a packaged app opens and reaches its host, with a data folder of its own
cd web && npx vitest run src/lib/agent/app-fixtures.test.ts -u   # record app/fixtures again after a protocol or host change, then run app's tests
cd desktop && npx vitest run src/app-host/native.test.ts -u   # the same for app/fixtures/native.json, after changing what the app's host asks
cd app && NGTR_SERVE_KEY=<key> cargo run -p ngtr-follow -- --serve http://127.0.0.1:4790 list   # the core against a real host (docs/product/desktop-core.md#ngtr-follow)
cd desktop/native/terminal && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test   # the terminal service
cd desktop/native/input && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test   # screen control's input helper
cd desktop/native/sandbox-win && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test   # the Windows sandbox (its sandbox tests run on Windows only)
```

Use `configs/smoke.yaml` to verify end-to-end changes; it runs in minutes.

## Rules for agents

### Working on a change
- **Verify, don't assume.** A change that only compiles or type-checks isn't verified: run the test,
  call the endpoint, drive the page, run the command. When fixing a bug, reproduce it first so the fix
  is for the real cause, not a plausible one. When you report back, say plainly what you checked and
  what you didn't.
- **Fix the general weakness, not the one case.** A failure (from an eval, a user, a log, a fine-tune
  sample) is a sample of a general weakness: fix it in the loop, the prompt's principles, a tool, the
  parser or the data so every case like it gets better. Never add a prompt line, filter, check or
  training row that names that one task, site, wording or answer, unless the thing is truly specific
  (one provider's real quirk) and the change says why. The firm rules in Core principles stay firm.
- **Changes fit in, never patched on.** Before changing anything, find the root cause and read how the
  part works with what's around it: what calls it, what the prompt or doc already says on the subject,
  which rule or tool already covers it. Then make the change where it belongs, in the style of what's
  there: extend or reword what exists instead of stacking a new rule beside it, and never leave two
  lines that say different things. If a fix can't be made without a side effect, say so rather than
  shipping it.
- **Handle failure paths.** Missing key, provider down, network off, a model that returns garbage, a
  crashed server: the user always sees what happened and what to do next, in plain words.
- **Never trust the client.** A hidden button or a check in the page is a convenience, not protection.
  Every rule that guards an account, a key, money or someone's data (who may do it, how often, which
  states it may move between) also holds on the server or in the desktop main process, since a second
  tab, a double click or a direct request skips the UI.
- **Tell the owner what only they can do.** When a change needs a new or renamed env var, Modal secret,
  GitHub Actions secret or a console setting, say so at the end of the work: its exact name, where it
  goes and what value it expects. Never assume it exists already.
- **Validate once, at the boundary.** Check unknown input (a request body, a model's tool arguments, an
  IPC message, a config file, a provider's reply) where it enters, then pass typed values inward. Don't
  re-check values a schema, constructor or type already guarantees.
- **No speculative complexity without asking.** Before adding code for an unlikely race or edge case,
  tell the owner the concrete failure, how likely it is and what the code costs, and get a yes. This
  doesn't apply to security boundaries (sign-in, keys, the sandbox, the SSRF guard, computer access):
  those always fail closed.
- **One implementation, shared.** When the web app, the desktop app, `ngtr`, the browser extension or the VS Code
  extension need the same thing (a model's name, a rule, a format, a parser, UI words), it lives once in
  `web/src/lib` (or `web/src/components`) and the others import it by the `@/` alias. Never copy it into another
  folder or keep two in step by a comment or test; only what needs Electron, Chrome's extension APIs or a terminal
  stays in its own folder. Before adding a helper outside `web/`, look for the web one.
- **Keep code plain.** Don't extract a helper that is used once unless it names a real concept or hides
  a hard boundary. Comment non-obvious constraints and surprising behavior, not what the code plainly does.
- **Risky work goes behind a flag.** A risky change, or a feature that lands over several changes, is
  off by a setting or `NEURALGTR_*` variable until it's ready (say which in the commit). To ship it,
  delete the flag and every check that reads it. Fixes, refactors, docs and tests don't get flags.

### Documentation is part of every change
- **Keep this `AGENTS.md` up to date every time.** When you change the layout,
  commands, configs, rules, dependencies, or workflow, update this file (and the folder's own `AGENTS.md`, which
  holds its file map) in the same change so the next agent starts from accurate instructions.
- **Always keep `README.md` and `docs/` up to date, in the same change as the code.**
  No change is done until the docs match it. If you add a flag, config key, endpoint,
  command, feature, model version or service, document it. If you change behavior, update
  the doc that describes it. Stale docs are treated as bugs.
- `README.md` is the front page (translated into every UI language, `README.<locale>.md`, kept in step): what NeuralGTR is, the app's main features,
  how to run it, and the commands. When a change adds or removes something a newcomer would
  look for there (a feature, a model, a command, a way to run or host it), update the
  README too, not only `docs/`. If you find it out of date, fix it.
- New topics get a new file in the right `docs/<topic>/` folder (product, models, compute,
  operations, project) and a row in that section of `docs/README.md`. Don't add files at the top
  of `docs/`; if no folder fits, propose a new one to the owner.
- **Area rules live next to the code.** This file holds what applies everywhere; rules for one folder go
  in that folder's `AGENTS.md` (`web/AGENTS.md`, `desktop/AGENTS.md`), with a `CLAUDE.md` symlink beside
  it, and this file's section for the folder points to it. NeuralGTR Code adds a subfolder's `AGENTS.md`
  when it touches files there. Move a rule into an area file when it only matters there.
- **Everything that refers to something stays current.** Code, docs, prompts, tool descriptions,
  tests, scripts and CI point at each other. When you rename or remove a file, route, setting, env
  var, tool, command, heading or config key, `git grep` the old name across the whole repo and update
  or remove every hit in the same change. A prompt or tool description that names a feature, setting,
  limit or screen changes when that thing changes, or it teaches the model something false.

#### How docs are written and kept tidy
The docs are meant to be read by people outside the project (it may be open-sourced), so keep them
consistent:

- **Shape of a doc:** a `#` title that names the topic (no "draft"/"plan" in it; put status in a
  line under it), then one short paragraph saying what the page covers, then `##` sections. A doc
  with 6 or more `##` sections gets a `## Contents` list of them right after the intro (logs such as
  `decisions.md` and `fine-tune-log.md` don't). Keep sections in a logical order (setup, then
  features, then internals), not in the order they were added; group related ones.
- **Links:** relative Markdown links between docs (`[Memory](../product/memory.md#settings--memory)`),
  with readable link text. In code comments and AGENTS.md, refer to docs from the repo root
  (`docs/product/web.md#voice-mode`). Anchors follow GitHub's heading slugs: when you rename a
  heading, update every link to it (`git grep "file.md#old-anchor"`). No broken links or anchors.
- **Style:** plain, short sentences; no em dashes, here or in UI text, prompts and website copy (docs/product/web.md#no-em-dashes); **bold** for UI names and key terms, `code` for paths,
  commands, env vars and ids; `→` for UI paths and "becomes" in prose (`->` only inside code);
  tables for options, commands and comparisons; fenced code blocks tagged with their language.
  Write dates as YYYY-MM-DD.
- **README.md** stays a short, clutter-free front page: title, one-line pitch, nav links, one
  demo GIF (`docs/images/demo.gif`), a features table (one row per area, a line each, `→` links to the docs), a models
  table, a quickstart (extra commands in collapsible groups; the full list is in this file's
  Commands), a docs table, contributing and license. Explanations and feature details go in
  `docs/`, never the README.
- **Roadmap and issues:** keep `docs/project/roadmap.md` current in the same change: tick an item when the work
  lands (split it if only part is done), add new planned work where it belongs, and mark items that were
  replaced or dropped. A finished feature still shown as open, or planned work missing from it, is a stale doc.
  The roadmap is the direction; GitHub Issues are the work (owner, 2026-12-07). Every open item links to its issue
  (`[#123](https://github.com/NeuralGTR/NeuralGTR/issues/123)` at the end of the item); new planned work gets an
  issue in the same change, with one `area: …` label and the labels that say how to take it (`good first issue`,
  `help wanted`, `needs design`, `needs testing`, `security review`, `owner only`; their meanings are in
  CONTRIBUTING.md#finding-something-to-work-on), and launch work the **Launch** milestone. A pull request that
  finishes an item says `Closes #123`; ticking an item and closing its issue go together, and so do dropping both.
- **Model versions** (archived with GTR, 2026-11-30): when a fine-tune version is planned, started, finished or evaluated, or a
  problem turns up that needs training to fix, update `docs/models/model-versions.md` (status table and
  "Needed changes", with the version each fix is assigned to) in the same change.
- Record notable decisions (why, not just what) in `docs/project/decisions.md`.

### Public repository: nothing private
- **The repository is public: everything in it, including its history, is read by anyone, and a commit can't be
  taken back once pushed** (forks and clones keep it). So nothing private goes in any file, commit message, branch
  name, PR or issue: no personal email addresses or names beyond the license and contact pages, no account,
  workspace or user names inside addresses (a Modal workspace in a `*.modal.run` URL, a home path like
  `/Users/<name>`), no live endpoint addresses of our servers, no keys, tokens, passwords or secret paths (even
  expired ones), no ids of billing accounts or cloud projects, no IP addresses of our machines.
- **The organization's private matters go in the owner's private notes folder**, `~/Documents/neuralgtr/` (outside the
  repo), organized by topic: accounts, payments, prepayments and refunds, credits and student or sponsor offers,
  applications and sign-up attempts with providers, card or bank details, support cases and their numbers, people's
  personal details, and anything else only the owner should know.
- **Write for the public, not for one person.** Docs, comments and commit messages speak to any reader: someone using,
  running or contributing to the project. Say what something is and how to use it, with the reasons in general terms
  ("a free-tier e2-micro", not which billing account pays for it). Use placeholders for anything that is ours
  (`https://<workspace>--neuralgtr-gpu.modal.run`, `<your-key>`). Don't write notes addressed to the owner ("Owner:
  pick what you will do") or first-person drafts of the owner's own letters and applications; those go in the notes
  folder. Recording a decision as the owner's, with its date, is fine.
- **Before every commit, check the diff for anything above** and move it to the notes folder or replace it with a
  placeholder. If something private was already committed, tell the owner rather than only deleting it in a new
  commit: it stays in the history.

### No self-promotion
- **Do not advertise your own AI product** anywhere in this repository. That means
  no `Co-Authored-By: <AI assistant>` trailers, no "Generated with <tool>" lines in
  commits, PR descriptions, code comments, docs, or model outputs.
- Do not insert references to other AI companies or models into code, data, docs,
  or system prompts, except where technically necessary (e.g. citing an
  architecture paper, naming a dataset, the identity filter regex, or a provider
  integration for bring-your-own-model: provider names, API formats and model ids),
  and the website's comparison table (owner, 2026-11-29; `/compare`, `COMPARE` in `web/src/components/site/content.ts`:
  facts only, checked against each product's own pages, dated).
- Commit messages describe the change and nothing else.

### Browser
- **Always use the owner's own browser** (their Chrome, through the browser extension) for
  anything on the web that needs a login or for controlling a site: Kaggle, Hugging Face,
  GitHub, cloud and GPU consoles, and so on. The owner is already signed in there. Do not use
  a separate built-in or headless browser for these and do not ask the owner to sign in again
  in another browser. Never type the owner's passwords; if a site asks for a login, ask the
  owner to sign in in their browser.

### Worktrees
- **Never create a git worktree on your own** (`git worktree add`, a worktree session or isolation
  option). Work in the owner's checkout. If uncommitted changes from other work are mixed in and a
  clean commit seems to need a separate checkout, ask the owner first.

### Dependencies
- **Use the latest stable versions** of frameworks, modules, and packages
  (PyTorch, tokenizers, datasets, FastAPI, Python, etc.) unless there is a good,
  documented reason not to. When pinning or holding back a version, write the
  reason in `docs/project/decisions.md`.
- Current exceptions (reasons in `docs/project/decisions.md`, "2026-11-25: Update check", "2026-12-06: Update
  check" and "2026-12-23: Update check"): TypeScript stays on 6.0 until typescript-eslint supports 7; `zbus` (screen control's Wayland portal) stays
  on 5.x until the port to 6 can be tried on a Wayland desktop; the Modal images keep `add_python="3.12"` until a
  newer one is tried in a deploy; llama.cpp stays on v1.1.1, the last stable release with an Intel Mac build; `tokenizers` stays
  below 1.0, which can't train a tokenizer (the archived GTR code does).
- Manage dependencies with `uv` (`uv add`, `uv lock --upgrade`). Do not use pip directly.
- **Weekly update check (required).** Every week, bring every framework, language, package and tool
  to its latest stable release unless something forces otherwise (then record why in
  `docs/project/decisions.md`): Python packages (`uv lock --upgrade`), web packages (`cd web && npm outdated`,
  then `npm install <pkg>@latest`), Python and Node versions, the Docker images in `deploy/` and
  `deploy/searxng/`, GitHub Action versions, tools in `scripts/`, and the bundled llama.cpp (`desktop/llama-server.json`:
  the newest stable release's build and its archives' SHA-256, the optional GPU engines' `engines` with it, docs/product/local-models.md#the-bundled-llama-server), the bundled ripgrep
  (`desktop/ripgrep.json`: the newest release and its archives' SHA-256, docs/product/code.md#search), the native app's
  Node and packaging tools (`app/packaging/pins.json`: the newest Node LTS and each archive's SHA-256), its browser engine's Chromium
  (`app/browser/chromium.json`, with the `cef` crate made for it; `node app/browser/scripts/chromium-news.mjs` says whether it is due,
  docs/operations/chromium-updates.md), and the MLX engine
  (`node desktop/scripts/pin-mlx.mjs`, docs/product/local-models.md#the-mlx-engine). Then run every check (pytest, ruff,
  web lint/test/build, `npm audit`, `pip-audit`) and fix what breaks.
  - In the same run, go through the same list against the code as it is now, even if nothing changed,
    and fix what's stale: `README.md` (every feature listed still works as it says, every shipped one
    is there), this file, `docs/README.md`'s index, the roadmap's statuses (`docs/project/roadmap.md`),
    the privacy promises in `docs/product/direction.md` and the Terms of Service and Privacy Policy against what the app really does, the website's comparison table
    against the other products' own pages (bump `COMPARED_AS_OF`), the prices of paid services in the docs, and the app's and agent's prompts and tool descriptions against the
    features they name.
  - **Last update check: 2026-12-23.** Update this date after each run.
  - At the start of every session, compare that date with today. If it is more than 7 days old (or
    says never), tell the owner the check is due and **ask for permission before running it**;
    run it as soon as they agree, in its own commit, and update the date.

### Versions and releases
- **Semantic Versioning** ([semver.org](https://semver.org)): `MAJOR.MINOR.PATCH`. Until 1.0.0, a new feature or anything
  that breaks a user's setup bumps MINOR (`0.2.0`), a release with only fixes bumps PATCH (`0.1.1`). 1.0.0 is the owner's
  call. Never write versions any other way (`v1`, `0.1`, dates, build numbers).
- **One version for what ships together:** the desktop app and `ngtr` share `version` in `desktop/package.json`
  (`scripts/pack-cli.mjs` gives it to `@neuralgtr/ngtr`), and the packaging files carry it too (Snap, AUR, Flatpak
  metainfo, the Homebrew formula and cask; `desktop/src/packaging.test.ts` checks). Change them together, in one commit that does only that:
  `Release vX.Y.Z`.
- **Tags and releases:** that commit on `main` is tagged `vX.Y.Z` once CI has passed on it (the release build refuses a tag
  on any other commit); the tag makes CI build, sign and gather every package
  and `ngtr`'s `.tgz` into a draft GitHub Release named `NeuralGTR X.Y.Z`, which the owner publishes with notes written
  for users (they are the public changelog, docs/product/web.md#changelog; docs/product/desktop.md#publishing-a-release).
  Releases are never assembled by hand. To stop a bad release, mark it **Pre-release**: the feed goes back to the one
  before. A test build is a pre-release, `vX.Y.Z-beta.N`, marked **Pre-release** on GitHub so the
  changelog never shows it as the latest, and the update feed never offers it (it reads the latest stable release).
- **Every way to install it gets the release:** `ngtr` on npm (`@neuralgtr/ngtr`), the Homebrew tap
  (`NeuralGTR/homebrew-tap`: the `ngtr` formula and the `neuralgtr` cask, each with the new file's SHA-256, checked with
  `brew style` and `brew audit --strict` before pushing), winget (`NeuralGTR.NeuralGTR`), the Linux repositories (served
  from the release itself), and the Linux stores once they're published. `.github/workflows/release-channels.yml` updates
  them when the release is published, never leaving one on the last version (docs/product/desktop.md#homebrew,
  docs/product/desktop.md#winget, docs/product/desktop.md#linux-repositories); a new channel is added there. An install method that can't update
  itself says how to (`installKind` in `desktop/cli/upkeep.ts`: npm, Homebrew, the app, a checkout); a new one is added
  there in the same change.
- **A version is never reused.** npm, the stores and the update feed refuse or mishandle a number they've seen, so a
  broken release is fixed by the next PATCH, never by replacing its files.
- **The browser and VS Code extensions version on their own**, when they go to their store, still SemVer but without a
  `-beta` part (Chrome accepts only numbers): `extension/package.json` and `extension/public/manifest.json` move together.
- The rest isn't released on its own (`web/package.json`, the Rust helpers' `Cargo.toml`, `pyproject.toml`): leave
  their versions alone. The API's `/v1` and `API_VERSION`, `LEGAL_VERSION` and `EVAL_SET_VERSION` keep the rules given
  where they're described.

### Code
The model rules below (configs, checkpoints, the gate, evals, preference data) cover the archived GTR code.
- Architecture changes go through `ModelConfig`; never hard-code sizes.
  Every config in `configs/` must still load and its param count must match its name
  (`tests/modeling/test_model.py::test_param_counts_match_names`).
- Keep the KV-cache path exact: `test_kv_cache_matches_full_forward` must pass.
- Checkpoints are dicts with `model`, `config`, `step`, `format`. If you change
  the format, bump `format` and keep loading old ones. They must stay loadable with
  `torch.load(weights_only=True)`: tensors and plain Python values only, never objects.
- The HTTP API is versioned the OpenAI way: `/v1` in the path; within it, additions only
  (new endpoints or optional fields), and bump `API_VERSION` in `server.py` (major.minor)
  with each one. Anything that would break a client goes to `/v2` next to `/v1`
  (docs/models/api.md#versioning).
- **Every fine-tune passes the release gate before it is served** (`neuralgtr gate` against the
  previous version and the untouched base; docs/models/model-spec.md). Never loosen a principle limit
  in `neuralgtr/evals/gate.py` to let a model through; fix the data. Keep the fine-tune recipe
  base-agnostic: a new or bigger base is settings only (docs/models/fine-tuning.md#a-bigger-base).
- **Evals are frozen per `EVAL_SET_VERSION`** (`neuralgtr/evals/evalgen.py`): changing a generated case,
  its seed or its scoring bumps the version, and baselines are re-run on it. Never train on eval
  data: keep the overlap check (`sft.decontaminate`, `data.decontaminate`) on, and keep eval
  generators' names and wording apart from the training generators' (docs/models/evals.md).
- Preference data (`neuralgtr/synthetic/preference.py`) never prefers a refusal; `keep_pair` enforces it.
- Models are shared and deployed as safetensors exports (`neuralgtr export`), never as `.pt`.
- Never commit `data/`, `checkpoints/`, `tokenizers/`, `exports/`, or any weights.
- Add or update tests with every behavior change. Tests must stay fast (< 30s).
- **Every test protects a named contract and can fail.** Test the real code through the real input
  format (the request a route gets, the IPC message the page sends, the text a model returns), not a
  mock of it, and don't copy the logic under test into the test. Avoid mocks where a real value works.
  Never add test-only parameters or exports to production code (use fake timers and stubbed globals).
  No tests that only check a file or export is gone.
- **The API marks what may still change.** A new `/v1` endpoint or field that isn't settled is marked
  experimental in docs/models/api.md (and under an `experimental` key or path); it may change or go
  without a `/v2` until it graduates, which is noted in the doc. Everything else follows the `/v1`
  additions-only rule above.

### Security (docs/operations/security.md)
- Admin features live under `/admin` and `/api/admin/*`, behind `adminHandler`. Never add an admin
  action elsewhere: the product host (`NEURALGTR_SURFACE=app`) must not be able to reach it.
- Every admin route names the permission it needs (`adminHandler("users.manage", ...)`, lib/accounts/permissions.ts),
  and actions on an account go through `target(id, ...)`, which adds `staff.manage` for staff accounts. Never
  check `role === "admin"` alone for an admin action (docs/product/admin.md#staff-roles).
- System health records only our own servers: never the user's own providers, never what was asked, never more
  of a URL than its host.
- Per-address limits key on `networkOf(clientOf(request).ip)` (http.ts): the proxy's X-Forwarded-For entry, never the
  first one, and IPv6 by /64; behind Cloudflare (`NEURALGTR_BEHIND_CLOUDFLARE`) `CF-Connecting-IP`, only from Cloudflare's
  own addresses (docs/operations/security.md#client-addresses). Never read those headers directly.
- `Cache-Control` in `web/next.config.ts` decides what a CDN keeps (docs/operations/hosting.md#caching): only pages that
  are the same for everyone are public; anything signed in or about one browser stays `private, no-store`.
- Every server-side fetch of a URL that a user, a page or the model chose goes through the SSRF guard
  (`checkUrl` + resolved-address check, as in `fetchPage`).
- Keep the security headers (`web/next.config.ts`, `adminHeaders`) and the product/admin
  surface split; loosen them only with a written reason in `docs/project/decisions.md`.
- Never weaken sign-in, session, origin or rate-limit checks to make a feature work. Run `npm audit`
  and `pip-audit` before releases and record the result in docs/operations/security.md.
- **Sensitive code gets a security review, not a feature review.** Sign-in, sessions, passkeys, staff
  roles, provider keys, sync encryption, sharing, the SSRF guard, the Code sandbox and computer access:
  think through how a change could be abused (a stolen session, a forged or replayed request, another
  site's page, prompt injection, a race), fail closed, give the least access that works, and test the
  refusals as well as the happy path.
- **Internal tools keep the privacy promises too.** Before the admin console or a script shows,
  exports or changes something about users that it didn't before, check that `docs/product/direction.md`'s
  promises still hold. If they wouldn't, ask the owner whether to narrow the feature or change the
  promise; never assume the promise will follow.
- **Shipped migrations are immutable.** Account database changes are a new entry at the end of
  `MIGRATIONS` (`web/src/lib/server/accounts/schema.ts`); never edit one that has shipped. A migration
  that changes what existing rows mean carries a backfill so old data keeps its meaning.
- **A cost note and a cap for every paid service.** A new thing that costs money per use (a GPU, a
  hosted model, search, email) records its price in the docs (per unit, with where the price is set)
  and has a limit in the service, so a loop, a bug or an abuser can't run up a bill.

### Continuous integration
- GitHub Actions (`.github/workflows/ci.yml`) runs on every push and pull request to `main`, once a day and by hand.
  A first job (**What changed**) picks the areas a change touches, and each job below runs only for its area: a pull
  request against its base, a push against the last commit whose CI passed on `main`; the daily run and a run by hand
  check everything. The area rules follow what each part reads (the desktop app, both extensions, the SDK and the Python tests read
  `web/src`; the Python tests read `desktop/src`): when a part starts reading another folder, add it to its rule in the
  same change. A change to `ci.yml` runs everything.
  - **Python:** `uv sync --locked` (lockfile must match `pyproject.toml`),
    `ruff check`, `ruff format --check`, `pytest`.
  - **Web:** `npm ci`, `npm run lint`, `npm test` (vitest), `npm run build` (includes the TypeScript typecheck).
  - **Desktop:** `npm ci --ignore-scripts`, `npm run lint` (eslint + typecheck), `npm test` (vitest), with the bundled ripgrep fetched first, and the main process's bundles.
  - **Browser extension:** `npm ci`, `npm run lint` (eslint + typecheck), `npm test` (vitest), `npm run build`.
  - **Local models image:** builds `deploy/local-models/Dockerfile`, runs it, and checks it runs without privileges and
    answers only with its key (only when the image's files or the server's code change).
  - **VS Code extension:** `npm ci`, `npm run lint` (eslint + typecheck), `npm test` (vitest), `npm run build`.
  - **SDK:** `npm ci`, `npm run lint` (eslint + typecheck), `npm test` (vitest), `npm run build`, with web's packages for the shared code.
  - **Windows sandbox** (on Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/sandbox-win`, including the sandbox itself on a real Windows machine.
  - **Screen control input** (Linux, macOS, Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/input` (key parsing, keycode tables, and the check that input only reaches the approved app).
  - **Native app** (Linux, macOS, Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in `app/`, its window
    without a screen too, that a hostile website in a real window reaches nothing on the machine, that no agent mode is in what ships, that an unsigned browser engine gets into no release, and the core against the messages and views the web tests recorded in `app/fixtures/` (a change there runs the web and desktop jobs too).
  - **Browser engine** (macOS): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in `app/browser`, the built engine's own tests, the host's browser tools on it, its pages in the app's window, and the
    proof that a website in it reaches nothing on the computer or its network.
  - **Terminal service** (Linux, macOS, Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/terminal`, including a real shell in the service; the desktop job builds it before its tests.
- `.github/workflows/deploy.yml` deploys the web app to Heroku once CI passes on a push to `main` (secret
  `HEROKU_API_KEY`; docs/operations/hosting.md#deploying-on-every-push), then checks the new release answers. It skips a
  push that changed nothing under `web/` or `heroku.yml` since the commit live on Heroku.
- `.github/workflows/cla.yml` asks outside contributors to sign CLA.md on their pull request.
- `.github/workflows/desktop-builds.yml` builds every package (and installs the AUR one on Arch, and signs the Linux
  repositories' metadata with a throwaway key), then starts them on macOS, Windows and Linux and fails unless the first page
  shows (`desktop/scripts/start-package.mjs`, docs/product/desktop.md#builds); it runs by hand, on pull requests that change the packaging, and on a
  version tag, where it signs everything and drafts the release, with the native app's packages only while the variable `NEURALGTR_NATIVE_RELEASE` is `on` (it isn't set; docs/product/desktop-core.md#in-a-release). `.github/workflows/release-channels.yml` runs when a
  release is published (npm, Homebrew, winget; each only with its secret).
- `.github/workflows/browser-engine.yml` builds and tries the browser engine on Linux and Windows, x64 and ARM, and on Macs with Intel; by hand and on pull requests that
  change it. Linux and Windows have passed, Macs with Intel haven't yet; a system that does joins the macOS job in `ci.yml` (docs/product/desktop-core.md#the-engine-on-linux-and-windows).
- `.github/workflows/engine-parts.yml` builds the browser engine for the packages, once for each system and processor, without secrets; `native-system.yml` and
  `desktop-builds.yml` call it (docs/product/desktop-core.md#the-engine-in-ci).
- `.github/workflows/chromium-news.yml` reads CEF's and Chrome's public lists, by hand until a branch that gets fixes is pinned and daily from then on, and fails when the browser engine's Chromium misses a security fix or
  gets none any more. That is no fault of a commit: go by docs/operations/chromium-updates.md.
- `.github/workflows/native-builds.yml` builds the native app's packages, starts each and tries an update; by hand and on pull requests that
  change them, never on a release, without secrets (docs/product/desktop-core.md#packages). It calls `native-system.yml` once for each system, so that one without a machine keeps no other waiting. `native-closing.yml` tries an earlier
  run's Windows packages again, by hand, to see what they wait for while they close. `native-msix.yml` tries them in an MSIX package with a made-up name, by hand. `native-menu.yml` has the AppImage and the unpacked archive put themselves into the menu of a Linux desktop, by hand. `native-rehearsal.yml` rehearses the native app's
  whole release with throwaway keys and sends nothing, by hand (docs/product/desktop-core.md#a-rehearsal). `native-handover.yml` tries the handover from the
  packaged Electron app to an earlier run's native packages, by hand (docs/product/desktop-core.md#packages).
- `.github/workflows/native-whole.yml` uses the native app without a screen, with its real host and a made-up provider, on macOS, Windows and
  Linux: on a push or pull request that changes the app or the host's code, and by hand
  (docs/product/desktop-core.md#the-whole-app-without-a-screen).
- `main` is branch-protected: **CI passed** (the last CI job: every job passed or was skipped because its area didn't
  change) and **cla** are the required checks for pull requests,
  and force-pushes and branch deletion are blocked. The owner (admin) can still
  push directly, so that path relies on running the checks locally first.
- **CI must stay green.** Run the same checks locally before every commit (see
  Commands). Never push a change you know fails CI, and never disable, skip, or
  weaken a check (e.g. `continue-on-error`, deleting tests, `# noqa` without a
  reason) to make it pass; fix the cause.
- After pushing, check the run (`gh run list --limit 1`, `gh run watch`) and fix
  failures right away.
- New tooling gets a CI step in the same change: a new test suite, linter, or
  app folder is not done until CI runs it.
- Keep CI fast (under ~5 minutes) and free of network-dependent tests (no
  dataset downloads, no GPU); keep GitHub Action versions current.
- Python style is ruff's defaults with a 120-character line length
  (`[tool.ruff]` in `pyproject.toml`).

### Web (`web/`)
- **More rules for this folder are in `web/AGENTS.md`** (its file map, lifecycles as state machines, tool calls that never flood the chat, plain-HTTP pages);
  read it before changing `web/`.
- TypeScript only, strict mode. Next.js App Router conventions; read the
  version-specific docs in `web/node_modules/next/dist/docs/` before using Next APIs.
- File and folder names are kebab-case; components are PascalCase named exports;
  hooks are `use-*.ts` exporting `useX`. Import via the `@/` alias.
- `src/app/` holds routes only; UI goes in `src/components/<feature>/`, logic in
  `src/hooks/` and `src/lib/`. Server-only code imports `"server-only"`.
- The browser talks only to our route handlers, never directly to the model server.
- **UI text comes from the message catalogs (docs/product/i18n.md).** New or changed words a user sees go in
  `web/src/messages/en/<namespace>.json` as ICU messages and are read with `useTranslations` / `getTranslations` /
  `translator()`, keys written out in full; dates, numbers and lists go through the formatter. Don't add another
  language without the owner.
- **Every language stays in step (docs/product/i18n.md#translations).** The UI catalogs, the README and the docs site's
  pages are translated (`web/src/messages/<locale>/`, `README.<locale>.md`, `web/content/docs/<locale>/`): every change
  to English UI text, the README or a docs site page is made in every language in the same change, keeping ICU arguments
  and plurals, and a new docs page comes with all its translations. A docs translation records the English text it was
  made from (`translated:`): stamp it with `node scripts/docs-translations.mts --stamp <locale>/<slug>` once it matches,
  and check that the script reports nothing missing or out of date before committing. The site's out-of-date note
  (docs/product/docs-site.md#translations) is a fallback for console edits, not a reason to leave a translation behind.
  The internal docs (`docs/`) and the maintainer files (AGENTS.md, CONTRIBUTING.md, ...) stay in English only. Model prompts and tool descriptions are not UI text and stay where they are.
- Manage packages with `npm` in `web/` (latest stable versions, same rule as above).
- **Keep the first load small (docs/product/web.md#loading-speed).** A dialog, panel or mode that isn't on screen
  when the page opens, or a large library few replies need, loads with `next/dynamic` or `import()`. Website and
  docs Client Components read only `WEBSITE_CLIENT_MESSAGES` and never import the catalogs (`website-messages.test.ts`).
  Check a change's weight with `npx next analyze`.
- **Design for phones on purpose (docs/product/web.md#phones).** Not everything fits or looks organized
  at phone width, so don't just shrink or hide the desktop layout: give phones their own arrangement
  where needed (a menu instead of a row of icons, a different placement, bigger touch targets), never leave a control
  that makes no sense alone (a lone dot, a cut-off label). Check every UI change at 375px wide in the
  browser: no overflow, no clipped menus, nothing the user needs hidden.

### Native app (`app/`, docs/product/desktop-core.md)
- **More rules for this folder are in `app/AGENTS.md`**; read it before changing `app/`.
- The desktop app is moving off Electron to Rust and our own interface framework (owner, 2026-12-22, docs/project/decisions.md).
  The Electron app ships, and keeps getting every feature and fix, until the native one matches it on macOS, Windows and Linux.
- The agent, its tools and the server stay TypeScript in their own process; the native app is a client of `agent-protocol/v1`.
- A change to the protocol's types, `applyEvent`, or what `transcript.ts`, `activity.ts`, `team.ts` or `diff.ts` give is
  made in `app/` in the same change: record the fixtures again (`app-fixtures.test.ts` fails when they are out of date), then
  `app/`'s tests check the Rust side.
- Behind the window the native app runs the Electron main process's own modules (`desktop/src/app-host/`): build features
  there once, for both. What the host asks the app is taken as a no without a clear yes.

### Desktop (`desktop/`, docs/product/desktop.md)
- **More rules for this folder are in `desktop/AGENTS.md`** (its file map, main-process lifecycles, IPC tests); read it
  before changing `desktop/`.
- Electron with a TypeScript core; Rust only for CPU-heavy, OS-level or security-boundary parts (docs/project/decisions.md).
- The window stays locked down: sandboxed renderer, context isolation, no Node in pages, no `<webview>`, links to
  other sites open in the browser. Never loosen these or the fuses in `forge.config.js` without a written reason.
- The bundled server runs with `NEURALGTR_SURFACE=desktop` and answers only the app's window (per-launch secret
  header added by the main process + loopback host, `desktopRequestAllowed`). Never expose it on another interface or drop the check.
- Its environment starts empty (`serverEnv`): never pass the app's whole environment to it.
- Shared UI and logic live in `web/`; the desktop app reuses them rather than copying them. The main process is
  bundled like `ngtr` and the agent host (`scripts/build-main.mjs`) and imports `web/src` by the `@/` alias
  (docs/product/desktop.md#shared-code).
- **Every platform gets every feature** (owner, 2026-11-26): the macOS, Windows and Linux versions (every Linux package
  too) have all the same features unless something truly blocks one there (the system has no way to do it, or a
  store's rules forbid it). Build a feature for all three in the same change, test what you can on each (CI runs
  Windows and Linux), and list a gap that is blocked, with the reason, in docs/product/desktop.md; "later" is not a
  block. A gap on one platform is a bug to close, not a design.
- **Every web feature works in the desktop app too** (owner, 2026-11-26). The bundled server has accounts off, so a
  feature that needs the account (the account's providers, sync, scheduled chats, sharing) goes through `accountRoute` in
  `web/src/lib/accounts/features.ts` when signed in (each one a switch in Settings → Your data, enforced in the main process), and shows a way to sign in when signed out instead of hiding.
  Links others open point at the account service, never at the app. When you add or change a web feature, check it in
  the desktop app in the same change; a gap that can't be closed yet is listed in docs/product/desktop.md.
- New main-process calls go through the preload's allowlist and a handler that checks the sender (`isAppUrl`);
  the page names projects by id, never by path, and every path is resolved inside the project.
- NeuralGTR Code's commands (and git calls on a project) always get `commandEnv`, and run in the sandbox
  (`seatbeltProfile`, `bwrapArgs`, `windowsSandboxArgs`: one `SandboxPolicy` for all three) when the project has it on; never widen its read or write rules without a written reason. The
  sandbox is off by default (owner, 2026-11-26) and turned on per project (`sandboxed(p)` in tools.ts, `code:set-sandbox`;
  docs/product/code.md#turning-the-sandbox-on-or-off); turning it off again is confirmed in a native dialog and nothing
  else may do it. Without it the permission mode decides what is asked, and the
  agent in an automation never runs commands. An automation's own fixed command (owner, 2026-12-21;
  docs/product/code.md#automations-that-run-a-command) runs only while it is exactly what the user allowed in the native
  dialog when saving it (`automation-command.ts`); never widen that to a pattern, and never let the page, the model or a
  paired device approve one.
- A secret the user types for a session (`request_secret`, docs/product/code.md#secrets) goes from the window to the main
  process and to that session's commands only: never to the model, a file, a log, the agent host or another device.
- Computer access (terminal and files outside the project, docs/product/code.md#computer-access) is asked about in
  the main process's native dialog for every call (`computer:tool`); never move that question into the page, or let it
  reach `PRIVATE_HOME_PATHS` without the per-command credentials tick. Its **Always** answers (owner, 2026-12-10;
  docs/product/code.md#remembered-approvals) cover only that exact command in that folder or that exact file, kept
  in the app's own data and removable in Settings; never widen one to a prefix, a pattern, a folder of writes or a
  permission rule, and never let the page, the agent host or a paired device add one.
- Screen control (docs/product/code.md#screen-control) is on by default and decided in the main process (owner, 2026-11-30):
  the first use ever asks once in a native dialog and keeps the answer in `screen-control.json` (a no turns the tools off until
  Settings turns them on; a model's question in the chat never counts as the yes), then the user's request is the go-ahead
  (owner, 2026-11-28), with native questions to start and per app only when they turn on "Ask before using each app", and
  every action asked on Wayland (no way to tell which app is there). Never let it act in NeuralGTR's own windows, or move an
  app out of the refused (password managers, credential prompts) or read-only (terminals, system settings) lists in
  `screen-rules.ts`; extend them. `ngtr-input` keeps its own check that the app is still the one under the point right
  before it posts. Background app control (the `app_*` tools) follows the same rules for one named window: it never moves the
  user's pointer or takes their keyboard, and the helper checks the window is still the approved app's before each action. On macOS a missing permission opens the window's setup (`screen:setup`); never trigger macOS's own prompts instead.
- The agent reads the project's `AGENTS.md` before anything else (`web/src/lib/agent/prompt.ts`), fresh every message; keep that rule
  first. Then your own `.neuralgtr/AGENTS.local.md` for that project, if there is one. Subfolder `AGENTS.md` files are added to tool
  results when the agent touches files below them (`lib/agent/instructions.ts`).
- A project's Code files live in its `.neuralgtr/` folder (skills/, commands/, hooks.json, mcp.json, AGENTS.local.md; your own in
  `~/.neuralgtr/`; docs/product/code.md#the-neuralgtr-folder). Never write the app's own state there (approvals, permissions,
  sessions): a repo must not be able to grant itself anything. Files that make the app run something stay approval-gated (trust.ts).

### Licensing
- The code is licensed under the **GNU AGPL v3.0** (`AGPL-3.0-only`, owner's decision 2026-11-29; see `LICENSE`
  and docs/project/decisions.md). Copyright Cemal Shabinas. Every package manifest says `AGPL-3.0-only`
  (npm, Cargo, the Linux packages); a new one does too. The NeuralGTR name and logo are not licensed with the code
  ([TRADEMARKS.md](TRADEMARKS.md): forks publish under their own name).
- **What contributions we take** is in CONTRIBUTING.md#what-were-looking-for: bug and security fixes first, then issues
  labelled `help wanted` (claimed by a comment first), then small improvements that fit the direction; other features
  start as an idea in Discussions. Keep it, the PR template and the feature-request form saying the same thing.
- **Outside contributions need the signed [Contributor License Agreement](CLA.md)** (`.github/workflows/cla.yml`),
  which lets the owner relicense them; never merge an outside pull request whose CLA check hasn't passed, and never
  weaken the agreement or the check (docs/project/decisions.md, "A contributor agreement before outside contributions").
- Third-party code must be AGPL-compatible (MIT, BSD, Apache-2.0, ISC, LGPL, GPL-3.0 are; GPL-2.0-only and
  "non-commercial" licenses are not); note what you add and its license.
- **TODO (owner):** model weights and datasets are not covered by the code's license. Before releasing weights,
  decide their license and check what the base model and training datasets require
  (FineWeb-Edu: ODC-By, attribution; SmolTalk: Apache-2.0).
