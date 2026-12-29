# Training

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

One loop (`neuralgtr/training/train.py`) runs both stages:

```bash
uv run neuralgtr train --config configs/gtr-1-nano.yaml   # pretraining -> checkpoints/gtr-1-nano/model.pt
uv run neuralgtr sft   --config configs/gtr-1-nano.yaml   # SFT, initialized from the pretrained model.pt
```

## Contents

- [What the loop does](#what-the-loop-does)
- [Logs](#logs)
- [Resuming](#resuming)
- [Checkpoints on rented machines](#checkpoints-on-rented-machines)
- [Time-limited runs](#time-limited-runs)
- [Benchmarks](#benchmarks)
- [SFT specifics](#sft-specifics)
- [What to expect at 5M](#what-to-expect-at-5m)
- [Measured (MacBook Pro M4, 16 GB)](#measured-macbook-pro-m4-16-gb)
- [Smoke config](#smoke-config)

## What the loop does

| Feature | Details |
| --- | --- |
| Optimizer | AdamW, betas (0.9, 0.95), weight decay on matrices only (not norms) |
| Schedule | linear warmup, then cosine decay from `lr` to `min_lr` |
| Batching | `batch_size` sequences of `max_seq_len` per micro-step, `grad_accum_steps` micro-steps per step |
| Precision | `dtype: auto` = bf16 on CUDA, fp32 on MPS/CPU; fp16 uses a grad scaler |
| Clipping | global grad-norm clip at `grad_clip` |
| Compile | `compile: true` wraps the model in `torch.compile` (recommended on CUDA) |
| Multi-GPU | DDP when launched under `torchrun` (see [scaling.md](scaling.md)) |
| Eval | `eval_steps` batches of the val split every `eval_interval` steps; logs loss and perplexity |
| Checkpoints | `latest.pt` every `ckpt_interval` steps (with optimizer state); `model.pt` at the end |
| Snapshots | `keep_ckpts: N` also keeps the last N saves as `step_XXXXXXX.pt` (hard links, no extra write time) |
| Off-machine sync | `sync_cmd` runs in the background after every save and once more at the end |

Tokens per step = `batch_size * max_seq_len * grad_accum_steps * world_size`.

## Logs

Each stage appends JSON lines to `<out_dir>/<stage>_log.jsonl`:
`{"step", "loss", "lr", "gnorm", "tok_s"}` and `{"step", "val_loss"}`.

## Resuming

```bash
uv run neuralgtr train --config configs/gtr-1-nano.yaml --resume
```

This loads `<out_dir>/latest.pt` (weights, optimizer state, fp16 loss-scaler state, step) and continues the schedule. If `latest.pt` is missing it warns and starts fresh.

## Checkpoints on rented machines

Rented and spot GPUs can disappear mid-run, so the 100M+ configs save every
200-250 steps, keep 3 snapshots, and can copy the whole output directory to
durable storage after each save:

```yaml
train:
  ckpt_interval: 200
  keep_ckpts: 3
  sync_cmd: "rclone copy {out_dir} r2:neuralgtr/{name}"   # or: aws s3 sync {out_dir} s3://bucket/{name}
```

Placeholders: `{out_dir}`, `{path}` (file just saved), `{name}` (model id). The
sync runs in the background; training only waits for it at the very end. A failed
sync prints a warning and training continues. To recover on a new machine, copy
the directory back and run with `--resume`.

## Time-limited runs

`--max-hours H` (train and sft) saves `latest.pt` and exits cleanly once the run
has used H hours, so a session with a hard limit (Kaggle: 12 h) never loses
work. Continue in the next session with `--resume`. Under DDP all ranks agree
on stopping. See [kaggle.md](../compute/kaggle.md).

## Benchmarks

Loss shows whether training works; a benchmark shows whether the model got
smarter. `neuralgtr bench` scores HellaSwag (pick the most plausible of 4
endings; random chance is 25%) by comparing the log-likelihood of each ending,
the same method as standard open-model eval harnesses:

```bash
uv run neuralgtr bench --checkpoint checkpoints/gtr-1-nano/model.pt               # full 10,042 val examples
uv run neuralgtr bench --checkpoint checkpoints/gtr-1-nano/model.pt --limit 1000  # quick check
```

During pretraining, `train.bench_interval: N` runs the benchmark every N steps
(and at the end) on the first `train.bench_examples` (default 500) examples and
logs `hellaswag_acc` / `hellaswag_acc_norm` to the log file. The mini and lite
configs enable it every 500 steps. If the download fails, training continues
without it.

It reports `acc` and `acc_norm` (length-normalized, the headline number), and
`--out results.jsonl` appends the result. Score the pretrained `model.pt`, not
the chat model, when comparing sizes. Use the full set for real comparisons: the
first examples come from an easier subset.

| Model | Examples | acc | acc_norm |
| --- | --- | --- | --- |
| gtr-1-nano (5M) | first 1,000 | 30.5% | 31.9% |

## SFT specifics

- Initializes from `<train.out_dir>/model.pt` unless `--init-from` is given (also when `--resume` finds no `latest.pt`); errors if that file is missing.
- Uses the `sft:` section's batch size, step count, and lower learning rate.
- Loss is computed on assistant tokens only.

## What to expect at 5M

| Stage | Val loss (approx.) | Notes |
| --- | --- | --- |
| init | ~9.0 (ln 8192) | random |
| after pretraining | ~4-5 | grammatical but shallow text |
| after SFT | lower on chat data | follows the turn format; answers will be simple |

Treat these as rough targets; record real numbers in `docs/project/decisions.md` as runs complete.

## Measured (MacBook Pro M4, 16 GB)

| Run | Throughput | Result |
| --- | --- | --- |
| smoke pretrain, 150 steps / 4.9M tokens | ~24K tok/s | val loss 9.0 → 6.11 in ~3.5 min |
| smoke SFT, 60 steps | ~16-20K tok/s | chat val loss 4.85 in ~1 min |
| **gtr-1-nano** pretrain, 3000 steps / 98M tokens | ~24K tok/s | val loss 9.0 → **3.87** in ~70 min |
| **gtr-1-nano** SFT, 250 steps | ~24K tok/s | chat val loss **2.40** in ~3 min |

SFT note: the `everyday-conversations` subset has only ~2.2K conversations (~0.5M tokens).
A 1000-step SFT cycled it ~32 times and overfit (val loss best 2.39 at step 250, 2.72 at
step 1000), so `gtr-1-nano` uses 250 steps. More SFT steps need more chat data.

bf16/fp16 autocast gave no speedup on MPS for this model size, so `dtype: auto` keeps fp32 there.

## Smoke config

`configs/smoke.yaml` is the 5M architecture with tiny budgets (2M tokens, 150 steps).
Use it to check the whole pipeline after any change.
