#!/usr/bin/env bash
# Copy the trained checkpoints back from the rented machine.
# Usage: scripts/rent/pull.sh user@host [port]
set -euo pipefail
host=${1:?usage: pull.sh user@host [port]}; port=${2:-22}
cd "$(dirname "$0")/../.."
mkdir -p checkpoints
rsync -avP -e "ssh -p $port" "$host:~/neuralgtr/checkpoints/gtr-1-mini" "$host:~/neuralgtr/checkpoints/gtr-1-mini-chat" checkpoints/
echo "Checkpoints are home. Terminate the rented machine now (billing runs until you do)."
