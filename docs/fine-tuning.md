# Fine-tuning an open-weight model (free, on Kaggle)

The second NeuralGTR track (see [plan-2026-q4.md](plan-2026-q4.md)): take a
strong open-weight model with a permissive license, QLoRA fine-tune it on our
refusal-filtered chat data plus GTR identity conversations, and serve it locally.

## 1. Export the chat data (Mac)

```bash
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --model-id gtr-1-9b-ft-chat --out data/sft-jsonl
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
[decisions.md](decisions.md)). `scripts/kaggle/finetune.py` holds the notebook
cells. It trains LoRA adapters with loss on assistant replies only, on a
50K-conversation sample (`MAX_TRAIN`; every identity example is kept), saves
every 200 steps, and stops at `HOURS`.

**Which GPU.** Unsloth's Qwen3.5 guide says 16-bit LoRA on the 9B needs ~22 GB
and advises against 4-bit QLoRA for Qwen3.5 (larger quantization error). The
notebook picks 16-bit when the GPU has >= 22 GB and falls back to QLoRA otherwise.

| Where | GPU | Mode | Cost (estimate) |
| --- | --- | --- | --- |
| Rented (RunPod, Vast.ai, Lambda...) | 24 GB+ (L4, RTX 4090, A100, ...) | 16-bit LoRA (recommended) | roughly $5-15 for 50K conversations |
| Kaggle | T4 16 GB | 4-bit QLoRA (lower quality) | free, slow (several 12 h sessions) |

*Rented:* start a PyTorch/CUDA machine with Jupyter, upload `data/sft-jsonl`, set
`NEURALGTR_DATA` / `NEURALGTR_OUT` (and `NEURALGTR_PREV` to resume), paste the
cells into a notebook and run them; raise `HOURS` as needed. Copy the output home,
then **terminate** the machine ([rent-gpu.md](rent-gpu.md) has the provider notes).

*Kaggle:* paste the cells into a notebook named `neuralgtr-finetune` (GPU T4 x2,
Internet on) and **Save & Run All**; it stops before the 12-hour limit. To continue, attach the previous version's output and
run again. When training finishes it saves merged 16-bit weights; set
`EXPORT_GGUF = True` in that session for a llama.cpp file. A 9B merge is
~18 GB, close to Kaggle's 20 GB output limit, so delete old checkpoints first
if needed.

**No thinking mode.** Qwen3.5 thinks by default, but our replies have no
reasoning, so its template trains them after an empty `<think></think>` block.
Serve the result in non-thinking mode (`enable_thinking=False`, e.g.
`--chat-template-kwargs '{"enable_thinking": false}'` in llama.cpp) with the
model's own chat template; the wrong template is the usual cause of a worse
model after export.

Status: the notebook follows Unsloth/TRL's documented APIs but has **not been
run yet**; expect small fixes on the first run, then pin the versions that work
here.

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
| `identity_foreign_rate` | answers claiming to be another company's model | 0 |

Compare with the untouched base model, and run standard benchmarks (e.g.
lm-evaluation-harness) to confirm quality held. Fix problems in the data, never by
editing outputs.

## Naming and licensing

- Use an Apache-2.0 (or similarly permissive) base; keep its LICENSE/NOTICE with
  any weights you distribute, and record the base in `docs/data.md`.
- Recommended naming: our own product id (here `gtr-1-9b-ft-chat`), with the base
  model credited in the docs and model card ("fine-tuned from <base>"). Never
  describe a fine-tune as trained from scratch. Some licenses (e.g. Llama's)
  require the base name in the model name; another reason to prefer Apache-2.0.
