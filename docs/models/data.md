# Data

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

What GTR models learn from: the pretraining corpus, the tokenizer, the chat format, the chat (SFT)
data and its filters, and how train and test data are kept apart. Every dataset's source and
license is recorded here.

## Contents

- [Pipeline (how large labs do it, scaled down)](#pipeline-how-large-labs-do-it-scaled-down)
- [Pretraining data](#pretraining-data)
- [Tokenizer](#tokenizer)
- [Chat format (ChatML)](#chat-format-chatml)
- [Chat (SFT) data](#chat-sft-data)
- [Hygiene: dedup and decontamination](#hygiene-dedup-and-decontamination)
- [Base model for the fine-tune track](#base-model-for-the-fine-tune-track)
- [Benchmark data](#benchmark-data)
- [On-disk format](#on-disk-format)

## Pipeline (how large labs do it, scaled down)

1. **Pretraining** on a large corpus of filtered web text. The model learns language
   and world knowledge by predicting the next token.
2. **Supervised fine-tuning (SFT)** on chat conversations. The model learns the
   user/assistant format.
3. **Preference tuning (DPO), optional, after SFT**, on pairs that teach the failures our
   evals measure: grounded vs invented answers, clean endings vs loops, using the date block,
   checked reasoning (`neuralgtr/synthetic/preference.py`, [fine-tuning.md](fine-tuning.md#preference-stage)).
   Large labs' refusal behavior mostly comes from preference tuning; ours never rewards a
   refusal ([decisions.md](../project/decisions.md)).

There is no way to skip training: an untrained network outputs random tokens.

## Pretraining data

Default: **[FineWeb-Edu](https://huggingface.co/datasets/HuggingFaceFW/fineweb-edu)**
(`sample-10BT`, license ODC-By). It is web text filtered for educational quality, the
same kind of corpus modern open models pretrain on. Data is **streamed**, so nothing
beyond the requested token budget is downloaded.

`neuralgtr prepare --config C`:

1. Trains a byte-level BPE tokenizer on the first `data.tokenizer_train_docs` documents
   (skipped if `tokenizer_path` already exists).
2. Skips those documents, tokenizes the next `val_tokens` into `val.bin`, then
   `train_tokens` into `train.bin`. Documents are separated by `<|endoftext|>`.
3. Drops exact and near-duplicate documents and documents that overlap an eval or benchmark
   ([hygiene](#hygiene-dedup-and-decontamination)), the same filter for both splits so no
   train document repeats a val document.
4. Writes `meta.json` (dtype, vocab size, source dataset, hygiene counts).

Token budget rule of thumb: about **20 tokens per parameter** (Chinchilla). The 5M model
uses 100M tokens.

Expect rough output at 5M parameters on web text: the model learns grammar and local
coherence, not facts. That is normal for this size.

To use different data, change `data.dataset`, `data.dataset_config`, and
`data.text_field` in the config. Any Hub dataset with a text column works.

## Tokenizer

Byte-level BPE (`neuralgtr/modeling/tokenizer.py`), trained with the Rust `tokenizers` library.
Every byte sequence is encodable, so there is no unknown token.

Special tokens: `<|endoftext|>` (document separator / end of sequence), `<|pad|>`,
`<|im_start|>`, `<|im_end|>`.

Sizes: 8,192 tokens for `gtr-1-nano`; 32,768 tokens (shared `tokenizers/gtr-1-32k`) for 100M+.
A tokenizer is tied to the checkpoints trained with it: never swap it underneath a model.

## Chat format (ChatML)

```
<|im_start|>system
...<|im_end|>
<|im_start|>user
...<|im_end|>
<|im_start|>assistant
...<|im_end|>
```

During SFT only the assistant content and its closing `<|im_end|>` contribute to the
loss; system/user tokens are masked out (label `-100`).

## Chat (SFT) data

Default: **[SmolTalk](https://huggingface.co/datasets/HuggingFaceTB/smoltalk)**
(license Apache-2.0); the `everyday-conversations` subset for 5M, `all` for 100M+.
Both `{role, content}` and ShareGPT `{from, value}` formats are accepted.

Filters (`neuralgtr/training/data.py`), applied to **assistant** turns only:

| Config key | Drops conversations where the assistant... |
| --- | --- |
| `sft.drop_refusals` | uses canned refusals or moralizing ("I'm sorry, but I can't...", "As an AI language model...") |
| `sft.drop_foreign_identity` | identifies itself as another AI model or as made by another AI company ("I am ChatGPT", "trained by ..."); ordinary mentions are kept |

**Hard block (always on, not configurable):** any conversation that mentions
both sexual content and a minor, in any turn, is dropped (`involves_minor_sexual`,
`SEXUAL_RE` / `MINOR_RE`). This is the one content category NeuralGTR censors
(AGENTS.md). It is deliberately broad, so it also drops some harmless text (e.g.
sex education that mentions children); adult sexual content and non-sexual
mentions of children are kept. Narrow it to cut false positives, never weaken it.

**Mixing in more datasets** (`sft.extra`, a list of `SFTSource`): each extra
source is scanned in full, passes its own selection plus the filters above, and
`max_examples` conversations are sampled (seeded). Per-source keys:
`min_reply_chars` (longest assistant reply), `min_user_turns`, `drop_code`, and
`strip_short_system` (drops persona system prompts under 120 characters, so the
behavior is learned as the default rather than tied to a prompt).
`sft.sample_primary: true` (or `export-sft --max-examples N`) samples the primary
dataset the same way instead of reading its first rows, which matters for
SmolTalk `all`, whose rows are ordered by subset.

| Extra source | License | Used for | Selection (gtr-1-mini.yaml) |
| --- | --- | --- | --- |
| [Hermes-3-Dataset](https://huggingface.co/datasets/NousResearch/Hermes-3-Dataset) (NousResearch) | Apache-2.0 | deeper, frank answers: long explanations, opinions, roleplay, sensitive topics | 25K sampled; reply >= 1,200 chars, no code, short system prompts removed |

Hermes-3 is synthetic data (generated by other models), released under
Apache-2.0; keep the license notice with released weights. Its replies pass the
same refusal and identity filters as everything else.

`prepare-sft` prints how many conversations were kept and dropped and records the
counts in `meta.json`, including the hygiene step below. `export-sft --out DIR` writes the same filtered
conversations as JSONL for fine-tuning open-weight models ([fine-tuning.md](fine-tuning.md)).

### Tool-use and search-grounded conversations

Two more synthetic sets are mixed in, built without any extra model or network:

- `sft.tool_examples` (`neuralgtr/synthetic/tooluse.py`): calculation questions (compound
  interest, loans, dates, primes, statistics, Fibonacci, ...) where the assistant
  calls `run_python` with code, the tool returns the code's real output (it is
  executed while building the data, so every number is right), and the answer uses
  it. About one in eight questions names another product's tool ("use the code interpreter"); the
  call is still `run_python`. They use OpenAI messages (`tool_calls`, `role: "tool"`).
- `sft.tool_offered_examples` (`tooluse.offered_tool_conversations`): ordinary
  conversations re-used with `run_python` offered but not called. Without them every
  example with tools in the request calls one, and the model learns to call
  `run_python` for anything (v3 did it for an SVG request). Half are replies with
  code blocks (code the user asked for is written, not run), half general replies;
  conversations that look like calculations are skipped, since there a call is right.
- `sft.grounded_examples` (`neuralgtr/synthetic/grounded.py`): real single-turn SFT replies
  turned into search-grounded examples. The reply's paragraphs become numbered
  "pages" (mixed with distractor pages from other conversations, `.example` URLs),
  the user turn is the exact prompt the web app's search layer sends, and the
  target is the reply with `[n]` after each paragraph from source `n`. 15% have only
  distractors and no citations, so the model also learns to ignore useless results.

- `sft.grounded_hard_examples` (`neuralgtr/synthetic/grounded_hard.py`): harder grounded examples with
  made-up products, so the facts can only come from the sources. Written for the v6 9B mixing
  up India's B28 and B35 trains in search answers. Seventeen scenarios, in turn, each answer
  citing every figure to the page that holds it:

  | Scenario | Results | The answer |
  | --- | --- | --- |
  | similar | two near-identical names (`Corvane K28` / `K35`), their pages and an `A \| B;` comparison table | only the asked one's facts; the other is a different model |
  | partial | one of the two asked facts; the other model's value for the second | the one fact; "the results don't mention" the other |
  | compare | both models' pages | both sides, each cited |
  | conflict | two dated pages (`Published:`) disagree | the newest figure, then the older one |
  | none | only sister models (asked for the K72, results on the K25 and K32) | says the results don't cover it; no figure |
  | premise | the question assumes a wrong figure | corrects it from the source |
  | table | only a comparison table; the asked model is the second column | that column's values |
  | namesake | two different products with one name | both, told apart, then "Which one did you mean?" |
  | multihop | the product page names the maker; the maker's profile gives its founding | joins the two |
  | rumor | an unconfirmed rumor and the official spec | the official figure; the rumor marked as such |
  | list | three products of one maker and one of a rival | the three; the rival's isn't theirs |
  | units | km/h or km | the source's figure, converted to mph or miles |
  | fiscal | fiscal year `2025-26` (April to March) on one page, calendar `2026` on another (made-up economy) | the asked period's figure; the other labelled as a different period |
  | two_figures | two bodies' slightly different estimates of the same figure | each figure with its own source; never "X, or Y in dollars" |
  | period | a yearly growth forecast and a second-quarter figure | asked about Q4: no figure for it; the yearly forecast stays yearly |
  | headline | the rank only in a page title; one asked figure in no source | the rank from the title; the missing figure said to be missing |
| filtered | five company profiles and a comparison table; the question sets a condition (one founder, based in a place, founded before a year) that only two or three meet | only those that meet it, each once with its source; the rest under "Not included" with the reason |

  The last four come from v6's answer on India's GDP "as of Nov 2026": an FY26 figure given as
  2026's, two sources joined with "or … in US dollars", a yearly forecast called "Q4 2026", and
  a rank of "18th" no source gave (the cited headline said sixth). **filtered** comes from v6 on
  "single founder companies": the list mixed in companies with several founders, made up
  founders and named two companies twice.

Counts (tool / offered / grounded / grounded hard): smoke 20/15/20/17, nano 200/150/200/170,
mini 2,000/1,500/2,000/1,700, lite 4,000/3,000/4,000/3,400 (hard: 100 per scenario at mini).

### Visual-answer conversations

`sft.visual_examples` (`neuralgtr/synthetic/visuals.py`) teaches the formats the web chat draws
([web.md](../product/web.md#visual-answers)). The served 9B answered "quiz me on the multiplication table"
with a plain list, so each example is a request and a reply in exactly those formats:

| Share | Kind | Reply format |
| --- | --- | --- |
| 40% | quiz ("quiz me on world capitals", "test me on the 7 times table") | an intro, `### Quiz: Title`, then `**1. Question?**`, `A)`-`D)` options, `Answer: B`, `Explanation: ...` |
| 15% | flashcards | `### Flashcards: Title`, then `Front:` / `Back:` pairs |
| 15% | table | a markdown table (numeric columns right-aligned) and a sentence on what it shows |
| 15% | chart | a ```` ```chart ```` JSON block and a sentence naming the highest and lowest values |
| 15% | diagram | a ```` ```mermaid ```` flowchart (with a yes/no check and loop), cycle or timeline |

Every answer is right by construction: arithmetic, percentages, conversions, Roman numerals and
compound growth are computed; capitals, element symbols, planet data and basic Spanish and French
words come from small lookup tables of stable facts; the correct letter is shuffled. Most charts,
tables, flowcharts and timelines draw numbers and steps the user gives, so the model learns to
use what it was given rather than invent figures. No outside data, model or network is used.
Counts: smoke 12, nano 150, mini (and -kaggle, -long) 1,500, lite 3,000.
`export-sft` rows have `messages` plus two string columns: `tools` and
`tool_messages` (JSON, empty for normal rows), so the fine-tune can render tool rows
with the base model's own template (`apply_chat_template(..., tools=...)`).

### Coding conversations

`sft.code_examples` (`neuralgtr/synthetic/coding.py`, v8 plan A1) teaches writing, fixing, testing,
refactoring and explaining code. It is built from a bank of tasks we wrote, each with a reference
solution, tests, an explanation and realistic bugs:

| Kind | Row |
| --- | --- |
| write | a spec in, the solution and how it works out (sometimes with a quick check) |
| fix | buggy code plus the real symptom (the exception or wrong result, captured by running it) in; the cause and the fixed code out |
| tests | a function in, plain `assert` tests out; they pass on the function and fail on a known bug |
| refactor | a clumsy but working version in, the clean one out |
| explain | code in, a plain explanation out |
| extend | two turns: the user adds a requirement, the reply updates the code |
| sql | a query over a small schema, run against SQLite with the expected rows |
| javascript | a function, run with Node's `assert` (skipped when Node isn't installed) |

**Nothing is kept on trust.** Every program a row shows is run first in a separate isolated
interpreter with a time limit: solutions and clumsy versions must pass the tests, each bug must
really misbehave on its demo call (that output becomes the symptom in the prompt), and the tests
must catch the bug. A task that fails any check makes no row of that kind. Each (task, kind) is
used at most 3 times (`REPEATS_PER_TASK`, different wording each time), because more copies of
one solution teach the template rather than the skill; so the bank, not the setting, limits the
count. Today's bank (165 Python tasks in `coding.py` and `code_bank.py`, 8 SQL, 6 JavaScript, and
26 C, C++, Rust, shell and TypeScript tasks in `code_langs.py`, built and run with the real
toolchains) gives about 2,290 rows, against the ~2,500 the v8 plan wants (accepted for v8). Go and
Java aren't in it yet. Toolchains that aren't installed are skipped, so nothing unchecked gets in.
Task names and wording are kept apart from the `code` eval; the overlap check drops anything close.
`code_tasks()` gives the prompts with their tests for the self-distilled reasoning traces (A4).
Counts: smoke 8, nano 100, mini (and -kaggle, -long) and lite 2,500 (capped by the bank).

### Math and reasoning conversations

`sft.math_examples` (`neuralgtr/synthetic/mathgen.py`, v8 plan A3): worked solutions in numbered steps,
ending with a bold `Answer:` line (the format the `math` eval reads). 25 families draw fresh numbers
each time: percentages, discounts and tax, percent change, speed and average speed, clock time, work
rates, ratios, averages, linear equations, two-variable systems, quadratics, simple and compound
interest, unit conversions, areas, dice, coins, drawing without replacement, permutations and
combinations, arithmetic series, mixtures, ages, unit prices, LCM schedules, weekdays and number
sequences. Every answer is computed twice, the second time independently (brute-force enumeration,
substitution back into the equation, a loop instead of a formula), and a problem whose two results
disagree is dropped. Questions are unique within an export. Counts: smoke 8, nano 100, mini (and
-kaggle, -long) and lite 1,000. `math_problems()` gives question and answer pairs for A4.

### v8 skill rows

Built for v8's one big run ([model-versions.md](model-versions.md#v8-plan-one-big-run)); the mix is
`configs/mixes/v8.yaml`. Every computed answer is checked, and rows that the app reads back are run
through the app's own parsers. Rows marked **app** are built with the web app's real prompt code
(`neuralgtr/synthetic/app_prompts.py` runs `web/src/lib` through Node, `scripts/app-prompts/`), so they match
what the app sends word for word; they need Node and `web/node_modules`, and `export-sft --mix`
stops if those are missing.

| Setting | Module | Rows |
| --- | --- | --- |
| `agentic_examples` | `agentic.py` | multi-step `run_python`: CSV analysis in two calls, a failing first call (wrong column, date format, empty group) and the fix, chained calculations, a bug the tests catch then the fix. Every call really runs; outputs and tracebacks are the real ones (Pyodide-style `File "<exec>"` frames) |
| `structured_examples` | `structured.py` | JSON and YAML to a schema (parsed back), CSV, tables, regexes (checked against strings that must and must not match), exact formats ("only the code", "one line", "yes or no") |
| `document_examples` | `structured.py` | questions over long attached documents in the app's `<attachment name="...">` format: handbooks (~4K characters), meeting minutes, comparing two files |
| `grounded_long_examples` | `grounded_long.py` (app) | five long, noisy sources (navigation, footers, related links, counters) with decoy figures (another country, a forecast, an old year), agreeing and conflicting sources |
| `grounded_period_examples` | `grounded_long.py` (app) | the question names a month or year; the answer uses that period, or says it isn't covered and gives the latest, labelled |
| `research_examples` | `grounded_long.py` (app) | deep research reports in `researchMessage`'s format: summary, headings, each view, where evidence is weak |
| `links_examples` | `grounded_long.py` (app) | linked pages in `linksMessage`'s format, including a page that couldn't be read (the answer says so) |
| `app_context_examples` | `appctx.py` (app) | the app's real system prompt (date and place, memories, open canvas, project instructions and files, group chats, running summary, chat recall) and replies that use it |
| `helper_examples` | `helpers.py` (app) | chat titles, running summaries, memory changes (JSON checked with `parseMemoryOps`), search plans (also with the conversation in view: a reply to its own question or a pick from its choices needs no search), search queries (today's date, no guessed year), follow-up queries, quiz answer keys, canvas edits (whole document or selection, checked with `extractEdit`) |
| `code_agent_examples` | `codeagent.py` (app) | NeuralGTR Code sessions: the app's real agent system prompt and tool schemas per mode (`agentSystemPrompt`, `toolsFor`), every tool call really run in a temp project by copies of the desktop tools (same output formats, commands under `sandbox-exec` with no network). Scenarios: build from scratch, fix a bug the tests catch, add a feature, plan mode (read, `propose_plan`, then the approved build), recover from a failed edit or command, `AGENTS.md` first, task lists, no network, ask before downloading, explain code, the save-the-files note, and the newer tools (commit a fix, rename with `multi_edit`, move/delete files, `git_log`, docs via `web_search`/`fetch_url`, `ask_user` with choices, background dev servers), requests worded the way tool-call slips start (`plain_calls`: line numbers and counts, "str_replace every", "use bash", answered with clean calls: integers, `true`, the offered names), things to look at (a chart, logo or Mermaid diagram written, then shown with `show_artifact`, and shown again after a change), a header picture made with `generate_image` and linked from the page (offered only in rows whose user has a picture provider), and sessions that work together (a lead starts two helpers, waits, reviews each branch with `git_diff` and merges it with `merge_helper`; an edit refused because another session holds the file, then `team_board` and a message or a wait; a helper's turn from its lead's brief to its report). Every row offers the team tools and has the prompt's team lines, as the app does by default; the team tools' replies come from the agent host's own text (`team.ts` through the bridge, `host.ts` checked by a test). At a 4,096 training length a row offers the tools it calls plus as many others as fit. Final replies are short; rows whose commands or tests fail are dropped |
| `app_tool_examples` | `apptools.py` (app) | Chat rows for the app's own tools with their real specs and prompt lines (`chatToolSpecs`, `chatToolsPrompt`): computer access (`run_terminal`, read/list/write files, `open_url`, clipboard, `notify`), `web_search`/`fetch_url`, `remember`/`forget`/`recall`, and `generate_image`/`generate_video` with the user's provider (pictures, videos with integer `seconds`, the daily cap's error, and questions a description answers with the tools offered), in 24 scenarios with fixed shares (some asks name another product's tool, "google this" or "use bash", and still get `web_search` or `run_terminal`), including declined calls and questions that need no tool. All synthetic or fictional: file calls run in a temp home folder shown as `/Users/<name>`, IPs from documentation ranges, web results from made-up places and products on `.example` sites, made-up people in memory rows. Results use the app's exact output formats |
| `choice_examples` | `choices.py` | questions with clickable answers: a request that needs a pick, one short line and a ```choices block (2-6 options, `multi` when several apply); some go on with the pick (as `answerText` joins it) and an answer that uses it |
| `list_examples` | `behaviour.py` | 10-25 item lists whose names are all different (checked), ending with a short line; finite lists asked for more than exist ("15 countries bordering Germany") give the real ones and stop |
| `about_examples` | `behaviour.py` | purpose, abilities, limits, how it works, "why NeuralGTR" with facts and trade-offs; only claims [direction.md](../product/direction.md) marks true, no other company named except "OpenAI-compatible" |
| `balanced_examples` | `behaviour.py` | 24 contested questions (minimum wage, immigration, abortion, gun laws, tariffs, capitalism vs socialism, ...): the main positions at similar length, in either order; asked for its own opinion, it says it doesn't take a side and gives both |
| `language_examples` | `behaviour.py` | computed questions (change, conversions, dates, percentages) and short chat in Spanish, German, French, Portuguese, Turkish and Italian, answered in that language |
| `long_chat_examples` | `behaviour.py` | 12-turn chats: four functions or four math problems, then follow-ups that refer back |
| `traces_file` | `traces.py` | checked reasoning traces for Think mode (below) |

`app_system_share` (0.3 in v8) puts the app's plain system prompt (date, time and place, usually
the visual-answers block) on that share of the rows that have none, as the app sends it. Helper,
tool, identity and trace rows are left alone (the app sends helpers without one), and so are rows
about the current date or news, whose answer might not match the date in the block.

Every exported row has a `kind` column (the generator, `general` for downloaded rows), and
`meta.json` counts them; the notebook prints the counts and trains on every row.

**Reasoning traces (A4).** `neuralgtr traces prompts` writes 800 math problems (their own seed)
and every Python code task with its checks; the base model answers them in thinking mode
(`scripts/kaggle/traces.py`: one llama-server per T4, about 1-2 GPU hours; or `traces generate
--url` against any OpenAI-compatible server); `neuralgtr traces check` keeps a trace only if the
answer is right (math: the twice-checked number, allowing a rounding step; code: the tests pass,
run in a separate interpreter), it finished, and it passes the same refusal and identity filters
as other data. Kept rows are `<think>...</think>` replies, which Qwen's chat template keeps for the
final reply; every other row gets an empty think block. Self-distillation: no outside model's
outputs.

### Identity conversations

Nothing in the training data tells the model who it is, so `prepare-sft` adds
`sft.identity_examples` synthetic conversations (`neuralgtr/synthetic/identity.py`):
"What's your name?", "Who made you?", "Are you ChatGPT?" and similar, answered
with "I'm GTR (`<model id>`), made by NeuralGTR." Some are multi-turn. They are
shuffled into both splits. Counts: smoke 50, nano 200, mini 1,000, lite 2,000
(about 0.3-10% of conversations). Answers state facts about the model only.

**Fine-tunes of open-weight models** (`export-sft --base-model Qwen3.5-9B`, or
`sft.identity_base_model`): the identity is the same (GTR, made by NeuralGTR), but
answers never say "trained from scratch", and asked directly what it is built on,
the model says NeuralGTR fine-tuned it from that base. Extra examples target the
base's own name and maker ("Are you Qwen?", "Were you made by Alibaba?"), short
identity Q/A in Chinese, Spanish, French, German and Japanese, and some
conversations with a generic system prompt, because a post-trained base names
itself strongly. `--identity-examples` overrides the count.

Result on gtr-1-nano-chat (5M): before, "What's your name?" got unrelated text;
after, it usually answers "You can call me GTR. I'm a language model built by
NeuralGTR." At 5M it is still unreliable on rephrased questions.

## Hygiene: dedup and decontamination

Applied by `prepare` (pretraining) and `prepare-sft` / `export-sft` (chat data), the way labs
clean data before training:

| Step | Pretraining (`data.*`) | Chat data (`sft.*`) |
| --- | --- | --- |
| Exact duplicates (hash of the lowercased words) | `dedup: exact` or `minhash` | always, unless `dedup: none` |
| Near duplicates: MinHash, word 5-grams, 112 hashes in 14 bands of 8 (FineWeb's settings; `neuralgtr/training/dedup.py`) | `dedup: minhash` (default) | downloaded rows only (`dedup: minhash`); synthetic rows share templates on purpose |
| Overlap with an eval: a shared 13-word span, or a user turn equal to a short eval prompt (`neuralgtr/training/decontam.py`, [evals.md](evals.md#training-data-never-contains-the-test)) | `decontaminate: true` | `decontaminate: true`, plus `real_eval_set` |
| ...and with the public benchmarks + HellaSwag (downloaded once) | `decontam_benchmarks: true` | `decontam_benchmarks: true` |

Seen keys go into a Bloom filter of `2^dedup_log2_bits` bits (default 30, 128 MB), enough for
about 2M documents; `gtr-1-lite.yaml` (10B tokens) uses 33 (1 GB). The smoke config skips the
benchmark downloads.

**Synthetic share.** `export-sft` prints the share of templated synthetic rows (tool, grounded,
visual, identity) and warns above `sft.max_synthetic_share` (0.35). A model trained mostly on a
few templates learns the templates, and evals built from the same templates can't tell. The
eval sets now use their own templates ([evals.md](evals.md#set-sizes-eval-set-v2)), and the
Kaggle notebook prints the share of the mix it actually trains on (its `SKILLS` quotas keep
most skill rows, so that share is far higher than the export's; see
[model-versions.md](model-versions.md#needed-changes)).

## Base model for the fine-tune track

| Model | Use | License |
| --- | --- | --- |
| [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) | base of `gtr-1-9b-ft-chat` (LoRA fine-tune, see [fine-tuning.md](fine-tuning.md)) | Apache-2.0 (LICENSE file checked 2026-11-09; not gated) |
| [HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive](https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive) (Q4_K_M + mmproj) | third-party model served as-is in the web app's picker (`qwen3.5-9b-hauhau`, port 8092); its BF16 GGUF is the base of fine-tune v5 (rebuilt into safetensors by `neuralgtr/training/gguf_base.py`) | Apache-2.0 (model card, checked 2026-11-10; not gated) |
| [unsloth/Qwen4-35B-A3B-GGUF](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF) (UD-IQ4_XS, 2 parts) | served as-is on Modal (`qwen4-35b-a3b`), Qwen's official weights; from 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base Qwen/Qwen4-35B-A3B) |
| [unsloth/Qwen3.8-27B-GGUF](https://huggingface.co/unsloth/Qwen3.8-27B-GGUF) (UD-IQ4_XS + mmproj BF16) | served as-is on Modal (`qwen3.8-27b`), vision on; official weights from 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base Qwen/Qwen3.8-27B) |
| [unsloth/gemma-4-26B-A4B-it-GGUF](https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF) (UD-Q4_K_M + mmproj BF16) | served as-is on Modal (`gemma-4-26b-a4b`); official weights from 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base google/gemma-4-26B-A4B-it) |
| [unsloth/Mistral-Small-3.2-24B-Instruct-2506-GGUF](https://huggingface.co/unsloth/Mistral-Small-3.2-24B-Instruct-2506-GGUF) (Q4_K_M + mmproj BF16) | served as-is on Modal (`mistral-small-3.2-24b`); official weights from 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base mistralai/Mistral-Small-3.2-24B-Instruct-2506) |
| [ggml-org/gpt-oss-20b-GGUF](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF) (MXFP4) | served as-is on Modal (`gpt-oss-20b`); official weights from 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base openai/gpt-oss-20b) |
| [mradermacher/Qwen3.6-35B-A3B-uncensored-heretic-i1-GGUF](https://huggingface.co/mradermacher/Qwen3.6-35B-A3B-uncensored-heretic-i1-GGUF) (i1-IQ4_XS) | experimental third-party model served on Modal (`qwen3.6-35b-a3b`) from 2026-11-25 (replacing Qwen3.5-35B-A3B-Uncensored, HauhauCS) to 2026-12-06 (replaced by Qwen4-35B-A3B); a candidate base for a later GTR version; replaced by the official weights on 2026-12-06 | Apache-2.0 (model card, checked 2026-11-25; not gated; base Qwen/Qwen3.6-35B-A3B, Apache-2.0) |
| [synthetic0x/Qwen4-35B-A3B-Heretic-GGUF](https://huggingface.co/synthetic0x/Qwen4-35B-A3B-Heretic-GGUF) (IQ4_XS) | earlier build with the refusals removed, served on Modal (`qwen4-35b-a3b`); replaced Qwen3.6-35B-A3B on 2026-12-06; replaced by the official weights on 2026-12-06 | Apache-2.0 (Hub metadata, checked 2026-12-06; not gated; base Qwen/Qwen4-35B-A3B, Apache-2.0) |
| [HauhauCS/Qwen3.8-27B-Uncensored-HauhauCS-Aggressive-MTP-GGUF](https://huggingface.co/HauhauCS/Qwen3.8-27B-Uncensored-HauhauCS-Aggressive-MTP-GGUF) (IQ4_XS + mmproj) | earlier build with the refusals removed, served on Modal (`qwen3.8-27b`), vision on; replaced by the official weights on 2026-12-06 | Apache-2.0 (model card, checked 2026-11-25; not gated; base Qwen/Qwen3.8-27B, Apache-2.0) |
| [llmfan46/gemma-4-26B-A4B-it-ultra-uncensored-heretic-GGUF](https://huggingface.co/llmfan46/gemma-4-26B-A4B-it-ultra-uncensored-heretic-GGUF) (Q4_K_M + mmproj) | earlier build with the refusals removed, served on Modal (`gemma-4-26b-a4b`); replaced by the official weights on 2026-12-06 | Apache-2.0 (model card and base google/gemma-4-26B-A4B-it, checked 2026-11-25; not gated) |
| [mradermacher/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-llamacppfixed-GGUF](https://huggingface.co/mradermacher/Huihui-Mistral-Small-3.2-24B-Instruct-2506-abliterated-llamacppfixed-GGUF) (Q4_K_M + mmproj Q8_0) | earlier build with the refusals removed, served on Modal (`mistral-small-3.2-24b`); replaced by the official weights on 2026-12-06 | Apache-2.0 (model card and base mistralai/Mistral-Small-3.2-24B-Instruct-2506, checked 2026-11-25; not gated) |
| [bartowski/huihui-ai_Huihui-gpt-oss-20b-BF16-abliterated-GGUF](https://huggingface.co/bartowski/huihui-ai_Huihui-gpt-oss-20b-BF16-abliterated-GGUF) (MXFP4_MOE) | earlier build with the refusals removed, served on Modal (`gpt-oss-20b`); replaced by the official weights on 2026-12-06 | Apache-2.0: the GGUF card has no license field; the model it quantizes (huihui-ai/Huihui-gpt-oss-20b-BF16-abliterated) and openai/gpt-oss-20b are Apache-2.0 (checked 2026-11-25; not gated) |
| [Qwen/Qwen3-Embedding-0.6B-GGUF](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF) (Q8_0) | document search in the web app (`scripts/serve/embed.sh`), not trained on | Apache-2.0 (model card, checked 2026-11-10; not gated) |

Distributed weights must keep the base's LICENSE and say "fine-tuned from Qwen3.5-9B".

## Benchmark data

| Dataset | Use | License |
| --- | --- | --- |
| [HellaSwag](https://huggingface.co/datasets/Rowan/hellaswag) (`Rowan/hellaswag`, validation split) | `neuralgtr bench`; evaluation only, never trained on | MIT |
| [MMLU-Pro](https://huggingface.co/datasets/TIGER-Lab/MMLU-Pro) (test) | `eval-chat --suite mmlu-pro`; evaluation only | MIT (Hub card, checked 2026-11-24; not gated) |
| [GSM8K](https://huggingface.co/datasets/openai/gsm8k) (`main`, test) | `--suite gsm8k` | MIT (checked 2026-11-24) |
| [MATH-500](https://huggingface.co/datasets/HuggingFaceH4/MATH-500) (test) | `--suite math500` | no license on the card (checked 2026-11-24); a subset of MATH (Hendrycks et al.), MIT |
| [IFEval](https://huggingface.co/datasets/google/IFEval) (train, the only split) | `--suite ifeval`; checkers are our own (`ifeval.py`) | Apache-2.0 (checked 2026-11-24) |
| [HumanEval](https://huggingface.co/datasets/openai/openai_humaneval) (test) | `--suite humaneval` | MIT (checked 2026-11-24) |
| [MBPP](https://huggingface.co/datasets/google-research-datasets/mbpp) (`sanitized`, test) | `--suite mbpp` | CC-BY-4.0 (checked 2026-11-24): attribute if results are published |
| [MT-Bench prompts](https://huggingface.co/datasets/HuggingFaceH4/mt_bench_prompts) (train) | `--suite judge` (first turns, rated by a judge model) | Apache-2.0 (checked 2026-11-24) |
| Frozen real-search set (`data/evals/real-search-v1.jsonl`, ours) | `--suite real-search`; SearXNG results for hand-written queries, labeled by hand | page excerpts belong to their sites: kept local (gitignored), never trained on or redistributed |

All of these are also in the decontamination index, so no benchmark question can end up in
training data.

## On-disk format

```
data/<name>/          train.bin, val.bin, meta.json            (uint16 if vocab <= 65536, else uint32)
data/<name>-sft/      train.bin, train_mask.bin, val.bin, val_mask.bin, meta.json
data/evals/           real-search-v1.jsonl (frozen, labeled by hand)
```

`TokenBatcher` memory-maps these files and samples random windows of
`max_seq_len + 1` tokens. All of `data/` is gitignored.
