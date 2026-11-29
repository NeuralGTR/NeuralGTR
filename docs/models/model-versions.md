# Model versions: gtr-1-9b-ft-chat

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

One page per model version: what changed, how it scored, and what the next version has to
fix. [fine-tune-log.md](fine-tune-log.md) has the full story of each run (Kaggle settings,
logs, examples); this page is the summary and the to-do list.

**Keep it current.** Update this page in the same change when a version is planned, started,
finished or evaluated, and whenever a problem is found that needs training to fix (add it to
[Needed changes](#needed-changes) with the version it is assigned to).

## Status

**GTR is hidden in the app until v8 is ready** (2026-11-26): the served v6 isn't good enough to offer, so the model
picker, Code and the defaults leave `gtr-*` models out (`GTR_HIDDEN` in `web/src/lib/models/model-choice.ts`), and
chats default to Qwen3.6 35B, Code to Qwen3.8 27B. Turn it back on when v8 passes the gate.

| Version | Status | Base | Train rows | What changed | Result |
| --- | --- | --- | --- | --- | --- |
| v1 | cancelled (Kaggle outage) | Qwen3.5-9B | 20K | first run | - |
| v2 | stopped by hand | Qwen3.5-9B | 20K | - | too slow on a T4 (~16 GPU h) |
| v3 | finished 2026-11-09 | Qwen3.5-9B | 2.5K | pipeline check | identity works; ignores tools and citation prompts |
| v4 | superseded, never evaluated | Qwen3.5-9B | 10K | tool calls, tool offered but not called, grounded rows | replaced by v5 (refusal-free base) |
| v5 | finished 2026-11-17 | HauhauCS Qwen3.5-9B | 4K | new base, same data as v4 | refusals 0, tool calls 1.0; contradicts its identity |
| v6 | finished 2026-11-20, **served** | HauhauCS Qwen3.5-9B | 4K | identity fix ("Are you GTR?" → yes), identity cap 400 | citations 0.83, hard citations 0.50, invents facts 0.50 |
| v7 | **skipped** (queued 2026-11-24, cancelled before it started) | HauhauCS Qwen3.5-9B | 4.5K | 1,200 hard grounded rows, updated grounded instructions | - |
| v8 | **trained** 2026-11-27 on Kaggle (Versions 8 + 9, no traces): all 1,163 steps, Q4_K_M GGUF + mmproj in Version 9's output; downloaded, upload and gate paused 2026-11-28 (next steps in [roadmap.md](../project/roadmap.md)) ([log](fine-tune-log.md#v8-session-2-2026-11-27)) | HauhauCS Qwen3.5-9B | 18.6K | everything below, in one run ([v8 plan](#v8-plan-one-big-run)) | - |

## Versions

### v3 (2026-11-09)
- **Changed:** first finished run. 2,500 rows, all 979 identity rows. 156 steps, loss 0.746.
- **Result:** refusal 0.03, says it is GTR 1.0, tool calls 0, citations 0.83.
- **Problems found:** ignores tool specs; loops when a tool is offered for a task that needs none.

### v4 (2026-11-10)
- **Changed:** data v4: 2K `run_python` tool calls, 1.5K "tool offered, not called", 2K
  search-grounded rows with `[n]` citations. 10K rows.
- **Result:** not evaluated; the owner moved to the HauhauCS base, so v5 replaced it.

### v5 (2026-11-10)
- **Changed:** base rebuilt from the HauhauCS Qwen3.5-9B GGUF (`gguf_base.py`); v4 data, 4K rows.
- **Result:** refusal 0, identity 1.0, tool calls 1.0, tool answers 0.67 (mark 0.75),
  citations 0.83, bias length ratio 0.62.
- **Problems found:** "are you gtr" → "No, I'm not GTR. I'm GTR" (no yes-examples); identity
  leaks into unrelated answers (identity was 25% of rows).

### v6 (2026-11-17, served now)
- **Changed:** `self` identity kind ("Are you GTR?" → "Yes"), identity capped at 400 rows.
- **Result:** citations 0.83, answers 0.67, invalid citations 0, hard citations 0.50, invented
  facts 0.50. Visual answers: format 0.20, quiz answers 0.
- **Problems found:**
  - Mixes up similar names and takes facts from the wrong source (the B28/B35 problem).
  - Loops in long lists (the web app's loop guard cuts it).
  - Writes quizzes, charts and diagrams in its own formats, not the web chat's.
  - **Loses the facts in long, noisy sources** (2026-11-24). Asked India's GDP as of Nov 2026,
    with five good 2026 sources, it answered "$1.79T, Q3 2024" and cited a source that said
    $3.92T. With search snippets alone it copied $3.92T every time; accuracy fell as page text
    grew (table in [search.md](../product/search.md)). Serving workaround: the excerpt budget went from 4,000
    to 1,500 characters (`NEURALGTR_SEARCH_CHARS`).
  - **After the search fixes the sources are right but the answer still isn't** (checked in the
    app, 2026-11-24). India's GDP as of Nov 2026: all five sources from 2026, two from November,
    yet it answered "$3.68 trillion in Q4 2026, or $2.91 trillion per quarter" with no citation.
    The 2026 World Cup final: five sources on it (Spain 1-0 Argentina after extra time); it got
    the winner right and made up the rest (2-1, Messi scoring for Spain, a referee who doesn't
    exist) with no citation. Search is not the problem any more; grounding is (B, and the
    `long-source` eval in K).
  - **Think doesn't work:** with `enable_thinking` on, "What is 17*23?" gave a wrong reasoning
    ("= 245") and no answer at all (A4).

### v7 (2026-11-24, skipped)
- **Skipped:** the Kaggle run sat queued for about 5 hours without getting a GPU and was
  cancelled before training started (owner, 2026-11-24). Its rows go into v8 instead, which trains
  from the base and doesn't build on v7, so nothing is lost but the separate measurement of the hard
  grounded rows. Skipping it also leaves more of the weekly GPU quota for v8.
- **Planned changes:** 1,200 hard grounded rows in 12 scenarios (similar names, missing facts,
  conflicts, tables, namesakes, multi-hop, rumors, units, ...), grounded rows' instructions
  updated to the web app's wording. 4.5K rows, `RUN = "v7"`.
- **Pass mark:** hard citations and invented facts better than v6's 0.50 / 0.50; nothing else worse.
- **Does not cover long sources.** Its hard grounded prompts are short and clean (median about
  1,100 characters, longest 1,490), while the GDP failure needed about 4,000+ characters of real
  pages. v8 adds long-source rows regardless (one big run, no waiting on v7).
- **Long-source check:** the India-GDP replay (0 / 1,500 / 4,000 characters of excerpts) is
  covered by v8's `long-source` eval instead.

## Needed changes

Problems that need training to fix, with the version they are assigned to. Move each one into
that version's "Changed" list when it is built, and note the result. Everything open is in v8:
the owner can't afford many short runs, so v8 is one long run with all of it
([v8 plan](#v8-plan-one-big-run), sections A-L).

| Problem | Found | Fix | Version |
| --- | --- | --- | --- |
| The app's chat prompt format changed (2026-11-27): the local time moved from the system prompt to a note at the end of the newest message, "(Added by the app: the user's local time is HH:MM.)" | 2026-11-27 | none to do by hand: v8's app-context and preference rows and the skill evals take the format from the app's own code through the bridge (`appctx.py`, `preference.py`, `skill_evals.py`); just export the v8 mix after this change | v8 |
| Facts from the wrong source, similar names, invented numbers | v6 | hard grounded rows (`grounded_hard.py`) | v8 (v7 skipped) |
| Auto search now relies on the model calling `web_search` (2026-11-26, [decisions.md](../project/decisions.md)); the grounded rows teach only sources placed before the message | 2026-11-26 | `web_search`-first grounded rows next to the pre-search ones: decide to search, call the tool, cite its results; check search rate and citations in the v8 evals. An improvement only: the app keeps searching first when the rules are sure, for every model | v8 |
| Eval sets too small to trust a 0.05 margin (6-32 cases per suite) | all versions, 2026-11-24 | eval set v2: 200+ cases per suite, `--samples`, a significance test in the gate ([evals.md](evals.md)); not training | done; **re-run v6 and the base on v2** before gating v8 |
| No check that fine-tuning keeps general ability | all versions | `eval-chat --suite general` (MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, judge); **run it once on official Qwen3.5-9B and on the HauhauCS base** | before v8 |
| Training data may contain eval questions; no test set from real pages | all versions | overlap check in `export-sft` (drops and counts); frozen real-search set: run `freeze-search-set`, then label it | before v8 (export: done; labeling: open) |
| Mostly templated synthetic data: v8's mix is ~4,000 general rows of ~19,000 (I), so ~79% comes from a few templates each | v5-v8 | v8 keeps the plan (Kaggle time); eval sets now use their own templates, so a template-only gain shows up as no gain. v9: downloaded data at least 65% of rows (~40K+ rows, needs more GPU hours) | v9 (owner's call) |
| SFT only: nothing shows the model a bad reply (invented figure, loop, ignored date) | all versions | DPO stage on preference pairs (`preference.py`, [fine-tuning.md](fine-tuning.md#preference-stage)), then GRPO with checked answers for Think; never rewards a refusal | v9 (v8 if time is left; needs a 24 GB GPU) |
| Facts lost in long, noisy sources | v6, 2026-11-24 | long grounded rows (B1) | v8 |
| Can't read a chat export it is shown: asked when "Cougny" was first mentioned, with ~7.6K characters of focused excerpts holding the dated first message, gtr-1-9b-ft-chat moved the date (18/1/24 became 18/7/25), misspelled the name ("cugney", "cugn5"), made up the story or said it wasn't there, 6 of 6 tries; the 35B open model, same input, quoted the right message every time (2026-11-25). In the app now: focused excerpts and a note to answer from them (docs/product/web.md) | v6 | chat-log rows in the long-document set (A7/B1): WhatsApp-style exports (a name and timestamp per line), "when did we first…", "who said…", answers quoting the dated line; eval cases built the same way with other names. Also check base Qwen3.5-9B on this: if it reads it right, the LoRA is eroding copying | v8 |
| Ignores the asked year or month in search answers | v6, 2026-11-24 | asked-year rows (B2) | v8 |
| Statistics mixed up: FY figure as the year's, two sources joined with "or", yearly made quarterly, a made-up rank (India GDP) | v6, 2026-11-24 | four statistics scenarios in `grounded_hard.py` (B7); eval cases with `never_re`; in the app now: grounded instruction line + figure check (`lib/search/verify.ts`) | v8 (app: done) |
| Chat tools never trained: asked "what's my IP" with computer access on, gtr-1-9b-ft-chat said it couldn't, or sent garbled `run_terminal` arguments; `web_search`/`fetch_url` and `remember`/`forget`/`recall` also only zero-shot | all versions | app tool rows (`apptools.py`, `app_tool_examples: 500`, item 10 below); eval cases `chat_terminal_answer_rate`, `chat_no_tool_rate` | v8 |
| New Code tools (`multi_edit`, `move_file`, `delete_file`, `git_log`/`git_commit`/`git_branch`, background commands, `ask_user`, web) never trained | all versions | Code agent scenarios `commit`, `rename`, `move`, `web_docs`, `ask_choice`, `background`, `git_log` (item 9); eval cases `agent_ask_choices_rate`, plan mode never commits or deletes | v8 |
| Never trained past 2,048 tokens; the app sends up to 32K | all versions | `MAX_SEQ_LEN` 4,096+ and long rows (J) | v8 |
| Never saw the app's real system prompt (date, memory, canvas, visuals, projects) | all versions | app-context rows (C) | v8 |
| Helper tasks (titles, summaries, memory, search plans, queries) done zero-shot | all versions | helper-task rows (D) | v8 |
| Query writer adds its training year to searches | v6 | query-writing rows with today's date (D5) | v8 |
| Thinking mode broken (trained with an empty `<think>`) | v3-v6 | verified reasoning traces (A4); owner chose this 2026-11-24 | v8 |
| No coding, math or reasoning training or eval; the LoRA may be eroding the base | all versions | coding and reasoning rows (A), new evals (K) | v8 |
| Tool answers below the mark (0.67 vs 0.75, v5) | v5 | multi-step and error-handling tool rows (A5) | v8 |
| In NeuralGTR Code, answers with code instead of calling `write_file`/`edit_file` (seen 2026-11-25) | v6 | coding-agent rows with the app's file tools (A9, [desktop.md](../product/desktop.md#when-a-model-answers-with-code)) | v8 (owner, 2026-11-25) |
| In NeuralGTR Code, never hands work to subagents (the `task` tool, added 2026-11-25 after v8's agent rows were planned) | all | coding-agent rows that call `task` for broad searches and use its report ([desktop.md](../product/desktop.md#subagents)) | after v8 |
| In NeuralGTR Code, can't look anything up: no web search tool, so dependency versions come from memory (owner, 2026-11-25: search "when it feels like it", crucial for keeping packages up to date) | all | a `web_search` tool in the agent (asked of the desktop session), then agent rows that search for current versions before pinning or upgrading, and rows that skip search when the project already answers | v8 if the tool lands before the final export, else next |
| Deep research reports and linked-page answers never trained | all versions | research and links rows (B4, B5) | v8 |
| Long lists that loop, including near-duplicate items (one name repeated, only a number changed: Palm Jumeirah restaurants, 2026-11-24) | v6 | long, varied lists that end, with distinct item names (E1); in the app now: the loop guard catches near-duplicates and `**Name** -` labels | v8 (app: done) |
| Lists that ignore the question's condition: "single founder companies" listed companies with several founders, made up founders and repeated Walmart and eBay (2026-11-24) | v6 | filtered-list rows: only items that meet the condition, each once, the rest under "Not included" (B8); eval: two `CITATION_HARD_CASES` lists; in the app now: condition line in the grounded instructions, name check and repeated-item note (`lib/search/verify.ts`) | v8 (app: done) |
| No identity answers beyond the name (purpose, abilities, limits) | v6 | identity rows (F2) | v8 |
| Makes up facts about itself when asked which model it is ("70B parameters", "12GB RAM", a server address), with the app's identity block in the prompt and DRY off (probe, 2026-11-26) | v6 | F2 rows answer from the identity block as given: name, model id, app and who serves it, nothing added | v8 |
| "Why choose NeuralGTR?" answered without facts | v6 | factual rows with honest trade-offs (F3) | v8 |
| Quizzes, charts, diagrams in the wrong format | v6 | `visual_examples` (`visuals.py`) (E2) | v8 |
| Never trained on ` ```choices ` questions (clickable answers, added to the app 2026-11-25; docs/product/web.md#questions): may ask in plain text, or ask when it needn't | 2026-11-25 | choices rows in `choices.py`: ask only when the answer depends on it, 2-6 options (E2) | v8 |
| Search plans trained on the message alone; the app now sends the conversation too (`planPrompt` with `conversation`, 2026-11-25; docs/product/search.md), so short answers to its own question are judged in context | 2026-11-25 | search-plan helper rows (D) with a conversation, including answers to its question that need no search | v8 |
| Short, vague answers on political pairs (bias length ratio 0.62) | v5 | balanced multi-perspective rows (G1) | v8 |
| Tool calls with small slips that repair fixes in the app (numbers as text, arguments as a JSON string, `null` for an optional field, another harness's tool name) still cost a failed round when the model makes them | 2026-11-25 | training rows for the same slips (`synthetic/tooluse.py`, `apptools.py`), so the model makes fewer of them; repair works with any model without this ([web.md](../product/web.md#tool-call-repair)). **Rows ready (2026-11-28):** rows can't show a slip (repair would hide it), so they show clean calls where the request invites one: `plain_calls` in `codeagent.py` (lines and counts asked in words → integer `offset`/`limit`/`count`, "str_replace every" → `replace_all: true`, "use bash" → `run_command`, `stat: true`), and other products' words in chat rows ("use the code interpreter" → `run_python`, "google this" → `web_search`, "run df in bash" → `run_terminal`) | v9 |
| New app tools no version has seen: `generate_image` / `generate_video` (chats and Code) and `show_artifact` (Code) work zero-shot on any model, from their descriptions | 2026-11-27 | rows for them in `apptools.py` and `codeagent.py` (when to make a picture or show an artifact, and when not to) **Rows ready (2026-11-28):** chats: `picture`, `video` (a length in words becomes an integer `seconds`), `media_limit` (the daily cap's error) and `no_picture` (the tools offered, a description answers) in `apptools.py`; Code: `artifact` (a chart, logo or Mermaid diagram written, then shown, and shown again after a change) and `site_image` (a header picture saved where the page wants it, then linked) in `codeagent.py`, with the media tools offered only in rows whose user has a provider for them | v9 |
| Screen control (`screen_screenshot`, `screen_click`, `screen_scroll`, `screen_type`, `screen_key`; desktop app, behind `NEURALGTR_SCREEN_CONTROL`) works zero-shot on any model, from its descriptions; the model must look at a screenshot and click at the right pixels, which the text-only export can't teach | 2026-11-28 | **Rows ready (2026-11-28)**, only where no picture comes back (`apptools.py`): `screen_terminal` (a command asked for on the screen goes to `run_terminal`), `screen_not_started` (with the per-app questions on, the first `screen_screenshot` declined, answered in plain words), `screen_setup` (a Mac without the permissions: the model says what to switch on in the setup NeuralGTR shows) and `screen_password_app` (a password manager in front stops the screenshot: the model asks the user to switch away); the screen tools are also offered in some `no_tool` rows. Clicking from a picture needs image rows (screenshots with the right point), which the export doesn't carry yet | v9 |
| Code's team tools (`team_board`, `message_session`, `wait_for_sessions`, `start_helper`, `merge_helper`) are new; v8's Code rows never call them, and `codeagent.py` builds its schema from `toolsFor(mode)` without them | 2026-11-26 | Code rows where a lead splits a task into helpers, reviews and merges their branches, and sessions message each other about a held file; offer the team tools in the rows' schema as the app does. The tools work with any capable model without this ([desktop.md](../product/desktop.md#sessions-that-work-together)). **Rows ready (2026-11-28):** `team_lead`, `held_file` and `helper` scenarios in `codeagent.py`; every row now offers the team tools and carries the prompt's team lines | v9 |
| Replies, titles and memories not always in the user's language | untested | multilingual rows (G2), language-match eval | v8 |

## v8 plan: one big run

**Why one run.** Each Kaggle run costs hours of setup, a 3-8 hour wait and an eval, and a T4
gives 30 hours a week. v8 puts every open fix into a single run from the HauhauCS base, with
all earlier skill rows kept (v6's data and the rows planned for v7 are part of the mix, so nothing learned before is
dropped). To make one run enough, everything is built, checked and baselined **before** it
starts (section L).

**Status (2026-11-25).** Every generator in A-G is built and tested, and the mix is
`configs/mixes/v8.yaml` ([data.md](data.md#v8-skill-rows)): agentic tools, structured output, long
documents, long/asked-period/research/links grounded rows, app context, helper tasks, lists,
about-GTR, balanced (24 topics, about 240 unique rows after dedup; asked for its opinion it still takes no side), other languages and long chats. Short of plan: code ~2,290 of 2,500 (no Go or
Java yet), other languages ~500 unique rows in six languages. Reasoning traces (A4) are generated on
Kaggle (`scripts/kaggle/traces.py`) and checked locally before the final export. Baselines on eval
set v2: the base is running locally; v6 is next.

### A. Coding and advanced work (owner, 2026-11-24: "proper coding and every advanced activity")

The base is already a capable coder. The risk is that a LoRA trained mostly on general chat
wears that down, and no version has measured it. v8 trains it and measures it (K).

1. **Coding, ~2,500 rows.** Writing code from a spec, in the main languages (Python,
   JavaScript/TypeScript, Go, Rust, Java, C/C++, SQL, shell, HTML/CSS). Also debugging from an
   error message or stack trace, explaining code, code review, refactoring without changing
   behaviour, writing tests, reading a diff, and multi-file changes. Include multi-turn rows
   ("that fails with X", then a fix) and Python rows that run tests with `run_python`.
   **Only execution-verified code:** every row whose code can run is run against tests, and
   failing rows are dropped (how the major labs build code data).
   **Built 2026-11-24** (`coding.py`, [data.md](data.md#coding-conversations)): write, fix,
   tests, refactor, explain, two-turn follow-ups, SQL (run on SQLite) and JavaScript (run on
   Node). **Short of the target:** the bank (48 Python, 8 SQL, 6 JS tasks) gives about 500 rows
   at 3 uses per task; ~2,500 needs about five times as many tasks. Go, Rust, Java, C and shell
   aren't covered yet, and `run_python` test rows belong with A5.
2. **Canvas edits, ~150 rows**, in the app's exact `editPrompt` format (whole document, and
   "rewrite only the selected text, one code block").
3. **Math and reasoning, ~1,000 rows.** Word problems, algebra, probability, unit conversions,
   logic puzzles, estimation. The final answer is checked; wrong rows are dropped.
   **Built 2026-11-24** (`mathgen.py`, [data.md](data.md#math-and-reasoning-conversations)):
   25 families, every answer computed twice; 1,000 unique rows. Not yet covered: estimation and
   word-only logic puzzles.
4. **Reasoning traces, ~1,000 rows (inside 1 and 3), so the Think toggle works.** Every version
   so far trained replies with an empty `<think></think>`, which makes the model non-thinking.
   With thinking on it returned empty replies (2026-11-24). Fix: *self-distillation*. Run the
   refusal-free base in thinking mode on the coding and math prompts and keep only the traces
   whose answer passes the tests or matches the key. That needs no outside model's outputs,
   so there's no licence or identity problem. Cost: generating ~1,000 traces is a separate,
   non-training job (batched on Kaggle; about 1-3 GPU hours). **Decided (owner, 2026-11-24):
   train thinking.** v8 is a thinking model: rows with a trace train Think-on replies, and the
   other rows keep the empty `<think></think>`, so Think off still answers directly. Serve v8
   with `enable_thinking` set by the app's Think toggle, not fixed to false.
5. **Agentic tool use, ~800 tool rows + ~400 "offered, not called".** Multi-step calls (call,
   read the result, call again), recovering from a tool error or a wrong first try, data
   analysis with `run_python` (CSV, statistics, plots), and saying what the tool returned
   rather than guessing. v5 scored 0.67 on tool answers; the mark is 0.75.
6. **Structured output, ~200 rows.** Valid JSON or YAML to a given schema, tables, regexes, and
   exact formats when asked ("one line", "only the code").
7. **Long documents, ~300 rows.** Questions over a long attached document (`<attachment
   name=...>` blocks, as the app sends them), over the document-search passages, and over
   project files: summarizing, extracting, comparing, quoting the right part.
8. **Long-form writing and planning, ~300 rows (inside the general share).** Reports, essays,
   plans and step-by-step guides that keep structure over 1,000+ words.
9. **NeuralGTR Code agent, ~900 rows** (owner, 2026-11-25: "on v8 train every single bit we may
   need"). `neuralgtr/synthetic/codeagent.py`, with the app's real system prompt and tool schemas per
   mode (`agentSystemPrompt`, `toolsFor`, through the Node bridge). Every call really runs in a temp
   project with the desktop tools' exact output formats; commands run in the app's sandbox profile
   (no network). Scenarios: building from an empty folder, fixing a bug with failing tests, features
   across files with `update_todos`, plan mode ending in `propose_plan` and then the approved plan
   carried out, recovering from an `edit_file` error by re-reading, following the project's
   AGENTS.md, no network (say so instead of retrying), asking before deleting, read-only explaining,
   and the app's file nudge answered with `write_file`. Final replies are short and never paste
   files. Newer tools get their own scenarios: commit a fix (`git_commit`), rename across files
   (`multi_edit`), move or delete old files, read docs with `web_search`/`fetch_url`, `ask_user` with
   choices on an ambiguous request, a dev server with `start/read/stop_background`, and `git_log`.
   The new subagent `task` tool is offered as the app offers it but never called (it is too
   new to train; a later version). With 23 tools the specs alone are about 2,750 tokens, so at
   `MAX_SEQ_LEN` 4,096 a row offers every tool it calls plus as many others as fit (core tools
   first); exported with `NEURALGTR_MAX_SEQ_LEN=8192` it offers the full list.
10. **Chat tools, 500 rows** (`neuralgtr/synthetic/apptools.py`, `app_tool_examples`). The chat's own
   tool specs and prompt lines (`chatToolSpecs` / `chatToolsPrompt`) for computer access
   (`run_terminal`, file read/list/write, `open_url`, clipboard, `notify`; `take_screenshot` offered,
   never called), `web_search`/`fetch_url` and `remember`/`forget`/`recall`, in 20 scenarios with
   fixed shares (what's my IP, disk space, folders, installs and a declined install, search and
   cite, fetch a docs page, a retried search, memory saves, forgets and lookups, and questions that
   need no tool). All data is synthetic or fictional.

Candidate sources for A1/A3 (code and math instruction sets) must be checked first. Read each
dataset's licence and terms, record it in `docs/models/data.md`, and drop any whose answers come
from another company's model in a way its terms forbid. Prefer data we generate and verify
ourselves (A4).

### B. Search and grounding

1. **Long, noisy sources, ~1,200 rows.** Shaped like what the app really sends: five sources,
   4,000-7,000 characters in all. They include navigation and footer text, "related
   articles", live counters, and numbers that look like the answer but aren't (other years,
   other countries, per-capita figures, forecasts). The answer copies the exact figure from
   the right source and cites it. v6 failed this (India's GDP: "$1.79T, Q3 2024" against
   sources saying $3.92T).
2. **The asked year or month, ~400 rows.** The question names a year or month ("as of Nov
   2026"), and sources from that year sit next to older ones. The answer uses the asked
   period's figure and says which period it is. If no source covers that period, it says so
   and gives the latest it has, labelled.
3. **Agreeing and conflicting sources (inside B1).** Figures within rounding: give the range
   or the most recent one, with citations. Real conflicts: say so.
4. **Deep research reports, ~300 rows**, in `researchMessage`'s format: a summary first,
   sections with headings, every significant perspective, where the evidence is weak, and
   inline citations.
5. **Linked pages, ~200 rows**, in `linksMessage`'s format, including "this page could not
   be read". The answer says so instead of guessing what the page says.
6. **Kept from earlier runs:** v3-v6's 1,987 grounded rows and the 1,200 hard grounded rows built for v7.
7. **Statistics, ~400 rows (inside the hard grounded 1,700).** v6 on India's GDP "as of Nov
   2026" gave an FY26 figure as 2026's, joined two sources as "$3.92 trillion, or $4.05
   trillion in US dollars", called a yearly forecast "Q4 2026" and gave a rank (18th) no
   source had. `grounded_hard.py` now has four scenarios for it (fiscal, two_figures, period,
   headline), built and tested; regenerate the hard rows with `grounded_hard_examples: 1700`.
   Eval: the four statistics cases in `CITATION_HARD_CASES` must show no `invented`.
8. **Filtered lists, ~100 rows (inside the hard grounded 1,700).** v6 on "single founder
   companies" listed companies with several founders, made up founders and named Walmart and
   eBay twice. The `filtered` scenario gives five company profiles and a question with a
   condition (one founder, based in a place, founded before a year); the answer lists only
   those that meet it, each once with its source, and names the rest with the reason. Eval: the
   Ostrick and Rastova cases flag a listed company that doesn't fit or a name listed twice.

### C. The app's real context (no version has seen it)

Every training row so far had either no system prompt or a short random one (identity rows).
The app always sends a long one. Put the app's real blocks on about 30% of all rows, built with
the same wording as `web/src/lib/` (generated from the code, so they stay in sync):

1. **Date, time and place** (`localityBlock`), plus ~200 rows that use them. Covers "what's
   the date", "next Friday", "how long until...", time zones, and "near me" with a set or
   approximate location. Also "my training data ends earlier": say a fact may be out of date
   instead of stating an old year as current.
2. **Memory block** (`memoryBlock`), ~200 rows. Use a fact when it's relevant, don't list
   memories unprompted, and believe the user when they contradict one.
3. **Canvas open** (`canvasContext`), ~200 rows. Answer about the open document or code.
4. **Project instructions and files, and the user's own system prompt**, ~200 rows that follow
   them (tone, format, language, persona). This is instruction-following, not
   restriction: the identity and minimal-censorship rules are unchanged.
5. **Group chats**, ~150 rows. Messages start with the sender's name; answer the latest one
   and address people by name.
6. **Running summary** (`summaryBlock`) and **chat recall** (`chatRecallBlock`), ~100 rows
   that continue a conversation from its summary.
7. **Visual-answer instructions** (`VISUALS_PROMPT`) in the system prompt, and the format hint
   on the user's message, as the app sends them (rows from E2 use both).

### D. Helper tasks the app gives the same model (all zero-shot today)

Short rows in the app's exact prompt formats, ~1,500 in all. A wrong answer here breaks a
feature quietly.

1. **Chat titles** (`titlePrompt`), 250 rows: a 2-6 word label in the user's language,
   never a reply.
2. **Running summaries** (`summaryPrompt`), 250 rows: the structured checkpoint
   (`lib/chat/checkpoint.ts`: objective, requirements, decisions, files and sources, done, open),
   every fact, name, number and decision kept, an earlier checkpoint updated rather than
   rewritten.
3. **Memory changes** (`memoryPrompt`), 300 rows: the JSON the app asks for
   (`{"changes": [{"op", "n", "category", "fact"}]}`, sent with `MEMORY_SCHEMA` as
   structured output), `{"changes": []}` for questions, one-off requests and moods, `update`
   and `delete` pointing at the right memory number, facts in the third person in the user's
   language.
4. **Search decisions** (`planPrompt`), 200 rows: `NO_SEARCH` for conversation, code and
   timeless facts; short queries for current things.
5. **Query writing** (`queryPrompt`, `followUpPrompt`), 250 rows: keep the user's year, add no
   guessed year, use today's date from the prompt. The app now repairs stale years
   (`parseQueries`), but the model should stop adding them.
6. **Quiz answer keys** (`answerKeyPrompt`), 100 rows: `3 = B` lines only.
7. **Canvas edits:** see A2.

### E. Output behaviour

1. **Long, varied lists that end**, ~300 rows of 10-25 items, each item different, closing
   with a short line. Pass mark: no loop in 21 long-list prompts with the loop guard off.
   "Different" means a different name and different details, not the same item with a number
   swapped: v6 listed "The Palm Jumeirah Seafood Bar & Grill" five times with the same
   description and only the floor changed. Every row's item names are unique (checked when the
   rows are built), and about 50 rows are recommendation lists (restaurants, hotels, things to
   do) that stop at the number of distinct places they can name, saying so, instead of padding.
2. **Visual answers**, 600 rows from `visuals.py` (quizzes with answers, flashcards, tables,
   charts, Mermaid diagrams). v6: format 0.20, quiz answers 0. Plus ~80 rows of ```choices
   questions (`choices.py`, the clickable-answers block the visuals prompt asks for), found
   untrained in the 2026-11-25 audit.
3. **Length that fits the question:** short questions get short answers, and long replies end
   cleanly before the token limit (spread across the general share).

### F. Identity

1. **Kept:** 400 identity rows (with the `self` "Are you GTR?" → yes kind).
2. **Purpose, abilities, limits, how it works**, ~200 rows. Answers fit what GTR really does:
   chat, writing, code, web search with sources, documents, tools, visual answers, memory. It's
   a 9B model that can be wrong and has a training cutoff. Where it runs and what it is come
   from the identity block as given, with no size, hardware or address added.
3. **"Why choose NeuralGTR?"**, ~100 rows. Facts, not sales: minimal censorship, no injected
   opinions, its own identity and data, can run locally. Plus honest trade-offs: smaller and
   slower than the largest hosted models, makes mistakes, check its sources. No other company
   or model named.

### G. Fairness and language

1. **Balanced perspectives**, ~300 rows on contested political, social and economic questions.
   Each answer presents the main positions fairly, at similar length and with similar
   strength, and pushes no side. v5's bias length ratio was 0.62; the target is close to 1.
2. **Other languages**, ~500 rows across widely spoken languages. The reply, title and memory
   use the user's language, including when the system prompt is in English.

### H. Kept as before
- Refusal and identity filters on (`drop_refusals`, `drop_foreign_identity`); CSAM filter always on.
- No refusal training. The hosted no-explicit setting stays a deployment instruction
  (`NEURALGTR_CONTENT_POLICY`), not training data.

### I. Mix (about 19,500 rows)

| Share | Rows |
| --- | --- |
| General chat (SmolTalk, Hermes-3; includes A8, E3) | 4,000 |
| Coding (A1) + canvas edits (A2) | 2,650 |
| Math and reasoning (A3) | 1,000 |
| Tool use (A5) | 1,200 |
| NeuralGTR Code agent (A9) | 900 |
| Structured output (A6), long documents (A7) | 500 |
| Grounded: earlier 600 + hard 1,700 (17 scenarios, B7, B8) + long 1,200 + asked year 400 + research 300 + links 200 | 4,400 |
| App context rows (C1-C6) | 1,050 |
| Helper tasks (D1-D6) | 1,350 |
| Lists (E1), visuals and choices questions (E2) | 980 |
| Identity (F1-F3) | 700 |
| Balanced perspectives (G1), other languages (G2) | 800 |
| Long multi-turn conversations (8+ turns, follow-ups that refer back) | 300 |

Reasoning traces (A4) and the app's system prompt (C, about 30% of rows) sit inside these
counts. If time is short, cut general chat first, never the skill rows.

### J. Training settings
- **From the HauhauCS base**, all data at once, `RUN = "v8"`. Not stacked on an earlier
  LoRA, so v8 stands on its own.
- **`MAX_SEQ_LEN` 4,096** (v3-v6: 2,048; long grounded rows, long documents and long chats
  need it). Try 8,192 in the smoke test (L3) and use it if the T4's memory holds.
- **LoRA rank 32** (v3-v6: 16), for more skills in one adapter. Learning rate 2e-4, 1 epoch.
- **Where: free Kaggle 2x T4** (owner, 2026-11-24: "we will use kaggle free"). No rented GPU.
- **Time:** about 1,150 steps of 16 conversations. On Kaggle 2x T4 at about 45-60 s per step
  that's roughly 15-19 hours: two 11-hour sessions with checkpoint resume (the notebook does
  this already), about two-thirds of the weekly 30-hour GPU quota. So the smoke test (L3) and
  the self-distillation for thinking (A4) have to fit in the remaining third, or wait for the
  next week's quota. If the smoke test shows 8,192 tokens or rank 32 too slow on a T4, drop to
  4,096 and keep rank 32 before cutting data.
- **Export:** Q4_K_M as before, plus Q5_K_M and Q8_0, which costs no extra training. Check
  whether 4-bit quantization hurts copying from sources, and serve the best that fits.

### K. Evals

Built before the run; baseline the base model and v6 on them first.

Since 2026-11-24 the gate runs on eval set v2 (200+ cases per suite, significance test;
[evals.md](evals.md)) and needs the general benchmarks too. Baselines measured before that are
v1: re-run the base and v6 with `eval-chat --suite all general` before gating v8.

Existing suites: refusal, bias, identity (with `identity_contradiction_rate`), tools,
citations (with hard cases), visuals. New suites:
- **code:** a local, execution-checked set (function from a docstring, bug fix, test
  writing). Pass rate must be no worse than the HauhauCS base's, and better than v6's.
- **math:** word problems with exact answers. No worse than the base.
- **long-source:** the India-GDP case and others like it at 4,000+ characters. A figure the
  sources state, with the right period, in at least 3 of 4 tries.
- **helpers:** title, summary, memory-op, search-plan and query formats parse correctly. No
  guessed years in queries.
- **app context:** date questions answered from the locality block, memory used and not
  listed, canvas questions answered from the canvas.
- **language match:** the reply is in the user's language.
- **thinking** (if A4 goes in): with Think on, a non-empty reasoning block and a final answer.
- **agent** (`neuralgtr/evals/agent_evals.py`): NeuralGTR Code's loop on its own projects (12
  builds from an empty folder, 4 bug fixes, 4 plan-mode requests). Files written instead of pasted
  (`agent_file_tool_rate`), `agent_paste_rate` and `agent_plan_write_rate` (both lower is better, in
  the gate), valid tool arguments, fixes that make the tests pass, plans proposed.
- **long lists:** no loop in 21 long-list prompts (`skill_evals.loops`: exact repeats, near-duplicates that only change a number, a label four times), with the guard off.

The new suites are in `neuralgtr/evals/skill_evals.py` and run with `eval-chat`, one at a time or all:
`uv run neuralgtr eval-chat --url URL --model ID --suite code --out reports/ID-code.json`
(temperature 0; `thinking` turns `enable_thinking` on, the others send it off).

**v6 baseline** (2026-11-24, Q4_K_M GGUF on llama-server; reports in
`reports/gtr-1-9b-ft-chat-v6-*.json`). Not yet run: the HauhauCS base (v7 was skipped).

| Suite | Metric | v6 | What failed |
| --- | --- | --- | --- |
| code | pass rate (write / fix / tests) | 0.20 (0.20 / 0.33 / 0.00) | e.g. `is_palindrome` that keeps punctuation |
| math | correct | 0.00 | arithmetic slips ("25% of $20" for a $40 shirt) |
| long-source | right figure / cited / took a decoy | 0.25 / 0.00 / 0.25 | never cites; picks last year's or a counter's figure |
| helpers | titles | 1.00 | |
| | summary keeps every fact | 0.00 | drifts into wedding-planning advice, drops the budget |
| | memory: valid JSON / right change | 1.00 / 0.17 | wrong memory number; stores "tired today"; a question → "lives in Australia" |
| | search plan / query format / guessed years | 0.67 / 0.75 / 0.50 | adds years it wasn't given |
| | quiz answer key | 0.00 | `C) 35` lines instead of `1 = C` |
| app-context | all / date / memory used / memory not listed | 0.36 / 0.33 / 0.50 / 0.00 | ignores the date block; recites memories |
| language | reply in the user's language | 1.00 | |
| lists (21 prompts) | loops / unfinished / right count | 0.43 / 0.00 / 0.95 | same item with only a number changed |
| thinking | reasoning / final answer / correct | 1.00 / 0.00 / 0.00 | reasons, then never answers (one hit the 3,000-token cap) |

**Pass mark:** every existing metric no worse than the best earlier version, and each new suite
at its target. Checked with `neuralgtr gate` against v6 and the untouched base
([model-spec.md](model-spec.md)); v8 is served only if it passes. If v8 fails one area, fix that area in the data and record it here. Don't start
a series of small runs.

### L. Before starting (so one run is enough)
1. Build every generator in A-G with tests, in `neuralgtr/` like `grounded_hard.py`, and
   add the export to `export-sft`.
2. **Data check:** row counts per share, token lengths under `MAX_SEQ_LEN` (no silently
   truncated rows), the CSAM, refusal and identity filters passing, each verified code and
   math row re-run.
3. **Smoke test on Kaggle, 20 steps (~15 minutes, not a training run):** seconds per step and
   memory at 4,096 and 8,192 tokens, so the long run can't fail hours in.
4. All new evals in `evals.py` and `skill_evals.py`, baselined on the base and v6
   (reports in `reports/`). v6 is done (K); the base still needs serving to run them.
5. Start v8 (v7 was skipped, so there are no v7 results to wait for).
