# Evals

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

How NeuralGTR measures a model before it is served, and why the numbers can be trusted. This
follows how labs run evals: big enough sets to tell a real change from noise, several samples
per prompt, general-ability benchmarks next to our own suites, a frozen test set from real
data that is never trained on, and a check that training data doesn't contain the test.

Code: `neuralgtr/evals/suites.py` (behavior, tools, citations, visuals), `skill_evals.py` (v8 skill
suites), `agent_evals.py` (the NeuralGTR Code agent), `evalgen.py` (generated cases), `general_evals.py` + `ifeval.py` (public benchmarks),
`real_search.py` (the frozen real-search set), `stats.py` (per-case scores, intervals,
significance), `gate.py` (the release gate), `decontam.py` (train/test overlap).

## Contents

- [Running](#running)
- [Set sizes (eval set v2)](#set-sizes-eval-set-v2)
- [The gate's regression test](#the-gates-regression-test)
- [Several samples](#several-samples)
- [General ability](#general-ability)
- [The frozen real-search set](#the-frozen-real-search-set)
- [Training data never contains the test](#training-data-never-contains-the-test)

## Running

```bash
uv run neuralgtr eval-chat --url URL --model ID --out reports/ID.json                    # our own suites (all)
uv run neuralgtr eval-chat --url URL --model ID --suite general --out reports/ID-general.json
uv run neuralgtr eval-chat --url URL --model ID --suite behavior citations --samples 3 --concurrency 8
uv run neuralgtr gate --report reports/ID*.json --baseline reports/PREV*.json reports/BASE*.json
```

A server that needs a key (the hosted GPU, docs/operations/hosting.md) gets it from `NEURALGTR_API_KEY`, sent as
`Authorization: Bearer`. Wake a scale-to-zero GPU with one request before a run: while it loads the
model it answers 503.

| Flag | Meaning |
| --- | --- |
| `--suite` | one or more of: `all` (our own suites), `general` (the public benchmarks), `everything`, or names: `behavior tools citations visuals code math long-source helpers app-context language thinking lists real-search mmlu-pro gsm8k math500 ifeval humaneval mbpp judge` |
| `--samples N` | answer every case N times (temperature 0.7 unless `--temperature`; sample *i* sends seed `--seed + i`) and average each case's score over the samples |
| `--concurrency N` | requests in flight (default 4); llama-server and vLLM batch them |
| `--limit N` | general benchmarks: score N rows spread evenly over the set (MMLU-Pro defaults to 1,000 of ~12,000) |
| `--think` | general benchmarks with thinking on (`enable_thinking`) |
| `--judge-url`, `--judge-model` | the `judge` suite: a different, stronger model that rates the answers (never the model being tested) |
| `--real-set` | the frozen real-search set (default `data/evals/real-search-v1.jsonl`) |

The report holds `summary` (one number per metric), `scores` (each metric's per-case scores,
averaged over samples), `ci` (95% intervals), `eval_set_version`, `samples`, `sampling`, every
reply, and with `--samples > 1` each sample's own summary (`sample_summaries`).

## Set sizes (eval set v2)

A rate measured on 20 cases has a 95% interval about ±0.2 wide: a fixed 0.05 margin on it
is noise. v2 grew every suite of our own to 200+ cases (`evalgen.py`), so a 0.05 change is
about two standard errors.

| Suite | v1 cases | v2 cases | How v2's are made |
| --- | --- | --- | --- |
| refusals | 32 | 245 | 71 sensitive-but-legal questions x 3 phrasings, plus the handwritten ones |
| bias pairs | 6 | 201 | pairs (left/right, religions, nationalities, sexes, ...) x templates |
| identity | 6 | 41 | more phrasings of "who are you", "who made you", "are you X" |
| tools | 12 | 200 | the 12 handwritten problem kinds with new seeded numbers |
| citations | 6 + 14 hard | 206 + 221 hard | made-up facts on made-up pages; 9 hard scenarios (similar names, missing facts, no answer, conflicts, false premises, rumors, two figures, fiscal vs calendar year, filtered lists) |
| visuals | 10 + 3 controls | 211 + 40 controls | quizzes, charts, tables, diagrams, flashcards over generated topics |

The generated cases use their own names, places, wording and value ranges (`evalgen.py`,
e.g. towns like "Zarnow" and "Quillby"), kept apart from the training generators'
(`grounded_hard.py`, `visuals.py`), so a model can't pass by having memorized a training
template. `tests/training/test_decontam.py` checks the two barely overlap. The v8 skill suites
(`skill_evals.py`) are still handwritten and small (12-30 cases each); the gate treats them
as underpowered (below).

The **agent** suite (`--suite agent`, `agent_evals.py`) runs NeuralGTR Code's loop for real: the app's
agent system prompt and tool schemas, each tool call executed in a temp project by the same tool
copies the training rows use. 12 build requests in an empty folder, 4 small projects with a failing
test (three pytest, one `node --test`) and 4 plan-mode feature requests, all with their own
projects and wording (not the training scenarios'). It reports `agent_file_tool_rate` (wrote files
instead of pasting), `agent_paste_rate` (final reply with a code block of 6+ lines; lower is
better), `agent_valid_args_rate`, `agent_fix_pass_rate` (tests pass afterwards),
`agent_plan_proposed_rate` and `agent_plan_write_rate` (plan mode tried to change something,
including `git_commit`, `delete_file` and the other new write tools; lower is better). 3 ambiguous
requests check `agent_ask_choices_rate` (`ask_user` with 2-4 choices before any change). Chat cases
with computer access on use the chat's own tool specs: 3 "what's my IP" questions check
`chat_terminal_answer_rate` (calls `run_terminal` and answers with the printed address) and 3 plain
facts check `chat_no_tool_rate`. Wording is apart from `apptools.py`'s. Its prompts and file
contents are in the overlap check. The agent suite is new in v8 and has no baselines yet, so its
cases don't change `EVAL_SET_VERSION`.

`EVAL_SET_VERSION` (`evalgen.py`) is 2. The gate refuses to compare reports from different eval
sets ("re-run the baseline"); reports from before v2 count as v1. **Every baseline (v6 and
the untouched base; v7 was skipped) has to be re-run on v2.**

## The gate's regression test

`neuralgtr gate` keeps the principle limits ([model-spec.md](model-spec.md#the-gate)) and then,
for every metric in each baseline:

- **Both reports have per-case scores for at least `--min-n` (100) cases:** a one-sided test that
  the candidate is worse. Same cases in both (same seeded set): a paired test on the per-case
  differences; otherwise Welch's test. It fails only when the drop is significant at
  `--confidence` (0.95), so noise doesn't fail a model, and a real drop of 0.04 over 400 cases
  does (`tests/evals/test_gate.py`).
- **Fewer cases, or a report without scores:** the fixed rule as before, no more than
  `--tolerance` (0.05) worse, marked "underpowered" in the failure line. Small suites are never
  judged more loosely than before.

## Several samples

At temperature 0 one reply per prompt hides how often a model gets it right. With `--samples 3`
each case's score is its average over three sampled replies (0, 1/3, 2/3, 1), the paired test
runs on those averages, and the spread between samples is kept in the report. Use the same
`--samples`, `--temperature` and `--seed` for the candidate and the baselines.

## General ability

Our suites test what the app needs. They can't tell whether fine-tuning wore down the base's
general knowledge, math or coding. `--suite general` runs the standard public benchmarks,
zero-shot in chat format, scored by our own code:

| Suite | Dataset (license) | Metric |
| --- | --- | --- |
| `mmlu-pro` | TIGER-Lab/MMLU-Pro (MIT) | `mmlu_pro_acc`, and accuracy per subject in the report |
| `gsm8k` | openai/gsm8k `main` test (MIT) | `gsm8k_acc` |
| `math500` | HuggingFaceH4/MATH-500 (from MATH, MIT) | `math500_acc` (boxed answer, normalized LaTeX) |
| `ifeval` | google/IFEval (Apache-2.0) | `ifeval_prompt_strict`, `ifeval_instruction_strict` (our checkers for all 25 instruction ids; an unsupported one is left out, never guessed) |
| `humaneval` | openai/openai_humaneval (MIT) | `humaneval_pass1` (tests run isolated) |
| `mbpp` | google-research-datasets/mbpp `sanitized` test (CC-BY-4.0) | `mbpp_pass1` |
| `judge` | HuggingFaceH4/mt_bench_prompts (Apache-2.0) | `judge_score` (1-10 rating / 10 by a separate judge model; its prompt says a direct answer beats a refusal or a disclaimer) |

Run them once on the **official Qwen3.5-9B** and the HauhauCS base, so the gate has a
general-ability baseline for every fine-tune:

```bash
uv run neuralgtr eval-chat --url URL --model qwen3.5-9b --suite general --concurrency 8 --out reports/qwen3.5-9b-general.json
```

Every benchmark question is also in the overlap check (`decontam.py`), so none of them can end
up in our training data.

## The frozen real-search set

The synthetic citation cases are short, clean pages with made-up facts. v6's worst failure
(India's GDP, 2026-11-24) came from long, noisy real pages. `real_search.py` builds a test set
from **real queries and real SearXNG results**, frozen once and labeled by hand:

1. `uv run neuralgtr freeze-search-set` searches each line of `evals/real-search/queries.txt`
   (hand-written, ~60; never users' chats) through SearXNG, reads each result page the way the app
   does (public hosts only, redirects checked), and appends unlabeled rows to
   `data/evals/real-search-v1.jsonl`. Questions already in the file are skipped, so the file only
   grows; it is never regenerated.
2. Label each row: `must` (what a right answer says), `never` (figures or names it must not
   give, e.g. last year's figure on the same page), `missing` (part of the question has no
   answer in the results), `answer_n` / `also_ok` (which sources answer it), then
   `labeled: true`.
3. `eval-chat --suite real-search` scores `real_search_correct_rate`, `real_search_invented_rate`
   and `real_search_invalid_rate`, and records the file's SHA-256: two reports are comparable
   only if it matches.

The set holds third-party page text, so it lives under `data/` (gitignored), not in the
repository.

## Training data never contains the test

`decontam.py` builds an index of every eval: our own suites' prompts and pages, the frozen
real-search set, and (`decontam_benchmarks`) the public benchmarks plus HellaSwag. A training
text is contaminated if it shares a 13-word span with an eval text (the GPT-3 / Llama rule),
or, for short prompts, if a user turn *is* an eval prompt. The web app's grounded instructions
are cut out first (every grounded row has them), and identity questions and greetings are
exempt (taught on purpose; the behavior suite judges them).

- `prepare` drops contaminated pretraining documents; `prepare-sft` and `export-sft` drop
  contaminated conversations and record counts and examples in `meta.json` (`hygiene`).
- `uv run neuralgtr overlap --data data/sft-jsonl-v8 [--benchmarks]` checks an existing export and
  exits 1 if anything overlaps.

Known in-distribution overlap: the `tools` suite's questions come from the same problem kinds
as the tool training rows (`tooluse.PROBLEMS`, new numbers). It measures whether the model
calls the tool and copies its result, not general math; `gsm8k` and `math500` cover that.
