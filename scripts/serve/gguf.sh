#!/usr/bin/env bash
# Serve a GGUF export (e.g. gtr-1-9b-ft-chat) with llama.cpp's OpenAI-compatible server.
#
#   scripts/serve/gguf.sh [MODEL_DIR] [PORT]
#
# - Context: CTX tokens (default 32768). Qwen3.5 mixes linear-attention layers with
#   full attention, so the KV cache stays small enough for a 16 GB Mac.
# - Vision: if MODEL_DIR has a *mmproj*.gguf (the image encoder), images work too.
# - Thinking: off by default; the web UI's Think button turns it on per request
#   (chat_template_kwargs.enable_thinking). Reasoning comes back as reasoning_content.
# - Tools: --jinja makes the server parse tool calls (OpenAI `tools` field).
set -euo pipefail
DIR="${1:-exports/gtr-1-9b-ft-chat-gguf}"
PORT="${2:-8090}"
CTX="${CTX:-32768}"
MODEL=$(ls "$DIR"/*.gguf | grep -v mmproj | head -1)
ID=$(basename "$MODEL" .gguf | sed -E 's/-(Q[0-9]_K(_[A-Z])?|F16|BF16|Q8_0)$//')
ARGS=(-m "$MODEL" --port "$PORT" --alias "$ID" -c "$CTX" -ngl 99 --jinja
  --chat-template-kwargs '{"enable_thinking": false}' --reasoning-format deepseek)
MMPROJ=$(ls "$DIR"/*mmproj*.gguf 2>/dev/null | head -1 || true)
if [[ -n "$MMPROJ" ]]; then ARGS+=(--mmproj "$MMPROJ"); else echo "no mmproj in $DIR: text only" >&2; fi
exec llama-server "${ARGS[@]}"
