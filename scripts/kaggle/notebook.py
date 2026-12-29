# NeuralGTR on Kaggle: one cell per "# %%" block. Paste into a Kaggle notebook
# with Accelerator = "GPU T4 x2", Internet = on, Persistence = off.
# Inputs: your private dataset "neuralgtr-mini" and (from session 2 on) the
# output of this notebook's previous version. See docs/compute/kaggle.md.

# %% Settings
import os
import shutil
import subprocess

STAGE = "pretrain"  # "pretrain" until model.pt exists, then "sft"
HOURS = 11.0  # Kaggle stops sessions at 12 h; leave time to save outputs
DATA = "/kaggle/input/neuralgtr-mini"
PREV = "/kaggle/input/neuralgtr-mini-train"  # previous version's output (absent on run 1)

# %% Install code + dependencies
os.chdir("/kaggle/working")
subprocess.run(f"mkdir -p neuralgtr && tar -xzf {DATA}/code.tar.gz -C neuralgtr", shell=True, check=True)
os.chdir("neuralgtr")
subprocess.run("pip install -q uv && uv pip install --system -q -e .", shell=True, check=True)

# %% Link data (read-only inputs) and restore checkpoints from the last session
os.makedirs("data", exist_ok=True)
os.makedirs("tokenizers", exist_ok=True)
for src, dst in [
    (f"{DATA}/data", "data/gtr-1-32k"),
    (f"{DATA}/data-sft", "data/gtr-1-32k-sft"),
    (f"{DATA}/tokenizer", "tokenizers/gtr-1-32k"),
]:
    if not os.path.exists(dst):
        os.symlink(src, dst)
if os.path.isdir(f"{PREV}/neuralgtr/checkpoints"):
    shutil.copytree(f"{PREV}/neuralgtr/checkpoints", "checkpoints", dirs_exist_ok=True)
    print("restored:", subprocess.run("ls -R checkpoints", shell=True, capture_output=True, text=True).stdout)

# %% Train (resumes automatically; stops cleanly before the time limit)
cmd = "train" if STAGE == "pretrain" else "sft"
subprocess.run(
    f"torchrun --nproc_per_node 2 -m neuralgtr.cli {cmd} --config configs/gtr-1-mini-kaggle.yaml "
    f"--resume --max-hours {HOURS}",
    shell=True,
    check=True,
)

# %% Keep only checkpoints in the output (code is re-extracted next session)
for p in os.listdir("."):
    if p != "checkpoints":
        shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p)
