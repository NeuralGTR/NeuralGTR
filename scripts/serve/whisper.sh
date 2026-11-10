#!/usr/bin/env bash
# Local speech-to-text for the web UI's mic button: whisper.cpp's server on 127.0.0.1:8178.
#
#   brew install whisper-cpp                       # once
#   scripts/serve/whisper.sh [MODEL] [PORT]
#
# MODEL defaults to exports/whisper/ggml-large-v3-turbo.bin (multilingual, fast on Apple
# Silicon). Download it once from https://huggingface.co/ggerganov/whisper.cpp (MIT):
#   curl -L -o exports/whisper/ggml-large-v3-turbo.bin \
#     https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
# The browser sends 16 kHz WAV, so ffmpeg is not needed.
set -euo pipefail
MODEL="${1:-exports/whisper/ggml-large-v3-turbo.bin}"
PORT="${2:-8178}"
exec whisper-server -m "$MODEL" --host 127.0.0.1 --port "$PORT"
