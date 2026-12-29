#!/usr/bin/env bash
# Run ON the rented machine (24 GB+ GPU): 16-bit LoRA fine-tune + GGUF export.
# Safe to re-run: training resumes from the last checkpoint in ~/neuralgtr/ft-out.
# Run inside tmux so an SSH disconnect does not stop it.
set -euo pipefail
cd ~/neuralgtr
export NEURALGTR_DATA=~/neuralgtr/data/sft-jsonl NEURALGTR_OUT=~/neuralgtr/ft-out NEURALGTR_HOURS=${HOURS:-24}
nvidia-smi
python3 scripts/kaggle/finetune.py 2>&1 | tee -a finetune.log
echo "Done. On your Mac: scripts/rent/finetune-pull.sh <user@host> [port], then terminate the machine."
