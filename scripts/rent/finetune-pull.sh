#!/usr/bin/env bash
# Copy the fine-tune results (LoRA adapters, merged weights, GGUF, log) home.
# Usage: scripts/rent/finetune-pull.sh user@host [port]
set -euo pipefail
host=${1:?usage: finetune-pull.sh user@host [port]}; port=${2:-22}
cd "$(dirname "$0")/../.."
mkdir -p exports
rsync -avP -e "ssh -p $port" --exclude 'checkpoint-*' "$host:~/neuralgtr/ft-out/" exports/gtr-1-9b-ft-chat-v4/
rsync -avP -e "ssh -p $port" "$host:~/neuralgtr/finetune.log" exports/gtr-1-9b-ft-chat-v4/
echo "Results are in exports/gtr-1-9b-ft-chat-v4. Terminate the rented machine now (billing runs until you do)."
