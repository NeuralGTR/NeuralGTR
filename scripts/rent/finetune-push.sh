#!/usr/bin/env bash
# Copy the fine-tune notebook script and the exported chat data to a rented GPU machine.
# Usage: scripts/rent/finetune-push.sh user@host [port] [data dir]   (see docs/models/fine-tuning.md)
set -euo pipefail
host=${1:?usage: finetune-push.sh user@host [port] [data dir]}; port=${2:-22}; data=${3:-data/sft-jsonl-v4}
cd "$(dirname "$0")/../.."
ssh -p "$port" "$host" "mkdir -p ~/neuralgtr/scripts/kaggle ~/neuralgtr/scripts/rent ~/neuralgtr/data"
rsync -avP -e "ssh -p $port" scripts/kaggle/finetune.py "$host:~/neuralgtr/scripts/kaggle/"
rsync -avP -e "ssh -p $port" scripts/rent/finetune.sh "$host:~/neuralgtr/scripts/rent/"
rsync -avP -e "ssh -p $port" "$data/" "$host:~/neuralgtr/data/sft-jsonl/"
echo "Next: ssh -p $port $host, then: tmux new -s ft '~/neuralgtr/scripts/rent/finetune.sh'"
