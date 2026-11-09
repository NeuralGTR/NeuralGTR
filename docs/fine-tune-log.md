# Fine-tune run log: gtr-1-9b-ft-chat

What actually happened on each run of the Qwen3.5-9B fine-tune
([fine-tuning.md](fine-tuning.md) is the how-to). Newest entries at the bottom.

## Setup (2026-11-09)

- **Data:** `export-sft --model-id gtr-1-9b-ft-chat --base-model Qwen3.5-9B`
  -> ~295K conversations (~1.2 GB). Too big for the browser upload, so a 20K
  sample was built locally (`data/sft-jsonl-t4`, seed 1337): all 979 identity
  conversations (found by the word "NeuralGTR"; matching on the model id found only
  402) plus random others, and the first 500 val conversations, gzipped into parts
  under 10 MB.
- **Kaggle dataset:** `neuralgtr/neuralgtr-sft-jsonl`, private, version 1, 78.5 MB.
  Kaggle decompressed the parts on upload (`train-00..02.jsonl`, `val-00.jsonl`).
- **Kaggle notebook:** `neuralgtr/neuralgtr-finetune`, built from
  `scripts/kaggle/finetune.py` (one cell per `# %%` block) and loaded with
  **File -> Import Notebook** (.ipynb). Settings: GPU T4 x2, Internet on.

## Kaggle quirks we hit

- GPU and Internet stay greyed out until the account is **phone-verified**.
- Datasets mount at `/kaggle/input/datasets/<owner>/<slug>`, not
  `/kaggle/input/<slug>`; the notebook now searches for inputs by name (`_find_input`).
- Kaggle had an outage that day (notebook editor blank or not starting); retrying
  later worked.
- Logs: `kaggle.com/code/neuralgtr/neuralgtr-finetune/log`. A running version is
  stopped from the Active Events panel (... -> Stop Session).

## Runs

| Version | Sample | Result |
| --- | --- | --- |
| 1 | 20K | cancelled by Kaggle before it started (outage) |
| 2 | 20K (19,928 after length cut) | ran, but far too slow; stopped by hand |
| 3 | 2,500 (all 979 identity) | started 2026-11-09, pipeline check |

**Version 2 details.** 1,246 steps (batch 2 x grad-accum 8), 29M trainable LoRA
parameters, 4-bit QLoRA. After ~40 minutes of training it had not reached step 10:
over 4 minutes per 16-conversation step, so the 20K run would need ~80 GPU hours,
almost three weeks of Kaggle's 30-hour weekly quota. Causes, all from the log:

- Unsloth forces **float32** for Qwen3.5 on a T4 ("float16 won't work"; T4 has no bf16).
- Qwen3.5's linear-attention layers use the slow reference `causal_conv1d`
  fallback (no fast kernel on a T4), and xformers is not available.

## Plan

1. **Version 3 (now):** 2,500 conversations, about one Kaggle session. The goal is to
   prove the whole pipeline end to end: training, saving, LoRA + q4_k_m GGUF
   export, then serve the GGUF and run `eval-chat` (identity, refusals, bias).
   Quality from 2.5K examples is limited; identity is the main thing to check.
2. **Real run:** 50K conversations, 16-bit LoRA on a rented 24 GB+ GPU (L4,
   RTX 4090, A100), roughly $5-15 ([rent-gpu.md](rent-gpu.md)). Bf16 and fast
   kernels there avoid every T4 slowdown above.
