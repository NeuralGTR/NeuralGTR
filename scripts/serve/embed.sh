#!/usr/bin/env bash
# Serve an embedding model for document search in the web UI (project files and big
# attachments are ranked by meaning, not only by matching words).
#
#   scripts/serve/embed.sh [MODEL.gguf] [PORT]
#
# Default: Qwen3-Embedding-0.6B Q8_0 (Apache-2.0, ~640 MB) from exports/embed/, on :8091.
# Download it once:
#   curl -L -o exports/embed/Qwen3-Embedding-0.6B-Q8_0.gguf \
#     https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf
# Qwen3-Embedding uses last-token pooling; the web app adds the query instruction itself.
# The web app finds it at NEURALGTR_EMBED_URL (default http://127.0.0.1:8091) and falls
# back to keyword search (BM25) when it is not running.
set -euo pipefail
MODEL="${1:-$(ls exports/embed/*.gguf 2>/dev/null | head -1 || true)}"
PORT="${2:-8091}"
if [[ -z "$MODEL" || ! -f "$MODEL" ]]; then
  echo "no embedding model: download one into exports/embed/ (see the top of this script)" >&2
  exit 1
fi
exec llama-server -m "$MODEL" --port "$PORT" --alias embed --embedding --pooling last -c 8192 -ub 8192 -ngl 99
