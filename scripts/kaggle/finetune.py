# LoRA fine-tune of an open-weight model with Unsloth + TRL, as notebook cells.
# One cell per "# %%" block. Runs on Kaggle (Accelerator "GPU T4 x2", Internet on;
# Unsloth uses one GPU) or on any rented CUDA machine (set DATA/PREV/OUT paths).
# Qwen3.5-9B needs ~22 GB for 16-bit LoRA: a T4 (16 GB) falls back to 4-bit QLoRA,
# which Unsloth advises against for Qwen3.5, so prefer a 24 GB+ GPU for the 9B.
# Inputs: a private dataset "neuralgtr-sft-jsonl" with train.jsonl / val.jsonl from
# `neuralgtr export-sft`, and (from session 2 on) the output of this notebook's
# previous version. See docs/models/fine-tuning.md.

# %% Settings
import glob
import json
import os
import subprocess
import time

# The base is a setting, not code: a bigger base (docs/models/fine-tuning.md#a-bigger-base) changes
# these, through the environment on a rented machine or here on Kaggle. Nothing below is tied
# to one model family (the loss mask reads the base's own chat template).
# Apache-2.0 (verified 2026-11-09); docs/models/data.md
BASE_MODEL = os.environ.get("NEURALGTR_BASE_MODEL", "Qwen/Qwen3.5-9B")
# Train on a modified copy of BASE_MODEL published only as GGUF: the "Rebuild the base"
# cell puts its weights into the official checkpoint (neuralgtr/training/gguf_base.py). v5 uses
# the HauhauCS build (Apache-2.0, docs/models/data.md); "" trains on BASE_MODEL.
BASE_GGUF = (
    os.environ.get(
        "NEURALGTR_BASE_GGUF",
        "https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive/resolve/main/"
        "Qwen3.5-9B-Uncensored-HauhauCS-Aggressive-BF16.gguf",
    )
    or None
)
# The id the fine-tune ships under; it must match `export-sft --model-id` (the identity rows).
MODEL_ID = os.environ.get("NEURALGTR_MODEL_ID", "gtr-1-9b-ft-chat")
# Kaggle paths by default; on a rented machine set these environment variables.
DATA = os.environ.get("NEURALGTR_DATA", "/kaggle/input/neuralgtr-sft-jsonl")
PREV = os.environ.get("NEURALGTR_PREV", "/kaggle/input/neuralgtr-finetune")  # previous output (absent on run 1)
OUT = os.environ.get("NEURALGTR_OUT", "/kaggle/working/run")


def _find_input(path):
    """Kaggle may mount inputs deeper (e.g. /kaggle/input/datasets/<owner>/<slug>); search by name."""
    if os.path.isdir(path) or not path.startswith("/kaggle/input/"):
        return path
    hits = glob.glob(f"/kaggle/input/**/{os.path.basename(path)}", recursive=True)
    return next((h for h in hits if os.path.isdir(h)), path)


DATA, PREV = _find_input(DATA), _find_input(PREV)
print("data:", DATA, "| previous output:", PREV if os.path.isdir(PREV) else "none")
# v8: 4,096 (v3-v6: 2,048), for long sources, documents and chats; the smoke test tries 8,192.
MAX_SEQ_LEN = int(os.environ.get("NEURALGTR_MAX_SEQ_LEN", 4096))
# v8: rank 32 (v3-v6: 16, Unsloth's Qwen3.5 recipe), for more skills in one adapter.
LORA_RANK = int(os.environ.get("NEURALGTR_LORA_RANK", 32))
EPOCHS = 1
# A sample is enough to teach format, identity and fewer refusals; None trains on
# everything (~295K, a day+ of GPU time). Smaller on a T4: Qwen3.5 trains there in
# float32 with slow fallback kernels (~45 s per 16-conversation step), so 10K takes
# ~8 hours (one session) and 20K ~16 hours (two sessions).
# v5 starts from a base that already chats well and doesn't refuse, so it needs far
# less: identity first, a refresher of each skill, and a little general chat (~3 h on a T4).
MAX_TRAIN = 4_500
MAX_TRAIN_T4 = 4_500  # v7: +500 so the bigger hard-grounded share doesn't squeeze out general chat
# Skill rows kept before the general sample fills the rest (None = all of them). The
# synthetic skills are a small share of the data, so a random sample would drop most.
# v6: identity capped at 400 (v5 used all ~985, a quarter of the sample, and the model then
# pulled itself into unrelated answers, e.g. "jailbreak OpenCode" -> "OpenAI's GTR-1").
# v7: hard grounded rows (similar names, gaps, comparisons; neuralgtr/synthetic/grounded_hard.py) get their own share,
# since v6 mixed up similar things in search answers (B28 vs B35) and filled gaps with guesses.
# v7 has 12 hard scenarios (conflicting dates, missing results, false premises, ...), so 900 rows
# gives each about 75.
# Next run: visual-answer rows (quizzes, flashcards, tables, charts, diagrams; neuralgtr/synthetic/visuals.py),
# since the served model answered "quiz me" with a plain list. Data without them keeps 0 here.
# v8 on: the export is the exact mix (configs/mixes/v8.yaml) and each row has a "kind" column,
# so every row is trained and these caps only apply to older data without that column.
SKILLS = {"identity": 400, "tool": 600, "offered": 600, "grounded": 400, "grounded_hard": 900, "visuals": 600,
          "code": 2500, "math": 1000}  # fmt: skip
MAX_VAL = 500  # eval cost grows with this
MAX_VAL_T4 = 200
# Names this training run. Checkpoints from the previous notebook version are resumed
# only when they belong to the same run; a new name starts a fresh run (new data).
RUN = "v8"
LR = 2e-4
HOURS = float(os.environ.get("NEURALGTR_HOURS", 11.0))  # stop and save before Kaggle's 12-hour limit
EXPORT_GGUF = True  # q4_k_m GGUF for llama.cpp at the end (adds ~30 min)

# %% Install (pin versions once a run works; record them in docs/models/fine-tuning.md)
# Qwen3.5 needs transformers v5; older versions can't load it.
subprocess.run("pip install -q -U unsloth unsloth_zoo 'transformers>=5'", shell=True, check=True)

# %% Rebuild the base: the official checkpoint with BASE_GGUF's weights put in (~15 min)
BASE_PATH = BASE_MODEL
if BASE_GGUF:
    import shutil  # noqa: E402
    import sys  # noqa: E402

    from huggingface_hub import snapshot_download  # noqa: E402

    try:
        from neuralgtr import gguf_base  # a rented machine with the repo
    except ImportError:  # Kaggle: gguf_base.py ships in the data dataset
        sys.path.insert(0, os.path.dirname(glob.glob(f"{DATA}/**/gguf_base.py", recursive=True)[0]))
        import gguf_base  # noqa: E402
    # Named like the base so Unsloth's GGUF file names match the rename in the export cell.
    BASE_PATH = f"/tmp/base/{BASE_MODEL.split('/')[-1]}"
    if not os.path.exists(f"{BASE_PATH}/rebuild.json"):
        official = snapshot_download(BASE_MODEL, local_dir="/tmp/official")
        gguf_base.rebuild(BASE_GGUF, official, BASE_PATH)  # reads the GGUF over HTTP, never stores it
        shutil.rmtree(official)
    print(subprocess.run(["df", "-h", "/tmp"], capture_output=True, text=True).stdout)

# %% Load the base model (16-bit, or 4-bit on small GPUs) and attach LoRA adapters
import torch  # noqa: E402
from unsloth import FastLanguageModel  # noqa: E402 - must be imported after installing, before transformers

# 16-bit LoRA when the GPU has room (Unsloth's advice for Qwen3.5); 4-bit QLoRA otherwise.
# Room scales with the base: about 2.4 GB per billion parameters in 16-bit (the 9B needs ~22 GB),
# about 0.8 GB in 4-bit. The parameter count comes from the Hub; 9B if it can't be read.
try:
    from huggingface_hub import HfApi  # noqa: E402

    PARAMS_B = HfApi().model_info(BASE_MODEL).safetensors.total / 1e9
except Exception:  # offline, or no safetensors metadata
    PARAMS_B = 9.0
GPU_GB = torch.cuda.get_device_properties(0).total_memory / 1e9
LOAD_16BIT = GPU_GB >= 2.4 * PARAMS_B
if GPU_GB < 0.8 * PARAMS_B + 4:
    raise SystemExit(f"a {PARAMS_B:.0f}B base doesn't fit on a {GPU_GB:.0f} GB GPU even in 4-bit: use a bigger GPU")
BF16 = torch.cuda.is_bf16_supported()  # T4: no bf16, so fp16
print(f"GPU {GPU_GB:.0f} GB -> {'16-bit LoRA' if LOAD_16BIT else '4-bit QLoRA (lower quality for Qwen3.5)'}")
model, tokenizer = FastLanguageModel.from_pretrained(
    BASE_PATH,
    max_seq_length=MAX_SEQ_LEN,
    load_in_4bit=not LOAD_16BIT,
    load_in_16bit=LOAD_16BIT,
)
model = FastLanguageModel.get_peft_model(
    model,
    r=LORA_RANK,
    lora_alpha=LORA_RANK,
    lora_dropout=0.0,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    use_gradient_checkpointing="unsloth",
    random_state=1337,
)

# %% Data: render each conversation with the base model's own chat template.
# v8 is a thinking model: replies with a verified reasoning trace start with
# "<think>\n...\n</think>\n\n" (A4, scripts/kaggle/traces.py), which the template keeps for the
# final reply; other replies get an empty "<think>\n\n</think>", so Think off still answers
# directly. Serve v8 with enable_thinking set by the app's Think toggle.
from datasets import load_dataset  # noqa: E402

# Accepts train.jsonl / val.jsonl or split, gzipped parts (train-00.jsonl.gz, ...), at any depth under DATA.
files = {k: sorted(glob.glob(f"{DATA}/**/{k}*.jsonl*", recursive=True)) for k in ("train", "val")}
print({k: [os.path.basename(f) for f in v] for k, v in files.items()})
ds = load_dataset("json", data_files=files)

if not LOAD_16BIT:
    MAX_TRAIN, MAX_VAL = MAX_TRAIN_T4, MAX_VAL_T4


def _kind(r):
    """Which skill a row teaches (see neuralgtr/training/data.py), or None for general chat."""
    if r.get("tool_messages"):
        return "tool" if '"tool_calls"' in r["tool_messages"] else "offered"
    first = r["messages"][0]["content"]
    if first.startswith("Web search results (retrieved"):
        # Hard rows (grounded_hard.py) always have a spec, comparison or "latest figures" page.
        hard = (": specifications and status\nURL:", ": comparison\nURL:", ": latest figures\nURL:")
        return "grounded_hard" if any(h in first for h in hard) else "grounded"
    if any("NeuralGTR" in m["content"] for m in r["messages"]):
        return "identity"
    reply = "\n".join(m["content"] for m in r["messages"] if m["role"] == "assistant")
    # Execution-verified code rows (coding.py) and checked math rows (mathgen.py).
    code_marks = ("**How it works:**", "\n\nFixed version:\n\n", "These tests cover the normal case",
                  "Same behaviour, cleaner code:", "CREATE TABLE customers (id INTEGER PRIMARY KEY")  # fmt: skip
    if any(k in reply or k in first for k in code_marks) or reply.startswith(
        ("```javascript\n", "This is a function `", "This is a class `")
    ):
        return "code"
    if reply.rstrip().endswith("**") and "\n\n**Answer: " in reply:
        return "math"
    # Replies the web chat draws as a quiz, deck, chart, diagram or (when asked for) a table.
    if any(k in reply for k in ("### Quiz: ", "### Flashcards: ", "```chart\n", "```mermaid\n")):
        return "visuals"
    if "table" in first.lower() and "\n| ---" in reply:
        return "visuals"
    return None


if "kind" in ds["train"].column_names:  # v8 on: the export is the mix; train on all of it
    MAX_TRAIN = None
    from collections import Counter  # noqa: E402

    print(f"training on all {len(ds['train']):,} conversations:", dict(Counter(ds["train"]["kind"])))
if MAX_TRAIN is not None:
    import random  # noqa: E402

    rng = random.Random(1337)
    groups = {}
    for i, r in enumerate(ds["train"]):
        groups.setdefault(_kind(r), []).append(i)
    keep = []
    for kind, cap in SKILLS.items():
        idx = groups.get(kind, [])
        keep += idx if cap is None or len(idx) <= cap else rng.sample(idx, cap)
    general = groups.get(None, [])
    n_skill = len(keep)
    keep += rng.sample(general, min(len(general), max(0, MAX_TRAIN - len(keep))))
    rng.shuffle(keep)
    ds["train"] = ds["train"].select(keep).flatten_indices()
    counts = {k: min(len(groups.get(k, [])), c or 10**9) for k, c in SKILLS.items()}
    print(f"training on {len(ds['train']):,} conversations; skills kept: {counts}")
    # Templated synthetic rows teach their templates as well as the skill
    # (docs/models/data.md#hygiene-dedup-and-decontamination).
    synthetic = n_skill / max(1, len(keep))
    print(
        f"synthetic share of the trained mix: {synthetic:.0%}"
        + (" (over 35%: see docs/models/data.md)" * (synthetic > 0.35))
    )
ds["val"] = ds["val"].shuffle(seed=1337).select(range(min(MAX_VAL, len(ds["val"]))))


def _render(r):
    # Tool-use rows (data v3+): render with the base model's own tool-call syntax.
    if r.get("tool_messages"):
        msgs, tools = json.loads(r["tool_messages"]), json.loads(r["tools"])
        return {"text": tokenizer.apply_chat_template(msgs, tools=tools, tokenize=False)}
    return {"text": tokenizer.apply_chat_template(r["messages"], tokenize=False)}


ds = ds.map(_render, num_proc=2)

# %% Train with a time limit; resume from the previous session's checkpoints
from transformers import TrainerCallback  # noqa: E402
from trl import SFTConfig, SFTTrainer  # noqa: E402


class TimeLimit(TrainerCallback):
    def __init__(self, hours):
        self.deadline = time.time() + hours * 3600

    def on_step_end(self, args, state, control, **kw):
        if time.time() > self.deadline:
            control.should_save = control.should_training_stop = True


def _run_name(path):
    try:
        with open(f"{path}/run.json") as f:
            return json.load(f).get("run")
    except OSError:
        return None


if os.path.isdir(f"{PREV}/run") and _run_name(f"{PREV}/run") == RUN:
    subprocess.run(f"mkdir -p {OUT} && cp -r {PREV}/run/. {OUT}/", shell=True, check=True)
elif os.path.isdir(f"{PREV}/run"):
    print(f"previous output is run {_run_name(f'{PREV}/run')!r}, not {RUN!r}: starting fresh")
os.makedirs(OUT, exist_ok=True)
with open(f"{OUT}/run.json", "w") as f:
    json.dump({"run": RUN, "base_model": BASE_MODEL, "base_gguf": BASE_GGUF, "model_id": MODEL_ID}, f)
resume = bool(glob.glob(f"{OUT}/checkpoint-*"))

trainer = SFTTrainer(
    model=model,
    processing_class=tokenizer,
    train_dataset=ds["train"],
    eval_dataset=ds["val"],
    callbacks=[TimeLimit(HOURS)],
    args=SFTConfig(
        output_dir=OUT,
        dataset_text_field="text",
        max_length=MAX_SEQ_LEN,
        per_device_train_batch_size=2,
        gradient_accumulation_steps=8,
        num_train_epochs=EPOCHS,
        learning_rate=LR,
        lr_scheduler_type="cosine",
        warmup_steps=0.03,  # a float < 1 is a ratio of total steps (transformers v5)
        optim="adamw_8bit",
        bf16=BF16,
        fp16=not BF16,
        logging_steps=10,
        eval_strategy="steps",
        eval_steps=200,
        save_steps=200,
        save_total_limit=2,
        seed=1337,
        report_to="none",
    ),
)
# Loss only on assistant replies, like `neuralgtr sft`. The turn markers come from the base's own
# chat template, so a base from another family (Llama, Gemma, Mistral, ...) needs no edit here.
from unsloth.chat_templates import train_on_responses_only  # noqa: E402


def turn_markers(render):
    """(instruction_part, response_part) for the chat template behind `render(messages, gen)`.

    ChatML (Qwen) keeps the markers every run so far used. Any other template: the user-turn
    header is what precedes both the first and the second user message, and the assistant
    header is what the generation prompt adds (or, with none, what sits between a question and
    its reply). Tested in tests/training/test_finetune_recipe.py.
    """
    one = [{"role": "user", "content": "QQ1"}]
    two = one + [{"role": "assistant", "content": "AA1"}, {"role": "user", "content": "QQ2"}]
    text = render(two, False)
    if "<|im_start|>" in text:
        return "<|im_start|>user\n", "<|im_start|>assistant\n"
    before_first = text[: text.index("QQ1")]
    before_second = text[text.index("AA1") + 3 : text.index("QQ2")]
    n = 0
    while n < min(len(before_first), len(before_second)) and before_first[-1 - n] == before_second[-1 - n]:
        n += 1
    instruction = before_second[len(before_second) - n :]
    for opening, closing in ("<>", "[]"):  # drop a cut-off tag at the front ("s>[INST]" from "<s>" and "</s>")
        first_open = instruction.find(opening)
        if closing in instruction and (first_open < 0 or instruction.index(closing) < first_open):
            instruction = instruction[instruction.index(closing) + 1 :]
    plain, prompt = render(one, False), render(one, True)
    response = prompt[len(plain) :] if prompt.startswith(plain) else ""
    if not response.strip():  # no generation prompt (Mistral): what sits between a question and its reply
        response = text[text.index("QQ1") + 3 : text.index("AA1")]
    if not instruction.strip() or not response.strip():
        raise ValueError(f"can't find the turn markers in this chat template: {text!r}")
    return instruction, response


INSTRUCTION_PART, RESPONSE_PART = turn_markers(
    lambda msgs, gen: tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=gen)
)
print("loss mask markers:", repr(INSTRUCTION_PART), repr(RESPONSE_PART))
trainer = train_on_responses_only(trainer, instruction_part=INSTRUCTION_PART, response_part=RESPONSE_PART)
result = trainer.train(resume_from_checkpoint=resume)
finished = trainer.state.global_step >= trainer.state.max_steps
print("finished" if finished else "time limit reached: run the next session to continue", result.metrics)

# %% Export (final session): LoRA adapters + GGUF, and merged weights when there is room
if finished:
    model.save_pretrained(f"{OUT}/{MODEL_ID}-lora")  # small; can be re-merged anywhere
    tokenizer.save_pretrained(f"{OUT}/{MODEL_ID}-lora")
    on_kaggle = OUT.startswith("/kaggle/")
    if not on_kaggle:  # a 9B merge is ~18 GB: too big next to the GGUF in Kaggle's 20 GB output
        model.save_pretrained_merged(f"{OUT}/{MODEL_ID}", tokenizer, save_method="merged_16bit")
    if EXPORT_GGUF:
        # Build in scratch space (the merge step is large), keep only the .gguf file.
        tmp = "/tmp/gguf"
        model.save_pretrained_gguf(tmp, tokenizer, quantization_method="q4_k_m")
        os.makedirs(f"{OUT}/{MODEL_ID}-gguf", exist_ok=True)
        for f in glob.glob(f"{tmp}*/**/*.gguf", recursive=True) + glob.glob(f"{tmp}*.gguf"):
            # Unsloth names files after the base (Qwen3.5-9B.Q4_K_M.gguf); ship them under our id.
            name = os.path.basename(f).replace(BASE_MODEL.split("/")[-1], MODEL_ID)
            subprocess.run(["cp", f, f"{OUT}/{MODEL_ID}-gguf/{name}"], check=True)
        print(subprocess.run(["ls", "-lh", f"{OUT}/{MODEL_ID}-gguf"], capture_output=True, text=True).stdout)
