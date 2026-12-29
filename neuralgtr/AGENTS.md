# neuralgtr/AGENTS.md

Rules for the Python package (`neuralgtr/`), on top of the repository's [AGENTS.md](../AGENTS.md), which always
applies. The package holds the GTR models, archived on 2026-11-30 (docs/project/decisions.md#2026-11-30-the-gtr-models-are-archived):
keep its tests, ruff and CI passing, add no new GTR work, and keep following the root file's **GTR models** and
**Code** rules (the CSAM block above all) if it is ever used again.

## Layout

Paths from the repository root. The repository's map is in [AGENTS.md](../AGENTS.md#layout).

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
```
