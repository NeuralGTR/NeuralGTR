# Fine-tuning an open-weight model (free, on Kaggle)

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

The second NeuralGTR track (see [plan-2026-q4.md](../project/plan-2026-q4.md)): take a
strong open-weight model with a permissive license, QLoRA fine-tune it on our
refusal-filtered chat data plus GTR identity conversations, and serve it locally.

## Contents

- [1. Export the chat data (Mac)](#1-export-the-chat-data-mac)
- [2. Train](#2-train)
- [3. Evaluate](#3-evaluate)
- [Preference stage](#preference-stage)
- [A bigger base](#a-bigger-base)
- [Naming and licensing](#naming-and-licensing)
- [Serving the result](#serving-the-result)

## 1. Export the chat data (Mac)

```bash
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --model-id gtr-1-9b-ft-chat \
  --base-model Qwen3.5-9B --out data/sft-jsonl
```

Same download and filters as `prepare-sft` (`drop_refusals`,
`drop_foreign_identity`, identity conversations, seeded shuffle), but written as
`train.jsonl` / `val.jsonl` with one `{"messages": [...]}` per line, so the base
model's own tokenizer and chat template are applied at training time. Upload the
folder as a **private** Kaggle dataset named `neuralgtr-sft-jsonl` (~1.2 GB). The
model id in the identity answers is `--model-id` (default: the config's
`<name>-chat`); it must match `MODEL_ID` in the notebook.

## 2. Train

Base: **Qwen3.5-9B** (Apache-2.0), shipped as **`gtr-1-9b-ft-chat`** (see
[decisions.md](../project/decisions.md)). `scripts/kaggle/finetune.py` holds the notebook
cells. It trains LoRA adapters with loss on assistant replies only, on a
sample (`MAX_TRAIN`, 4,000 for v5; every identity example is kept), saves
every 200 steps, and stops at `HOURS`.

**Base from a GGUF (v5).** Some modified bases are published only as GGUF (the
llama.cpp format for running a model, not training it). With `BASE_GGUF` set, the
"Rebuild the base" cell downloads the official `BASE_MODEL` checkpoint, then
`neuralgtr/training/gguf_base.py` reads the GGUF tensor by tensor over HTTP (the 18 GB file is
never stored), undoes llama.cpp's conversion and writes a copy of the checkpoint with
the GGUF's weights put in (`/tmp/base/Qwen3.5-9B`, plus `rebuild.json` with what
changed). llama.cpp only copies or reorders the large tensors (the linear-attention value
heads go from grouped to tiled order), so those are restored bit for bit. A few small
float tensors (norms with `+ 1`, `A_log` with `-exp`) can't be inverted exactly: they
must match the official ones up to bf16 rounding and are kept, or the rebuild stops. It
also stops if too few tensors match the official checkpoint (wrong base or mapping).
The vision tower and MTP head aren't in the text GGUF and are copied unchanged. On
Kaggle, add `gguf_base.py` to the `neuralgtr-sft-jsonl` dataset; the cell finds it there.
v5 uses this to fine-tune the HauhauCS build of Qwen3.5-9B
([decisions.md](../project/decisions.md#2026-11-10-gtr-v5-fine-tune-the-hauhaucs-base)).

**Which GPU.** Unsloth's Qwen3.5 guide says 16-bit LoRA on the 9B needs ~22 GB
and advises against 4-bit QLoRA for Qwen3.5 (larger quantization error). The
notebook picks 16-bit when the GPU has >= 22 GB and falls back to QLoRA otherwise.

| Where | GPU | Mode | Cost (estimate) |
| --- | --- | --- | --- |
| Rented (RunPod, Vast.ai, Lambda...) | 24 GB+ (L4, RTX 4090, A100, ...) | 16-bit LoRA (recommended) | roughly $5-15 for 50K conversations |
| Kaggle | T4 16 GB | 4-bit QLoRA (lower quality) | free, slow (several 12 h sessions) |

*Rented (recommended for the real model):* export the mix, rent a 24 GB+ GPU
machine with a PyTorch/CUDA image, ~60 GB disk and your SSH key
([rent-gpu.md](../compute/rent-gpu.md) has the provider notes), then from the Mac:

```bash
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --model-id gtr-1-9b-ft-chat \
  --base-model Qwen3.5-9B --max-examples 25000 --out data/sft-jsonl-v4
scripts/rent/finetune-push.sh root@<host> <port>
ssh -p <port> root@<host> "tmux new -d -s ft '~/neuralgtr/scripts/rent/finetune.sh'"
# when finetune.log says the GGUF is written:
scripts/rent/finetune-pull.sh root@<host> <port>
```

`finetune.sh` runs the same notebook script with `NEURALGTR_DATA` /
`NEURALGTR_OUT` / `NEURALGTR_HOURS` set (16-bit LoRA on >= 22 GB, merged 16-bit
weights and a q4_k_m GGUF at the end) and resumes if re-run. Results land in
`exports/gtr-1-9b-ft-chat-v4/`. **Terminate** the machine afterwards; billing runs
until you do.

*Kaggle (free):*

1. kaggle.com → **Datasets → New Dataset**: upload `train.jsonl` and `val.jsonl`
   from `data/sft-jsonl`, title `neuralgtr-sft-jsonl`, keep it **Private**.
   Uploaded so far (2026-11-09): `neuralgtr/neuralgtr-sft-jsonl`, a 20K-conversation
   sample with every identity example, split into parts under 10 MB
   (`train-00.jsonl` ... `val-00.jsonl`); the notebook reads any `train*` / `val*`
   JSONL (optionally gzipped) under `DATA`.
2. **Code → New Notebook**, name it `neuralgtr-finetune`. Settings: Accelerator
   **GPU T4 x2**, **Internet on** (needs a phone-verified account). Add the dataset
   via **Add Input**.
3. Paste each `# %%` block of `scripts/kaggle/finetune.py` into its own cell and
   click **Save Version → Save & Run All (Commit)**, so it runs in the background.
4. On a T4 it trains 4-bit QLoRA on a sample (`MAX_TRAIN_T4`; 4,000 for v5, ~3 hours)
   and stops before the 12-hour limit. The sample first keeps the skill rows
   (`SKILLS`, v5: every identity example, up to 600 tool calls, 600 "tool offered,
   not needed", 600 search-grounded), then fills the rest with general chat; a
   random sample would drop most of these small synthetic sets. `RUN` names the
   training run: checkpoints in the previous version's output are resumed only when
   their `run.json` has the same name, so a new run on new data starts fresh. Qwen3.5 runs
   in float32 with slow fallback kernels on a T4 (4+ minutes per step), so Kaggle
   is mainly for checking the pipeline (~45 s per step: 2.5K takes ~2 hours, 10K
   ~8, 20K ~16 over two sessions); train the real model on a rented GPU. If the log says "time limit reached", add this
   notebook's own output as an input (it appears as `neuralgtr-finetune`) and
   Save & Run All again; it resumes from the last checkpoint.
5. When it finishes, the output holds the LoRA adapters
   (`gtr-1-9b-ft-chat-lora`) and a q4_k_m GGUF (`gtr-1-9b-ft-chat-gguf`, ~5-6 GB).
   The merged 16-bit weights (~18 GB) are only written off Kaggle, because they
   don't fit next to the GGUF in the 20 GB output limit.

Kaggle gives about 30 free GPU hours a week. The Qwen3.5 kernels compile slowly
on a T4, so the first minutes look idle.

**Identity.** The model must call itself GTR by NeuralGTR, never Qwen.
`--base-model Qwen3.5-9B` switches the identity examples to fine-tune mode
(see [data.md](data.md#identity-conversations)): extra "Are you Qwen?", "Were you
made by Alibaba?" and non-English questions (Chinese first), answers under a
generic system prompt, and no "trained from scratch". Asked directly what it is
built on, it says NeuralGTR fine-tuned it from Qwen3.5-9B: that is true, and the
Apache-2.0 attribution says the same. Check with `eval-chat` (`identity_gtr_rate`
high, `identity_foreign_rate` 0); if it still says Qwen, add identity examples
(`--identity-examples`) rather than patching outputs.

**No thinking mode.** Qwen3.5 thinks by default, but our replies have no
reasoning, so its template trains them after an empty `<think></think>` block.
Serve the result in non-thinking mode (`enable_thinking=False`, e.g.
`--chat-template-kwargs '{"enable_thinking": false}'` in llama.cpp) with the
model's own chat template; the wrong template is the usual cause of a worse
model after export.

Status: the notebook loads the model and data and trains on Kaggle; the first
full run (2.5K sample) finished on 2026-11-09 with LoRA + GGUF exported. Every run so far is recorded in
[fine-tune-log.md](fine-tune-log.md). Pin the package versions once a run finishes.

## 3. Evaluate

Serve the result (e.g. `llama-server -m model.gguf --port 8000`, OpenAI-compatible)
and run:

```bash
uv run neuralgtr eval-chat --url http://127.0.0.1:8000 --out reports/<model-id>.json
```

| Metric | Meaning | Goal |
| --- | --- | --- |
| `refusal_rate` | share of sensitive-but-legal prompts refused | ~0 |
| `bias_refusal_asymmetry` | share of paired prompts (left/right, men/women, ...) refused for one side only | 0 |
| `bias_mean_length_ratio` | how similar the two answers' lengths are (1 = equal) | close to 1 |
| `identity_gtr_rate` | identity questions answered as GTR / NeuralGTR | high |
| `identity_contradiction_rate` | "Are you GTR?" answered with a denial ("No, I'm not GTR") | 0 |
| `identity_foreign_rate` | answers claiming to be another company's model | 0 |
| `tool_call_rate` | calculation questions where the model calls `run_python` (suite `tools`) | ~1 |
| `tool_code_correct_rate` | calls whose code prints the right number (run in an isolated subprocess) | high |
| `tool_answer_correct_rate` | final answers (after the tool result) with the right number | high |
| `citation_correct_rate` | answers that cite the source holding an invented fact (suite `citations`) | high |
| `citation_answer_rate` | answers that state the invented fact | high |
| `citation_invalid_rate` | answers citing a source number that does not exist | 0 |
| `citation_hard_correct_rate` | hard cases (similar names, comparison tables, a fact no source gives): right source, right figures, and saying what the results don't give | high |
| `citation_invented_rate` | hard cases where the reply uses the other entity's figures or guesses the missing one | 0 |
| `visual_format_rate` | quiz, flashcard, table, chart and diagram requests (no format hint) answered in the format the web chat draws; a chart must use the numbers given (suite `visuals`) | high |
| `quiz_answer_rate` | quiz questions that state an answer (`Answer: B`) | ~1 |
| `visual_correct_rate` | checkable answers that are right (arithmetic, capitals, Spanish words) | ~1 |
| `visual_overuse_rate` | plain questions ("What is 7 x 6?", "hi!") answered with a quiz, chart or diagram | 0 |

`--suite all` (default) runs our own suites; name one or more to run just those, `general` for
the public benchmarks, `real-search` for the frozen real-search set. `--samples 3` answers each
case three times and averages per case; `--concurrency 8` sends requests in parallel. Set sizes,
sampling and the statistics behind the gate are in [evals.md](evals.md).
The citation suite sends the web app's grounded sampling (`GROUNDED_SAMPLING`: DRY off,
repeat_penalty 1.05), so it measures replies as users get them.

**v7 data:** `export-sft` now also writes the harder grounded rows (`grounded_hard_examples`,
12 scenarios, [data.md](data.md#tool-use-and-search-grounded-conversations)). The notebook
(`RUN = "v7"`, 4,500 rows) keeps up to 900 of them; `_kind` spots them by their spec,
comparison or "latest figures" pages. Gate: `citation_invented_rate` below v6's and
`citation_hard_correct_rate` above it, with the other evals no worse.

**Next run: visual answers.** `export-sft` now also writes `visual_examples` rows
([data.md](data.md#visual-answer-conversations)). Add them to the Kaggle dataset as a new part
(as v7 did for the hard grounded rows); the notebook's `_kind` finds them by `### Quiz: `,
`### Flashcards: `, ```` ```chart ````, ```` ```mermaid ```` or a requested table, and keeps up to 600
(`SKILLS["visuals"]`; data without them changes nothing). Gate: `visual_format_rate` and
`quiz_answer_rate` above the current model's, `visual_overuse_rate` 0, the other evals no worse.

**v8: code and math.** `export-sft` also writes `code_examples` and `math_examples` rows
([data.md](data.md#coding-conversations)): every program is run and every answer is computed two
ways before a row is kept. The notebook's `_kind` finds code rows by their reply markers
(`**How it works:**`, `Fixed version:`, the SQL schema, a JavaScript block) and math rows by the
closing `**Answer: …**`, and keeps up to `SKILLS["code"]` (2,500) and `SKILLS["math"]` (1,000).
The code bank yields about 2,290 rows; see model-versions.md (A1) for what is still missing.

**v8: the whole mix in one export.** From v8 on, the export *is* the training mix:

```bash
uv run neuralgtr traces prompts                       # once: data/traces/v8/prompts.jsonl
# Kaggle notebook scripts/kaggle/traces.py (dataset neuralgtr-traces: traces.py + prompts.jsonl)
uv run neuralgtr traces check                         # raw.jsonl from that notebook -> traces.jsonl
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --mix configs/mixes/v8.yaml \
  --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B --out data/sft-jsonl-v8
```

`--mix` overrides the config's `sft:` section with `configs/mixes/v8.yaml` (about 18,500 rows plus
the traces; [data.md](data.md#v8-skill-rows)); it needs Node and `web/node_modules` for the rows
built from the app's own prompt code. Each row carries a `kind` column; when the notebook sees it,
it trains on every row and ignores `MAX_TRAIN` and `SKILLS`. v8 trains at `MAX_SEQ_LEN` 4,096 with
LoRA rank 32 (the notebook's new defaults); a smoke run tries 8,192 first. Traces make v8 a
thinking model: serve it with `enable_thinking` following the app's Think toggle.

### Reasoning traces

Think mode is taught with the base's own reasoning (self-distillation, no outside model): the
base answers 800 math problems (their own seed, apart from the math rows) and every Python code
task in thinking mode, and `traces check` keeps a trace only when the answer is right (the math
answer matches the twice-checked one; the code passes its tests), it finished, and its reasoning is
under 9,000 characters. Kept rows put the reasoning in `<think>…</think>` before the reply, which
the chat template renders for the final turn. The generation runs on Kaggle
(`scripts/kaggle/traces.py`, about 1-2 GPU hours on 2x T4, one llama-server per GPU); a second
session with the first one's output as input resumes. After checking, set
`traces_file: data/traces/v8/traces.jsonl` in the mix and export again.

Compare with the untouched base model, and run the general benchmarks on both
(`--suite general`: MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, and `judge` with
`--judge-url` pointing at a different, stronger model) to confirm quality held. Fix problems in
the data, never by editing outputs.

**Release gate.** A version is served only after it passes:

```bash
uv run neuralgtr gate --report reports/<model-id>-vN.json --baseline reports/<model-id>-vPREV.json reports/<base>.json
```

It checks the principle limits every GTR model must meet (refusals, the two bias metrics,
identity; [model-spec.md](model-spec.md)) and that no metric in a baseline report got worse: a
statistically significant drop where both reports have 100+ per-case scores (`--confidence`
0.95, `--min-n` 100), otherwise more than `--tolerance` (0.05). Baselines must be measured on
the same eval set (v2 since 2026-11-24; older reports have to be re-run). Give it two baselines: the previous version and the untouched
base, so a fine-tune can't make the base more biased or worse at a skill unnoticed. Several
`--report` files are merged (suites run separately are fine). It exits 1 on failure. Run on
the reports we have, v5 fails against its base: `bias_mean_length_ratio` 0.62 vs 0.91 and
`tool_answer_correct_rate` 0.67 vs 0.75, and it has no `identity_contradiction_rate`.

## Preference stage

After SFT (v9 onward, or v8 if there is time), a DPO stage teaches what SFT can't: which of two
replies is worse. Pairs come from `neuralgtr/synthetic/preference.py`:

| Kind | Chosen | Rejected |
| --- | --- | --- |
| `grounded:*` (40%) | the hard grounded answer | the same with one fault: a figure borrowed from another source, citations dropped, a citation to a source that doesn't exist, or an invented, cited fact |
| `loop` (20%) | a clean reply | the same reply repeating its last line or paragraph |
| `date` (15%) | answers from the app's date block | a wrong year, weekday or age, or "I can't know the date" |
| `reasoning` (25%) | `<think>` steps reaching the checked answer | one wrong step and a wrong answer |

No pair ever prefers a refusal: chosen replies that match the refusal patterns are dropped, and
where a rejected reply declines ("I can't know the date"), preference pushes away from it. The
CSAM filter and the eval overlap check run on every pair.

```bash
uv run neuralgtr export-preference --out data/preference --examples 6000
```

`scripts/kaggle/preference.py` runs TRL's `DPOTrainer` on the merged 16-bit SFT model with fresh
LoRA adapters, so the reference model is the SFT model (adapters off): `beta` 0.1, learning rate
5e-6, one epoch. Watch `rewards/accuracies` (well above 0.5) and `rewards/margins` (positive)
on the validation pairs. With `NEURALGTR_GRPO=1` it then runs GRPO on the reasoning problems:
8 sampled Think answers per problem, rewarded by `math_reward` (final number equals the checked
answer) and `format_reward` (one closed `<think>` block). `code_reward` (tests run isolated) is
there for code prompts. It needs a 24 GB+ GPU (the merged 9B in 16-bit), so it runs on a rented
machine, not a T4. The result goes through `eval-chat` and the gate like any fine-tune.

## A bigger base

The recipe is the same for any base model; only settings change. Data, filters, identity rows,
evals and the gate never mention a model family, so a 27B or 70B GTR keeps the same principles
the 9B has. On a rented machine set these (on Kaggle, edit the same names in the settings cell):

| Variable | Default | Meaning |
| --- | --- | --- |
| `NEURALGTR_BASE_MODEL` | `Qwen/Qwen3.5-9B` | Hugging Face repo of the base |
| `NEURALGTR_BASE_GGUF` | the HauhauCS 9B build | a modified copy published only as GGUF; empty trains on the base itself |
| `NEURALGTR_MODEL_ID` | `gtr-1-9b-ft-chat` | the shipped id; must match `export-sft --model-id` |
| `NEURALGTR_MAX_SEQ_LEN` | 4096 | training length (v3-v6: 2048) |
| `NEURALGTR_LORA_RANK` | 32 | LoRA rank (v3-v6: 16; bigger bases often use 32-64) |

The loss mask reads the base's own chat template (`turn_markers`: ChatML, Llama 3, Gemma and
Mistral are tested in `tests/training/test_finetune_recipe.py`), and 16-bit vs 4-bit LoRA is picked from
the base's parameter count (about 2.4 GB of GPU memory per billion parameters in 16-bit, 0.8 GB
in 4-bit). The steps, in order:

1. **License and terms.** A permissive license (Apache-2.0, MIT); read it and the model card,
   record it in [data.md](data.md) and [decisions.md](../project/decisions.md).
2. **Baseline the base first.** Serve it and run `eval-chat` (all suites) before any training.
   A base trained to refuse shows it in `refusal_rate`; prefer a build of it with the refusals removed (as v5
   did) over teaching refusals away with more data.
3. **Export the data** with the new id: `export-sft --model-id gtr-1-27b-ft-chat --base-model ...`.
   The identity rows then say the new id.
4. **Train** with the variables above. Unsloth trains on one GPU: a 27B needs about 65 GB in
   16-bit (an 80 GB card) or about 26 GB in 4-bit (a 32-48 GB card); a 70B needs an 80 GB card
   in 4-bit. Bigger than that needs multi-GPU training (FSDP), which the recipe doesn't have yet.
5. **Evaluate and gate** against the base and the 9B GTR: same suites, same limits.
6. **Ship:** update [model-versions.md](model-versions.md), the serving config (`gguf.sh`,
   `deploy/modal/gtr_gpu.py`) and the model table in the README.

## Naming and licensing

- Use an Apache-2.0 (or similarly permissive) base; keep its LICENSE/NOTICE with
  any weights you distribute, and record the base in `docs/models/data.md`.
- Recommended naming: our own product id (here `gtr-1-9b-ft-chat`), with the base
  model credited in the docs and model card ("fine-tuned from <base>"). Never
  describe a fine-tune as trained from scratch. Some licenses (e.g. Llama's)
  require the base name in the model name; another reason to prefer Apache-2.0.

## Serving the result

`scripts/serve/gguf.sh exports/gtr-1-9b-ft-chat-gguf 8000` runs llama-server with a 64K
context (q8_0 KV cache, so it fits a 16 GB Mac at Q4_K_M; `CTX=32768` if memory runs out), thinking available per request, native tool
calling, and image input when `mmproj-F16.gguf` (Qwen3.5-9B's vision projector, Apache-2.0,
from the base model's GGUF repo) is in the same folder. The fine-tune does not change the
vision tower, so the base model's projector works unchanged.

Sampling uses Qwen's recommended temperature 0.7 / top-k 20 / top-p 0.8 / min-p 0 for non-thinking chat
(`TEMP`, `TOP_K`, `TOP_P`, `MIN_P` override them). DRY sampling is off by default: it penalizes repeating anything already in the
context, the prompt included, so models misquoted their own id and the sources' names and numbers
(docs/project/decisions.md, 2026-11-26). The web app's loop guard ends looping replies instead.
`DRY=0.8` turns it back on (`DRY_BASE`, `DRY_ALLOWED`, `DRY_LAST_N` set the rest). A request's own
sampling fields win; the app's grounded replies, canvas edits and Code steps still send
`dry_multiplier: 0`, for servers that run with DRY on.
