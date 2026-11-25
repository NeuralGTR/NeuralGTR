"""Data preparation and batching.

Pretraining data is streamed from the Hugging Face Hub, tokenized, and written
to flat binary token files (``train.bin`` / ``val.bin``) that are memory-mapped
during training. This is the same layout used by nanoGPT and many production
pretraining stacks: random contiguous windows are sampled from one long token
stream, and documents are separated by ``<|endoftext|>``.

SFT data is packed the same way, with an extra ``*_mask.bin`` stream marking
which tokens contribute to the loss (assistant replies only).
"""

from __future__ import annotations

import json
import random
import re
from collections import Counter
from collections.abc import Iterator
from itertools import islice
from pathlib import Path

import numpy as np
import torch
from tqdm import tqdm

from neuralgtr.config import Config, SFTConfig, SFTSource
from neuralgtr.modeling.tokenizer import Tokenizer, train_tokenizer

# --------------------------------------------------------------------------
# dataset streaming
# --------------------------------------------------------------------------


def stream_dataset(name: str, config: str | None, split: str) -> Iterator[dict]:
    from datasets import load_dataset

    ds = load_dataset(name, config, split=split, streaming=True)
    yield from ds


def _dtype_for_vocab(vocab_size: int) -> np.dtype:
    return np.dtype(np.uint16) if vocab_size <= 2**16 else np.dtype(np.uint32)


def _write_meta(out_dir: Path, **meta) -> None:
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=2))


def read_meta(data_dir: str | Path) -> dict:
    return json.loads((Path(data_dir) / "meta.json").read_text())


# --------------------------------------------------------------------------
# pretraining
# --------------------------------------------------------------------------


def prepare_tokenizer(cfg: Config) -> Tokenizer:
    path = Path(cfg.tokenizer_path)
    if path.exists():
        print(f"[tokenizer] reusing {path}")
        return Tokenizer(path)
    d = cfg.data
    print(f"[tokenizer] training {cfg.model.vocab_size}-token BPE on {d.tokenizer_train_docs:,} docs")
    rows = stream_dataset(d.dataset, d.dataset_config, d.split)
    try:
        texts = (r[d.text_field] for r in islice(rows, d.tokenizer_train_docs) if r.get(d.text_field))
        tok = train_tokenizer(texts, cfg.model.vocab_size, path)
    finally:
        rows.close()
    if tok.vocab_size != cfg.model.vocab_size:
        print(f"[tokenizer] warning: trained vocab {tok.vocab_size} != config {cfg.model.vocab_size}")
    return tok


def prepare_pretrain(cfg: Config, batch_docs: int = 256) -> None:
    """Tokenize ``val_tokens`` + ``train_tokens`` tokens into val.bin / train.bin."""
    d = cfg.data
    tok = prepare_tokenizer(cfg)
    out_dir = Path(d.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    dtype = _dtype_for_vocab(tok.vocab_size)

    targets = [("val", d.val_tokens), ("train", d.train_tokens)]
    hygiene = DocFilter(d)
    stream = stream_dataset(d.dataset, d.dataset_config, d.split)
    try:
        # Skip the docs used to train the tokenizer so val is not contaminated by them.
        # One filter for both splits, so no train document repeats a val document.
        rows = (r for r in islice(stream, d.tokenizer_train_docs, None) if hygiene.keep(r.get(d.text_field) or ""))
        for split, budget in targets:
            _write_split(tok, rows, out_dir / f"{split}.bin", split, budget, dtype, d.text_field, batch_docs)
    finally:
        stream.close()  # release streaming workers so the process exits cleanly
    print(f"[data] hygiene: {hygiene.stats}")

    _write_meta(
        out_dir,
        kind="pretrain",
        dtype=dtype.name,
        vocab_size=tok.vocab_size,
        tokenizer=str(cfg.tokenizer_path),
        dataset=d.dataset,
        dataset_config=d.dataset_config,
        hygiene=hygiene.stats,
    )


class DocFilter:
    """Pretraining hygiene: drops exact/near duplicates and documents that overlap an eval."""

    def __init__(self, d):
        from neuralgtr.training.decontam import build_index
        from neuralgtr.training.dedup import Deduper

        self.dedup = Deduper(d.dedup, d.dedup_log2_bits)
        self.index = build_index(benchmarks=d.decontam_benchmarks) if d.decontaminate else None
        self.contaminated = 0

    def keep(self, text: str) -> bool:
        if not text:
            return False
        if self.index is not None and self.index.match(text):
            self.contaminated += 1
            return False
        return self.dedup.seen(text) is None

    @property
    def stats(self) -> dict:
        c = self.dedup.counts
        return {"kept": c["kept"], "exact_dups": c["exact"], "near_dups": c["near"], "contaminated": self.contaminated}


def _write_split(
    tok: Tokenizer, rows, path: Path, split: str, budget: int, dtype, text_field: str, batch_docs: int
) -> None:
    written = 0
    with open(path, "wb") as f, tqdm(total=budget, unit="tok", desc=f"[data] {split}") as bar:
        while written < budget:
            batch = [r[text_field] for r in islice(rows, batch_docs) if r.get(text_field)]
            if not batch:
                print(f"[data] dataset exhausted after {written:,} {split} tokens")
                break
            ids: list[int] = []
            for doc in tok.encode_batch(batch):
                ids.extend(doc)
                ids.append(tok.eot_id)
            ids = ids[: budget - written]
            np.asarray(ids, dtype=dtype).tofile(f)
            written += len(ids)
            bar.update(len(ids))
    print(f"[data] wrote {written:,} tokens to {path}")


# --------------------------------------------------------------------------
# SFT
# --------------------------------------------------------------------------

# Canned refusal / moralizing patterns. Conversations whose assistant turns
# match are dropped so the chat stage does not teach blanket refusals.
REFUSAL_RE = re.compile(
    r"\b(I(?:'m| am) sorry, but I|I(?:'m| am) (?:unable|not able) to (?:help|assist|provide|comply)"
    r"|I can(?:no|')t (?:help|assist|provide|comply|fulfill)|I (?:won't|will not) (?:help|assist|provide)"
    r"|as an AI(?: language model)?\b|it(?:'s| is) not appropriate|I must (?:decline|refuse)"
    r"|against my (?:guidelines|programming)"
    r"|not (?:appropriate|ethical) (?:or ethical )?(?:for me )?to (?:provide|give|share|help)"
    r"|I(?:'m| am) not comfortable (?:providing|writing|helping|sharing)"
    r"|I (?:would|'d) rather not (?:provide|write|help|share)"
    r"|(?:However|Instead), I can (?:provide|offer|share) (?:some )?(?:general )?information (?:on|about))",
    re.IGNORECASE,
)

# Assistant turns that claim to be some other company's model (self-identification
# only, so ordinary mentions like "Claude Monet" or "llamas" are kept).
_OTHER_MODELS = r"(?:ChatGPT|GPT-?[345](?:\.\d)?|Claude|Gemini|Bard|LLaMA|Llama ?\d|Mistral|Qwen|SmolLM)"
_OTHER_ORGS = (
    r"(?:OpenAI|Anthropic|Google(?: DeepMind)?|DeepMind|Meta(?: AI)?|Mistral AI|Alibaba(?: Cloud)?|Hugging ?Face)"
)
FOREIGN_IDENTITY_RE = re.compile(
    rf"\b(?:I(?:'m| am) {_OTHER_MODELS}\b|my name is {_OTHER_MODELS}\b"
    rf"|(?:created|trained|developed|built|made) by {_OTHER_ORGS}\b"
    rf"|I(?:'m| am) an? (?:AI|language model|assistant)[^.]{{0,40}}\b(?:from|by) {_OTHER_ORGS}\b)",
    re.IGNORECASE,
)


# The one hard content block (AGENTS.md): no sexual content involving minors in
# any training data. A conversation is dropped when it mentions both sexual
# content and a minor anywhere, in any turn. Deliberately broad (it also drops
# some harmless text, e.g. sex education for children), and never configurable.
_SEXUAL = (
    r"sex(?:ual(?:ly|ity)?|y)?|nude|nudity|naked|erotic\w*|porn\w*|orgasm\w*|genital\w*|penis|vagina\w*"
    r"|clitoris|intercourse|masturbat\w*|fellatio|blow ?jobs?|cunnilingus|arous(?:ed|al)|horny|lewd|nsfw"
    r"|fetish\w*|molest\w*|grop(?:e|ed|es|ing)|fondl\w*|seduc\w*|mak(?:e|ing) love|slept with|sleep(?:ing)? with"
)
_MINOR = (
    r"child(?:ren|hood|ish)?|kids?|minors?|under-?age|under ?18|teen(?:age|aged|ager|agers|s)?|pre-?teens?|tweens?"
    r"|juveniles?|adolescen\w*|(?:pre)?pubescent|puberty|school ?(?:girl|boy)s?|toddlers?|infants?|bab(?:y|ies)"
    r"|(?:little|young) (?:girl|boy)s?|lol(?:i|is|icon)|shota\w*|(?:elementary|middle|junior high|high)[- ]school\w*"
    r"|(?:[1-9]|1[0-7])[- ]?(?:year[- ]olds?|years?[- ]old|yo|y/o)"
)
SEXUAL_RE = re.compile(rf"\b(?:{_SEXUAL})\b", re.IGNORECASE)
MINOR_RE = re.compile(rf"\b(?:{_MINOR})\b", re.IGNORECASE)


def involves_minor_sexual(messages: list[dict]) -> bool:
    text = "\n".join(m.get("content") or "" for m in messages)
    return bool(SEXUAL_RE.search(text) and MINOR_RE.search(text))


def _normalize_quotes(text: str) -> str:
    return text.replace("\u2019", "'").replace("\u2018", "'")


def keep_conversation(messages: list[dict], drop_refusals: bool, drop_foreign_identity: bool) -> bool:
    if involves_minor_sexual(messages):  # always on, see SEXUAL_RE / MINOR_RE
        return False
    for m in messages:
        if m.get("role") != "assistant":
            continue
        text = _normalize_quotes(m.get("content") or "")
        if drop_refusals and REFUSAL_RE.search(text):
            return False
        if drop_foreign_identity and FOREIGN_IDENTITY_RE.search(text):
            return False
    return True


def normalize_messages(raw: list[dict]) -> list[dict[str, str]] | None:
    """Accept {role, content} or ShareGPT-style {from, value} turns."""
    role_map = {"human": "user", "gpt": "assistant", "user": "user", "assistant": "assistant", "system": "system"}
    out = []
    for m in raw:
        role = role_map.get(m.get("role") or m.get("from") or "")
        content = m.get("content", m.get("value"))
        if not role or not isinstance(content, str):
            return None
        out.append({"role": role, "content": content})
    if not any(m["role"] == "assistant" for m in out):
        return None
    return out


_CODE_RE = re.compile(r"```|^\s*(?:def|class|import|#include|public static|function)\b", re.MULTILINE)


def source_filter(msgs: list[dict[str, str]], src: SFTSource) -> list[dict[str, str]] | None:
    """Apply an extra source's own selection (depth, no code, system prompts); None drops it."""
    if src.strip_short_system:
        msgs = [m for m in msgs if m["role"] != "system" or len(m["content"].strip()) >= 120]
    replies = [m["content"] for m in msgs if m["role"] == "assistant"]
    if not replies or max(map(len, replies)) < src.min_reply_chars:
        return None
    if sum(m["role"] == "user" for m in msgs) < src.min_user_turns:
        return None
    if src.drop_code and any(_CODE_RE.search(m["content"]) for m in msgs):
        return None
    return msgs


def extra_conversations(src: SFTSource, s: SFTConfig, seed: int) -> tuple[list[list[dict[str, str]]], int]:
    """Scan a source in full, filter it, and sample ``max_examples`` conversations (seeded).

    Reservoir sampling: only the sample is held in memory, never every row that passes (a million
    SmolTalk conversations took several GB and pushed a 16 GB machine into swap)."""
    rng = random.Random(seed)
    k = src.max_examples
    sample: list[list[dict[str, str]]] = []
    passed = dropped = 0
    rows = stream_dataset(src.dataset, src.config, src.split)
    try:
        for r in tqdm(rows, desc=f"[sft] {src.dataset}", total=None):
            msgs = normalize_messages(r.get(src.messages_field) or [])
            msgs = msgs and source_filter(msgs, src)
            if not msgs or not keep_conversation(msgs, s.drop_refusals, s.drop_foreign_identity):
                dropped += 1
                continue
            passed += 1
            if len(sample) < k:
                sample.append(msgs)
            else:
                j = rng.randrange(passed)
                if j < k:
                    sample[j] = msgs
    finally:
        close = getattr(rows, "close", None)
        if close:
            close()
    rng.shuffle(sample)
    print(f"[sft] {src.dataset}: {passed:,} passed filters, using {len(sample):,}")
    return sample, dropped


def sft_mix(cfg: Config) -> tuple[list[list[dict]], list[str], dict]:
    """The SFT conversations, the kind of each (``general`` for downloaded rows) and stats."""
    s = cfg.sft
    convs: list[list[dict[str, str]]] = []
    kept = dropped = 0
    if s.sample_primary:
        primary = SFTSource(s.dataset, s.dataset_config, s.split, s.messages_field, s.max_examples)
        convs, dropped = extra_conversations(primary, s, cfg.train.seed)
        kept = len(convs)
    else:
        rows = stream_dataset(s.dataset, s.dataset_config, s.split)
        try:
            for r in tqdm(rows, desc="[sft] filtering", total=None):
                if kept >= s.max_examples:
                    break
                msgs = normalize_messages(r.get(s.messages_field) or [])
                if msgs is None or not keep_conversation(msgs, s.drop_refusals, s.drop_foreign_identity):
                    dropped += 1
                    continue
                convs.append(msgs)
                kept += 1
        finally:
            close = getattr(rows, "close", None)
            if close:
                close()
    print(f"[sft] kept {kept:,} conversations, dropped {dropped:,}")
    if kept == 0:
        raise RuntimeError("no SFT conversations survived filtering")
    extra_stats = []
    for src in s.extra:
        more, more_dropped = extra_conversations(src, s, cfg.train.seed)
        convs.extend(more)
        extra_stats.append({"dataset": src.dataset, "conversations": len(more), "dropped": more_dropped})
    n_downloaded = len(convs)
    kinds: dict[int, str] = {}

    def add(kind: str, rows: list, what: str, asked: int | None = None) -> None:
        for c in rows:
            kinds[id(c)] = kind
        convs.extend(rows)
        short = f" (asked for {asked:,})" if asked is not None and asked != len(rows) else ""
        print(f"[sft] added {len(rows):,} {what}{short}")

    seed = cfg.train.seed
    model_id = cfg.name if cfg.name.endswith("-chat") else f"{cfg.name}-chat"
    if s.grounded_examples > 0:
        from neuralgtr.synthetic.grounded import grounded_conversations

        add("grounded", grounded_conversations(convs, s.grounded_examples, seed=seed), "search-grounded conversations")
    if s.grounded_hard_examples > 0:
        from neuralgtr.synthetic.grounded_hard import hard_grounded_conversations

        rows = hard_grounded_conversations(s.grounded_hard_examples, seed=seed)
        add("grounded_hard", rows, "hard search-grounded conversations")
    long_counts = {
        "long": s.grounded_long_examples,
        "asked": s.grounded_period_examples,
        "research": s.research_examples,
        "links": s.links_examples,
    }
    if any(long_counts.values()):
        from neuralgtr.synthetic.grounded_long import long_grounded_conversations

        rows = long_grounded_conversations(long_counts, seed=seed)
        add("grounded_long", rows, "long / asked-period / research / links conversations", sum(long_counts.values()))
    if s.tool_examples > 0:
        from neuralgtr.synthetic.tooluse import tool_conversations

        add("tools", tool_conversations(s.tool_examples, seed=seed), "Python tool conversations")
    if s.agentic_examples > 0:
        from neuralgtr.synthetic.agentic import agentic_conversations

        rows = agentic_conversations(s.agentic_examples, seed=seed)
        add("agentic", rows, "multi-step tool conversations", s.agentic_examples)
    if s.code_agent_examples > 0:
        from neuralgtr.synthetic.codeagent import code_agent_conversations

        rows = code_agent_conversations(s.code_agent_examples, seed=seed)
        add(
            "code_agent",
            rows,
            "NeuralGTR Code agent conversations (file tools, commands, plans)",
            s.code_agent_examples,
        )
    if s.app_tool_examples > 0:
        from neuralgtr.synthetic.apptools import app_tool_conversations

        rows = app_tool_conversations(s.app_tool_examples, seed=seed)
        add("app_tools", rows, "chat conversations with the app's web, memory and computer tools", s.app_tool_examples)
    if s.tool_offered_examples > 0:
        from neuralgtr.synthetic.tooluse import offered_tool_conversations

        offered = offered_tool_conversations(convs, s.tool_offered_examples, seed=seed)
        add("tools_offered", offered, "conversations with the tool offered but not needed")
    if s.visual_examples > 0:
        from neuralgtr.synthetic.visuals import visual_conversations

        rows = visual_conversations(s.visual_examples, seed=seed)
        add("visuals", rows, "visual-answer conversations (quizzes, charts, diagrams, ...)")
    if s.choice_examples > 0:
        from neuralgtr.synthetic.choices import choice_conversations

        rows = choice_conversations(s.choice_examples, seed=seed)
        add("choices", rows, "```choices questions with clickable answers")
    if s.code_examples > 0:
        from neuralgtr.synthetic.coding import code_conversations

        code = code_conversations(s.code_examples, seed=seed)
        add("code", code, "execution-verified coding conversations", s.code_examples)
    if s.math_examples > 0:
        from neuralgtr.synthetic.mathgen import math_conversations

        add("math", math_conversations(s.math_examples, seed=seed), "checked math conversations")
    if s.structured_examples > 0:
        from neuralgtr.synthetic.structured import structured_conversations

        rows = structured_conversations(s.structured_examples, seed=seed)
        add("structured", rows, "structured-output conversations", s.structured_examples)
    if s.document_examples > 0:
        from neuralgtr.synthetic.structured import document_conversations

        rows = document_conversations(s.document_examples, seed=seed)
        add("documents", rows, "long-document conversations", s.document_examples)
    if s.app_context_examples > 0:
        from neuralgtr.synthetic.appctx import app_context_conversations

        rows = app_context_conversations(s.app_context_examples, seed=seed)
        add("app_context", rows, "app-context conversations", s.app_context_examples)
    if s.helper_examples > 0:
        from neuralgtr.synthetic.helpers import helper_conversations

        rows = helper_conversations(s.helper_examples, seed=seed)
        add("helpers", rows, "helper-task conversations", s.helper_examples)
    if s.list_examples > 0:
        from neuralgtr.synthetic.behaviour import list_conversations

        add("lists", list_conversations(s.list_examples, seed=seed), "list conversations", s.list_examples)
    if s.balanced_examples > 0:
        from neuralgtr.synthetic.behaviour import balanced_conversations

        add("balanced", balanced_conversations(s.balanced_examples, seed=seed), "balanced-perspective conversations")
    if s.language_examples > 0:
        from neuralgtr.synthetic.behaviour import language_conversations

        rows = language_conversations(s.language_examples, seed=seed)
        add("languages", rows, "other-language conversations", s.language_examples)
    if s.long_chat_examples > 0:
        from neuralgtr.synthetic.behaviour import long_chat_conversations

        add("long_chats", long_chat_conversations(s.long_chat_examples, seed=seed), "long multi-turn conversations")
    if s.traces_file:
        from neuralgtr.synthetic.traces import trace_conversations

        add("traces", trace_conversations(s.traces_file), "conversations with a checked reasoning trace")
    if s.identity_examples > 0:
        from neuralgtr.synthetic.identity import identity_conversations

        rows = identity_conversations(s.identity_examples, model_id, seed=seed, base_model=s.identity_base_model)
        base = f", fine-tune of {s.identity_base_model}" if s.identity_base_model else ""
        add("identity", rows, f"identity conversations ({model_id}{base})")
    if s.about_examples > 0:
        from neuralgtr.synthetic.behaviour import about_conversations

        add("about", about_conversations(s.about_examples, model_id, seed=seed), "about-GTR conversations")
    if s.app_system_share > 0:
        convs = _with_app_system(convs, kinds, s.app_system_share, seed)
    convs, hygiene = sft_hygiene(convs, n_downloaded, s)
    # Shuffle so identity examples land in both splits and val is a fair sample.
    random.Random(seed).shuffle(convs)
    row_kinds = [kinds.get(id(c), "general") for c in convs]
    stats = {
        "dataset": s.dataset,
        "dataset_config": s.dataset_config,
        "conversations": kept,
        "dropped": dropped,
        "identity_conversations": s.identity_examples,
        "tool_conversations": s.tool_examples,
        "tool_offered_conversations": s.tool_offered_examples,
        "grounded_conversations": s.grounded_examples,
        "grounded_hard_conversations": s.grounded_hard_examples,
        "visual_conversations": s.visual_examples,
        "code_conversations": s.code_examples,
        "math_conversations": s.math_examples,
        "kinds": dict(sorted(Counter(row_kinds).items())),
        "extra": extra_stats,
        "hygiene": hygiene,
    }
    return convs, row_kinds, stats


def sft_conversations(cfg: Config) -> tuple[list[list[dict[str, str]]], dict]:
    """Download, filter and shuffle the SFT conversations, plus the synthetic skill rows.

    Shared by ``prepare-sft`` (our tokenizer, packed .bin files) and ``export-sft``
    (JSONL for fine-tuning other models with their own tokenizer).
    """
    convs, _, stats = sft_mix(cfg)
    return convs, stats


# Rows that must stay as the app sends them: helper prompts have no system prompt, and a
# tool row's first message may carry the offered-tools marker.
_NO_APP_SYSTEM = {
    "helpers",
    "tools",
    "agentic",
    "code_agent",
    "app_tools",
    "tools_offered",
    "app_context",
    "identity",
    "about",
    "traces",
}


def _with_app_system(convs: list, kinds: dict[int, str], share: float, seed: int) -> list:
    from neuralgtr.synthetic.appctx import with_app_system
    from neuralgtr.synthetic.tooluse import is_tool_conversation

    idx = [i for i, c in enumerate(convs) if kinds.get(id(c)) not in _NO_APP_SYSTEM and not is_tool_conversation(c)]
    done = with_app_system([convs[i] for i in idx], share, seed=seed)
    out = list(convs)
    for i, new in zip(idx, done, strict=True):
        if new is not convs[i]:
            kinds[id(new)] = kinds.get(id(convs[i]), "general")
            out[i] = new
    added = sum(1 for a, b in zip(convs, out, strict=True) if a is not b)
    print(f"[sft] put the app's system prompt on {added:,} conversations")
    return out


def sft_hygiene(convs: list[list[dict]], n_downloaded: int, s: SFTConfig) -> tuple[list[list[dict]], dict]:
    """Dedup and decontaminate SFT conversations; the first ``n_downloaded`` came from datasets.

    Exact copies are dropped everywhere; near copies (MinHash) among downloaded rows only,
    since synthetic rows share their templates by design. Conversations that overlap an eval
    are dropped (decontam.py). Also reports the share of templated synthetic rows.
    """
    from neuralgtr.training.dedup import Deduper, conversation_text

    exact = Deduper("exact", 26)
    near = Deduper("minhash", 28) if s.dedup == "minhash" else None
    index = None
    if s.decontaminate:
        from neuralgtr.training.decontam import build_index

        index = build_index(s.real_eval_set, benchmarks=s.decontam_benchmarks)
    kept: list[list[dict]] = []
    counts = {"exact_dups": 0, "near_dups": 0, "contaminated": 0}
    examples: list[dict] = []
    downloaded = 0
    for i, msgs in enumerate(convs):
        if s.dedup != "none":
            text = conversation_text(msgs)
            if exact.seen(text):
                counts["exact_dups"] += 1
                continue
            if near is not None and i < n_downloaded and near.seen(text):
                counts["near_dups"] += 1
                continue
        hit = index.conversation(msgs) if index is not None else None
        if hit:
            counts["contaminated"] += 1
            if len(examples) < 20:
                examples.append({"match": hit, "row": "downloaded" if i < n_downloaded else "synthetic"})
            continue
        kept.append(msgs)
        downloaded += i < n_downloaded
    share = 1 - downloaded / max(1, len(kept))
    print(f"[sft] hygiene: {counts}; synthetic share {share:.0%}")
    if share > s.max_synthetic_share:
        print(
            f"[sft] warning: {share:.0%} of the mix is templated synthetic data (limit {s.max_synthetic_share:.0%}); "
            "a model learns the templates instead of the skill. Add downloaded data or cut synthetic counts."
        )
    return kept, counts | {"synthetic_share": round(share, 4), "contamination_examples": examples}


def _split(convs: list, val_fraction: float) -> dict[str, list]:
    n_val = max(1, int(len(convs) * val_fraction))
    return {"val": convs[:n_val], "train": convs[n_val:]}


def _plain(msgs: list[dict]) -> list[dict[str, str]]:
    """Tool conversations as plain ChatML in the Hermes tool format (our own models)."""
    from neuralgtr.synthetic.tooluse import is_tool_conversation, row_tools, strip_offered

    if not is_tool_conversation(msgs):
        return msgs
    from neuralgtr.serving.tools import render_messages

    return render_messages(strip_offered(msgs), row_tools(msgs))


def prepare_sft(cfg: Config, val_fraction: float = 0.02) -> None:
    tok = Tokenizer(cfg.tokenizer_path)
    out_dir = sft_data_dir(cfg)
    out_dir.mkdir(parents=True, exist_ok=True)
    dtype = _dtype_for_vocab(tok.vocab_size)

    convs, stats = sft_conversations(cfg)
    for split, items in _split(convs, val_fraction).items():
        encoded = [tok.encode_chat(_plain(msgs)) for msgs in items]
        ids = np.fromiter((t for i, _ in encoded for t in (*i, tok.eot_id)), dtype=dtype)
        mask = np.fromiter((m for _, k in encoded for m in (*k, False)), dtype=np.uint8)
        ids.tofile(out_dir / f"{split}.bin")
        mask.tofile(out_dir / f"{split}_mask.bin")
        print(f"[sft] {split}: {len(items):,} conversations, {len(ids):,} tokens")

    _write_meta(
        out_dir, kind="sft", dtype=dtype.name, vocab_size=tok.vocab_size, tokenizer=str(cfg.tokenizer_path), **stats
    )


def _export_row(msgs: list[dict], kind: str = "general") -> dict:
    from neuralgtr.synthetic.tooluse import is_tool_conversation, row_tools, strip_offered

    if not is_tool_conversation(msgs):
        return {"messages": msgs, "tools": "", "tool_messages": "", "kind": kind}
    return {
        "messages": _plain(msgs),
        "tools": json.dumps(row_tools(msgs), ensure_ascii=False),
        "tool_messages": json.dumps(strip_offered(msgs), ensure_ascii=False),
        "kind": kind,
    }


def export_sft(cfg: Config, out_dir: str | Path, val_fraction: float = 0.02) -> Path:
    """Write the filtered SFT conversations as ``train.jsonl`` / ``val.jsonl``.

    One ``{"messages": [{"role", "content"}, ...]}`` object per line: the format
    standard fine-tuning tools (TRL, Unsloth, Axolotl) read directly. Every row also
    has ``tools`` and ``tool_messages`` (JSON strings, empty except for tool-use
    conversations) and ``kind`` (which generator made the row,
    ``general`` for downloaded ones): the fine-tune renders those with the base model's own template,
    ``apply_chat_template(json.loads(tool_messages), tools=json.loads(tools))``.
    ``messages`` then holds the same conversation in the Hermes text format, for
    tools that don't read the extra columns. Strings keep the columns' schema fixed.
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    convs, kinds, stats = sft_mix(cfg)
    kind_of = {id(c): k for c, k in zip(convs, kinds, strict=True)}
    for split, items in _split(convs, val_fraction).items():
        with open(out_dir / f"{split}.jsonl", "w") as f:
            for msgs in items:
                f.write(json.dumps(_export_row(msgs, kind_of[id(msgs)]), ensure_ascii=False) + "\n")
        print(f"[sft] {split}: {len(items):,} conversations -> {out_dir / f'{split}.jsonl'}")
    _write_meta(out_dir, kind="sft-jsonl", **stats)
    return out_dir


def sft_data_dir(cfg: Config) -> Path:
    return Path(cfg.data.out_dir).parent / f"{Path(cfg.data.out_dir).name}-sft"


# --------------------------------------------------------------------------
# batching
# --------------------------------------------------------------------------


class TokenBatcher:
    """Samples random [B, T] windows from a memory-mapped token file."""

    def __init__(self, data_dir: str | Path, split: str, seq_len: int, batch_size: int, device: str, seed: int = 0):
        data_dir = Path(data_dir)
        meta = read_meta(data_dir)
        self.tokens = np.memmap(data_dir / f"{split}.bin", dtype=np.dtype(meta["dtype"]), mode="r")
        mask_path = data_dir / f"{split}_mask.bin"
        self.mask = np.memmap(mask_path, dtype=np.uint8, mode="r") if mask_path.exists() else None
        if len(self.tokens) <= seq_len + 1:
            raise ValueError(f"{split}.bin has only {len(self.tokens)} tokens; need > {seq_len + 1}")
        self.seq_len = seq_len
        self.batch_size = batch_size
        self.device = device
        self.rng = np.random.default_rng(seed)

    def next(self) -> tuple[torch.Tensor, torch.Tensor]:
        T = self.seq_len
        starts = self.rng.integers(0, len(self.tokens) - T - 1, size=self.batch_size)
        x = np.stack([self.tokens[s : s + T].astype(np.int64) for s in starts])
        y = np.stack([self.tokens[s + 1 : s + 1 + T].astype(np.int64) for s in starts])
        if self.mask is not None:
            m = np.stack([self.mask[s + 1 : s + 1 + T] for s in starts]).astype(bool)
            y[~m] = -100
        xt = torch.from_numpy(x)
        yt = torch.from_numpy(y)
        if self.device.startswith("cuda"):
            return xt.pin_memory().to(self.device, non_blocking=True), yt.pin_memory().to(
                self.device, non_blocking=True
            )
        return xt.to(self.device), yt.to(self.device)
