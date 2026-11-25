"""Configuration dataclasses and YAML loading.

Every scale of NeuralGTR (5M, 100M, 500M, ...) is the same code driven by a
different YAML file in ``configs/``. Nothing about the architecture should be
hard-coded outside :class:`ModelConfig`.
"""

from __future__ import annotations

import dataclasses
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml


@dataclass
class ModelConfig:
    """Decoder-only transformer hyperparameters (Llama-style)."""

    vocab_size: int = 8192
    d_model: int = 256
    n_layers: int = 4
    n_heads: int = 8
    n_kv_heads: int = 4  # grouped-query attention; == n_heads means plain MHA
    ffn_hidden: int = 704  # SwiGLU inner width
    max_seq_len: int = 512
    rope_theta: float = 10000.0
    # Context extension (docs/models/scaling.md#longer-context): "none", "linear" (position
    # interpolation) or "yarn" (NTK-by-parts + attention temperature, as Llama 3, Qwen and
    # DeepSeek use). rope_factor = new context / the context the model was pretrained at.
    rope_scaling: str = "none"
    rope_factor: float = 1.0
    rope_original_max_seq_len: int = 0  # pretraining context; 0 = max_seq_len / rope_factor
    yarn_beta_fast: float = 32.0
    yarn_beta_slow: float = 1.0
    norm_eps: float = 1e-5
    dropout: float = 0.0
    tie_embeddings: bool = True

    def __post_init__(self) -> None:
        if self.rope_scaling not in ("none", "linear", "yarn"):
            raise ValueError("rope_scaling must be none, linear or yarn")
        if self.rope_factor < 1.0:
            raise ValueError("rope_factor must be >= 1")
        if self.rope_scaling == "none" and self.rope_factor != 1.0:
            raise ValueError("rope_factor needs rope_scaling linear or yarn")
        if self.d_model % self.n_heads != 0:
            raise ValueError("d_model must be divisible by n_heads")
        if self.n_heads % self.n_kv_heads != 0:
            raise ValueError("n_heads must be divisible by n_kv_heads")
        if (self.d_model // self.n_heads) % 2 != 0:
            raise ValueError("head_dim must be even for RoPE")

    @property
    def head_dim(self) -> int:
        return self.d_model // self.n_heads


@dataclass
class DataConfig:
    """Where training data comes from and where tokenized shards are written."""

    dataset: str = "HuggingFaceFW/fineweb-edu"
    dataset_config: str | None = "sample-10BT"
    split: str = "train"
    text_field: str = "text"
    out_dir: str = "data/fineweb-edu"
    train_tokens: int = 100_000_000
    val_tokens: int = 1_000_000
    tokenizer_train_docs: int = 50_000
    # Hygiene (neuralgtr/training/dedup.py, decontam.py): drop exact and near-duplicate documents
    # (none | exact | minhash), and documents that share a 13-gram with an eval or benchmark.
    dedup: str = "minhash"
    dedup_log2_bits: int = 30  # Bloom filter size for seen keys (2^30 bits = 128 MB)
    decontaminate: bool = True
    decontam_benchmarks: bool = True  # also the general benchmarks + HellaSwag (downloaded once)


@dataclass
class TrainConfig:
    """Optimizer, schedule and loop settings."""

    batch_size: int = 32  # sequences per micro-batch, per device
    grad_accum_steps: int = 1
    max_steps: int = 3000
    lr: float = 3e-3
    min_lr: float = 3e-4
    warmup_steps: int = 100
    weight_decay: float = 0.1
    beta1: float = 0.9
    beta2: float = 0.95
    grad_clip: float = 1.0
    eval_interval: int = 250
    eval_steps: int = 20
    log_interval: int = 10
    ckpt_interval: int = 500
    bench_interval: int = 0  # pretraining: run HellaSwag every N steps (0 = off)
    bench_examples: int = 500  # examples per in-training benchmark
    keep_ckpts: int = 0  # extra step_XXXXXXX.pt snapshots to keep besides latest.pt
    sync_cmd: str | None = None  # shell command run after each save; see neuralgtr/modeling/checkpointing.py
    out_dir: str = "checkpoints/gtr-1-nano"
    dtype: str = "auto"  # auto | float32 | bfloat16 | float16
    compile: bool = False
    seed: int = 1337
    device: str = "auto"  # auto | cuda | mps | cpu


@dataclass
class SFTSource:
    """An extra chat dataset mixed into SFT (``sft.extra`` in the YAML).

    Unlike the primary dataset, which is read in order up to ``max_examples``,
    an extra source is scanned in full and ``max_examples`` conversations are
    sampled (seeded) from the ones that pass its filters, so a clustered
    dataset still yields a representative mix.
    """

    dataset: str
    config: str | None = None
    split: str = "train"
    messages_field: str = "messages"
    max_examples: int = 20_000
    min_reply_chars: int = 0  # keep only if the longest assistant reply is at least this long
    min_user_turns: int = 1
    drop_code: bool = False  # drop conversations with code blocks (keeps the mix conversational)
    # Drop short persona system prompts ("You are a helpful assistant.") so the
    # behavior is learned as the default; long ones (characters, tasks) stay.
    strip_short_system: bool = False


@dataclass
class SFTConfig:
    """Chat fine-tuning stage."""

    dataset: str = "HuggingFaceTB/smoltalk"
    dataset_config: str | None = "everyday-conversations"
    split: str = "train"
    messages_field: str = "messages"
    max_examples: int = 20_000
    # False: read the dataset in order up to max_examples. True: scan all of it and
    # sample max_examples (seeded), so a dataset ordered by subset stays mixed.
    sample_primary: bool = False
    drop_refusals: bool = True
    drop_foreign_identity: bool = True
    identity_examples: int = 300  # synthetic "who are you?" conversations (neuralgtr/synthetic/identity.py)
    # Set for a fine-tune of an open-weight model (e.g. "Qwen3.5-9B"): identity answers
    # stay GTR by NeuralGTR but never claim "from scratch", and target the base's own name.
    identity_base_model: str | None = None
    # Synthetic skill examples (see neuralgtr/synthetic/tooluse.py, grounded.py and visuals.py):
    tool_examples: int = 0  # call a Python tool for exact calculations
    tool_offered_examples: int = 0  # tool offered, but the right reply needs no call (code, chat)
    grounded_examples: int = 0  # answer from web search results and cite them as [n]
    grounded_hard_examples: int = 0  # 17 hard grounding scenarios: stick to the sources (grounded_hard.py)
    visual_examples: int = 0  # quizzes, flashcards, tables, charts, diagrams the web chat draws (visuals.py)
    choice_examples: int = 0  # ```choices questions the chat draws as buttons (choices.py; ~80 unique)
    code_examples: int = 0  # execution-verified coding rows: write, fix, tests, refactor, SQL, JS (coding.py)
    math_examples: int = 0  # worked math and reasoning problems, each answer checked twice (mathgen.py)
    # v8 rows (docs/models/model-versions.md#v8-plan-one-big-run). The ones marked "app" are built with the
    # web app's own prompt code (app_prompts.py) and need Node + web/node_modules; without them they're skipped.
    agentic_examples: int = 0  # multi-step run_python: analysis, recovering from errors, tests (agentic.py)
    structured_examples: int = 0  # JSON/YAML/CSV to a schema, tables, checked regexes, exact formats (structured.py)
    document_examples: int = 0  # questions over long attached documents (structured.py)
    grounded_long_examples: int = 0  # app: five long, noisy sources with decoy figures (grounded_long.py)
    grounded_period_examples: int = 0  # app: the asked year or month among older sources (grounded_long.py)
    research_examples: int = 0  # app: deep research reports in researchMessage's format (grounded_long.py)
    links_examples: int = 0  # app: linked pages, including unreadable ones (grounded_long.py)
    app_context_examples: int = 0  # app: date, memory, canvas, project, group, summary prompts (appctx.py)
    # app: NeuralGTR Code's agent with its real system prompt and tools: file edits, commands, plans (codeagent.py)
    code_agent_examples: int = 0
    # app: the chat's own tools with their real specs: web search, memory, computer access (apptools.py)
    app_tool_examples: int = 0
    helper_examples: int = 0  # app: titles, summaries, memory ops, search plans, queries, keys, edits (helpers.py)
    list_examples: int = 0  # long lists with distinct items that end; finite lists (behaviour.py)
    about_examples: int = 0  # purpose, abilities, limits, "why NeuralGTR" with true claims only (behaviour.py)
    balanced_examples: int = 0  # contested questions: the main positions at similar length (behaviour.py)
    language_examples: int = 0  # computed questions and chat in other languages (behaviour.py)
    long_chat_examples: int = 0  # 8+ turn chats with follow-ups that refer back (behaviour.py)
    # app: put the app's real system prompt (date and place, visuals block) on this share of the rows
    # that have none (not tool or helper rows; appctx.with_app_system).
    app_system_share: float = 0.0
    # Checked reasoning traces (traces.py, `neuralgtr traces check`): <think> replies for Think mode.
    traces_file: str | None = None
    extra: list[SFTSource] = field(default_factory=list)  # more datasets in the mix; see SFTSource
    # Hygiene: exact copies are dropped everywhere; with "minhash", near-copies among the
    # downloaded conversations too (synthetic ones share templates on purpose).
    dedup: str = "minhash"
    # Drop conversations that overlap an eval (decontam.py): our own suites, the frozen
    # real-search set if present, and with decontam_benchmarks the general benchmarks.
    decontaminate: bool = True
    decontam_benchmarks: bool = True
    real_eval_set: str | None = "data/evals/real-search-v1.jsonl"
    # Warn when templated synthetic conversations are more than this share of the mix.
    max_synthetic_share: float = 0.35
    batch_size: int = 16
    max_steps: int = 1000
    lr: float = 3e-4
    min_lr: float = 3e-5
    warmup_steps: int = 50
    out_dir: str = "checkpoints/gtr-1-nano-chat"


@dataclass
class Config:
    name: str = "gtr-1-nano"
    tokenizer_path: str = "tokenizers/gtr-1-nano/tokenizer.json"
    model: ModelConfig = field(default_factory=ModelConfig)
    data: DataConfig = field(default_factory=DataConfig)
    train: TrainConfig = field(default_factory=TrainConfig)
    sft: SFTConfig = field(default_factory=SFTConfig)

    def to_dict(self) -> dict[str, Any]:
        return dataclasses.asdict(self)


def _build(cls: type, values: dict[str, Any] | None) -> Any:
    values = values or {}
    known = {f.name for f in dataclasses.fields(cls)}
    unknown = set(values) - known
    if unknown:
        raise ValueError(f"Unknown {cls.__name__} keys: {sorted(unknown)}")
    return cls(**values)


def config_from_dict(d: dict[str, Any]) -> Config:
    d = dict(d)
    sections = {
        "model": ModelConfig,
        "data": DataConfig,
        "train": TrainConfig,
        "sft": SFTConfig,
    }
    sft = dict(d.pop("sft", None) or {})
    sft["extra"] = [_build(SFTSource, x) for x in sft.get("extra") or []]
    d["sft"] = sft
    kwargs: dict[str, Any] = {k: _build(cls, d.pop(k, None)) for k, cls in sections.items()}
    top_known = {"name", "tokenizer_path"}
    unknown = set(d) - top_known
    if unknown:
        raise ValueError(f"Unknown top-level config keys: {sorted(unknown)}")
    return Config(**d, **kwargs)


def load_mix(sft: SFTConfig, path: str | Path) -> SFTConfig:
    """``sft`` with the overrides in a mix file (``configs/mixes/*.yaml``: SFTConfig keys)."""
    with open(path) as f:
        d = dict(yaml.safe_load(f) or {})
    if "extra" in d:
        d["extra"] = [_build(SFTSource, x) for x in d["extra"] or []]
    unknown = set(d) - {f.name for f in dataclasses.fields(SFTConfig)}
    if unknown:
        raise ValueError(f"Unknown sft keys in {path}: {sorted(unknown)}")
    return dataclasses.replace(sft, **d)


def load_config(path: str | Path) -> Config:
    with open(path) as f:
        return config_from_dict(yaml.safe_load(f) or {})
