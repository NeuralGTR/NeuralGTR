# Fine-tuning an open-weight model (free, on Kaggle)

The second NeuralGTR track (see [plan-2026-q4.md](plan-2026-q4.md)): take a
strong open-weight model with a permissive license, QLoRA fine-tune it on our
refusal-filtered chat data plus GTR identity conversations, and serve it locally.

## 1. Export the chat data (Mac)

```bash
uv run neuralgtr export-sft --config configs/gtr-1-mini.yaml --out data/sft-jsonl
```

Same download and filters as `prepare-sft` (`drop_refusals`,
`drop_foreign_identity`, identity conversations, seeded shuffle), but written as
`train.jsonl` / `val.jsonl` with one `{"messages": [...]}` per line, so the base
model's own tokenizer and chat template are applied at training time. Upload the
folder as a **private** Kaggle dataset named `neuralgtr-sft-jsonl`. The model id
in the identity answers comes from the config's `name` (`<name>-chat`); use a
config whose `name` matches the fine-tune id you choose.

## 2. Train (Kaggle notebook)

Paste the cells from `scripts/kaggle/finetune.py` into a notebook named
`neuralgtr-finetune` (GPU T4 x2, Internet on), set `BASE_MODEL` and `MODEL_ID`,
and **Save & Run All**. It loads the base in 4-bit (Unsloth), trains LoRA
adapters with loss on assistant replies only, saves every 200 steps, and stops
before the 12-hour limit. To continue, attach the previous version's output and
run again. When training finishes it saves merged 16-bit weights; set
`EXPORT_GGUF = True` in that session for a llama.cpp file. An 8B merge is
~16 GB, close to Kaggle's 20 GB output limit, so delete old checkpoints first
if needed.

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
- Recommended naming: our own product id (e.g. `gtr-1-8b-ft-chat`), with the base
  model credited in the docs and model card ("fine-tuned from <base>"). Never
  describe a fine-tune as trained from scratch. Some licenses (e.g. Llama's)
  require the base name in the model name; another reason to prefer Apache-2.0.
