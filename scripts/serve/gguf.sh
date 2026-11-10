#!/usr/bin/env bash
# Serve a GGUF export (e.g. gtr-1-9b-ft-chat) with llama.cpp's OpenAI-compatible server.
#
#   scripts/serve/gguf.sh [MODEL_DIR] [PORT]
#
# - Context: CTX tokens (default 32768). Qwen3.5 mixes linear-attention layers with
#   full attention, so the KV cache stays small enough for a 16 GB Mac.
# - Vision: if MODEL_DIR has a *mmproj*.gguf (the image encoder), images work too.
#   MMPROJ=none serves text only.
# - Thinking: off by default; the web UI's Think button turns it on per request
#   (chat_template_kwargs.enable_thinking). Reasoning comes back as reasoning_content.
# - Tools: --jinja makes the server parse tool calls (OpenAI `tools` field).
# - Speed: speculative decoding. The model drafts a few tokens cheaply and the full model
#   checks them all in one pass, so output is the same, only faster (M4, 9B Q4_K_M:
#   17.3 -> 28.4 tok/s). SPEC picks how tokens are drafted:
#     draft-mtp     (default) the model's own multi-token-prediction head; nothing extra
#                   to download. DRAFT_MAX tokens per step (default 3; 5 was slower).
#     draft-simple  a small model of the same family (same tokenizer): DRAFT=path.gguf,
#                   or the first *.gguf in exports/draft/ (Qwen3.5-0.8B). DRAFT_MAX
#                   default 8. About as fast as MTP here.
#     none          off.
set -euo pipefail
DIR="${1:-exports/gtr-1-9b-ft-chat-gguf}"
PORT="${2:-8090}"
CTX="${CTX:-32768}"
MODEL=$(ls "$DIR"/*.gguf | grep -v mmproj | head -1)
ID=$(basename "$MODEL" .gguf | sed -E 's/-(Q[0-9]_K(_[A-Z])?|F16|BF16|Q8_0)$//')
ARGS=(-m "$MODEL" --port "$PORT" --alias "$ID" -c "$CTX" -ngl 99 --jinja
  --chat-template-kwargs '{"enable_thinking": false}' --reasoning-format deepseek)
MMPROJ="${MMPROJ:-$(ls "$DIR"/*mmproj*.gguf 2>/dev/null | head -1 || true)}"
if [[ "$MMPROJ" == none ]]; then MMPROJ=""; fi
if [[ -n "$MMPROJ" ]]; then ARGS+=(--mmproj "$MMPROJ"); else echo "no mmproj in $DIR: text only" >&2; fi
SPEC="${SPEC:-draft-mtp}"
DRAFT="${DRAFT:-$(ls exports/draft/*.gguf 2>/dev/null | head -1 || true)}"
if [[ "$SPEC" == draft-mtp ]]; then
  ARGS+=(--spec-type draft-mtp --spec-draft-n-max "${DRAFT_MAX:-3}")
elif [[ "$SPEC" != none && -n "$DRAFT" && "$DRAFT" != none ]]; then
  ARGS+=(--spec-type "$SPEC" -md "$DRAFT" -ngld 99 --spec-draft-n-max "${DRAFT_MAX:-8}" --spec-draft-n-min 1 --spec-draft-p-min 0.6)
fi
exec llama-server "${ARGS[@]}"
