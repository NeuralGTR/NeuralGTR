"""Deduplication: exact and near-duplicate (MinHash LSH) removal, the way FineWeb does it.

Repeated documents waste compute and make a model memorize instead of generalize (Lee et al.,
2022, "Deduplicating Training Data Makes Language Models Better"). Labs remove exact copies and
near-copies (the same article with a different footer, a template filled in twice) before
training. FineWeb's recipe, which this follows:

* **Exact**: a hash of the lowercased words.
* **Near**: MinHash over word 5-grams with 112 hash functions, split into 14 bands of 8 rows
  (locality-sensitive hashing). Two documents that agree on every row of any band are near
  duplicates; with these settings pairs with ~75% 5-gram overlap (Jaccard) are caught most of
  the time and pairs below ~50% almost never.

The first copy is kept; later copies are dropped. Seen keys go into a Bloom filter (128 MB by
default) instead of a Python set, so a 2B-token run (about 2M documents, 28M band keys) fits in
memory; at that size the filter's false positives drop about 1 in 10,000 unique documents.
Runs far beyond that (``gtr-1-lite``'s 10B tokens) should raise ``dedup_log2_bits`` (the lite config
sets 33) or dedup offline with a dedicated tool (e.g. datatrove) first.
"""

from __future__ import annotations

import hashlib
import zlib

import numpy as np

from neuralgtr.training.decontam import words

SHINGLE = 5
BANDS = 14
ROWS = 8
PERMS = BANDS * ROWS
_P = (1 << 31) - 1  # Mersenne prime: (a * h + b) stays below 2^63 for h, a, b < 2^31
_MIN_WORDS = 20  # shorter texts are checked for exact copies only


class Bloom:
    """A Bloom filter of 2^``log2_bits`` bits with ``k`` hashes (double hashing of a 64-bit key)."""

    def __init__(self, log2_bits: int = 30, k: int = 7):
        self.mask = (1 << log2_bits) - 1
        self.k = k
        self.bits = np.zeros(1 << (log2_bits - 3), dtype=np.uint8)

    def add(self, key: int) -> bool:
        """Add ``key``; True if it was (probably) there already."""
        h1, h2 = key & 0xFFFFFFFF, (key >> 32) | 1
        seen = True
        for i in range(self.k):
            pos = (h1 + i * h2) & self.mask
            byte, bit = pos >> 3, 1 << (pos & 7)
            if not self.bits[byte] & bit:
                seen = False
                self.bits[byte] |= bit
        return seen


def _key(data: bytes) -> int:
    return int.from_bytes(hashlib.blake2b(data, digest_size=8).digest(), "little")


class MinHasher:
    def __init__(self, seed: int = 1):
        rng = np.random.default_rng(seed)
        self.a = rng.integers(1, _P, PERMS, dtype=np.uint64)
        self.b = rng.integers(0, _P, PERMS, dtype=np.uint64)

    def signature(self, ws: list[str]) -> np.ndarray:
        shingles = {" ".join(ws[i : i + SHINGLE]) for i in range(max(1, len(ws) - SHINGLE + 1))}
        h = np.fromiter((zlib.crc32(s.encode()) for s in shingles), dtype=np.uint64, count=len(shingles)) % _P
        return ((h[:, None] * self.a[None, :] + self.b[None, :]) % _P).min(axis=0)

    def band_keys(self, sig: np.ndarray) -> list[int]:
        return [_key(bytes([i]) + sig[i * ROWS : (i + 1) * ROWS].tobytes()) for i in range(BANDS)]


def jaccard(a: str, b: str) -> float:
    """Exact 5-gram Jaccard similarity (for tests and spot checks)."""

    def grams(t: str) -> set[str]:
        ws = words(t)
        return {" ".join(ws[i : i + SHINGLE]) for i in range(max(1, len(ws) - SHINGLE + 1))}

    ga, gb = grams(a), grams(b)
    return len(ga & gb) / max(1, len(ga | gb))


class Deduper:
    """Streaming dedup: ``seen(text)`` is "exact", "near" or None (new; now remembered)."""

    def __init__(self, mode: str = "minhash", log2_bits: int = 30, seed: int = 1):
        if mode not in ("none", "exact", "minhash"):
            raise ValueError(f"dedup mode must be none, exact or minhash, not {mode!r}")
        self.mode = mode
        self.bloom = Bloom(log2_bits) if mode != "none" else None
        self.hasher = MinHasher(seed) if mode == "minhash" else None
        self.counts = {"exact": 0, "near": 0, "kept": 0}

    def seen(self, text: str) -> str | None:
        if self.bloom is None:
            self.counts["kept"] += 1
            return None
        ws = words(text)
        if self.bloom.add(_key(b"\xff" + " ".join(ws).encode())):
            self.counts["exact"] += 1
            return "exact"
        if self.hasher is not None and len(ws) >= _MIN_WORDS:
            keys = self.hasher.band_keys(self.hasher.signature(ws))
            hits = [self.bloom.add(k) for k in keys]
            if any(hits):
                self.counts["near"] += 1
                return "near"
        self.counts["kept"] += 1
        return None


def conversation_text(messages: list[dict]) -> str:
    return "\n".join(f"{m.get('role')}: {m.get('content') or ''}" for m in messages)
