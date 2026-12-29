# Training gtr-1-mini for free on Kaggle

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

Kaggle Notebooks give every verified account a free weekly GPU quota (about 30
GPU-hours, reported to vary week to week) on **2x NVIDIA T4** (16 GB each),
with sessions capped at 12 hours. That is enough to pretrain and chat-tune
`gtr-1-mini` (100M) over a few weeks without paying anything.

`configs/gtr-1-mini-kaggle.yaml` is the same model and data as
`gtr-1-mini.yaml`; only the training settings change:

| Setting | gtr-1-mini | Kaggle | Why |
| --- | --- | --- | --- |
| `dtype` | auto (bf16) | float16 | T4 has no bf16; fp16 uses loss scaling |
| `batch_size` | 32 | 8 per GPU | fits 16 GB |
| `grad_accum_steps` | 16 | 32 | 8 x 32 x 1024 x 2 GPUs = 524,288 tokens/step, unchanged |
| `compile` | true | false | saves compile time each session |
| `keep_ckpts` | 3 | 1 | Kaggle output space is limited |

Rough estimate (not measured yet): 2B tokens at 15-25k tokens/s on 2x T4 is
about 25-40 GPU-hours, so pretraining takes 3-4 sessions (1-2 weeks of
quota), plus one session for SFT. Check the `tok/s` log line in session 1 and
re-plan from that.

## How big a model can Kaggle train?

Two limits, both rough until session 1 measures real throughput:

- **Memory.** DDP keeps a full copy of weights, gradients and AdamW state on
  each GPU (~16 bytes/param). 500M is ~8 GB plus activations, so it fits a
  16 GB T4 with small micro-batches. 1B (~16 GB) does not fit without sharding
  (FSDP/ZeRO), which we do not have yet.
- **Compute.** Training costs ~6 x params x tokens FLOPs, and a compute-optimal
  run uses ~20 tokens per parameter. Assuming 15-30 TFLOPS effective on 2x T4
  and ~30 h/week:

  | Model | Tokens | Kaggle time |
  | --- | --- | --- |
  | 100M (gtr-1-mini) | 2B | ~1-2 weeks |
  | 200M | 4B | ~1-2 months |
  | 500M (gtr-1-lite) | 10B | ~3-6 months |

So with the full weekly quota, ~100-200M is practical, and 500M is possible
but slow (it also needs ~20 GB of tokenized data). Train gtr-1-mini first and
use its measured `tok/s` to decide.

## One-time setup

1. Create a Kaggle account and **verify your phone number** (needed for GPUs
   and internet in notebooks).
2. Create an API token (Kaggle → Settings → API → Create New Token) and
   install the CLI: `uv tool install kaggle`.
3. Stage and upload the data as a **private** dataset (about 4.6 GB):

   ```bash
   KAGGLE_USERNAME=<you> scripts/kaggle/stage.sh
   kaggle datasets create -p exports/kaggle/neuralgtr-mini --dir-mode zip
   ```

   The dataset contains the code (`git archive` of `HEAD`, so commit first),
   the tokenizer, and the prepared pretrain + SFT token files. Datasets are
   private unless you pass `--public`; keep it private (it holds prepared training data).

## Each session

1. New notebook (first time) named `neuralgtr-mini-train`; paste the cells
   from `scripts/kaggle/notebook.py`.
2. Settings: Accelerator **GPU T4 x2**, Internet **on**.
3. Add input: your `neuralgtr-mini` dataset. From session 2 on, also add the
   **output of this notebook's previous version** (Add Input → Notebook
   Output Files); it mounts at `/kaggle/input/neuralgtr-mini-train`.
4. **Save Version → Save & Run All (Commit).** This runs in the background
   (you can close the browser) and keeps `/kaggle/working` as the version's
   output. Interactive sessions do not save their output, so always commit.
5. The run stops itself after `--max-hours 11`, writes
   `checkpoints/gtr-1-mini/latest.pt`, and the next session resumes from it
   with `--resume`. Nothing is lost if a session ends early: `latest.pt` is
   also written every `ckpt_interval` (200) steps.
6. When pretraining finishes (`checkpoints/gtr-1-mini/model.pt` exists), set
   `STAGE = "sft"` and run one more session; it writes
   `checkpoints/gtr-1-mini-chat/model.pt`.

## Bring the model home

Download the final version's output (`kaggle kernels output <you>/neuralgtr-mini-train -p checkpoints-kaggle`),
then on your Mac:

```bash
uv run neuralgtr bench  --checkpoint checkpoints-kaggle/neuralgtr/checkpoints/gtr-1-mini/model.pt --limit 1000
uv run neuralgtr export --checkpoint checkpoints-kaggle/neuralgtr/checkpoints/gtr-1-mini-chat/model.pt --out exports/gtr-1-mini-chat
uv run neuralgtr serve  --checkpoint exports/gtr-1-mini-chat
```

## Terms to respect

- One account per person; do not use multiple accounts to get more quota.
- No cryptocurrency mining or other abuse of the free compute.
- Keep the dataset and notebook private: they hold prepared training data and checkpoints.
- Kaggle's terms and quotas change; re-read https://www.kaggle.com/terms and
  the notebook docs (https://www.kaggle.com/docs/notebooks) before relying on them.
