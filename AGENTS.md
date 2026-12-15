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

```
neuralgtr/            Python package: the archived GTR models (2026-11-30), kept passing; tests/ mirrors its subpackages
  config.py           dataclasses + YAML loading; ALL hyperparameters live here
  cli.py              `neuralgtr <command>` entry point
  modeling/           the model itself
    transformer.py    RMSNorm, RoPE, GQA attention, SwiGLU, KV cache
    tokenizer.py      byte-level BPE training + ChatML chat template
    generate.py       sampling (temperature, top-k, top-p, repetition penalty)
    runtime.py        device/dtype selection, checkpoint I/O
    checkpointing.py  checkpoint snapshots + background off-machine sync
  training/           pretraining and SFT
    train.py          training loop (pretrain + SFT), DDP, checkpoints
    data.py           dataset streaming, tokenization, SFT filters, batcher
    dedup.py          exact + MinHash LSH near-duplicate removal (pretraining and SFT data)
    decontam.py       train/test overlap: 13-gram + short-prompt index of every eval (export-sft, prepare, `neuralgtr overlap`)
    gguf_base.py      rebuild safetensors from a GGUF derivative (fine-tune base, docs/models/fine-tuning.md)
  synthetic/          generated SFT and preference data
    identity.py       synthetic identity conversations mixed into SFT data
    tooluse.py        synthetic run_python tool-use conversations for SFT
    grounded.py       synthetic search-grounded conversations (answers cite [n])
    grounded_hard.py  harder grounded conversations, 17 scenarios (similar names, missing facts, conflicts, tables, fiscal vs calendar year, filtered lists, ...)
    grounded_long.py  long noisy sources with decoys, asked-period, deep research and linked-page rows (v8 B)
    visuals.py        synthetic quiz / flashcard / table / chart / diagram conversations in the web chat's formats
    choices.py        questions with clickable answers (```choices blocks) and the answer after the pick
    coding.py         execution-verified coding rows (write, fix, tests, refactor, explain, SQL, JS; v8 A1)
    code_bank.py      more Python coding tasks (everyday record work, larger programs; v8 A1)
    code_langs.py     C, C++, Rust, shell, TypeScript coding rows, built and run with the real toolchain (v8 A1)
    mathgen.py        worked math problems, every answer checked a second way (v8 A3)
    agentic.py        multi-step run_python: analysis, recovering from errors, testing code (v8 A5)
    codeagent.py      NeuralGTR Code sessions: the app's agent prompt + tools (incl. git, multi_edit, background, ask_user, web, team tools, show_artifact, generate_image), every call run in a sandboxed temp project (v8 A9)
    apptools.py       chat rows for the app's tools: web_search/fetch_url, remember/forget/recall, computer access (v8), generate_image/video and screen control (v9)
    structured.py     JSON/YAML/CSV to a schema, tables, checked regexes, exact formats; long-document questions (v8 A6, A7)
    app_prompts.py    calls the web app's own prompt builders from Python (scripts/app-prompts/bridge.mjs; needs Node + web/node_modules)
    appctx.py         rows with the app's real system prompt: date, memory, canvas, project, group, summary (v8 C)
    helpers.py        the app's helper calls as rows: titles, summaries, memory ops, search plans, edits (v8 D)
    behaviour.py      lists that end, about-GTR, balanced answers, other languages, long chats (v8 E1, F, G)
    traces.py         checked reasoning traces for Think mode: prompts, generate, check (`neuralgtr traces`, v8 A4)
    preference.py     DPO preference pairs + GRPO rewards (`export-preference`, docs/models/fine-tuning.md#preference-stage)
  evals/              evals and the release gate
    suites.py         refusal / bias / identity, tool-use, citation and visual-answer evals (`neuralgtr eval-chat --suite`)
    evalgen.py        generated eval cases (eval set v2, 200+ per suite; own names and wording, apart from training templates)
    stats.py          per-case scores, confidence intervals, merging samples, the gate's one-sided drop test
    gate.py           release gate: principle limits + no significant regressions vs baselines (`neuralgtr gate`, docs/models/model-spec.md)
    skill_evals.py    v8 skill evals: code, math, long-source, helpers, app-context, language, thinking, lists (docs/models/model-versions.md#k-evals)
    agent_evals.py    NeuralGTR Code agent eval: writes files vs pastes, valid tool args, fixes pass tests, plan mode only reads, ask_user, chat tools
    general_evals.py  public benchmarks: MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, judge (`--suite general`, docs/models/evals.md)
    ifeval.py         IFEval instruction checkers (our own)
    real_search.py    frozen real-search test set: freeze SearXNG results once, label by hand (`freeze-search-set`)
    benchmarks.py     HellaSwag multiple-choice benchmark (`neuralgtr bench`)
  serving/            the HTTP API
    server.py         OpenAI-compatible API (FastAPI)
    tools.py          tool (function) calling: Hermes-format rendering and parsing
web/                  browser chat UI (Next.js + TypeScript); see docs/product/web.md; area rules in web/AGENTS.md
  src/app/            routes; api/*/route.ts proxy to the model server; icon/OG images (brand: docs/product/web.md#interface);
                      login/ and admin/ pages, account/ (opens Settings on the account) and api/auth|account|admin (docs/product/accounts.md); link/ + api/auth/device/approve|token (desktop sign-in, docs/product/desktop.md#signing-in);
                      (site)/ the website's pages (/, /how-it-works, /local-models, /products/<id>, /features, /compare, /privacy, /teams, /faq, /contact, /download, /terms, /privacy-policy) around one layout;
                      sitemap.ts /sitemap.xml from components/site/site-map.ts (every public page: sitemap, breadcrumbs.tsx, navigation JSON-LD; docs/product/web.md#sitemap-and-sitelinks);
                      components/site/: content.ts builds the pages' copy from the `site` catalog per locale (siteContent(locale)), shell.tsx header and footer, parts.tsx line icons and shared pieces,
                      scenes.tsx the animated scenes drawn in code, people.tsx + people-data.ts the hand-drawn people (after Open Peeps, CC0, restyled),
                      social.tsx the social accounts' marks (SOCIAL_LINKS and CONTACT_EMAIL in lib/site.ts),
                      legal.tsx the terms and privacy policy pages (docs/product/web.md#terms-and-privacy-policy), site.css the site's look, theme-switch.tsx; links in lib/site.ts;
                      seo.ts what search engines and AI crawlers read (robots.ts, llms.txt, llms-full.txt, page metadata, JSON-LD via json-ld.tsx;
                      docs/product/web.md#search-engines-and-ai-crawlers);
                      (site)/changelog/ the public changelog: the repository's GitHub Releases, fetched and cached by lib/server/changelog.ts
                      (NEURALGTR_GITHUB_TOKEN while the repo is private), lib/changelog/changelog.ts the reply's checks, summaries, RSS/Atom feeds
                      and sitemap entries, json-ld.ts; each release at /changelog/<tag> with its own og.png (docs/product/web.md#changelog);
                      docs/product/web.md#website;
                      docs/ the public docs site (docs.neuralgtr.com, docs/product/docs-site.md): pages from content/docs/ (+ the console's
                      docs_pages rows), its own robots.txt, sitemap.xml, llms.txt, llms-full.txt, search.json; logic in lib/docs/ (pages.ts
                      format + staleness, search.ts, site-files.ts, url.ts the docs host) and lib/server/docs/ (store.ts repository + database,
                      live.ts the cached published pages), UI in components/docs/, the console's section components/admin/sections/docs.tsx;
                      app/ the app itself: app/page.tsx the chat, app/code/ (ChatApp in its Code view: same shell as chats,
                      docs/product/web.md#code-page); old /code redirects there, and the desktop app's / goes to /app (docs/product/web.md#addresses);
                      share/[token] (read-only link page) and api/shared|share|reports (docs/product/sharing.md); api/summary, api/geo;
                      api/tools (web_search / fetch_url for the model, SSRF-guarded);
                      api/hosted/v1 (the hosted models as a model server for the desktop app's bundled server, held to the allowance, and its web search; docs/product/desktop.md#hosted-models);
                      pair/ (the phone page) and api/relay/[room] (the phone relay, NEURALGTR_PHONE_RELAY; docs/product/phone.md)
  content/docs/       the docs site's pages, one Markdown file each with front matter (docs/product/docs-site.md#content)
  src/proxy.ts        keeps each host to its routes (NEURALGTR_SURFACE: product vs admin console vs docs, lib/surface.ts; the docs and admin hosts by name, NEURALGTR_DOCS_URL,
                      NEURALGTR_ADMIN_URL, passed on in the x-neuralgtr-surface header that lib/server/request-surface.ts reads; docs/operations/services.md#one-process-several-hosts), redirects /account, /admin (and /app when accounts are required) to /login, and old /code to /app/code
  public/brand/       NeuralGTR lockups (light/dark); public/site/ screenshots on the website and the Code page
  src/components/     React components by feature (chat/ (project-home.tsx a project's page), share/ (share-panel.tsx the pieces every share dialog is built from, code-share-dialog.tsx a Code session's **Share link…**, shared-session-view.tsx its link's page), account/ (sign-in, and account-settings.tsx the account's sections of Settings), admin/, share/, pairing/ the phone page), shared pieces in ui/;
                      admin/ is the console (docs/product/admin.md): admin-app.tsx shell, console.css its chart colours (docs/product/admin.md#look), shared.tsx the pieces every section is built from, sections/ one file per section (overview.tsx how many people use the app, column-chart.tsx the one chart), command-palette.tsx (Cmd+K);
                      analytics/analytics-beacon.tsx counts pages, time, vitals and download clicks in the website, docs and app layouts; site/analytics-choice.tsx the footer's off switch
  src/hooks/          use-*.ts React hooks; use-chat.ts (conversations and replies) builds on use-memories.ts and use-models.ts; use-mode-text.ts the Code permission modes' words; use-linked-workspaces.ts hands the agent host the linked projects' context
  src/lib/            logic by feature; small shared helpers at the top (surface.ts host rules, site-pages.ts the website's paths (shared with the extension), site-url.ts the site's address (NEURALGTR_SITE_URL), text-languages.ts the quick word rules' phrase tables per language (docs/product/web.md#rules-in-other-languages), secure-context.ts uuid() and
                      copyText() for plain-HTTP pages (web/AGENTS.md), content-policy.ts hosted-channel
                      setting, theme.ts, csv.ts exports, admin-routes.ts console addresses, health.ts, usage-meter.ts, donate.ts Donate
                      dialog addresses, app-version.ts build id + update card (api/version, docs/product/web.md#updates),
                      feature-tips.ts first-run tips (docs/product/web.md#tips))
    chat/             conversation-store.ts, projects.ts (what belongs to a project, its context for Code and chats; docs/product/web.md#projects), branches.ts (message versions), chat-title.ts, chat-export.ts, api-client.ts, sse.ts (the reply stream reader, shared with the extension), thinking.ts (thinking a model wrote into its reply moved to the reasoning, run by sse.ts; docs/product/web.md#thinking-in-the-reply), api-errors.ts;
                      context.ts (date/time/location block, history fitting, summaries written ahead; docs/product/web.md#context),
                      steer.ts (queued messages that join a running reply between tool rounds),
                      side-question.ts + side-question-machine.ts (quotes from a reply, side questions, the long-message fold; also in Code, components/chat/long-text.tsx),
                      checkpoint.ts (the structured summary format + prompt, shared with Code compaction),
                      context-usage.ts (context meter count; components/chat/context-meter.tsx), chat-usage.ts (tokens and cost per reply and chat), loop-guard.ts (ends looping replies), tool-runs.ts (a run of tool calls as one quiet line, like Code's),
                      wait-status.ts (what a slow reply start says); attachments.ts + attachment-content.ts (messages as model content, no PDF code: the agent loop and ngtr use it), image-describe.ts (our vision model describes images for our text-only models), attachment-text.ts (attached files vs typed text:
                      links and queries only from the typed part), file-store.ts (whole text of big attachments in IndexedDB, searched
                      in full), retrieval.ts (hybrid BM25 + embedding document search); canvas.ts (side editor the model edits);
                      code-tool.ts + python-runner.ts (in-browser Python); memory.ts (add/update/forget ops, retrieval, earlier-chat
                      lookup; docs/product/memory.md); location.ts (ask for the place when a message needs it), geo.ts (NEURALGTR_GEOCODER_URL)
    models/           identity.ts (who the model is and where it runs, first in every system prompt) + products.ts (NeuralGTR's products, what is connected here, when to recommend one; right after it) + family-prompts.ts (a note per model family, only where a probe showed one), local-label.ts (the "This Mac: …" label of local models), model-choice.ts (default model per place, archived GTR models kept hidden (GTR_HIDDEN); research and external models never auto-picked;
                      NEURALGTR_RESEARCH_MODELS, docs/product/web.md#research-models),
                      catalog.ts (models.dev catalog: windows, prices, vision of external models; server side lib/server/catalog.ts,
                      NEURALGTR_MODEL_CATALOG_URL, docs/product/providers.md#model-catalog),
                      model-tags.ts (picker families + tags), model-strengths.ts (picker names, blurbs and "Best for chat/coding/vision" ranks,
                      docs/product/web.md#best-for), model-servers.ts (routing rules for NEURALGTR_API_URLS);
                      bring your own model (docs/product/providers.md): providers.ts (types, presets incl. DeepSeek/Gemini/xAI, validation),
                      device-providers.ts (keys kept in the browser), model-options.ts (per-model options, helper model), provider-api.ts,
                      workspace-config.ts (model setup file), local-models.ts (running local models as device connections), local-search-machine.ts (the Hugging Face search as you type; hooks/use-local-models.ts, components/chat/local-models-settings.tsx, local-model-offer.tsx in the picker, running-models.tsx in the header)
    voice/            voice mode (docs/product/web.md#voice-mode): voice.ts (endpointer, echo gate, sentence stream, Whisper
                      prompt/filter), tts.ts (Kokoro in OPFS, streaming speaker), whisper-web.ts (Whisper in a worker when there is no server or recognizer), mic.ts (16 kHz AudioWorklet mic), vad.ts (Silero VAD
                      in a worker), transcribe.ts, wav.ts; api/models/wake starts the GPU
    knowledge/        knowledge bases (docs/product/web.md#knowledge-bases): knowledge.ts (limits, what a chat searches, the prompt block, export/import), store.ts (texts and vectors
                      in IndexedDB), search.ts (BM25 + embeddings over them), sync.ts (texts kept in the account); hooks/use-knowledge.ts, components/chat/knowledge-settings.tsx, knowledge-picker.tsx
    visuals/          visual answers (docs/product/web.md#visual-answers; components in components/chat/visuals/): chart.ts, quiz.ts,
                      visuals.ts (charts, tables, quizzes, flashcards); choices.ts (```choices questions with clickable answers,
                      docs/product/web.md#questions; also used server-side); preview.ts (HTML/SVG/Mermaid)
    desktop/          desktop-bridge.ts (calls to the desktop main process), device-keys.ts (This-device provider and search keys: browser storage, or the system keychain through the main process in the desktop app; docs/product/providers.md#where-keys-are-kept), desktop-app.ts (native menu commands), plugins-client.ts (approved plugins' themes and slots; components/chat/plugins-settings.tsx), managed-policy-client.ts (the team policy, shown read-only), update-status.ts (the desktop app's updates as Settings → About shows them; components/chat/about-settings.tsx, hooks/use-desktop-updates.ts),
                      computer.ts (computer-access tools for Code and chats, docs/product/desktop.md#computer-access), screen.ts (screen-control tools, offered while the desktop app reports `screen:status` on, docs/product/desktop.md#screen-control), live-view.ts (the picture of the app a reply is using in the background, docs/product/desktop.md#the-live-view; hooks/use-app-live.ts, components/chat/app-live-view.tsx)
    browser/          the user's own browser through the extension (docs/product/browser-extension.md): tools.ts the user_browser_* tools,
                      prompt and messages (shared with extension/), link.ts the app↔extension handshake, client.ts chats' side (the page
                      bridge, or the agent host in the desktop app); the Node link server is lib/agent/node/browser-link.ts
    tools/            tools any model can call (docs/product/web.md#tools): chat-tools.ts (which sets a chat gets + prompt lines),
                      web-tools.ts (web_search, fetch_url via api/tools), memory-tools.ts (remember, forget, recall),
                      repair.ts (a model's tool call fixed against the tool's schema, shared with Code) + tool-output.ts
                      (long results cut for the model and kept whole for read_output),
                      mcp-tools.ts (your MCP servers' tools in chats, desktop only, chat:mcp-* in desktop host.ts; docs/product/desktop.md#mcp-servers-in-chats), mcp-form-machine.ts (an MCP server's input form in the app window, components/chat/mcp-form-dialog.tsx),
                      skill-tools.ts (skills in chats: built-ins, the skill tool, /name; docs/product/web.md#skills) + skill-store.ts (browser skills) + skill-writer.ts (AI writes a skill, api/skill-draft)
    agent/            NeuralGTR Code's agent loop, run in the page: loop.ts (+ read-only subagents, the task tool, tool-call repair, long outputs, one last turn at the step limit), compaction.ts (checkpoint near the window, written in the background, docs/product/desktop.md#compaction), tools.ts schemas + permissions (allow/deny rule matching), git-safety.ts (git commands asked every time: force pushes, reset --hard, rebases, --no-verify; docs/product/desktop.md#git-commands-that-are-always-asked), project-checks.ts (the project's own test, lint and build commands for the prompt, read by desktop/src/code/tools.ts; docs/product/desktop.md#project-checks), plugins.ts (approved plugins' hooks run in QuickJS, docs/product/desktop.md#plugins), project-rules.ts (a project's saved permission rules) + policy.ts (the one rule vocabulary for project, your own and team rules, docs/product/desktop.md#permission-rules; components/code/rules-editor.tsx), limits.ts (token and dollar caps per turn and session, docs/product/desktop.md#usage-limits), instruction-updates.ts (changed AGENTS.md, skills or MCP text as dated notes, docs/product/desktop.md#instruction-updates), attention.ts + attention-client.ts (a sound and a notification when a session needs you or finishes, docs/product/desktop.md#attention), prompt.ts (AGENTS.md
                      first), mentions.ts (`@` mentions in a message: parsing, the composer's menu, what they attach; shared with ngtr, docs/product/desktop.md#mentions), instructions.ts (subfolder AGENTS.md added to tool results), commands.ts (slash commands + built-in skills; docs/product/desktop.md#skills-and-slash-commands), skill-settings.ts (turned-off skills), code-settings.ts (Settings → Code, docs/product/desktop.md#settings), protocol.ts (agent-protocol/v1 commands and events, applyEvent; docs/product/agent-host.md), host.ts (the agent host: runs sessions' turns, background subagents and automations behind the protocol, everything outside it injected), script.ts (Code mode's `run_script`: a QuickJS program whose `tools.*` calls go back through the loop, docs/product/desktop.md#code-mode), automations.ts (schedules and caps, docs/product/desktop.md#automations), wire.ts (the protocol as JSON lines/frames: serveHost) + sdk.ts (createClient, docs/product/agent-host.md#sdk), node/ (the host in the desktop app's background process: host-main.ts entry, host-process.ts messages with the main process, file-store.ts sessions and automations on disk (session-log.ts each session as an append-only log, docs/product/agent-host.md#session-logs), search-index.ts their FTS5 index (node:sqlite), diagnostics.ts the host's state, profiles and private bug reports (docs/operations/troubleshooting.md), phones.ts one encrypted relay connection per paired phone, script-engine.ts the QuickJS engine Code mode runs in, Node only), sessions.ts (the page's client of the host + IndexedDB store), session-export.ts (a session as a file, Export to share's stripping) + session-share.ts (the stripped copy a Code session link shows, and the server's check of it), diff.ts, files.ts (project path, files a turn saved), goal.ts (goal mode `/goal`: the lifecycle and the check, docs/product/desktop.md#goal-mode), handoff.ts + handoff-machine.ts (a chat's task continued in a new Code session: the first message, the continue_in_code tool, the dialog's lifecycle; hooks/use-code-handoff.ts, components/chat/handoff-dialog.tsx) + terminal-handoff-machine.ts (outside the desktop app: the hand-off left in the account for `ngtr --from-chat`, lib/server/handoffs.ts + api/handoffs; hooks/use-terminal-handoff.ts, components/chat/terminal-handoff-dialog.tsx, the extension's side panel; docs/product/web.md#continue-in-code), team.ts (sessions that work together: the board, held files, messages, helper sessions; docs/product/desktop.md#sessions-that-work-together), session-search.ts (search across sessions + the search_sessions tool), transcript.ts (lookups folded into one line, the session as messages for `/btw` side questions; docs/product/desktop.md#a-quieter-transcript), code-comment.ts (Comment on lines selected in a diff, docs/product/desktop.md#commenting-on-code), worktree-machine.ts (a worktree session's branch menu; components/code/worktree-menu.tsx), folders-machine.ts (the folders dialog that opens a project with several folders; components/code/folders-dialog.tsx, docs/product/desktop.md#projects-with-several-folders), stats.ts (Inspector numbers), cache-warm.ts + cache-warm-machine.ts (keeps the provider's prompt cache warm, docs/product/desktop.md#cache-warming), terminal.ts (the Code terminal's page side, docs/product/desktop.md#terminal); UI in components/code/
                      (workspace, mention-menu.tsx the composer's `@` menu, tool cards, rewind-menu.tsx, goal-bar.tsx, inspector.tsx with changes-view, files-panel, terminal-panel and skills-panel: docs/product/desktop.md#inspector);
                      Settings → Skills and Code in components/chat/skills-settings.tsx, code-settings.tsx, hooks-settings.tsx, mcp-settings.tsx
    connectors/       connectors (docs/product/connectors.md): directory.ts the remote MCP servers app makers publish, connect-machine.ts connecting one; components/chat/connectors-settings.tsx (Settings → Connectors)
    mcp/              neuralgtr-server.ts NeuralGTR as an MCP server (the protocol and tools; run over stdio by desktop/cli/mcp-serve.ts, `ngtr mcp serve`)
    search/           web search layer (docs/product/search.md): hits.ts freshness + hit ranking; verify.ts reply figures and names
                      vs cited sources, repeated list items; backends.ts + device-search.ts the user's own search API key (Exa, Tavily,
                      Firecrawl, Parallel, Brave, Serper, Jina, Linkup, Perplexity, Kagi) or own SearXNG address (kept in the browser, docs/product/search.md#search-backends), sent to lib/server/search-backends.ts
    pairing/          Code on your phone and remote control (docs/product/phone.md, docs/product/remote.md): channel.ts (hybrid X25519 + ML-KEM-768 pairing, AES-GCM frames), relay-client.ts,
                      pairing.ts (PhonePairing, access levels, command and call allowlists), push-machine.ts + hooks/use-phone-push.ts + public/pair-sw.js (phone notifications), phone-machine.ts + phone-store.ts (phone page), pair-machine.ts (desktop dialog),
                      remote-guard.ts (a full-control device's commands rebuilt from the computer's facts; sessions kept to the computer out of every device's reach),
                      computers.ts (whether a synced session's computer can be reached), remote-bridge.ts + remote-machine.ts
                      (the Code workspace over the relay; components/code/remote-code.tsx, api/remote);
                      pairing through the account: components/code/your-computers.tsx (Code → Your computers), api/account/computers +
                      lib/server/accounts/computers.ts (the listed offers), node/phones.ts `lobby` (the computer's standing offer);
                      hooks/use-phone.ts, components/chat/phones-settings.tsx (Settings → Code → Phones and browsers), pair-dialog.tsx;
                      Local Anywhere (the computer's local models from another browser, docs/product/local-anywhere.md): anywhere-protocol.ts (what may be asked, the computer's allowlist), anywhere-machine.ts +
                      anywhere-link.ts (the browser's link), anywhere-client.ts, anywhere-store.ts, anywhere-join-machine.ts + join.ts, guests.ts (other people invited to the computer's models: daily limit, end date, docs/product/local-anywhere.md#sharing-with-other-people; components/chat/anywhere-guests.tsx); models/anywhere.ts (model ids), chat/model-fetch.ts (which way a model request goes), node/anywhere.ts (the computer's side),
                      desktop/src/code/local-anywhere.ts (its settings, native question, staying awake); hooks/use-anywhere.ts, components/chat/anywhere-settings.tsx + anywhere-computers.tsx, pair/models
    schedules/        scheduled chats (docs/product/web.md#scheduled-chats): schedules.ts types + next run, client.ts, merge.ts
                      (runs into chats), schedules-machine.ts; hooks/use-schedules.ts, components/chat/schedules-dialog.tsx
    analytics/        first-party usage statistics (docs/product/analytics.md): events.ts the beacon format, closed event lists, path cleaning; client.ts sending + the off
                      switch; consent.ts cookies; choice-machine.ts; report.ts the console's query and report types; installs.ts counting installed desktop copies without ids (shared with desktop/src/install-count.ts,
                      received by app/updates/desktop/[target]/count/, docs/product/analytics.md#app-installs); server side in lib/server/analytics/ (installs.ts, store.ts visits,
                      reports, retention; settings.ts NEURALGTR_ANALYTICS), routes api/analytics (+ /choice) and api/admin/analytics
    accounts/, sharing/, sync/   shared types and browser clients (accounts/settings-link.ts: addresses that open Settings on an account section; sharing/projects.ts: shared projects' client and merge (hooks/use-shared-projects.ts); sharing/code-share-machine.ts: the Share link dialog's lifecycle; sharing/model-shares.ts + model-invite-machine.ts: shared models' types and the invite page's lifecycle (components/share/model-invite-page.tsx, components/chat/shared-models-settings.tsx); sync/preferences.ts: the theme and Code's settings as one synced item; sync/code-sessions.ts: Code sessions' synced copies,
                      written in the desktop app by lib/agent/session-sync.ts, listed in a browser by components/code/synced-code.tsx;
                      docs/product/sync.md#code-sessions); staff roles in accounts/permissions.ts (checked by adminHandler); accounts/avatar.ts every account's picture, worked out from its id (docs/product/accounts.md#profile-pictures)
    server/           server-only code: models.ts routes each model id to its servers with fallback (NEURALGTR_API_URLS);
                      mail/ account email through Resend (mail.ts `sendMail`, the daily cap and `mailEnabled`; templates.ts every email; docs/product/mail.md);
                      media.ts image and video generation on the user's provider (api/media, caps; types and tools in lib/media/, docs/product/web.md#image-and-video-generation); replies.ts background replies (run on without the browser, followable by id; api/chat/replies/[id],
                      docs/product/web.md#background-replies); keep-alive.ts (pings in quiet reply streams so Heroku and Cloudflare keep them open, docs/operations/hosting.md#cloudflare) + model-reply.ts (a model's reply passed on behind that idle limit, for api/chat and api/hosted); health.ts (calls to our model/search/embedding servers counted per
                      minute into the database for the System page; docs/product/admin.md#system-health);
                      accounts/ (Postgres: store.ts one import for core, users, auth (sign-in, sessions, TOTP), invites, usage and user-admin; db.ts plain SQL via pg, PGlite locally and in tests, schema.ts migrations; accounts,
                      sessions (30 d idle, 90 d absolute, rotated on sign-in and security changes, `__Host-` cookies on HTTPS), TOTP,
                      passkeys.ts WebAuthn via @simplewebauthn, device-links.ts desktop sign-in links, breach.ts breached-password check (NEURALGTR_BREACH_CHECK), bot-check.ts the Turnstile bot check on sign-up and Forgot password (NEURALGTR_TURNSTILE_*, docs/product/accounts.md#bot-check), usage,
                      allowance.ts the usage allowance in model time (spend table; the arithmetic in lib/accounts/allowance.ts, docs/product/accounts.md#usage-allowance),
                      address.ts visitor address from the proxy's X-Forwarded-For entry + IPv6 /64 (NEURALGTR_PROXY_HOPS),
                      client-version.ts 426 for too-old desktop/ngtr (NEURALGTR_MIN_CLIENT), admin; NEURALGTR_ACCOUNTS, NEURALGTR_ADMIN_EMAILS, NEURALGTR_DATABASE_URL, NEURALGTR_DB);
                      sharing/ (shared chats: encrypted store, SSE pub/sub; NEURALGTR_DATA_KEY; projects.ts shared projects, NEURALGTR_SHARED_PROJECTS; code-sessions.ts Code session links, docs/product/sharing.md#code-session-links; model-shares.ts shared models (a connection shared with other accounts, NEURALGTR_SHARED_MODELS, api/model-shares, join/models, docs/product/sharing.md#shared-models); docs/product/sharing.md);
                      schedules/ (scheduled chats: store.ts encrypted schedules + runs and every limit, runner.ts the minute
                      ticker; api/schedules, api/schedules/tick for a cron; NEURALGTR_SCHEDULED_CHATS, docs/product/web.md#scheduled-chats);
                      relay.ts (the phone relay: rooms in memory, caps; docs/product/phone.md#the-relay);
                      sync/ (account sync: chats, projects, memories, settings encrypted per user; events.ts tells the account's other devices at once (api/sync/events); NEURALGTR_SYNC_*; api/sync,
                      hooks/use-account-sync.ts; docs/product/sync.md); providers/ (context.ts AsyncLocalStorage, store.ts encrypted
                      account keys, search-store.ts the account's search engine, openai.ts, anthropic.ts, endpoint.ts SSRF guard + NEURALGTR_LOCAL_PROVIDERS; api/providers,
                      components/chat/models-settings.tsx)
                      Shared UI worth knowing: components/chat/action-menu.tsx (the + and phone More menus),
                      components/ui/provider-logos.tsx (provider and app logos, MIT, LobeHub Icons; `BrandTile` draws them in their brand colours)
    network/          corporate.ts (proxy, extra certificate authorities, client certificate for every Node process; docs/operations/corporate-networks.md)
  src/messages/       UI strings: <locale>/<namespace>.json ICU catalogs (English only) + index.ts the registry and `Messages` type;
                      read through next-intl (lib/i18n/request.ts, components/i18n/i18n-provider.tsx + app-i18n-provider.tsx; the website gets only
                      lib/i18n/website-messages.ts, docs/product/i18n.md#what-each-page-loads), lib/i18n/core.ts outside React,
                      lib/i18n/locale.ts locale choice, formats.ts named Intl formats, types/i18n.d.ts typed keys; docs/product/i18n.md
  eslint/             no-ui-literals.mjs: the lint rule against hard-coded UI text in migrated files (I18N_FILES in eslint.config.mjs)
  src/types/          shared types
  src/test/           provider-replay.ts (recorded provider traffic replayed in tests, fixtures/providers/; docs/product/agent-host.md#tests)
  scripts/            sqlite-to-postgres.mts (one-time copy of an old SQLite accounts file into Postgres); record-provider.mts (records a provider fixture);
                      docs-sources.mjs (before dev and build: each docs page source's last commit day, docs/product/docs-site.md#stale-pages)
desktop/              NeuralGTR Desktop (Electron + TypeScript; docs/product/desktop.md): src/main.ts starts the web app's standalone
                      server (build/web, `npm run web`) in a utility process on loopback and opens a locked-down window (the main process is one esbuild bundle importing web/src by `@/`, scripts/build-main.mjs, docs/product/desktop.md#shared-code);
                      src/policy.ts (window, link and permission rules, server env, update feed URL; tested); src/preload.cts
                      (allowlisted bridge: window.neuralgtrDesktop.call/on); src/lifecycle.ts (when the app keeps running without a window: tray, Dock badge); src/keychain.ts (the system keychain through safeStorage's async API: every secret the main process writes down, writes to one file kept in order); src/account.ts + account-rules.ts (signing in to the account service by approving in the browser (loopback + PKCE), account requests forwarded with the session, the relay the bundled server reaches the account's providers and the hosted models through (docs/product/desktop.md#hosted-models); page side web/src/hooks/use-desktop-account.ts, components/account/desktop-sign-in.tsx; docs/product/desktop.md#signing-in); src/code/ (NeuralGTR Code's tools: agent-host.ts starts the agent host's utility process (bundled by scripts/build-agent.mjs, docs/product/agent-host.md) with the app and answers its calls through host.ts's allowlist, and keeps the window's This-device keys encrypted with the keychain (device-keys.ts their file format); this-computer.ts the computer's id and name in the account; run-tool.ts the tool table + hooks around a call, shared with local-calls.ts (ngtr's calls, answered in its own process); rules.ts paths,
                      sandbox policies (Seatbelt profile on macOS, bubblewrap arguments on Linux, the Windows helper's arguments), command env; host-command.ts (inside the Flatpak, programs run on the computer through flatpak-spawn); tools.ts files (read_file, read_files, list_dir with depth), outline (outline.ts, a file's declarations by line patterns; project-map.ts the project map in the prompt, docs/product/desktop.md#project-map), grep, sandboxed commands (past their timeout they move to the background) and git; patch.ts the apply_patch format (parse + match hunks); format.ts the project's formatter after edits; lsp.ts the project's language server after edits (docs/product/desktop.md#diagnostics-after-edits); plugins.ts plugin folders and plugin.json checks (approved in host.ts); snapshots.ts checkpoints; project-files.ts the project's files for `@` mentions (`code:files`, and ngtr); worktrees.ts per-session git worktrees (make, status, merge, remove; docs/product/desktop.md#worktrees) and editing subagents' task worktrees, ended into a branch;
                      host.ts IPC handlers, every call checks the sender; computer.ts computer-access tools, asked per call in a native dialog; skills.ts skills (list, load, save, delete, import, export), custom commands, subfolder AGENTS.md; hooks.ts hooks (before/after tool, turn end; project hooks approved per file in host.ts); trust.ts approvals of a project's hooks and MCP files; mcp.ts our MCP client (stdio, Streamable HTTP; tools, resources, input forms) + mcp-host.ts (which servers: yours, the project's .neuralgtr/mcp.json + .mcp.json; sandboxed with mcpPolicy, secrets encrypted with safeStorage; your remote ones shared) + mcp-auth.ts / mcp-auth-rules.ts (OAuth sign-ins, tokens in the keychain); terminal.ts the project's terminal (in the terminal service when there is one, else bash over FIFOs; read by the agent's read_terminal) + terminal-service.ts (finds or starts `ngtr-terminal` and speaks its JSON lines; replaces another build's idle service; on macOS started as its own background-only helper app; the service is desktop/native/terminal, Rust: a pseudo-terminal or ConPTY per project with its screen, outlives the app; built by scripts/build-terminal.mjs into build/bin/<arch>/, docs/product/desktop.md#terminal); browser.ts + browser-rules.ts the agent's browser (a view docked in the Inspector's Browser tab, components/code/browser-panel.tsx; its own session, this computer's servers and project files only); zip.ts zip read/write for skills; extras.ts open_url, clipboard, screenshot, notify; screen.ts screen control (screenshots, the glow, cursor and Pause/Stop bar, the first-use and per-app questions; background app control's app_* tools, one window without the pointer, app_open starting installed apps, docs/product/desktop.md#background-app-control) + screen-rules.ts (which apps, the lifecycle, the tools' arguments, screenshot points, finding the named app or installed one; tested as tables), input through `ngtr-input` (desktop/native/input, Rust: CGEvent, SendInput, XTest, the Wayland portal; built by scripts/build-input.mjs into build/bin/<arch>/, docs/product/desktop.md#screen-control)); src/local-models.ts + local-rules.ts (local models: the list, hardware and fit, the size to download, Hugging Face search, the context each gets) + gguf.ts (a GGUF file's header) + local-runner.ts + local-run-machine.ts (the gateway that loads a model when a request names it and unloads idle ones, docs/product/desktop.md#loading-and-unloading) + local-api.ts + local-api-rules.ts (the local API for other apps in front of it: loopback host, listed origins, the key in the keychain; docs/product/desktop.md#a-local-api-for-other-apps) + local-anthropic.ts (Anthropic-style requests translated for MLX's server) + local-speed.ts (the speed check, docs/product/desktop.md#speed-check) + local-found.ts (models Ollama and LM Studio have) + local-mlx.ts + local-mlx-rules.ts (the MLX engine on Apple silicon, pinned in mlx-engine.json by scripts/pin-mlx.mjs) + local-scores.json (measured scoreboard results of recommended models) + local-download-machine.ts (one download at a time; docs/product/desktop.md#local-models); llama-server.json + scripts/fetch-llama.mjs the llama.cpp build every package bundles in resources/llama (pinned by SHA-256, docs/product/desktop.md#the-bundled-llama-server); src/network.ts + network-electron.ts (corporate networks in the main process); src/log-file.ts + troubleshooting.ts (Help → Troubleshooting, docs/operations/troubleshooting.md); src/i18n.ts the main process's words from web/src/messages (`desktop` namespace, through lib/i18n/core.ts, docs/product/i18n.md#outside-react); src/updates.ts (autoUpdater, the AppImage swapping itself, the staged rollout; its lifecycle and rules in update-machine.ts; feed fixed at build time by
                      scripts/build-info.mjs, served by the website from the latest release: web/src/app/updates/desktop/ + lib/changelog/update-feed.ts; scripts/release-assets.mjs gathers a release's files, scripts/linux-repo.mjs signs the Linux repositories' metadata (served by web/src/app/linux/ + lib/changelog/linux-repo.ts), scripts/homebrew.mjs writes the tap's files; docs/product/desktop.md#publishing-a-release); forge.config.js (packaging,
                      signing, notarization, fuses; zip, Squirrel, deb, rpm, AppImage; docs/product/desktop.md#builds); packaging/ the packages made from
                      the packaged Linux app by their own tools (linux/ the .deb's and .rpm's scripts that add our package repository and its public key, flatpak/ manifest, snap/snapcraft.yaml, aur/PKGBUILD + .SRCINFO, homebrew/ the tap's ngtr formula and Mac app cask; checked by
                      src/packaging.test.ts); assets/ app icon (scripts/make_icon.py); Rust parts in desktop/native/: terminal/ the terminal service `ngtr-terminal` (above); input/ screen control's input helper `ngtr-input` (above); sandbox-win/ the Windows
                      command sandbox `ngtr-sandbox.exe` (a restricted low-integrity token per command; with the network off, as a hidden sandbox account behind a firewall rule set up once, account.rs; built by scripts/build-sandbox.mjs into build/bin/<arch>/,
                      tests/sandbox.rs runs it on Windows in CI; docs/product/desktop.md#the-sandbox-on-windows); src/managed-policy.ts the team policy file (docs/product/desktop.md#managed-policy), web side web/src/lib/managed-policy.ts;
                      scoreboard/ the app scoreboard (run.ts runs evals/app's cases through ngtr, score.ts scores them; docs/product/scoreboard.md);
                      cli/ngtr.ts the `ngtr` command (docs/product/desktop.md#ngtr; chat.ts `ngtr chat`; session-sync.ts its sessions copied to the account (api/code-sessions, docs/product/sync.md#code-sessions); phones.ts phones and browsers paired with `/phone` (the desktop's phone links, pairings in phones.json, docs/product/remote.md#from-ngtr); account.ts `ngtr login` and `ngtr models add`; computers.ts `ngtr models connect` (another computer's models, Local Anywhere); workspace.ts the NeuralGTR project linked to its folder in the desktop app; tui.ts + tui-app.ts its full-screen interface, prefs.ts its themes and keys, diffview.ts `/diff`, whats-new.ts the panel after an update; stats.ts `ngtr stats`; log.ts `ngtr log`; bundled by scripts/build-cli.mjs, packed for npm by scripts/pack-cli.mjs, typechecked with tsconfig.cli.json)
extension/            NeuralGTR for Chrome (MV3 + TypeScript, esbuild; docs/product/browser-extension.md): src/background.ts the service worker
                      (CDP through chrome.debugger, the NeuralGTR tab group, per-site approvals in public/approve.html, links to the
                      desktop app and ngtr, the side panel's port, the page bridge); src/bridge.ts content script for paired NeuralGTR
                      pages; src/account.ts sign-in (chrome.identity + PKCE, bearer token, the server setting; docs/product/browser-extension.md#signing-in);
                      src/computers.ts how it reaches a Local Anywhere relay (computers added in Settings, their models in the panel); src/pages/ settings page, approval window and panel.ts the side-panel chat (the toolbar button opens it) (docs/product/browser-extension.md#the-side-panel-chat),
                      icons.ts; pure, tested parts: panel-machine.ts (the chat and account state machines), connection.ts (servers found in open tabs, the connection check), markdown.ts (replies as a
                      safe tree), snapshot.ts (accessibility tree as text with refs), keys.ts, policy.ts (what it refuses and asks);
                      shares web/src/lib/browser/tools.ts (the user_browser_* tools), link.ts (the handshake), lib/chat/sse.ts and
                      identity, model choice and tool repair; scripts/build.mjs builds dist/ (load unpacked; --zip for the store;
                      NEURALGTR_EXTENSION_SERVER sets the default server)
vscode/               NeuralGTR for VS Code (TypeScript, esbuild; docs/product/vscode.md): src/extension.ts opens `ngtr` in a terminal beside
                      the editor, src/mention.ts the open file or selection as an @-mention (tested); scripts/build.mjs builds dist/ and package.nls.json
                      (its words from web/src/messages, docs/product/i18n.md#the-vs-code-extension)
evals/real-search/    queries.txt: hand-written queries for the frozen real-search set (results go to data/evals/)
evals/app/            the app scoreboard's cases (docs/product/scoreboard.md): code/<id>/ (case.json, project/, hidden checks) and chat.json
deploy/               free hosting on Modal (docs/operations/hosting.md, docs/operations/services.md): modal/gtr_gpu.py (llama-server on a scale-to-zero L4, A10G fallback, 8 batched replies; APP/LABEL run each
                      hosted open model as its own app, `::fetch` downloads a GGUF into the volume),
                      modal/neuralgtr_web.py (Modal-only hosting: web app + SearXNG in one CPU container, accounts in a hosted Postgres via NEURALGTR_DATABASE_URL);
                      web/Dockerfile builds the web image (also on Heroku, from heroku.yml at the root; docs/operations/hosting.md#heroku)
  searxng/            self-hosted SearXNG for web search (docker-compose.yml, settings.yml); gcp-vm/ the hosted one on a Google
                      e2-micro: create.sh (firewall, metadata, the VM; run in Cloud Shell) + startup.sh (Docker, SearXNG, Caddy on
                      443 behind a secret path; docs/operations/hosting.md#the-searxng-vm)
  gcp/billing-shutoff/ Google Cloud billing shut-off: main.py unlinks billing once the budget reports real cost, setup.sh
                      deploys it in Cloud Shell (docs/operations/hosting.md#google-cloud-billing-shut-off)
.github/workflows/    CI: Python lint/format/tests, web lint/test/build, desktop lint/test; deploy.yml (the web app to Heroku after CI passes on main);
                      desktop-builds.yml (every platform's packages; on a version tag signed, into a draft release); release-channels.yml (a published release to npm, Homebrew, winget)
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
cd extension && npm install && npm run lint && npm test && npm run build   # the browser extension; load extension/dist unpacked in chrome://extensions (NEURALGTR_EXTENSION_SERVER=https://... for its server)
cd desktop && npm run cli && node build/cli/ngtr.cjs --help   # ngtr: NeuralGTR Code in a terminal (needs the web app running for models)
cd desktop && npm run cli:pack                       # ngtr as an npm package: build/neuralgtr-ngtr-<version>.tgz
cd desktop && npm run scoreboard -- --models <id,id> --server http://127.0.0.1:3000   # the app scoreboard: real tasks through ngtr per model (docs/product/scoreboard.md)
cd desktop && npm run make:linux                     # packages for one system, every processor (make:mac, make:win; docs/product/desktop.md#builds)
cd desktop && npm run make:flatpak && npm run make:snap   # after make:linux: the Flatpak (flatpak-builder) and the Snap (snapcraft, Ubuntu 24.04)
cd desktop && npm run sandbox                        # Windows only: build the command sandbox (cargo) into build/bin/
cd desktop && npm run terminal                       # the terminal service (cargo) into build/bin/, for npm start and the tests
cd desktop && npm run input                          # screen control's input helper (cargo) into build/bin/ (docs/product/desktop.md#screen-control)
cd desktop && npm run llama                          # the bundled llama-server (llama.cpp's release, checked by SHA-256) into build/llama/<arch>/ for npm start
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
  commands, configs, rules, dependencies, or workflow, update this file in the
  same change so the next agent starts from accurate instructions.
- **Always keep `README.md` and `docs/` up to date, in the same change as the code.**
  No change is done until the docs match it. If you add a flag, config key, endpoint,
  command, feature, model version or service, document it. If you change behavior, update
  the doc that describes it. Stale docs are treated as bugs.
- `README.md` is the front page: what NeuralGTR is, the app's main features,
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
- Current exceptions (reasons in `docs/project/decisions.md`, "2026-11-25: Update check" and "2026-12-06: Update
  check"): TypeScript stays on 6.0 until typescript-eslint supports 7; `zbus` (screen control's Wayland portal) stays
  on 5.x until the port to 6 can be tried on a Wayland desktop; the Modal images keep `add_python="3.12"` until a
  newer one is tried in a deploy.
- Manage dependencies with `uv` (`uv add`, `uv lock --upgrade`). Do not use pip directly.
- **Weekly update check (required).** Every week, bring every framework, language, package and tool
  to its latest stable release unless something forces otherwise (then record why in
  `docs/project/decisions.md`): Python packages (`uv lock --upgrade`), web packages (`cd web && npm outdated`,
  then `npm install <pkg>@latest`), Python and Node versions, the Docker images in `deploy/` and
  `deploy/searxng/`, GitHub Action versions, tools in `scripts/`, and the bundled llama.cpp (`desktop/llama-server.json`:
  the newest stable release's build and its archives' SHA-256, docs/product/desktop.md#the-bundled-llama-server), and the MLX engine
  (`node desktop/scripts/pin-mlx.mjs`, docs/product/desktop.md#the-mlx-engine). Then run every check (pytest, ruff,
  web lint/test/build, `npm audit`, `pip-audit`) and fix what breaks.
  - In the same run, go through the same list against the code as it is now, even if nothing changed,
    and fix what's stale: `README.md` (every feature listed still works as it says, every shipped one
    is there), this file, `docs/README.md`'s index, the roadmap's statuses (`docs/project/roadmap.md`),
    the privacy promises in `docs/product/direction.md` and the Terms of Service and Privacy Policy against what the app really does, the website's comparison table
    against the other products' own pages (bump `COMPARED_AS_OF`), the prices of paid services in the docs, and the app's and agent's prompts and tool descriptions against the
    features they name.
  - **Last update check: 2026-12-15.** Update this date after each run.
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
- **Tags and releases:** that commit on `main` is tagged `vX.Y.Z`; the tag makes CI build, sign and gather every package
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
  check everything. The area rules follow what each part reads (the desktop app, both extensions and the Python tests read
  `web/src`; the Python tests read `desktop/src`): when a part starts reading another folder, add it to its rule in the
  same change. A change to `ci.yml` runs everything.
  - **Python:** `uv sync --locked` (lockfile must match `pyproject.toml`),
    `ruff check`, `ruff format --check`, `pytest`.
  - **Web:** `npm ci`, `npm run lint`, `npm test` (vitest), `npm run build` (includes the TypeScript typecheck).
  - **Desktop:** `npm ci --ignore-scripts`, `npm run lint` (eslint + typecheck), `npm test` (vitest).
  - **Browser extension:** `npm ci`, `npm run lint` (eslint + typecheck), `npm test` (vitest), `npm run build`.
  - **VS Code extension:** `npm ci`, `npm run lint` (eslint + typecheck), `npm test` (vitest), `npm run build`.
  - **Windows sandbox** (on Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/sandbox-win`, including the sandbox itself on a real Windows machine.
  - **Screen control input** (Linux, macOS, Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/input` (key parsing, keycode tables, and the check that input only reaches the approved app).
  - **Terminal service** (Linux, macOS, Windows): `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` in
    `desktop/native/terminal`, including a real shell in the service; the desktop job builds it before its tests.
- `.github/workflows/deploy.yml` deploys the web app to Heroku once CI passes on a push to `main` (secret
  `HEROKU_API_KEY`; docs/operations/hosting.md#deploying-on-every-push), then checks the new release answers. It skips a
  push that changed nothing under `web/` or `heroku.yml` since the commit live on Heroku.
- `.github/workflows/cla.yml` asks outside contributors to sign CLA.md on their pull request.
- `.github/workflows/desktop-builds.yml` builds every package (and installs the AUR one on Arch, and signs the Linux
  repositories' metadata with a throwaway key); it runs by hand, on pull requests that change the packaging, and on a
  version tag, where it signs everything and drafts the release. `.github/workflows/release-channels.yml` runs when a
  release is published (npm, Homebrew, winget; each only with its secret).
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
- **More rules for this folder are in `web/AGENTS.md`** (lifecycles as state machines, tool calls that never flood the chat, plain-HTTP pages);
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
  language without the owner. Model prompts and tool descriptions are not UI text and stay where they are.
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

### Desktop (`desktop/`, docs/product/desktop.md)
- **More rules for this folder are in `desktop/AGENTS.md`** (main-process lifecycles, IPC tests); read it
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
  `desktop/src/account-rules.ts` when signed in (each one a switch in Settings → Your data, enforced in the main process), and shows a way to sign in when signed out instead of hiding.
  Links others open point at the account service, never at the app. When you add or change a web feature, check it in
  the desktop app in the same change; a gap that can't be closed yet is listed in docs/product/desktop.md.
- New main-process calls go through the preload's allowlist and a handler that checks the sender (`isAppUrl`);
  the page names projects by id, never by path, and every path is resolved inside the project.
- NeuralGTR Code's commands (and git calls on a project) always get `commandEnv`, and run in the sandbox
  (`seatbeltProfile`, `bwrapArgs`, `windowsSandboxArgs`: one `SandboxPolicy` for all three) when the project has it on; never widen its read or write rules without a written reason. The
  sandbox is off by default (owner, 2026-11-26) and turned on per project (`sandboxed(p)` in tools.ts, `code:set-sandbox`;
  docs/product/desktop.md#turning-the-sandbox-on-or-off); turning it off again is confirmed in a native dialog and nothing
  else may do it. Without it the permission mode decides what is asked, and automations never run commands.
- Computer access (terminal and files outside the project, docs/product/desktop.md#computer-access) is asked about in
  the main process's native dialog for every call (`computer:tool`); never move that question into the page, or let it
  reach `PRIVATE_HOME_PATHS` without the per-command credentials tick. Its **Always** answers (owner, 2026-12-10;
  docs/product/desktop.md#remembered-approvals) cover only that exact command in that folder or that exact file, kept
  in the app's own data and removable in Settings; never widen one to a prefix, a pattern, a folder of writes or a
  permission rule, and never let the page, the agent host or a paired device add one.
- Screen control (docs/product/desktop.md#screen-control) is on by default and decided in the main process (owner, 2026-11-30):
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
  `~/.neuralgtr/`; docs/product/desktop.md#the-neuralgtr-folder). Never write the app's own state there (approvals, permissions,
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
