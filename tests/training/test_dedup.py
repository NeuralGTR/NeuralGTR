"""Deduplication (neuralgtr/training/dedup.py) and SFT hygiene."""

import random

from neuralgtr.config import SFTConfig
from neuralgtr.training.data import sft_hygiene
from neuralgtr.training.dedup import Bloom, Deduper, jaccard


def _doc(rng, vocab, n=400):
    return " ".join(rng.choice(vocab) for _ in range(n))


def _edit(rng, vocab, text, k):
    ws = text.split()
    for _ in range(k):
        ws[rng.randrange(len(ws))] = rng.choice(vocab)
    return " ".join(ws)


def test_bloom_remembers():
    b = Bloom(16)
    assert not b.add(12345) and b.add(12345) and not b.add(999)


def test_exact_and_near_duplicates():
    rng = random.Random(0)
    vocab = [f"w{i}" for i in range(3000)]
    docs = [_doc(rng, vocab) for _ in range(60)]
    d = Deduper("minhash", 22)
    assert all(d.seen(x) is None for x in docs)
    assert d.seen(docs[3].upper() + " !") == "exact"  # case and punctuation don't matter
    near = [_edit(rng, vocab, x, 8) for x in docs[:30]]  # ~90% 5-gram overlap
    far = [_edit(rng, vocab, x, 150) for x in docs[30:]]  # ~10% overlap
    assert jaccard(docs[0], near[0]) > 0.8 and jaccard(docs[30], far[0]) < 0.2
    assert sum(d.seen(x) == "near" for x in near) >= 27
    assert sum(d.seen(x) is None for x in far) == 30
    assert Deduper("exact", 16).seen("same") is None


def test_sft_hygiene_dedups_downloaded_rows_and_reports_the_synthetic_share():
    rng = random.Random(1)
    vocab = [f"w{i}" for i in range(3000)]
    a = [{"role": "user", "content": "Tell me a story"}, {"role": "assistant", "content": _doc(rng, vocab)}]
    b = [{"role": "user", "content": "Tell me a story"}, {"role": "assistant", "content": _doc(rng, vocab)}]
    a_near = [a[0], {"role": "assistant", "content": _edit(rng, vocab, a[1]["content"], 4)}]
    synth = [{"role": "user", "content": "What is 2+2?"}, {"role": "assistant", "content": "4"}]
    convs = [a, b, a_near, a, synth, synth]
    s = SFTConfig(decontaminate=False)
    kept, stats = sft_hygiene(convs, 4, s)
    assert kept == [a, b, synth]
    assert stats["exact_dups"] == 2 and stats["near_dups"] == 1
    assert abs(stats["synthetic_share"] - 1 / 3) < 1e-3
