# QLoRA fine-tune of an open-weight model on Kaggle's free GPU (Unsloth + TRL).
# One cell per "# %%" block. Notebook settings: Accelerator "GPU T4 x2" (Unsloth
# uses one GPU), Internet on. Inputs: a private dataset "neuralgtr-sft-jsonl"
# with train.jsonl / val.jsonl from `neuralgtr export-sft`, and (from session 2
# on) the output of this notebook's previous version. See docs/fine-tuning.md.

# %% Settings
import glob
import os
import subprocess
import time

BASE_MODEL = "Qwen/Qwen3-8B"  # owner decision: an Apache-2.0 base; check the model card/license first
MODEL_ID = "gtr-1-8b-ft-chat"  # owner decision: the id the fine-tune ships under
DATA = "/kaggle/input/neuralgtr-sft-jsonl"
PREV = "/kaggle/input/neuralgtr-finetune"  # previous version's output (absent on run 1)
OUT = "/kaggle/working/run"
MAX_SEQ_LEN = 2048
LORA_RANK = 32
EPOCHS = 1
LR = 2e-4
HOURS = 11.0  # stop and save before Kaggle's 12-hour limit
EXPORT_GGUF = False  # set True in the final session (adds ~30 min)

# %% Install (pin versions once a run works; record them in docs/fine-tuning.md)
subprocess.run("pip install -q -U unsloth", shell=True, check=True)

# %% Load the base model in 4-bit and attach LoRA adapters
from unsloth import FastLanguageModel  # noqa: E402 - must be imported after installing, before transformers

model, tokenizer = FastLanguageModel.from_pretrained(BASE_MODEL, max_seq_length=MAX_SEQ_LEN, load_in_4bit=True)
model = FastLanguageModel.get_peft_model(
    model,
    r=LORA_RANK,
    lora_alpha=LORA_RANK,
    lora_dropout=0.0,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    use_gradient_checkpointing="unsloth",
    random_state=1337,
)

# %% Data: render each conversation with the base model's own chat template
from datasets import load_dataset  # noqa: E402

ds = load_dataset("json", data_files={"train": f"{DATA}/train.jsonl", "val": f"{DATA}/val.jsonl"})
ds = ds.map(lambda r: {"text": tokenizer.apply_chat_template(r["messages"], tokenize=False)}, num_proc=2)

# %% Train with a time limit; resume from the previous session's checkpoints
from transformers import TrainerCallback  # noqa: E402
from trl import SFTConfig, SFTTrainer  # noqa: E402


class TimeLimit(TrainerCallback):
    def __init__(self, hours):
        self.deadline = time.time() + hours * 3600

    def on_step_end(self, args, state, control, **kw):
        if time.time() > self.deadline:
            control.should_save = control.should_training_stop = True


if os.path.isdir(f"{PREV}/run"):
    subprocess.run(f"mkdir -p {OUT} && cp -r {PREV}/run/. {OUT}/", shell=True, check=True)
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
        warmup_ratio=0.03,
        optim="adamw_8bit",
        fp16=True,  # T4 has no bf16
        logging_steps=10,
        eval_strategy="steps",
        eval_steps=200,
        save_steps=200,
        save_total_limit=2,
        seed=1337,
        report_to="none",
    ),
)
# Loss only on assistant replies, like `neuralgtr sft`. The markers match ChatML
# templates (Qwen); change them for a base with a different template.
from unsloth.chat_templates import train_on_responses_only  # noqa: E402

trainer = train_on_responses_only(
    trainer, instruction_part="<|im_start|>user\n", response_part="<|im_start|>assistant\n"
)
result = trainer.train(resume_from_checkpoint=resume)
finished = trainer.state.global_step >= trainer.state.max_steps
print("finished" if finished else "time limit reached: run the next session to continue", result.metrics)

# %% Export (final session): merged 16-bit weights + optional GGUF for llama.cpp
if finished:
    model.save_pretrained_merged(f"{OUT}/{MODEL_ID}", tokenizer, save_method="merged_16bit")
    if EXPORT_GGUF:
        model.save_pretrained_gguf(f"{OUT}/{MODEL_ID}-gguf", tokenizer, quantization_method="q4_k_m")
