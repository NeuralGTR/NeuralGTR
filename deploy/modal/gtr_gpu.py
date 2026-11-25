"""The model on a Modal GPU that sleeps when nobody is chatting (docs/hosting.md).

llama.cpp's OpenAI-compatible server on an NVIDIA L4 (24 GB), or an A10G when no L4 is free, with the same settings as
scripts/serve/gguf.sh. It scales to zero: the first message after a quiet spell wakes it
(about a minute while the model loads), and it shuts down SCALEDOWN seconds after the
last request, so only chat time uses credits. The web app reaches it with
NEURALGTR_API_URLS and the bearer key in the Modal secret `neuralgtr-api-key`. With the web
app on Modal too (deploy/modal/neuralgtr_web.py) there is no CPU fallback: replies wait while
the GPU wakes and fail once the credits run out. With the Oracle VM, the web app falls back to
its CPU copy instead.

One-time setup, from the repository root (no Python dependency: uvx runs the Modal CLI):

    uvx modal setup
    uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=<a long random key>
    uvx modal volume create neuralgtr-models
    uvx modal volume put neuralgtr-models exports/gtr-1-9b-ft-chat-v6-gguf/gtr-1-9b-ft-chat-Q4_K_M.gguf /
    uvx modal deploy deploy/modal/gtr_gpu.py   # serves GTR; MODEL_ID=... MODEL_FILE=... for another model

With the Oracle VM, MODEL_ID must be the same id its CPU server uses (MODEL_ID in
deploy/oracle/.env), and the key the one in that file.
MMPROJ_FILE=<mmproj>.gguf (also put in the volume) turns on images.

Many users at once: llama-server batches every running reply into the same GPU pass
(continuous batching), PARALLEL replies at a time. All of them share one KV-cache pool of
KV_POOL tokens (q8_0, about 17 KB per token for Qwen3.5-9B, whose KV cache lives only in its
full-attention layers), and each reply may use up to CTX of it, so one chat can use the model's
whole 256K while seven short ones run beside it. scripts/serve/loadtest.py measures it.
MAX_GPUS > 1 lets Modal start more GPUs under load (each one bills on its own).
"""

import os
import subprocess

import modal

PORT = 8080
SCALEDOWN = 120  # seconds of no requests before the GPU stops (short: idle time is billed)

# Read when deploying (`MODEL_ID=... uvx modal deploy ...`) and handed to the container.
SETTINGS = {
    "MODEL_ID": os.environ.get("MODEL_ID", "gtr-1-9b-ft-chat"),
    "MODEL_FILE": os.environ.get("MODEL_FILE", "gtr-1-9b-ft-chat-Q4_K_M.gguf"),
    "MMPROJ_FILE": os.environ.get("MMPROJ_FILE", ""),
    "CTX": os.environ.get("CTX", "262144"),  # longest single chat: all the model was trained to
    "KV_POOL": os.environ.get("KV_POOL", "524288"),  # tokens shared by all running replies (~8.6 GB)
    "PARALLEL": os.environ.get("PARALLEL", "8"),  # replies batched together on the GPU
}
PARALLEL = int(SETTINGS["PARALLEL"])
MAX_GPUS = int(os.environ.get("MAX_GPUS", "1"))
# First free one wins: Modal sometimes has no L4 to spare, and the A10G (also 24 GB, a little
# dearer per hour) runs the same settings. GPUS=L4 turns the fallback off.
GPUS = os.environ.get("GPUS", "L4,A10G").split(",")

image = modal.Image.from_registry("ghcr.io/ggml-org/llama.cpp:server-cuda", add_python="3.12").entrypoint([])
models = modal.Volume.from_name("neuralgtr-models")
# APP and LABEL let a second model run beside GTR as its own app and URL
# (https://<workspace>--<LABEL>.modal.run), e.g. an experimental open model (docs/hosting.md).
app = modal.App(os.environ.get("APP", "neuralgtr"))
LABEL = os.environ.get("LABEL", "neuralgtr-gpu")


@app.function(
    image=image,
    gpu=GPUS,
    volumes={"/models": models},
    secrets=[modal.Secret.from_name("neuralgtr-api-key")],
    env=SETTINGS,
    scaledown_window=SCALEDOWN,
    max_containers=MAX_GPUS,  # 1 by default, so a burst of traffic cannot multiply the bill
    timeout=60 * 60,
)
@modal.concurrent(max_inputs=PARALLEL)
@modal.web_server(PORT, startup_timeout=600, label=LABEL)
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
        os.environ["KV_POOL"],
        "--kv-unified",
        "--kv-unified-per-slot",
        os.environ["CTX"],
        "-ngl",
        "99",
        "--parallel",
        os.environ["PARALLEL"],
        # q8_0 KV cache halves its memory at no measurable quality cost (needs flash attention).
        *["-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0"],
        "--metrics",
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


@app.function(image=image, volumes={"/models": models}, timeout=60 * 60)
def fetch(url: str, name: str) -> None:
    """Download a GGUF straight into the volume, on a CPU (no GPU billed, nothing goes through
    this computer): `uvx modal run deploy/modal/gtr_gpu.py::fetch --url <huggingface resolve URL> --name <file>`."""
    import shutil
    import urllib.request

    part = f"/models/{name}.part"
    with urllib.request.urlopen(url) as res, open(part, "wb") as out:
        shutil.copyfileobj(res, out, 16 << 20)
    os.replace(part, f"/models/{name}")
    models.commit()
    print(f"{name}: {os.path.getsize(f'/models/{name}') / 1e9:.1f} GB")
