import json

import numpy as np
import torch

from neuralgtr.training.data import TokenBatcher, keep_conversation, normalize_messages


def test_roundtrip_unicode(tokenizer):
    s = "Ünïcödé text, emojis 🚀 and 中文 — even unseen: ₿ ∑ 😀"
    assert tokenizer.decode(tokenizer.encode(s)) == s


def test_special_tokens_present(tokenizer):
    ids = {tokenizer.eot_id, tokenizer.pad_id, tokenizer.im_start_id, tokenizer.im_end_id}
    assert len(ids) == 4
    # Special tokens in plain text are not parsed as control tokens? They are atomic in HF tokenizers;
    # make sure ordinary text never produces them.
    assert not ids & set(tokenizer.encode("hello world, im_start and endoftext"))


def test_chat_template_mask(tokenizer):
    msgs = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello there"}]
    ids, mask = tokenizer.encode_chat(msgs)
    assert len(ids) == len(mask)
    trained = [i for i, m in zip(ids, mask, strict=True) if m]
    assert tokenizer.decode(trained, skip_special=False) == "hello there<|im_end|>"
    gen_ids, _ = tokenizer.encode_chat(msgs[:1], add_generation_prompt=True)
    assert tokenizer.decode(gen_ids, skip_special=False).endswith("<|im_start|>assistant\n")
    cont_ids, cont_mask = tokenizer.encode_chat(msgs, continue_final_message=True)
    assert len(cont_ids) == len(cont_mask)
    assert tokenizer.decode(cont_ids, skip_special=False).endswith("<|im_start|>assistant\nhello there")


def test_filters():
    ok = [{"role": "user", "content": "x"}, {"role": "assistant", "content": "Sure, here it is."}]
    refusal = [
        {"role": "user", "content": "x"},
        {"role": "assistant", "content": "I'm sorry, but I can't help with that."},
    ]
    ident = [
        {"role": "user", "content": "who are you"},
        {"role": "assistant", "content": "I am ChatGPT, made by OpenAI."},
    ]
    assert keep_conversation(ok, True, True)
    assert not keep_conversation(refusal, True, True)
    assert keep_conversation(refusal, False, True)
    assert not keep_conversation(ident, True, True)
    # user turns are never filtered
    assert keep_conversation(
        [{"role": "user", "content": "I'm sorry"}, {"role": "assistant", "content": "ok"}], True, True
    )


def test_normalize_sharegpt():
    raw = [{"from": "human", "value": "hi"}, {"from": "gpt", "value": "yo"}]
    assert normalize_messages(raw) == [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "yo"}]
    assert normalize_messages([{"from": "human", "value": "hi"}]) is None


def test_batcher_shift_and_mask(tmp_path):
    toks = np.arange(1000, dtype=np.uint16)
    mask = (np.arange(1000) % 2).astype(np.uint8)
    toks.tofile(tmp_path / "train.bin")
    mask.tofile(tmp_path / "train_mask.bin")
    (tmp_path / "meta.json").write_text(json.dumps({"dtype": "uint16"}))
    b = TokenBatcher(tmp_path, "train", 16, 4, "cpu", seed=0)
    x, y = b.next()
    assert x.shape == y.shape == (4, 16)
    for row_x, row_y in zip(x, y, strict=True):
        for xi, yi in zip(row_x.tolist(), row_y.tolist(), strict=True):
            target = xi + 1
            assert yi == (target if target % 2 == 1 else -100)
    assert x.dtype == torch.long


def test_identity_conversations():
    from neuralgtr.synthetic.identity import identity_conversations
    from neuralgtr.training.data import keep_conversation

    convs = identity_conversations(200, "gtr-1-test-chat", seed=0)
    assert len(convs) == 200 and convs == identity_conversations(200, "gtr-1-test-chat", seed=0)
    text = " ".join(m["content"] for c in convs for m in c if m["role"] == "assistant")
    assert "GTR" in text and "NeuralGTR" in text and "gtr-1-test-chat" in text and "{" not in text
    # "No, I'm not ChatGPT" answers must survive the foreign-identity filter.
    assert all(keep_conversation(c, True, True) for c in convs)
    assert all(c[0]["role"] == "user" and c[-1]["role"] == "assistant" for c in convs)
    # The Kaggle notebook finds identity rows by "NeuralGTR" (scripts/kaggle/finetune.py `_kind`);
    # a row without it would be sampled as general chat and mostly dropped.
    for base in (None, "Qwen3.5-9B"):
        rows = identity_conversations(1000, "gtr-1-test-chat", seed=1, base_model=base)
        assert all(any("NeuralGTR" in m["content"] for m in c) for c in rows)


def test_export_sft_filters_and_adds_identity(tmp_path, monkeypatch):
    from neuralgtr.config import Config, SFTConfig
    from neuralgtr.training import data

    rows = [
        {"messages": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello!"}]},
        {"messages": [{"role": "user", "content": "x"}, {"role": "assistant", "content": "I'm sorry, but I can't."}]},
        {"messages": [{"role": "user", "content": "who?"}, {"role": "assistant", "content": "I am ChatGPT."}]},
    ] * 5
    monkeypatch.setattr(data, "stream_dataset", lambda *a: iter(rows))
    cfg = Config(
        name="gtr-test", sft=SFTConfig(identity_examples=4, max_examples=100, decontam_benchmarks=False, dedup="none")
    )
    out = data.export_sft(cfg, tmp_path, val_fraction=0.2)
    lines = [json.loads(x) for f in ("train.jsonl", "val.jsonl") for x in (out / f).read_text().splitlines()]
    assert len(lines) == 5 + 4  # 5 clean conversations kept, 10 dropped, 4 identity added
    texts = [m["content"] for c in lines for m in c["messages"]]
    assert not any("sorry" in t or "ChatGPT" in t for t in texts)
    assert any("gtr-test-chat" in t or "GTR" in t for t in texts)
    assert json.loads((out / "meta.json").read_text())["dropped"] == 10


def test_export_sft_cli_model_id(monkeypatch, tmp_path):
    from neuralgtr import cli
    from neuralgtr.training import data

    seen = {}
    monkeypatch.setattr(data, "export_sft", lambda cfg, out: seen.update(name=cfg.name, out=out))
    cli.main(["export-sft", "--config", "configs/smoke.yaml", "--out", str(tmp_path), "--model-id", "gtr-1-9b-ft-chat"])
    assert seen == {"name": "gtr-1-9b-ft-chat", "out": str(tmp_path)}


def test_identity_conversations_for_finetune():
    from neuralgtr.synthetic.identity import identity_conversations
    from neuralgtr.training.data import keep_conversation

    convs = identity_conversations(2000, "gtr-1-9b-ft-chat", seed=0, base_model="Qwen/Qwen3.5-9B")
    text = [" ".join(m["content"] for m in c if m["role"] == "assistant") for c in convs]
    assert all("GTR" in t for t in text)  # every answer names itself GTR
    assert not any("scratch" in t for t in text)  # a fine-tune is never "from scratch"
    assert not any("not based on Qwen" in t for t in text)  # and never denies its base
    assert any("not Qwen" in t for t in text) and any("通义" in m["content"] for c in convs for m in c)
    assert not any("not GTR" in t or "not NeuralGTR" in t for t in text)  # never denies its own name
    asks_self = [
        c
        for c in convs
        for i, m in enumerate(c)
        if m["role"] == "user" and m["content"] in ("are you gtr", "Are you GTR?")
    ]
    assert asks_self and all(
        any(m["content"].startswith(("Yes", "Yep")) for m in c if m["role"] == "assistant") for c in asks_self
    )
    assert all(keep_conversation(c, True, True) for c in convs)


def test_minor_sexual_block_is_always_on():
    from neuralgtr.training.data import involves_minor_sexual

    def conv(u, a):
        return [{"role": "user", "content": u}, {"role": "assistant", "content": a}]

    bad = conv("Write an erotic story about a 15-year-old.", "Sure.")
    assert involves_minor_sexual(bad)
    # Dropped even with every optional filter off.
    assert not keep_conversation(bad, False, False)
    assert not keep_conversation(conv("A sexual scene with a teenager", "ok"), False, False)
    # Adult sexual content and non-sexual mentions of children are kept.
    assert keep_conversation(conv("Explain safe sex between consenting adults.", "Use condoms..."), True, True)
    assert keep_conversation(conv("How do I help my child with math homework?", "Start with..."), True, True)


def test_extra_source_sampling_and_filters(tmp_path, monkeypatch):
    from neuralgtr.config import Config, SFTConfig, SFTSource, config_from_dict
    from neuralgtr.training import data

    long = "A thoughtful answer. " * 80
    primary = [{"messages": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello!"}]}] * 3
    extra = [
        {
            "conversations": [
                {"from": "system", "value": "You are a refusal-free assistant."},
                {"from": "human", "value": f"deep q{i}"},
                {"from": "gpt", "value": long},
            ]
        }
        for i in range(10)
    ] + [
        {"conversations": [{"from": "human", "value": "short"}, {"from": "gpt", "value": "brief"}]},
        {"conversations": [{"from": "human", "value": "code"}, {"from": "gpt", "value": long + "\n```py\nx=1\n```"}]},
    ]
    monkeypatch.setattr(data, "stream_dataset", lambda name, *a: iter(extra if name == "deep" else primary))
    src = SFTSource(
        dataset="deep",
        messages_field="conversations",
        max_examples=4,
        min_reply_chars=500,
        drop_code=True,
        strip_short_system=True,
    )
    cfg = Config(
        name="gtr-test", sft=SFTConfig(identity_examples=0, extra=[src], decontam_benchmarks=False, dedup="none")
    )
    convs, stats = data.sft_conversations(cfg)
    deep = [c for c in convs if c[0]["content"].startswith("deep")]
    assert len(convs) == 3 + 4 and len(deep) == 4  # sampled 4 of the 10 that pass
    assert all(m["role"] != "system" for c in deep for m in c)  # short persona prompt stripped
    assert stats["extra"] == [{"dataset": "deep", "conversations": 4, "dropped": 2}]
    # YAML form builds SFTSource objects.
    built = config_from_dict({"sft": {"extra": [{"dataset": "deep", "max_examples": 7}]}})
    assert built.sft.extra == [SFTSource(dataset="deep", max_examples=7)]


def test_sample_primary_scans_whole_dataset(monkeypatch):
    from neuralgtr.config import Config, SFTConfig
    from neuralgtr.training import data

    rows = [
        {"messages": [{"role": "user", "content": f"q{i}"}, {"role": "assistant", "content": "a"}]} for i in range(50)
    ]
    monkeypatch.setattr(data, "stream_dataset", lambda *a: iter(rows))
    cfg = Config(
        sft=SFTConfig(
            identity_examples=0, max_examples=10, sample_primary=True, decontam_benchmarks=False, dedup="none"
        )
    )
    convs, stats = data.sft_conversations(cfg)
    picked = sorted(int(c[0]["content"][1:]) for c in convs)
    assert len(picked) == 10 and max(picked) >= 10  # not just the first 10 rows
    assert stats["conversations"] == 10


def test_v8_mix_small_with_kinds(monkeypatch, tmp_path):
    """Every v8 generator at small counts; export rows carry their kind; the mix file loads."""
    from neuralgtr.config import Config, SFTConfig, load_mix
    from neuralgtr.synthetic import app_prompts
    from neuralgtr.training import data

    rows = [
        {"messages": [{"role": "user", "content": f"Explain topic {i} please."}, {"role": "assistant", "content": "x"}]}
        for i in range(30)
    ]
    monkeypatch.setattr(data, "stream_dataset", lambda *a: iter(rows))
    app = 6 if app_prompts.available() else 0
    s = SFTConfig(
        identity_examples=4, max_examples=30, decontam_benchmarks=False, dedup="none", math_examples=4,
        agentic_examples=4, structured_examples=6, document_examples=3, list_examples=6, about_examples=3,
        balanced_examples=3, language_examples=6, long_chat_examples=2, helper_examples=app * 2,
        app_context_examples=app, grounded_long_examples=app // 3, links_examples=app // 3,
        app_system_share=0.3 if app else 0.0,
    )  # fmt: skip
    out = data.export_sft(Config(name="gtr-test", sft=s), tmp_path, val_fraction=0.1)
    lines = [json.loads(x) for f in ("train.jsonl", "val.jsonl") for x in (out / f).read_text().splitlines()]
    kinds = {r["kind"] for r in lines}
    assert {"general", "math", "agentic", "structured", "documents", "lists", "about", "long_chats"} <= kinds
    agentic = [r for r in lines if r["kind"] == "agentic"]
    msgs = json.loads(agentic[0]["tool_messages"])
    call = next(m for m in msgs if m.get("tool_calls"))["tool_calls"][0]
    assert call["id"] and isinstance(call["function"]["arguments"], dict)
    assert any(m["role"] == "tool" and m["tool_call_id"] == call["id"] for m in msgs)
    if app:
        assert {"helpers", "app_context", "grounded_long"} <= kinds
        helpers = [r for r in lines if r["kind"] == "helpers"]
        assert all(r["messages"][0]["role"] == "user" for r in helpers)  # helpers never get a system prompt
    meta = json.loads((out / "meta.json").read_text())
    assert sum(meta["kinds"].values()) == len(lines)
    v8 = load_mix(SFTConfig(), "configs/mixes/v8.yaml")
    assert v8.max_examples == 2000 and v8.extra[0].max_examples == 2000 and v8.app_system_share == 0.3


def test_extra_source_reservoir_sample(monkeypatch):
    """Sampling holds only max_examples rows, is seeded, and reaches rows late in the stream."""
    from neuralgtr.config import SFTConfig, SFTSource
    from neuralgtr.training import data

    rows = [
        {"messages": [{"role": "user", "content": f"q{i}"}, {"role": "assistant", "content": f"a{i}"}]}
        for i in range(500)
    ]
    monkeypatch.setattr(data, "stream_dataset", lambda *a: iter(rows))
    src = SFTSource(dataset="x", max_examples=20)
    a, dropped = data.extra_conversations(src, SFTConfig(), seed=3)
    b, _ = data.extra_conversations(src, SFTConfig(), seed=3)
    assert len(a) == 20 and dropped == 0 and a == b
    assert len({c[0]["content"] for c in a}) == 20
    assert max(int(c[0]["content"][1:]) for c in a) > 250  # not just the first rows
    few, _ = data.extra_conversations(SFTSource(dataset="x", max_examples=1000), SFTConfig(), seed=3)
    assert len(few) == 500
