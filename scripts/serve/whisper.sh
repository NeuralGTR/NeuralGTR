#!/usr/bin/env bash
# Local speech-to-text for the web UI's mic button and voice mode: whisper.cpp's server on
# 127.0.0.1:8178 (docs/product/web.md#voice-mode).
#
#   brew install whisper-cpp                       # once
#   scripts/serve/whisper.sh [MODEL] [PORT]
#
# MODEL defaults to exports/whisper/ggml-large-v3-turbo.bin (multilingual, about 1 s per turn
# on an M4). Download it once from https://huggingface.co/ggerganov/whisper.cpp (MIT):
#   curl -L -o exports/whisper/ggml-large-v3-turbo.bin \
#     https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
# The browser sends 16 kHz WAV, so ffmpeg is not needed.
#
# -l auto: the server's own default is English, which TRANSLATES every other language into
#   English (a Turkish question came back as an English guess). The app sends each request's
#   language (Settings -> Voice -> Speech language, "auto" by default).
# -nlp: verbose_json without the probability of all 99 languages, which cost about 1 s a turn;
#   the detected language is still reported.
# -sns: no "(music)" / "[BLANK_AUDIO]" style tokens.
# The model loads when the server starts (about 1 s); it stays in memory, so there is no cold start per turn.
set -euo pipefail
MODEL="${1:-exports/whisper/ggml-large-v3-turbo.bin}"
PORT="${2:-8178}"
exec whisper-server -m "$MODEL" --host 127.0.0.1 --port "$PORT" -l auto -nlp -sns
