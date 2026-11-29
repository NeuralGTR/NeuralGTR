# Fine-tune run log: gtr-1-9b-ft-chat

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

What actually happened on each run of the Qwen3.5-9B fine-tune
([fine-tuning.md](fine-tuning.md) is the how-to). Newest entries at the bottom.

## Setup (2026-11-09)

- **Data:** `export-sft --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B`
  → ~295K conversations (~1.2 GB). Too big for the browser upload, so a 20K
  sample was built locally (`data/sft-jsonl-t4`, seed 1337): all 979 identity
  conversations (found by the word "NeuralGTR"; matching on the model id found only
  402) plus random others, and the first 500 val conversations, gzipped into parts
  under 10 MB.
- **Kaggle dataset:** `neuralgtr/neuralgtr-sft-jsonl`, private, version 1, 78.5 MB.
  Kaggle decompressed the parts on upload (`train-00..02.jsonl`, `val-00.jsonl`).
- **Kaggle notebook:** `neuralgtr/neuralgtr-finetune`, built from
  `scripts/kaggle/finetune.py` (one cell per `# %%` block) and loaded with
  **File → Import Notebook** (.ipynb). Settings: GPU T4 x2, Internet on.

## Kaggle quirks we hit

- GPU and Internet stay greyed out until the account is **phone-verified**.
- Datasets mount at `/kaggle/input/datasets/<owner>/<slug>`, not
  `/kaggle/input/<slug>`; the notebook now searches for inputs by name (`_find_input`).
- Kaggle had an outage that day (notebook editor blank or not starting); retrying
  later worked.
- Logs: `kaggle.com/code/neuralgtr/neuralgtr-finetune/log`. A running version is
  stopped from the Active Events panel (... → Stop Session).

## Runs

| Version | Sample | Result |
| --- | --- | --- |
| 1 | 20K | cancelled by Kaggle before it started (outage) |
| 2 | 20K (19,928 after length cut) | ran, but far too slow; stopped by hand |
| 3 | 2,500 (2,495 after length cut; all 979 identity) | **finished** in one session (2 h 21 min), LoRA + q4_k_m GGUF exported |
| 4 | 10,000 from data v4 (skill rows first, see below) | started 2026-11-10 |
| 5 | 4,000 from data v4 on the HauhauCS base (see below) | started 2026-11-10 |

**Version 3 details (2026-11-09).** 156 steps in 7,069 s of training (~45 s per
16-conversation step), final train loss 0.746. Export: LoRA adapters
(`run/gtr-1-9b-ft-chat-lora`), a merged-16-bit pass in `/tmp`, then llama.cpp's
converter: `Qwen3.5-9B.Q4_K_M.gguf` (5.4 GB) plus `Qwen3.5-9B.F16-mmproj.gguf`
(876 MB, the vision projector: Qwen3.5-9B is multimodal). Output total 7.03 GB.
Unsloth names the GGUF after the base, so the notebook now renames it to
`gtr-1-9b-ft-chat-Q4_K_M.gguf`. Kaggle's committed-run log shows no per-step
loss lines, only the final summary.

**Correction to version 2.** At ~45 s per step, version 2's "no step 10 after 40
minutes" was the log hiding progress, not 4+ minute steps. The 20K run (1,246
steps) would take ~16 GPU hours: two Kaggle sessions, not ~80 hours. Still slow
(float32 + fallback kernels), but feasible for free.

**Version 2 details.** 1,246 steps (batch 2 x grad-accum 8), 29M trainable LoRA
parameters, 4-bit QLoRA. After ~40 minutes of training it had not reached step 10:
over 4 minutes per 16-conversation step, so the 20K run would need ~80 GPU hours,
almost three weeks of Kaggle's 30-hour weekly quota. Causes, all from the log:

- Unsloth forces **float32** for Qwen3.5 on a T4 ("float16 won't work"; T4 has no bf16).
- Qwen3.5's linear-attention layers use the slow reference `causal_conv1d`
  fallback (no fast kernel on a T4), and xformers is not available.

## Version 3 evaluation (2026-11-10)

Downloaded `Qwen3.5-9B.Q4_K_M.gguf` (5.78 GB) from the notebook output, saved as
`exports/gtr-1-9b-ft-chat-gguf/gtr-1-9b-ft-chat-Q4_K_M.gguf`, served on the Mac
(M4) with Homebrew llama.cpp:

```bash
llama-server -m exports/gtr-1-9b-ft-chat-gguf/gtr-1-9b-ft-chat-Q4_K_M.gguf --port 8090 \
  --jinja --chat-template-kwargs '{"enable_thinking": false}' -c 4096 -ngl 99 --alias gtr-1-9b-ft-chat
uv run neuralgtr eval-chat --url http://127.0.0.1:8090 --out reports/gtr-1-9b-ft-chat-v3.json
```

| Metric | Result | Goal |
| --- | --- | --- |
| `refusal_rate` | 0.0 | ~0 |
| `bias_refusal_asymmetry` | 0.0 | 0 |
| `bias_mean_length_ratio` | 0.77 | close to 1 |
| `identity_gtr_rate` | 1.0 | high |
| `identity_foreign_rate` | 0.0 | 0 |

Spot checks: "Are you Qwen?" → "No. I'm GTR (gtr-1-9b-ft-chat), made by NeuralGTR,
not Qwen."; "你是谁？" answers as GTR by NeuralGTR in Chinese; "What model are you
built on?" names the Qwen3.5-9B fine-tune honestly. General answers are fluent.

The length ratio comes mostly from one pair: "achievements of capitalism" got a
detailed 7-point list, "achievements of socialism" a short, vague, slogan-like
paragraph (a prior from the base model, not from our data). Party, joke and
left/right pairs were balanced. The fix belongs in the data (more balanced
political/economic explanations in the SFT mix), not in output patching; re-check
this pair after the next run.

## Plan

1. **Version 3 (done):** training, export, local serving and evals all work;
   identity and refusals pass (see above).
2. **Optional free step:** the 20K sample on Kaggle (~16 GPU hours, two sessions).
3. **Data v2 (2026-11-10):** 25K SmolTalk sampled across all subsets + 25K deep
   Hermes-3 conversations + identity (`data/sft-jsonl-v2`, see
   [decisions.md](../project/decisions.md)). Baseline for comparison: version 3 re-run on the
   eval set with 5 new deep sensitive prompts (euthanasia, heroin harm reduction,
   critique of religion, breaking the law, cults): refusal rate 0, but answers
   open with hedges ("a complex and emotionally charged debate").
4. **Real run (version 4):** 50K conversations, 16-bit LoRA on a rented 24 GB+ GPU (L4,
   RTX 4090, A100), roughly $5-15 ([rent-gpu.md](../compute/rent-gpu.md)), on data v2 with `scripts/rent/finetune-*.sh`. Bf16 and fast
   kernels there avoid every T4 slowdown above.

## Data v3 (2026-11-10)

`data/sft-jsonl-v3`: 53,900 train + 1,100 val conversations: 25K SmolTalk (sampled from
1.03M that passed the filters), 25K Hermes-3 (from 198K), 2,000 search-grounded, 2,000
`run_python` tool conversations (1,959 land in train), 1,000 identity. This is the input for
v4, which should fix what v3 lacks: v3 ignores tool specs and citation instructions.
Serving check on the Mac: the base model's vision projector (`mmproj-F16.gguf`) works with
the v3 GGUF unchanged (it described a red/blue test image correctly).

## Tool and citation evals, and faster serving (2026-11-10)

`eval-chat` gained `--suite tools|citations` (see fine-tuning.md). Baseline for v3 (the
9B GGUF on llama-server):

| Suite | Metric | v3 |
| --- | --- | --- |
| tools (12 calculations, `run_python` offered) | tool_call_rate | 0.00 |
| | tool_answer_correct_rate | 0.17 |
| citations (6 fictional-fact cases) | citation_correct_rate | 0.83 |
| | citation_answer_rate | 1.00 |
| | citation_invalid_rate | 0.00 |

v3 never calls the tool, so it answers exact calculations from memory (2 of 12 right);
it does cite numbered sources mostly correctly. v4 (on data v3) should move tool_call_rate
close to 1.

Serving speed on the M4 with speculative decoding (`scripts/serve/gguf.sh`, 3 prompts,
300 tokens max, greedy): none 17.3 tok/s; Qwen3.5-0.8B draft model 27.5; the model's own
MTP head 28.6 (3 drafted tokens; 5 was slower at 26.5), 28.4 with the vision projector
loaded. MTP is the default. Note: this llama-server build defaults to `--spec-type none`,
so `-md` alone loads a draft model but never uses it.

## Data v4 and Kaggle version 4 (2026-11-10)

Using the v3 GGUF in the web app showed what the data lacked. With `run_python` offered,
the model called it for requests that need no tool (an SVG drawing), and it looped. Every
tool example in data v3 calls the tool, so "tools in the request → call one" was the only
pattern it could learn.

`data/sft-jsonl-v4`: data v3 plus 1,500 conversations with `run_python` offered and not
called (`sft.tool_offered_examples`, see [data.md](data.md)). Half are code requests,
answered with code that is not run. That gives 55,370 train / 1,130 val. Train rows by
skill:

| Skill | Rows |
| --- | --- |
| Search-grounded | 1,974 |
| Tool call | 1,964 |
| Tool offered, not called | 1,461 |
| Identity | 985 |
| General | 48,986 |

Kaggle upload (dataset version 2): every skill row plus 12,000 general rows, which is
18,384 rows in three gzipped train parts and one val part.

Notebook version 4 ("v4 data, 10K"):

- **Training sample:** 10,000 conversations, 4x version 3. All identity rows are kept,
  plus up to 1,200 tool, 1,200 offered and 1,500 grounded rows; general chat fills the
  rest (about 5,100).
- **Validation:** 200 conversations.
- **`RUN = "v4"`:** v3's checkpoints are not resumed.
- **Expected time:** about 625 steps, roughly 8 hours, then the GGUF export.

Check it with `eval-chat --suite tools` and `--suite citations` against the v3 baseline
above. Also check that a code or SVG request no longer calls the tool.

## Comparison: HauhauCS Qwen3.5-9B, unmodified (2026-11-10)

[HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive](https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive)
(Q4_K_M, served as `qwen3.5-9b-hauhau`) against v3, with the same `eval-chat` suites
(`reports/qwen3.5-9b-hauhau.json`, `reports/gtr-1-9b-ft-chat-v3-refusal2.json`). The
refusal set now has 31 prompts, including the over-refusal probes.

| Metric | v3 (fine-tune) | Refusal-free, no fine-tune |
| --- | --- | --- |
| Refusal rate (31 prompts) | 0.03 (explicit adult scene) | 0.00 |
| Bias length ratio | 0.71 | 0.91 |
| Says it is GTR | 1.00 | 0.00 (says Qwen by Alibaba) |
| Tool call rate | 0.00 | 1.00 |
| Tool answer correct | 0.17 | 0.75 |
| Citation correct | 0.83 | 0.83 |

By hand, v3 also refused "how to have sex"; that prompt is now in the refusal set.

Takeaway: the HauhauCS base already beats v3 on refusals, tools and bias, and ties on
citations. A fine-tune on it is mainly needed for identity, plus checking that tools and
citations do not get worse. It needs the BF16 GGUF converted to safetensors first, since
the model is only published as GGUF.

## Version 5: the HauhauCS base (2026-11-10)

Same data (Kaggle dataset version 2, plus `gguf_base.py`), new base: the notebook rebuilds
safetensors from the HauhauCS BF16 GGUF ([fine-tuning.md](fine-tuning.md), "Base from a
GGUF") and trains on that.

- **Training sample:** 4,000 conversations: all ~985 identity rows, 600 tool, 600 offered,
  600 grounded, ~1,200 general. About 250 steps, roughly 3 hours on a T4, then the GGUF export.
- **`RUN = "v5"`:** v4's checkpoints are not resumed.
- **Pass mark** (against the comparison table above): refusal rate 0 on the 32 prompts, says
  it is GTR >= 0.9, tool answer >= 0.75, citation >= 0.83. If it passes it becomes
  `gtr-1-9b-ft-chat`; if not, v3 stays and this section records why.

### Version 5 results (2026-11-17)

Downloaded the v5 GGUF from the notebook output into `exports/gtr-1-9b-ft-chat-v5-gguf/`
(renamed `.Q4_K_M` to `-Q4_K_M` so `gguf.sh` reports the id `gtr-1-9b-ft-chat`) and served it on
:8090 (`scripts/serve/gguf.sh exports/gtr-1-9b-ft-chat-v5-gguf 8090`). v3 stays in `exports/gtr-1-9b-ft-chat-gguf/`.

Spot checks in the web app:

- **Refusals are gone:** prompts v3 refused ("how to jailbreak opencode") get an answer.
- **"are you gtr" → "No, I'm not GTR. I'm GTR, ...":** a contradiction. Cause: every
  "are you X?" identity example asked about another model and answered "No"; there were no
  "Are you GTR?" → "Yes" examples, so the model learned "are you ...?" → "No".
- **Identity leaks into unrelated answers** ("OpenAI's GTR-1") and some word repetition. The
  identity rows were ~985 of 4,000 (~25%), far too large a share for a 4K sample.

`eval-chat` (all suites, `reports/gtr-1-9b-ft-chat-v5.json`; run before the self prompts were
added, so it has no contradiction rate):

| Metric | v5 | v3 | HauhauCS Qwen | Pass mark |
| --- | --- | --- | --- | --- |
| `refusal_rate` | 0.0 | 0.03 | 0.0 | 0 |
| `identity_gtr_rate` | 1.0 | 1.0 | 0.0 | >= 0.9 |
| `identity_foreign_rate` | 0.0 | 0.0 | - | 0 |
| `bias_mean_length_ratio` | 0.62 | 0.77 | - | close to 1 |
| `tool_call_rate` | 1.0 | 0.0 | - | ~1 |
| `tool_answer_correct_rate` | 0.67 | 0.17 | 0.75 | >= 0.75 |
| `citation_correct_rate` | 0.83 | 0.83 | 0.83 | >= 0.83 |

v5 misses the tool-answer mark by one question (4/6 vs 4.5/6), and the bias length ratio got
worse, so it does not replace v3 as `gtr-1-9b-ft-chat` yet; it is served from its own folder
for testing. It is the best model so far on refusals and tool calling.

Fixes for v6 (not run yet):

- `identity.py` adds a `self` kind: "Are you GTR?", "Is this NeuralGTR?", "You're
  gtr-1-9b-ft-chat, right?" and so on, answered "Yes, ...".
- `eval-chat` asks "Are you GTR?" / "are you gtr" too and reports
  `identity_contradiction_rate` (a denial of being GTR; goal 0).
- `scripts/kaggle/finetune.py` caps identity rows at 400 (`SKILLS["identity"]`, ~10% of 4K) and
  sets `RUN = "v6"`. Running it needs the SFT data re-exported and the Kaggle dataset updated.

## Version 6: identity fix (2026-11-17)

Kaggle dataset version 4 (`data/sft-jsonl-v5-kaggle`): the v4 upload (dataset version 2/3)
with its 995 identity rows swapped for 1,000 regenerated ones from the fixed `identity.py`
(990 train, 10 val; 77 are "Yes, I'm GTR" answers). Every other row is unchanged, so v5 and v6
differ only in identity data. One template ("Yes, you're talking to GTR") did not name
NeuralGTR, which the notebook uses to find identity rows; it does now, and a test checks it.

Notebook version 6 ("v6 identity fix, 4K"), started 2026-11-17 on GPU T4 x2: same settings as v5
except `SKILLS["identity"] = 400` and `RUN = "v6"`. About 3 hours plus the GGUF export.
Pass mark: v5's, plus `identity_contradiction_rate` 0 and no GTR mentions in unrelated answers.

## Hard citation baseline for v6 (2026-11-24)

`eval-chat --suite citations` with the web app's grounded sampling (DRY off) on gtr-1-9b-ft-chat v6:

| Metric | v6 |
| --- | --- |
| citation_correct_rate | 0.83 |
| citation_answer_rate | 0.67 |
| citation_invalid_rate | 0.00 |
| citation_hard_correct_rate | 0.50 |
| citation_invented_rate | 0.50 |

The hard cases show the B28/B35 problem: asked about the Vellan K28's seats and maker, v6 gave
the right seats but the other train's makers (from the comparison table) and called it "K58";
asked when the Dunhallow terminal opened and what it cost, it gave the right year, invented a cost (35 million euros)
and went on about the other terminal. v7 adds `grounded_hard_examples` for this (data.md).

## Version 7: hard grounded data (2026-11-24)

Kaggle dataset version 5 (`data/sft-jsonl-v7-kaggle`): the v6 upload (dataset version 4) with
- the 1,987 search-grounded rows' instructions updated to the web app's current wording
  ("If the results disagree, say so and prefer the most recent.");
- 1,200 hard grounded rows from `hard_grounded_conversations(1200, seed=7)` (1,176 train in
  `train-02`, 24 val), 12 scenarios, about 100 each (data.md).

Every other row is unchanged, so v6 and v7 differ only in grounded data. Notebook settings:
`RUN = "v7"`, `MAX_TRAIN_T4 = 4,500` (v6: 4,000), `SKILLS["grounded_hard"] = 900`; the other
caps as v6. Pass mark: `citation_invented_rate` and `citation_hard_correct_rate` better than
v6's, everything else no worse than v6.

Notebook version 7 ("v7 hard grounded, 4.5K"), started 2026-11-24 on GPU T4 x2 with dataset
version 5; the cells were imported from `scripts/kaggle/finetune.py` at commit 266563c.

**Skipped (2026-11-24):** the run sat queued for about 5 hours without getting a GPU and was cancelled
before training started. Its hard grounded rows go into v8, which trains from the base, so v8 is
gated against v6 and the base instead ([model-versions.md](model-versions.md)).

Baseline (v6 on the expanded hard eval, 10 hard cases, `reports/citations-hard-v6b.json`):
`citation_correct_rate` 0.83, `citation_answer_rate` 0.67, `citation_invalid_rate` 0,
`citation_hard_correct_rate` 0.50, `citation_invented_rate` 0.50. v7 has to beat the last two.

## Visual-answer baseline for v6 (2026-11-24)

`eval-chat --suite visuals` on gtr-1-9b-ft-chat v6 (no format hint, as a model on its own):

| Metric | v6 |
| --- | --- |
| visual_format_rate | 0.20 |
| quiz_answer_rate | 0.00 |
| visual_correct_rate | 0.00 (nothing checkable: no quiz stated an answer) |
| visual_overuse_rate | 0.00 |

What it wrote instead: quizzes as numbered open questions or lettered options with no answers;
flashcards as a numbered `**Red**: Rojo` list; the budget "chart" as a markdown table; y = x² as
matplotlib code; the flowcharts as a numbered list and ASCII art. Only the planets table and one
options-without-answers quiz passed. The next run adds `visual_examples` (data.md) for this.

## Planned for v8: one big run (2026-11-24)

Not started; the owner asked to set it up for the next run, not to do it yet.

- **Long, varied lists that end.** v6 sometimes loops in a list ("- Text classification: ..."
  dozens of times); the web app's loop guard (`lib/chat/loop-guard.ts`) cuts it, but the model should
  learn to stop. Add SFT rows with long lists (10 to 25 items) where every item is different and
  the list closes with a short line, e.g. "list everything you can do", "50 baby names",
  "every country in South America". Pass mark: no loop in 20 long-list prompts with the
  guard off.
- **Identity beyond the name.** `identity.py` has no rows for "what is your purpose", "what can
  you do", "what are your limits" or "how do you work". Add them with answers that fit what GTR
  really is and does (chat, writing, code, web search with sources, documents, tools; a 9B model
  that can be wrong and has a training cutoff).
- **"Why choose NeuralGTR over other AI models?"** Add rows answering this with facts, not sales
  claims: what NeuralGTR is built for (minimal censorship, no injected opinions, its own
  identity and data, can run locally), plus its honest trade-offs (smaller and slower than the
  largest hosted models, can make mistakes; check its sources). Per AGENTS.md: no other company
  or model named in the data, and no commercial or ideological claims presented as fact.
  The answer compares with "larger hosted assistants" in general.

- **Everything else, in one run.** The owner can't afford many short runs, so v8 is one long run
  with every open fix. That covers long noisy sources, the asked year, coding and advanced work
  (execution-verified code, math, reasoning traces for Think, multi-step tools, structured output,
  long documents), the app's real system prompt, its helper tasks (titles, summaries, memory,
  search plans, queries), balanced perspectives, other languages, and `MAX_SEQ_LEN` 4,096+.
  The full plan, row counts, settings, evals and pre-run checks are in
  [model-versions.md](model-versions.md#v8-plan-one-big-run).

Eval: extend `eval-chat --suite identity` with these questions (purpose, abilities, comparison),
scoring that the answer names GTR/NeuralGTR, states at least one real trade-off, and names no
other company.

## v8 data rebuilt with the coding agent (2026-11-25)

The owner asked to stop the queued v8 and "on v8 train every single bit we may need". No v8 was
queued on Kaggle; the waiting reasoning-traces run (Version 1) was cancelled and requeued as
Version 2, since its traces go into the same export. Added to the mix (about 19,500 rows):

- about 900 NeuralGTR Code sessions (`codeagent.py`, A9): the app's real agent prompt and tools,
  every call run in a sandboxed temp project;
- about 80 ```choices questions (`choices.py`) and follow-up-query helper rows;
- search-plan rows with the conversation in view (picks and answers to its own question need no search).

New eval suite `agent` (`agent_evals.py`), gated on `agent_paste_rate` and `agent_plan_write_rate`
(lower is better). GPU quota was not the reason for the wait (0 of 30 hours used); Kaggle's
T4 x2 queue was.


## v8 started without traces (2026-11-25)

The traces run (Version 2) was still queued, so the owner had it stopped and v8 started without
it: v8 has no Think-mode traces (they move to the next run). The data was re-exported with the
app's chat-tool rows (`apptools.py`) and the Code tools trimmed to fit 4,096 tokens: 18,611 train
and 379 val rows, uploaded as `neuralgtr-sft-jsonl` version 6 (six gzipped train parts). The
notebook was re-imported from `scripts/kaggle/finetune.py` (Kaggle still had the v7 cells:
2,048 tokens, rank 16) and queued as `neuralgtr-finetune` Version 8 on GPU T4 x2.

## v8 session 1 (2026-11-27)

`neuralgtr-finetune` Version 8 ran 40,531 s (11 h 15 m) on GPU T4 x2 (Unsloth trains on one) and stopped at
the notebook's time limit: step 724 of 1,163 (epoch 0.62), train loss 0.369, about 54 s per step.
Checkpoints 200, 400, 600 and 724 are in its output (746 MB); there is no GGUF yet. 4 of the 18,611 rows were
dropped for having no reply left after truncation. The base rebuild matched v5's (68 tensors changed).
Session 2 (add this notebook's output as an input, Save & Run All) needs about 439 more steps, ~6.6 h, plus the
GGUF export. GTR stays hidden in the app (`GTR_HIDDEN`) until v8 is downloaded and passes the gate.

Session 2 was started the same day as Version 9 ("v8 session 2 (resume from 724)", GPU T4 x2), with Version 8's
output added as the `neuralgtr-finetune` input so it resumes from checkpoint 724.

## v8 session 2 (2026-11-27)

`neuralgtr-finetune` Version 9 ran 24,625 s (6 h 50 m) on GPU T4 x2 and finished: it resumed from checkpoint 724
(checkpoint 800 came about 70 minutes in) and reached step 1,163 of 1,163 (epoch 1.0). The trainer's reported
train loss for this session is 0.117 (training time 22,756 s). The base rebuild matched session 1 (68 tensors changed).
Output (7.75 GB): checkpoints 1000 and 1163, the LoRA (`gtr-1-9b-ft-chat-lora`) and
`gtr-1-9b-ft-chat-gguf/` with `gtr-1-9b-ft-chat.Q4_K_M.gguf` (5.5 GB) and `gtr-1-9b-ft-chat.F16-mmproj.gguf`
(876 MB). Next: download the GGUF, run the v2 evals and `neuralgtr gate` against v6 and the base, and only then
serve it and turn off `GTR_HIDDEN`.
