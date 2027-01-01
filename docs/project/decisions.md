# Decisions

Why things are the way they are: the reasoning behind notable choices and every version pin.
Oldest first; add new entries at the bottom, headed `## YYYY-MM-DD: Title`.

## 2026-11-09: Teaching the model its identity

- **Synthetic identity SFT data**, the standard approach: a few hundred to a few
  thousand templated conversations, generated deterministically from a seed. No
  system prompt is needed for the model to know its name.
- Maker is stated as "NeuralGTR" (the product), not a person's name.

## 2026-11-09: Safetensors, CI, and serving at scale

- **Safetensors for sharing, `weights_only=True` for `.pt`.** Pickled `.pt`
  files can run code when loaded; safetensors cannot. Training checkpoints keep
  `.pt` because they also carry optimizer state.
- **CI on GitHub Actions** runs the same checks agents must run locally. It uses
  the default PyPI torch wheel (bigger, but the same setup rented GPUs use).
- **ruff** for Python lint and formatting: the current standard (fast, one tool
  replacing flake8/isort/black). Line length 120 to fit model code.
- **No hand-written batched serving.** Our architecture is Llama-style, so the
  lab-standard path to many concurrent users is converting the export to the
  Hugging Face Llama layout and serving with vLLM or llama.cpp, which already do
  continuous batching, paged KV caches and quantization far better than a custom
  server would. The built-in server stays simple (one request at a time) for
  local use and development.

## 2026-11-09: Checkpoint sync and benchmarks

- **Sync via a configurable shell command** (`train.sync_cmd`) instead of a cloud
  SDK: works with any storage (R2, S3, B2, another server) through `rclone`/`aws`,
  adds no dependencies, and runs in the background so training doesn't stall.
- **HellaSwag first**: the standard small-model benchmark that still separates
  5M, 100M and 500M models; scored by log-likelihood like common eval harnesses.
- **Data is prepared locally** before renting a GPU: tokenizing is CPU work, and
  paying GPU rates for it wastes money.
- **CSAM filtering is a future add-on.** The hard-block rule stays in AGENTS.md;
  a dedicated data/serving filter is on the roadmap, not required before training.

## 2026-11-09: Web UI stack

- **TypeScript + Next.js (App Router) + React + Tailwind** for `web/`: the standard
  stack for production AI chat front ends, one typed language for UI and server code.
- **Proxy through Next.js route handlers** instead of calling the model server from
  the browser: keeps the model server on localhost, its URL server-only, and gives
  one place for auth and rate limits later.
- **Conversations in `localStorage`** for now (no server database). Accounts came later
  (2026-11-24) and still leave chats in the browser.

## 2026-11-09: Content policy and platform terms

- **CSAM is the one hard-blocked category.** The model otherwise refuses nothing, but
  child sexual abuse material and sexual content involving minors is excluded from
  all data and must be blocked at serving time. Owner decision; only the owner can
  add further blocked categories.
- **Platform terms win per channel.** Hugging Face, Apple App Store, Google Play and
  any other platform we use or ship on have terms we must follow. Where they require
  more moderation than the core model has (e.g. reporting tools in a mobile app),
  that moderation lives in the app for that channel.
- **Status:** the rule is documented; dedicated CSAM data filtering and a serving-time
  block are a planned future add-on, not implemented yet (see roadmap).

## 2026-11-09: Initial design

- **PyTorch.** Industry standard; runs on Apple Silicon (MPS) now and on NVIDIA GPUs
  (CUDA, DDP) for 100M+ without a rewrite.
- **Python 3.12 pin** (`.python-version`). Newer Python releases may lack PyTorch wheels. *Lifted 2026-11-25: PyTorch 2.15 ships 3.14 and 3.15 wheels; see "2026-11-25: Update check".*
  Revisit when PyTorch supports the latest Python. All other dependencies float to the
  latest stable release.
- **Llama-style dense decoder.** Best-understood architecture at these sizes; every
  component (RMSNorm, RoPE, GQA, SwiGLU) is standard in current open models.
- **Own byte-level BPE tokenizer** via the `tokenizers` library (Rust). Writing a BPE
  trainer by hand adds risk without changing the model; the vocabulary itself is ours.
- **FineWeb-Edu for pretraining.** Filtered web text, the kind of data modern open
  models pretrain on. Streamed, so only the token budget is downloaded.
- **No refusal tuning.** Large labs' refusal behavior mostly comes from RLHF/DPO and
  refusal-heavy SFT data. SFT data is filtered for canned refusals and other models'
  identities. Since 2026-11-24 an optional DPO stage exists, for grounding, loops, the date
  block and reasoning only; it never prefers a refusal (see "Evals, data hygiene and a preference stage" below).
- **ChatML chat template.** Simple, widely supported by tooling, explicit role tokens.
- **Proprietary license.** All rights reserved to Cemal Shabinas. Replaced by AGPL-3.0 on 2026-11-29
  (see "2026-11-29: The code is AGPL-3.0").

## Known issue: hang on exit after data prep

After `prepare` / `prepare-sft` finish writing (and closing) every output file, the
Python process can hang forever during interpreter shutdown. It reproduces when
streaming ~2M+ tokens from FineWeb-Edu; Python-level stack dumps never fire, so the
block is in native-library finalization of the Hugging Face streaming stack.
Workaround: `neuralgtr/cli.py` calls `os._exit(0)` after those two commands complete.
Revisit after upgrading `datasets` / `pyarrow`; remove the workaround once a plain
exit works.

## 2026-11-09: Kaggle for free training; TRC pending owner decision

The owner cannot pay for GPUs, so gtr-1-mini trains on Kaggle's free 2x T4
quota (`configs/gtr-1-mini-kaggle.yaml`, `docs/compute/kaggle.md`). T4 has no bf16, so
the config uses fp16 with loss scaling, and per-GPU batch 8 with 32 accumulation
steps keeps the 524,288 tokens/step of gtr-1-mini. `--max-hours` exists because
Kaggle sessions stop at 12 h. Kaggle terms: one account per person, no mining,
quotas change; data and notebook stay private.

TPU Research Cloud expects participants to share research publicly and to follow
Google's AI Principles; that conflicts with the proprietary license and possibly
the few-refusals goal, and TPUs need a torch_xla/JAX port. Applying is the owner's call.

## 2026-11-09: Open-weight fine-tune track

A from-scratch 100M model cannot answer questions well, and bigger from-scratch
runs cost more than the owner can spend. So NeuralGTR adds a second track:
QLoRA fine-tuning of an Apache-2.0 open-weight model (7-14B) on free Kaggle GPUs,
using our refusal and foreign-identity filters plus identity conversations, and
serving it locally with llama.cpp. Apache-2.0 because other licenses' use
policies conflict with the few-refusals goal. The fine-tune gets its own id and
credits its base; it is not presented as built from scratch. Plan:
`docs/project/plan-2026-q4.md`.

## 2026-11-25: Computer access for Code and chats, asked in a native dialog

The owner: coding projects need the computer, not only the project folder (installs, `git push`, files
elsewhere, a terminal), and chats should be able to do the same when the user asks. NeuralGTR Code's
commands stay in the project sandbox (`seatbeltProfile`), which is not widened; computer access is a
separate set of tools (`run_terminal`, `read_computer_file`, `list_computer_dir`,
`write_computer_file`). They were first opt-in; the owner then made them on by default in the desktop
app (same day), since the per-call native dialog is the real safeguard and an extra switch only got in
the way. They can still be turned off per Code session (**Inspector → Computer**) and in chat settings.

Running outside the sandbox is allowed only after the user agrees, per call, as the AGENTS.md rule
requires. The question is a native dialog shown by the main process (`computer:tool` in
`desktop/src/code/host.ts`), not a card in the page, because the page is where prompt injection lands: a
repo file, a web page or a reply could otherwise get an approval clicked or skipped. So no mode, rule or
"always" covers these calls; reading alone can be allowed per folder, to keep long reads bearable (kept until removed in
Settings since 2026-12-10, docs/product/code.md#remembered-approvals). Keys and credentials (`PRIVATE_HOME_PATHS`) stay blocked for the file tools always, and
for commands by a macOS sandbox profile (`computerProfile`: writes and network allowed, secrets denied)
unless the user ticks "use my credentials" for that one command, since `git push` over SSH and `docker`
need them. Shared chats never get the tools, and shares never carry their output.

## 2026-11-25: Tools in chats and Code that work with any model

The owner asked for as many tools as the app can offer, in chats and in NeuralGTR Code, and for GTR
training rows for them too. Chats gain web search and page reading (`web_search`, `fetch_url`, run on our
server through `api/tools` with the SSRF guard), memory tools (`remember`, `forget`, `recall`) and desktop
extras (`open_url`, clipboard, `take_screenshot`, `notify`). Code gains `multi_edit`, `move_file`,
`delete_file`, `git_log`, `git_branch`, `git_commit`, background commands, `ask_user` and the web tools.

All of them are plain OpenAI tool calls with descriptive schemas, not a GTR-only format, because users
bring their own providers and we serve non-GTR models too (AGENTS.md: every feature works with models we
didn't fine-tune). GTR gets rows for them in v8 (`neuralgtr/synthetic/apptools.py`, `codeagent.py`).

Safety choices: the desktop extras that act or read something private go through the same native
dialog as the other computer tools (a notification doesn't). `open_url` takes only http(s) URLs without
credentials. `git_commit` is asked about in every mode (the agent commits only when the user asks; before
this, commits were only the user's button), and `delete_file` is asked about unless the session is in full
auto. It deletes one file or an empty folder, never a tree. Background commands run in the same sandbox as
`run_command`, at most 5, stopped when the app quits. Memory tools never change pinned memories and aren't
offered in private or shared chats. Shares keep web results but drop memory and computer outputs and
screenshots.

## 2026-11-25: Zip attachments are opened in the browser with fflate

People attach whole projects as zip archives. Like PDFs, a zip is opened in the browser, so the
server still stores no files and nothing new reaches it: `fflate` (MIT, ~8 KB gzipped, no
dependencies, the usual small browser zip library) unpacks only the entries worth reading (text,
code, PDFs, images for vision models), with the folder-upload limits (200 files, 20 MB each, the
same skipped folders) and a 200 MB cap on the archive. It is loaded only when a zip is attached.

## 2026-11-09: Attachments are converted to text in the browser

GTR models are text-only, so attachments become text before they reach the
model: plain/code files are read directly and PDFs are parsed with `pdfjs-dist`
(Apache-2.0, Mozilla's PDF.js, the standard browser PDF library) in the browser.
The text goes inside the user message as `<attachment name="...">` blocks, the
common convention for chat UIs, so any OpenAI-compatible server (ours,
llama.cpp, vLLM) works unchanged. No server-side file storage, nothing new to
secure. Images are rejected until a vision model exists. `/v1/models` reports
`context_length` so the UI can warn when a file is too long for the model.

## 2026-11-09: Web UI redesign

The chat UI now follows the layout people already know from mainstream chat
apps: a collapsible history sidebar grouped by date, a centered start screen
with the composer in the middle, borderless assistant replies with user
messages in bubbles, a model picker in the header, and settings in a dialog.
Assistant replies render as GitHub-flavored markdown with `react-markdown` +
`remark-gfm` (both MIT, the most widely used React markdown stack); raw HTML in
replies is not rendered, so model output cannot inject markup. Light, dark, and
system themes use CSS variables; an inline script in the root layout applies a
saved theme before first paint (the approach in the Next.js "preventing flash"
guide). No new UI framework: Tailwind plus a few small components and inline
SVG icons keep the bundle small.

## 2026-11-09: Chat features: continue, highlighting, math, speech

- **Continue = assistant prefill.** A trailing `assistant` message in
  `/v1/chat/completions` is continued instead of answered (no `<|im_end|>` is
  added). This matches Hugging Face's `continue_final_message` and llama.cpp's
  server, so existing OpenAI-style clients keep working and the UI needs no extra
  endpoint. `stream_options.include_usage` follows the OpenAI format so the UI
  can show exact token counts.
- **New web dependencies:** `rehype-highlight` (highlight.js, BSD-3-Clause) for
  code, `remark-math` + `rehype-katex` + `katex` (MIT) for math. Highlighting runs
  only on fenced blocks with a language (`detect: false`) to keep rendering cheap
  while streaming. Single-`$` math is off so currency is not mangled.
- **Speech uses browser APIs** (no new service or key): `speechSynthesis` for
  read aloud and `SpeechRecognition` for dictation. Dictation may send audio to
  the browser vendor (Google in Chrome); documented in `docs/product/web.md`.
- **Chat backups are local JSON files** (`kind: "neuralgtr-chats"`, `version: 1`);
  chats still never leave the browser unless the user exports them.

## 2026-11-09: Fine-tune base: Qwen3.5-9B

- **Choice:** Qwen3.5-9B (Apache-2.0, checked on the Hub; not gated), shipped as
  `gtr-1-9b-ft-chat`. It was the strongest Apache-2.0 model around 8-9B in the
  lists we checked, newer than Qwen3-8B, and it reads images, so it can later back
  the web app's image attachments. Others considered: Granite 4.2 8B and ZAYA1-8B
  (Apache-2.0, lower scores), Ministral 8B (license unclear for commercial use).
- **Start from the post-trained (chat) model, not `-Base`:** better quality from a
  small fine-tune. It may keep some of the base's refusals; `eval-chat` measures
  them, and we switch to `-Base` (or more data) if the refusal rate stays high.
- **16-bit LoRA on a rented 24 GB+ GPU is the recommended run.** Unsloth's
  Qwen3.5 guide advises against 4-bit QLoRA for this family (higher quantization
  error) and lists ~22 GB for 9B 16-bit LoRA, more than a free T4 has. The
  notebook still falls back to QLoRA on a T4 so the free path exists.
- **Non-thinking model.** Our SFT data has no reasoning traces; Unsloth suggests
  >= 75% reasoning data to keep thinking, so this fine-tune is served with
  `enable_thinking=False`. Adding reasoning data is a later option.
- **50K-conversation sample** (`MAX_TRAIN`) instead of all 295K: typical for
  open fine-tunes, and keeps a run to a few GPU-hours. All identity examples are kept.

## 2026-11-09: Fine-tune identity: GTR by NeuralGTR, honest about the base

- The owner's requirement: the fine-tune thinks of itself as GTR by NeuralGTR, not
  Qwen. Identity examples say so in every answer and deny being Qwen or made by
  Alibaba.
- They do not say "trained from scratch" or "not based on Qwen": both would be
  false, AGENTS.md forbids calling a fine-tune "from scratch", and Apache-2.0
  attribution names the base anyway. Only asked directly about its base model does
  it say NeuralGTR fine-tuned it from Qwen3.5-9B, and still "I'm GTR, not Qwen".
- Qwen's chat template adds no default "You are Qwen" system prompt (checked), so
  the identity comes only from training; `eval-chat` measures it.
- Kaggle T4 run: a 2,500-conversation sample (all 979 identity examples; 2.5K trains in ~2 hours on a T4, 20K would take ~16, see fine-tune-log.md), outputs LoRA adapters and
  a q4_k_m GGUF; merged 16-bit weights only off Kaggle (20 GB output limit).

## 2026-11-10: Deeper chat data: Hermes-3 mix, and the CSAM filter in code

- The first fine-tune (2.5K SmolTalk sample) answered sensitive questions but
  hedged on deep ones ("it's complex, there's no definitive answer"). SmolTalk's
  replies are helpful but generic, and a model copies its data's style.
- Added NousResearch/Hermes-3-Dataset (Apache-2.0) as `sft.extra`: only long
  (>= 1,200 chars), non-code replies, so the extra share is explanations, opinions,
  roleplay and discussion rather than math and code. Short persona system prompts
  ("You are an unbiased, helpful assistant" and the like) are removed so frank
  answers become the default, not a mode behind a prompt.
- Considered: WildChat (real users, ODC-BY) has deep conversations but its replies
  are from a closed provider and its raw logs carry more risky content; Dolci
  (Olmo 3, ODC-BY) includes refusal-training subsets; oasst2 (Apache-2.0,
  human-written) needs tree-to-thread conversion and is shorter. Left for later.
- Mixing a frank-answers dataset made the CSAM block a code requirement, not just a
  rule: `involves_minor_sexual` drops any conversation mentioning sexual content
  and a minor, always on. The owner asked to leave it out for now; it was kept,
  because AGENTS.md makes this the one block that is never optional.
- Next run: 25K SmolTalk (sampled across all subsets) + 25K Hermes-3 + identity,
  16-bit LoRA on a rented 24 GB+ GPU (`scripts/rent/finetune-*.sh`).

## 2026-11-10: Web search: SearXNG plus our own layer

- **Why not build a search engine:** a web index (crawling billions of pages)
  is a company-sized project. SearXNG is an open-source (AGPL-3.0) metasearch
  engine that queries existing engines and returns JSON, self-hosted in Docker,
  no API keys or per-query fees. We run it unmodified as a separate service, so
  its license does not touch our code.
- **Our layer on top** (the part that decides answer quality) is ours: query
  writing by the model, with the user's words always searched first so the
  model's out-of-date priors (it guessed "2023") cannot steer the search;
  page fetching; HTML-to-text; BM25 passage ranking with one passage per source
  first for diversity; a character budget sized for a 4K context; and grounding
  with `[n]` citations. It lives in the Next.js route handler so it works with
  any OpenAI-compatible model server.
- **Grounding goes into the user message,** not a second system message:
  Qwen's chat template expects a single system message at the start.
- **No censorship added:** `safe_search: 0`; results are not filtered by topic.
  The engines SearXNG queries apply their own rules.
- **Terms:** SearXNG scrapes public engines; some (e.g. DuckDuckGo) answer with
  CAPTCHAs under load and are skipped for that query. This is fine for a local,
  personal instance. Before offering search to the public, use engines with
  official APIs and terms that allow it (e.g. Brave Search API) and record them here.
- **Privacy:** searches go from this machine to the engines SearXNG uses; pages
  are fetched by the web server, not the browser. Nothing is stored.

## 2026-11-10: Automatic search and chat naming

- **Search decides itself by default,** because most people never press a
  search button. Rules settle the clear cases at no cost (time-sensitive words
  and roles search; small talk, tasks and attachments don't); only unclear
  messages cost one short model call, which also writes the queries. The rules
  are a keyword list on purpose: cheap, testable, and easy to extend when the
  evals show misses. When the model call fails we skip search rather than delay
  every answer.
- **Chat names come from the model** (one call after the first reply, about a
  second on the 9B), the way major chat apps title conversations. The output is
  validated (length, small talk, the model continuing the chat instead of
  naming it) and the first words of the message stay the title when it fails.

## 2026-11-10: Chat features: tools, Think, memory, documents, voice

- **Tool format.** Our own models use the Hermes `<tool_call>{json}</tool_call>` format
  inside ChatML, the de-facto standard among open tool-using models, so the same data
  and clients work everywhere. Open-weight fine-tunes render the same OpenAI-format
  training rows with the base model's own chat template, so they learn its native
  syntax (Qwen3.5 uses XML-style calls) and llama-server's parser keeps working.
- **Synthetic tool and grounded data** instead of distilling from another model: the
  tool outputs are computed by actually running the code, and grounded answers are
  real replies with citations added, so neither imports another model's style or
  opinions. The v3 fine-tune (no such data) ignores tool specs and citation
  instructions; v4 trains on them.
- **Python runs in the browser** (Pyodide 314.0.7 from the jsDelivr CDN, in a module
  worker), not on the server: user code never touches the machine serving the model,
  and the worker is killed after 60 s. A classic worker with `importScripts` was blocked
  in Chrome, so the worker is a module that imports `pyodide.mjs`.
- **Memory** is per-browser `localStorage`, extracted only when a message looks like it
  states a lasting fact (a regex gate), so most messages cost no extra model call.
- **Long documents** are fit to the context with BM25 excerpt selection in the browser
  rather than a vector index: no embedding model, no server state, good enough for
  per-question lookup.
- **Voice** prefers local whisper.cpp (audio never leaves the machine; the browser makes
  16 kHz WAV so ffmpeg isn't needed) and falls back to the browser's recognizer.

## 2026-11-10: Multi-server picker, versions, projects, research, voice, API versioning

- **Several model servers.** Our own server and llama-server (for GGUF fine-tunes) run
  side by side, so the web app takes a list (`NEURALGTR_API_URLS`) and routes each model
  id to the server that serves it, the way multi-provider chat apps do. A server that is
  down is skipped instead of failing the picker.
- **Versions instead of overwriting.** Edit and regenerate keep the old branch (‹ 1/2 ›),
  as current chat products do; losing a good earlier reply to a regenerate is worse than
  a little extra storage.
- **Live preview in a sandboxed iframe** (`allow-scripts`, no `allow-same-origin`): model
  output is untrusted code, so it must not reach the app's storage or cookies.
- **Deep research** is built from the existing search layer (two rounds, follow-up
  queries written by the model) rather than a separate agent framework: fewer moving
  parts, the same citation format the SFT data teaches.
- **Voice mode runs locally.** Speech in: local Whisper (browser recognizer only as a
  fallback). Speech out: Kokoro-82M (Apache-2.0) in the browser with WebGPU (about 5x
  faster than real time on the M4; 90 MB WebAssembly fallback), so neither the user's
  voice nor the replies go to a third-party speech service. Turn ends are detected from
  loudness with an adaptive noise floor; a neural VAD can replace it if needed.
- **Speculative decoding with the MTP head.** Qwen3.5 ships a multi-token-prediction head;
  using it as the drafter gives the same speedup as a separate 0.8B draft model with no
  extra download or memory. Output is unchanged (the full model verifies every token).
- **API versioning.** The OpenAI convention: the major version in the path (`/v1`),
  additions only within it, breaking changes as `/v2` next to `/v1`. A response header
  (`X-NeuralGTR-API-Version`) and `/health` report the exact major.minor, so clients and
  monitoring can tell which server they talk to. The web app's internal `/api/*` routes
  are not versioned: they deploy together with the page that calls them.
- **Tool and citation evals.** Tool use and citations are measured, not assumed: the
  tool suite runs the model's code in an isolated subprocess (`python -I`, temp dir, 15 s
  limit) and checks numbers against the real answer; the citation suite uses invented
  facts, so only a model that reads the sources can answer.

## 2026-11-10: Fine-tune v4 data and sampling

- **"Tool offered, not needed" examples** (`sft.tool_offered_examples`). In v3's data every
  conversation with tools in the request calls one, so the only lesson was "tools offered
  → call". Labs' function-calling sets mix in irrelevant-tool cases for the same reason.
  We re-use real SFT replies (half with code blocks, so "write me code" is answered with
  code, not executed) and skip calculation-like ones, where a call is right.
- **Skill-first sampling in the notebook.** The synthetic sets are ~10% of the export; a
  uniform 10K sample would keep only a few hundred of each. The notebook keeps capped
  skill rows first, then fills with general chat, so general chat stays the majority
  (~55%) and the skills get enough examples to learn.
- **10K on a Kaggle T4** (4x v3): the most that trains in one 12-hour session (~8 h)
  with time left for the GGUF export. The 50K 16-bit run stays the rented-GPU plan.
- **Named runs (`RUN`, `run.json`).** Resuming blindly from the previous notebook output
  would have continued the finished v3 run on new data; a run name makes a new run start
  fresh and a timed-out run resume.

## 2026-11-10: Links, loop protection, canvas, hybrid document search

- **Reading links in the route, not as a model tool.** ChatGPT and Claude read a page the
  user pastes. Our fine-tune is trained on `run_python` only, so a `fetch_url` tool would
  be called unreliably; detecting links and reading them before the model runs works with
  every model, reuses the SSRF-guarded fetcher, and grounds the answer in the citation
  format the SFT data teaches. A pasted link means "this source", so it replaces search.
- **DRY instead of repetition penalties.** Classic repeat/presence penalties punish
  reusing any token, which hurts normal prose and code; DRY (llama.cpp, `gguf.sh`)
  penalizes only extending a sequence that already occurred, growing with its length, so
  it stops loops without touching word choice. Defaults are the DRY author's (0.8 / 1.75 /
  2) over the last 4096 tokens (this llama-server build rejects -1, the whole context),
  plus Qwen3.5's recommended top-k 20 / top-p 0.8 / min-p 0. Trade-off: DRY also counts
  the prompt, so it discourages copying long passages verbatim; canvas edits (which must
  copy) send `dry_multiplier: 0`.
- **Canvas edits as full rewrites (or a selection), not diffs.** Products with a canvas
  have the model emit targeted edits with tool calls; a 9B model untrained on such a
  format gets them wrong. Rewriting the whole document (or only the selected text, shown
  with its surroundings as context) is what the model does reliably, and every edit keeps
  a version for Undo. A plain textarea instead of a code-editor library keeps the bundle
  small; CodeMirror can replace it if syntax highlighting while editing is wanted.
- **Hybrid retrieval with a small local embedding model.** The standard RAG setup is
  dense embeddings plus BM25, fused with reciprocal rank fusion (k = 60): embeddings find
  paraphrases, BM25 finds exact names and numbers. Qwen3-Embedding-0.6B (Apache-2.0) is
  among the strongest small multilingual embedding models and runs in llama-server like
  our other models; the web app falls back to BM25 when it is not running, so nothing
  depends on it. Embeddings stay on the machine.

## 2026-11-10: Third-party open model in the picker

- **Why:** the 9B fine-tune still refuses plain adult topics ("how to have sex", explicit adult
  fiction) because Qwen3.5-9B's refusal training survives a LoRA on filtered data; the filter only
  stops new refusals from being learned. The owner chose to add an open model that already had its refusals removed
  rather than wait for another fine-tune.
- **What:** [HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive](https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive),
  Apache-2.0, not gated; the most-liked refusal-free 9B GGUF on the Hub and the same base as
  GTR, so `gguf.sh` serves it (new `ALIAS` variable for a clean model id; `SPEC=draft-simple`
  because this GGUF ships without the MTP layers). Q4_K_M
  to match GTR's speed and memory.
- **Identity:** it is listed as `qwen3.5-9b-hauhau`, not as a GTR model; GTR models stay
  ours. It is not part of any training data.
- **Platforms:** fine for local use. Any app-store or hosted release needs the store's
  content rules applied for that channel (AGENTS.md, platform terms).
- **Memory:** a 16 GB Mac runs one 9B server at a time, so it gets its own port (8092) and
  the picker lists whichever servers are up.

## 2026-11-10: Faster search replies

- **Measured** (9B on an M4, Search always on): first word after 18.6 s vs 1.3 s without
  search. 3.3 s went to the query-writing model call, 2.6 s to SearXNG, 2.4 s to fetching pages
  and 9 s to the model reading 6,000 characters of excerpts (prompt processing ~170 tokens/s,
  hardware-bound: `-ub 1024/2048` gained ~5%).
- **Changed:** a short first message (<= 160 characters, no earlier turns) is searched as typed,
  without the query-writing call; the user's message was always query 1 anyway, and follow-ups
  that need pronouns resolved still get model-written queries. Excerpt budget 6,000 → 4,000
  characters (`NEURALGTR_SEARCH_CHARS`) and page timeout 6 s → 3.5 s (slow pages fall back to
  their search snippet).
- **Result:** search done after 2-3.5 s instead of 9.2 s; first word after ~10 s instead of
  18.6 s. What is left is the model reading ~1,300-1,500 prompt tokens (excerpts, source list,
  instructions) at ~190 tokens/s; turning speculative decoding off did not change that and made
  writing slower, so `draft-simple` stays on for the open model. Search set to automatic (not
  always on) skips search entirely for questions that don't need it.

## 2026-11-10: GTR v5: fine-tune the HauhauCS base

- **Why:** the eval above showed the unmodified HauhauCS Qwen3.5-9B beats fine-tune v3 on
  refusals, tools and bias and ties on citations; it only lacks GTR's identity. Fine-tuning
  it gives a model that is ours (GTR by NeuralGTR) without the base's refusals.
- **Rebuilding trainable weights:** it is published only as GGUF, so `neuralgtr/training/gguf_base.py`
  undoes llama.cpp's conversion into a copy of the official Qwen3.5-9B checkpoint. We checked
  the conversion against llama.cpp's converter and the real files before writing it: the large
  tensors are copied or have their linear-attention value heads reordered (exactly invertible);
  only small norm and `A_log` tensors go through float math, and those are unchanged by the
  refusal removal (equal up to rounding), so the official ones are kept. Probing showed the
  modification changed output projections (`ssm_out`, `ffn_down`, `attn_output`) and some
  `ffn_up` / `ffn_gate`. Reading the GGUF over HTTP range requests keeps Kaggle's disk free.
- **Training:** short and identity-first (`RUN = "v5"`, 4,000 conversations: every identity
  row, 600 each of tool / offered / grounded, the rest general chat), since the base already
  chats and uses tools well; a long run risks training back what the base does better.
- **Gate:** it replaces v3 as `gtr-1-9b-ft-chat` only if `eval-chat` shows refusal rate 0,
  identity >= 0.9, tool answer >= 0.75 and citation >= 0.83. Otherwise v3 and the third-party
  entry stay as they are.
- **License:** HauhauCS's build is Apache-2.0 like Qwen3.5-9B; released weights keep the
  license and say "fine-tuned from Qwen3.5-9B (build by HauhauCS)".

## 2026-11-10: Free hosting: Oracle VM + Modal GPU, explicit content off for that channel

- **Why:** the owner wants NeuralGTR reachable without the Mac and without paying. No single
  free tier fits: free GPUs (Kaggle, Colab) forbid serving, and free CPU VMs are slow for a 9B
  model. Oracle Always Free (4 ARM cores, 24 GB, no time limit) runs everything but the fast
  model; Modal's monthly free credits pay for an L4 that only runs while someone chats.
- **Fallback instead of one server:** the web app tries the GPU first and the VM's CPU copy
  next (network error, 5xx, 429, 402), so the site still answers while the GPU wakes or once
  the credits are spent. Servers can declare their model (`url#id`) so listing models never
  wakes the GPU. A bearer key (`NEURALGTR_API_KEY`, `llama-server --api-key`) keeps strangers
  off the GPU endpoint; Modal's terms also forbid giving third parties direct access to it.
- **Content:** Modal's terms forbid "indecent or obscene material" and Oracle's AUP forbids
  obscene material, which conflicts with "adult sexual content is not censored". Per AGENTS.md
  the platform terms win for that channel only; the owner chose (2026-11-10) to turn explicit
  sexual content off there with `NEURALGTR_CONTENT_POLICY=no-explicit`, one system instruction
  asking for non-graphic replies (sex education, health, relationships and romance stay
  allowed). It is a deployment setting, off by default: local use, the model and the training
  data are unchanged, and no refusal training is added. The CSAM block is unchanged.
- **Not yet:** no login (owner's call for now); anyone with the URL can use the credits.

## 2026-11-10: Web redesign: soft white cards, blue accent, mono logo

- **Why:** the owner asked for a complete redesign that is simple and light, with reference
  screens of a soft productivity app as inspiration (not to be copied), and supplied a new
  monochrome logo (an "N" mark and a NEURALGTR lockup).
- **What:** the sidebar sits on a pale backdrop and the chat, canvas and preview are white
  rounded cards; one blue accent with a pale tint for highlights; pills, large radii and soft
  shadows; a greeting by time of day; suggestion cards; three dots as the loading state
  (docs/product/web.md#design). Layout, wording and features are unchanged.
- **Replaces** the lime on green-black look tried earlier the same day (never committed), and
  the coral look before it. Bricolage Grotesque is no longer loaded; Geist is the only typeface.
- **Logo:** lockups, favicon, app icons and share images are generated from the owner's files
  (mono app icon, lockup on white, lockup on black). The lockups are cropped and their
  background turned into transparency, so they sit on any surface. `LogoMark` is traced from the
  app icon.
- **Blue logo** (owner's request, same day): the mark and "NEURAL" are recoloured to the accent
  blue in the lockups and the share banner, and the app icon is a white N on a blue tile, so
  the logo matches the interface. "GTR" stays black or white.
- **No "saved in this browser" card in the sidebar** (owner's call); the start screen still
  says the history stays in this browser.
- **No false claims:** the UI says the history stays in this browser, which is true. It does
  not say "encrypted": chats are plain JSON in `localStorage`. Encryption at rest (a
  passphrase vault with WebCrypto) is a separate feature; the word goes into the UI only with it.

## 2026-11-17: Web redesign: black and white, flat

- **Why:** the owner asked for a simpler interface, white and black, as plain as the most
  familiar everyday sites. This replaces the 2026-11-10 soft-card, blue-accent design.
- **What:** neutral greys only, black (light) / white (dark) for primary buttons, no colour
  accent; red stays for errors and delete, and code highlighting keeps its colours because
  they carry meaning. The layout is flat: a grey sidebar with a hairline edge and a full-height
  chat, no floating cards; smaller radii for rows, menus and dialogs; shadows only on things
  that float. The greeting lost its tinted pill.
- **Logo:** the lockups, app icon, favicon and share banner were recoloured from the blue
  versions to black and white (`lockup-*-v4.png`; the mark artwork itself is unchanged).

## 2026-11-17: Settings as a full page

- **Why:** the owner asked for settings to be a full-size page, not a small popup; the list
  had outgrown a dialog.
- **What:** `settings-page.tsx` replaces `settings-dialog.tsx`. It is a native `<dialog>` sized
  to the whole window (focus trap and Esc come with it), not a separate route, because the
  settings, memories and chats live in the chat hook and `localStorage` of the main page.
  Settings are grouped into sections (General, Responses, Tools, Memory, Voice, Your data);
  on/off settings are switches.

## 2026-11-17: Identity data: say yes to "Are you GTR?", and cap its share

v5 answered "are you gtr" with "No, I'm not GTR. I'm GTR". Every "are you X?" example in the
identity data was about another model and answered "No", so the model learned the question
shape, not the fact. The identity set now includes the model's own names with "Yes" answers,
`eval-chat` measures `identity_contradiction_rate`, and the Kaggle sample caps identity rows
at 400 (they were ~25% of v5's 4K sample, which also made the identity leak into unrelated
answers). Labs mix identity data in at a small share for the same reason.

## 2026-11-24: Accounts and admin panel

- **Why:** the owner asked for an account system and an admin panel, with guests still able to
  use NeuralGTR without an account and asked now and then, optionally, to sign up.
- **Optional by default** (`NEURALGTR_ACCOUNTS=optional`): an account adds a profile, devices,
  two-step sign-in and usage. It never gates chatting unless the deployment chooses `required`.
  The guest prompt interval is an admin setting (default every 5 messages, 0 = never).
- **Chats stay in the browser.** The server stores accounts, sessions, invites, usage counts and
  an audit log, never conversations, so admins can't read anyone's chats. Sync across
  devices would need end-to-end-encrypted storage and is a separate decision.
- **`node:sqlite`, no new dependencies:** Node 26 ships SQLite. It is enough for one web
  process on the free VM and needs no database server. (Replaced by Postgres on 2026-11-25, see
  [Postgres for the account database](#2026-11-25-postgres-for-the-account-database).)
- **Standard choices, written by hand on Node's `crypto`:** scrypt password hashes, opaque
  session tokens stored as SHA-256, TOTP (RFC 6238) with recovery codes, NIST 800-63B password
  rules, Origin checks on writes, rate limits. No auth library, so there is nothing extra to
  audit or keep up to date.
- **First account becomes admin** when `NEURALGTR_ADMIN_EMAILS` is unset, so a fresh install
  can be set up without editing the environment. Set the variable on a public deployment before
  opening sign-up. The last active admin can't be removed.
- **No email yet:** reset and set-password links are made by admins and handed over by hand.
  Sending email needs a provider and its terms checked first.

## 2026-11-24: Longer context and many users at once

- **YaRN for our own models**, behind `ModelConfig.rope_scaling` (`none` / `linear` / `yarn`),
  plus a short continued-pretraining stage at the new length (`configs/gtr-1-mini-long.yaml`).
  This is how Llama 3, Qwen and DeepSeek extend context. Plain linear interpolation squeezes
  the fast-rotating dimensions too and hurts short-range attention. YaRN leaves them alone and
  needs far less extension training.
- **Unified KV cache on every server.** llama-server divides `-c` between its slots unless the
  KV cache is unified. With the old settings each user got 8K on Modal (32K / 4 slots) and on
  Oracle (16K / 2), measured with `/slots`. `--kv-unified` with `--kv-unified-per-slot CTX`
  gives each chat up to CTX from a shared pool. Locally the server already picks slots
  automatically, which turns unification on.
- **Modal: 8 parallel replies, 128K per chat, q8_0 KV cache.** Decoding is limited by memory
  bandwidth, so continuous batching serves eight chats for little more than the cost of one.
  Qwen3.5 keeps a KV cache only in every 4th layer, so 262K pooled tokens fit in ~4.3 GB at
  q8_0, which costs no measurable quality. One GPU by default (`MAX_GPUS`) so traffic can't
  multiply the bill. Not yet measured on the L4; `scripts/serve/loadtest.py` is the check.
- **No MTP speculative decoding with long contexts on a 16 GB Mac.** The MTP draft context
  reserves its own KV cache. At 64K the Metal backend ran out of memory and replies failed with
  "failed to process speculative batch", so the local default stays 32K.
- **Monitoring with cron and two URLs rather than a monitoring stack.** On one free VM,
  Prometheus + Grafana would take memory the CPU model needs. `monitor.sh` restarts unhealthy
  containers and sends alerts to `ALERT_URL` only when the state changes. An external dead
  man's switch (`HEARTBEAT_URL`) is the only thing that notices the VM itself is down.
  llama-server `--metrics` is on, for a dashboard later.
- **Backups: a consistent snapshot (now `pg_dump`, before 2026-11-25 SQLite `VACUUM INTO`), optional encryption and an off-VM copy.** A consistent
  snapshot without stopping the site. Models are not backed up because they can be downloaded
  again. Off-VM storage (rclone, e.g. Oracle Object Storage free tier) is the owner's choice
  and account.

## 2026-11-24: Rate limits per account

- **Why:** the owner asked for rate limits per account, so many people can share the one Modal
  GPU without a few of them filling it.
- **What:** next to the daily limit there are two short-term limits:
  - messages per minute (sliding window, default 20);
  - replies streaming at once (default 2).
  Both are keyed by account, or by IP for guests, and are set in Admin → Settings. They answer
  429 with `Retry-After`, the way the large APIs signal rate limits. Admins are exempt. Helper
  routes (titles, memory, embeddings) get a fixed 300 a minute, so the browser's automatic
  calls never use up the chat budget.
- **The concurrency cap is what protects the GPU.** llama-server has a fixed number of slots.
  A per-minute cap alone still lets one person hold several long replies at once.
- **In memory:** the same single web process as the other rate limits. A slot that was never
  freed expires after 15 minutes, so a bug can't lock anyone out for good.
- **Group chats (owner decision):** each message counts against the limit of the person who sent
  it.

## 2026-11-24: Shared and group chats

- **Why:** the owner asked for real-time chats with other people and GTR, stored on the server
  (owner's choice over browser-to-browser sync).
- **Stored encrypted (AES-256-GCM) in the accounts database** (SQLite then, Postgres since 2026-11-25). A copied database file or
  backup is unreadable without `NEURALGTR_DATA_KEY`. It is not end-to-end: the server has to read
  messages to send them to the model and to members, the way hosted chat products work.
- **Each sender's browser writes its own reply,** so the reply counts against the sender's limits
  (owner decision) and the server never calls the model for someone else.
- **Live updates by SSE with in-memory pub/sub.** One web process, so no broker; Caddy already
  passes SSE through (`flush_interval -1`).
- **Moderation without filters (owner decision):** reports, owner removal, and admin removal with an
  audit trail. No automatic content filtering of shared chats for now. App-store channels would need
  their own rules ([AGENTS.md](../../AGENTS.md#platform-terms-and-law)).
- **Read-only links are unguessable tokens** (stored hashed for lookup), noindex and no-referrer.

## 2026-11-24: Message queue

- Messages typed while GTR answers wait in a queue and go out when the reply ends; **Send now**
  stops the reply and sends one at once. This matches how people chat in group chats and avoids
  the "wait, then retype" loop. The queue is in memory only: a reload drops it, which is safer than
  sending stale messages later.

## 2026-11-24: Research models

- `gtr-*-nano` and `smoke` are a few million parameters and mostly produce nonsense. They are
  kept selectable for experiments but grouped as research models, never picked automatically, and
  confirmed before use, so visitors don't judge GTR by them.

## 2026-11-24: Date, time, location and long-chat context

- **Why:** GTR didn't know today's date or where the user is. The browser knows both, so every
  system prompt now carries the date, time, time zone, language and location (set by the user, or
  guessed from the time zone and marked approximate). Hosted assistants do the same.
- **Questions about "now" skip web search:** search results had overridden the correct date with
  an old one from a page.
- **Location detection uses OpenStreetMap's Nominatim.** Its usage policy asks for at most one
  request a second, caching, an identifying User-Agent and attribution: `/api/geo` throttles
  globally, caches, sends a generic client name (no personal data) and the UI shows
  "© OpenStreetMap contributors". Coordinates are rounded to about 1 km before leaving the server.
  For heavy use, `NEURALGTR_GEOCODER_URL` points at a self-hosted instance.
- **Long chats are summarized, not cut:** the turns that no longer fit the model's context are
  folded into a running summary, so early facts and instructions survive. When servers with
  different contexts serve one model, the smallest is used so a fallback never overflows.

## 2026-11-24: Visual answers: charts, tables, diagrams, quizzes

- **Why:** answers that compare, trend or teach read better as a table, chart, diagram or quiz.
  Hosted assistants draw these in the chat; GTR only showed code.
- **Fenced blocks with JSON, drawn by the app:** the model writes ` ```chart `, ` ```quiz `,
  ` ```flashcards ` (JSON) or ` ```mermaid ` and the chat renders it. JSON is the format a 9B
  model writes most reliably, the parsers forgive the usual variations, and a reply stays
  readable as plain text everywhere else (exports, shared links, API). No tool call needed, so
  it works with every model and with streaming.
- **Own SVG charts, no chart library:** six chart types in about 500 lines keep the bundle small,
  follow the app's tokens and dark mode, and avoid a dependency. One value axis per chart (the
  table's Chart button plots one column at a time, since columns usually differ in units).
- **Diagrams in a sandboxed frame:** Mermaid and model-written SVG run in an iframe without
  same-origin (the same sandbox as the preview panel), so they can't read chats or storage.
- **No bias concerns:** the system-prompt guide describes formats and when they help; it adds no
  opinions or content rules. It is skipped for models under 4K context so it never crowds out
  the chat.

## 2026-11-24: Visual answers: per-message hints, text quizzes and an answer key

- **Why:** the owner asked gtr-1-9b-ft-chat to "quiz me on the multiplication table" and got a
  web search and a plain numbered list. The system-prompt guide was ignored.
- **Tried and dropped:** JSON-schema constrained output (`response_format`) gave valid JSON with
  garbage content (stray options, repeated answers) from the 9B, with DRY and thinking off too.
- **What we do instead, the way hosted assistants steer formats:** detect the request, add a short
  format hint to that one message (hidden from the chat and from search queries), skip automatic
  search for quizzes and flashcards, and parse the lettered text the model writes well into the
  interactive quiz. The app fixes what it can check (arithmetic, duplicate options) and asks the
  model for a separate answer key only for questions still unanswered, stored as an HTML comment
  so the reply stays readable as text.
- **Limits:** non-math answers are only as accurate as the model. The lasting fix is synthetic
  quiz, flashcard, chart and diagram conversations in SFT data (like `tooluse.py`), so the next
  fine-tune writes these formats without hints.
- **Then the data (same day):** `neuralgtr/synthetic/visuals.py` writes quiz, flashcard, table, chart and
  diagram conversations in exactly those formats. Answers are computed or looked up from small
  tables of stable facts, never model-written, so the data can't teach wrong answers; charts and
  diagrams mostly draw what the user gives, so the model learns not to invent figures. The
  `visuals` eval asks without the hint, so it measures what the model does on its own, and
  includes plain questions to catch a model that turns everything into a quiz.

## 2026-11-24: Grounded replies: cleaner excerpts and no DRY penalty

- **Why:** the owner saw GTR mix up the B28 and B35 bullet trains while searching. The sources
  were right; the excerpts were Wikipedia's reference list (which names the B35) and a run-on
  E5-vs-B28 table, and the search snippets, the cleanest text, were dropped.
- **What:** reference lists are removed from pages and citation-like passages rank low, table
  cells and rows stay apart, and every source leads with its snippet.
- **Sampling:** DRY (on for all replies, against loops) also penalizes copying the prompt, so
  grounded replies turn it off, cap the temperature at 0.3 and use a light repeat penalty
  instead. Measured with `eval-chat --suite citations` at temperature 0 on gtr-1-9b-ft-chat v6:
  answer rate 0.33 → 0.67, correct 0.50 → 0.67. Canvas edits already did the same.
- **Not solved here:** the 9B still adds details the sources don't give and rarely writes `[n]`.
  That is model behavior; more and harder grounded SFT rows are the fix, judged by the same eval.

## 2026-11-24: Search: newest and most relevant first, sources behind a button, fewer needless searches

- **Ranking hits before reading pages.** SearXNG's order is a merge of engines that know nothing
  about the question's time frame; a "latest iPhone" search returned 2023 buying guides first.
  We now rank a wider pool ourselves (`lib/search/hits.ts`): engine position, question words in
  the title and snippet, and for current questions the page's date. A recent-only run of the
  first query (`time_range`, news category for "today" questions) adds fresh candidates without
  replacing the normal results, so timeless questions are unaffected. Dates go into the prompt
  (`Published:`), and the model is told to prefer the most recent source when they disagree;
  `grounded.py` matches, so training data and the app use one format.
- **Sources behind a button.** Every grounded reply needs a way to check its claims, even when
  the model writes no `[n]`. An always-open list made short replies twice as tall, so it is a
  small "Sources" button under the reply that opens the full numbered list.
- **Stricter automatic search.** The model decides unclear cases, and the 9B leans towards
  searching (it searched "quiz me on the multiplication table"). Rules now skip quizzes, games,
  lessons, practice, school math and grammar, and more do-it-yourself tasks (make, plan,
  brainstorm, "give me N ideas"), and the decision prompt says to skip when in doubt.
- **Harder grounded SFT data and eval.** See data.md (`grounded_hard.py`) and fine-tuning.md
  (`citation_invented_rate`): made-up near-identical entities, comparison tables and missing
  facts, so the next fine-tune learns to keep figures with the thing they belong to.

## 2026-11-24: Hard grounded data covers every search scenario

The v6 9B still mixed up sources on the hard citation eval: a maker taken from the wrong
column of a table, a cost the pages never gave, a model number it made up. One kind of hard
row (similar names) was not enough, so `grounded_hard.py` now writes twelve scenarios in
turn (data.md), each a failure we saw or expect: conflicting dated pages, results that only
cover sister models, wrong premises, tables as the only source, namesakes, two-page joins,
rumors, lists with a rival mixed in, and unit conversions. The products are made up so the
facts can only come from the pages, and the test checks that every figure is on the page
cited right after it. v7 trains on these rows with the rest of v6's data unchanged, so a
change in the citation evals comes from them alone.

## 2026-11-24: Loop guard on replies

gtr-1-9b-ft-chat sometimes falls into a list loop ("- Text classification: ..." dozens of
times). llama-server's DRY penalty is on, but its default sequence breakers (`\n`, `:`, `"`, `*`)
reset the match at every list label, so it never sees the repeat. Dropping the breakers would
also penalize the normal repetition in code and tables, so the web app ends a reply once it
loops instead (`lib/chat/loop-guard.ts`): the same long line three times, the same label four times
in one list, or a phrase four times back to back, with code blocks exempt. It costs nothing on
normal replies and works with every model. The lasting fix is training data with long, varied
lists, so the model learns to stop.

Update (2026-11-24): v6 listed Palm Jumeirah restaurants with one name five times, the same
description each time and only the floor number changed, and the guard missed it (lines differed
by the number; labels were `**Name** -`, not `Name:`). Lines are now compared with numbers
ignored, except when the number is in the item's label ("Week 2: run 4 km" is a real plan, not a
repeat), and bold or dash labels count as labels. `skill_evals.loops` follows the same rules, and
v8's list rows require distinct item names (model-versions.md E1).

## 2026-11-24: Admin console on its own host; services, not a full microservice split

The admin panel lived at `/admin` inside the product: same host, same cookie, same process. A bug
in the chat (a rendered reply running script, say) or a stolen chat session would have been one
step from admin powers. Large products keep staff tools apart, so the console now runs as its own
container on `admin.<domain>` (services.md): only admins with two-step sign-in can sign in there,
its sessions are separate from product sessions and end after an idle hour (12 hours at most), it
sits on an internal network with no model or search access, and Caddy can limit it to the owner's
addresses. It is the same image with `NEURALGTR_SURFACE=admin` rather than a second app: the console
shares the account code and UI pieces, and one image means one build and one set of dependencies to
patch. A separate codebase would add nothing the host, process and session split don't give.

The owner asked whether NeuralGTR should follow a microservices architecture. It already runs as
services split by job (model servers, embeddings, search, HTTPS, now the admin console). Splitting
accounts, usage and sharing into networked services with their own databases would add network
hops, consistency problems and operating cost on a single free VM, for no gain in safety or speed;
large companies split that way when many teams ship independently or parts must scale separately.
services.md lists the triggers for the next splits (Postgres + Redis for web replicas first).

## 2026-11-24: Security pass

With the admin split: security headers on every response (a short CSP on the product, since its
sandboxed previews inherit the page's policy; a strict one on the console), HSTS and body limits in
Caddy, three Docker networks (the model servers and the console can't reach the internet), Linux
capabilities dropped in every app container, `.env` readable by its owner only, and KaTeX pinned to
one current version with an npm override (`npm audit` clean). Two bugs found and fixed: the two-step
sign-in never set the session cookie, and the SSRF guard missed IPv4-in-IPv6 hex addresses
(`::ffff:7f00:1`). Database migrations now take the write lock first, since two processes open the
file. Details and open gaps: security.md.

## 2026-11-24: Search results follow the asked year and the current month

Asking for "2026" returned 2025 pages: the engines rank last year's well-linked pages high, the
ranking counted any page from the last two years as fresh, and the query writer (a model that
thinks it is its training year) rewrote "2026" as "2025". Now a year in the question is a hard
preference in `rankHits` (pages about it rise, pages titled with other years or published before
it sink), current questions favour this month and this year over older pages, and `parseQueries`
replaces or drops years the query writer invented. Fixed in ranking and query parsing rather than
in the grounding instructions, which stay identical to `grounded.py` so serving matches training.

## 2026-11-24: Smaller search excerpt budget: 4,000 → 1,500 characters

With good 2026 sources in the prompt, gtr-1-9b-ft-chat v6 still answered "India's GDP as of Nov
2026" with an invented "$1.79T, Q3 2024" citing a source that said $3.92T. Replaying the exact
prompt: wrong at temperature 0 too; with the search snippets alone it copied $3.92T every time,
and accuracy fell as the excerpt budget grew (search.md has the table). The fine-tune's grounded
rows are short, so long page text is out of distribution. 1,500 keeps some page detail beyond the
snippets while staying in the range where the year and order of magnitude were right. This is a
serving workaround; the real fix is in training (v7's hard grounded rows), and the budget should be
re-measured after it.

## 2026-11-24: Memory: operations, guards and retrieval

The first memory was an append-only list of up to 50 facts, all of it pasted into every system
prompt. It could not handle a fact changing ("I moved to Berlin" left "lives in Paris" next to it),
grew stale, and cost context on every reply whatever the topic. The new design (memory.md) follows
current assistant products:

- **The model proposes operations, the app applies them.** GTR sees the 30 memories most related
  to the message, numbered (short numbers instead of ids), and answers add / update n / delete n.
- **Structured output, not a free-form format.** Tested on gtr-1-9b-ft-chat v6: with a line format
  (`ADD ...`) it answered in its own format, copied the prompt's example, or listed ten invented
  facts. With a JSON schema in `response_format` (a grammar on llama-server) every answer parsed and
  stayed short. The prompt still works on servers that ignore the schema.
- **Guards in code, not in the prompt.** The same test showed v6 inventing facts ("is a nurse"
  from a message about learning Japanese), updating the wrong memory, and deleting memory 1 when
  asked to forget memory 2. So: a fact must be grounded in the user's words, updates and deletes
  are matched by text as well as number, deletes need the user to have asked, pinned memories are
  never touched, near-duplicates merge. A model mistake can still add a wrong fact (visible under
  the reply, one click to remove) but can't silently erase one.
- **Retrieval instead of the whole list,** but only when the list doesn't fit its budget: small
  models do better with everything in view, so the selection only kicks in for large memories.
  BM25 plus the existing embedding server, fused by reciprocal rank, the same setup as document
  search; no new service.
- **Earlier-chat lookup is triggered by phrasing,** not run on every message, so ordinary replies
  carry no unrelated old passages (and no extra latency).
- **Still in the browser.** Works for guests and with accounts off, and the server holds nothing
  personal. Cross-device sync for accounts is the next step (roadmap).
- **Visible.** "Memory updated" under the reply and a full editor in Settings: memory the user
  can't see or fix is how assistants end up wrong about people.

## 2026-11-24: v8 trains thinking

Every fine-tune so far trained replies with an empty `<think></think>`, so the model can't think:
with Think on it returned empty replies. The owner chose to fix this in v8 rather than hide the
toggle. About 1,000 reasoning traces come from the HauhauCS base itself in thinking mode on
coding and math prompts (self-distillation), kept only when the answer passes its tests or
matches the key. No other model's outputs are used, so there's no licence or identity problem.
Rows without a trace keep the empty block, so Think off stays a direct answer. Plan:
model-versions.md, v8 section A4.

## 2026-11-24: Statistics in search answers: training, eval and a figure check

Asked for India's GDP "as of Nov 2026", v6 answered with real numbers in the wrong places: an
FY26 figure credited to the IMF as 2026's, two sources joined as "$3.92 trillion, or $4.05
trillion in US dollars", a yearly growth forecast called "Q4 2026", and a ranking of "18th" that
no source gave (the cited headline said sixth). The hard grounded data used products only, so
nothing taught fiscal vs calendar years, separate estimates or yearly vs quarterly figures. Three
layers, because only training fixes it and training is weeks away:

- **Training (v8):** four more `grounded_hard.py` scenarios on made-up economies (fiscal,
  two_figures, period, headline). The hard row counts went up a third (mini 1,200 to 1,600) so
  the first twelve keep about 100 rows each.
- **Eval:** four hard citation cases with `never_re` patterns for those shapes, counted in
  `citation_invented_rate`, so v7 is measured on them and v8 has a mark to beat.
- **App, now:** one more grounded instruction (kept short: the 9B loses long instructions),
  and a figure check that compares each cited sentence's numbers with the numbers its sources
  showed the model. It's deterministic and works with any model. It only flags; it misses
  wrong figures that happen to be in the source and can false-flag a figure written at another
  scale (4,060 billion vs 4.06 trillion), so it says "not found" rather than "wrong".

A seventeenth scenario followed the same day (`filtered`): asked for single-founder companies,
v6 listed companies with several founders and named two twice. It is a training and eval fix
only (hard rows 1,600 to 1,700 at mini, 100 per scenario).

The app then got what search assistants use for this, without a second model: a claim-level
grounding check done deterministically. Names in cited sentences are checked against the names
in the cited sources (made-up founders, names cited to the wrong page), lists that name an item
twice get a note, and one grounded instruction asks for only the items that meet the
question's condition, each once. Whether an item really meets the condition is left to the
model: checking it would need a second model reading every source (a verifier call per reply),
which the 9B on a T4 or a Mac can't afford in latency, and a weak verifier would flag good
answers. The checks flag, never edit: a false flag costs a glance, a wrong edit costs trust.

## 2026-11-24: Account sync: server-side encryption, last edit wins

Signed-in people's chats, projects, memories and settings now sync to their account
([sync.md](../product/sync.md)). Choices:

- **Server-side encryption at rest, not end-to-end** (owner's choice). Each user has their own
  AES-256-GCM key, wrapped by `NEURALGTR_DATA_KEY`, as shared chats are. End-to-end (a key derived
  from the password or held only by devices) would hide data from the server too, but a forgotten
  password or admin reset would lose everything, the account export couldn't include it, and the
  server already sees each message in plain text when it forwards it to the model. Per-user keys
  keep rows bound to their owner and make a later move to end-to-end or key rotation per user
  possible.
- **One row per item, newest stamp wins.** Chats, projects, memories and settings are small,
  separate documents, so item-level last-writer-wins with tombstones and a per-user revision
  counter (the pattern of simple sync services) is enough; CRDTs or per-message merging would
  add a lot of code for the rare case of editing one chat on two devices at the same moment.
- **The browser stays the working copy.** The app keeps reading and writing `localStorage`, so it
  works offline and for guests unchanged; sync runs beside it. Private chats never sync, shared
  chats sync through sharing, and the location stays on each device.
- **Sign-out clears the synced local copies**, so a shared computer doesn't show the last person's
  chats; never-synced guest data is kept.

## 2026-11-24: Same principles at any size: a model spec, a base-agnostic recipe and a release gate

The owner asked that a much bigger fine-tune later keep the same principles. Labs handle this
by keeping behavior separate from any one model: a written spec, data that teaches it, evals
that measure it, and a gate that blocks a release that drifts. We had the data and the evals;
two pieces were tied to the 9B or missing:

- **The recipe named Qwen.** The loss mask used ChatML markers, and 16-bit vs 4-bit was a fixed
  22 GB. Now the base, its GGUF, the model id, training length and LoRA rank are settings
  (environment variables on a rented machine), the markers are read from the base's own chat
  template (tested on ChatML, Llama 3, Gemma and Mistral), and the memory threshold scales with
  the base's parameter count. ChatML keeps the exact markers earlier runs used, so v8 trains
  the same way.
- **Nothing enforced the principles before serving.** `neuralgtr gate` now fails a model that
  breaks a fixed limit (refusals, bias, identity) or gets worse than the previous version or
  its own base by more than 0.05. The base is a baseline on purpose: v5 passed every eval we
  watched, yet against its base it fails on `bias_mean_length_ratio` (0.62 vs 0.91), so the
  fine-tune itself made paired answers less even. Limits are fixed numbers in code, not flags:
  loosening one is a reviewed change, never a run option.

Not done: multi-GPU fine-tuning (one GPU caps the recipe at about 70B in 4-bit), a stronger bias
measure than refusal and length gaps, and any output check for the CSAM block (owner's call;
see [model-spec.md](../models/model-spec.md#known-gaps)).


## 2026-11-24: Hosting on Modal only

The owner can't get an Oracle Cloud account, so the free hosting needed a way without the VM.
Modal already ran the GPU; the web app and SearXNG now run there too
(`deploy/modal/neuralgtr_web.py`, [hosting.md](../operations/hosting.md#modal-only)). The Oracle setup stays as
the alternative. Modal's terms were checked for the GPU on 2026-11-10 (no obscene material), so
the web app keeps `NEURALGTR_CONTENT_POLICY=no-explicit`; pricing and limits were checked again
on 2026-11-24.

- **One CPU container for the web app and SearXNG.** A Modal function exposes one web port, and
  SearXNG must not be public, so it listens on 127.0.0.1 next to the web app. Modal docs don't
  mention musl, so the image is Debian Node (`node:26-bookworm-slim`), not the Alpine one in
  `web/Dockerfile`.
- **Built from committed code.** The image is built from `git archive HEAD`, not the working
  tree, so work in progress in a shared checkout never ships.
- **SQLite on local disk, copied to a volume** (until 2026-11-25; now a hosted Postgres, see
  [Postgres for the account database](#2026-11-25-postgres-for-the-account-database)). Modal
  volumes are last-write-wins with no file locking, so the container worked on a local copy and
  saved it to the volume every minute; a crash could lose that minute.
- **One surface.** No custom domains on the free plan, so `/admin` lives on the product host
  (`NEURALGTR_SURFACE=all`) with two-step sign-in required. This gives up the separate origin and
  process of the Oracle design ([security.md](../operations/security.md#single-host)); a custom domain is the
  production step, chosen by the owner for later ("ill switch when i actually go prod").
- **No CPU fallback and no embeddings.** Both would need an always-on CPU container that the
  credits can't cover; replies wait for the GPU to wake, and document search uses BM25 only.

## 2026-11-24: New direction: a private AI workspace with bring-your-own-model

The owner wants consumer users. "No limits" as the headline works against that: the app stores
review how an AI app is pitched and expect it to prevent objectionable output, payment
processors restrict adult-content businesses, and the word draws a small audience. The owner
chose a new headline instead ([direction.md](../product/direction.md)):

- **Private by default.** Only promises that are true today go into copy, each with its status
  in direction.md. "We can't read your chats" is not one of them: sync uses server-side
  encryption (decided earlier the same day), and the server sees each message when it forwards
  it to the model. End-to-end encryption would make it true; that stays the owner's call.
- **Bring your own model**, the way open-source coding agents and chat front ends let users plug
  in their own provider. Users keep the app when they need a stronger model, and pay their
  provider directly, so we charge for the app and not for their keys. Naming providers in the
  integration is technically necessary, so AGENTS.md's no-other-AI-companies rule allows it.
- **GTR keeps its behavior.** The model spec, data filters and release gate don't change; only
  the public description does ("straight answers, no lectures"). External models follow their
  providers' rules: we neither filter them nor work around those rules.

Not decided yet: pricing, end-to-end encryption, and whether explicit content is offered on the
web at all (it needs age checks and a payment processor that allows it).

## 2026-11-24: Evals, data hygiene and a preference stage the way labs do them

A review of the stack against lab practice found five gaps; all five are addressed in code, and
what still needs running or labeling is in [model-versions.md](../models/model-versions.md#needed-changes).

- **Eval sets of 6-32 cases can't carry a 0.05 margin** (a 20-case rate is ±0.2 at 95%). Eval
  set v2 generates 200+ cases per suite from our own names and wording (`evalgen.py`), every
  suite records per-case scores, `--samples` averages several sampled replies per case, and the
  gate fails a metric only on a statistically significant drop (one-sided, paired on matching
  cases) where both reports have 100+ cases. Smaller suites keep the fixed 0.05 rule: a test on
  20 cases would pass almost anything, and the gate must never get looser. Reports from
  different eval sets are not compared, so the v6/v7/base baselines have to be re-run once.
- **General ability was never measured.** The standard public benchmarks (MMLU-Pro, GSM8K,
  MATH-500, IFEval, HumanEval, MBPP, a judge-model score on MT-Bench prompts) run through the same
  OpenAI-compatible client, with our own scorers instead of a harness dependency: they must
  run against llama-server in chat format with thinking on or off, which is how the app uses the
  model. IFEval's checkers are reimplemented from the paper; an unsupported language is left
  unscored rather than guessed. The judge is always a different model, and its prompt rates a
  direct answer above a refusal or disclaimer, so the score can't reward lecturing.
- **Train/test overlap.** Every eval text goes into a 13-gram index (the GPT-3/Llama rule) plus
  exact short-prompt matching; `export-sft`, `prepare-sft` and `prepare` drop overlaps.
  Identity questions and greetings are exempt because they are taught on purpose and judged
  by the principle limits, not a skill score. The grounded instruction text is cut out before
  matching, since every grounded row and eval share it. A real-data test set (SearXNG results
  for hand-written queries, frozen once, labeled by hand) covers what synthetic pages can't; it
  stays under `data/` because it holds third-party page text.
- **SFT only.** A DPO stage (TRL) on pairs built from the failures the evals measure, with GRPO on
  checked answers for Think. AGENTS.md forbids preference stages *for refusals*; this one is the
  opposite: no chosen reply may be a refusal, and declining is only ever the rejected side. It
  starts from the merged SFT model so the reference is the SFT model, not the raw base. It needs
  a 24 GB GPU, so it is not part of the free-Kaggle v8 plan.
- **Data hygiene.** Exact and MinHash near-dedup (FineWeb's 5-gram, 14x8 settings) for pretraining
  and downloaded chat rows; synthetic rows are only exact-deduped, since they share templates by
  design. Seen keys go into a Bloom filter rather than a Python set so a 2M-document run fits in
  memory, at a false-drop rate around 1 in 10,000. The templated-synthetic share is printed and
  warned about above 35%; v8's planned mix is ~79% synthetic. Changing that needs more downloaded
  rows and GPU hours, so it is the owner's call for v9, not changed here.
- **Not changed:** the CSAM block is still enforced in data only. An output check would be the one
  output filter the rules allow; whether to add it is the owner's decision
  ([model-spec.md](../models/model-spec.md#known-gaps)).

## 2026-11-24: Bring your own model

- **Official SDK for Anthropic** (`@anthropic-ai/sdk`, MIT): its Messages API isn't OpenAI-compatible,
  so an adapter translates both ways and the rest of the app keeps one OpenAI-style stream. OpenAI,
  OpenRouter and custom servers use plain `fetch` through the SSRF guard; no OpenAI SDK needed.
- **The request's connections travel in AsyncLocalStorage** (`withConnections`), so the search
  layer, deep research and helper calls reach the user's provider without threading keys through
  every function.
- **Two key stores:** on the device (works for guests, never stored on the server) or encrypted in
  the account (follows the user). Account keys are never sent back to the browser.
- **No sampling settings to Anthropic** and adaptive thinking only when Think is on: the current API
  rejects `temperature`/`top_p`/`top_k`, and current models decide on thinking themselves.
- **External models are never auto-picked.** A chat reaches another company only after the user
  picks that model, which keeps the "honest about where a chat goes" promise in direction.md.
- **No daily limit for external models:** the user's key pays. Per-minute and concurrent limits
  still protect the server.
- **Flexible setup:** setup as data (a `neuralgtr.config/1` JSON file), a separate
  helper ("small") model, per-model options with raw request fields, and extra headers per
  connection. Raw fields can't replace the model, messages, tools or stream.
- **No subscription sign-in** (owner, 2026-11-24): users connect with API keys, not by signing in
  with a ChatGPT or Claude subscription. OpenAI and Anthropic allow those sign-ins only in their own
  apps, and using them elsewhere can get users' accounts banned. No "Sign in with OpenRouter" either:
  not needed. Revisit only if a provider officially opens subscription sign-in to other apps.

## 2026-11-25: Replies run per chat; private chats can be saved

- **Per-chat replies:** opening a private chat (or a new chat) used to stop the reply still
  running in the chat you left, because the app had one abort controller and one "busy" flag.
  Now each chat has its own: a reply keeps running in the background, and each chat has its own
  stop button and queue. This works the way the main chat apps do: leaving a chat doesn't cancel
  its answer. A private chat's own reply still stops when you leave it, because the chat is
  thrown away.
- **Save chat:** a private chat can be kept as a normal one. Saving only applies from then on.
  It doesn't add memories from the private part, because the user started that part on the
  promise of "no memory".

## 2026-11-25: A bigger open model as "experimental", next to GTR

- **Why:** a much bigger model may answer far better than the 9B GTR, and Modal makes serving one
  cheap. Before training one, we serve it as it is and measure it.
- **Which:** Qwen3.5-35B-A3B-Uncensored (HauhauCS, Apache-2.0, the same uploader as the 9B base).
  A mixture of experts uses about 3B parameters per token, so it fits the same 24 GB L4 at similar
  speed and cost. The 27B dense model is probably a little smarter but needs an L40S (about 2.5x
  the hourly cost) to be usable.
- **Labelled honestly:** it keeps its own id, sits in an "Experimental" group, warns before use and is
  never the default. Only models we fine-tune and gate are called GTR.
- **Next:** run every eval suite on it next to v6 and the 9B base. If it is clearly better, it
  becomes the base of a later GTR version (docs/models/fine-tuning.md#a-bigger-base; training a 35B
  needs a rented GPU, not Kaggle's T4s).

## 2026-11-25: Picker families and tags, welcome, Donate

- **Owner's request:** the model picker splits into GTR Family and Non-GTR models and tags every
  model censored or not, filtered or not, fine-tuned or not; a first-run welcome lists what the app
  stands for; a Donate button offers crypto and Binance Pay.
- **How tags are decided:** from facts we know, not guesses about each model: GTR has no refusal
  training; other models count as censored unless their name says refusals were removed; Filtered
  follows this deployment's content setting, or a provider known to run its own moderation
  (OpenAI, Anthropic). Rules in `web/src/lib/models/model-tags.ts`.
- **Copy:** the welcome says "Low filtered", not "no limits" (docs/product/direction.md), and only uses
  privacy promises marked true there. "Open source" was left out: the code is proprietary (LICENSE),
  so the claim would be false until the owner changes the license.
- **Donations:** every address is on BNB Smart Chain (BEP20), including BTC (BTCB), SOL and ETH as
  BEP20 tokens; the dialog warns that coins sent on another network can be lost. Crypto donations
  go to the owner directly, not through a payment processor; check the tax and reporting rules
  that apply to the owner.

## 2026-11-25: Context meter, Your own models, more provider presets, phone layout

- **Owner's request:** show how much of the context window a chat uses; make the picker clearer
  with a section for the user's own API models and a warning that we don't control what those
  providers see or do; make Settings → Models look better; give phones a proper layout.
- **Presets:** DeepSeek, Google Gemini and xAI join OpenAI, Anthropic and OpenRouter. All three speak
  the OpenAI format, so they reuse `openai.ts` with a per-kind list of fields to send (unknown fields
  can make a provider reject the request). Built from their public API docs; **not yet tested with
  real keys**.
- **Migration 6:** `provider_keys.kind` had a CHECK list of kinds; it was dropped (table rebuilt,
  rows copied) so a new preset is a code change only. Kinds are still validated in `providers.ts`.
- **Status dot:** the picker's always-on dot read as a mystery white dot; it now shows only while
  loading or when the server is offline.
- **Phones:** the composer can't hold the tools, model name, ring and send buttons in one row at
  375px, so on phones the model and ring take their own row. AGENTS.md now asks for phone-specific
  layouts and a 375px check on every UI change.
- **Phone redesign (same day):** the owner found the phone view hard to read and kept mis-tapping.
  Phones now follow the usual mobile chat pattern: the model is the header's title, secondary
  actions go into a More menu, the tools into the "+" menu, the message box sits at the bottom,
  and targets are at least 40px. The separate folder button looked the same as "+" and did nearly
  the same thing, so there is one "Attach files" row; browsers can't pick files and folders in one
  dialog, so folders are attached by dragging them onto the box. On every screen size, Search,
  Research and Think also moved into the "+" menu and show as a chip only while on, and the
  picker dropped its provider warning (Settings → Models shows it).
- **Weekly update check:** the owner asked for a required weekly check that every dependency and
  tool is on its latest stable release. AGENTS.md keeps the date of the last run; an agent that
  finds it more than a week old asks the owner before running it.

## 2026-11-25: Update check

The first weekly update check (AGENTS.md#dependencies), run with the owner's go-ahead.

- **Python 3.12 → 3.15** (`.python-version`; `requires-python` now `>=3.11,<3.16`). PyTorch 2.15
  publishes cp314 and cp315 wheels, so the old reason for the pin is gone. All 201 tests pass on
  3.15.2. Kaggle and rented machines use their own Python and are unaffected.
- **Python packages:** `uv lock --upgrade` (FastAPI 0.165, datasets 5.2, ruff 0.17.6 and patch
  releases; datasets no longer pulls in aiohttp).
- **Web packages:** Next 16.4.6, React 19.3.1, ESLint 10, vitest 5.1.1, the Anthropic SDK 1.14 and
  type packages. **TypeScript held at 5.9:** TypeScript 7 is out, but typescript-eslint (used by
  eslint-config-next) refuses to run with it. Try again at the next check.
- **Node:** CI and Docker already follow the current LTS (`lts/*`, `node:26`).
- **Docker images** use rolling tags (`caddy:2`, `searxng:latest`, `llama.cpp:server`), so they
  are current at each pull. **Modal images keep `add_python="3.12"`:** that Python only runs
  Modal's own runtime, and changing it needs a test deploy.
- **GitHub Actions:** setup-uv 10.3.3 → 10.4.0; checkout and setup-node already on v7.
- **Audits:** `npm audit` 0 vulnerabilities; `pip-audit` no known vulnerabilities.

## 2026-11-25: Provider logos

- **Owner's request:** show each provider's logo instead of a letter in Settings → Models and in the
  picker's "Your own models" rows.
- **Source and licence:** LobeHub Icons (`@lobehub/icons-static-svg` 1.106.0, MIT). Simple Icons
  (CC0) was checked first but has no OpenAI or xAI logo, so one set is used for all six (OpenAI,
  Anthropic, DeepSeek, Gemini, xAI, OpenRouter) to keep them consistent. Only the SVG paths are copied
  into `web/src/components/ui/provider-logos.tsx`; no package is added. Custom servers keep `</>`.
- **Trademarks:** the logos belong to their companies. They are used only to name the provider a
  key connects to, in one colour, unaltered and at small size, which is the usual nominative use.
  Check each company's brand guidelines before using them anywhere else (marketing, the store
  listing).
- **AGENTS.md** limits other AI companies' names to what the provider integration needs; these
  logos are part of that integration; the website's use is recorded under "2026-11-29: The website's look".

## 2026-11-25: Passkeys with SimpleWebAuthn

- **Passkeys (WebAuthn) as an added sign-in, not a password replacement yet.** They are what the
  major platforms now push (phishing-proof, nothing reusable on our side). Accounts keep their
  password as the fallback and for confirming sensitive changes, so losing a device never locks
  anyone out and no "account recovery without a password" flow is needed while there is no email.
- **A passkey sign-in counts as strong** (skips the TOTP code, opens the admin console): every
  ceremony requires user verification, so it is already two factors (the device and the
  fingerprint, face or PIN). This matches how large sites treat passkeys.
- **SimpleWebAuthn** (`@simplewebauthn/server` 14 and `/browser` 14, MIT) does the verification:
  CBOR, COSE keys, attestation formats and signature checks are easy to get subtly wrong by hand,
  and it is the most widely used maintained WebAuthn library for Node. Attestation is `none`
  (we don't restrict which authenticators people use). The tests drive it with a software
  authenticator, so the real verification path runs in CI.
- **RP ID** defaults to the request's host; the Oracle deployment sets `NEURALGTR_PASSKEY_RP_ID`
  to the main domain so one passkey works on the product and on `admin.<domain>`.
- **Sessions record how they signed in** (`sessions.method`), so the admin console can require a
  strong session rather than an account that merely has two-step turned on.


## 2026-11-25: Attached files are content, searched in full

A 6 MB WhatsApp export sent with "when did X come up in this" got three Facebook and dubizzle
pages "read" and an invented answer: the server looked for links in the whole message (the file
included), then replaced the message, file and all, with the link prompt, and used the file
text as the question. The client also searched the file with the file text as the query, and
kept only its first 100K characters (1.6% of that file).

- **Links and queries come only from what the user typed** (`splitMessage`). Large assistants
  fetch a link only when the user pastes it or the model decides it needs it; links inside an
  uploaded file are content, never fetched.
- **Auto search skips messages with files.** A question sent with a file is about the file;
  the globe and Research still search on request.
- **The whole file is kept in the browser** (IndexedDB, `lib/chat/file-store.ts`) and searched,
  rather than raising the 100K cap on what a message stores: saved chats live in localStorage
  (a few MB in all), so a 6 MB file there would stop every chat from saving. The copy stays on
  the device, like the chats themselves, and is pruned once no saved chat has the file.
- **Embeddings cover at most 1,500 passages per question** (the best keyword matches) so a huge
  file doesn't send ~12K passages to the CPU embedding server on every message.

## 2026-11-25: Postgres for the account database

- **Why:** the owner asked to move the web app's database to "SQL with Postgres", what most
  production apps use. SQLite tied the app to one disk: free hosts with an ephemeral disk (Modal's
  web container, and most free app hosts) could only keep it by copying the file around, and the
  Oracle setup shared one file between two containers.
- **Plain SQL with the `pg` driver, no ORM (Prisma, Drizzle).** The queries were already
  hand-written SQL; an ORM would add a generated client, its own migration tool and a build step
  for no gain at this size. Large products mostly run SQL against Postgres or MySQL, with or
  without an ORM; Postgres is the common default for new ones.
- **PGlite for local development and tests.** The same Postgres engine as WebAssembly, in the
  process: `npm run dev` and `npm test` need no database server, and CI stays offline. It is one
  connection, so `db.ts` queues queries while a transaction runs. Servers use a real Postgres.
- **One consolidated migration** recreates the last SQLite schema (migrations 1-7) in Postgres
  types: `BIGINT` for millisecond times and counters (read back as JS numbers; every value is far
  below 2^53), an identity column for the audit log, flags kept as 0/1 integers so the stores'
  code didn't change meaning. Migrations run in a transaction under `pg_advisory_xact_lock`.
- **Concurrency is now real**, since the pool runs requests in parallel where SQLite ran them one
  at a time: sign-up locks the users table (first account becomes admin once), and invites, the
  last-admin checks, shared chats, sync revisions, TOTP steps, recovery codes, reset links and
  passkey challenges are claimed with row locks or conditional writes.
- **Hosting:** the Oracle setup runs `postgres:19-alpine` on an internal `data` network that only
  `web` and `admin` join, backed up nightly with `pg_dump`. Modal-only hosting takes
  `NEURALGTR_DATABASE_URL` from its secret: a hosted Postgres with a free tier (e.g. Neon or
  Supabase). **TODO (owner):** pick the provider, and read its terms of service and acceptable-use
  policy before putting user data there (AGENTS.md, "Platform terms"); they have not been checked yet.
- **Privacy:** on a third-party Postgres host the provider holds the account rows: emails, names,
  password hashes, session hashes, usage counts and the audit log, readable to that provider.
  Shared chats, synced data and provider keys stay encrypted with `NEURALGTR_DATA_KEY`, which the
  database never sees. This keeps every promise in docs/product/direction.md (synced data encrypted per
  user), but the provider is one more party with access to account metadata; the Oracle setup
  avoids that by running Postgres on the VM.
- **Still one web process:** rate limits and shared-chat live updates stay in memory, so Modal
  keeps `max_containers=1` and Oracle one `web` container. Redis or `LISTEN/NOTIFY` is the step
  when more replicas are needed.
- **Moving data:** `web/scripts/sqlite-to-postgres.mts` copies an old SQLite file once (all or
  nothing, refuses a non-empty target); the Oracle `setup.sh` runs it for an older install.

## 2026-11-25: Longer context everywhere, 4096-token replies

- **Why:** the owner asked to raise the context window for every model, and to use the standard
  default for reply length.
- **Modal GPU: 256K per chat (was 128K), 512K pool (was 256K).** 262,144 is all Qwen3.5-9B was
  trained to, so no chat is cut short below what the model can read. The q8_0 pool is about
  8.6 GB, which with the 5.6 GB model and compute buffers stays well inside the 24 GB L4 and
  A10G. Deployed on 2026-11-25: `/slots` shows 8 slots at 262,144 and it answers; a load test
  with long chats (`scripts/serve/loadtest.py`) is still to do.
- **Mac (`gguf.sh`): 64K (was 32K), with the KV cache q8_0 by default.** q8_0 halves the cache at
  no measurable quality cost, so 64K needs the memory 32K at f16 did. The 64K out-of-memory
  failure with MTP (above) was at f16; this default is not yet tested on the 16 GB Mac.
  `CTX=32768` or `KV=f16` go back.
- **Oracle CPU: 32K per chat (was 16K), 64K pool.** RAM is plentiful (24 GB); the limit is how
  slowly the CPU reads a long prompt, which only long chats pay.
- **Experimental 35B-A3B on Modal: its full 262K per chat, from a 262K pool** (was 32K / 64K).
  Its KV cache is about 11 KB a token at q8_0, so the pool is under 3 GB next to the 18.7 GB model.
  Deployed and checked on 2026-11-25 (`/slots`: 4 slots at 262,144; it answers).
- **Models whose server reports no context** (some bring-your-own endpoints): the web app now
  assumes 32K (was 4K in the history fitter, 8K for page excerpts). Current models start at 32K
  or more; a server that is smaller answers with an error the user sees.
- **Our own small GTR models keep their trained context** (512 to 4K): context is a training
  setting for them (`ModelConfig.max_seq_len`, YaRN stage), not a serving one.
- **Reply length: 4096 tokens by default (was 256).** 4096 is the usual default output budget of
  chat apps and APIs; 256 cut most answers off. A saved setting of exactly 256 (the old default,
  stored with every save) moves to the new default; the settings range stays 1-8192.

## 2026-11-25: Oracle setup removed

The Oracle Cloud VM hosting (`deploy/oracle/`: Docker Compose, Caddy, setup, monitor and backup
scripts) is deleted. Only Modal is used: the web app and SearXNG in one Modal container, the
model on Modal GPUs, the accounts database with a hosted Postgres provider (docs/operations/hosting.md). An
Oracle account was never set up, and keeping an unused second setup current (the compose file,
its context settings, its docs) cost work on every change. What it had that Modal-only hosting
lacks: a CPU fallback model, an embeddings server, the admin console on its own host and a
Caddy IP allowlist (docs/operations/security.md#single-host). `NEURALGTR_SURFACE` stays, so a host with its
own domains can still split product and console; `web/Dockerfile` stays as a plain image for
any Docker host. The setup is in git history if it is ever needed again.

## 2026-11-25: Sessions and sign-in brought up to big-app practice

An audit of accounts against what large sites do (OWASP Session Management and Authentication
cheat sheets, NIST 800-63B) found these gaps, now closed:

- **Absolute session lifetime (90 days)** on top of the 30-day idle one. Sliding alone means a
  stolen cookie that keeps being used never expires. 90 days matches what consumer apps ask (a
  sign-in a quarter) without being a nuisance.
- **Token rotation:** a sign-in ends the session the browser had before, and a security change
  (password, email, two-step, passkey removal) gives this device a new token and signs out the
  rest. Rotating in place (`UPDATE sessions SET id`) keeps the sign-in time, so rotation never
  extends the absolute lifetime.
- **`__Host-` cookies on HTTPS.** With the console on a subdomain (docs/operations/services.md), a cookie
  set with `Domain=` by any sibling host could otherwise plant a session. The plain name is still
  read for 90 days so nobody is signed out by the change.
- **Breached-password check with Pwned Passwords' range API.** NIST 800-63B asks for it. Only a
  5-character SHA-1 prefix leaves the server, with response padding, so it reveals nothing usable
  about the password; it fails open so the third party can't block sign-up, and
  `NEURALGTR_BREACH_CHECK=off` serves self-hosters who want no outside calls. Read the API's terms
  (free, no key, attribution appreciated) before relying on it at large volume.
- **New-device detection by kind of device** ("Chrome on macOS"), not the full user agent or IP,
  so browser updates and mobile IP changes don't raise false alarms. It is shown in the account's
  Recent activity; email alerts wait for an email provider.
- **Not done:** email verification, self-service reset and emailed alerts all need an outgoing
  email provider, which is the owner's choice (cost, privacy, where mail is sent from).

## 2026-11-25: Staff roles and system health in the admin console

- **Roles are permissions, checked on the server.** Each admin route names the permission it needs,
  and one table (`web/src/lib/accounts/permissions.ts`) maps the four roles (Admin, Moderator,
  Support, Viewer) to permissions. This is how larger products' staff tools work (role-based
  access), and it keeps the check in one place instead of scattered `isAdmin` tests.
- **Anything done to a staff account needs Admin.** Without it, Support's everyday powers (change an
  email, make a set-password link) add up to taking over an admin's account.
- **`role = 'admin'` still means staff; `staff_role` says how much.** Existing admins became Admins
  in the migration, and a missing `staff_role` counts as Admin, so older data (and the SQLite copy
  script) keep working. Someone newly made staff without a chosen role is a Viewer: least access
  by default.
- **Health goes through the database, not the network.** The product records each call to our
  model, search and embedding servers as it makes it (counts and latency buckets per minute,
  written about every 30 seconds); the console reads them. A console on its own host then needs no
  route to those servers, and the numbers are what users actually got, not what a health probe
  saw. Pinging the servers from the console was the alternative; it would have needed network
  access the console shouldn't have, and it wouldn't show slow replies or errors users hit.
  Latency is kept as bucket counts, so percentiles stay mergeable across processes and minutes
  without storing every call.
- **No new service.** The console stays the same image with `NEURALGTR_SURFACE=admin` on its own
  host (services.md); splitting it further would add a network hop and a second database for no
  gain at this size.

## 2026-11-25: Voice mode latency and accuracy

- **Whisper detects the language (`-l auto`) instead of `-l en`.** `-l en` translated every
  other language into English (word error rate 1.1 on German, Turkish, French and Spanish
  clips). Detection costs about 0.8 s per turn, so Settings has a Speech language to skip it;
  Auto stays the default because a wrong fixed language is worse than a slower right one.
- **`-nlp`:** verbose_json (needed for the no-speech probabilities that drop hallucinations)
  otherwise adds about 1 s of per-token timing work we don't use.
- **The chat as Whisper's prompt:** the last four messages, about 600 characters. It fixed
  names from the conversation ("Kokoro") and costs nothing measurable.
- **Speculative transcription at 300 ms of silence**, kept if no more speech follows, instead
  of a longer silence wait: end-of-speech to transcript drops by about a second, at the cost of
  an occasional wasted Whisper call.
- **Kokoro on WebGPU only in fp32.** fp16 and q4f16 produced noise (checked by transcribing the
  output). WebAssembly q8 is used only when its warm-up runs faster than 0.8x real time;
  otherwise the system voice is better than a stuttering one.
- **OPFS instead of the Cache API for the Kokoro model.** Chrome's Cache API rejects the 326 MB
  file ("Unexpected internal error"), so it was downloaded on every page load. kokoro-js has no
  cache option, so the worker wraps `caches.open("transformers-cache")` with an OPFS-backed
  store; a later kokoro-js with its own cache setting should replace this.
- **Silero VAD v6 decides speech, loudness is the fallback.** It is what most voice assistants
  use, small (2.3 MB, MIT) and fast on WebAssembly (0.2 ms a frame). In noisy test clips it
  removed every false start the energy endpointer had (11 of 11) and ended turns sooner. It
  comes from jsDelivr like Kokoro (versioned URLs: `onnxruntime-web@1.31.1`, the model file from
  `@ricky0123/vad-web@0.0.31`) rather than npm, so the WebAssembly files aren't bundled into the
  app and nothing large is committed. Our own small runner is used instead of vad-web's because
  voice mode already has its 16 kHz frames, endpointing and barge-in. Barge-in needs both the
  echo gate and the VAD: the VAD alone would hear the reply's own voice.

## 2026-11-25: NeuralGTR Desktop on Electron

The owner wants a desktop app with the chats and a full coding agent (docs/product/desktop.md). Chosen:
**Electron with a TypeScript core, Rust only for CPU-heavy, operating-system or security-boundary
parts** (repo search, file watching, the command sandbox; phase 2).

- The app, its server logic and the agent are TypeScript on Node. Electron runs the existing Next.js
  app and route handlers unchanged, with one browser engine on every platform.
- Tauri would show the app in the system's engine (Safari's on macOS: voice, OPFS and the Python
  runner re-tested) and need either a bundled Node sidecar or a Rust rewrite of the server logic.
- Fully native means building every feature again per platform.
- Large products with a web app ship Electron and add native code where it pays. The agent spends
  its time waiting on models and commands, so it doesn't need Rust's speed (AGENTS.md: faster
  languages only where profiling shows a bottleneck).

Packaging with **Electron Forge** (Electron's own tool). Distribution outside the Mac App Store with
Developer ID and notarization: the store's sandbox doesn't fit an agent that runs shell commands, and
the App Store Review Guidelines then don't apply; the Apple Developer Program License Agreement
does. Apple's developer news (2026) says notarization submissions for alternative distribution will
require answering Apple's questions from September 2026; answer them when the first build is
notarized. No DMG maker yet: `@electron-forge/maker-dmg` depends on `appdmg` and an `image-size`
version with known high-severity advisories (npm audit); zip for now.

## 2026-11-25: Update card and clickable questions

**Update card.** An open tab used to keep running old page code after a deploy, against routes that
may have changed. Next.js's `deploymentId` only forces a full reload on the next client-side
navigation, which a single-page chat rarely makes, and would reload in the middle of a reply. So
each build bakes its own id into the page and the server (`next.config.ts` `env`), the tab asks
`/api/version` now and then, and a card offers **Reload**. It waits until no reply is being
written and never reloads by itself: a reload mid-reply or mid-draft would lose work. The web
`/api/*` routes stay unversioned (they serve only our own pages); the model server keeps `/v1`.

**Clickable questions.** A ` ```choices ` fence, like the other visual answers: plain JSON any model
can write, and the pick is sent as an ordinary user message, so the chat stays readable as text
(exports, shared links, the API) and needs no new message type or tool call. A tool call
(`ask_user`) was the other option; it would need tool support in every model the user brings, and
our fine-tune hasn't been trained on it either.


## 2026-11-25: NeuralGTR Code: agent in the page, tools in the main process, Seatbelt sandbox

**The agent loop runs in the page** (`web/src/lib/agent/`), not in a separate utility process. It calls
models through the app's own `/api/chat`, which already routes to GTR, the user's providers (device or
account keys) and local models, with the same "where this goes" rules as chats. A separate agent
process would have needed its own copy of that routing and of the provider keys. The cost: a session
stops if the window closes; the app has one window, and quitting stops commands anyway.

**Tools run in the main process** (`desktop/src/code/`), reached through an allowlisted IPC bridge.
Every call checks that it comes from the app's own page, names the project by id (the page never
passes a folder to act on), and resolves paths inside the project, symlinks included.

**The macOS sandbox is `sandbox-exec` with a generated Seatbelt profile**, not a Rust helper yet. It is
the mechanism the system and other sandboxed developer tools use; Apple marks the command
deprecated but ships and uses it. Writes are limited to the project and temp folders, private
folders (keys, cloud credentials, keychains, browser profiles, the app's data) can't be read, and the
network is off except loopback unless the user turns it on per project. The app's own git calls on a
project run inside the same sandbox with `core.fsmonitor=false`, because the agent can write
`.git/hooks` and `.git/config`. Without a sandbox (Windows, Linux for now) every command is asked and
full-auto mode is off. A signed Rust helper (Landlock on Linux) comes when those platforms get one.

**No Rust yet.** Search uses the user's ripgrep when installed, with a TypeScript fallback; the agent
spends its time waiting on models and commands, so a native module would not be felt. Add one when
profiling shows a need (AGENTS.md).

**Checkpoints in a separate git folder** (`<userData>/snapshots/`, the project as its work tree): they
never touch the user's history, branches or index, and work in folders that aren't repositories.

**Only `AGENTS.md` is read as project instructions**, fresh at every message, and the agent's first
rule is to read and follow it before anything else (owner, 2026-11-25).

## 2026-11-25: NeuralGTR Desktop: updates, local models, Windows and Linux

- **Updates:** Electron's `autoUpdater` (Squirrel.Mac) against our own static JSON feed. The feed
  address is fixed at build time and must be https, so a running app can't be pointed elsewhere.
  `electron-updater` would add a dependency for features (Windows/Linux installers) that wait for a
  certificate anyway.
- **Local models:** the user's llama-server (Homebrew) on 127.0.0.1, files picked from disk or
  downloaded only from Hugging Face over https. A running model becomes one of the device's provider
  connections, so every feature works with it through the existing provider path.
- **Windows and Linux:** zips from the same Forge config; frameless windows with the system's buttons
  (`titleBarOverlay`). Installers and auto-update wait for a Windows code signing certificate. The
  DMG maker stays out while it depends on `appdmg`'s vulnerable packages.

## 2026-11-25: Repository laid out the way large projects are

- **Why:** the project may be open-sourced, and the flat layout had outgrown itself: 43 Python
  modules side by side, about 90 files in `web/src/lib`, 29 docs in one folder.
- **Python:** the package is split by job into `neuralgtr/modeling`, `training`, `synthetic`,
  `evals` and `serving` (with `config.py` and `cli.py` at the top), and `tests/` mirrors it, the
  way large model codebases group their code. `model.py` became `modeling/transformer.py` and
  `evals.py` became `evals/suites.py`, so that no module shares its package's name.
- **Web:** `web/src/lib` is grouped by feature (`chat/`, `models/`, `voice/`, `visuals/`,
  `desktop/`), the same split `lib/server/` already had. Small shared helpers stay at the top.
- **Big files are split by concern:** the accounts store is one module per part behind
  `store.ts` (so its callers keep one import), and `use-chat.ts` hands memories and the model list
  to `use-memories.ts` and `use-models.ts`. The only files still over 1,000 lines are the coding task
  banks in `neuralgtr/synthetic/` (`coding.py`, `code_bank.py`, `code_langs.py`): they are mostly task data,
  and moving it out waits until after the v8 run so its training data stays exactly the same.
- **Docs** are in topic folders (`docs/README.md`), and SearXNG's config moved into
  `deploy/searxng/` next to the other deployment files.
- **Community files** (CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, issue and PR templates,
  `.editorconfig`) are added now, so they are in place before any public release. Security reports
  go through GitHub's private vulnerability reporting, which needs turning on in the repository
  settings.
- **`requires-python` is now `>=3.12`.** Ruff already targeted 3.12 and the Modal images run 3.12,
  so 3.11 was never tested. Development stays on 3.15 (`.python-version`).

## 2026-11-25: NeuralGTR Code subagents start read-only

The `task` tool runs subagents in the page, on the session's model, with their own context
(docs/product/code.md#subagents).

- **Read-only first.** Several writers in one folder would overwrite each other's edits, and keeping
  them apart needs a worktree per subagent, which isn't built yet. Research and review already gain
  the most from a fresh context: the bulky tool output stays out of the main agent's window. Subagents
  that edit come with per-session worktrees.
- **Several at once.** All `task` calls in one reply run at the same time, so a broad question can
  be split into several.
- **Only offered tools run.** The loop now refuses any call to a tool the model wasn't offered. This
  is what keeps a subagent read-only, and it also closes a gap: in plan mode an invented `edit_file`
  call would otherwise have run, because edits weren't asked for outside **Ask first**.
- **Not trained into GTR yet.** The v8 coding-agent rows cover the file tools, not `task`, because
  `task` arrived while v8's data was being built. A later version trains it.

## 2026-11-25: NeuralGTR Code skills, slash commands and subfolder AGENTS.md

- **Subfolder `AGENTS.md` arrives in tool results, not by asking the model to look.** Telling the model
  to glob for `AGENTS.md` before working in a folder depended on it remembering to. Now the app adds
  every `AGENTS.md` between the root and a path the moment a tool touches it, once per session, so any
  model gets the folder's rules exactly when they matter, and the system prompt stays small.
- **Skills load on demand.** Only each skill's name and description go in the system prompt; the
  model calls `skill` to read the rest. This keeps the prompt short with many skills and works with
  standard tool calling. The format (a folder with `SKILL.md`, `name` and `description` front matter)
  and the `.agents/` folders match what other coding agents read, so a project's skills work across
  tools; `.neuralgtr/` and `~/.neuralgtr/` are ours.
- **Slash commands are text.** Each command becomes a prompt (or a mode switch), never a hidden code
  path, so they behave the same with every model. Custom commands are Markdown prompts with
  `$ARGUMENTS`.
- **Only the named folders are read.** Skills and commands come from those folders only, and a file
  whose real path leaves its folder is skipped, so a project can't use a skill to read files elsewhere.
- **Not trained into GTR yet.** The `skill` tool and the commands' prompts get GTR training rows in the
  next fine-tune after v8.

## 2026-11-25: Skills everywhere, managed in the app; Code in the chat shell; Code settings

- **Built-in commands are skills.** `/init`, `/review` and the other built-ins that send a prompt are now
  skills shipped with the app (`BUILT_IN_SKILLS`): the same list, menu and `skill` tool as project and user
  skills, replaceable by name and able to be turned off. Only the commands that act in the app (`/new`, the
  modes, importing and exporting skills) stay app commands. One concept is simpler to learn, and a team can
  change how `/review` works for their project without a code change.
- **Skills in chats too.** Chats get their own built-ins (summarize, translate, proofread, explain-simply,
  brainstorm) and your own skills: in NeuralGTR Desktop the same `~/.neuralgtr/skills` folders as Code, in a
  browser skills kept in browser storage (the browser can't read your home folder). Project skills stay in
  Code, since a chat has no project folder. It is a standard tool plus text, so it works with every model.
- **Import and export with our own zip code.** The desktop app has no runtime dependencies, and Node's zlib
  already has `deflateRaw`, `inflateRaw` and `crc32`, so a small reader and writer (no zip64, no
  encryption) is enough for skill folders and adds no supply-chain risk. Archives are checked before
  anything is written (no absolute paths or `..`, size and file caps, `SKILL.md` required), and paths come
  only from native dialogs in the main process, never from the page.
- **Code lives in the chat shell.** `/` and `/code` render the same `ChatApp`, so moving between them keeps
  the sidebar, its width, Account, Donate and Settings, and doesn't load a new page. In a browser the chat
  list stays in the sidebar (there are no projects there); in the desktop app Code's projects take its place.
- **Settings → Code.** Code's defaults are settings, as the owner asked that everything be customizable:
  the mode and computer access for new sessions, your own instructions for every project, step limits,
  subagents, web tools, checkpoints and subfolder instructions. The sandbox, project paths and the
  computer-access question are deliberately not settings; they stay fixed in the desktop app (AGENTS.md
  security rules).
- **Not trained into GTR yet.** The chat `skill` tool, the new built-ins and `/name` in chats get GTR
  training rows in the next fine-tune after v8.

## 2026-11-25: Five more open models on Modal

- **Why:** users should have real choice beyond GTR, without raising costs. Each model is its own
  scale-to-zero Modal app, so an unused model costs only its file in the volume (free up to 1 TiB);
  the bill follows chat time, not how many models are listed.
- **Which:** the strongest refusal-free builds that fit one 24 GB L4, from four families: Qwen3.6-35B-A3B
  (replaces Qwen3.5-35B-A3B: better on most of Qwen's published benchmarks, a big jump in coding, the
  same size), Qwen3.8-27B (best at vision and computer use: OSWorld-Verified 84.3 on its card, above
  the specialist GUI models that fit), Gemma 4 26B-A4B, Mistral Small 3.2 24B and gpt-oss-20b.
- **Left out:** GLM 5.3 Flash and DeepSeek V4.1 Flash (97-230 GB even at 2-bit), Gemma 4 31B (a
  tight fit and slow next to the 26B-A4B), Phi-4 14B (weaker than the rest), Llama 3.1 8B (old; its
  license needs "Built with Llama" shown). NVIDIA Nemotron 3.5 Lightning 30B-A3B is a candidate:
  OpenMDW-1.1 is permissive (use without restriction; keep the license and notices when
  redistributing; rights end if we sue over the model's patents or copyright).
- **Licenses:** all five are Apache-2.0 (docs/models/data.md); we serve them, we don't redistribute
  the weights.
- **Third-party APIs ruled out:** routing to a pay-per-token host would be cheaper for breadth, but
  docs/product/direction.md promises hosted models run on servers we control.
- **Same rules as before:** experimental group, warning before use, never the default, never called
  GTR; the hosted channel's `no-explicit` setting applies to them too.

## 2026-11-25: Hooks in NeuralGTR Code

- **Three events, exit code 2 means stop:** `before_tool`, `after_tool` and `turn_end`, the shape the leading
  coding agents use, so hooks written for them carry over with small changes. JSON on stdin plus a few
  `NEURALGTR_*` variables.
- **Same sandbox as the agent's commands:** a hook is a command, so it gets the Seatbelt profile, the command
  environment and the project's network setting. Hooks add no new power, only new moments to run.
- **Project hooks need approval of the exact file:** `.neuralgtr/hooks.json` comes from the repo (or the
  agent can write it), and running it silently would skip the permission mode. The main process asks in a
  native dialog and stores the file's hash; any change is asked about again.
- **Your hooks are saved from Settings:** `~/.neuralgtr/hooks.json` is written by the main process after it
  checks the list (`parseHooks`). The page can only save a list that passes those checks; the hooks still run
  sandboxed. Computer-access tools get no hooks: they are asked about every time anyway.
- **turn_end is bounded:** a hook that keeps exiting 2 sends the agent back at most 3 times per message.

## 2026-11-25: A terminal in NeuralGTR Code, over pipes

- **No pseudo-terminal for now:** node-pty is a native module that has to be rebuilt for every Electron version
  and signed with the app. A line-by-line shell over pipes covers what the terminal is for in a coding app
  (running scripts, tests, git, package installs, reading errors) with plain Node. Full-screen programs (vim,
  top, less) don't work; if users need them, node-pty plus a terminal emulator in the page is the next step.
- **How commands end:** bash reads the user's lines from a separate pipe (fd 3) and runs each with `eval`, then
  prints a marker with the exit code and folder. Stdin stays free for the running program, so a line typed while
  a command runs is its input, and the marker can't be eaten by a command that reads stdin. `trap : INT` lets
  Ctrl+C stop a command without ending the shell.
- **Same sandbox as the agent's commands:** the shell starts under `seatbeltProfile` with the command environment
  and the project's network setting, so the user's terminal can't be used to reach what the agent can't (and a
  command pasted from a README runs with the same limits). The user's own unsandboxed terminal is their system
  Terminal; computer access stays the only way for the agent to run outside the sandbox.
- **The agent reads, never types:** `read_terminal` is a read tool, so it needs no approval. Typing into the user's
  shell would bypass the per-command approval that `run_command` has.

## 2026-11-25: MCP servers in NeuralGTR Code

- **Our own client, not the SDK:** the official TypeScript SDK pulls in a web framework and schema libraries for
  the server side we don't use. A coding agent needs `initialize`, `tools/list` and `tools/call` over stdio and
  Streamable HTTP, about 350 lines (`desktop/src/code/mcp.ts`, tested against a real stdio server). Protocol
  `2025-06-18`. Resources, prompts and sampling can come later if a server we want needs them.
- **Local servers get their own sandbox profile:** a server usually needs the network (to fetch its package or
  call its API) and a package cache, which the agent's command profile doesn't allow by default. `mcpProfile`
  allows network and writes in the project, temp and cache folders only, and keeps the same private-folder read
  block as commands. The environment is the command environment plus the server's own `env`.
- **Remote servers are fetched from the main process without the server-side SSRF guard:** the guard protects
  our hosted server from users' URLs; here the user's own app connects to an address the user typed (or approved
  in `.mcp.json`), like a browser would. Limits kept anyway: `http(s)` only, no credentials in the URL, no
  redirects.
- **Secrets stay in the main process:** `env` and `headers` values are encrypted with the system keychain
  (`safeStorage`) and never returned to the page. Saving refuses secrets when the keychain isn't available.
- **Approval:** a project's `.mcp.json` starts servers only after the user approves that exact file (as for
  hooks). Tools that don't say they only read are asked about unless the session is in full auto, and plan mode
  and subagents get only read-only tools or none.


## 2026-11-25: Hosted open models are not "experimental"

- **What:** the open models NeuralGTR hosts next to GTR (Qwen, Gemma, Mistral, gpt-oss) lose the
  "Experimental" label, the warning before use and the reset to GTR on a new visit. They sit in the picker's
  **Hosted open models** section with a readable name, maker and one-line description.
- **Why (owner's decision):** they are models NeuralGTR offers, just not from the GTR family, so calling them
  experimental was wrong. Honesty stays: each keeps its own name, the section says they run on our servers,
  the Not fine-tuned tag is in the tooltip, and they are never told they are GTR.
- **Still:** GTR is the default when nothing was picked yet; research models keep their warning.

## 2026-11-25: Tool steps have their own rate limit

- **What:** a chat request whose last message is a tool result (the model going on with a reply; a Code turn
  makes one per tool call) no longer counts against **messages per minute**. It has its own limit,
  120 a minute per account or IP (`STEP_PER_MINUTE` in `web/src/lib/server/accounts/http.ts`). The
  replies-at-once and daily limits apply as before, and the agent waits out a 429 and retries
  (`rateLimitWait` in `web/src/lib/chat/api-client.ts`).
- **Why (owner's decision):** with 20 messages a minute, a Code turn of quick `sed` and edit steps hit
  "You're sending messages quickly" though the user had sent one message.
- **Risk:** a client can fake a tool message to get the step limit. It is still capped at 120 a minute,
  one-at-a-time streaming and the daily limit, so the looser limit costs little.

## 2026-11-25: Working rules borrowed from the owner's other projects

- **What:** `AGENTS.md` gets a **Working on a change** section (verify, don't assume; fix the general
  weakness, not the one case; changes fit in, never patched on; failure paths; never trust the client;
  tell the owner about secrets and env vars), a rule to `git grep` every renamed or removed name, a
  wider weekly check (README, docs index, roadmap, privacy promises, prices, prompts), and security
  rules for sensitive code, internal tools, shipped migrations and paid services.
- **Why (owner's decision):** the owner's other repositories had these rules and they had caught real
  problems there; NeuralGTR's file covered docs and CI well but not how to verify and shape a change.
- **Not taken:** exact Docker image pins (SearXNG still uses `:latest`; pinning needs its current tag
  picked first), per-language i18n rules, and the punctuation rules.

## 2026-11-25: The terminal version is NeuralGTR Code, run as ngtr

- **What:** the planned terminal version of the coding agent keeps the name **NeuralGTR Code** (the same
  product as in the desktop app, not a new brand), and its command is `ngtr` (owner's decision).
- **Why:** one name for one agent, wherever it runs. The command can't be `neuralgtr`, which is already the
  Python training and serving CLI; `ngtr` is short, follows from the name, and clashes with no common tool.

## 2026-11-25: One .neuralgtr folder for a project's Code files

- **What:** everything NeuralGTR Code reads from a project apart from `AGENTS.md` lives in `.neuralgtr/`
  (`skills/`, `commands/`, `hooks.json`, and now `mcp.json` and `AGENTS.local.md`), mirrored by `~/.neuralgtr/`
  for your own (docs/product/code.md#the-neuralgtr-folder). `.neuralgtr/mcp.json` is merged with the root
  `.mcp.json` and wins on a name; `AGENTS.local.md` holds your own instructions for one project, sent after
  `AGENTS.md`.
- **Why:** coding tools keep their project files in one dot folder (`.vscode/`, `.github/`), so a team can
  commit them together and the root stays tidy. The shared files (`AGENTS.md`, `.mcp.json`, `.agents/`) stay
  readable so a project doesn't need two copies.
- **Not taken:** a project `settings.json` with permission rules. A file that comes with the repo must never
  grant the app anything, so approvals, "Allow for this project" rules and sessions stay in the app's own
  storage. Files that make the app run something (`hooks.json`, `mcp.json`) stay approval-gated per exact text.
  A lone `.mcp.json` hashes as before, so its existing approvals still hold.

## 2026-11-25: Working rules for areas, lifecycles and tests

- **What:** area rules in `web/AGENTS.md` and `desktop/AGENTS.md`
  (each with a `CLAUDE.md` symlink), lifecycles as state machines (one union, a pure transition,
  attempt ids, every async path ends in a state), tests that protect a named contract through the real
  input format, validating once at the boundary, asking before speculative complexity (not for security
  boundaries), plain code, flags for risky work, experimental API parts, and the plain-HTTP rule.
- **Why (owner's decision):** these rules target bugs we have: double sends, stale results after switching chats, a UI stuck loading.
  The plain-HTTP rule found one: `createId()` called `crypto.randomUUID()`, which doesn't exist on a
  self-hosted app opened at a LAN address, so no chat could be made there. It now uses `uuid()` from
  `web/src/lib/secure-context.ts`, and the copy button uses `copyText()`.
- **Not taken:** commit and branch naming rules, framework-specific style rules, translation rules.
- **Later:** move the root file's Web and Desktop sections into the area files.

## 2026-11-25: One checkpoint format for chat summaries and Code compaction

- **What:** a long chat's running summary and a long Code session's compaction are the same structured
  checkpoint (objective, requirements, decisions, files and sources, done, open), built by one prompt in
  `web/src/lib/chat/checkpoint.ts`. Each pass updates the previous checkpoint instead of rewriting it.
- **Why:** free-form notes lost decisions and open items, and two formats would mean two things for GTR to
  learn. Leading coding agents keep a sectioned checkpoint for the same reason. The reader is forgiving
  (other heading styles, a reply with no sections kept as free-form notes), so models we didn't train still work.
- **Compaction trigger:** 15% of the window, at least 16K tokens, kept free (at most half of a small window),
  checked at the start of a step. It runs in the step for now; writing it in the background is on the roadmap.

## 2026-11-26: GTR hidden until v8, Qwen defaults, identity, image stand-ins, voice on device

- **GTR hidden for now (owner's decision).** The served gtr-1-9b-ft-chat (v6) isn't good enough to offer, so
  `GTR_HIDDEN` in `web/src/lib/models/model-choice.ts` drops `gtr-*` ids from the lists until v8 passes the gate.
  Chats default to Qwen3.6 35B and Code to Qwen3.8 27B (owner's choice), by id pattern so a new quant keeps it.
- **Model identity in the prompt, not the weights.** Like other agent apps, every chat and Code prompt starts
  with the model's real name, maker and where it runs (`lib/models/identity.ts`). It works for every model with no
  fine-tune, and an external model is never told it is GTR.
- **Image stand-ins only between our own models.** For a hosted model without vision, our strongest vision model
  describes the image. It is never done for the user's own providers or local models: the image would then go to
  a server the chat's model doesn't, which the user didn't choose.
- **Whisper in the browser.** Electron has no access to Chrome's speech service, so the recognizer always fails
  with "network" in the desktop app. Whisper base (MIT) runs on Transformers.js (Apache-2.0, 3.7.1, jsDelivr) in a
  Web Worker, model cached in OPFS like Kokoro. The audio stays on the device.
- **Citation numbers off by default.** Readers copy answers straight out; `[n]` markers and the unverified-figure
  warnings were noise for most. They are a setting now; sources are still listed with every searched reply.

## 2026-11-26: Model catalog from models.dev; summaries ahead; chat steering

- **models.dev for external models' facts.** Context windows, reply limits, prices and vision of external models
  come from models.dev's `api.json` instead of hand-written tables, which went stale with every release. It is an
  open database under the MIT license, free, with no key or rate limit for the one daily download. The request
  carries nothing about the user (it is the same file for everyone). A provider's own listing still wins for the
  window, and a custom endpoint never gets another host's price. `NEURALGTR_MODEL_CATALOG_URL` points at a mirror or
  turns it off. The connection presets (addresses, key pages) stay hand-written: the catalog has no adapter details.
- **Chat summaries written ahead.** Code already started its checkpoint before the limit; chats now do the same after
  each reply past 75% of the history budget, so the next message doesn't wait on a summary call. The cost is a summary
  that covers a few turns more than strictly needed; the turns it covers go as the summary.
- **Steering in chats only between tool rounds.** Search and deep research run inside one server request, which the
  page can't add to mid-way; that part stays on the roadmap. Shared chats keep the plain queue.

## 2026-11-26: Agent host decisions

The owner left the agent host's open questions to the project ([agent-host.md](../product/agent-host.md#decisions)):
- **Device keys in the host, in the OS keychain.** Background turns work with every model, and the keys still never
  leave the user's machine.
- **Turns outlive the window.** The app stays in the tray until running turns end; quitting from the tray stops them.
- **Scheduled chats run on our servers** (owner's decision), so they work with the computer off; there is no
  on-device option. Accounts only, stored encrypted like sync, capped per day, and the form says where it runs.
  The owner's reasoning: someone who sets up a schedule has chosen to have it run for them, so it needn't be kept off
  our machines. (The first version of this entry said desktop only; the owner changed it the same day.)

## 2026-11-26: Network on by default for Code's commands

Owner's decision. New Code projects start with **Network for commands** on, so package installs, downloads and
`git fetch` work without first finding the switch; projects added before keep their setting. The trade-off: a prompt
injection in repo content could now send the project's own files out over the network. The rest of the sandbox
is unchanged (no writes outside the project and temp, no reads of private folders or app secrets, keys stay in the
main process), so what could leave is the project, not the user's other data. The switch per project stays, in the
Inspector and the project menu, for code that should stay offline.

## 2026-11-26: Agent host in a utility process: esbuild, and This-device keys in the main process

Steps 2 and 3 of the [agent host](../product/agent-host.md), behind Settings → Code → **Run Code in the background**.
The host is bundled with **esbuild** (a new desktop dev dependency): one fast, widely used bundler that turns the
web app's TypeScript into a single Node file, without a second build of the web app. Turns need the user's
This-device connections without the window, so the window hands them to the main process, which keeps them
encrypted with the OS keychain (`safeStorage`, `code-providers.bin`) and passes them only to the host; without a
keychain they are kept in memory only. The host's tool calls go through the same handlers and checks as the
window's, limited to an allowlist (`HOST_CHANNELS` in `desktop/src/code/host.ts`), and it starts with an empty
environment like the web server.

## 2026-11-26: Agent host steps 4–6: the window, ngtr, automations, the wire

- **The background host is always on**, so Settings → Code → **Run Code in the background** is gone. It starts with
  the app, not with Code, so automations run from launch. When to keep running without a window is a small state
  machine (`desktop/src/lifecycle.ts`): on Windows and Linux the app quits when the last turn ends and no automation
  is on; macOS keeps its usual stay-open behaviour.
- **`ngtr` runs the host in its own process**, not through the desktop app. It works on a machine (or over SSH)
  without the app, and the tool code is shared rather than copied: the tool table and the hooks around a call moved
  from `host.ts` into `desktop/src/code/run-tool.ts`, used by the main process and by `local-calls.ts`. What needs
  the app's own approval dialogs fails closed in `ngtr`: computer access, MCP servers and a project's hooks are off,
  and **Always** approvals last for the run only. Model calls go to a NeuralGTR server as a guest; This-device
  connections stay in the app. `ngtr` keeps its own state folder, apart from the app's, so the two never write the
  same session files.
- **Code automations run on the user's computer** (they need the project's files) and use the user's own model
  connection, which may cost money per token. So they are capped: at least 15 minutes apart, 24 runs per automation
  and 100 in all per day, 50 automations, 60 steps a run. A run is skipped while another session runs in the same
  project, since there are no per-session worktrees yet. No one is there to answer, so only saved approvals apply and
  computer access is off.
- **The wire is one JSON message per line or frame**, with `subscribe` answered by the missed events (the host keeps
  2000) or a snapshot. `serveHost` takes an allowlist of commands, so a paired phone can be given fewer than the
  window. The paired phone's transport is left to the owner: a LAN connection needs the desktop app to serve the
  phone's page (an HTTPS page can't open a plain `ws://` LAN address), and a relay puts our server in the path,
  even if it only passes encrypted frames.

## 2026-11-26: Phones through a relay only, end-to-end encrypted

- **Relay only, no local-network mode.** An HTTPS page can't open a plain `ws://` LAN address, so a LAN mode needs
  the desktop app to serve the phone page with its own certificate, and it fails on mobile data or another network.
  A relay on a NeuralGTR server works everywhere; one transport is less to secure and test. Owner's call
  (2026-11-26). Details: [phone.md](../product/phone.md).
- **End to end, so the relay can't read it.** ECDH P-256 → HKDF-SHA256 → AES-GCM-256 with Web Crypto; the desktop's
  public key travels in the link's `#` fragment, which never reaches a server. The relay still sees metadata (room
  ids, frame sizes and times, IPs), and the docs say so instead of claiming more.
- **Server-sent events plus POSTs**, not a WebSocket: Next.js route handlers can stream but don't take WebSocket
  upgrades, and frames are small. Rooms live in the web process's memory, like shared-chat events, so it needs one
  web process.
- **Least access for phones**: steer, answer and stop only, enforced by the host's allowlist; watch-only sends nothing.
  Off on a server until `NEURALGTR_PHONE_RELAY=on`, with per-room and per-IP caps.
- **`uqr`** (MIT) draws the pairing QR code as SVG; it has no dependencies.

## 2026-11-26: No DRY penalty on our servers; identity answers add nothing

- **Why:** while probing the hosted families for per-family prompts, Qwen 3.6, Qwen 3.8 and Mistral Small
  misquoted their own name and id from the system prompt ("Qwen3.8 21B", "mistral-small-3.3-24b",
  "NeuralG") and Qwen 3.6 said it ran "on Alibaba Cloud's servers": 0 of 12 answers got name, id and app all
  right. The same prompts with `dry_multiplier: 0` copied the name and id exactly 9 of 9. DRY penalizes extending any sequence already in the context,
  the system prompt included, so it pushes every model away from text it should copy: its identity, memory,
  project names, the date, figures from sources, file text. The app had been turning it off case by case
  (grounded replies, canvas edits, Code steps); the plain chat was the case left.
- **What:** `scripts/serve/gguf.sh` defaults to `DRY=0` and `deploy/modal/gtr_gpu.py` no longer passes it.
  Loops are the app's loop guard's job (`lib/chat/loop-guard.ts`, every model and server). On GTR, three
  long-list and long-text prompts each looped no worse without DRY: one 20-line loop with it, one repeated
  item without. The per-request `dry_multiplier: 0` stays for servers that run with DRY on.
- **Identity wording:** the identity block now asks for the name and id exactly as given and nothing it
  doesn't say (no size, website or "my maker's servers"). With DRY off, Qwen 3.6 answered right 4 of 4
  with it and 3 of 4 without (once it fell back to its trained "developed by Alibaba Group's Tongyi Lab").
- **Per-family prompts:** none added. No slip in the probe (tables, charts, quizzes, choices, callouts,
  short answers, identity) was specific to one family once DRY was off; a bare callout marker from Mistral
  is already fixed by `quoteBareCallouts`. gpt-oss and Gemma weren't reachable (503 for over ten minutes),
  and external providers weren't probed. A family section gets added when a probe shows its own slip.
- **GTR** still makes up facts about itself and skips the visual formats; that is training (v8, F2 and E2).

## 2026-11-26: Per-session worktrees, and one extra write folder in the sandbox

- **What:** a Code session can work in its own git worktree (opt-in, **New session in a worktree**;
  `desktop/src/code/worktrees.ts`, docs/product/code.md#worktrees), on a branch `ngtr/session-…`, merged back
  from the session's header. Worktrees live in `~/NeuralGTR Code/.worktrees/`, not in the app's data folder:
  `Library/Application Support/NeuralGTR` is in `PRIVATE_HOME_PATHS`, so sandboxed commands couldn't read them there.
- **Sandbox, the written reason:** `seatbeltProfile` takes `write`, extra folders a command may write. A worktree's
  index, objects and refs live in the main repository's git folder, outside the worktree, so without it no git
  command, build hook or commit would work in a worktree session. A worktree session's commands may write that
  folder (`Project.gitCommonDir`, set only by the main process when it made the worktree, never by the page), which
  is the same access a session in the project itself has to its `.git`. Making or removing a worktree also writes
  its parent folder, for that one git call only. Nothing else is widened: no other folder, no network, and
  `PRIVATE_HOME_PATHS` stay unreadable.
- **Merges** are fast-forwards when the base hasn't moved (no commit to sign), else a merge commit; a conflict is
  undone at once, so the project's folder is never left half-merged. A merge commit can't be signed from the
  sandbox when the key is in `~/.ssh` or a keychain; the app says so and gives the command instead of turning
  signing off.
- **Shared per project:** saved approvals and approved hooks are the project's, so a worktree session doesn't ask
  again for what you already allowed there.
- **No flag:** it's opt-in per session and touches nothing for sessions that don't use it.

## 2026-11-26: The sandbox can be turned off per project

- **Why:** the owner wants every part of the app to be the user's choice ("maximum customizability"). The sandbox
  also blocks real work some users want, e.g. signing commits with a key in `~/.ssh` or pushing over SSH.
- **What:** a per-project switch (`Project.sandbox`, `sandboxed(p)` in `desktop/src/code/tools.ts`) covering the
  agent's commands, git, hooks, formatters and the Code terminal. On by default.
- **How it stays safe:** turning it off is asked in the main process's native dialog (`code:set-sandbox`, not in
  `HOST_CHANNELS`), so prompt injection or the page alone can't do it. With it off, the app falls back to the path
  it already had for systems without a sandbox: every command asked in every mode, no full auto, and automations
  can't run commands. The command environment stays trimmed. MCP servers keep their own sandbox (a separate
  choice, not changed here).
- **Changed the same day:** off by default, and the modes no longer ask for every command without it (next entry).


## 2026-11-26: Sandbox off by default; the modes work the same without it

- **Why:** the owner's decision ("by default made it off the sandbox mode"). With the sandbox on, signed commits,
  `git push` over SSH and tools that write outside the project fail in ways a new user doesn't expect. Asking
  before every command without the sandbox made **Auto-edit** and **Full auto** useless there, which the owner
  ran into right away.
- **What:** `Project.sandbox` is now `true` only when the user turned it on (`sandboxed(p)` in
  `desktop/src/code/tools.ts`); a project saved before this with the sandbox on (no field) is now off.
  `needsApproval` no longer looks at the sandbox: the mode and saved rules decide, the same as with it on, and
  **Full auto** is offered everywhere. `ngtr` takes `--sandbox`.
- **What it exposes:** in **Auto-edit** and **Full auto** without the sandbox, a prompt injection (a file, a web
  page, command output) can run any command as the user, with their keys and the network. **Ask first** stays the
  default mode, turning the sandbox off again is still confirmed in the native dialog, commands keep the trimmed
  environment, computer access still asks every call, and automations still never run commands without the
  sandbox (`blocked` in `web/src/lib/agent/host.ts`), since no one is watching them.

## 2026-11-26: Model-family notes, editing subagents and goal mode

- **Model-family notes:** a probe of the hosted gpt-oss, Gemma, Qwen and Mistral models (same prompts, a few
  samples each) found that most slips were shared: answers that opened with the model's name, quizzes written as
  question blocks, callouts with their marker repeated. Those are fixed in the shared prompt and forgiven by the
  parsers, so every model gets them. Only gpt-oss kept opening replies with its name and searching the web about
  itself after the shared fix, so it alone gets a note (`web/src/lib/models/family-prompts.ts`). A note is added
  only with a probe that shows it; it never replaces the shared prompt. External providers aren't probed yet.
- **Subagents that edit** always ask, in every mode, because one approval starts many unseen edits and commands.
  Each works in its own worktree and ends in a commit on its own branch (`finishTaskWorktree`), never in the
  user's checkout: the main agent or the user merges after reading the diff. The commit falls back to a
  placeholder identity (`code@neuralgtr.invalid`) only when git has none, and never signs (it runs unattended).
  Two new host channels (`code:task-worktree`, `code:task-worktree-done`) make and end these worktrees; the done
  channel only touches worktrees made for a task.
- **Goal mode** is capped at 10 turns and stops after 2 turns that changed nothing, so a goal can't run up a bill
  or loop. The check uses the session's own model (no second provider or key) and reads only the end of the work
  (about 24,000 characters). A failed check ends the goal as blocked rather than carrying on.

## 2026-11-26: Remote control of Code from the web app, with the user's choice of access and pairing

- **What:** the web app's **Code** section will drive the desktop app's Code sessions over the encrypted relay,
  with the full workspace, and later a cloud host the same way (roadmap, "Remote control from the web app").
- **Owner's decision:** both settings are the user's choice, per device. Access: **Full control**, **Answer and
  steer** or **Watch only**. Pairing: **through your account** (computers listed, first-time approval on the desktop)
  or **QR code** (no account).
- **Why:** remote control is the point of the feature, so the phone page's limit (no new work from a remote device)
  can't be the only option; users who want that limit keep it. Pairing by QR code keeps it working without an
  account (guests need no account, docs/product/direction.md).
- **What stays on the desktop whatever the setting:** computer access, turning the sandbox off, and approving a
  project's hooks or MCP files keep asking in the native dialog, so a stolen browser session can't remove the
  protections. Pairing stays end-to-end encrypted, so the relay can't read sessions.

## 2026-11-26: Desktop sign-in by device code; Code doesn't sync; remote calls checked on the computer

- **Sign-in:** NeuralGTR Desktop signs in to the account service with a device code checked in the browser (RFC 8628),
  not with a password typed into the app or a cookie handed to its local origin. The person approves on the service's
  own site, where passkeys and two-step already work, and the app asks once more which account it got, so a link sent
  by someone else can't quietly sign the app in to their account. The token stays in the main process (encrypted with
  the keychain), and only account routes are forwarded with it; the page never sees it.
- **Code doesn't sync** (owner, 2026-11-26): Code sessions and automations stay on the computer they run on. They hold
  project paths, tool output and file contents from that machine, and they only make sense next to its files.
  Using them from elsewhere is remote control, not sync.
- **Remote calls:** a full-control browser's context and calls are never trusted. The computer rebuilds the context
  from its own facts (project by id, its sandbox setting, its platform), forces computer access off, and checks each
  call against a read-only allowlist in both the agent host's process and the main process, so a bug in one layer
  doesn't open the other.
- **Account pairing later:** pairing by QR code or link shipped first because it needs no account; listing computers
  under an account and approving new browsers on the desktop followed the same day (next entry).

## 2026-11-26: Desktop sign-in by loopback redirect instead of a device code

- Replaces the device-code sign-in from earlier the same day. Comparing a code in the browser with the one in the app,
  then confirming the account in the app, was three steps where other desktop apps take one. The app now signs in the
  way native apps do with OAuth (RFC 8252 with PKCE, RFC 7636): it listens on `127.0.0.1`, the person chooses
  **Continue** on the service, and the browser hands a one-time code back to the app on the same computer.
- The code check and the in-app confirmation are gone because the threat they caught (a link someone else made and
  sent you) no longer works: approving sends the code to your own computer, and without the sender's verifier it's
  useless. The server builds the loopback address itself, so a link can't redirect anywhere else.
- `device_links` was replaced with a new migration rather than edited, since the earlier one was already committed.

## 2026-11-26: In Auto search, a model with tools decides when to search

- **Owner's decision.** In Auto mode a model that can call tools gets the `web_search` and `fetch_url` tools and
  searches by calling them, the way other assistants work, and the chat no longer runs its search planner before
  every reply (`leaveToModel`, `web/src/lib/search/decide.ts`). The planner cost a model call before the first
  word of most replies, and it decided without what the model learns while answering.
- **Except when the rules are sure.** A message the rules mark as needing the web ("latest", "today's", a recent
  year: `autoDecision` returns `search`) still gets a search before the reply, with no planner call. A probe on
  2026-11-26 (three current-events questions with the real date line and the web tools' prompt) showed the hosted
  open models answering from memory: the default chat model `qwen3.6-35b-a3b` called `web_search` on 0
  of 3, `qwen3.8-27b` and `gpt-oss-20b` on 1 of 3; all of them called it when asked outright, and none searched the
  control question. Owner: nothing may depend on our fine-tunes, since we host other models and users bring their
  own, so this fallback stays for every model.
- **Kept:** **Always** (the globe) and **Research** still search before the reply for every model, and Auto still
  does for a model that can't call tools. The app sends no tools to a model the model catalog lists with
  `tool_call: false`, which is what makes the server fall back to the planner.
- **GTR:** the v8 grounded rows teach the pre-search format (sources in front of the message), which Always,
  Research and the sure cases above still use; GTR's tool-calling rows (`apptools.py`) cover the rest of Auto.
  More `web_search`-first rows would make GTR better at deciding, never replace the fallback.

## 2026-11-26: Pairing through the account is a standing offer, approved on the computer

- **How:** a signed-in NeuralGTR Desktop with **Connect through your account** on keeps one pairing offer open on its
  service's relay (the same room and public key a QR code carries) and lists it in the account
  (`/api/account/computers`). A browser signed in to the same account reads it under **Code → Your computers** and joins
  as a scanned code would. The computer then asks in its own native dialog, with the access to give or **Don't
  allow**; nothing reaches the browser before that. Allowed or not, the offer is used up and a fresh one replaces it.
- **Why not a new protocol:** reusing the QR pairing keeps one channel, one relay and one set of host checks. Only how
  the offer travels changes, and the approval dialog covers what the QR's physical step used to: someone with the
  account's session (stolen or not) still can't get in without the person at the computer saying yes.
- **Trust, said plainly:** with a QR code the browser gets the computer's key straight from its screen. Through the
  account it gets the key from the service, so a malicious or compromised service could swap it. Both sides show the
  same six-digit code (from both public keys) to catch mix-ups, but a service that wanted to could grind a matching
  one; the docs call it a check, not a proof, and QR pairing stays for anyone who doesn't want to trust the service.
- **Off by default:** listing keeps a relay stream open on the service while the app runs, which keeps a hosted CPU
  container awake ([phone.md](../product/phone.md#running-a-relay)), so the person turns it on.
- **Each row belongs to the app's session** (`ON DELETE CASCADE`), so signing the app out removes the computer without
  a separate call that could fail; the app lists itself again after its session rotates.
- **Flag dropped:** with account pairing in, `NEURALGTR_REMOTE_CODE` and every check of it are gone; full control is
  offered in every build, and remote Code runs wherever the relay does.

## 2026-11-26: Sessions that work together

Code sessions in one project can now see each other, send each other messages and split a task: a lead starts
helper sessions and merges their branches ([desktop.md](../product/code.md#sessions-that-work-together)).

- **Helpers are whole sessions, not subagents.** You can open, steer, stop or answer a helper like any session, and
  it keeps its transcript. A `task` subagent stays the light option for research and small parallel edits.
- **Each helper gets its own worktree.** Helpers that share the lead's folder would need locks on every file, and a
  half-done part would sit in the lead's working tree. A worktree keeps each part apart until it is merged, and the
  merge reuses the worktree session's checks and conflict handling.
- **Files are held per turn, not claimed by hand.** A file a working session edited is held until its turn ends.
  Asking models to claim files first would be a step that any model can forget. Holding what was edited works
  with every model, and it also covers two sessions you started yourself in one folder.
- **Approvals:** `start_helper` is asked unless the session is in full auto (a helper edits only its own worktree,
  in the mode you chose). `merge_helper` is always asked, because it changes the lead's folder and commits on the
  helper's branch, the way `git_commit` is always asked. The desktop app makes and merges only worktrees flagged as
  helpers through the host (`code:helper-worktree`, `code:helper-merge`). A worktree session's merge stays a click
  in the window.
- **Caps:** 4 helpers working at once and 8 in all per lead. A team may start 24 turns on its own per message you
  send. A wait that would close a loop is refused. These keep two agents from running each other (and the model
  bill) without end.
- **Not in automations or `ngtr`:** an automation run has no one to approve a helper or a merge, and `ngtr` has no
  app to make worktrees.
- **Messages from other sessions are agent text,** shown and sent as notes, never as your messages. The prompt says
  your instructions win over them, because another session's text can carry what it read in a file.
- **Not probed on hosted models yet.** The cloud session that built this couldn't reach them. Probe Qwen, Gemma and
  Mistral with "split this into two helpers" before calling the feature done. Fix slips in the prompt or tool
  descriptions so the fix works for every model.

## 2026-11-26: Linux command sandbox is bubblewrap; packages for every processor

- **bubblewrap, not Landlock:** Landlock is a set of system calls a process applies to itself, so it needs native
  code (a helper to build, sign and ship per processor). bubblewrap is a small, audited program every major
  distribution packages (Flatpak runs on it), and it covers what Landlock alone doesn't: hiding private folders
  completely and a network namespace. The app runs it from fixed paths only (never `PATH`, which a project could
  change) and probes it once per launch, since some systems forbid the user namespaces it needs; then the sandbox
  shows as unavailable, as on Windows.
- **One policy, two sandboxes:** `SandboxPolicy` (write folders or anywhere, network, home) is the contract, and
  `seatbeltProfile` and `bwrapArgs` render it, so a rule changes in one place for both systems. The one difference
  that remains is written down: Linux without network has no loopback to this computer's servers.
- **Packaging:** Forge's own makers for Squirrel.Windows, `.deb` and `.rpm` (MIT), and `@reforged/maker-appimage`
  (ISC; Forge has no AppImage maker of its own). `npm audit` found nothing with them (2026-11-26). Flatpak, Snap
  and AUR wait: Flatpak's sandbox has to allow bubblewrap inside it, which needs a look of its own.
- **sharp left out of the desktop's web build:** it was the only native module in the bundled server, built for
  the building machine's processor only, which broke the other processor's app (and the universal Mac merge).
  Images in the desktop app are served unoptimized from this computer, where resizing them gains nothing.

## 2026-11-26: Windows command sandbox is a restricted token; Flatpak, Snap and AUR packages

- **A restricted, low-integrity token through a Rust helper:** Windows has no `sandbox-exec` or bubblewrap to run,
  and starting a process with a token of its own needs Win32 calls Node doesn't have, so `ngtr-sandbox.exe`
  (`desktop/native/sandbox-win`, Rust, `windows-sys` only) does it, as AGENTS.md wants Rust for security-boundary
  parts. The policy stays in `rules.ts` (`windowsSandboxArgs`), the third rendering of `SandboxPolicy`, so a rule
  still changes in one place. It is tested on a real Windows machine in CI (`tests/sandbox.rs`).
- **Not an AppContainer:** an AppContainer was built first, since it is the only way an unelevated program can take
  the network away from a process it starts. On a real Windows machine its processes can't open the `NUL` device (its
  permissions don't list app containers), and git and most command-line tools open it on start (`git --version`
  fails), so it can't run a coding agent's commands. The restricted token runs them (git, node, npm, python), at the
  cost of the network for the user's own token; turning it off runs the command as a sandbox account instead (next
  entry, "Network off on Windows through a sandbox account"). Windows' own TLS (Schannel) refuses a restricted token (even a
  write-restricted one, checked in CI), so git is pointed at its OpenSSL backend; Windows' `curl.exe` can't open
  `https://` addresses in the sandbox.
- **One SID per write folder:** each write folder gets a SID derived from its path (`sandbox_sid`, a hash, so it
  never needs storing) as an access entry and a restricting SID, and a low integrity label. A command carries only
  its own folders' SIDs, so it can't write another project's folder; the low integrity backstop means nothing that
  isn't labelled low can be written, whatever its other permissions say. The entries stay on the folders: removing
  them after every command would rewrite a project's permissions twice per command.
- **Reads are stricter than on macOS and Linux:** the restricting SIDs are Everyone, Users, RESTRICTED and the logon
  SID (what the system, Program Files, `NUL` and the desktop need), so a user's own folders, which list only the user,
  SYSTEM and Administrators, are unreadable unless granted: the tools on `PATH` and `~/.gitconfig` are granted
  instead, and the folders above a granted one get a look-only entry (git stats each one). Granting the whole home
  folder and denying the secrets would rewrite the permissions of every file in it.
- **No Windows sandbox for computer access:** its policy writes anywhere, which would mean labelling every folder on
  every drive. Those commands run as the user after the native dialog, as on Linux without bubblewrap; listed in
  docs/product/code.md#the-sandbox-on-windows.
- **Flatpak runs Code's programs on the host:** a coding agent needs the computer's compilers, package managers and
  git, which a Flatpak can't see, and bubblewrap can't start inside Flatpak's own sandbox. So the Flatpak has
  `--filesystem=host` and `--talk-name=org.freedesktop.Flatpak`, and every program the agent runs goes through
  `flatpak-spawn --host` (`host-command.ts`), with the host's bubblewrap as the sandbox. This is the approach code
  editors on Flathub take for terminals and tools.
- **Snap is classic:** strict confinement can't run the host's tools either. The Snap Store's classic-confinement
  review lists "AI agent/assistant that runs arbitrary user-directed code" and IDEs among the supported kinds
  (snapcraft.io, "Reviewing classic confinement snaps", read 2026-11-26): request it in the forum's store-requests
  category; a security review and publisher vetting follow.
- **AUR is `neuralgtr-bin`:** the repository is private, so the PKGBUILD repackages a release's prebuilt zip; it needs a
  public download of the zips before it can be published (the owner's step), and its checksums are filled at release
  (`updpkgsums`). The Arch wiki's nonfree packaging guidelines could not be fetched from here (an access check
  blocked it); read them before the first upload.
- **Flathub terms, flagged for the owner** (docs.flathub.org "Requirements", read 2026-11-26): permissions must be
  kept to a minimum, broad IDE-like development tools are "generally not well-suited" and accepted only from upstream,
  the app id's domain (`neuralgtr.com` for `com.neuralgtr.desktop`) must be verified, proprietary binaries come as
  `extra-data` unless upstream submits, and **manifests must not contain AI-generated or AI-assisted content, and AI
  tools must not open Flathub submissions**. So the manifest here builds the bundle the workflow ships, and a Flathub
  submission has to be written and sent by the owner. Until then the Flatpak is a downloadable bundle
  (`NeuralGTR.flatpak`).

## 2026-11-26: Network off on Windows through a sandbox account

- **Why an account:** an unelevated program can only take a process's network away in an AppContainer, which can't run
  git (previous entry). Windows Firewall can block one account's programs, so turning the network off runs the
  command as a hidden local account, `NeuralGTRSandbox`, with two block rules (outbound and inbound) keyed to that
  account. This needs an administrator once; the app asks in a native dialog the first time the switch is turned off,
  then Windows' own elevation prompt runs `ngtr-sandbox --setup`. It is the same feature as on macOS and Linux
  (loopback stays reachable), so the platform gap is closed rather than listed.
- **The rule matches the restricted processes:** the command still runs with a restricted, low-integrity copy of the
  account's token, and a firewall rule on the account SID alone might miss it, so the rule's `LocalUser` lists both the
  account SID and the sandbox's read SID (every sandboxed command carries it). CI checks that `curl.exe` and git can't
  reach the internet while a loopback server can.
- **Projects stay apart:** the account SID is granted the folders a command may use, but it is not a restricting SID,
  so a command still needs its own folder's SID to write there and one project's command can't write another's.
- **The password:** random (24 bytes), never shown, kept only in `%LOCALAPPDATA%\NeuralGTR\sandbox-account`
  encrypted with DPAPI for the user; the elevated half hands it back through a file in the same folder that is
  deleted at once. Starting a process as the account (`CreateProcessWithLogonW`) needs it each time.
- **Fails closed:** with Windows Firewall off the rules do nothing, so offline commands are refused, not run with the
  network. Until the setup is done the app's own git calls keep the network, as before. `--remove` deletes the
  account, its profile and the rules.

## 2026-11-26: Spending limits, managed policy, plugins, diagnostics after edits, the Windows sandbox

- **Spending limits are checked in the page, from the usage it already keeps.** The user's own keys are theirs, and
  the cost per reply is already kept with each message, so the limit needs no server state: the page sums it and
  doesn't send a request past it. It guards the user's own money against a loop, not an attacker; the bill is the
  provider's. Helper calls and unpriced replies don't count, so a limit never blocks the app's own models.
- **Managed policy is a file in an admin-only folder, read by the main process.** That is how other desktop apps
  take policy (no server or account needed, works offline, the usual tools can deploy it). The page only shows it;
  the main process, the agent host and the bundled server each enforce their part. A broken file turns tools and
  external providers off rather than being ignored, since an ignored policy is a silent hole.
- **Plugins run in QuickJS, not as commands.** Hooks already cover "run a program"; plugins are for logic that
  should be safe to share: no files, network or processes, a CPU and memory budget, typed answers. A plugin can
  only block a call or add notes, never change arguments or approve, so a bad one makes the agent more careful,
  not less. Themes and slots are data (checked colors, plain text and Markdown), never HTML or CSS, so a theme
  can't run script or load from another site. Every plugin, yours too, is approved by hash like project hooks.
- **Diagnostics come from the project's own language servers,** found like the formatters (project copy first)
  and never installed by the app. One server per project and language is kept warm, since starting one per edit
  is too slow; it runs like the agent's commands and in the sandbox when that is on. A failing server never fails
  an edit.
- **The Windows sandbox:** an AppContainer launcher landed here first and was replaced the same day by the
  restricted token ("Windows command sandbox is a restricted token" above): its processes can't open `NUL`, so git
  and most command-line tools fail on start.

## 2026-11-26: DRY off on the Modal servers

- **What was wrong:** the hosted Qwen3.6 35B misquoted its own name and model id and sometimes cut a secret word
  from the system prompt short (`PELICAN-42` → `PELICAN`). Its chat template is the stock Qwen3.6 one and renders
  the system prompt correctly (checked with `/apply-template`). The cause was sampling: `deploy/modal/gtr_gpu.py`
  said DRY was off but never passed `--dry-multiplier`, and current `llama-server` builds default it to 0.8.
  DRY penalizes extending any sequence already in the context, so it pushed the model off exactly the text it
  had to copy. Without `--temp` the server also sampled at 1.0, above Qwen's 0.7 for non-thinking chat.
- **Probe** (8 samples each; the app's identity block, a German-only instruction, a secret word):

  | Settings | Identity | Secret word | Language |
  | --- | --- | --- | --- |
  | As deployed (DRY 0.8, temp 1.0) | 0/8 | 6/8 | 8/8 |
  | DRY off | 5/8 | 8/8 | 8/8 |
  | DRY off, temp 0.7 (per request) | 8/8 | 8/8 | 8/8 |
  | Redeployed with the fix | 7/8 (named itself right, left out the id) | 8/8 | 8/8 |

- **Fix:** `gtr_gpu.py` passes `--dry-multiplier $DRY` (default 0, as `scripts/serve/gguf.sh` already did) and
  Qwen's default `SAMPLING` gains `--temp 0.7`; `gguf.sh` gets `--temp ${TEMP:-0.7}` too. Every Modal model had
  DRY on; all six apps were redeployed with the fix on 2026-11-26, and each server's `/props` showed
  `dry_multiplier` 0 with its row's sampling. Models with their own `SAMPLING` keep their
  makers' temperatures. The app's grounded replies, edits and Code steps already sent `dry_multiplier: 0`, which
  is why those paths didn't show it.

## 2026-11-26: Longer contexts, video and effort on the hosted models

- **Contexts:** every hosted model now serves the longest context that fits one L4 with its vision file, measured
  on a real L4 with a 20K-token prompt rather than worked out on paper. GTR, Qwen3.6 35B and gpt-oss already had
  their full trained context. Qwen3.8 27B went from 64K to 131K (21.1 GB of 23 GB used), Gemma 4 from 32K to 131K,
  and Mistral Small 3.2 from 32K to 64K per chat (19.9 GB). Gemma fit 262K for text (22.1 GB) but ran out of memory
  encoding a 2-minute video with 0.9 GB left, so it stays at 131K. Mistral at 80K was not probed, so it stays at the
  measured 64K. Pools equal the per-chat context on these three, so one long chat can take all of it.
- **Video:** llama-server takes OpenAI-style `video_url` parts on any model with a vision file, but only Qwen3.8
  and Gemma 4 are offered video (`+video` in `NEURALGTR_API_URLS`). Mistral's video tokens cost about 4,200 a
  second at 4 fps and it has the smallest context. `VIDEO_FPS=1` (llama-server's default is 4) keeps a 2-minute
  1080p clip at about 12K tokens on Qwen3.8 and 58K on Gemma. Both described a test clip correctly. A clip is capped
  at 2 minutes and 16 MB, and a request carries at most 16 MB of video (the newest first; older ones become a note).
  Videos are refused before upload on models without the tag and again on the server (`noVideo` in
  `lib/server/models.ts`), with "Pick a model marked Video in the model picker". The user's own providers and
  local models don't get video yet. The OpenAI format has no standard video part, and each provider's is
  different. No stand-in is made for models that can't watch (unlike images): a description of a video by another
  model loses too much, so the user is sent to a model that can.
- **Request size:** the proxy (`src/proxy.ts`) buffers bodies up to `experimental.proxyClientMaxBodySize`, 10 MB
  by default, and silently cuts the rest, so a chat with a 16 MB video arrived as broken JSON. It is now 32 MB
  (`web/next.config.ts`): one clip plus images and text with room to spare. It is only the proxy's buffer: routes
  that store what they get (sync, sharing, the phone relay, transcription) keep their own smaller limits.
- **Effort:** reasoning effort is offered only where the model's chat template takes it: Qwen3.8 (low, medium,
  xhigh; only while Think is on) and gpt-oss (low, medium, high). llama-server answers 400 for a level the
  template doesn't know, so the server drops any other level before sending (`effortLevels` in
  `lib/models/model-strengths.ts`). GTR, Qwen3.6 and Gemma only switch thinking on or off, and Mistral has neither,
  so they get no effort list. External models keep the full list their providers take.

## 2026-11-26: A usage allowance in model time, real client addresses, a chat window cap

- **Model time, not messages or tokens.** What a hosted reply costs us is the time it holds a GPU reply slot. A
  message count treats "hi" and a 60K-token document chat the same; a token count misses that reading a cached
  prompt is free and that a dense 27B model is slower than a 3B-active MoE. llama-server already reports
  `timings` (prompt and reply milliseconds) with each reply, so the allowance charges those, and cached prompt
  tokens are free. Without timings it estimates from tokens at an L4's rough speed. Under a full batch a reply's
  own timing runs up to about 1.5 times longer; we accept that, since that is when GPU time is scarce.
- **A 5-hour and a weekly window,** as the large chat products and coding tools limit their plans: the short
  window stops bursts and frees up the same day, the week holds a steady heavy user to a fair share. Defaults
  30 and 120 minutes, which no ordinary chatter reaches. Rolling windows over 10-minute buckets, so the reset
  time shown is exact to ten minutes, rather than a fixed daily reset that invites a midnight rush.
- **Guests** get 5 minutes per 5 hours per network, kept only as a keyed hash so no guest address is stored
  (direction.md's promises). A **site-wide monthly cap** (off until the owner sets it) keeps the app inside the
  hosting budget with a plain message instead of failing when Modal's workspace budget stops the GPU; guests
  stop at 80% so accounts keep the rest.
- **Own-key models are never metered:** their key pays, and bring-your-own-model is the point of the app.
- **X-Forwarded-For:** the gate took the header's first entry, which the visitor writes, so every per-IP limit
  (guests, sign-in, sign-up, reset) could be stepped around with a made-up header. It now takes the entry the
  proxy added (`NEURALGTR_PROXY_HOPS`, default 1), and IPv6 counts by its /64.
- **Rate-limit headers:** the IETF `RateLimit-Policy` / `RateLimit` fields, in seconds of model time, so clients
  can show what's left. The allowance's 429 has no `rateLimit` flag: its wait is hours, so the app shows the
  message instead of retrying.
- **Versioning:** `/v1` on the model server was already OpenAI-style. The web app's `/api/*` stays unversioned
  (the page ships with it), but the desktop app and `ngtr` call it long after a deploy, so the server can now
  refuse versions too old for it with a 426 that says how to update (`NEURALGTR_MIN_CLIENT`), rather than add
  `/api/v1` paths for two clients we ship ourselves.
- **Chat window 64K on hosted models, Code the whole window.** Chats past 64K are summarized as before; a capped
  chat keeps the KV pool for more chats at once, and re-reading a chat on a cache miss costs at most 64K tokens.
  Code tasks read many files and need the room. Own-key models keep their whole window. The cap is the page's
  history budget; the server-side guard is the allowance, which charges a long prompt what it costs.
- **Prompt cache memory on the GPU:** the GPU container now reserves 14 GiB (`MEMORY`) for a 12 GiB llama-server RAM
  prompt cache (`CACHE_RAM`, up from its 8 GiB default) instead of Modal's 128 MiB default request, so a chat that
  comes back after its slot was taken skips re-reading its prefix, which the allowance doesn't charge. About $0.11
  per awake hour (12% on an L4). No hard memory limit, since an OOM kill would end replies mid-stream;
  `--cache-ram` is the cap. Kept only if the load test shows enough cache hits.
- **Not done:** the helper routes (titles, memory, summaries, search plans) aren't charged: they are small and
  have their own per-minute cap. The load test (`scripts/serve/loadtest.py`) needs the GPU key and spends credits,
  so it is the owner's to run.


## 2026-11-26: Browser extension and more plugin hook points

- **An extension in the user's own Chrome, not another browser we run.** Code already has a browser of its own for
  the dev server (`browser_*`); what users asked for is acting in *their* browser, signed in. opencode's browser
  plugin is a browser pane inside its desktop app driven over CDP, which can't reach the user's sessions, so we took
  the tool shapes (tabs by id, snapshot with refs, find, console, network) and built the reach differently: an MV3
  extension using `chrome.debugger`. Its tools are `user_browser_*`, so the two sets never clash.
- **The extension decides.** Approvals per site happen in the extension's own window, not in the app or the page, so
  neither a page the model reads nor a compromised app page can approve its own calls. Code's permission mode
  doesn't ask again (it would be a second prompt for the same thing), and Plan mode gets only the reading tools.
  NeuralGTR's own origins are refused, so the agent can't steer the app that drives it.
- **Loopback WebSocket with a mutual HMAC proof, not native messaging.** Native messaging needs a host manifest
  installed per browser and per OS, which ngtr from npm can't do cleanly. The app listens on 127.0.0.1; the Origin
  check keeps web pages out and the proof (an 8-character code once, then a saved token, never sent) keeps out a
  local program squatting the port. Fixed ports (47391 desktop, 47392–47399 ngtr) so the extension can find them.
- **Chats in a browser connect through a content-script bridge** added only to origins the user connected from the
  popup (a user gesture plus Chrome's host permission prompt). The `<meta name="neuralgtr">` marker only decides
  whether the popup offers Connect; any site could copy it, so the popup says to connect only where you use NeuralGTR.
- **Plugin hooks only make the agent more careful.** `permission` can deny or add a note but has no allow;
  `modelRequest` sets only temperature, top_p and max_tokens within ranges; `sessionStart` adds context. ngtr runs
  the same hooks with its own approvals, since its state folder is separate from the app's.

## 2026-11-26: Extension sign-in, its side-panel chat, and the ngtr redesign

- **The extension's session is bearer-only.** The extension signs in through the same device link as the desktop app
  (PKCE, a one-time code that lasts 2 minutes), but `chrome.identity` sends the code to the extension's own
  `https://<id>.chromiumapp.org/callback` address, so another site or extension can't catch it. The session it gets
  (`EXTENSION_METHOD`) counts only as an `Authorization: Bearer` header, and only on the chat and model routes,
  `/api/auth/session` and sign-out: never as a cookie and never for account settings, keys, sharing or admin. An
  extension page can reach the server without CORS once you grant its origin, so a cookie session there would let any
  bug in the extension act as the whole account; a narrow bearer token can only chat.
- **With accounts on, the side panel needs sign-in.** A guest request from the extension's origin fails the origin
  check like any other site's, and we don't widen that check for one client. With accounts off (a self-hosted server)
  it chats as a guest.
- **The side panel's chats stay in the extension** (its local storage, the last 30), not in the account's chat
  history: it's a quick helper beside a page, and keeping it local avoids a sync path for content that mostly comes
  from the pages you visit. Sync can come later if it's wanted.
- **The server is set at build time** (`NEURALGTR_EXTENSION_SERVER`, default `http://localhost:3000`) and can be
  changed in the panel; the server's own origin joins the pages the extension never acts on.
- **Shared code instead of copies:** the extension reuses the web app's SSE reader (moved to
  `web/src/lib/chat/sse.ts`), the browser tools and prompt, the identity block, the model choice and tool-call repair.
  The message formatting the agent loop needs moved to `web/src/lib/chat/attachment-content.ts`, so `ngtr` no longer
  bundles the PDF reader (that was the `import.meta` warning).
- **ngtr's look is drawn with background colour, not box lines:** panels padded to the full width on a background a
  step off the terminal's, a coloured bar on the left, and diffs on green and red. Box-drawing frames looked busy and
  broke at narrow widths. The palette is ours, in 24-bit with a 256-colour fallback; the theme follows the terminal's
  background (OSC 11) because macOS Terminal starts light, with `NGTR_THEME` to override. opencode's TUI was read as a
  reference only.

## 2026-11-27: The extension acts without asking, shows where it works; its button opens the side panel; the signed-in server connects itself

- **Acting doesn't ask by default either** (owner, 2026-11-27, later the same day): "the point people download it for is
  to control". The per-site question is now opt-in on the settings page (**Ask before acting on a new site**, and
  **Ask before every action**). What still guards it: only tabs in NeuralGTR's group, the block list, the hard refusals
  (browser pages, NeuralGTR's own pages, the stores, addresses with credentials), Pause and Chrome's debugging bar, the
  prompt's rule to check with the user before real-world effects, and the visible glow and cursor on the tab it works
  in. The cost, stated plainly: a page's hidden instructions can now lead the model to act on another site without a
  prompt in between; the opt-in questions are there for people who want that line back.
- **Looking never asks** (owner, 2026-11-27). Reading a tab's text, a snapshot, a screenshot, find, wait, the console
  and the network list (`READING_USER_BROWSER_TOOLS`, the set Code's Plan mode allows) skip the per-site question,
  even with either opt-in question on. Asking to read a page you are looking at, in an extension made to read pages, was a prompt
  with no protection in it: the tools only reach tabs in NeuralGTR's own group (shared by you, or opened after an OK),
  and looking changes nothing. The block list and the refusals (browser pages, NeuralGTR's own
  pages, the stores) still apply to reading.
- **The toolbar button opens the side panel** (`openPanelOnActionClick`); the popup is gone. Its parts moved to the
  panel's **More** menu (pause) and a settings page in a tab (sites, block list, connected apps, pairing codes).
  `activeTab` is no longer requested.
- **The signed-in server's pages connect by themselves.** Chats on the owner's own NeuralGTR said they couldn't use the
  browser because the page had never been connected by hand, though the extension was signed in to that same server.
  The server you sign in to is the NeuralGTR you chose, and Chrome already gave the extension access to it, so its pages
  get the bridge automatically (open tabs too); a manual Connect step guarded nothing extra. Other origins are never
  connected this way. Separately, a chat without the extension now has a prompt line saying how to connect it, so any
  model answers "connect the extension like this" rather than "I can't".

## 2026-11-27: Time on the newest message, jittered retries, search backends on the user's key

- **The minute-level time left the chat system prompt.** It changed every minute, so a provider's prompt cache could
  never reuse a chat's system prompt or its earlier turns. The date (it changes once a day) stays in the system prompt;
  the time is a short note on the newest message only. Earlier turns are sent as they were, so the whole history up to
  the new message is a cache hit. Training rows and evals follow the format through the app-prompts bridge.
- **Equal jitter on retries** (half the backoff fixed, half random) and up to 10% more on `Retry-After`: a server that
  drops many clients at once doesn't get them all back in the same second. A wait is never shorter than the server asked.
- **A cut-off reply is followed, not restarted:** background replies already run on the server, so the browser asks to
  follow from the byte where the connection dropped. This works with every provider, since nothing is asked of the
  model; restarting is kept only for requests without a reply id (Code's steps).
- **Session search uses SQLite FTS5 through `node:sqlite`,** Node's built-in module (no native dependency to build for
  Electron, the Flatpak or npm), available in Electron 45 and Node 22.13+. The index is a cache beside the session files,
  so a broken or missing one only falls back to the in-memory search.
- **Search backends on the user's key are kept in the browser,** the same way as device provider keys, rather than in
  the account: it needs no new server storage or migration, keeps the key off our disks, and works for guests and in
  the desktop app. Their calls aren't recorded on the System page (it records only our own servers), and a per-key cap
  of 40 searches a minute stops a loop from running up the user's bill. Prices are in docs/product/search.md#search-backends.


## 2026-11-27: Image and video generation on the user's own provider; attention; artifacts in Code

- **Media goes through the user's own providers only** (OpenAI, xAI, Google Gemini), never a service we pay for:
  it needs no new account, no new secret and no price we set, and it fits bring-your-own-model. OpenAI offers
  pictures only, since it shut down its video API (Sora) on 2026-09-24. Prices and the caps (50 pictures and 10
  videos a day, 8 seconds a video, about $10.65 on the worst day) are in docs/product/web.md#image-and-video-generation.
- **The server makes the calls** (`api/media`), not the browser: the key may be kept in the account, the SSRF guard
  applies, and the daily cap holds even if a page or the agent host is changed. The count is in memory: it guards
  against a looping model, and the provider bills the user's own key either way.
- **A chat keeps the file in the browser** (IndexedDB), not in the saved chat: saved chats live in localStorage, which
  holds a few MB in all. So the tools aren't offered in private chats (the file would outlive the chat) or shared ones
  (the others would spend the owner's key).
- **Attention** (a sound and a notification when Code needs an answer or finishes) uses the system's notifications in
  the desktop app and the browser, and BEL plus OSC 9 in `ngtr`, announced only when you aren't looking (focus
  reporting) or, where that can't be known, for questions and turns over a minute.
- **Artifacts in Code are files in the project shown as a card**, not content the model streams: the file stays where
  the user can edit and commit it, and the card keeps a copy so it still opens after the file changes.

## 2026-11-27: The Code terminal moves to a Rust terminal service

The Code terminal was bash over two FIFOs and a log file: no pseudo-terminal, so no full-screen programs, and no
Windows version. It now runs in `ngtr-terminal` (`desktop/native/terminal`), a small Rust program that ships with the
app and owns every project's terminal.

- **A separate process, not node-pty:** node-pty is a native module rebuilt for every Electron version and signed with
  the app, and its terminals die with the process that holds them. A service of its own keeps the terminals through an
  app restart or update (what the FIFO terminal did), and `ngtr` can reach the same terminals.
- **Rust**, as for the Windows sandbox: one small static binary per platform (about 0.7 MB), no runtime. Crates:
  `portable-pty` (PTY on macOS and Linux, ConPTY on Windows; MIT), `vt100` (the screen, for full-screen programs and
  for the app after a restart; MIT), `interprocess` (Unix socket / named pipe; MIT or Apache-2.0), `serde_json`,
  `getrandom`.
- **Access:** the socket is in a folder only the user can open (a named pipe on Windows), and a client must say hello
  with a 32-byte token from a file readable only by the user, so another account on the computer can't type into a
  terminal. The service clears the environment and gives each shell only the command environment the app built;
  the sandbox wraps the shell exactly as before.
- **Its lifetime:** started by the app on first use, detached; it ends itself a minute after the last terminal and
  client are gone. A request line is capped at 1 MB, and a client that falls 4,096 events behind loses the follow of
  that output rather than slowing the terminal.
- **Fallback:** without the binary (a build from source before `npm run terminal`) macOS and Linux keep the FIFO
  terminal; Windows says the build has no terminal service.


## 2026-11-27: Our own shell parser for permission rules

Command rules were matched by splitting the line on `;`, `&&`, `|` and `$(` with a regex. That missed `bash -c '…'`,
`sudo`, `/usr/bin/git`, quoted operators and `$X` in a command's name, and an allow rule could only cover one simple
command. Command rules are now judged by a parser (`web/src/lib/agent/shell-parse.ts`).

- **Our own, not a library:** the shell-parsing packages on npm (`shell-quote`, `bash-parser`, `mvdan/sh` compiled to
  JS or WASM) each cover one dialect, and none fail closed: they guess at what they can't read. We need Bash/Zsh,
  cmd.exe (what agent commands run in on Windows) and PowerShell, and one answer for "can't read this for sure". The
  parser only has to find the commands in a line, not run them, so it is one file of about 900 lines with no dependencies.
- **Fails closed:** what it can't follow (`eval`, `case`, functions, encoded PowerShell, unclosed quotes, heredocs
  that run commands) is "unreadable": no allow rule covers it, and any deny command rule in force refuses it. A part
  known only at run time counts as anything for deny rules. This can refuse a harmless line when a team has deny
  rules; the agent is told to run it as plain commands, which always works.
- **One file, two copies:** the desktop main process re-checks the team's rules and can't import the web app's code,
  so `desktop/src/shell-parse.ts` is a byte-for-byte copy, and a desktop test fails when the two differ. (Replaced
  2026-12-07: the main process is bundled and imports the parser; see "The desktop main process is bundled".)

## 2026-11-28: Corporate networks through Node's own proxy support and undici

- **Settings in one file, `~/.neuralgtr/network.json`, plus `NEURALGTR_*` variables** (docs/operations/corporate-networks.md),
  read by the desktop app and `ngtr`. The desktop app hands them to the bundled server and the agent host as
  variables, so every Node process applies the same thing; never from a project's folder, so a repo can't route the
  app's traffic.
- **`http.setGlobalProxyFromEnv` and `tls.setDefaultCACertificates`** (Node 24+) cover `http`/`https` requests and
  the trusted authorities. Node's built-in `fetch` (which our provider, MCP and search code uses) takes a client
  certificate and a proxy only from undici's global dispatcher, so **`undici` is a dependency** of the web app and the
  desktop app: `setGlobalDispatcher(new EnvHttpProxyAgent({..., connect, requestTls}))`. Checked in Node 26 and in
  Electron 45's Node 24 against a real mutual-TLS server and a `CONNECT` proxy (corporate.test.ts).
- **SOCKS is refused, not ignored**, so a setting can never quietly send traffic around the proxy.
- **"system" in the desktop app asks Chromium** (`session.resolveProxy`) for the internet proxy, since Node doesn't
  read OS settings or PAC files; per-host PAC choices are followed only by the window.
- The main process keeps its own copy of the parsing rules (it can't import web code); `desktop/src/network.test.ts`
  holds both copies to one table.

## 2026-11-28: The account's providers reach the desktop app through the service

Providers connected to the account didn't show in NeuralGTR Desktop: the bundled server has no account, and the keys
are encrypted on the service and never returned. We considered sending the keys to the app (simple, but it breaks the
"never returned after saving" rule for keys and puts them on every signed-in computer) and chose to relay instead: the
desktop server sends the request it would have made to the service (`POST /api/providers/relay`, through a loopback
listener in the main process that adds the session), and the service makes it with the key and streams the reply
back. The cost is a hop through the service for those providers only, and they need the service to be up; GTR, local
models and keys kept on the computer don't. At the owner's request (2026-11-28) each thing that uses the account in
the app (the providers, sync, scheduled chats, shared chats) is a switch in Settings → Your data, on by default and
enforced in the main process, so someone who wants nothing of a kind to go through our servers can turn it off
([desktop.md](../product/desktop.md#what-goes-through-your-account)).

## 2026-11-28: The macOS terminal service runs as a helper app of its own

- **Problem:** after the app was rebuilt or moved, the Dock showed a second NeuralGTR tile marked "running in
  background" that wouldn't open. The terminal service (`ngtr-terminal`) outlives the app on purpose, and macOS counts
  a program an app starts as part of that app (its coalition) even after the app quits. Clicking the tile launched
  the old copy, which handed over to the running app (one instance at a time) and quit.
- **Tried and dropped:** starting the service with responsibility disclaimed, as browsers do for their helpers, still
  left it in the app's coalition. A launchd job (`launchctl bootstrap`) left that coalition, but macOS recorded the
  job as loaded by the app (`loadedJobs`) and kept the tile anyway, even with `launchctl` run disclaimed.
- **Chosen:** a background-only app bundle (`LSBackgroundOnly`), **NeuralGTR Terminal**, holding a copy of the
  service and started with `open`. LaunchServices then runs it as an app of its own, with no Dock tile and no tie to
  any copy of NeuralGTR. It is made at run time beside the service's folder (`terminal-service.ts`, `macHelper`)
  rather than packaged, so dev runs and every package behave the same and the app's signing is unchanged. Checked
  with an Electron app launched through LaunchServices: the old way leaves `exited-with-subordinates`, the helper
  leaves nothing.
- **And one service per build:** the service records the build that started it (`--build`, a hash of the program).
  A different build asks it to `quit`, which it refuses while a terminal is open, so an update never cuts off a
  running shell; services from before `quit` existed are ended only when they have no live terminal.

## 2026-11-28: Screen control: Electron for the screen, a Rust helper for input

Screen control ([desktop.md](../product/code.md#screen-control)) lets chats and Code use the computer's apps.

- **Screenshots, the glow, the cursor and the bar stay in Electron:** `desktopCapturer` (as `take_screenshot`
  already does) and two small windows that are transparent, ignore the mouse (the glow) or only catch their own links
  (the bar), are content-protected and run with no Node, no navigation and no permissions. No native code is needed
  for them.
- **Input goes through `ngtr-input`** (`desktop/native/input`), a small Rust program per platform, like the terminal
  service and the Windows sandbox. Electron can't send input to other apps. A native Node module (nut.js, robotjs)
  would be rebuilt for every Electron version and run inside the main process. A separate program speaks JSON lines,
  starts with an empty environment and refuses the app's own windows. It also checks right before it posts that the
  app under the point is still the one the user approved, which closes the gap between asking and clicking. Crates:
  `core-graphics`, `core-foundation` and `objc2` on macOS (CGEvent, the Accessibility hit test, `NSWorkspace`);
  `windows-sys` on Windows (`SendInput`, `EnumWindows`); `x11rb` with XTest on X11; `zbus` for Wayland's
  RemoteDesktop portal. All MIT or Apache-2.0.
- **`zbus` is held at 5:** zbus 6 dropped the blocking API and the `async-io` feature that the helper uses with no
  async runtime. Move to 6 when the helper is reworked around its new API.
- **Wayland asks about every action:** the portal can post input but no program can learn which app is under a point
  or has the keyboard. Per-app approval and refusing terminals and password managers by name can't work there, so
  each click, scroll, key and typing gets its own native question rather than being allowed blindly.
- **Approvals last one screen-control session:** Stop, Esc or 2 minutes without a call forget them. Password managers
  and the system's credential prompts are refused, terminals and system settings are read-only, and there is no
  "always allow".
- **Behind `NEURALGTR_SCREEN_CONTROL`** (off by default) until it has been used on each platform.

**Update, same day (owner):** asking the model to use the screen is the go-ahead, so the start and per-app questions are
off by default. They come back with **Settings → Ask before using each app**, kept in the main process
(`screen-control.json`), not the page. The trade-off: a prompt injection in a page or file the model reads could now
make it click in an allowed app without a question. What still holds: it only runs while the model is in a turn the
user started, the glow, the cursor and the bar show every action, Esc or Stop end it, password managers and credential
prompts stay refused, terminals and system settings stay read-only, NeuralGTR's own windows are refused, and Wayland
still asks about every action (no app is known there, so no list can be applied).

On macOS the permissions are set up in the app window instead of through macOS's prompts: a dialog with each
permission's state and a button to its pane, and **Restart NeuralGTR** for a new Screen Recording grant, a normal quit and
relaunch rather than macOS's **Quit & Reopen**, which kills the app mid-work. The helper no longer shows the system's
Accessibility prompt.

**Update, same day: screen control only for models that see.** A text-only model given a description of the screenshot
can say what's on screen but can't click at the right point, so it fails in a way that looks like a bug. The screen tools
now go only to a model that reads images. A chat on one of our text-only models switches to our own vision model when
the model reaches for the screen and asks again there (never to another provider, and never away from the user's own
provider's model); Code offers the tools only to a model that sees. The browser extension stays as it is: it works from
a text accessibility tree, so hiding text-only models there would take away choice and fix nothing.

## 2026-11-29: A contributor agreement before outside contributions
The owner wants to be able to change the license whenever they choose, with rights over contributors' code too.

- **What:** every outside contributor signs [CLA.md](../../CLA.md) once, by a comment on their first pull request
  (`.github/workflows/cla.yml`, CLA Assistant Lite `contributor-assistant/github-action` 2.6.1, pinned). Signatures
  are kept in `signatures/cla.json` on the `cla-signatures` branch. The owner and bots are allowlisted.
- **A license, not an assignment.** Contributors keep their copyright and grant the owner a perpetual, irrevocable
  license that includes sublicensing under any terms (other open-source licenses, commercial or proprietary), a
  patent license, and a moral-rights waiver, transferable to a successor. A license is easier to accept than a
  copyright assignment and gives the owner what relicensing needs; the code stays AGPL for everyone else.
- **Why now:** every commit so far is the owner's, so the owner can already relicense all of it. The agreement has to
  be in place before the first outside pull request is merged; one merged without it would need that contributor's
  consent (or a rewrite of their part) to relicense.
- **Owner to do:** have a lawyer check CLA.md for the countries that matter; make the **CLA** check required in main's
  branch protection once outside pull requests come in.
- **Before relicensing:** code someone else wrote that came in as a dependency or copied snippet (MIT, CC0 and so on)
  keeps its own license; check it fits the new terms.

## 2026-11-29: The code is AGPL-3.0
The owner moved the code from the proprietary license to the **GNU AGPL v3.0** (`AGPL-3.0-only`), ahead of making the
repository public.

- **Why open source:** NeuralGTR's promise is privacy, and open code lets anyone check it instead of taking our word for
  it. It is also how a small project gets found, and people who self-host bring their own GPU and model at no cost to us.
- **Why AGPL and not MIT or Apache:** someone who runs a changed copy as a hosted service must publish their changes, so
  a closed fork can't compete with the hosted NeuralGTR on our own code.
- **Why `-only`:** a later GNU license version only applies if the owner chooses it.
- **Not covered:** the NeuralGTR name and logo (forks rebrand), and model weights and datasets, whose license is decided
  when weights are released (AGENTS.md, Licensing).
- **Contributions** need a signed contributor agreement (entry below), so the owner can relicense later.
- **Before the repository goes public:** scan the whole git history for secrets, since every old commit becomes visible.
- The welcome copy still doesn't say "open source" (2026-11-24 entry above): that becomes true when the repository is public.

## 2026-11-29: Every model, local first, free
The owner moved the premise from "a private workspace with GTR by default" to **a free, open-source AI workspace
for every model, local first** (docs/product/direction.md).

- **Why:** a "no limits" or explicit hosted product runs into the hosting provider's terms (Modal forbids obscene
  material) and payment processors' restricted-business rules, whatever the model does. A model on the user's own
  computer has neither problem, costs us nothing per user, and makes the privacy promise literal. GTR stays hidden
  until v8, so "GTR by default" wasn't true anyway.
- **What it changes:** the desktop app is the main product, and its first run should leave the user chatting with a
  local model in minutes (roadmap: bundle llama-server, first-run model setup). Welcome, README and banner copy lead
  with every model, local models, privacy and free. GTR keeps its principles (no refusal training, no bias, the CSAM
  block) as one of the models.
- **Free:** there is no paid plan. Hosted models keep their daily limits so the hosting budget covers them; local
  models and the user's own keys have none. Nothing about content settings changes: `NEURALGTR_CONTENT_POLICY` stays
  per channel.

## 2026-11-29: The website at /, the app at /app
`neuralgtr.com` used to open the chat directly. Now that the desktop app is the main product, `/` is a website about
NeuralGTR (what it is, the download, the privacy promises, questions) and the browser app moved to `/app`, with Code at
`/app/code` (docs/product/web.md#addresses).

- **Why one app and not a separate site:** the website is one page in the same Next.js app, design and deploy, so
  there is nothing new to host, and **Chat in your browser** is a plain link.
- **Why `/app` and not a subdomain:** a subdomain would need its own host, cookies and CORS rules; a path keeps the
  session cookie, the installed web app and the surface rules as they are.
- **What stays at the top:** `/share/<token>`, `/login`, `/account`, `/link`, `/pair` and `/admin`. Shared links people
  already hold, and the addresses built into the desktop app, the browser extension and phone pairing QR codes, point
  at them; moving them would break those for no gain. Only app screens move under `/app`.
- **Old links:** `/code` redirects to `/app/code` (308). The desktop app has no website: it opens `/app`, and its `/`
  redirects there. The web app manifest keeps `id: "/"` so installed apps stay the same app and now start at `/app`.
- **Honest copy:** the download says **Coming soon** until there is a release, and "open source" appears only once
  the repository is public (`web/src/lib/site.ts`).

## 2026-11-29: A comparison table on the website
The owner asked for the website to compare NeuralGTR with ChatGPT, Claude, opencode and others. This is an exception to
the rule against naming other AI companies (AGENTS.md, No self-promotion), limited to that table.

- **Facts only, conservative.** Each cell is a public feature; where a product has it with a catch, the cell says the
  catch in words instead of a tick. No claims about other companies' data or training policies, which change often and
  differ by plan.
- **Dated.** The note under the table gives the month it was checked (`COMPARED_AS_OF`); re-check every cell when the
  table changes, and in the weekly update check.
- **Our own column stays honest too:** the open-source row appears only once the repository is public.
- **2026-12-07:** Open Interpreter added as a column, and rows for using your apps, steering coding sessions from a
  phone, whether that remote link is end-to-end encrypted, and a desktop app on all three systems; every cell
  re-checked on the products' own pages. Where a product's pages don't say how its remote link is protected, the cell
  says **Not stated** rather than guessing either way.

## 2026-11-29: The website's look

- **Separate pages, not one long landing page.** Each product, how it works, features, the comparison, privacy,
  teams and FAQ is its own page (`app/(site)/`), so people open what they came for; all copy lives in
  `components/site/content.ts`.
- **A calm, rounded look of its own.** A pixel style (pixel corners, hard shadows, a pixel font, pixel-art icons) read
  as arcade-like and hard to scan, even toned down, and a plain black-grey-white layout felt generic. The site now
  uses warm paper neutrals (the app's charcoal in dark mode), large tight Geist headings, rounded tiles with no
  borders, and a few soft tints that tell the products apart. Pages open with a centred statement and the app at
  work, then feature rows that alternate sides with a live scene next to short copy.
- **Ink buttons, no colour accent.** Buttons are pills in the text colour, like the app's, so the site matches the
  app and works next to any provider's logo.
- **Geist for everything.** The app's own face; the separate heading face (Science Gothic) and Geist Pixel are gone,
  so the root layout loads only Geist and Geist Mono.
- **Hand-drawn people** after Open Peeps by Pablo Stanley (openpeeps.com, CC0 1.0, public domain), converted into
  `components/site/people-data.ts` with coordinates rounded. They are restyled rather than used as drawn: heavier ink
  lines, a flat colour each, a sticker edge around the figure, and some mirrored, so the site has its own drawings.
  CC0 needs no attribution and is compatible with the AGPL; the credit stays in the file's header anyway.
- **Logos on the website.** The "Works with" strip, **How it works** and the comparison show each named product's
  mark (Hugging Face, Ollama, LM Studio, vLLM, opencode, next to the provider logos) from the same LobeHub Icons set
  (1.106.0, MIT) as the app's provider logos, paths copied into `components/ui/provider-logos.tsx` (`AppLogo`). Same
  nominative use as the 2026-11-25 entry: one colour, unaltered, small, only to name a product the app works with or
  is compared to. llama.cpp has no mark in the set and gets a line icon.
- **The comparison reads as a table, not a poster.** Plain ticks, a short dash for no, words for a qualifier, and a
  soft band for NeuralGTR's column instead of an inverted one. "Documents, web search and voice" became three rows,
  since the products differ on each (opencode searches the web but has no voice or documents; LM Studio has
  documents and web search only through a plugin).
- **Animated scenes drawn in code instead of videos.** They are small, follow the theme, stay sharp at any size, pause
  off screen and under reduced motion, and can't go out of date the way a recording does: they use the app's real
  model list.
- **The app (web and desktop) and the browser extension keep their own look** (charcoal, pill buttons, Geist). A
  version where the app followed the site's squared, pixel-label style was tried and dropped; it is saved with the
  site of that day on the branch `saved/ui-2026-11-29`, to compare or bring back.

## 2026-11-30: The GTR models are archived

The owner decided to stop building our own models. The whole GTR family is archived: the from-scratch models
(`gtr-1-nano`, `gtr-1-mini`, `gtr-1-lite`) and the open-weight fine-tunes (`gtr-1-9b-ft-chat`, the planned v8 and v9).

- **Why:** the product is the workspace (local models first, the user's own providers, hosted open models), and
  every feature already works with models we didn't train ("Nothing is model-dependent", 2026-11-26). Training our own
  models costs time and compute that the app needs more.
- **What stays:** the code (`neuralgtr/`, `configs/`, `scripts/kaggle/`, `scripts/rent/`), its tests and CI, and the
  model docs (`docs/models/`, `docs/compute/`), each marked archived. Nothing is deleted, so the work can come back.
  The rules in AGENTS.md for GTR's data and behavior (the CSAM block, no refusal training, no bias, own identity)
  still apply to that code if it is ever used again.
- **What changes:** the README, the website, the docs and the app stop presenting GTR or GTR-specific plans. App
  text that named GTR where it meant "the model" says "the model". The picker already hides GTR (`GTR_HIDDEN`);
  it stays hidden. Serving v8 and the GTR training rows planned for later versions are dropped from the roadmap.

## 2026-11-30: next-intl and ICU catalogs for UI strings

- **A library, not our own layer.** next-intl 4 (with its framework-free core, use-intl) is the most used i18n
  library for the App Router and is actively maintained. It covers what an in-house layer would have to rebuild:
  the same API in Server and Client Components, ICU MessageFormat through `intl-messageformat` (FormatJS, the
  standard implementation), `Intl` formatters for dates, numbers, relative times and lists, typed keys, and strictly
  typed ICU arguments from generated declarations. Alternatives: react-intl (FormatJS) has the same message format
  but no Server Component story; i18next is larger and its own plural syntax is not ICU; Lingui needs a compile step
  and macros. A hand-written dictionary (Next.js's own guide) has no plurals or formats.
- **No locale in the URL.** The app is one address per screen, used in the desktop app and from home screens; a
  `[locale]` segment would move every route for a language we don't have yet. The locale comes from a cookie and
  `Accept-Language` (`lib/i18n/locale.ts`). With one locale the request isn't read, so pages stay prerendered under
  `cacheComponents`; adding a language decides between a segment and per-request rendering (docs/product/i18n.md).
- **Catalogs as JSON beside the web code** (`web/src/messages/<locale>/<namespace>.json`): plain data every package
  can read. Code bundled with the `@/` alias (`ngtr`, the agent host, the extensions) imports `lib/i18n/core.ts`; the
  desktop main process, compiled apart, reads the JSON with `intl-messageformat` (new dependency, BSD-3-Clause), and
  `scripts/build-messages.mjs` copies it into a packaged app. (Replaced 2026-12-07: the bundled main process uses
  `lib/i18n/core.ts` too, and both are gone.) `use-intl` (MIT) and `next-intl` (MIT) are direct
  dependencies of the web app.
- **Checks instead of review.** A custom ESLint rule (`web/eslint/no-ui-literals.mjs`) scoped to migrated files,
  rather than `react/jsx-no-literals`, because that rule can't tell `title="Close"` from `className="px-2"` and
  misses `{ label: "…" }` menu items. A catalog test parses every source file to find used keys, so unused and
  missing messages both fail, and keys must be literals.
- **Model prompts stay out.** System prompts and tool descriptions are what models read, tuned and evaluated as they
  are; they are not UI strings.

## 2026-11-30: Screen control on by default, asked once

The owner's decision: screen control is a core feature, so it ships on by default and `NEURALGTR_SCREEN_CONTROL` is
gone. Where the input helper is installed, the screen tools are offered from the start.

- **The first use asks once.** The first screen call ever shows **Let NeuralGTR see and use your screen?** in the main
  process's native dialog, and the answer is kept in `screen-control.json`. After a yes, asking the model is the
  go-ahead, as decided on 2026-11-28. After a no (or closing the dialog), the tools go off. They come back only when the
  user turns on **Settings → Tools → Screen control**, which counts as the same yes.
- **The model doesn't ask for it in the chat.** A yes typed in the conversation can't be told apart from one a page or
  file the model read made up, so only the native dialog or the Settings switch can grant it. Neither the agent host
  nor a paired device can reach `screen:set-settings`.
- Everything else from 2026-11-28 still holds: the glow, cursor and bar, Esc and Stop, refused and read-only apps,
  NeuralGTR's own windows refused, every action asked on Wayland, and the optional per-app questions.
- **Still to do:** use it by hand on Windows and Linux, not only in CI (roadmap).

## 2026-11-30: Hosting split: Heroku, a Google e2-micro and Modal

The hosting split, live since 2026-12-01 ([hosting.md](../operations/hosting.md)); the Modal-only hosting stays documented for self-hosters:

- **Web app on Heroku**, one **Basic** server (always on, 512 MB). It gets the custom domain `neuralgtr.com` with
  HTTPS (through Cloudflare, [below](#2026-11-30-cloudflare-in-front-of-the-web-app)), which Modal's free plan can't give, and Heroku doesn't bill normal bandwidth.
- **SearXNG on a Google Cloud e2-micro** (free all month in us-west1, us-central1 or us-east1, 1 GB RAM, standard disk
  up to 30 GB). It is no longer next to the web app, so it must not be open to the public: it answers only under a
  long secret path, and that whole address is `NEURALGTR_SEARXNG_URL` (a Heroku config var). Node's `fetch` refuses
  addresses with a user name and password, so basic auth in the URL is not an option.
- **GPU models stay on Modal** ([hosting.md](../operations/hosting.md#more-open-models)); the hosted Postgres stays.
- **Why not one e2-micro for everything:** Google's free tier includes only 1 GB of outbound traffic a month and a
  quarter of a core sustained. The web app would run past both with a few hundred visits; SearXNG's results to the web
  app are small (tens of KB a search).
- **Spending on Google:** budgets only alert, so the cap is a budget whose Pub/Sub alert runs Google's documented
  function that disables billing on the project
  ([billing shut-off](../operations/hosting.md#google-cloud-billing-shut-off)), plus a low spending limit on the card.
  Budget data lags by hours, so it stops spending after the first cents are billed, not before.

- **How it was built (2026-12-01):**
  - **Deploys follow CI.** A `Deploy` workflow runs after `CI` passes on a push to `main` and pushes that commit to
    Heroku's git, which builds `web/Dockerfile` (`heroku.yml`). A red CI never ships, and the Modal apps and the
    search VM stay manual: they change rarely and a redeploy restarts them.
  - **The Origin certificate comes from our own key and request,** so its private key never passes through Cloudflare.
    One certificate (the domain and `*.` the domain) serves Heroku and the search VM.
  - **`NEURALGTR_SURFACE=all`** on Heroku: one app serves the website, the app, the docs host and the console, as the
    proxy already splits them by host and path. The admin console still needs `NEURALGTR_ADMIN_MFA=required`.
  - **`PGSSLMODE=no-verify`:** Heroku Postgres requires TLS but its certificates aren't signed by a public authority;
    the connection is still encrypted.
  - **The search VM's error never shows its address.** A configured `NEURALGTR_SEARXNG_URL` holds the secret path, so
    "search is down" no longer names it.

## 2026-11-30: Cloudflare in front of the web app

`neuralgtr.com` moved its DNS to Cloudflare's free plan, and the planned Heroku web app is served through it, proxied,
as most sites on such platforms are ([hosting.md](../operations/hosting.md#cloudflare)).

- **Origin CA certificate, not Heroku's ACM.** Heroku advises against ACM behind Cloudflare (Let's Encrypt's check and
  renewals need the domain pointing at Heroku). A Cloudflare Origin CA certificate on Heroku with Full (strict) never
  needs renewing and keeps the link from Cloudflare to Heroku checked.
- **Visitor addresses from `CF-Connecting-IP`, only from Cloudflare.** Heroku keeps the app's herokuapp.com address
  open, so anyone could send the header straight to the origin. It is believed only when Heroku's router saw a
  Cloudflare address, and only with `NEURALGTR_BEHIND_CLOUDFLARE=1`. A shared secret header added by a Cloudflare rule
  was the other option; the address check needs nothing kept in sync, and nginx's `real_ip` does the same.
- **The edge caches only the website.** Its pages are prerendered and read no cookies, so they are public for 10
  minutes at the edge; the app, account, admin and sign-in pages are `private, no-store`, and API routes keep their own
  headers.
- **HSTS at Cloudflare, not in the app,** since self-hosted copies can run over plain HTTP.
- **AI crawlers allowed** (Block AI bots and Bot Fight Mode off, AI Crawl Control on Allow): the owner wants the site
  found by search engines and AI assistants, and Bot Fight Mode would also challenge `ngtr`, the desktop app and the
  extension.
- **No Web Analytics script yet.** The proxy's own traffic numbers need nothing on the page; a page-view script would be a
  new third party on the website and is the owner's call.

## 2026-12-01: A trademark policy and what contributions we take
Before the repository goes public, two things that the AGPL and the CLA don't cover:
- **Trademark policy** (`TRADEMARKS.md`): anyone may fork, but a modified build publishes under its own name and logo
  and may say it is based on NeuralGTR. Unchanged official builds and writing about the project need no permission.
  Why: the code is free, but users must be able to tell the official app (and its privacy promises) from a copy.
- **Contribution scope** (CONTRIBUTING.md, the PR template, the feature-request form): bug, security and other
  breaking fixes first, then open roadmap items, then small improvements that fit the direction; new features start
  as an issue, and pull requests may be declined when they don't fit. Why: a small team reviews and then keeps every
  merged change working, so its time goes where the roadmap already points.

## 2026-12-01: CI runs what a change touches
Every push and pull request used to run all of CI (13 jobs, Rust on three systems), and every green push redeployed
the web app, docs-only commits included. Now, as large repositories do:
- **A first job picks the areas** from the changed files, and each job runs only for its own. The rules include what an
  area reads from elsewhere (the desktop app, the extension and the Python tests read `web/src`), so a shared change
  still checks everything that uses it.
- **Pushes compare with the last commit whose CI passed on `main`**, not the previous commit (the approach of
  `nx-set-shas`): a failed or cancelled run's changes are checked again by the next push, so nothing reaches the deploy
  unchecked.
- **A daily full run** (and any run by hand) catches what the area rules miss.
- **One required check, CI passed**: a skipped job reports as passed but a skipped matrix job reports under no name, so
  requiring each job would block pull requests; the summary job passes only when every job passed or was skipped.
  (Until 2026-12-18 it failed only on failed or cancelled jobs, so a macOS job that never got a runner, reported as
  `abandoned`, let a run through.)
- **Deploy skips** a push that changed nothing under `web/` or `heroku.yml` since the commit live on Heroku (read with
  `git ls-remote`), so it stays correct across skipped and combined pushes.


## 2026-12-01: Sign in and sign up with Google

- **OpenID Connect by hand, no SDK.** The flow is small (authorize, trade the code, read four claims) and Google's two
  endpoints are fixed, so `web/src/lib/server/accounts/google.ts` does it with `fetch`, `crypto` and plain SQL. A library
  would add a dependency and its own state/session model for little gain. PKCE (S256), `state` and `nonce` are in it
  because that is the current best practice, and the `id_token`'s `iss`, `aud`, `exp` and `nonce` are checked. Its
  signature isn't: the token came back on our own server-to-server HTTPS call to Google's token endpoint, which is the
  case Google's own documentation says doesn't need it.
- **The link is keyed on Google's `sub`, never the email.** The email can change, and matching on it is how account
  takeovers happen. `user_identities` allows one Google account per NeuralGTR account and one NeuralGTR account per
  Google account (both unique).
- **No automatic linking by email.** An unknown Google account whose verified email belongs to an existing NeuralGTR
  account is refused, not linked: a Google account created with someone's address (or a pre-made account) would
  otherwise take over theirs. The owner signs in normally and connects Google in Account → Security, where they prove
  the password or a fresh sign-in first.
- **Google is one factor, not a strong sign-in.** It doesn't join `STRONG_METHODS`, so the admin console still needs a
  passkey or the two-step code, and the Google routes are absent from the admin host's allowlist and 404 there. A
  Google sign-in to an account with two-step on still asks for the code.
- **No Google tokens are kept.** The token request asks for no offline access, so no refresh token, and the access and
  id tokens are dropped after the claims are read: we only need who it is. The data is used only to identify the
  account (Google API Services User Data Policy, Limited Use), and the button follows Google's branding guidelines
  (its logo and wording). The scopes (`openid email profile`) are not restricted scopes.
- **Its own `oauth_states` table.** `auth_challenges` has a CHECK constraint for its two purposes; widening a shipped
  table for a third kind would couple two flows. The state row is keyed on the cookie token's hash, works once
  (`DELETE ... RETURNING`) and is swept with the other short-lived rows.
- **Accounts with no password get a fresh Google sign-in instead of `requirePassword`.** A Google-made account has an
  unusable password hash (`!unset$…`), and the Privacy Policy promises it can be deleted. `requireReauth` accepts the
  password when there is one, else a re-auth round trip (`prompt=login`) that marks the session for 5 minutes
  (`sessions.reauth_at`); the sensitive change is repeated within that time.

## 2026-12-06: Update check

The weekly update check (AGENTS.md#dependencies), run with the owner's go-ahead.

- **Python 3.15.2** is still the latest stable release (3.16 is in alpha). `uv lock --upgrade`: FastAPI 0.165.2, httpx
  0.29, huggingface-hub 2.6, pandas 3.1.2, uvicorn 0.55 and patch releases.
- **Web, desktop, extension and VS Code packages:** Next 16.5, the Anthropic SDK 1.17, Electron 45.6.1, ESLint 10.16,
  vitest 5.1.2 and type packages.
- **TypeScript 5.9 → 6.0.3, held at 6.0:** typescript-eslint 8.74 accepts TypeScript up to 6.0, not 7. TypeScript 6
  reports `baseUrl` as deprecated (dropped from `extension/tsconfig.json`; `paths` works without it) and, where the
  next-intl `.d.json.ts` declarations exist beside the catalogs, needs `allowArbitraryExtensions` in every tsconfig
  that reaches `web/src/messages` (the web app already had it; the desktop app's two and the extension's now do).
  Try TypeScript 7 again at the next check.
- **Anthropic SDK 1.17 reports a stream that drops mid-reply as `APIConnectionError`**, a subclass of `APIError`. The
  adapter (`lib/server/providers/anthropic.ts`) took every `APIError` for the provider's own answer, so a dropped
  connection ended a Code turn instead of continuing it (caught by `provider-replay.test.ts`). It now treats
  `APIConnectionError` as a cut, as before.
- **Rust:** toolchain 1.100.1; `cargo update` in each crate; `windows-sys` 0.61 → 0.101 (screen control's input helper
  and the Windows sandbox; both build and pass clippy for `x86_64-pc-windows-msvc`, and CI runs them on Windows).
  **`zbus` held at 5.x:** zbus 6 drops the blocking API that the Wayland portal code (`desktop/native/input/src/portal.rs`)
  is written on, and the port can only be tested on a Wayland desktop.
- **Node 26** is still the current LTS (`lts/*`, `node:26` images). Docker images use rolling tags; the Modal images
  keep `add_python="3.12"`.
- **GitHub Actions:** setup-uv 10.4.0 → 10.4.2; download-artifact v7 → v8 (it now fails on a digest mismatch, which is
  what we want).
- **Audits:** `pip-audit` no known vulnerabilities; `npm audit fix` cleared a low-severity `minimatch` advisory in the
  web app, the extension and the VS Code extension (0 left). The desktop app keeps 12 advisories (1 high in `tar`,
  11 moderate from `glob` 7): all in Electron Forge's packaging tools (`node-gyp` in `@electron/rebuild`, and the
  deb, rpm and Squirrel makers), which run only when the app is packaged and never ship in it. They only read
  Electron's own headers and our build output, so no outside archive or path reaches them. `npm audit fix --force`
  would downgrade the Squirrel maker, so we wait for Forge's dependencies to move; re-check at the next update check.
- **Comparison table:** checked against the products' own pages; nothing found that contradicts a cell (opencode's
  docs mention realtime voice models in its provider settings, but no voice conversation feature), so the table
  stays as it is.

## 2026-12-07: Update check

Run a day after the last one, with the owner's go-ahead, to clear the Dependabot alerts that the repository showed
once it was public (all in `desktop/package-lock.json`).

- **`tar` forced to 8.x in the desktop app** (`overrides` in `desktop/package.json`): the only copy was `node-gyp`'s,
  inside Electron Forge's `@electron/rebuild`, which still asks for 7.x. tar 8 keeps the CommonJS `require("tar")`
  that `node-gyp` uses (checked by loading `node-gyp/lib/install`), so the high advisories are gone. Drop the override
  once `node-gyp` depends on tar 8 itself.
- **`glob` 7 stays** (11 moderate advisories, one Dependabot alert): it comes from `@electron/asar` 3 and the deb, rpm
  and Squirrel makers, which still need glob 7's API, and the advisory (an absolute `ignore` pattern not applied) only
  touches packaging our own build output. Same reasoning as "2026-12-06: Update check"; re-check at the next one.
- **Packages:** `fflate` 0.8.4 in the web app; no Python changes; `cargo update` in the terminal service. The
  input helper's crate was left alone this time, since screen-control work on it was in progress.
- **Held, unchanged:** TypeScript 6.0 (typescript-eslint 8.74 still accepts up to 6.0), `zbus` 5.x.
- **Still current:** every GitHub Action and Docker tag, Node 26, Rust 1.100.1, Python 3.15. The CLA action
  (`contributor-assistant/github-action` v2.6.1) has no newer release; GitHub runs it on Node 24 with a warning.
- **Audits:** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app and both extensions, and in the
  desktop app only the `glob` 7 advisories above.

## 2026-12-06: Accounts are for people 18 or older

The owner set an age limit of 18 for accounts. Guests, who need no account, stay under the Terms' general minimum
(13, or older where local law says).

- **One box, no birth date.** The sign-up form's box now reads "I'm 18 or older, and I agree to the Terms of Service
  and the Privacy Policy", and `acceptTerms: true` stands for both, on the password sign-up and the Google sign-up
  alike. Asking for a birth date would collect more about every person to check one fact, against the privacy
  direction; a confirmation is what comparable services ask, and the Terms let an account found to belong to someone
  under 18 be closed and its data deleted (Privacy Policy, **Children**).
- **Terms and Privacy Policy** say so (Terms s2, Privacy s11); `LEGAL_VERSION` is 2026-12-06. Accounts made before
  this agreed to the earlier version; the app has no in-app notice of a terms change yet, so existing accounts
  were not asked again.
- Accounts staff add are the staff's responsibility, as with the rest of the Terms.

## 2026-12-06: Account email through Resend

- **Why email now:** the owner asked for one shared mail system for whatever needs it. The first uses are the ones the
  accounts doc listed as missing: a self-service **Forgot your password?** and email alerts for a new device and
  security changes (docs/product/mail.md).
- **Resend** (owner's suggestion, kept): a plain HTTP API (no SDK, one `fetch`), domain setup with SPF and DKIM from
  its dashboard, and a free plan (100 a day) that covers an account service this size; Pro is $20 a month for 50,000.
  Postmark and Amazon SES were the alternatives: Postmark costs from the first email, SES needs an AWS account and a
  sandbox exit. The module keeps the provider behind `sendMail`, so another one is a new transport, not a change for
  callers.
- **Account email only.** Emails about the account, never ads or newsletters, so the Privacy Policy's promise holds;
  Resend is listed among the processors, with open and click tracking off.
- **No addresses stored for sending:** the cap counts emails per day in `mail_days`; nothing records who got what.
  Links use `NEURALGTR_SITE_URL`, never the request's host, so a forged `Host` can't redirect a reset link.
- **Reads in parallel, and batch tools (Code, same day):** a model call per step is what makes an agent slow, so a
  reply's read-only calls now run at the same time, and `read_files`, `outline` and `list_dir` with `depth` let a
  model gather in one step what took several. Standard tool schemas, so every model can use them.


## 2026-12-06: The repository moves to the NeuralGTR organization

- **Where:** `github.com/NeuralGTR/NeuralGTR`, an organization of its own instead of the owner's personal account. A
  product-named organization reads as a product, can be handed to a company in one step, and has room for more
  repositories (for example a private one for paid team features) and for members with their own roles.
- **A new repository, not a transfer:** the old repository's pull request refs still pointed at commits from before the
  history was cleaned of personal details, and those refs can't be changed or deleted. A transfer would have carried
  them along, so the cleaned history was pushed to a new repository instead. Commits, dates and authors are unchanged;
  the old pull request pages and Actions run history stay behind, and the old repository is deleted once the new one
  is checked.
- **Links:** every link to the repository (`SOURCE_URL` in `web/src/lib/site.ts`, the README badge, the issue forms,
  the Linux packaging, the docs pages) points at the new address.

## 2026-12-06: Qwen4 35B, the default for chats and Code

- **What:** Qwen4-35B-A3B (Apache-2.0, released 2026-12-04, the first open Qwen 4 model) replaces Qwen3.6-35B-A3B on
  its Modal app and becomes the default model for chats and Code. The build served is
  synthetic0x/Qwen4-35B-A3B-Heretic-GGUF (refusals removed, like the rest; its card reports 0 of 32 refusals).
- **Why:** on Qwen's published chart it is ahead of Qwen3.8 27B, our Code default until now, on coding and agent work
  (DeepSWE 61.8 vs 42.2, Terminal Bench 4.1 21.2 vs 5.6, NL2Repo 51.7 vs 42.3, AutomationBench 57.9 vs 48.2) and
  video (52.9 vs 51.9), level on charts, a little behind on GPQA (86.9 vs 89.2), and as a mixture of experts it writes
  faster than the dense 27B. Qwen3.8 beat Qwen3.6 already, so Qwen4 beats the old chat default too.
- **Qwen3.8 27B stays** as the vision and computer-use model: Qwen4 publishes no OSWorld score, and its vision is off
  on the L4 to keep room for long chats. Images sent to Qwen4 are described by Qwen3.8 as before.
- **Fit:** about 20B of its parameters are an n-gram embedding table read a few rows per token; kept in the
  container's RAM (`CPU_TENSORS`, docs/operations/hosting.md#more-open-models), the rest fits one L4.
- **Measured on the L4 (2026-12-06):** 131K per chat (262K ran out of GPU memory), about 49 tok/s, half of Qwen3.6's
  111 because of the table in RAM but nearly twice Qwen3.8 27B's 27. It said its own name, id and a secret word from
  the system prompt exactly, also behind a 16K-token prompt. The trade: half Qwen3.6's context and speed for a
  clearly stronger model.
- **Fallback:** `DEFAULTS` lists the replaced models after Qwen4, so the defaults hold while a server still runs them.

## 2026-12-06: A quick first load, and where Rust fits

- **What:** the website and docs pages send only the messages their interactive parts read; the app's pages take the
  catalogs from their (cached) script instead of each page's HTML; Code, Settings, Schedules, voice mode, the canvas,
  KaTeX, highlight.js and the Office-file unzip load after the chat or when used; the website's drawings are in the
  page once instead of twice (docs/product/web.md#loading-speed).
- **Why:** every page carried all 20 catalogs twice (HTML and script, about 60 KB gzipped each), and the chat's first
  load carried math and code highlighting (about 145 KB gzipped) that most replies never use. `/app`'s HTML went from
  66 KB to 8 KB gzipped and its first-load JavaScript from 713 KB to about 490 KB; the website's JavaScript from 277 KB
  to 214 KB. Nothing a visitor sees changed, except that math and highlighted code can show as plain text for a moment
  the first time they appear.
- **Rust:** not used for the web app. Its load time goes to the network, React and the browser, not to CPU work a
  Rust (WebAssembly) module would speed up, and the build already runs on Rust tools (Turbopack, SWC, Tailwind's
  engine). Rust stays where it's the standard choice: native helpers, CPU-heavy parsing and indexing, and security
  boundaries (AGENTS.md, "Rust where Rust is the standard choice").
- **Desktop shell:** the app stays on Electron. Timed on an Apple silicon Mac, a warm launch shows the chat in about
  1 s, most of it Electron and Chromium starting. Tauri (Rust) starts faster but draws with each system's own web view
  (WebKit on macOS and Linux), which renders differently and, for at least one similar app (OpenCode's desktop app),
  more slowly, which is why that app moved from Tauri to Electron (corrected and replaced on 2026-12-22,
  [below](#2026-12-22-the-desktop-app-leaves-electron-for-rust)). Instead the window now opens at once and the chat
  fills it when the bundled server answers.

## 2026-12-06: Official open weights for every hosted model

- **What:** every hosted open model (Qwen4 35B, Qwen3.8 27B, Gemma 4 26B, Mistral Small 3.2 24B, gpt-oss-20b) is now
  served from its maker's own weights, unmodified, quantized by Unsloth or ggml-org, instead of community builds
  with the refusals removed (heretic, abliterated). Owner's decision.
- **Why:** the official weights are what the makers tested and published; a weight edit that removes refusals can
  also cost quality and follow-through in ways nobody measured. Each model now behaves the way its maker ships it,
  in line with "external models follow their providers' rules" (AGENTS.md).
- **Ids:** the servers answer to the plain ids (`qwen3.8-27b`, not `qwen3.8-27b-uncensored`), so the app's names,
  ranks, effort levels and defaults (`KNOWN`, `DEFAULTS`) match them again; the suffixed ids had matched none.
- **Same sizes:** each official build is the same 4-bit type and about the same size as the build it replaces, so the
  contexts measured on the L4 stay.
- **Unchanged:** NeuralGTR adds no content filter of its own; the hosted channel's `no-explicit` setting still applies.
- **Checked on the L4 (2026-12-06):** all five load the official file (`/props`), quote their own id, and the three
  with vision read a test screenshot correctly. The official gpt-oss declines to repeat other system-prompt text, even
  when told it may; that is the stock model, and it will refuse more often than the builds before.

## 2026-12-07: The roadmap is the direction, GitHub Issues are the work

- **What:** the repository is public. Every open roadmap item has a GitHub issue, and the roadmap links to it. Labels
  say how to take an issue (`good first issue`, `help wanted`, `needs design`, `needs testing`, `security review`,
  `owner only`) and which part it touches (`area: …`); launch work is in the **Launch** milestone. CONTRIBUTING.md,
  the PR template, the feature-request form and the README send contributors to the labels, and contributors claim an
  issue by commenting before they start. Big features agree on a short design in their issue before code, then are
  split into smaller issues.
- **Why:** this is how large open-source projects take contributions. A checklist in a file can't be claimed,
  discussed, assigned or searched, and its items are often too big for a first pull request; issues and labels are
  where people look (GitHub lists `good first issue` on the repository's contribute page).
- **Keeping them in step:** AGENTS.md (Roadmap and issues): new planned work gets an issue in the same change, and
  ticking an item goes with closing its issue.

## 2026-12-07: The desktop app bundles llama.cpp's own build

- **What:** every desktop package carries llama.cpp's `llama-server` from its GitHub release (MIT), pinned with a
  SHA-256 per archive in `desktop/llama-server.json` and fetched by `desktop/scripts/fetch-llama.mjs`
  (docs/product/local-models.md#the-bundled-llama-server). First-run setup gets and starts a model in one click
  (docs/product/desktop.md#first-run).
- **Why:** a local model is the default (docs/product/direction.md), and needing `brew install llama.cpp` (and having no
  way at all on Windows) stopped most people before their first chat. llama.cpp's own builds are what LM Studio-style
  apps and Ollama's ancestors ship; building it ourselves would add a C++ toolchain per platform for no gain.
- **Which build:** Metal on macOS, Vulkan on Windows and Linux. One Vulkan build reaches NVIDIA, AMD, Intel and
  Qualcomm GPUs in about 40 MB and falls back to the CPU (its backends load only when present); CUDA's is about 400 MB
  and NVIDIA only. A CUDA option can come later if Vulkan proves slower on NVIDIA cards.
- **Supply chain:** only the pinned archives, refused on a SHA-256 mismatch; the version moves with the weekly update
  check, never on its own.

## 2026-12-07: The model knows every NeuralGTR product

- **What:** every chat, the extension's side panel and every Code session tell the model NeuralGTR's products, which
  one it runs in and what is connected (`web/src/lib/models/products.ts`,
  [web.md](../product/web.md#neuralgtr-products)). Asked how to do something, it answers for where the user is, then
  recommends in one line the product that would do the task for them, and uses a connected one instead. Owner's
  decision, with the rule that the products work as one workspace and carry long tasks to the end (AGENTS.md).
- **Why:** a model only knows the app it was told about. Without the list it can't say that the extension could do a
  web task for the user, or that Code keeps running with the window closed.
- **Limits:** the answer always comes first, the recommendation once per conversation; a download is offered only
  when its link exists (`DOWNLOAD_URL`, `EXTENSION_URL`), so the model never sends people to a page that isn't there.
- **Cost:** about 650 tokens more per system prompt; it is fixed text per setting, so it stays in the provider's
  prompt cache.

## 2026-12-07: A chat's task continues in Code

- **What:** in the desktop app a chat can move its task into a new Code session in a project the user picks, with the
  goal and the chat's latest messages (and their files) as the session's first message: from the chat's menu
  (**Continue in Code**) or by the model's `continue_in_code` tool ([web.md](../product/web.md#continue-in-code)).
  The first step of the roadmap item "Hand a task from one product to another with its context".
- **Why:** a question asked in a chat often becomes work on a project; copying it into Code by hand loses the context,
  and the products are meant to work as one workspace (AGENTS.md).
- **Limits:** the user always picks the project and presses **Start in Code**; the model's call only opens the dialog,
  so a model can't start work on a folder by itself. Not offered in private chats (the session would keep what the
  chat doesn't) or shared ones (other people's words). The context is the latest messages within about 8,000
  characters, not a summary: no extra model call, and the user sees exactly what goes along.

## 2026-12-07: The desktop main process is bundled and shares the web app's code

- **What:** the main process and preload are bundled with esbuild (`desktop/scripts/build-main.mjs`), like `ngtr`
  and the agent host already were, and import `web/src` by the `@/` alias. `tsc` only type-checks (`npm run lint`).
- **Why:** compiled file by file with `tsc`, the main process couldn't import the web app's code, so it kept its
  own copies: the shell parser, the corporate-network settings, the team policy's rule evaluation and its types, the
  SSRF guard's address rules, the log file, the `SKILL.md` reader and writer, the remote-call list, the attention
  notifications and a second message formatter. Copies drift: desktop's `applyNetwork` had lost the web one's undo,
  and its `SKILL.md` reader didn't undo the `JSON.stringify` its writer used, so a description with a quote gained a
  backslash on every save. Bundling the main process is the usual Electron setup (Electron Forge's and
  electron-vite's templates do it).
- **Also:** how a model is named is now one function, `modelTitle` (`lib/models/model-strengths.ts`), used by the web
  app's picker, chat, schedules and Code, the extension and `ngtr`, which had each built the name differently
  (some skipped the user's alias, some our name for the model, `ngtr` showed the raw id).
- **Rule:** when two apps need the same logic, it lives once in `web/src/lib` and the others import it; only what
  needs Electron, Chrome's extension APIs or a terminal stays in its own folder (AGENTS.md).
- **Dependencies:** `undici` and `intl-messageformat` are no longer desktop dependencies (the bundle takes `undici`
  from the web package); `scripts/build-messages.mjs` and `dist/messages` are gone.

## 2026-12-07: The website serves the desktop app's update feed

- **Problem:** the update code was built for a static feed in a storage bucket (the repository was private then), and
  no bucket was ever set up, so 0.1.0 shipped without a feed and can't update itself. Windows and Linux had no updates.
- **Decision:** the website answers `/updates/desktop/<platform>-<arch>/<file>` from the latest stable GitHub Release
  (`web/src/lib/changelog/update-feed.ts`, using the release list the changelog already fetches and caches). Publishing
  a release is the only step: nothing to upload elsewhere, no new paid service. macOS and Windows install updates through
  Squirrel (Squirrel.Windows needs no code signing certificate to update); Linux's deb, rpm and AppImage have no updater,
  so the app says when a new version is out and opens its release page.
- **Not chosen:** `update.electronjs.org` (free for public repositories) would send every installed copy's checks to a
  third party, and it can't tell Windows x64 from arm64 packages in one release. A storage bucket is one more account,
  bill and upload step.
- **Privacy:** a check carries only the app version and system, and nothing is stored; the privacy policy says so.

## 2026-12-08: The console on its own host, and first-party usage statistics

- **Problem:** the console was `neuralgtr.com/admin`, on the product's origin, so its session cookie and pages shared a
  host with the chat. And there was no way to see how the website, docs and app are used.
- **Decision (owner):** the console moves to `admin.neuralgtr.com`, served by the same dyno, which picks the surface
  by host name and passes it on in a header the proxy always overwrites ([services.md](../operations/services.md#one-process-several-hosts)).
  It gets the separate origin, sessions, two-step sign-in and headers of a separate container, without a second dyno.
- **Decision (owner):** usage statistics are counted by our own code into our own database, with a first-party cookie
  so returning visitors and visits can be told apart, on by default with an off switch on every page and in Settings
  ([analytics.md](../product/analytics.md)). Country and city come from Cloudflare's headers; the server stores no
  IP address, a keyed hash instead of the visitor id, and nothing a person typed.
- **Not chosen:** a hosted analytics product (Google Analytics, Plausible, PostHog Cloud) would send every visit to a
  second company and add a script to the app; Cloudflare Web Analytics has no events, campaigns or app areas; counting
  without a cookie (a daily hash of IP and user agent, as Plausible does) can't show returning visitors or visits over
  days, which the owner wanted.
- **Privacy:** the Privacy Policy gained a **Usage statistics** section and its cookies, processors, retention and
  choices sections changed (`LEGAL_VERSION` 2026-12-08). Global Privacy Control turns counting off; turning it off
  deletes that browser's rows; rows are kept 13 months.

## 2026-12-08: The Mac disk image is made with hdiutil

The Mac download is a disk image (the app beside an Applications link), made by a `postMake` hook in
`desktop/forge.config.js` with macOS's own `hdiutil`, then signed, notarized and stapled like the app. Forge's DMG maker
was tried for 0.1.1 and dropped the same day: its `appdmg` dependency failed to install both on a Mac with Node 26 and on
the CI runner (its native modules, `fs-xattr` and `macos-alias`, need Node headers the build couldn't get), and it
brings packages with known vulnerabilities, the reason it was kept out before (2026-11-25). `hdiutil` ships with
macOS, so the disk image needs no npm package at all. It has no custom background or icon layout; the Finder shows the
two items side by side.

## 2026-12-09: Separate Mac apps for Apple silicon and Intel

- **Problem:** the Mac download was one universal app, so every download and every update carried both processors'
  code (Electron, the bundled llama-server, the Rust helpers): about twice the size anyone needs.
- **Decision:** `make:mac` builds an Apple silicon (arm64) and an Intel (x64) app, each with its own disk image and
  update zip (`NeuralGTR-<version>-<arch>.dmg`, `NeuralGTR-darwin-<arch>-<version>.zip`). The download page offers both;
  its main button picks Apple silicon unless the browser says the Mac is Intel (only Chromium's client hints tell;
  Safari and Firefox don't), and the page says how to check in **About This Mac**. The update feed hands each processor
  its own zip, so a universal install becomes its processor's app at the next update, and an Intel build running under
  Rosetta on Apple silicon asks for the Apple silicon one.
- **Kept for older releases:** the download links and the feed fall back to a release's universal files, so releases
  made before this keep working. The Homebrew cask switches to `arch` and per-processor `sha256` with the first release
  that has the separate zips.

## 2026-12-09: Installs and updates the way large apps do them

- **Problem:** releases were put together by hand on one computer, the `.deb` and `.rpm` never updated (the app only
  opened the release page), the AppImage had no updater, Windows downloaded the whole app for every update, and every
  copy got a new version on the same day.
- **Decision:** follow what large desktop apps do, without new hosting.
  - **Releases from CI:** a version tag builds, signs, notarizes and drafts the release (`desktop-builds.yml`); the
    owner publishes it, which updates npm (with provenance), the Homebrew tap and winget (`release-channels.yml`).
  - **Linux repositories** like Chrome's and VS Code's: the packages add a signed apt and dnf repository. Its metadata is
    signed in CI and kept in the GitHub Release; the website redirects each repository path to the latest release's
    file, so the key never leaves CI and there is no bucket to run. Packages are added with a way for admins to opt out
    (`/etc/default/neuralgtr`).
  - **AppImage** downloads its replacement and checks it against the release's checksums, as electron-updater does.
  - **Windows delta packages** from Squirrel's own `remoteReleases`. Squirrel.Windows stays (Slack, Discord and GitHub
    Desktop use it); moving to MSIX or Velopack can be decided later.
  - **Staged rollout** decided on each computer from a random group it keeps (Sparkle's phased updates), so the update
    check still sends nothing but the version and system. A bad release is stopped by marking it a pre-release.
  - **Windows signing** with Azure Artifact Signing, the cheapest kind SmartScreen trusts; built in but off until the
    owner can pay for it (about US$10 a month), so Windows users see SmartScreen's warning until then.


## 2026-12-09: Confirmed email addresses and a bot check on sign-up

- **Problem:** anyone could make accounts with a script (5 per address an hour) under any email address, including
  someone else's. Security alerts then went to an address whose owner never made the account, and a throwaway account
  could publish shared-chat pages. Once confirmation emails exist, scripted sign-ups could also use up the day's email
  cap before real people's reset links.
- **Decision:** do what most sign-up forms do.
  - **Confirm the address** with a 24-hour link at sign-up with a password and after an email change (Google sign-up is
    already verified; older accounts count as confirmed). Until then the account gets no security alerts and can't
    share chats; everything else works, so a slow inbox never locks anyone out. Nothing waits on a server that sends no
    email.
  - **Bot check** on the two forms anyone can send without an account (sign-up, Forgot password): Cloudflare Turnstile,
    because Cloudflare already sits in front of the hosted service (no new processor), it is free, usually passes
    without a puzzle, and needs no change to the security headers. Self-hosted proof-of-work (ALTCHA and the like) keeps
    out fewer bots; reCAPTCHA or hCaptcha would add a new provider. It is off until its keys are set, and fails closed when
    Cloudflare can't be reached.
  - **Not done:** blocking disposable email domains. Its lists also catch the relay addresses privacy-minded people
    use, and confirmation plus the bot check already cover the abuse.
- **Privacy Policy:** says when the address is confirmed and the Turnstile check under Cloudflare.

## 2026-12-09: The project map from outline patterns

NeuralGTR Code's system prompt now carries a **project map** (docs/product/code.md#project-map): the project's
most-used files and their main declarations, ranked the way leading coding agents rank a repo map (a PageRank over
"this file uses a name that file declares").

- **Line patterns, not tree-sitter, for now.** The declarations come from `outline`'s existing patterns per language
  and the uses from matching names as words. Tree-sitter would need a grammar per language bundled into the desktop
  app, the agent host and `ngtr` (native modules or WebAssembly), and the map only needs to point at the right files and
  lines. On this repository it takes about 0.3 s once per session. If the map proves too rough (a language whose
  declarations the patterns miss, many false uses), tree-sitter is the next step.
- **Fixed per session.** The map is made at the first message and kept until a compaction, like the instructions, so
  the provider's prompt cache keeps matching between messages.
- **Reads only the project.** Files as git lists them (ignored ones never), no links, nothing whose folder resolves
  outside the project.
- **On by default**, with **Settings → Code → Project map** to turn it off.

## 2026-12-09: The desktop app gets hosted models from the service

The desktop app's bundled server called the hosted GPUs itself, from a copy of their addresses and key in
`neuralgtr.env`. That copy went stale (it still named models that had been replaced, so the app showed old models
while the web showed the new ones), the key could never ship in a downloadable app, and the calls skipped the usage
allowance and the guest limits. Clients of a hosted service ask the service, the way `ngtr` and the browser extension
already did.

Now the bundled server's model server is the main process's relay, which sends the model list and chat completions to
the service's `/api/hosted/v1`, with the session when signed in (the account's allowance) and as a guest otherwise
(the guest allowance of the computer's address). The service holds the GPUs' key and applies its limits and content
setting. The app keeps doing a chat's own work (prompts, search, tools), so only model calls go to the service, and
nothing about a chat is stored there, as on the web. A request that isn't streamed (the desktop app's helper calls)
is charged its model time but not counted as a message: the endpoint can't tell a helper from any other request, and
leaving them free would let anyone get model time without a limit (owner, 2026-12-09). The web app's own helper
routes stay uncharged.

`NEURALGTR_API_URLS` still points the app at model servers of its user's own. A run from source no longer takes the
GPUs' addresses from `web/.env.local`: it goes through the local dev server, the path a release takes.
([desktop.md](../product/desktop.md#hosted-models))


## 2026-12-10: Local models load by themselves, behind one gateway

- **One loopback gateway for every local model**, instead of a port per running llama-server. Chats, Code, automations
  and the phone already speak to an OpenAI-compatible address, so loading inside that address means none of them has to
  know about it. llama-server's own router mode does something similar but runs only llama.cpp, can't weigh models
  against this computer's memory the way we do, and would leave MLX out.
- **A secret made at each launch.** One address that starts programs is worth more to another page or program on the
  computer than a single model was, so the gateway refuses anything without it.
- **Room is made from idle models only.** Cutting off a reply to load another model is never right; the second request
  is told what is in the way.
- **The context follows memory.** A fixed 32K was too much for small computers (swapping) and too little for large ones.
  The cost per token comes from the model's own header; a guess from the file size stays for files we can't read.
- **llama.cpp decides the GPU layers** (its `--fit`), rather than all of them always: a model slightly too large for a
  graphics card now runs slower instead of failing.

## 2026-12-10: Speculative decoding by default, MLX by choice

Measured on an M4 with 16 GB (docs/product/local-models.md#faster-replies), llama.cpp with both kinds of speculative decoding
was as fast as MLX at prose and 2.6 times as fast at edits.

- So **GGUF stays the recommendation on Macs** and MLX isn't picked automatically anywhere. The plan was to choose it
  per model where it is faster; with one model measured there is no such case to act on.
- **MLX is installed on request**, not packaged: about 450 MB for something most people won't use. Its Python comes from
  uv, and every package is pinned with its SHA-256 (`desktop/mlx-engine.json`), wheels only, so installing runs no code
  from a package. `mlx-lm` (MIT), MLX (MIT), uv (MIT or Apache-2.0) and Python (PSF) are AGPL-compatible.
- **A model repository's Python files are never downloaded** and `trust_remote_code` stays off: a model is data.

## 2026-12-10: The desktop app searches the web through the service

Web search in the desktop app needed a SearXNG of the user's own or a paid key, so for most people it didn't work. It now
goes through the service's SearXNG unless an engine was chosen or one runs on the computer.

- **What it costs in privacy:** our server sees the search words, and with a local model nothing else. The app says so at
  the sources and in Settings, the privacy policy covers it, and "chats never leave the computer" stays true because only
  the search words go. Bundling SearXNG instead would add a Python service to every package, and its searches would come
  from the user's address, which the engines block quickly.
- **What it costs in money:** nothing per search; limits per account or address keep one person from using up the
  server's standing with the engines it asks.

## 2026-12-10: Knowledge bases without a tool call

- **Passages go into the prompt before the reply**, rather than through a search tool the model has to call: small local
  models often don't call one, and every feature has to work with any model.
- **Indexed on the device**, with the search attachments already use. A server index would mean a second, readable copy
  of people's documents for the hosted app to guard.
- **Synced only when asked.** A base can be large and is often the most private thing someone adds, so **Keep in my
  account** is off until it's turned on.
- **Texts travel as items of their own**, so adding one file to a base of hundreds doesn't send them all again.

## 2026-12-10: Fewer repeated questions

- **Why:** the owner found the same questions coming back: the computer asked again to let a browser of the account
  into Code (each time adding another pairing on the computer, until it turned joins down), and computer access forgot
  folders it was allowed to read at every quit.
- **Browsers of the account:** the question gets a **Don't ask again** box, and Settings → Code → Phones and browsers
  a choice of what a browser signed in to the account gets without asking (default: ask). Letting browsers in without
  asking trusts the account and the service with the computer's Code, so it stays a choice the person makes, with a
  notification each time a browser gets in that way (docs/product/remote.md#asking-once). Pairings made through the
  account replace each other when the list is full, so it never fills with ones the browsers lost.
- **Remembered approvals:** reading a folder, opening a link, the clipboard, a screenshot and an MCP tool in a chat can
  be allowed without asking, kept until removed in Settings → Chat → Allowed without asking
  (docs/product/code.md#remembered-approvals).
- **Commands and writes, per command** (owner's choice, same day): computer access's question gets **Always run this
  command** and **Always allow writing this file**. They cover only that exact command text in that exact folder (with
  the keys tick as it was that time) or that exact file, so a prompt injection can't ride on an approval with a
  changed argument; any other command or file asks. Prefixes and patterns were left out for that reason. The rule in
  AGENTS.md that forbade any "always allow" here now says this instead.

## 2026-12-10: No em dashes in replies or in the app

- **Why:** the owner finds that they make replies and the app read as machine-written.
- **Rewritten as the reply streams, not only asked for.** Models of every family slip on a style instruction, so the
  shared reply reader swaps a dash between words for plain punctuation. A comma is sometimes less elegant than the
  sentence the model would have written without the dash; that is the price of a rule that holds for every model.
- **Never in code or in text that has to stay exact** (docs/product/web.md#no-em-dashes).

## 2026-12-10: Counting installed copies without an id

- **Why:** the owner wanted the console to show how many copies of the desktop app are installed, guests included, and
  the version each is on, the way large apps do. Downloads don't answer it: they count bots and repeats, and say nothing
  about what people still use.
- **Days since the last report, not an id.** Chrome's updater counts this way. A copy says at most once a day how many
  days ago it last did, so the server can count it once in any range up to 30 days, and the version it came from, so the
  count moves with updates. Only daily totals are stored. A random id per install, which many apps use, would have given
  the same numbers and a record of each person's copy.
- **A request of its own, not part of the update check.** The check still sends only version and system, and turning
  the count off can't cost anyone their updates.
- **On by default with the existing switch,** which did nothing in the desktop app before. The Privacy Policy says what is
  sent and that totals can't be taken back, since nothing links them to a copy.
- **Not counted:** versions up to 0.1.1, and `ngtr` installed alone, which never calls us unless someone signs in. The
  console shows signed-in devices by version and the downloads from GitHub and npm beside the count.

## 2026-12-10: The admin console opens on how many people use the app

- **Problem (owner):** the console was hard to read, with a dark rail, boxes inside boxes and ten sections in four
  groups, and no page said how many people use the app with guests included.
- **Plain instead of a look of its own.** One flat page, no panels, one typeface, a menu of words; colour only in charts,
  where it means guests or signed in. The **Admin** tag and the menu tell it apart from the product
  (docs/product/admin.md#look).
- **Guests and signed-in people are told apart by a yes or no on the app's pageviews.** Taking accounts away from
  visitors would have been wrong: one counts browsers, the other accounts, and the desktop app is only in the second.
  The account is never stored with a visit, so the promise that statistics aren't linked to accounts holds. The Privacy
  Policy and the Analytics choices dialog say it; visits from before are shown as not known rather than guessed.

## 2026-12-10: Local Anywhere, the computer's models from a phone

- **Why:** the owner wants people to use the models on their computer from their phone, through the website, under a name
  to advertise. LM Studio offers it for iPhone and iPad through its own app; a web page covers every phone with nothing
  to install.
- **The phone relay, not an open port or a tunnel.** It already pairs devices end-to-end encrypted, works behind any
  router, and leaves the computer with nothing listening for the internet.
- **The app's own requests, forwarded to the app's own server.** Replies, tools, reasoning and resuming stay one
  implementation; a second chat API for phones would have drifted from it.
- **An allowlist on the computer, and pairings of their own.** A device paired for models can't see Code, hosted models or
  keys, and the computer builds each forwarded request from known fields. A page that went wrong can use the models and
  nothing else.
- **Off until turned on**, and the computer sleeps as usual unless asked to stay awake.
- **No search by meaning in documents for these chats:** the embedding server is ours, and the text would have left the two
  devices for it.
- **Cursor stays out of the comparison table.** It is a code editor: most rows wouldn't apply, and an eighth column
  doesn't fit a phone. A comparison of coding agents would be the place.

## 2026-12-10: The account is part of Settings

- **Why (owner):** the account had a page of its own beside Settings, with its own menu and its own "data" section, so
  people had to know which of the two held what they wanted.
- **In Settings, not the other way round.** Settings opens over the chat for everyone, guests and the desktop app included;
  the account adds sections to it when someone is signed in. Export and deletion sit in **Your data**, next to the chats'.
- **`/account` stays as an address** that opens Settings on the right section: emails already sent, installed desktop apps
  and Google's way back use it.

## 2026-12-10: Thinking stays folded until it is clicked

- **Why (owner):** the box opened itself while a model was thinking, filled the screen with text most people don't read, then
  folded when the answer began. The pill still says **Thinking…** while it works, and a click shows all of it, then or later.

## 2026-12-11: No GitHub Sponsors

- **Why (owner):** GitHub Sponsors pays out through Stripe, and Stripe needs a registered business or a sole-trader
  registration the project doesn't have. The roadmap item is dropped and its issue closed.
- **The Donate dialog stays** the one way to give (docs/product/web.md#donate); no `.github/FUNDING.yml` is added.

## 2026-12-11: A local API for other apps

- **Why:** the desktop app is the main product and local models are the default; editors and coding tools on the same
  computer should be able to use those models without a second model server (docs/product/local-models.md#a-local-api-for-other-apps).
- **A second listener in front of the gateway, not the gateway itself.** The gateway's secret changes each launch and
  belongs to the app's window; the API has its own key, made once, kept in the keychain and replaceable, and passes
  requests on with the gateway's secret. Turning the API off closes its socket; the app's own models never depend on it.
- **Security review (2026-12-11):** loopback only; the `Host` must be a loopback name with the port (DNS rebinding);
  requests with an `Origin` are refused unless the page is listed exactly (no wildcards, none by default), and only a
  listed page gets CORS headers; the key is compared in constant time; the caller's headers never reach the engine;
  without a keychain it can't be turned on. Tested as a table of refusals (`local-api-rules.test.ts`) and end to end
  (`local-api.test.ts`).
- **Engines decide the formats.** llama-server answers OpenAI-style and Anthropic-style requests itself, so the gateway
  passes those paths on instead of translating; MLX's server answers OpenAI-style only and the gateway says so.
  Embeddings and speech wait for an engine process started for them (#83).
- **Port 11800 by default,** away from the ports other local servers use (Ollama 11434, LM Studio 1234, llama.cpp 8080).

## 2026-12-11: ngtr scales images with pure JavaScript

- **Why:** the web app, desktop Code and the extension scale attached images to `MAX_IMAGE_SIDE` with a canvas; `ngtr`
  runs in plain Node and sent them at full size.
- **Jimp's PNG, JPEG and GIF codecs and its resize** are bundled into `ngtr`'s one file (about 1.4 MB more), so the npm
  package keeps no native parts and works the same on every system. The system's own tools (`sips`, PowerShell) would
  differ by system and Linux has none for certain. WebP has no pure-JavaScript decoder and goes as it is.

## 2026-12-11: A server without a screen approves a device with a code in its terminal

- **Owner's decision.** When a server without a screen shares its local models through Local Anywhere (once `ngtr serve`
  runs the agent host there, [#62](https://github.com/NeuralGTR/NeuralGTR/issues/62)), a new device is let in from the
  server's terminal: it prints the pairing link and code there (what the desktop app shows in its window), and a device
  that asks through the account is approved by the six-digit code both sides show, typed or confirmed in that terminal.
- **Why:** the desktop app's native dialog is the person at the computer saying yes; on a server the terminal that
  started `ngtr serve` is the same person. A web page or the account service approving it would let whoever holds the
  account, or the service, into the server's models without anyone at the server.
- **Not built yet:** it waits on `ngtr serve`. Until then a server can't share models
  ([local-anywhere.md](../product/local-anywhere.md#limits)).

## 2026-12-11: Projects reach Code, and can be shared

- **What:** a project has its own page (chats, files, instructions, project memory) and can be linked to a Code folder
  on each computer: Code turns there get the project's instructions and memories, and the project's chats get a short
  summary of recent Code sessions. A project can be shared with other accounts (behind `NEURALGTR_SHARED_PROJECTS`).
- **Why link by computer and Code project id:** a Code project is a folder on one computer, and paths never leave it
  ([sync.md](../product/sync.md#code-sessions)); the account knows each computer's id, so a synced project can name a
  folder per computer without a path. Synced Code sessions carry only their project's name, so the page matches them by
  computer and name.
- **Why the project's context goes with your own instructions in Code:** that text already reaches a running session as a
  dated note when it changes (instruction updates), so an edit on the project's page needs no new mechanism.
- **Why chats in a shared project stay private until shared:** joining someone's project shouldn't expose chats people
  had there before, or their memories. Sharing a chat with the project reuses shared chats, with the project's people as
  its members, so moderation, reports, limits and encryption are the same.
- **Why the last change wins:** projects change rarely and by few people; merging text is more than this needs now.

## 2026-12-12: Hosting a model for other people, two ways

- **What:** a person can let others (friends, a family, a team, a small business) use a model they run, in two ways.
  **Guests on Local Anywhere:** the desktop app invites a person by link to the computer's local models, with a daily
  limit and an end date ([local-anywhere.md](../product/local-anywhere.md#sharing-with-other-people)). **Shared models:**
  an account shares one of its connections with other accounts by invite link, with a daily limit per person
  ([sharing.md](../product/sharing.md#shared-models)), behind `NEURALGTR_SHARED_MODELS`.
- **Why both:** guests keep messages end to end encrypted and need no account, but the computer must be on; a shared
  connection works with the host's computer off and for models that run elsewhere, but its messages pass through our
  server to the host's provider. The owner chose both.
- **Why the computer or the server keeps the limits:** a limit in the guest's or member's app could be skipped. The
  computer checks each guest message before the model sees it; the server claims a member's request in one statement
  before sending it, so two requests at once can't both take the last one.
- **Why shared connections are chat only:** images, video and realtime voice cost the owner much more per request and
  can't be counted the same way; they can be added with their own limit later.
- **Why the invite token is in the link's `#` part and kept as a hash:** the part after `#` never reaches a server's
  logs, and a database leak doesn't give working invites.
- **Terms and privacy policy** say what the host sees and is responsible for (`LEGAL_VERSION` 2026-12-12).

## 2026-12-12: Quick word rules in more languages

- **What:** the word rules that decide without a model (Auto search, recency, asking for the place, visual answers,
  small-talk titles, memory hints, the cited-answer check) are tables of phrases per language in
  `web/src/lib/text-languages.ts`: English, Spanish, Portuguese, French, German and Italian
  ([web.md](../product/web.md#rules-in-other-languages); issues #77, #78, #80). Thinking written into the reply
  (#79) followed, from real samples of the hosted models in those languages.
- **Why tables matched on the message:** every language is tested at once, so a three-word message needs no language
  detection, and the interface language says nothing about what someone types. A language no table covers falls
  through to the model, as all of them did before, which keeps the rule that nothing depends on the rules firing.
- **Why these languages:** the most used ones written in the Latin alphabet, where the same word-boundary approach
  works. Languages without spaces between words (Chinese, Japanese, Thai) need another kind of rule.
- **Why the cited-answer check reads the reply's language:** grammar words and German noun capitals depend on the
  language, and another language's grammar word can be a name in English ("Ela", "Lei"), so those words are skipped
  only in text written in that language.

## 2026-12-15: Update check

The weekly check, run with the owner's go-ahead.

- **Packages:** Python: FastAPI 0.168, uvicorn 0.57, huggingface-hub 2.7, ruff 0.17.7 and smaller bumps (`uv lock
  --upgrade`). Web app: Next.js 16.5.1, next-intl 4.17, the Anthropic SDK 1.21, SimpleWebAuthn 14.2, PGlite 0.6.3,
  eslint 10.17. Desktop app: Electron 45.7, jimp 2.3.1, typescript-eslint 8.76. Both extensions: eslint and
  typescript-eslint. `cargo update` in the terminal service and the input helper (patch releases only; `zbus` still 5.x);
  the Windows sandbox had nothing to update.
- **MLX engine:** re-pinned with `node desktop/scripts/pin-mlx.mjs` (uv 0.13.15; mlx-lm 0.32.2 and Python 3.13.18
  unchanged). **llama.cpp:** v1.1.1 (b12977) is still the newest stable release.
- **Held, unchanged:** TypeScript 6.0 (TypeScript 7.0 is out, but typescript-eslint 8.76 still accepts only below 6.1);
  `zbus` 5.x; `@types/vscode` stays at 1.146 to match the VS Code extension's `engines.vscode` (types newer than the
  oldest VS Code it supports would let it call APIs that version lacks).
- **Still current:** every GitHub Action and Docker tag, Node 26, Rust 1.100.1, Python 3.15 (3.16 is in alpha).
- **Audits:** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app and both extensions. In the desktop
  app, the same 11 moderate `glob` 7 advisories as on 2026-12-07 (the packaging makers still need `@electron/asar` 3).
  The `tar` override stays: `@electron/rebuild` 4.2.1 still uses node-gyp 12, which asks for tar 7.
- **Comparison table:** no change found in the compared products' pages since the 2026-12-10 check; `COMPARED_AS_OF`
  stays 2026-12.

## 2026-12-15: Hybrid post-quantum pairing for phones and browsers

- **What:** pairing a phone or browser with the desktop app (Code on your phone, remote control, Local Anywhere) now
  makes its key from X25519 and ML-KEM-768 together (v2), instead of ECDH P-256 alone. Details:
  [phone.md](../product/phone.md#the-channel).
- **Why:** Chrome said on 2026-12-03 that it will stop trusting CA keys on ECDSA P-256 from 2027-03-15, and it urges
  hybrid post-quantum key exchange (X25519MLKEM768). The CA rule doesn't reach our pairing, which isn't TLS, but the
  risk behind it does: our relay carries pairing traffic, and someone who records it now could open it once quantum
  computers break elliptic curves. A hybrid holds while either half does. AES-256-GCM and HKDF-SHA256 stay. The web
  app's own TLS already negotiates X25519MLKEM768, and its certificate chain has no P-256 CA key.
- **Shape:** the ML-KEM key (1,184 bytes) would make the QR code too dense to scan, so the link keeps a 32-byte X25519
  key and the ML-KEM key travels in the phone's `join`; the computer answers with a `welcome`. One more message, the
  same link size.
- **Library:** browsers' Web Crypto has no ML-KEM yet, so X25519 and ML-KEM come from `@noble/curves` and
  `@noble/post-quantum` (MIT, pure JS, no other dependencies), the same code in every browser and in Node. Move to
  Web Crypto's ML-KEM once browsers ship it.
- **Compatibility:** a phone still joins a v1 (P-256) link from a computer on an older app; new offers are v2 only.
  Existing pairings keep their key. Drop v1 joining once desktop versions before v2 are no longer in use.
- **Unchanged:** Web Push keeps P-256 (RFC 8291 and RFC 8292 require it), and passkeys keep accepting ES256, which
  nearly every authenticator uses.

## 2026-12-18: Local models on a server, from the app's own code

- **What:** `ngtr models serve` runs the desktop app's local models without the app, on a Linux server or in a
  container, with a systemd unit and a Docker image in `deploy/local-models/`
  ([local-models.md](../product/local-models.md#running-on-a-server), [#95](https://github.com/NeuralGTR/NeuralGTR/issues/95)).
- **Why one implementation:** the model list, downloads, the context each model gets and loading on request moved out of
  the Electron module into `desktop/src/local-core.ts`, which the app and `ngtr` both import. A second copy would drift
  in the rules that decide whether a model fits or which file is downloaded.
- **Why in `ngtr`:** it is already the command people install on a computer without the app (npm, Homebrew), and it
  already bundles the desktop's Node code. Ollama's server is one binary for the same reason.
- **Why the key is always required, on loopback too:** the same rule as the app's local API; a server is more often
  shared than a laptop, and one rule is easier to reason about than two.
- **Why another address needs `--allow-network` beside `--host`:** a typo or a copied command line shouldn't open the
  models to a network. Ollama opens with one variable (`OLLAMA_HOST`); we ask for two. Beyond loopback the `Host` check
  can't know the server's names, so it is dropped there and the key guards it.
- **Why the key is a 0600 file, not the keychain:** a server has no keychain. A file only its owner reads is how SSH and
  most services keep such keys; the server refuses to start if others can read it.
- **Why the image builds `ngtr` from source and isn't published yet:** it then matches the commit it was built from with
  nothing fetched but the pinned llama-server (checked by SHA-256). Publishing to a registry needs an account and a
  signing decision, which are the owner's.
- **Why Ubuntu, not Alpine:** llama.cpp's Linux builds are made on Ubuntu against glibc.

## 2026-12-18: OpenAI's Responses API, translated in one place

- **What:** with `NEURALGTR_OPENAI_RESPONSES=1`, the OpenAI preset's chats go through `/v1/responses` instead of
  `/v1/chat/completions` ([providers.md](../product/providers.md#openai-responses-api), [#22](https://github.com/NeuralGTR/NeuralGTR/issues/22)).
  Every other provider keeps Chat Completions.
- **Why:** OpenAI recommends the Responses API for new work and keeps Chat Completions supported; its reasoning
  models can only carry their reasoning between tool calls there, some models are served only there, and its newer
  models call tools on Chat Completions only without reasoning (OpenAI's migration and reasoning guides, read
  2026-12-18).
- **Why translate on the server, not change the app's format:** the page, the agent loop, `ngtr`, the extension and
  the desktop relay all read Chat Completions chunks, as they do for Anthropic (`anthropic.ts`). One file
  (`lib/server/providers/responses.ts`) turns the request into Responses items and the event stream back into chunks,
  and every caller already reaches it through `providerChat`.
- **Why stateless (`store: false`) and no `previous_response_id`:** OpenAI would otherwise keep the conversation for
  30 days, which Chat Completions doesn't, and a stored response ties the next request to one key and one model. The
  full conversation goes each time, with the same `prompt_cache_key` keeping its prefix cached.
- **Why the reasoning is kept in memory, briefly:** the encrypted reasoning items are what lets a reasoning model go
  on from its own thinking after a tool call. Keeping them in the server for 30 minutes, keyed by a hash of the
  connection and the call ids, needs no change to how chats are stored, and they are opaque to us (only OpenAI can
  read them). Carrying them across turns of a saved chat would mean storing them with the chat; that is left for
  later.
- **Why behind a setting:** the fixtures are written from OpenAI's published format, not recorded from the live API,
  and every OpenAI user would take the new route at once. Turn it on after a check with a live key, then remove the
  setting.
- **Why fall back to Chat Completions:** an endpoint without `/responses` or a model the Responses API doesn't serve
  should keep working as before rather than fail.

## 2026-12-18: `ngtr launch` sets tools up for one run, not in their settings

- **What:** `ngtr launch <tool>` starts Claude Code, Codex CLI, opencode, Aider, Qwen Code or any command on a local model
  through the desktop app's local API ([local-models.md](../product/local-models.md#starting-a-coding-tool-on-your-local-models),
  [#92](https://github.com/NeuralGTR/NeuralGTR/issues/92)).
- **Why only the environment and arguments of that run:** every tool here can be pointed at a server that way (Codex with
  `-c` overrides, opencode with an inline config). Writing their settings files would mean merging into formats we
  don't own, backups and an undo command, and would leave the key in a file the tool may sync or share. Started this
  way, the user's own setup of each tool is untouched and keeps working on its usual provider outside `ngtr launch`.
  Ollama's `ollama launch` writes profile files for some tools; we take the same tools without that.
- **Why the user pastes the key once:** the app keeps it encrypted with the keychain through Electron, which `ngtr` (plain
  Node) can't open, and handing it to any program that asks would make the key pointless. `ngtr` keeps the pasted key
  in a file only its owner reads (`0600`), as it keeps its own account token, or takes `NGTR_LOCAL_API_KEY`.
- **Why the key never goes in an argument:** other users of the computer can read a process's arguments; only the child's
  environment gets it, and printing masks it.
- **Why the model list says each model's paths (`endpoints`):** a tool sends one format, and an embedding model, or an
  MLX model for Codex's Responses API, would fail on its first request. An addition to the list, ignored by clients
  that don't read it.
- **Why Goose and Continue aren't in it:** Goose's documentation of its variables couldn't be reached to check, and
  Continue is an editor extension that reads only its config file, so there is nothing to start.

## 2026-12-18: GitHub Copilot as a provider: no model API for third-party apps

- **Finding** (read 2026-12-18): GitHub Models, the one OpenAI-compatible API on a GitHub token, was fully retired on
  2026-07-30 (docs.github.com/en/rest/models/inference). GitHub documents no third-party access to the Copilot API or to
  Copilot's own OAuth client, and no OAuth scope grants it. The documented route for apps is the **Copilot SDK** (MIT,
  generally available; docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate): it takes the user's own
  token from the app's own OAuth app (`gho_`/`ghu_`) or a fine-grained token, counts each prompt against the user's
  Copilot plan, and is an agent runtime (sessions, Copilot's own planning and tools), not a chat completions API.
- **Decision:** no Copilot preset and no workaround (reusing an editor's client id or calling the Copilot API directly).
  Fitting the SDK in as a provider means running its runtime and turning its sessions into our chat stream with our own
  tools; that is a design for the owner on [#97](https://github.com/NeuralGTR/NeuralGTR/issues/97).
- **Owner's call (2026-12-18): not now.** The SDK is a second agent with its own planning and tools, so NeuralGTR's
  tools, permissions, rewind and Code features wouldn't apply to its turns, and every feature would need a Copilot
  special case. #97 is closed as not planned; it comes back if GitHub offers a model API that third-party apps may use.

## 2026-12-18: Sign in with a provider plan, where its terms allow it

What each provider says about a third-party app signing in with a consumer plan instead of an API key (read
2026-12-18; [#98](https://github.com/NeuralGTR/NeuralGTR/issues/98)):

| Provider | Answer | Source |
| --- | --- | --- |
| Anthropic (Claude plans) | Forbidden: third-party developers may not offer Claude.ai login or use plan credentials; use API keys | code.claude.com/docs/en/legal-and-compliance; Consumer Terms (effective 2025-10-08) |
| Google (Gemini CLI, Code Assist, Google AI plans) | Forbidden: using the services behind Gemini CLI from third-party software violates its terms | geminicli.com/docs/resources/tos-privacy (updated 2026-04-10); Gemini API terms (2026-03-23) |
| OpenAI (ChatGPT plans) | Allowed for open-source and locally run apps ("Sign in with ChatGPT" plan usage); a paid or remotely hosted app needs OpenAI's interest form | developers.openai.com/siwc/token-sharing-open-source |
| GitHub Copilot | Only through the Copilot SDK (entry above) | docs.github.com/en/copilot |
| OpenRouter | Its OAuth PKCE issues a credit-billed key, not a plan; a possible "Sign in with OpenRouter" later | openrouter.ai/docs/use-cases/oauth-pkce |

- **Decision:** only ChatGPT plans qualify, and only in the desktop app (local; the hosted web app would need OpenAI's
  form). It is to be built behind `NEURALGTR_PLAN_SIGNIN`, off by default: PKCE with a loopback redirect on 127.0.0.1,
  the client registered on first sign-in, tokens sealed with the system keychain, refresh and revocation on sign-out,
  the ID token checked against OpenAI's keys, requests through the Responses API (`store: false`, streamed, no sampling
  or output limit), and OpenAI's required words ("Continue with ChatGPT", "Using ChatGPT plan", **Manage usage**).
  Built that way ([providers.md](../product/providers.md#chatgpt-plan)); the owner decides when to turn it on.
- **Why the main process and the relay:** the tokens stay in the one process that already holds the account session and
  the keychain, and the bundled server's request path doesn't change: it sees one more connection, as it does for the
  account's providers. The Responses translation is the web app's (`responses.ts`), bundled into the main process.
- **Before turning it on by default:** check it with a real plan, and add OpenAI as a processor of plan chats to the
  Privacy Policy if its wording about connected providers doesn't already cover a sign-in (bumping `LEGAL_VERSION`).

## 2026-12-18: CUDA and ROCm as optional engines, Vulkan staying the default

- **What:** on a computer with an NVIDIA or AMD GPU the app offers llama.cpp's CUDA or ROCm build as a download beside
  the bundled Vulkan one; `ngtr models engine` does the same on a server
  ([local-models.md](../product/local-models.md#faster-gpu-engines), [#96](https://github.com/NeuralGTR/NeuralGTR/issues/96)).
- **Why optional:** the bundled build is about 40 MB and runs on every vendor's GPU. CUDA 13's build with its runtime is
  about 680 MB (CUDA 12's about 770 to 830 MB, ROCm's about 310 MB), would be dead weight for everyone else, and only
  works with the vendor's driver.
- **Why only llama.cpp's official builds:** they are pinned by SHA-256 like the bundled one, so nothing unpinned runs.
  Where llama.cpp publishes none (ROCm on arm64, CUDA 12 on Linux arm64) we offer nothing rather than build our own; a
  user there can point the server at their own build (`NEURALGTR_LLAMA_SERVER`).
- **Why CUDA 13 first, CUDA 12 as well:** CUDA 13's build is smaller and newer but needs driver 580 and drops GPUs
  older than Turing; CUDA 12's covers older drivers and GPUs. The driver version and compute capability from
  `nvidia-smi` pick one.
- **Why the device check and the fallback:** a CUDA or ROCm build that can't load its backend still starts, silently on
  the CPU, which would be slower than Vulkan. `--list-devices` after the download shows whether it sees the GPU; a crash
  while loading a model sends that request and the ones after to the bundled engine, so a driver update can't leave
  local models broken.

## 2026-12-18: Cloud coding starts as a tools-only worker behind a broker

- **The loop and model calls stay on the user's side.** The sandbox runs only `ngtr cloud-worker`, which answers
  allowlisted, read-only tool requests over the encrypted relay. A third party's machine never gets a model key, an
  account token or a transcript, which settled the owner's question in #51. The cost: a turn pauses while the user's
  side is away, so "keeps going with the computer closed" waits for a later version.
- **The pairing is reused, one-use.** The worker joins as the device side of the same hybrid pairing phones use; the
  user's side accepts the first join only and checks the worker's `ready` (run, session, commit) before sending it
  anything. The invitation passes through our server and the provider, so, like pairing through the account, they are
  trusted not to use it; with read-only tools on public code the most they learn is which files are read.
- **The worker fences its own network** (`fenceNetwork` installed as the process's `fetch`): only its relay room, no
  credentials. An adapter must also limit egress at the provider; the fence covers the worker's own code.
- **Caps live in the database.** One run per account until the provider confirms deletion is a partial unique index, so
  a second tab or a direct request can't race it; the full quoted maximum is reserved before `create`; spend is capped
  per account and per server per month. Delete is keyed by our run id, so the sweep after a crash is idempotent.
- **No paid provider and no Privacy Policy change yet.** The flag stays off until the owner chooses a provider, names
  it in the Privacy Policy and Terms (with `LEGAL_VERSION`) and runs the manual test (#71). The `fake` and `local`
  providers are refused in production.

## 2026-12-18: Importing Safetensors weights with llama.cpp's converter, run by uv

- **What:** `ngtr models import` makes a GGUF from a Hugging Face repository or a folder of Safetensors weights with
  llama.cpp's `convert_hf_to_gguf.py` and `llama-quantize` ([local-models.md](../product/local-models.md#importing-safetensors-weights),
  [#93](https://github.com/NeuralGTR/NeuralGTR/issues/93)).
- **Why llama.cpp's own converter:** it is what makes the GGUF files everyone uses, it knows hundreds of architectures,
  and a model it converts runs on the llama-server we bundle from the same build. Writing our own would lag it.
- **Why pinned to the source archive of the bundled build, by SHA-256:** the converter and llama-server must agree on
  the format, and the script must be exactly the one we checked. GitHub's tag archives have given the same bytes for
  years; if one ever changes, the import refuses it rather than running something else.
- **Why `uv`, and not a bundled Python:** the converter needs PyTorch and transformers, about 1 GB, which most people
  never use; bundling them would triple the app. `uv` installs them on first use from the release's own requirements,
  in its cache, and is already how Python is run in this project. Its packages come from PyPI and PyTorch's index over
  HTTPS, without per-file hashes: hashing every PyTorch wheel per system, as the MLX engine's few packages are, isn't
  practical. The script that runs them is the pinned one.
- **Why only data files from a repository:** the converter loads tokenizers trusting a repository's code; never
  downloading `.py` files, refusing pickled weights, and running it with Hugging Face offline keeps a repository from
  running code on the computer.
- **Why Settings comes later:** the desktop's local models module was being split for `ngtr models serve` at the same
  time; the import's code is in plain Node (`src/local-convert.ts`) so the app's IPC and page can drive the same
  machine next.

## 2026-12-18: The Responses API and ChatGPT plan sign-in on before a live check

- **What:** the owner turned both on for everyone without waiting for a test with a real OpenAI key or ChatGPT plan:
  every OpenAI connection now goes through the [Responses API](../product/providers.md#openai-responses-api), and the
  desktop app always offers **Continue with ChatGPT** ([ChatGPT plan](../product/providers.md#chatgpt-plan)).
  `NEURALGTR_OPENAI_RESPONSES` and `NEURALGTR_PLAN_SIGNIN` are gone.
- **Why it is safe enough:** the Responses route falls back to Chat Completions when the API isn't there for a model,
  and its translation is tested against OpenAI's published event format. The plan sign-in only does anything for someone
  who presses **Continue with ChatGPT**, and API keys work as before beside it.
- **Legal:** the Privacy Policy and Terms now say that a ChatGPT plan's chats go from the computer to OpenAI under its
  policy, that the sign-in stays in the computer's keychain, and that a plan's use counts toward its limits
  (`LEGAL_VERSION` 2026-12-18).
- **Still to do:** one real check of each; a problem found then is fixed in the next release.

## 2026-12-18: Every finished feature visible in the app

- **What:** the owner asked that every feature have its control in the app, since features behind a switch don't feel
  like they exist. Shared projects and shared models lose their switches (`NEURALGTR_SHARED_PROJECTS`,
  `NEURALGTR_SHARED_MODELS`) and are on for every signed-in account, like the Responses API and ChatGPT plan sign-in in
  the entry above, without the try with real accounts that was planned first; a problem found later is fixed in the next
  change.
- **Why that is safe enough:** both were built with their server checks and limits tested, and the Terms and Privacy
  Policy already describe them. Cloud coding stays off: it has no paid provider yet and can't work without one.

## 2026-12-19: Modal for cloud computers, and one hosting budget the app enforces

- **What:** cloud coding's provider is Modal Sandboxes (`web/src/lib/server/cloud/modal-provider.ts`,
  [cloud-coding.md](../product/cloud-coding.md#modal)), the same account that runs the hosted models' GPUs. Everything
  the web app spends there has one monthly amount, $23 by default (`NEURALGTR_HOSTING_BUDGET_USD`,
  [hosting.md](../operations/hosting.md#the-hosting-budget)), and the per-account allowance defaults are strict
  (10 minutes per 5 hours, 20 a week, guests 2 per 5 hours; cloud computers 3 runs a day, $0.25 an account and $2 the
  server a month).
- **Why Modal:** it has every need of the provider interface (a launch secret, a hard expiry it enforces, an outbound
  allowlist, deletion it confirms, published prices) and $30 a month of free credits with no end date, which the
  hosted models already use. Daytona ($200 once) and E2B ($100 once, one-hour sessions) only last until their credit is
  gone.
- **Why the app keeps its own budget:** the owner asked that the free credits last 10 to 20 people and that the card on
  file is never charged. Modal bills use past the credits to the card, and the per-account allowance counts model time,
  which misses most of what a scale-to-zero GPU bills for a light user (the start and the idle tail). So the meter
  counts GPU awake time per server and the cloud runs' charges, and stops the hosted models and cloud computers before
  the credits run out, failing closed. $23 leaves room for storage beyond Modal's free storage, network egress and the
  estimate's error. Modal's own workspace spend limit at $0 stays the hard stop at the provider (owner's setting).
- **Defaults, not settings in the database, carry the strict allowance:** a site whose admin saved Admin → Settings
  before keeps its saved values; the hosting budget holds either way.

## 2026-12-19: The desktop update rollout is set in the admin console

- **What:** the staged rollout's length (7 days by default, 0 to 14) and a **Release to everyone now** for the current
  release are admin settings, sent to the app in the update feed (`rolloutDays`). The owner first asked for instant
  updates, then kept the week and asked for this control instead, as Google Play, App Store Connect and opencode's
  update service (a length per channel) offer.
- **How:** each copy still decides on its own computer from its random group, so the feed learns nothing about it; only
  the length moved to the server. A feed without the field (no accounts, or an older server) means 7 days, and copies
  on 0.4.0 or older ignore the field, so nothing changes for them.

## 2026-12-19: Real marks for every provider and connector, or none

- **Owner's request:** Settings → Models showed many providers with a letter on a coloured tile, which looked like a
  made-up logo, and Settings → Connectors had no logos. Every one gets its real mark, or no logo at all.
- **Sources and licences:** providers and model makers from LobeHub Icons (`@lobehub/icons-static-svg` 1.107.0, MIT);
  connectors from Simple Icons (`simple-icons` 16.41.0, CC0-1.0, with each brand's colour) or LobeHub Icons where Simple
  Icons has none. Only the SVG paths are copied, by a script, into `web/src/components/ui/brand-marks.ts`; no package
  is added.
- **No mark, no logo:** a service neither set has (Scaleway, LiteLLM, llama.cpp, Jan; monday.com, Close, Semgrep, Jam,
  Context7, DeepWiki, Amplitude, Canva, Apify, Kiwi.com) shows a plain server symbol on a quiet tile, never a letter or
  a mark drawn by us. Custom servers keep `</>`.
- **Loading:** the marks are about 35 KB compressed, so `brand-tile.tsx` loads them with `import()` the first time a
  tile shows; the website imports only `provider-logos.tsx`, which stays small.
- **Trademarks:** as in "Provider logos" above: used only to name the service a key or connector reaches, unaltered.

## 2026-12-19: Connectors kept in the account, with or without their sign-ins

- **Owner's request:** choose per connector between keeping it in the NeuralGTR account and keeping it on this
  computer only, with no account needed. Asked which of two designs, the owner chose to offer both: the account keeps
  only the connector's name and address (each computer signs in itself), or those and its sign-in.
- **Why sign-ins reach only the desktop app:** provider keys saved in the account never come back out, because the
  server uses them itself. A connector runs in the desktop app, which needs the token, so `/api/connectors` answers
  only a desktop session (held by the main process) and the window can't reach it. The Privacy Policy says so.
- **Why the list is tied to the account it was kept in:** the app removes a kept connector when the account's list
  no longer has it (removed on another computer). Signed in to another account, that list would remove everything,
  so kept connectors count as kept only on this computer there.
- **Known limit:** a connector removed while signed out or offline comes back on the next sync, since the account's
  copy still has it. Moving it to **Only on this computer** first takes it out of the account.

## 2026-12-19: Cloud sessions: the main process holds the link, only the window starts a run

Code sessions whose tools run on the cloud computer ([cloud-coding.md](../product/cloud-coding.md#sessions-on-the-cloud-computer),
[#106](https://github.com/NeuralGTR/NeuralGTR/issues/106)), behind `NEURALGTR_CLOUD_SESSIONS` in the desktop app.

- **The main process holds each session's link**, not the window and not the agent host. The window never joins the
  relay as a computer (`relayPath` still refuses it), and `/api/cloud/runs` was not added to `accountRoute`: the main
  process calls the broker with the app's account sign-in (`accountJson`), so the page never holds the account token or
  the pairing's private key, and a run's link outlives a reload of the window.
- **Only the window may start, stop or list runs** (`code:cloud-start`, `-stop`, `-status`, `-source`, each checking the
  sender with `isAppUrl`). The agent host may only send a cloud session's tool calls (`code:cloud-tool`), so a model, or
  a page or file it reads, can't spend the account's allowance or start a sandbox. Paired phones and browsers reach none
  of these calls, can't send `session.cloud`, and have `cloud` stripped from a `session.create`.
- **A cloud session never falls back to this computer.** `cloud` is stored on the session once, before its first
  message, and never cleared. Every tool of such a session goes to `code:cloud-tool`, which refuses a session without a
  live run with a plain message; the tools that would touch this computer are hidden, and the host's own local calls
  (checkpoints, hooks, MCP, the project map, instructions) are skipped.
- **Commands on the worker run only in bubblewrap with the network off**, refused when it can't run, instead of running
  unsandboxed in the provider's container. The provider's own sandbox and outbound policy still apply around it.
- **Arguments are checked once, at the worker**, per tool (`cleanArgs`: known fields, relative paths, size limits), since
  the worker can't trust the link's other side more than the tool's schema.
- **No Settings → Your data switch:** the notice before every run is the consent, as on the **New cloud computer**
  screen, and the run shows in the session until it's stopped.
- **The relay's origin for a request without `Origin`**: the main process sends none, so the route builds the
  invitation's origin from the forwarded host and protocol, the same address the page would have sent.
- **Limits kept from version 1**: public repositories at one commit, 30 minutes, the broker's caps. Nothing needed to
  change for sessions; one run per account at once still holds.

## 2026-12-20: Six more UI languages, addresses per language, and docs in English

- **What:** the UI is translated into German, French, Spanish, Portuguese (Brazil), Japanese and Simplified Chinese
  (owner's choice), with a language setting in the app, the desktop app and the website's footer. Every page is
  prerendered once per language under `app/[locale]/`; the proxy picks one per request: the website and the docs site
  by the address (`/de/features`), the app's pages by the saved choice or the browser's languages
  ([i18n](../product/i18n.md#addresses)).
- **Why per-language addresses for public pages:** they stay static and cacheable by a CDN, search engines can index
  each language (`hreflang`, the sitemap), and a shared link opens in the language it was shared in. The app's pages
  are never cached, so they follow the setting and keep one address.
- **What is translated:** the UI catalogs and the README, as large open-source apps do (owner, 2026-12-20). The docs,
  `AGENTS.md`, `CONTRIBUTING.md` and the other maintainer files stay in English: translated docs go stale fast and
  most contributors work in English. Every change to English UI text or the README is made in every language in the
  same change.
- **One current language outside React:** `translator()` without a locale reads the current one at each call, set by
  `startLocale` where a page or process runs in one language (ngtr, the extensions, the desktop main process). The
  server never sets it; route handlers answer in English for now.

## 2026-12-21: The docs site is translated too

- **What:** the docs site's pages come in every UI language (`web/content/docs/<locale>/`), reversing the English-only
  docs of 2026-12-20 for the public docs (owner, 2026-12-21). The internal docs (`docs/`) and maintainer files stay
  English.
- **How they stay honest:** each translation records a fingerprint of the English page it was made from. When English
  changes, the translation shows a note that it may be out of date, with a link to the English page; a page with no
  translation shows in English with a note ([docs-site.md](../product/docs-site.md#translations)). Large docs sites
  that translate (MDN, Vue) work the same way.
- **Kept in step like the UI** (owner, 2026-12-21): every English docs change updates its translations in the same
  change, and every page is translated in every language. The out-of-date note stays as a fallback for console edits,
  which change only the English page.

## 2026-12-21: Google AI Ultra in other apps: approved partners only

- **Finding** (read 2026-12-21; updates the Google row of the 2026-12-18 plan sign-in entry): Google now lets personal
  Google AI Ultra subscribers use their plan in a few other coding agents, OpenCode among them, in a pilot that runs
  through 2027-01-09 (aistudio.google.com/docs/google-ai-plan-in-other-apps). Using the plan in an app that isn't on
  Google's list violates its terms and may cost the user access to the feature for good.
- **How an app gets in:** Google's partner interest form (aistudio.google.com/docs/google-ai-ultra-coding-agent-interest).
  It reviews each submission and sends the integration guide and partner terms to the apps it accepts. Local desktop
  apps, terminal tools and open-source projects are among those it asks for. The pages we read give no sign-in
  addresses, scopes or client registration.
- **Decision:** no Google AI Ultra sign-in until Google approves NeuralGTR, and no workaround (another app's client id,
  or an Antigravity or Gemini CLI login). Gemini keeps working with a Gemini API key.
- **If we're approved:** it fits next to the ChatGPT plan sign-in in the desktop app. The app must then say that these
  chats fall under Google's terms for unpaid services: Google uses them to improve its products and human reviewers may
  read them. That needs a check against [direction.md](../product/direction.md) and the Privacy Policy first.

## 2026-12-21: Automations may run one approved command

- **What:** an automation can have a fixed command of its own (owner, 2026-12-21), where before no automation ran commands
  without the sandbox. The model's own commands in an automation stay refused as they were.
- **Why it is safe enough:** the user reads the exact command, its folder and the sandbox's state in a native dialog the
  page can't answer, and the main process compares a hash of all of it at every run. No model writes or changes the
  command, so a prompt injection in the repository can't reach it. What the command runs can still change (`npm test`
  runs whatever the project says), as with any scheduled job; the sandbox is the answer for a project you don't trust.
- **Not taken:** allowing patterns or a list of commands, since a pattern approved once would cover commands nobody read.

## 2026-12-21: Secrets for commands are typed, not pasted

- **Why:** a key pasted into the chat goes to the model's provider, into the saved session and to synced devices. A
  masked box keeps it in the main process's memory and gives it to the session's commands as a variable.
- **Honest limit:** replacing the value in output stops accidents, not a command that means to leak it. The docs say so.
- **Not saved between sessions:** a store of project secrets would be a password manager of our own; the user's own
  tools do that better.

## 2026-12-21: Each browser chooses what goes through the account

- **Why:** the desktop app had a switch for each thing it does through the account and the browser had none, though the
  privacy promise is the same in both.
- **A cookie per browser, not an account setting:** someone may want sync at home and not on a work computer. The cookie
  lets the server refuse the request itself, so a second tab or an old page can't get around the switch.

## 2026-12-21: ripgrep is bundled

- **Why:** without an installed ripgrep the agent searched with a walk in TypeScript, much slower on a large repository,
  and results differed between computers. It is a mature Rust tool under MIT, about 5 MB per package.
- **Pinned by SHA-256** like llama.cpp, from the project's own releases, and never looked up on `PATH`.

## 2026-12-21: Good features are on by default

- **What:** Code mode and **Use connectors in chats** are on by default (owner, 2026-12-21). Someone who connects an app
  means to use it. Settings saved before the change take the new default once; what the user picks after that is kept.
- **Still off or asked:** what costs money (keeping the prompt cache warm) and the sandbox. A connector call that may
  change something is still asked about each time.
- **Few MCP tools stay direct tools:** up to 8 are sent as they are with Code mode on, since a weaker model calls a tool
  more reliably than it writes a script.

## 2026-12-21: A full context never ends a conversation

- **Why:** a small model could spend its whole reply thinking and write no checkpoint, so nothing was freed, every step
  tried again, and the session ended in the server's error. Other coding agents summarize and go on.
- **How:** the app writes the checkpoint when the model doesn't, and every request is fitted by its measured size with
  the tools counted. This holds for any model, since nothing depends on it writing a good summary.
- **Not taken:** asking the user to start a new session, which loses the work they were in the middle of.

## 2026-12-21: The bundled server writes nothing into the app

- **Why:** Next saves refreshed pages beside its own files, which in the desktop app is inside the installed app. On macOS
  one added file breaks the app's signature. The desktop build now keeps that cache in memory
  ([desktop.md](../product/desktop.md#nothing-is-written-into-the-app)), and the build fails without the setting.
- **Not taken:** a cache folder in the user's data, since the pages are few and quick to make again.

## 2026-12-21: A local model reads a chat's instructions before the first message

- **Why:** a first "Hi" to a 2B model on an M4 took 5.9 s, 5.2 of them reading the 4,964 tokens the app sends before it.
  Later chats reuse them (0.1 s). The engine's settings made no difference: one slot or several, q8_0 or f16 cache, all
  within noise, and writing ran at about the same speed with Ollama's settings (a bare "Hi" there takes 0.3 s).
- **So:** once loaded, the model reads them straight away, and is only then called running
  ([local-models.md](../product/local-models.md#loading-and-unloading)). Measured after: first words 0.1 s after sending.
- **Not taken:** fewer instructions or tools for small models, which would make features depend on the model; and saving
  what was read to disk, which would leave the user's memories in one more file.
- Other apps: Ollama sends only the user's words. opencode finds Ollama's and LM Studio's models and can keep a session's
  cache warm after use, not before.

## 2026-12-22: Speech, transcription and decisions run on llama-server

- **Why now:** speech was waiting for an engine on every system. llama.cpp's server, already bundled, now runs speech,
  transcription and decision models, so nothing new is shipped or kept up to date.
- **What a model does is read from its files**, not from its name or a list of ours, so any such model works.
- **OpenAI's voice names are dropped, other unknown voices are an error.** Most tools send `alloy` without asking; refusing
  it would break them, and silently replacing a name somebody chose would hide a mistake.
- **Not taken:** bundling whisper.cpp or a second speech engine; MP3 output, which would need an encoder shipped with the
  app; and models whose license allows no commercial use in the recommended list (they can still be searched and used).

## 2026-12-22: Your own local models are a layer over a base

- **A custom model is a name, instructions and settings applied in the gateway**, not a new model file as in Ollama: no
  weights are copied, and one loaded engine answers for the base and everything made from it. Only an adapter needs its own.
- **The model's instructions come before the caller's, and both hold.** Replacing the caller's would break the app's tools
  and Code; dropping the model's would make it an ordinary model.
- **A shared file names its base instead of containing it.** It stays small, and the base's license stays between the
  person who opens it and whoever publishes it. Nothing in it runs, and the editor shows all of it before it is saved.
- **Not taken:** several adapters at once, custom chat templates (they run code in the engine's template language), and
  Ollama's Modelfile format.

## 2026-12-22: MLX conversations can be kept on disk, off by default

- **This changes the choice of 2026-12-21** not to save what was read to disk. The reason still holds (the user's messages
  and memories end up in one more file), so it is the user's to turn on, and the setting says what is kept and for how long.
- **Private chats are never written**, marked with OpenAI's own `store: false`, which other apps can send too.
- **MLX's server is extended by a small script, not forked or patched on disk.** It replaces the server's prompt cache class
  from outside; a new mlx-lm release is checked against it in the weekly update.
- **Not taken:** encrypting the files (gigabytes on every load, in a Python without a crypto library), and the same for
  llama-server, whose slots are saved whole and one at a time.

## 2026-12-22: A launched tool may be given a file of ours, never have its own changed

- `ngtr launch` never changes a tool's own settings files. Several tools take a model for one run only from a file named by
  a documented option or variable: we write that file in a temporary folder only the user can read, naming the key's
  variable and never the key, and delete it when the tool ends.
- **We don't point a tool at another home or config folder:** it would lose the user's sign-in, history and settings. A
  tool that needs that is left out, listed with what it would need.
- OpenClaw starts for one task only, since its chat takes no such option. VS Code gets nothing in its environment, because
  every terminal in it would inherit the key.

## 2026-12-22: Local models in VS Code's Chat go through our extension

- The extension registers a language model provider on the local API, instead of asking users to fill in VS Code's own
  custom endpoint: the key stays in VS Code's secret storage, and a project can't point it at another address.
- The last known models stay in the picker while the API is off, so a chat says why it can't answer. Every chat model is
  offered with tools, since the API doesn't say which can call them.

## 2026-12-22: Claude plans stay out until Anthropic confirms

- **Not taken (owner):** using a Claude subscription in NeuralGTR by starting the user's own installed Claude Code and showing
  its replies. Anthropic's terms forbid other apps from offering Claude.ai sign-in or routing requests through plan
  credentials. They allow signing in to the unmodified Claude Code program, but don't say whether another app may drive it,
  and running it inside a product can need their Commercial Terms (code.claude.com/docs/en/legal-and-compliance, read
  2026-12-22).
- Claude models keep working with an Anthropic API key. Look at this again if Anthropic confirms in writing that it's allowed.

## 2026-12-22: The built-in browser opens websites

The desktop app's agent browser opened only localhost and project files. It now opens any website, with a profile kept on
the computer, shared by the user and the agent.

- **Two kinds of tabs that never mix.** Local tabs keep the in-memory session and the developer tools. Website tabs use the
  saved profile, have no developer tools for the agent, and can't reach this computer.
- **The agent asks per site, reading included,** because the pages are signed in as the user. Steps that may buy, send,
  delete or agree are asked every time and never remembered. The refusals are shared with the Chrome extension
  (`web/src/lib/browser/policy.ts`).
- **Invalid certificates can't be passed.** There is no "go on anyway".
- **Sign-in import reads only what a browser lets its user read.** App-bound encryption on Windows and Safari's protection
  are reported, never worked around.
- **Extensions are unpacked folders the user picks,** copied at approval. No Chrome Web Store downloader: its terms don't
  allow one.

## 2026-12-22: Only Code opens in more windows

- A window keeps the whole chat list in memory and saves it whole, so two windows with chats would overwrite each other.
  There is one main window (chats, settings, Code) and any number of Code windows, up to 10 in all, which never read or
  write chats. A session is a tab in one window only, so its message box and approvals are never in two places.
- **The main process keeps the tabs,** saved with their window and not in the page, so they come back with it.

## 2026-12-22: Our own Office previews, no new dependency

Word, Excel and PowerPoint files are read as data into text, tables and pictures by a small reader over the zip and PDF
libraries we already have. A full converter would run far more code on untrusted files. They show content, not exact layout.

## 2026-12-22: What others write runs apart from the app

- **MCP apps and plugin panels share one sandboxed frame** on an opaque origin, under our own content policy, with every
  message checked. MCP apps are off by default, because a server's page can connect to sites that server names. Panels get
  no network, because a plugin is approved for what it adds, not for where it sends data.
- **Plugins are pinned and nothing in them runs at install.** We read the npm archive or Git commit ourselves instead of
  calling `npm install` or checking the repository out. Only the files `plugin.json` names are kept, which are the files the
  approval's hash covers.
- **An event starts an automation but never feeds its command.** What a server sends is untrusted, so only the agent sees
  it, marked as data. A script runs only while its content is what the user approved.

## 2026-12-22: Three more ways into Code, one protocol

- `ngtr acp`, `ngtr serve` and SSH/WSL are all clients of the same agent host, so permission rules and checks live once.
- **`ngtr serve` listens on loopback,** needs two flags for another address, and pairs browsers with a one-time code.
- **SSH uses the system's `ssh`,** so the user's config and host key checks apply and passwords never pass through us; the
  price is that a new host must first be accepted in a terminal. The other computer uses its own models and account, so no
  key leaves this one.
- Approvals the desktop keeps in native dialogs are asked in the server's terminal or refused, never in a page.
- The official ACP library (Apache-2.0) is used rather than our own.

## 2026-12-22: The desktop app leaves Electron for Rust

Owner's decision. It replaces [2026-11-25](#2026-11-25-neuralgtr-desktop-on-electron) and the "Desktop shell" note of 2026-12-06.

- **What:** NeuralGTR Desktop becomes a native Rust app whose interface is drawn by our own Rust framework, in a repository
  of its own. The framework is meant for anyone's apps, on macOS, Windows, Linux, iOS and Android, and can be driven by an
  AI agent without a screen.
- **Why Electron goes:** every copy carries a browser engine and a copy of our web server to draw one window. The installed
  app is about 730 MB (some 290 MB of that is prerendered website and docs pages the app never shows, which can go sooner),
  and most of a launch is Electron and Chromium starting.
- **Why our own framework:** the app needs long streaming transcripts, code and diffs, accessibility, input methods, phones
  and use by agents in one place, and we want to decide how each works. It costs far more than taking an existing one; time
  isn't the constraint here, quality is.
- **What stays TypeScript:** the agent, its tools and the server (the agent and tools are about 31,000 lines), shared with
  `ngtr` and the browser. They wait on models and commands, so Rust would win nothing there. They run as a separate process and
  the app talks to it over `agent-protocol/v1`, like every other client. Without Electron we ship the Node runtime ourselves.
  The website and the browser app stay React.
- **The Electron app ships until the native one matches it** on macOS, Windows and Linux, and keeps getting features and
  fixes. Only then is it removed.
- **The core comes first** (`app/`, [desktop-core.md](../product/desktop-core.md)), with no interface code in it. Its tests
  replay what the TypeScript host and client recorded, so the two can't drift.
- **Crates:** comrak (BSD-2-Clause) reads Markdown: it has the autolinks, math, callouts and footnotes the web app shows, and
  says whether a code block is closed, which streaming needs; pulldown-cmark has no plain-address links, and the streaming
  parsers are young. `similar` (Apache-2.0) finds line differences. tokio, tokio-tungstenite and rustls carry the connection.
- **Correction:** the 2026-12-06 note gave OpenCode's desktop app, which had moved from Tauri to Electron, as a reason to
  stay on Electron. It has since moved on, from Electron to a native Rust app in its 2.6 release (2026-12-17). What the note
  says about system web views still holds and is why Tauri isn't the answer here either.

## 2026-12-22: The native app's host is the main process's own code

- **What:** the TypeScript behind the native app is the Electron main process's modules, bundled a second time with a stand-in
  for `electron` (docs/product/desktop-core.md#the-app-host). A rewrite would have been cleaner to read, but two versions of the
  sandbox, approvals and account code would drift while both apps ship. An import from Electron that the stand-in doesn't
  have fails the build.
- **Native questions go to the app over the same pipe,** and no clear yes is a no. They are honoured only from a host the app
  started: a server on another computer must never open a dialog or the keychain here.
- **The app reaches the server through a second address with its own key,** not the server's secret, so account requests, the
  language and redirects are handled as for the Electron window.
- **One key in the keychain, not one entry per secret.** The host's files stay as they are and Windows' size limit doesn't
  matter. The key is never replaced when it can't be read.
- **Screen control is told which process is the app's.** `ngtr-input` took its parent for NeuralGTR, which isn't true with a
  host between them: it would have let the agent click in the app's own windows.
- **Crates:** keyring-core and its stores for macOS, Windows and the Secret Service, chacha20poly1305 and base64 (all MIT or
  Apache-2.0).

## 2026-12-22: The native window on Everglass

- **What:** our interface framework is [Everglass](https://github.com/NeuralGTR/everglass) (MIT or Apache-2.0, so any project can use
  it), public by the owner's decision. The app pins it to a commit: it has no releases yet, and an interface shouldn't change under us.
- **The app is built without the framework's agent part.** An agent that could use the window could approve its own
  commands. CI fails if that part gets into the app's own dependencies.
- **Crates:** uuid (MIT or Apache-2.0) names new sessions; the rest comes with Everglass.
- **The look** is the web app's, not one of its own: the first version had Everglass's default colors and font and didn't look
  like NeuralGTR. `style.rs` holds the web app's tokens and icons.
- **Geist** (SIL Open Font License 1.1, `app/crates/ngtr-app/fonts/OFL.txt`) comes with the app, about 190 KB, so the window has the same
  letters on every system. The files are the Latin and Latin Extended subsets that come with Next.js, unpacked from WOFF2; the
  extended ones are renamed "Geist Ext" and "Geist Mono Ext" so both can be loaded. Other scripts use the system's fonts.

## 2026-12-22: The native app's chats are the web app's own code, run without a page

- **The chat loop isn't a library:** it is React hooks (`use-chat.ts` and the ones for sync, sharing, schedules and knowledge),
  which the live website runs too. Taking it apart to share it would have risked every user's chats for an app that isn't
  shipped, and a second version in Rust would have drifted. So the app's host runs the same hooks in a worker thread, with
  React rendering into nothing and a small stand-in for what a page has: storage, requests to the app's own server, and the
  main process's calls ([desktop-core.md](../product/desktop-core.md#chats-settings-and-accounts)).
- **What it costs:** React in the host (about 7 MB of bundle with every language, one more thread) and a stand-in to keep. A
  page feature the hooks start to use must be added there; its tests run the real hooks and fail when one is missing.
- **The window gets its own protocol, `chat-protocol/v1`,** with a snapshot, numbered events and checked commands, not the
  hooks' own shapes. The hooks can be taken apart later without the Rust side noticing.
- **Kept in one SQLite file** (`node:sqlite`) that only the user can read. Provider keys stay in the keychain; the window hears
  only how a key ends.
- **Refused rather than half done:** Python in chats. Its interpreter comes from a CDN and is held in by the browser, and Node
  has no such wall. It needs the command sandbox first.
- **Packages:** react-reconciler and its types (MIT), for development only: the website doesn't load them.

## 2026-12-22: Attachments in the native window

- **The host reads the files with the web app's own code,** so limits, types and refusals can't drift. Only what a page does
  with its canvas (making a picture smaller, drawing a scanned PDF's pages) is asked of the app, as `picture.fit` and `pdf.draw`.
- **Crates:** `image` (MIT or Apache-2.0) reads and writes pictures; `hayro` (MIT or Apache-2.0) draws PDF pages. Both are Rust
  all through: a file from a stranger is read without C code. A file that makes one of them panic is refused as unreadable.

## 2026-12-22: The terminal in the native window

- **The same shell and service,** through the app's host: no second terminal in Rust. The window only draws what the host gives.
- **Lines and letters are the framework's** (`lines`, `on_letters`, `on_text` in Everglass), made for any app.
- **Fixed for both apps:** a command longer than the panel lost its first part, because a carriage return was taken to go back to the
  start of the whole line, not of its last row. And a shell of an app started without a language (from the Dock) broke up letters
  beyond ASCII; it now gets `LC_CTYPE` UTF-8 when neither `LANG` nor `LC_ALL` is set.
- **Crate:** unicode-width (MIT or Apache-2.0) counts how many columns a letter takes.

## 2026-12-22: How the native app is packaged and updated

- **It is "NeuralGTR Native" until it replaces the Electron app,** with an id, data folder, keychain name and feed of its own, so
  trying it can't harm an install people use. Carrying an install over is a step of its own.
- **Our own updater** (`ngtr-update`), not Sparkle and Squirrel: those are two more frameworks with rules of their own, and neither covers
  Linux. Ours is one small crate for all three systems, with one signed answer and the same refusals.
- **An update key apart from the certificates.** Every update is signed with Ed25519, so it is checked the same way on Linux, where
  there is no certificate, and a stolen Apple or Windows certificate isn't enough. The key and feed are fixed when the app is
  built; without them the app never updates itself. Losing the key means people have to install by hand once.
- **On Windows, Inno Setup** (its own license, free to use and ship with) instead of Squirrel: one installer that also is the update.
  A folder per version means the running app's files are never written to.
- **Node 26 only, the current LTS,** from nodejs.org by SHA-256. It sets the oldest macOS to 13.5.
- **Linux is built on Ubuntu 22.04,** so it runs from glibc 2.35 on; an older base would need a toolchain of our own. The arm64
  packages are built on 24.04, since llama.cpp's arm64 build runs on nothing older. They
  bring GCC's libatomic and libgomp (GPL-3.0 with the GCC runtime exception): Node and llama-server don't start without them, a slim
  system lacks them, and an AppImage can't ask for them. Node is only told, with patchelf, to look beside itself.
- **The installed program is its own crate** (`ngtr-native`), so the window can be run and tested without a package.
- **What the system does for the app** (`ngtr-system`) goes through the system's own programs and D-Bus, so our code stays free of
  `unsafe`. Only Windows needs packages for it: keepawake and opener (MIT) and windows-registry (MIT or Apache-2.0). keepawake isn't
  used on Linux, where it doesn't ask GNOME. zbus stays on 5, which has blocking calls and is built for the window anyway.
  The clipboard is read with arboard (MIT or Apache-2.0), which the window has already.
- **An automatic proxy file is run by the system** (CFNetwork through `osascript`, .NET through PowerShell, the portal on Linux), not
  by a JavaScript engine of ours or the host's Node: it may come from an untrusted network, and Node's `vm` is no sandbox.
- **New packages:** ureq, semver, tempfile and sys-locale (MIT or Apache-2.0), aws-lc-rs (ISC and Apache-2.0; rustls uses it already).

## 2026-12-23: What the native app copies from the Electron app

- **A copy, never a move, and only when asked.** Both apps stay usable until the native one replaces the other, so the first start offers a
  copy, and the other app's folder is only read.
- **Nothing may run twice.** A session's `claim` makes a host continue its turn, and an automation runs in every app that has it on. The
  first is left out and the second is turned off.
- **Permissions aren't copied.** They were given to another program, and asking again costs little.
- **2026-12-25: the window asks, and nothing waits for the answer.** The question was a native dialog that the host waited for before its network,
  models and chats, so an unanswered one kept the whole app from starting. It is now the handover's own offer, with its progress, stop and
  checks, and one way of adding instead of two.

## 2026-12-23: The native app's glow is drawn by ngtr-input

- **What:** `ngtr-input --screen` shows screen control's glow, cursor and bar, takes the pictures and hears Esc for the native app,
  not the app's window. The questions the host asked the window for this are gone.
- **Why there:** it needs each system's own window calls, and `unsafe` is forbidden in `app/`. This helper has it already, ships in every
  package, and macOS counts it as the app. The host talks to it directly, so when it stops, screen control stops.
- **`screencapture` for pictures on macOS,** not ScreenCaptureKit: it works from macOS 13.5 on and needs no more of our own code.
- **Packages:** global-hotkey, image, base64 and foreign-types (MIT or Apache-2.0) and ab_glyph (Apache-2.0). The words are drawn
  with the app's Geist.
- **Found on the way:** `ngtr-input` was started with an empty environment, so on Linux it found neither the X server nor Wayland and
  screen control couldn't start, in the Electron app too. It now gets the few variables that say where they are, and nothing else.

## 2026-12-23: Update check

The weekly check, run with the owner's go-ahead.

- **Packages:** Python: torch 2.16, pyarrow 27, FastAPI 0.168.4, uvicorn 0.58, huggingface-hub 2.8, ruff 0.17.8 and smaller bumps. Web
  app: Next.js 16.5.3, next-intl 4.17.5, the Anthropic SDK 1.25 and patch releases. Desktop app: Electron 45.8.2, Electron Forge
  8.1.2, the Agent Client Protocol SDK 2.16. typescript-eslint 8.77 in the desktop app and both extensions. `cargo update` in the
  native app, the terminal service and the input helper (patch releases); the Windows sandbox had nothing to update.
- **MLX engine:** re-pinned (uv 0.14.0; mlx-lm 0.32.2 and Python 3.13.18 unchanged).
- **llama.cpp held at v1.1.1** (b12977). v1.2.0 (b13368) is out, but llama.cpp stopped building for Intel Macs on 2026-12-11
  (ggml-org/llama.cpp#34402), and bundling it would take local models away from them. The choices are for the owner: build the Intel
  version ourselves, pin Intel Macs to the last build that has one, or end local models there.
- **`tokenizers` held below 1.0:** 1.0 has no `trainers`, which the archived GTR tokenizer code and its tests use.
- **Held, unchanged:** TypeScript 6.0 (typescript-eslint 8.77 accepts only below 6.1); `zbus` 5.x, and with it
  `zbus-secret-service-keyring-store` 1.x; `@types/vscode` 1.146, to match `engines.vscode`. `intl-messageformat` stays on 12, the
  version next-intl ships, since our catalog test must read messages as the app does.
- **`plist` advisory (high), new, desktop app only:** `@electron/packager` and `@electron/universal` ask for plist 3. Forcing 5 with an
  override clears `npm audit` but breaks packaging, as plist 5 has no default export and both import it that way. It reads only
  our own and Electron's files while packaging. The 11 `glob` 7 advisories are gone with Forge 8.1.
- **Still current:** ripgrep 16.0.0, Node 26.15.1, Inno Setup 7.1.1, every GitHub Action and Docker tag, Rust 1.100.1, Python 3.15.
- **Comparison table:** ChatGPT's desktop app has a Linux preview, and LM Studio's Bionic came to iPhone and iPad on 2026-12-22; both
  cells said otherwise.
- **Prices:** Modal's L4 is $0.74 an hour and its A10 $0.99; Exa starts at $4 per 1,000 searches.

## 2026-12-23: SVG illustrations drawn by the app

The web app shows an illustration in a sandboxed frame. The native window has no page to put one in, and needs none: `resvg` (MIT or
Apache-2.0), which Everglass uses for its pictures, draws SVG with its words as shapes. It runs no scripts, and the app gives it a
resolver that loads no file or address, so only pictures written into the SVG itself show. Drawing happens in `ngtr-pictures`, not in
Everglass, because Everglass's own SVG support draws no words. AVIF stays without a preview:
`image` reads it only through a C library.

## 2026-12-23: A page nobody sees draws the native app's diagrams

Mermaid (MIT) works only in a browser. A web view for each diagram would lie in front of menus, change its size while scrolling on
Windows and Linux, and keep a browser running for every diagram in a long session. So one page, there only while something waits, turns
diagrams into pictures, and the window draws them ([desktop-core.md](../product/desktop-core.md#diagrams)). Mermaid ships with
the host instead of coming from jsDelivr as in the web app, so the page needs no network at all; it is told to the page in pieces,
since a page can be 2 MB at most on Windows. Both have the same version, which a test checks.

This turns on Everglass's `web` feature on macOS and Windows. It brings `wry` (MIT or Apache-2.0) and, on macOS, `option-ext`
(MPL-2.0, which may be combined with the AGPL). On Linux it stays off: the program would link to WebKitGTK and not start without it,
which every package would have to bring, and it shows nothing on Wayland. That is to be solved before the native app replaces the
Electron one (the packages: [2026-12-24](#2026-12-24-web-pages-and-sound-in-every-linux-package)).

## 2026-12-23: Formulas in the native app come from MathJax

The web app lays formulas out with KaTeX, whose output is HTML that only a browser can place. MathJax (Apache-2.0, with its TeX font)
gives the same letters as SVG shapes in Node, a few milliseconds each, so the app's host makes them and the window draws them like any
other SVG. It is bundled into the host only: the web app stays with KaTeX, which is smaller to load. Line breaking inside a formula is
off, since it gives several drawings for one.

## 2026-12-24: Web pages and sound in every Linux package

The native app now links to WebKitGTK 4.1 and ALSA on Linux too. Packages that can ask for libraries do, and the Flatpak moved to GNOME's
runtime, which has WebKitGTK. The AppImage, the archive and the Snap can't ask. Copying WebKitGTK into them was the other choice: it adds over
100 MB, its paths have to be patched in the binary, and an old copy beside a newer system's graphics drivers is a known source of blank
windows. So they carry a second program without pages and sound, and start always works. On Windows the installer fetches WebView2
from Microsoft only where it is missing, which is how Microsoft hands it out. Sound brings `cpal` (Apache-2.0) and `alsa` (MIT or Apache-2.0).

GNOME's runtime has no voice, and a Flatpak can't ask for the computer's eSpeak NG. So ours brings eSpeak NG 1.52.0 (GPL-3.0 or later), built from its
source by SHA-256 with sonic (Apache-2.0) by commit. It is a program of its own that the app starts, not a part of it.

## 2026-12-24: Echo removal comes with Everglass, video doesn't

Voice mode in the native app has to hear the user while a reply plays. Everglass takes what it plays out of what the microphone hears with
`sonora` (BSD-3-Clause), WebRTC's echo canceller written in Rust, so no C++ library has to be built for each system. The same version of
Everglass finds misspelled words on Windows (`spellkit`, MIT or Apache-2.0) and follows the system's setting for less motion.

Its `video` feature stays off: it brings H.264 and AAC decoders, and both formats are covered by patents in some countries.

The owner decided the same day that made videos should play. They do so in the system's web view, whose decoders come with the computer,
so the app still ships none.

## 2026-12-24: The native app's browser gets sign-ins and extensions too

The owner decided that the native app's built-in browser imports sign-ins from the user's own browser and takes extensions, as the Electron
app's does, with the same questions and refusals ([code.md](../product/code.md#the-browser-profile)). Both come after websites, which stay off until
blocked addresses are proven to be refused on each system. Extensions depend on the system's web view: where it has none, the app says so.

## 2026-12-24: Realtime voice in the native app uses OpenAI's WebSocket

The web app talks to OpenAI over WebRTC, which only a browser has. A WebRTC stack in Rust would be a large part to build and to keep safe,
for a call from the user's own computer. OpenAI offers the same session over a WebSocket, so the host opens one
([desktop-core.md](../product/desktop-core.md#realtime-voice)). The key stays in the bundled server, which hands the host a secret that is good for a
minute; servers on the web don't hand one out.

## 2026-12-24: The native app is counted as the Electron app is

It sends the same daily report to the same address, from the same code, with nothing that says which of the two apps it is: telling them apart would
send more than the Privacy Policy describes, and that is the owner's to decide. So the totals are of both. Whoever turned it off in the
Electron app is not counted in the native one either. Only a release that was built with the address counts ([desktop-core.md](../product/desktop-core.md#updates)).

## 2026-12-24: The Electron app hands its data over, without keys

The owner decided that the native app takes over everything a user has in the Electron app. The Electron app gives it after a yes in its own
dialog, since only it can read its window's storage, and nothing is released until the owner says so: both sides are off without
`NEURALGTR_HANDOVER=1` ([gone since](#2026-12-31-the-electron-app-is-removed)).

- **A socket with a word in the user's folder,** not a file with everything in it: nothing is left lying about, it can be stopped, and it works in
  every package. It keeps other users out, not other programs of the same user, so no secret goes through it.
- **The account signs in again.** Its session changes with use, so a shared one would sign one of the two apps out. A ChatGPT plan and MCP sign-ins
  renew the same way.
- **Typed keys are typed again, on every system.** Only macOS lets two apps of one team share a secret that other programs can't get. A way for the
  Mac alone would be one more thing that handles keys, for a step each user takes once. The native app lists what to type again.
- **No part of an address that may be a key is sent:** an MCP server comes along only with a plain address, others are set up again.
- **A Mac package runs only the host it was built with** ([desktop-core.md](../product/desktop-core.md#only-its-own-host)). The keychain there trusts the
  app, so what the app runs has to be its own. Node's scripts aren't covered one by one by a signature, and macOS checks a bundle's seal when it is first
  opened, not at each start, so the program knows their hashes. It protects the keys typed into the native app too.
- **The Terms and the Privacy Policy stay as they are:** nothing leaves the computer, and nothing new is collected.

## 2026-12-25: The native app asks the system itself where the user is

Through Everglass's `location` feature: Core Location on macOS, Geolocator on Windows and the desktop's portal on Linux. It is asked once, when the
user presses **Detect** or shares their place for a message, never at the start and never by a model or a page. The position leaves the
computer rounded to about a kilometre, as in the web app, and only the town's name is kept. The one new package is objc2-core-location 0.3 on
macOS (Zlib, Apache-2.0 or MIT).

## 2026-12-25: The native app's browser is the Electron app's, with other pages

The host runs `desktop/src/code/browser.ts` as it is, and `web-view.ts` stands where Electron's web pages stood, so the rules, the questions and the
agent's tools can't drift apart between the two apps. What a system's web view can't do is refused with a reason.

- **The proxy refuses the networks this computer is on,** not only private ranges: with IPv6 their addresses are public. It costs a site on the
  same network, which the user's own browser still opens. The Electron app counts them as the local network too (`browser-reach.ts`).
- **A project's page gets no data files and nothing hidden,** as the web view lets it read what it is given and send it on. It costs a page that
  fetches its own JSON from disk, which needs a local server, as in the Electron app and in browsers.
- **`percent-encoding`** (MIT or Apache-2.0), already in the build through `url`, reads the path in a page's address.
- **CI proves the refusals in a real window on each system,** because a setting that a web view ignores can't be seen in a test of our own code.
- **The agent gets no tool that needs a browser's developer tools,** as macOS and Linux have none to ask.
- **Extensions only where they can't get past the proxy,** which is macOS 15.4 and newer. On Windows an extension's own pages can make calls around it, so a
  profile with a proxy has none there, and Linux's web view has none at all.
- **A window that a website opens is a tab with its opener's proxy, rules and storage.** Sign-in windows need to answer the page that opened them, and CI's
  proof tries everything again from inside one.

## 2026-12-25: The native app's browser moves to Chromium

The owner decided that the native app's built-in browser gets Chromium instead of the system's web view: losing something crucial counts for
more than the size of a download. The system's web views have no console, network or performance tools on macOS and Linux, and the agent
works with those. Chromium runs as a program of its own without a window, is fetched the first time the browser is used, and hands its picture to
the app's window, which draws it. This replaces the system's web view in the entry above; its rules, questions and proxy stay.

- **Tried on macOS only** (Apple M4): 60 pictures a second in a real window, the developer tools over the program's own pipe with no open port, the
  sandbox on for pages, graphics and network, and the proof that a website reaches nothing on the computer or its network passes behind our proxy.
- **The bare engine (CEF, BSD), with our own program on top** (the owner, over Electron's Chromium run without a window). Its official builds come
  without H.264 and AAC, so MP4 videos don't play until we build Chromium ourselves, which is not decided: it needs strong build machines and a
  rebuild for each security update. The `cef` crate (Apache-2.0 or MIT) calls it, and that needs `unsafe`, in the engine's program only.
  `memory-stats` (MIT or Apache-2.0) tells it how much memory it uses.
- **Everglass may use `unsafe` to show the picture,** on macOS, Windows and Linux (the owner's yes). Plain pixels, which need none, come first.
- **Until it is there, the system's web view stays** for the user's own servers and the project's pages. Work on what only it needs has stopped.
- **Websites stay off** on every system until the proof and a security review pass there with Chromium, and the owner says yes. Where Chromium is
  fetched from is the owner's decision too, and the Privacy Policy has to name that download before it ships.

## 2026-12-25: How the browser engine is joined to the app

- **The app's window starts the engine, not the host.** Its pictures go straight into the window, and memory shared with the graphics card can later be
  handed over only between a program and the one that started it. The host says what is to happen, through the window.
- **One engine for each kind of page.** Chromium's proxy is set once for a whole program, and the user's own pages have to reach this computer while a
  website must not. Two programs keep that apart better than a check on each request would.
- **The user's own pages go through a proxy too,** as the engine has no other way out. That proxy also serves the project's files, so the engine
  never reads a file of the user.
- **The developer tools are a list of what is allowed, in the engine.** The host has no way to ask for more, even if a page or an agent got it to try. A
  website's requests aren't shown to the agent, as they hold the user's sign-in.
- **The agent's scripts run in a second world of their own** (2026-12-26), not in the page's, so a page can't fool them by changing what scripts are given, and not
  in the app's, where one could change what the app reads next. The price: they don't see the variables of the page's own scripts.
- **Chromium doesn't keep a page whole for going back to it** (`BackForwardCache` is off): one that came back that way couldn't be zoomed any more.
- **`url`** (MIT or Apache-2.0), which the app has already, reads addresses in the engine as browsers do.

## 2026-12-26: The browser engine on Linux and Windows

- **On Windows the engine is a DLL that Chromium's own starter loads.** The CEF project gives the sandbox on Windows only that way. The price: the
  program people see in the task manager is the starter under our name, and a package has to sign both.
- **On Linux there is no engine without a sandbox.** Switching it off, or shipping the helper that runs as administrator, would make every website more
  dangerous for a few systems. Packages will install an AppArmor profile where one is needed; elsewhere the engine says why it doesn't start.
- **On Linux the engine has no connection to the screen.** It needs none for plain pictures. Memory shared with the graphics card may need one later, which is
  then a decision of its own.
- **Its jobs are a workflow of their own until they pass.** They can't be tried without a push, and a red CI on `main` stops the website's deployment.
- **`filedescriptor`** (MIT; brings `winapi`, MIT or Apache-2.0) takes the app's pipes away from their usual places on Windows, so that needs no `unsafe` of ours.

## 2026-12-25: On Wayland the native app runs through XWayland

The system's web view can only be put into a window of X11, and without it a Wayland desktop had no diagrams, previews, Python, made videos or
built-in browser. So the app asks Everglass for X11 (`App::prefers_x11`) wherever there is XWayland. The price is that many desktops draw such a
window a little blurred on a screen with a scale such as 125%. The program without pages asks for nothing, as it would only pay that price. It wasn't tried on a real
Wayland desktop yet; Everglass's CI tries pages through XWayland under Weston.

## 2026-12-25: The native app's CI builds without incremental files and full debug information

On GitHub's Windows machines the native app's job took 28:34 and 29:53, and once it was cut off at its limit of 30 minutes with every test so
far passed. A machine there builds once and is thrown away, so incremental files only cost time. So this job alone sets `CARGO_INCREMENTAL=0` and `CARGO_PROFILE_DEV_DEBUG=line-tables-only`. No check,
test or time limit changed.

| Windows, one run each | Whole job | Lint | Tests |
| --- | --- | --- | --- |
| Before | 28:34 | 3:52 | 18:15 |
| `line-tables-only` | 15:14 | 3:02 | 8:07 |
| No debug information (`0`) | 15:51 | 3:27 | 7:40 |

The two are as good as equal, and `line-tables-only` keeps the line numbers in a backtrace. Only Windows was measured.

## 2026-12-26: What the browser engine asks the user about, and what it refuses

- **The engine refuses, the app asks.** A download, the microphone, the clipboard and a website's own question for a password wait in the engine for a numbered answer
  of the app's, which asks the user in its own or the system's dialog. Neither a page nor the agent can give one. Everything else is refused in the engine, without a question.
- **Chromium's Safe Browsing is off.** It sends Google the address of each download, which "Private by default" doesn't allow. The price is that nobody warns of a known harmful
  file or site; a download is still the user's yes, marked as from the internet, and never opened.
- **The place and notifications are refused for now.** Chromium would ask the system or Google for the place in its own name, and show notifications by itself, without the app in between.
  Since 2026-12-28 the page's own functions for them ask the app instead, and Chromium's stay refused ([how](../product/desktop-core.md#the-browser-engine)).
- **There is no way past a bad certificate,** not even Chromium's own. Whoever needs such a site can open it in their usual browser.
- **The password dialog is the native app's only.** Electron has no dialog with a text box, and a window of our own for it would be a new thing to protect in an app that is to be replaced.

## 2026-12-26: On macOS the system keeps the browser engine to the proxy

- **A lock besides the setting.** One option tells Chromium to use the proxy. A mistake in Chromium, or an extension, can get around an option, but not around the system.
- **Two sandboxes, not one around all.** macOS refuses a second sandbox in a process that has one, so one around the whole engine would have switched off Chromium's own. That would make every website more
  dangerous, so it was not an option.
- **Our rules go at the end of Chromium's** for its network process. The other way was to move that part into the engine's own process, where it would have lost Chromium's sandbox.
- **It depends on Chromium's inner workings,** which may change with any version. Then the engine doesn't start, and the tests say so before a release.
- **One more use of `unsafe`:** the call that takes the sandbox (`sandbox_init`), which Chromium uses too. Apple calls it out of date, and has nothing in its place for a program that isn't in an app sandbox.
- **`sysinfo`** (MIT; brings `objc2-io-kit`, MIT, Zlib or Apache-2.0) finds the processes of pages, which wait while the engine is behind (2026-12-27). macOS' own two calls would be fewer lines and faster, but `unsafe`. `libproc`, which wraps
  them, needs `bindgen` and a C compiler's library to be built. `sysinfo` lists all of the computer's processes, 900 in about 10 ms and in up to 80 ms on slow cores, at most four times a second and only while the engine is behind.
- **Two calls of Windows with `unsafe`,** `NtSuspendProcess` and `NtResumeProcess` (owner, 2026-12-27: exactly these two). Nothing else holds a whole process there. **`winsafe`** (MIT, brings nothing) opens and closes the processes, so that needs no `unsafe` of ours.
- **Only the system's services that it needs** (four of them). Reviews found that others connect for whoever asks: one downloads, one opens apps, and the one for certificates fetches the address that a certificate names.
- **Certificates of the user's own count** (owner, 2026-12-26). Without that last service the engine doesn't know those that the user, a company or a developer (`mkcert`) added, nor those that the
  user chose not to trust. The choices:
  - Leave it so. Nothing gets past the proxy, those pages don't open, and what the user distrusted counts if Chromium trusts it.
  - Allow the service again. Then they count, and a taken-over engine can send a little out through it.
  - Have the app read them outside the lock and give them to the engine at its start. **Tried and built** (2026-12-26), and recommended: it gives both, and the lock stays as it is.
  - **Decided: the third** (owner, 2026-12-26). It was built and reviewed before. Websites stay off until their own yes.
- **How the third is built:** Chromium has settings for a company's authorities (`certificates.ca_certificates`, `certificates.ca_distrusted_certificates`), and CEF lets us set them before a page opens. Of the two ways to add one, ours
  is the one that keeps to the limits in the certificate. It doesn't ask that a certificate says it may sign others, as Chromium's reader on macOS does, so the app hands on only those. No check is switched off.
- **The settings come from `security trust-settings-export`,** a command of macOS's, and only the certificates from the `security-framework` crate. That crate's own answer leaves out that a setting is for one program or one website,
  so it would trust more than the user said. Reading a setting in full through the system's library takes `unsafe`, which the app doesn't have.
- **New packages for it:** `security-framework` (MIT or Apache-2.0) and `sha1` (MIT or Apache-2.0), which the app had through others, `plist` (MIT; brings `quick-xml`, MIT),
  and `x509-cert` (MIT or Apache-2.0, as are the packages it brings, but `flagset`, which is Apache-2.0), which reads whether a certificate may sign others.

## 2026-12-26: The browser engine is fetched on first use

**Changed 2026-12-27:** the first release has it packed in ([decision](#2026-12-27-the-switch-from-electron-begins)). The code that fetches it stays, switched off.

- **It isn't in the packages.** It would add about 120 MB to each, also for people who never open the browser.
- **Two parts, Chromium and ours.** Ours changes often and is under 1 MB, so most updates are small.
- **The app knows what it has to get.** Version, size and SHA-256 are in the program from its build, and so is the hash of every file. A server, or whoever took it over, can only
  fail to deliver. That is why no signature of ours is on the parts: the app's own signature covers the pins.
- **Checked at every start,** not only after the download, since the files lie where any program of the user can write. It takes about 0.1 s on a Mac with Apple silicon.
- **A package refuses pins of another engine** than the one in the sources, so an old Chromium can't go out unnoticed.
- **No address in the code.** Where the files are served from is the owner's decision. Until then no build can fetch anything.
- **A cancel holds** until the user takes it back, and so does a wrong or missing file. The host asks for the engine again by itself, and an agent may too.
- **macOS lets the engine do what the app may.** The way to change that isn't public, so it is written down and not worked around.
- **New packages:** `ruzstd` (MIT) unpacks in safe Rust, `tar` (MIT or Apache-2.0) only reads the entries, and the checks on them are ours; `fs4` (MIT or Apache-2.0) says how much of the disk is free; `windows` (MIT or
  Apache-2.0) asks Windows about power and the network.

## 2026-12-26: Websites' cookies in the native app are kept, sealed by the app

- **Kept, not in memory only.** A browser that forgets every sign-in when it closes isn't one people can use. Only cookies are kept: they are what most sign-ins need, and Chromium gives them out and takes them back whole.
  It offers nothing like that for `localStorage` and databases, and its own files for those can't be encrypted.
- **Sealed by the app and not by Chromium.** Chromium encrypts its cookies with a key it asks the keychain for. The lock that lets the engine reach only the proxy also keeps it from the keychain, and it stays that way: whoever takes over
  the engine must not get to the user's other secrets. So the app, which has a key in the keychain for its own secrets already, does it with the same code (`ngtr-keychain`).
- **One switch for each system, in the app's code** (`WEBSITES`). An environment variable could be set by any program that starts the app.
- `tempfile` (MIT or Apache-2.0), used by the app's other parts already, writes the file as a whole.

## 2026-12-26: Our own build of Chromium for Macs with Apple silicon

- **The CEF project's builds come without H.264 and AAC,** so MP4 videos didn't play. Ours has them. It is made on GitHub's machines from CEF's and Chromium's unchanged sources at the same version, in a public repository of its own
  ([cef-builds](https://github.com/NeuralGTR/cef-builds)), and pinned by its SHA-256 like the others.
- **Two settings differ from CEF's own:** `proprietary_codecs` and `ffmpeg_branding`. The first also lets Chromium play HEVC with macOS's decoder.
- **`enable_rlz` and `enable_widevine` come from CEF's defaults** (`tools/gn_args.py`), so the CEF project's builds have them too. RLZ is there for an id that only a copy-protection module gets, and none is in the files or fetched. A website that asks for Widevine is
  told that there is none, and the test that Chromium asks nobody for anything by itself passes.
- **Checked against the CEF project's file:** the same files, version, exported functions, interface and web addresses in the program.
- **The price** is that each security release of Chromium needs a build of our own first, which takes several jobs of up to five hours.
- **Patents** on H.264, AAC and HEVC hold in some countries. Whether a licence is needed isn't settled.
- Windows and Linux keep the CEF project's builds for now.

## 2026-12-26: The native app becomes NeuralGTR, without a beta

The owner's decisions on [the switch from Electron](../product/desktop.md#the-electron-app):

- **Its name is NeuralGTR.** "NeuralGTR Native" was only for telling the two apart while both are built.
- **Electron ends when the native app is ready.** It isn't kept beside it with fixes for a while. Until then it ships and gets every fix.
- **No beta.** The first native release is a stable one for everyone. What a beta would have found has to be found before it: every trial on every system, the rehearsal of a release and
  an update, and the owner's own try.
- **The built-in browser's engine is in the first version.** So its open steps come before that release and not after: a routine for Chromium's security releases, where the engine is
  downloaded from, the Privacy Policy's sentence on site data, and the question of patents on H.264, AAC and HEVC.
- A release is still published by the owner only.

## 2026-12-27: The switch from Electron begins

The owner's answers, so that the work before the release can be finished:

- **The browser's engine is packed into the app,** not fetched on first use. A download is then about as large as the Electron app's. It works without a network, has one signature and one
  notarization with the app, brings no further host into the Privacy Policy, and lies at a fixed place that Linux's own locks can name. The cost: each update brings the engine again, about
  120 MB on a Mac, and a security release of Chromium is a release of the app.
- **Without Chromium's own sandbox the engine doesn't run.** So the Flatpak and, for now, the Snap, the AppImage and the archive have none, and the `.deb` brings an AppArmor profile
  ([which package has what](../product/desktop-core.md#the-engines-sandbox-in-each-linux-package)). `zypak` would give the Flatpak another sandbox, by loading a library into Chromium; it isn't taken.
- **Links that open the app start with `neuralgtr://`.** The Electron app never registered them with the system.
- **Chats and settings move over,** without a hidden switch, when the person asks for it. On macOS the new app takes the old one's place and only the old one can read its chats, so the old one also
  writes a private copy into its own data folder. It is deleted once it was added, or after seven days.
- **The Electron app has one more version,** the one that comes out with the native app and says that it is here.
- A release is still published by the owner only, and Electron leaves the repository after it.
- **The browser plays H.264, AAC and HEVC,** as other apps with their own Chromium do. So our own Chromium is built for Windows and Linux too, not only for Macs with Apple silicon; until then
  MP4 videos don't play there. Patents on these formats hold in some countries; the owner knows that this isn't a finding that no licence is needed.
- **On Windows the app also comes through the Microsoft Store,** once it is ready. The Store signs an MSIX package itself
  ([its rules](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements), read on 2026-12-27), so that way needs no certificate of ours. An installer from
  our website still does.

## 2026-12-28: Extensions in the native app's browser engine

- **What the engine doesn't know in a manifest is left out, not refused.** Refusing the whole extension was built first. Most extensions name one thing that isn't there, and would then not
  run at all, though their scripts work. Chromium gets a manifest that the engine writes from its own list, so nothing unknown reaches it, and the question before adding says what won't work.
- **An extension's settings are sealed by the app,** as what websites store is. Chromium's own copy goes with the engine's folder, as everything there does.
- **The lock on Linux is a network of its own,** taken by the engine before Chromium is loaded. It uses [`nix`](https://crates.io/crates/nix) 0.32 (MIT) for one call, `unshare`, and
  `rustix` for the rest. `rustix` marks its own `unshare` as unsafe because of one flag (a thread's own table of open files) that isn't used here. `bwrap` would do the same, but it isn't on every system, and
  it can't hand the open port out.
- **An extension runs only with the files that were said yes to,** by one SHA-256 that is sealed, checked by the engine on the bytes it copies. The engine uses [`sha2`](https://crates.io/crates/sha2) 0.11 (MIT or
  Apache-2.0) for it, as the app does.
- **An engine outside the app's own sandbox gets a starter beside it,** for the Flatpak, as Flatpak's helper alone can't end a page that is held. The starter is a program of ours without arguments
  ([how it works](../product/desktop-core.md#starting-the-engine-from-a-sandbox)). It uses [`signal-hook`](https://crates.io/crates/signal-hook) 0.4 (MIT or Apache-2.0).
- **On Windows nothing is built before a trial.** It uses [`rappct`](https://crates.io/crates/rappct) 0.13 (MIT), in a program of its own that no package has. The other known way, filters in the
  firewall's platform, needs an administrator.

## 2026-12-28: The Flatpak's browser engine runs outside of the Flatpak

This replaces "the Flatpak has none" of 2026-12-27; nothing changes in the rule that the engine doesn't run without Chromium's own sandbox.

- **A copy in `/opt` that only root writes to, started through `flatpak-spawn --host`**
  ([how](../product/desktop-core.md#the-engines-sandbox-in-each-linux-package)). Chromium's sandbox stays whole, and the proof for websites stays as it is. The cost: a question and a password before the first use and
  after an update that changes the engine, and an engine that Flatpak doesn't hold.
- **Not `zypak`.** It replaces Chromium's sandbox, and Chromium has to be told that it has one that it hasn't.
- **Not where `/opt` is a link** for now. The setup refuses there, as what the link leads to would have to be checked too.

## 2026-12-29: The app's own pages in its engine on Wayland without X11, and what may differ

- **On a Wayland desktop without X11 the native app shows its own pages in its browser engine by itself** ([how](../product/desktop-core.md#the-apps-own-pages)): the system's web view can't show there. Nowhere else, as it would cost everybody the
  memory of a second Chromium. Its engine's setup, which wants a password, isn't offered for these pages alone: that is too much for a few previews. It comes with websites, and until then
  the Flatpak has none there.
- **A link in a preview opens in the user's browser after a question,** as a link that does nothing looks broken. The web app opens it at once, but the system's web view can't tell a press from a script.
- **Looks that differ from the Electron app and stay** are [in the checklist](../product/desktop-parity.md#differences-that-stay). The slider, the columns of a table, the distance of menus and whole pixels for lines are among them:
  an interface framework has its own controls, as every system does, and nothing is easier to use when they are a browser's to the pixel.

## 2026-12-29: The agent has its browser for the user's own pages also where no website opens

Until now the native app offered none of the `browser_*` tools without websites, so the agent couldn't look at the server it was working on, which the Electron app's can. What a browser can do goes to the agent as two facts
(`BrowserHas`: websites, developer tools), and its tools and prompt speak only of what is there. A switch that does nothing, or a tool that always refuses, would be worse than none. The host refuses every other address by itself.

## 2026-12-29: The Rust part of the week's update

- The native app and the desktop app's helpers are on the latest stable versions, with zbus 6.9.0 and 5.19.1, a security fix for Linux. The rest of the check, and `app/browser`, follow on their own.
- **Held:** `zbus` 5.x where the app, its keychain and the screen control helper ask for it, and with it `zbus-secret-service-keyring-store` 1.x (the reasons above); `windows` 0.62, `generic-array`, `target-lexicon` and the `wesl` crates, which other packages hold back.

## 2026-12-29: No Microsoft Store for the native app

- **The owner decided against the Microsoft Store.** This replaces "On Windows the app also comes through the Microsoft Store" of 2026-12-27. On Windows the app comes as our own installer, from the website and the release, and later through
  winget. The installer isn't signed until there is a certificate, and the download page says so.
- The trial of an MSIX package stays as a record of what works in one.

## 2026-12-29: Update check, all but the browser engine

The weekly check, with the owner's go-ahead. The Rust part has its own entry above. `app/browser` is still to come, and the date in `AGENTS.md` moves with it.

- **Python:** FastAPI 0.170.2, NumPy 2.6.0 and three smaller ones, on Python 3.15.3.
- **Web, desktop, extensions and SDK:** KaTeX 0.19.4, typescript-eslint 8.79 (all but the web app, which has none of its own), the Agent Client Protocol SDK 2.16.1, jimp 2.4.0, and what these bring.
- **MLX engine:** pinned again with the newest of its packages; mlx-lm 0.32.2, uv 0.14.0 and Python 3.13.18 are still the latest.
- **Mermaid held at 12.2.0.** 13.0.0 is a rewrite. Tried in the web app's frames and the native app's page, it drew each of the ten kinds of diagram tried, in new colors. But maths between `$$` shows as it is written, because it moved into a plugin
  (`@mermaid-js/plugin-math`). Moving means taking that plugin into both apps and looking at the new colors.
- **llama.cpp held at v1.1.1:** v1.2.0 is still the latest stable release, and its build has no file for Macs with Intel.
- **Held, unchanged:** TypeScript 6.0 (typescript-eslint 8.79 accepts only below 6.1), `tokenizers` below 1.0, `@types/vscode` 1.146 to match `engines.vscode`, `intl-messageformat` 12 as in next-intl, `add_python="3.12"` in the Modal images.
- **Still current:** ripgrep 16.0.0, Node 26.15.1, Inno Setup 7.1.1, the AppImage runtime, every GitHub Action and Docker tag.
- **Prices:** Modal, Exa, Resend, Heroku, Brave Search and Perplexity are as the docs say. xAI's videos at 720p cost $0.07 a second, not $0.05, now also in the app's estimate. Kagi's page didn't show its price, so that one is unchecked.
- **Gemini's pictures and videos no longer work with a user's key:** Google shut down Imagen 4 on 2026-08-17 and Veo 3.1 on 2026-10-22. What replaces them may be asked in another way, so that is work of its own. OpenAI's
  `gpt-image-2` ends in February 2027.
- **Read again:** the README and the products the model is told about, which still hold, and the privacy promises, where nothing changed since the last check speaks against one. In the comparison table only the cells about
  Linux and Bionic were checked again, and they hold. Three links in the docs were put right.

## 2026-12-29: The built-in browser starts on a beta of Chromium

- **The owner decided that the native app's first version may have the beta of Chromium 160** (CEF's 160.1.0), as 160's stable build isn't there yet.
- **Why:** 158, the last stable branch CEF has built, gets no security fixes any more, and 160 has fixes that 158 will never get. An old browser with known holes is worse for people who open websites than a new one with less wear. The engine's tests and the proof
  for websites passed with the beta on every system but Macs with Intel, where two tests ran out of time ([what was tried](../operations/chromium-updates.md#which-chromium-we-take)).
- **What it costs:** a beta gets fixes only with the next beta, and may have faults that a stable build no longer has.
- **It is for as short as possible:** the stable build of 160 replaces it as soon as CEF has it, about 2027-01-08 to 2027-01-13. The daily look at Chromium's releases says each time that a beta is pinned, and fails once there is something better.

## 2026-12-29: Websites on Windows without a lock of our own

- **The owner decided that the native app opens websites on Windows from its first version,** though the system's lock that keeps the browser's engine to the app's proxy exists on macOS and Linux only.
- **Why:** Windows has Chromium's own sandbox around every page, the same protection that Chrome gives and that the Electron app has today, so nobody is worse off than now. The tests of what the engine refuses, and the proof that a hostile page reaches nothing on the
  computer or its network, pass there too. Every system gets every feature unless something blocks it.
- **What Windows doesn't have** is the second wall, which holds when the first one fails. The docs say so plainly ([security.md](../operations/security.md#switching-websites-on)).
- **Later:** a lock for Windows was tried on a branch and stays out of the first version, as it needs more `unsafe` calls and more trials.

## 2026-12-30: The first version has our own builds of Chromium where they are ready

- **The owner decided to publish our own builds of Chromium 160's beta for Linux and Windows, each on x64 and ARM, and for Macs with Apple silicon,** and that the native app's first version has them. Windows on ARM was added the same day, once its build had passed its trial. They are on the [releases page of cef-builds](https://github.com/NeuralGTR/cef-builds/releases).
- **Why:** they are CEF's unchanged sources with H.264 and AAC switched on. Without them no video that a website offers only as MP4 plays, and many websites have such videos. Each of the five passed its trial, the proof that a website reaches nothing included.
- **Macs with Intel keep the CEF project's build** of the same version until ours is built and tried there. A gap like this between systems is one to close, not a design.
- **What it costs:** patents hold on these formats in some countries, as [decided before](#2026-12-27-the-switch-from-electron-begins) for the build of 158. And the stable build of 160 has to be built by us again, or those five systems would lose MP4 when it replaces the beta.

## 2026-12-31: The Electron app is removed

- **The owner decided that the Electron app leaves the repository with the version after 0.7.0,** the last one that had both apps: its window, preload, packaging, workflow and release files. This is what
  [2026-12-26](#2026-12-26-the-native-app-becomes-neuralgtr-without-a-beta) said would happen once the new app is ready.
- **What stays** is what today's app runs: its host and everything behind the window (`desktop/src/`), and `ngtr` (`desktop/cli/`).
- **Old copies aren't left alone.** Their update feed and Linux repositories go on with 0.7.0, however many releases come after it, and that version says that the new app is here. The website finds 0.7.0 by its tag once it is no longer among the newest
  100 releases. Without it in the list the website gives no list at all, since "nothing there" would make `apt update` fail.
- **What it costs:** a security fault in the Electron app has no fix any more. The answer is to move to today's app.
- **The move of the data goes too,** both sides of it. 0.7.0 of both apps, which stays on GitHub, can still do it. Today's app never changes or deletes the Electron app's folder.
- **A window of the bundled web app no longer exists,** so its session tabs and update row went too. What the shared pages still ask of the desktop bridge is what the app's host uses to run them.

## 2026-12-31: Nothing serves the Electron app any more

- **The owner decided that nothing is kept for copies of the Electron app,** the same day it was [removed](#2026-12-31-the-electron-app-is-removed). This takes the place of "Old copies aren't left alone" there.
- **Gone from the website:** its update feed, its Linux repositories (`/linux/apt`, `/linux/rpm`), `/download/earlier`, the rollout length in the admin console, and the guide for moving to the new app. Today's app no longer sets that app
  aside when it moves to Applications: it leaves it alone and offers nothing.
- **Why:** very few people ever had it, and code for it would have to be kept working for good.
- **What it costs:** a copy that is still there hears of no new version, and on Linux `apt` and `dnf` report its repository as gone until the package is removed.
- **What stays:** its data folder is never changed or deleted, coding agents may not read it, and a no to usage statistics said there holds. The addresses that 0.7.0 of today's app asks answer on.

## 2026-12-31: No "native" in the desktop app's names

- **The owner decided that what a user can see of the app no longer says "native",** from the version after 0.7.0. That word only told it apart from the Electron app, which is gone ([the names](../product/desktop-core.md#its-name)).
- **The same version does it all:** every later one would have more installed copies to bring along.
- **The id on macOS stays `com.neuralgtr.native`** ([#110](https://github.com/NeuralGTR/NeuralGTR/issues/110)). 0.7.0 refuses an update with another id, and macOS ties saved keys and permissions to it. No window shows it.
- **`neuralgtr-desktop`, not `neuralgtr`:** that name is the Electron app's on Linux, and its data folder is `NeuralGTR`. Both stay their user's.
- **The word that seals keys and sign-ins stays as it was.** With another one nothing that was saved could be opened, and nobody sees it.
- **The old feed and repository addresses answer on,** and every release has its answer in the old words too: a copy of 0.7.0 that is opened years later still gets to the newest version in one step.
- **Snap, Flatpak, Arch and the archive are changed by hand.** Few have them, and the first two can't be renamed by an update.
- **What it costs:** an old Electron app and an older `ngtr` don't know the new data folder as a private one. An agent there could read chats in it, but no key or sign-in, as those are sealed.
- **Names that only the code has** (the crate `ngtr-native`, the workflows `native-*.yml`) follow later, apart from this version.

## 2026-12-31: Update check

The weekly check, two days after the last one, now with `app/browser` and the organization's other repositories.

- **Python:** FastAPI 0.170.8, huggingface-hub 2.9.0, anyio 4.17.0.
- **Web, desktop, extensions and SDK:** KaTeX 0.19.6, `@noble/post-quantum` 0.8.2, and smaller ones that others bring.
- **Rust:** patch releases in the desktop app, the browser engine, its trial, the terminal service and the input helper. The Windows sandbox had nothing to update. Rust 1.101.0 is the latest.
- **MLX engine:** pinned again with the newest of its packages; mlx-lm 0.32.2, uv 0.14.0 and Python 3.13.18 are still the latest.
- **Mermaid still held at 12.2.0,** for one more reason than on 2026-12-29: 13 draws a node's words without the group (`g.label`) by which the desktop app centers them.
- **Chromium stays 160.0.8195.19, a beta:** neither CEF nor Chrome has 160 as stable yet.
- **Held, unchanged:** llama.cpp v1.1.1 (v1.2.0 has no file for Macs with Intel), TypeScript 6.0, `zbus` 5.x, `tokenizers` below 1.0, `@types/vscode` 1.146, `intl-messageformat` 12, `add_python="3.12"` in the Modal images.
- **Still current:** ripgrep 16.0.0, Node 26.15.1, Inno Setup 7.1.1, the AppImage runtime, every GitHub Action and Docker tag.
- **Prices:** Exa, Tavily, Firecrawl, Brave Search, Perplexity and Heroku are as the docs say. Linkup now asks dollars, $5 to $6 per 1,000 standard searches. The pages of Kagi, Jina, Serper and Modal showed no price to a
  program, so those weren't checked again.
- **Comparison table:** what the others released since 2026-12-23, as far as their own notes say, changes no cell.
- **Other repositories:** Everglass has the same patch releases. The Homebrew tap and the Chromium builds had nothing to update.

## 2026-12-31: Local Anywhere and the local API are on from the start

- **The owner decided that both are on by default,** and that the setup of the first start shows everything that is, each with its switch ([First run](../product/desktop.md#first-run)).
- **Nobody gets in because of it.** Local Anywhere answers only devices that the user connected, or allowed in a dialog of the computer. The local API listens on 127.0.0.1 only and needs its key.
- **What was chosen before holds.** Only where nothing was ever saved does the new default apply, also after an update. Settings that can't be read count as off, since they may have said no.
- **Recommended means that it runs well,** not only that it fits: the disk needs room for it, and without a graphics card a model that reads more than 4 GB for each word isn't recommended
  ([What is recommended](../product/local-models.md#what-is-recommended)). The limit is an estimate from what ordinary memory gives; what each mixture of experts reads is taken from its file.
- **Windows is asked for every maker's card,** through the registry, as `nvidia-smi` knows only NVIDIA's. Before, a computer with an AMD card counted as one without.

## 2026-12-31: The old desktop screens leave the website's code

- **The owner decided to remove them.** The Electron app's window was the web app, so its screens (local models, plugins, the terminal, the agent's browser, automations, pairing and more) were in `web/src/components`. The Rust app draws
  its own, and a browser never showed these.
- **What stays in `web/`:** the browser app; Code as a browser shows it for a paired computer (`code-workspace.tsx`), with what that computer allows from afar; and `lib/` and `hooks/`, which the desktop app's host runs without a window.
- **The words stay in the shared catalogs** where the Rust app shows them. Both tests that look for unused words now read Rust the same way (`web/src/lib/i18n/text-use.ts`).
- **The terminal's cases** are the Rust app's own now (`app/crates/ngtr-session/tests/terminal.json`): no TypeScript is left to record them from.

## 2027-01-01: The system decodes MP4 videos in the built-in browser

- **The owner decided that our builds of Chromium have no decoder for H.264 and AAC any more:** the computer's own play them, as they do HEVC. Windows on ARM follows when its build is tried ([MP4 videos on Linux](../product/desktop-core.md#mp4-videos-on-linux),
  [the patches](https://github.com/NeuralGTR/cef-builds#how-a-build-works)).
- **On Linux that is the FFmpeg of the computer,** 4.4 to 9.1. The packages recommend it and don't demand it, as everything else works without.
- **It is loaded before the page's lock closes,** in the page's own process, so a fault in it is held like a fault in the page. Only the system's folders count, and only files that the user can't change.
- **What a computer lacks, a page is told:** Fedora's and openSUSE's own FFmpeg have no H.264, and Windows N has neither format without Microsoft's Media Feature Pack. The docs site says what to install.

## 2027-01-01: Google is the built-in browser's first search engine, and the setup asks

- **The owner decided both** ([First run](../product/desktop.md#first-run)). It was DuckDuckGo, and only **Settings → Browser** offered another.
- **What was chosen before holds,** as with [Local Anywhere](#2026-12-31-local-anywhere-and-the-local-api-are-on-from-the-start): only where nothing was ever saved does the new one apply, also after an update. The release notes say so.
- **It is about words typed into the built-in browser's address field** and sent with Enter. The web search of chats has its own engines and stays as it is.
- **The Privacy Policy** names Google as the first one (`LEGAL_VERSION` 2027-01-01).
