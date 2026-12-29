# Scaling: 5M → 100M → 500M and beyond

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

The code does not change between sizes; the config does.

| | gtr-1-nano | gtr-1-mini | gtr-1-lite |
| --- | --- | --- | --- |
| d_model / layers | 256 / 4 | 768 / 12 | 1280 / 26 |
| heads (q / kv) | 8 / 4 | 12 / 4 | 20 / 4 |
| FFN | 704 | 2048 | 3584 |
| vocab | 8,192 | 32,768 | 32,768 |
| context | 512 | 1,024 (4,096 with `gtr-1-mini-long`) | 2,048 |
| tokens (~20/param) | 100M | 2B | 10B |
| tokens / step | 33K | 524K | 1M |
| peak LR | 3e-3 | 1.5e-3 | 6e-4 |
| hardware | M4 MacBook | 1x 80GB GPU | 8x 80GB GPUs |

## Rough compute

Training FLOPs ~= 6 x params x tokens.

| Model | FLOPs | Ballpark wall time |
| --- | --- | --- |
| 5M x 100M tokens | 3e15 | ~70 min on an M4 (measured ~24K tok/s, MPS fp32) |
| 100M x 2B tokens | 1.2e18 | roughly half a day to a day on one H100 |
| 500M x 10B tokens | 3e19 | roughly a day on 8x H100 |

These are estimates; measure tokens/sec on the smoke config and update this table.

## Multi-GPU

```bash
torchrun --nproc_per_node 8 -m neuralgtr.cli train --config configs/gtr-1-lite.yaml
```

Under `torchrun`, `train.py` initializes NCCL, wraps the model in DDP, and gives each
rank its own data sampling seed. `batch_size` and `grad_accum_steps` are **per GPU**.

## Tokenizer for 100M+

`gtr-1-mini` and `gtr-1-lite` share `tokenizers/gtr-1-32k`. Train it once (the first
`prepare` that runs creates it) and keep it fixed so checkpoints stay comparable and
the 100M model can be grown into the 500M one.

## Longer context

Attention costs grow with the square of the context, so labs pretrain at a short length and
extend it at the end with a short continued-pretraining stage at the new length (Llama 3:
8K → 128K; Qwen: 4K → 32K and further with YaRN). NeuralGTR does the same through
`ModelConfig`:

| Key | Meaning |
| --- | --- |
| `max_seq_len` | the new context |
| `rope_scaling` | `none`, `linear` (position interpolation: every position divided by the factor) or `yarn` |
| `rope_factor` | new context / pretraining context |
| `rope_original_max_seq_len` | the pretraining context (0 = `max_seq_len / rope_factor`) |
| `yarn_beta_fast`, `yarn_beta_slow` | YaRN's band edges, in full turns within the original context (32 and 1, the paper's values) |

`yarn` is the default choice. Dimensions that rotate many times within the original context
keep their frequency, so short-range attention is unchanged. Dimensions that rotate less than
once are interpolated by the factor, so far-apart tokens get angles the model has seen. A
ramp blends the band in between. Attention gets a slightly sharper temperature
(`0.1 ln(factor) + 1`) to make up for the blur of more tokens. With the factor at 1, both
methods are exactly plain RoPE (tested).

`configs/gtr-1-mini-long.yaml` takes a finished `gtr-1-mini` from 1,024 to 4,096 tokens:
factor 4, ~210M tokens (~10% of the main run) at the same tokens per step, peak LR 3e-4.

```bash
uv run neuralgtr train --config configs/gtr-1-mini-long.yaml --init-from checkpoints/gtr-1-mini/model.pt
uv run neuralgtr sft   --config configs/gtr-1-mini-long.yaml
```

The RoPE tables are not saved in checkpoints, so `--init-from` loads the weights into the
longer model directly. Limit: FineWeb-Edu documents are mostly shorter than 4K tokens, and
packing short documents together teaches little about long-range use. Labs upsample long
documents (books, code repositories, long articles) for this stage. Adding such a source is
the next data step, with its license checked and recorded in [data.md](data.md).

The served open-weight models need none of this: Qwen3.5-9B was trained to 262,144 tokens.
For how much of that each chat gets on the hosted servers, see
[hosting.md](../operations/hosting.md#context-windows). On a Mac, `scripts/serve/gguf.sh` uses `CTX` (default 64K)
with a q8_0 KV cache (half of f16, so the same memory 32K at f16 took). With MTP speculative
decoding on, 64K at f16 ran out of GPU memory on a 16 GB M4 while other apps were open; if q8_0
does too, `CTX=32768`. `CTX=131072 SPEC=none MMPROJ=none` trades speed and images for long documents.

## When to change the architecture

Beyond about 1B parameters, consider FSDP (sharded weights and optimizer state) and more
aggressive GQA. Record such changes in
[decisions.md](../project/decisions.md) and add tests first.
