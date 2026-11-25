# Preference stage after SFT: DPO on `neuralgtr export-preference` pairs, then (optional) GRPO
# with checked answers for Think. Notebook cells, one per "# %%" block, like finetune.py.
# Runs on any CUDA machine with room for the SFT'd model in 16-bit (24 GB+ for a 9B).
# Inputs: the merged 16-bit SFT model (finetune.py's {OUT}/{MODEL_ID}, made on a rented machine)
# and a dataset with train.jsonl / val.jsonl from `neuralgtr export-preference`.
# The pairs never reward a refusal (neuralgtr/synthetic/preference.py). docs/models/fine-tuning.md#preference-stage.

# %% Settings
import glob
import json
import os
import subprocess
import sys
import time

SFT_MODEL = os.environ.get("NEURALGTR_SFT_MODEL", "/workspace/run/gtr-1-9b-ft-chat")  # merged 16-bit SFT output
MODEL_ID = os.environ.get("NEURALGTR_MODEL_ID", "gtr-1-9b-ft-chat")
DATA = os.environ.get("NEURALGTR_PREF_DATA", "/workspace/data/preference")
OUT = os.environ.get("NEURALGTR_OUT", "/workspace/run-pref")
MAX_SEQ_LEN = int(os.environ.get("NEURALGTR_MAX_SEQ_LEN", 4096))
LORA_RANK = int(os.environ.get("NEURALGTR_LORA_RANK", 16))
BETA = float(os.environ.get("NEURALGTR_DPO_BETA", 0.1))  # how far the policy may move from the SFT model
LR = float(os.environ.get("NEURALGTR_DPO_LR", 5e-6))  # LoRA DPO; full-weight DPO uses ~5e-7
GRPO = os.environ.get("NEURALGTR_GRPO") == "1"  # RL with checked answers for Think, after DPO
HOURS = float(os.environ.get("NEURALGTR_HOURS", 11.0))
EXPORT_GGUF = True

# %% Install
subprocess.run("pip install -q -U unsloth unsloth_zoo 'transformers>=5' trl", shell=True, check=True)

# %% Load the SFT model and attach fresh LoRA adapters. With adapters off, the same weights are
# DPO's reference model, so the reference is the SFT model, not the untouched base.
import torch  # noqa: E402
from unsloth import FastLanguageModel  # noqa: E402

BF16 = torch.cuda.is_bf16_supported()
model, tokenizer = FastLanguageModel.from_pretrained(SFT_MODEL, max_seq_length=MAX_SEQ_LEN, load_in_16bit=True)
model = FastLanguageModel.get_peft_model(
    model,
    r=LORA_RANK,
    lora_alpha=LORA_RANK,
    lora_dropout=0.0,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    use_gradient_checkpointing="unsloth",
    random_state=1337,
)

# %% Data: TRL's conversational preference format, rendered with the model's own chat template.
from datasets import load_dataset  # noqa: E402

files = {k: sorted(glob.glob(f"{DATA}/**/{k}*.jsonl*", recursive=True)) for k in ("train", "val")}
ds = load_dataset("json", data_files=files)
print(ds, "\nkinds:", {k: sum(1 for x in ds["train"]["kind"] if x == k) for k in sorted(set(ds["train"]["kind"]))})


# Reasoning pairs carry <think> on purpose; every other pair is a non-thinking reply.
def _think_flag(row):
    return {"chat_template_kwargs": {"enable_thinking": row["kind"] == "reasoning"}}


# %% DPO
from transformers import TrainerCallback  # noqa: E402
from trl import DPOConfig, DPOTrainer  # noqa: E402


class TimeLimit(TrainerCallback):
    def __init__(self, hours):
        self.deadline = time.time() + hours * 3600

    def on_step_end(self, args, state, control, **kw):
        if time.time() > self.deadline:
            control.should_save = control.should_training_stop = True


os.makedirs(OUT, exist_ok=True)
with open(f"{OUT}/run.json", "w") as f:
    json.dump({"stage": "dpo", "sft_model": SFT_MODEL, "model_id": MODEL_ID, "beta": BETA, "lr": LR}, f)
trainer = DPOTrainer(
    model=model,
    ref_model=None,  # PEFT: the reference is the model with adapters disabled (the SFT weights)
    processing_class=tokenizer,
    train_dataset=ds["train"].remove_columns(
        [c for c in ds["train"].column_names if c not in ("prompt", "chosen", "rejected")]
    ),
    eval_dataset=ds["val"].remove_columns(
        [c for c in ds["val"].column_names if c not in ("prompt", "chosen", "rejected")]
    ),
    callbacks=[TimeLimit(HOURS)],
    args=DPOConfig(
        output_dir=OUT,
        beta=BETA,
        loss_type="sigmoid",
        max_length=MAX_SEQ_LEN,
        per_device_train_batch_size=1,
        gradient_accumulation_steps=16,
        num_train_epochs=1,
        learning_rate=LR,
        lr_scheduler_type="cosine",
        warmup_steps=0.05,
        optim="adamw_8bit",
        bf16=BF16,
        fp16=not BF16,
        logging_steps=10,
        eval_strategy="steps",
        eval_steps=100,
        save_steps=100,
        save_total_limit=2,
        seed=1337,
        report_to="none",
    ),
)
resume = bool(glob.glob(f"{OUT}/checkpoint-*"))
result = trainer.train(resume_from_checkpoint=resume)
# rewards/accuracies should climb well above 0.5 and rewards/margins stay positive on eval.
print(result.metrics, trainer.evaluate())

# %% GRPO (optional): sample several Think answers per problem, reward the checked ones.
if GRPO:
    from trl import GRPOConfig, GRPOTrainer  # noqa: E402

    try:
        from neuralgtr.synthetic.preference import format_reward, math_reward  # a machine with the repo
    except ImportError:
        sys.path.insert(0, os.path.dirname(glob.glob(f"{DATA}/**/preference.py", recursive=True)[0]))
        from preference import format_reward, math_reward  # noqa: E402

    rl = (
        ds["train"]
        .filter(lambda r: r["kind"] == "reasoning")
        .map(lambda r: {"prompt": r["prompt"], "answer": r["answer"]})
    )
    grpo = GRPOTrainer(
        model=model,
        processing_class=tokenizer,
        reward_funcs=[math_reward, format_reward],
        train_dataset=rl.select_columns(["prompt", "answer"]),
        callbacks=[TimeLimit(HOURS)],
        args=GRPOConfig(
            output_dir=f"{OUT}/grpo",
            num_generations=8,
            max_completion_length=1024,
            per_device_train_batch_size=8,
            gradient_accumulation_steps=2,
            learning_rate=1e-6,
            beta=0.04,  # KL to the reference keeps the rest of the model's behavior
            bf16=BF16,
            fp16=not BF16,
            logging_steps=5,
            save_steps=100,
            seed=1337,
            report_to="none",
        ),
    )
    grpo.train()

# %% Export: LoRA adapters, merged weights and GGUF. Then eval-chat + gate, like every fine-tune.
model.save_pretrained(f"{OUT}/{MODEL_ID}-dpo-lora")
tokenizer.save_pretrained(f"{OUT}/{MODEL_ID}-dpo-lora")
model.save_pretrained_merged(f"{OUT}/{MODEL_ID}", tokenizer, save_method="merged_16bit")
if EXPORT_GGUF:
    tmp = "/tmp/gguf-pref"
    model.save_pretrained_gguf(tmp, tokenizer, quantization_method="q4_k_m")
    os.makedirs(f"{OUT}/{MODEL_ID}-gguf", exist_ok=True)
    for f in glob.glob(f"{tmp}*/**/*.gguf", recursive=True) + glob.glob(f"{tmp}*.gguf"):
        subprocess.run(
            ["cp", f, f"{OUT}/{MODEL_ID}-gguf/{MODEL_ID}.{os.path.basename(f).split('.', 1)[-1]}"], check=True
        )
