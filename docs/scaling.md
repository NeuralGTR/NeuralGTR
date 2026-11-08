# Scaling: 5M -> 100M -> 500M and beyond

The code does not change between sizes; the config does.

| | gtr-1-nano | gtr-1-small | gtr-1-base |
| --- | --- | --- | --- |
| d_model / layers | 256 / 4 | 768 / 12 | 1280 / 26 |
| heads (q / kv) | 8 / 4 | 12 / 4 | 20 / 4 |
| FFN | 704 | 2048 | 3584 |
| vocab | 8,192 | 32,768 | 32,768 |
| context | 512 | 1,024 | 2,048 |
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
torchrun --nproc_per_node 8 -m neuralgtr.cli train --config configs/gtr-1-base.yaml
```

Under `torchrun`, `train.py` initializes NCCL, wraps the model in DDP, and gives each
rank its own data sampling seed. `batch_size` and `grad_accum_steps` are **per GPU**.

## Tokenizer for 100M+

`gtr-1-small` and `gtr-1-base` share `tokenizers/gtr-1-32k`. Train it once (the first
`prepare` that runs creates it) and keep it fixed so checkpoints stay comparable and
the 100M model can be grown into the 500M one.

## When to change the architecture

Beyond about 1B parameters, consider FSDP (sharded weights and optimizer state), a
longer context with RoPE scaling, and more aggressive GQA. Record such changes in
[decisions.md](decisions.md) and add tests first.
