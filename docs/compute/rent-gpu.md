# Training gtr-1-mini on a rented GPU

> **Archived (2026-11-30).** NeuralGTR no longer builds its own models; the GTR family is archived
> ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). This page is kept as a record.

The fastest way to finish gtr-1-mini (100M): one rented A100 80GB or H100 for a
few hours, **about $5-15 in total** (estimate; check prices on the day).
Data and tokenizer are prepared on the Mac already, so the machine only trains.

| GPU | Approx. price | gtr-1-mini pretrain + SFT |
| --- | --- | --- |
| 1x H100 80GB | ~$2-3/h | ~2-3 h |
| 1x A100 80GB | ~$1.5-2/h | ~3-5 h |

Providers: RunPod, Lambda, Vast.ai, or any cloud with a CUDA GPU and SSH. First
check whether GitHub Student Pack credits cover GPU machines. Read the provider's
acceptable-use policy and terms before renting (AGENTS.md, "Platform terms").

## Steps

1. **Commit** your changes (the scripts copy committed `HEAD`).
2. Rent a machine with a recent PyTorch/CUDA image, at least ~30 GB disk, and
   your SSH key. Note its `user@host` and port.
3. From the Mac, copy code + data (~4.5 GB):

   ```bash
   scripts/rent/push.sh root@<host> <port>
   ```

4. On the machine, train inside `tmux` (survives SSH disconnects):

   ```bash
   ssh -p <port> root@<host>
   cd ~/neuralgtr && tmux new -s gtr 'scripts/rent/train.sh'
   ```

   It installs `uv`, runs `uv sync --locked`, pretrains with
   `configs/gtr-1-mini.yaml` (bf16 + `torch.compile`), then runs SFT. Both stages
   resume from `latest.pt` if re-run. Multi-GPU machines are used automatically
   (`GPUS=` to override). Watch the `tok/s` line: if it is far below ~150k on an
   H100, stop and check before paying for hours.
5. Copy the checkpoints home, then **terminate the machine** (stopping is not
   enough on some providers; storage keeps billing):

   ```bash
   scripts/rent/pull.sh root@<host> <port>
   ```

6. On the Mac:

   ```bash
   uv run neuralgtr bench  --checkpoint checkpoints/gtr-1-mini/model.pt --limit 1000
   uv run neuralgtr export --checkpoint checkpoints/gtr-1-mini-chat/model.pt --out exports/gtr-1-mini-chat
   uv run neuralgtr serve  --checkpoint exports/gtr-1-mini-chat
   uv run neuralgtr eval-chat --out reports/gtr-1-mini-chat.json
   ```

Optional safety net: set `train.sync_cmd` in the config to copy checkpoints to
object storage after every save (see [training.md](../models/training.md)).
