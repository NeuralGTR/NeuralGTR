import pytest
import torch

from neuralgtr.config import ModelConfig
from neuralgtr.modeling.tokenizer import train_tokenizer

CORPUS = [
    "The quick brown fox jumps over the lazy dog.",
    "Language models predict the next token given previous tokens.",
    "Rotary embeddings encode position by rotating query and key vectors.",
    "Grouped-query attention shares key and value heads across query heads.",
    "Ünïcödé text, emojis 🚀 and 中文 must round-trip through byte-level BPE.",
] * 40


@pytest.fixture(scope="session")
def tiny_cfg():
    return ModelConfig(vocab_size=320, d_model=64, n_layers=2, n_heads=4, n_kv_heads=2, ffn_hidden=128, max_seq_len=64)


@pytest.fixture(scope="session")
def tokenizer(tmp_path_factory):
    path = tmp_path_factory.mktemp("tok") / "tokenizer.json"
    return train_tokenizer(CORPUS, 320, path)


@pytest.fixture(autouse=True)
def _seed():
    torch.manual_seed(0)


@pytest.fixture(autouse=True)
def _no_lang_builds(request, monkeypatch):
    """Compiling the C/C++/Rust/Bash/TypeScript bank takes seconds; only tests marked lang_builds do it."""
    if "lang_builds" not in request.keywords:
        monkeypatch.setattr("neuralgtr.synthetic.code_langs.verify_lang_tasks", lambda: {})
