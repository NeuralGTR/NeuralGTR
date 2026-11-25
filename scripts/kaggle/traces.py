# Reasoning traces for Think mode (v8 plan A4), as Kaggle notebook cells ("# %%" blocks).
# Accelerator "GPU T4 x2", Internet on. One llama-server per T4 runs the HauhauCS base in
# thinking mode on our math and code prompts (about 1-2 GPU hours for ~965 prompts).
# Input: a private dataset "neuralgtr-traces" with traces.py (neuralgtr/synthetic/traces.py) and
# prompts.jsonl (`uv run neuralgtr traces prompts`), and on a second session this notebook's
# previous output (raw.jsonl is resumed). Output: raw.jsonl, checked back home with
# `uv run neuralgtr traces check` (docs/models/fine-tuning.md#reasoning-traces).

# %% Settings
import glob
import os
import shutil
import subprocess
import sys
import time
import urllib.request

GGUF = (
    "https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive/resolve/main/"
    "Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-Q4_K_M.gguf"
)  # Apache-2.0, docs/models/data.md
PARALLEL = 10  # replies batched per GPU
CTX = 8192  # per reply: prompt + up to 6,000 tokens of thinking and answer
OUT = "/kaggle/working"
HOURS = 11.0


def _find(name):
    hits = glob.glob(f"/kaggle/input/**/{name}", recursive=True)
    return hits[0] if hits else None


sys.path.insert(0, os.path.dirname(_find("traces.py")))
import traces  # noqa: E402

PROMPTS = _find("prompts.jsonl")
RAW = f"{OUT}/raw.jsonl"
prev = _find("raw.jsonl")
if prev and not os.path.exists(RAW):
    shutil.copy(prev, RAW)  # resume a previous session's answers
print("prompts:", PROMPTS, "| resumed:", bool(prev))

# %% Build llama-server with CUDA for the T4 (sm_75), about 10 minutes
if not os.path.exists("/tmp/llama.cpp/build/bin/llama-server"):
    subprocess.run("git clone --depth 1 https://github.com/ggml-org/llama.cpp /tmp/llama.cpp", shell=True, check=True)
    subprocess.run(
        "cd /tmp/llama.cpp && cmake -B build -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 -DLLAMA_CURL=OFF "
        "&& cmake --build build --config Release -j 4 --target llama-server",
        shell=True,
        check=True,
    )

# %% Download the base (5.6 GB) and start one server per GPU
MODEL = "/tmp/base-q4.gguf"
if not os.path.exists(MODEL):
    subprocess.run(["wget", "-q", "-O", MODEL, GGUF], check=True)
servers = []
for gpu, port in ((0, 8080), (1, 8081)):
    args = ["/tmp/llama.cpp/build/bin/llama-server", "-m", MODEL, "--port", str(port), "-ngl", "99",
            "-c", str(CTX * PARALLEL), "--parallel", str(PARALLEL), "-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0",
            "--jinja", "--reasoning-format", "deepseek", "--alias", "base"]  # fmt: skip
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": str(gpu)}
    servers.append(subprocess.Popen(args, env=env, stdout=open(f"/tmp/server{gpu}.log", "w"), stderr=subprocess.STDOUT))
for port in (8080, 8081):
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5)
            break
        except OSError:
            time.sleep(5)
    else:
        raise SystemExit(open(f"/tmp/server{port - 8080}.log").read()[-3000:])
print("servers up")

# %% Generate (resumable: rerun the cell, or the notebook with this output as input)
traces.generate(PROMPTS, RAW, ["http://127.0.0.1:8080", "http://127.0.0.1:8081"], concurrency=PARALLEL)
print(subprocess.run(["wc", "-l", RAW], capture_output=True, text=True).stdout)
