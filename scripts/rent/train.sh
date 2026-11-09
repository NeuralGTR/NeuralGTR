#!/usr/bin/env bash
# Run ON the rented machine: install, pretrain, then chat-tune gtr-1-mini.
# Safe to re-run: both stages resume from latest.pt. Run inside tmux so an SSH
# disconnect does not stop training:  tmux new -s gtr 'scripts/rent/train.sh'
set -euo pipefail
cd "$(dirname "$0")/../.."
CONFIG=${CONFIG:-configs/gtr-1-mini.yaml}
GPUS=${GPUS:-$(nvidia-smi -L | wc -l)}
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
uv sync --locked
nvidia-smi
run() { uv run torchrun --standalone --nproc_per_node "$GPUS" -m neuralgtr.cli "$@"; }
[ -f checkpoints/gtr-1-mini/model.pt ] || run train --config "$CONFIG" --resume
[ -f checkpoints/gtr-1-mini-chat/model.pt ] || run sft --config "$CONFIG" --resume
echo "Done. On your Mac: scripts/rent/pull.sh <user@host> [port], then terminate the machine."
