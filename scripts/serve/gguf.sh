#!/usr/bin/env bash
# Serve a GGUF export (e.g. gtr-1-9b-ft-chat) with llama.cpp's OpenAI-compatible server.
#
#   scripts/serve/gguf.sh [MODEL_DIR] [PORT]
#
# - Model id: the GGUF's file name without the quant suffix; ALIAS=id overrides it (e.g. a
#   third-party model: SPEC=draft-simple ALIAS=qwen3.5-9b-hauhau scripts/serve/gguf.sh exports/qwen3.5-9b-hauhau-gguf 8092).
#   A 16 GB Mac holds one 9B model at a time: stop one server before starting another.
# - Context: CTX tokens (default 65536; the model was trained to 262,144). Qwen3.5 keeps a
#   KV cache only in every 4th layer (the rest is linear attention), about 32 KB per token
#   at f16, and parallel chats (slots picked automatically) share that one pool, each up to all
#   of it. The cache is q8_0 by default (KV=f16 for full precision), half the memory at no
#   measurable quality cost, so 64K takes what 32K at f16 did. The MTP draft below reserves its
#   own copy; if a 16 GB Mac runs out of GPU memory ("failed to process speculative batch"),
#   use CTX=32768. For long documents: CTX=131072 SPEC=none MMPROJ=none (docs/models/scaling.md#longer-context).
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
# - Loops: DRY ("don't repeat yourself") sampling is off by default (DRY=0). It penalizes
#   extending any sequence already in the context, the prompt included, so it bent text the
#   model must copy (its own model id, names and figures from sources, file text); the web app's
#   loop guard (web/src/lib/chat/loop-guard.ts) ends looping replies instead. DRY=0.8 turns it
#   back on with the DRY author's values (DRY_BASE 1.75, DRY_ALLOWED 2, DRY_LAST_N 4096).
#   Plus Qwen's recommended temperature 0.7, top-k 20, top-p 0.8 and min-p 0 for non-thinking chat
#   (a request's own values win; llama-server's own default temperature, 1.0, made Qwen3.6 drop
#   system-prompt details).
set -euo pipefail
DIR="${1:-exports/gtr-1-9b-ft-chat-gguf}"
PORT="${2:-8090}"
CTX="${CTX:-65536}"
KV="${KV:-q8_0}"
MODEL=$(ls "$DIR"/*.gguf | grep -v mmproj | head -1)
ID="${ALIAS:-$(basename "$MODEL" .gguf | sed -E 's/-(Q[0-9]_K(_[A-Z])?|F16|BF16|Q8_0)$//')}"
ARGS=(-m "$MODEL" --port "$PORT" --alias "$ID" -c "$CTX" -ngl 99 --jinja --metrics
  --chat-template-kwargs '{"enable_thinking": false}' --reasoning-format deepseek
  --dry-multiplier "${DRY:-0}" --dry-base "${DRY_BASE:-1.75}" --dry-allowed-length "${DRY_ALLOWED:-2}"
  --dry-penalty-last-n "${DRY_LAST_N:-4096}" --temp "${TEMP:-0.7}" --top-k "${TOP_K:-20}" --top-p "${TOP_P:-0.8}" --min-p "${MIN_P:-0}")
MMPROJ="${MMPROJ:-$(ls "$DIR"/*mmproj*.gguf 2>/dev/null | head -1 || true)}"
if [[ "$MMPROJ" == none ]]; then MMPROJ=""; fi
if [[ "$KV" != f16 ]]; then ARGS+=(-fa on -ctk "$KV" -ctv "$KV"); fi
if [[ -n "$MMPROJ" ]]; then ARGS+=(--mmproj "$MMPROJ"); else echo "no mmproj in $DIR: text only" >&2; fi
SPEC="${SPEC:-draft-mtp}"
DRAFT="${DRAFT:-$(ls exports/draft/*.gguf 2>/dev/null | head -1 || true)}"
if [[ "$SPEC" == draft-mtp ]]; then
  ARGS+=(--spec-type draft-mtp --spec-draft-n-max "${DRAFT_MAX:-3}")
elif [[ "$SPEC" != none && -n "$DRAFT" && "$DRAFT" != none ]]; then
  ARGS+=(--spec-type "$SPEC" -md "$DRAFT" -ngld 99 --spec-draft-n-max "${DRAFT_MAX:-8}" --spec-draft-n-min 1 --spec-draft-p-min 0.6)
fi
exec llama-server "${ARGS[@]}"
