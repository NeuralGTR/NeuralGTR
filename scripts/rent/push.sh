#!/usr/bin/env bash
# Copy the code (committed HEAD), tokenizer and prepared data to a rented GPU machine.
# Usage: scripts/rent/push.sh user@host [port]     (see docs/compute/rent-gpu.md)
set -euo pipefail
host=${1:?usage: push.sh user@host [port]}; port=${2:-22}
cd "$(dirname "$0")/../.."
ssh -p "$port" "$host" "mkdir -p ~/neuralgtr/data ~/neuralgtr/tokenizers"
git archive HEAD | ssh -p "$port" "$host" "tar -x -C ~/neuralgtr"
rsync -avP -e "ssh -p $port" tokenizers/gtr-1-32k "$host:~/neuralgtr/tokenizers/"
rsync -avP -e "ssh -p $port" data/gtr-1-32k data/gtr-1-32k-sft "$host:~/neuralgtr/data/"
echo "Next: ssh -p $port $host 'cd ~/neuralgtr && scripts/rent/train.sh'"
