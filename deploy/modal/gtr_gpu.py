"""The model on a Modal GPU that sleeps when nobody is chatting (docs/operations/hosting.md).

llama.cpp's OpenAI-compatible server on an NVIDIA L4 (24 GB), or an A10G when no L4 is free, with the same settings as
scripts/serve/gguf.sh. It scales to zero: the first message after a quiet spell wakes it
(about a minute while the model loads), and it shuts down SCALEDOWN seconds after the
last request, so only chat time uses credits. The web app reaches it with
NEURALGTR_API_URLS and the bearer key in the Modal secret `neuralgtr-api-key`. There is no CPU
fallback: replies wait while the GPU wakes and fail once the credits run out.

One-time setup, from the repository root (no Python dependency: uvx runs the Modal CLI):

    uvx modal setup
    uvx modal secret create neuralgtr-api-key NEURALGTR_API_KEY=<a long random key>
    uvx modal volume create neuralgtr-models
    uvx modal volume put neuralgtr-models exports/gtr-1-9b-ft-chat-v6-gguf/gtr-1-9b-ft-chat-Q4_K_M.gguf /
    uvx modal deploy deploy/modal/gtr_gpu.py   # serves GTR; MODEL_ID=... MODEL_FILE=... for another model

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
    # Default sampling (a request's own values win). Qwen's non-thinking settings; other families
    # take their makers' (docs/operations/hosting.md#more-open-models). The temperature is spelled out:
    # llama-server's own default (1.0 in current builds) made Qwen3.6 drop system-prompt details.
    "SAMPLING": os.environ.get("SAMPLING", "--temp 0.7 --top-k 20 --top-p 0.8 --min-p 0"),
    # DRY penalty, off unless set (as in scripts/serve/gguf.sh). Current llama-server builds turn it
    # on (0.8) when no flag is given.
    "DRY": os.environ.get("DRY", "0"),
    # Frames read per second of a video (with MMPROJ_FILE). llama-server's default of 4 cost about 1,200 to
    # 1,900 tokens a second of 1080p video on Qwen3.8 and Gemma 4 (2026-11-26); 1 keeps a 2-minute clip
    # within their contexts (docs/product/web.md#video).
    "VIDEO_FPS": os.environ.get("VIDEO_FPS", "1"),
    # MiB of RAM for llama-server's prompt cache (--cache-ram): prompts it moves out of the GPU's slots, so a chat
    # that comes back after others took its slot starts from its cached prefix instead of re-reading it
    # (docs/operations/hosting.md#context-windows). Its default is 8192; 0 turns it off.
    "CACHE_RAM": os.environ.get("CACHE_RAM", "12288"),
    # Tensors kept in the container's RAM instead of the GPU (a regex for llama-server's --override-tensor). Qwen4's
    # n-gram embedding table (`per_layer_token_embd`, ~14 GB at 4-bit) is read a few rows per token, so it stays out
    # of the L4 and the rest fits; raise MEMORY by its size (docs/operations/hosting.md#more-open-models).
    "CPU_TENSORS": os.environ.get("CPU_TENSORS", ""),
}
PARALLEL = int(SETTINGS["PARALLEL"])
MAX_GPUS = int(os.environ.get("MAX_GPUS", "1"))
# First free one wins: Modal sometimes has no L4 to spare, and the A10G (also 24 GB, a little
# dearer per hour) runs the same settings. GPUS=L4 turns the fallback off.
GPUS = os.environ.get("GPUS", "L4,A10G").split(",")
# RAM reserved for the container (MiB): the prompt cache plus 2 GiB for the server itself. Modal's default is a
# 128 MiB request, so the cache only grew while the machine happened to have room. Billed on the larger of this and
# what is used, about $0.008 per GiB-hour (Modal's pricing, 2026-11-26): 14 GiB is about $0.11 an hour awake, next
# to the L4's $0.80. No hard limit: one could OOM-kill the server mid-reply, and --cache-ram is already its cap.
MEMORY = int(os.environ.get("MEMORY", str(int(SETTINGS["CACHE_RAM"]) + 2048)))

image = modal.Image.from_registry("ghcr.io/ggml-org/llama.cpp:server-cuda", add_python="3.12").entrypoint([])
models = modal.Volume.from_name("neuralgtr-models")
# APP and LABEL let a second model run beside GTR as its own app and URL
# (https://<workspace>--<LABEL>.modal.run), e.g. another hosted open model (docs/operations/hosting.md).
app = modal.App(os.environ.get("APP", "neuralgtr"))
LABEL = os.environ.get("LABEL", "neuralgtr-gpu")


@app.function(
    image=image,
    gpu=GPUS,
    memory=MEMORY,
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
        "--cache-ram",
        os.environ["CACHE_RAM"],
        "--metrics",
        "--jinja",
        "--chat-template-kwargs",
        '{"enable_thinking": false}',
        "--reasoning-format",
        "deepseek",
        "--api-key",
        os.environ["NEURALGTR_API_KEY"],
        # No DRY penalty by default (as in scripts/serve/gguf.sh): it penalizes repeating any text already
        # in the context, so models misquoted their own id and words from the system prompt (probed
        # 2026-11-26). The web app's loop guard ends looping replies instead.
        "--dry-multiplier",
        os.environ["DRY"],
        *os.environ["SAMPLING"].split(),
    ]
    if os.environ.get("CPU_TENSORS"):
        args += ["--override-tensor", f"{os.environ['CPU_TENSORS']}=CPU"]
    if os.environ.get("MMPROJ_FILE"):
        args += ["--mmproj", f"/models/{os.environ['MMPROJ_FILE']}", "--video-fps", os.environ["VIDEO_FPS"]]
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
