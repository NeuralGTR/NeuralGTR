"""The model on a Modal GPU that sleeps when nobody is chatting (docs/hosting.md).

llama.cpp's OpenAI-compatible server on an NVIDIA L4 (24 GB), with the same settings as
scripts/serve/gguf.sh. It scales to zero: the first message after a quiet spell wakes it
(about a minute while the model loads), and it shuts down SCALEDOWN seconds after the
last request, so only chat time uses credits. The web app reaches it with
NEURALGTR_API_URLS and the bearer key in the Modal secret `neuralgtr-api-key`; while it is
waking, out of credits or down, the web app falls back to the CPU copy on the Oracle VM.

One-time setup, from the repository root (no Python dependency: uvx runs the Modal CLI):

    uvx modal setup
    uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=<the key in deploy/oracle/.env>
    uvx modal volume create neuralgtr-models
    uvx modal volume put neuralgtr-models exports/qwen3.5-9b-hauhau-gguf/<file>.gguf /
    MODEL_ID=qwen3.5-9b-hauhau MODEL_FILE=<file>.gguf uvx modal deploy deploy/modal/gtr_gpu.py

MODEL_ID must be the same id the Oracle CPU server uses (MODEL_ID in deploy/oracle/.env).
MMPROJ_FILE=<mmproj>.gguf (also put in the volume) turns on images.
"""

import os
import subprocess

import modal

PORT = 8080
SCALEDOWN = 300  # seconds of no requests before the GPU stops

# Read when deploying (`MODEL_ID=... uvx modal deploy ...`) and handed to the container.
SETTINGS = {
    "MODEL_ID": os.environ.get("MODEL_ID", "qwen3.5-9b-hauhau"),
    "MODEL_FILE": os.environ.get("MODEL_FILE", "Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf"),
    "MMPROJ_FILE": os.environ.get("MMPROJ_FILE", ""),
    "CTX": os.environ.get("CTX", "32768"),
}

image = modal.Image.from_registry("ghcr.io/ggml-org/llama.cpp:server-cuda", add_python="3.12").entrypoint([])
models = modal.Volume.from_name("neuralgtr-models")
app = modal.App("neuralgtr")


@app.function(
    image=image,
    gpu="L4",
    volumes={"/models": models},
    secrets=[modal.Secret.from_name("neuralgtr-api-key")],
    env=SETTINGS,
    scaledown_window=SCALEDOWN,
    max_containers=1,  # one GPU at most, so a burst of traffic cannot multiply the bill
    timeout=60 * 60,
)
@modal.concurrent(max_inputs=4)
@modal.web_server(PORT, startup_timeout=600, label="neuralgtr-gpu")
def serve() -> None:
    args = [
        "/app/llama-server",
        "-m",
        f"/models/{os.environ['MODEL_FILE']}",
        "--alias",
        os.environ["MODEL_ID"],
        "--host",
        "0.0.0.0",
        "--port",
        str(PORT),
        "-c",
        os.environ["CTX"],
        "-ngl",
        "99",
        "--parallel",
        "4",
        "--jinja",
        "--chat-template-kwargs",
        '{"enable_thinking": false}',
        "--reasoning-format",
        "deepseek",
        "--api-key",
        os.environ["NEURALGTR_API_KEY"],
        # Same loop protection and sampling as scripts/serve/gguf.sh.
        *["--dry-multiplier", "0.8", "--dry-base", "1.75", "--dry-allowed-length", "2", "--dry-penalty-last-n", "4096"],
        *["--top-k", "20", "--top-p", "0.8", "--min-p", "0"],
    ]
    if os.environ.get("MMPROJ_FILE"):
        args += ["--mmproj", f"/models/{os.environ['MMPROJ_FILE']}"]
    subprocess.Popen(args)
