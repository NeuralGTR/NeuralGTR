import json

import numpy as np
import torch

from neuralgtr.data import TokenBatcher, keep_conversation, normalize_messages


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
    from neuralgtr.data import keep_conversation
    from neuralgtr.identity import identity_conversations

    convs = identity_conversations(200, "gtr-1-test-chat", seed=0)
    assert len(convs) == 200 and convs == identity_conversations(200, "gtr-1-test-chat", seed=0)
    text = " ".join(m["content"] for c in convs for m in c if m["role"] == "assistant")
    assert "GTR" in text and "NeuralGTR" in text and "gtr-1-test-chat" in text and "{" not in text
    # "No, I'm not ChatGPT" answers must survive the foreign-identity filter.
    assert all(keep_conversation(c, True, True) for c in convs)
    assert all(c[0]["role"] == "user" and c[-1]["role"] == "assistant" for c in convs)


def test_export_sft_filters_and_adds_identity(tmp_path, monkeypatch):
    from neuralgtr import data
    from neuralgtr.config import Config, SFTConfig

    rows = [
        {"messages": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello!"}]},
        {"messages": [{"role": "user", "content": "x"}, {"role": "assistant", "content": "I'm sorry, but I can't."}]},
        {"messages": [{"role": "user", "content": "who?"}, {"role": "assistant", "content": "I am ChatGPT."}]},
    ] * 5
    monkeypatch.setattr(data, "stream_dataset", lambda *a: iter(rows))
    cfg = Config(name="gtr-test", sft=SFTConfig(identity_examples=4, max_examples=100))
    out = data.export_sft(cfg, tmp_path, val_fraction=0.2)
    lines = [json.loads(x) for f in ("train.jsonl", "val.jsonl") for x in (out / f).read_text().splitlines()]
    assert len(lines) == 5 + 4  # 5 clean conversations kept, 10 dropped, 4 identity added
    texts = [m["content"] for c in lines for m in c["messages"]]
    assert not any("sorry" in t or "ChatGPT" in t for t in texts)
    assert any("gtr-test-chat" in t or "GTR" in t for t in texts)
    assert json.loads((out / "meta.json").read_text())["dropped"] == 10


def test_export_sft_cli_model_id(monkeypatch, tmp_path):
    from neuralgtr import cli, data

    seen = {}
    monkeypatch.setattr(data, "export_sft", lambda cfg, out: seen.update(name=cfg.name, out=out))
    cli.main(["export-sft", "--config", "configs/smoke.yaml", "--out", str(tmp_path), "--model-id", "gtr-1-9b-ft-chat"])
    assert seen == {"name": "gtr-1-9b-ft-chat", "out": str(tmp_path)}


def test_identity_conversations_for_finetune():
    from neuralgtr.data import keep_conversation
    from neuralgtr.identity import identity_conversations

    convs = identity_conversations(2000, "gtr-1-9b-ft-chat", seed=0, base_model="Qwen/Qwen3.5-9B")
    text = [" ".join(m["content"] for m in c if m["role"] == "assistant") for c in convs]
    assert all("GTR" in t for t in text)  # every answer names itself GTR
    assert not any("scratch" in t for t in text)  # a fine-tune is never "from scratch"
    assert not any("not based on Qwen" in t for t in text)  # and never denies its base
    assert any("not Qwen" in t for t in text) and any("通义" in m["content"] for c in convs for m in c)
    assert all(keep_conversation(c, True, True) for c in convs)
