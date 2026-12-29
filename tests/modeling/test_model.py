import dataclasses
import math

import pytest
import torch

from neuralgtr.config import ModelConfig, load_config
from neuralgtr.modeling.transformer import KVCache, NeuralGTR, precompute_rope


@pytest.mark.parametrize(
    "path,target,tol",
    [
        ("configs/gtr-1-nano.yaml", 5e6, 0.1),
        ("configs/gtr-1-mini.yaml", 100e6, 0.05),
        ("configs/gtr-1-mini-kaggle.yaml", 100e6, 0.05),
        ("configs/gtr-1-mini-long.yaml", 100e6, 0.05),
        ("configs/gtr-1-lite.yaml", 500e6, 0.05),
    ],
)
def test_param_counts_match_names(path, target, tol):
    cfg = load_config(path)
    with torch.device("meta"):
        m = NeuralGTR(cfg.model)
    n = m.num_params()
    assert abs(n - target) / target < tol, n


def test_forward_shapes_and_loss(tiny_cfg):
    m = NeuralGTR(tiny_cfg)
    x = torch.randint(0, tiny_cfg.vocab_size, (2, 16))
    y = torch.randint(0, tiny_cfg.vocab_size, (2, 16))
    logits, loss = m(x, y)
    assert logits.shape == (2, 16, tiny_cfg.vocab_size)
    # Freshly initialized model should be near uniform: loss ~ ln(V).
    assert abs(loss.item() - torch.log(torch.tensor(float(tiny_cfg.vocab_size))).item()) < 0.5


def test_weight_tying(tiny_cfg):
    m = NeuralGTR(tiny_cfg)
    assert m.lm_head.weight is m.tok_emb.weight


def test_causality(tiny_cfg):
    m = NeuralGTR(tiny_cfg).eval()
    x = torch.randint(0, tiny_cfg.vocab_size, (1, 20))
    y = x.clone()
    y[0, 10:] = (y[0, 10:] + 1) % tiny_cfg.vocab_size
    a, _ = m(x)
    b, _ = m(y)
    assert torch.allclose(a[0, :10], b[0, :10], atol=1e-5)
    assert not torch.allclose(a[0, 10:], b[0, 10:], atol=1e-5)


def test_kv_cache_matches_full_forward(tiny_cfg):
    m = NeuralGTR(tiny_cfg).eval()
    x = torch.randint(0, tiny_cfg.vocab_size, (2, 24))
    full, _ = m(x)
    cache = KVCache.empty(tiny_cfg, 2, "cpu", torch.float32)
    # prefill 10, chunked prefill 6, then token-by-token
    outs = []
    m(x[:, :10], cache=cache)
    m(x[:, 10:16], cache=cache)
    for i in range(16, 24):
        logits, _ = m(x[:, i : i + 1], cache=cache)
        outs.append(logits[:, -1])
    stepwise = torch.stack(outs, dim=1)
    assert torch.allclose(full[:, 16:24], stepwise, atol=1e-4)


def test_chunked_prefill_last_logits(tiny_cfg):
    m = NeuralGTR(tiny_cfg).eval()
    x = torch.randint(0, tiny_cfg.vocab_size, (1, 30))
    full, _ = m(x)
    cache = KVCache.empty(tiny_cfg, 1, "cpu", torch.float32)
    m(x[:, :12], cache=cache)
    last, _ = m(x[:, 12:], cache=cache)
    assert torch.allclose(full[:, -1], last[:, -1], atol=1e-4)


def test_too_long_raises(tiny_cfg):
    m = NeuralGTR(tiny_cfg)
    with pytest.raises(ValueError):
        m(torch.zeros(1, tiny_cfg.max_seq_len + 1, dtype=torch.long))


def test_ignore_index_masks_loss(tiny_cfg):
    m = NeuralGTR(tiny_cfg)
    x = torch.randint(0, tiny_cfg.vocab_size, (1, 8))
    y = torch.full_like(x, -100)
    y[0, -1] = x[0, 0]
    _, loss = m(x, y)
    assert torch.isfinite(loss)


def test_can_overfit_one_batch(tiny_cfg):
    m = NeuralGTR(tiny_cfg)
    opt = m.configure_optimizer(3e-3, 0.0, (0.9, 0.95), "cpu")
    x = torch.randint(0, tiny_cfg.vocab_size, (4, 32))
    for _ in range(150):
        _, loss = m(x[:, :-1], x[:, 1:])
        opt.zero_grad()
        loss.backward()
        opt.step()
    assert loss.item() < 0.5


def test_invalid_config():
    with pytest.raises(ValueError):
        ModelConfig(d_model=64, n_heads=4, n_kv_heads=3)


@pytest.mark.skipif(not torch.backends.mps.is_available(), reason="MPS not available")
def test_mps_forward(tiny_cfg):
    m = NeuralGTR(tiny_cfg).to("mps")
    x = torch.randint(0, tiny_cfg.vocab_size, (2, 16), device="mps")
    _, loss = m(x, x)
    loss.backward()
    assert torch.isfinite(loss).item()


def test_rope_scaling_factor_one_is_plain_rope():
    plain = precompute_rope(64, 128, 10000.0)
    for scaling in ("linear", "yarn"):
        scaled = precompute_rope(64, 128, 10000.0, scaling, 1.0, 128)
        assert torch.allclose(plain[0], scaled[0]) and torch.allclose(plain[1], scaled[1])


def test_linear_rope_scaling_interpolates_positions():
    plain_cos, _ = precompute_rope(32, 64, 10000.0)
    cos, _ = precompute_rope(32, 256, 10000.0, "linear", 4.0)
    # Position 4p of the stretched model sees the angle position p had before.
    assert torch.allclose(cos[::4][:64], plain_cos, atol=1e-5)


def test_yarn_keeps_fast_dims_and_stretches_slow_ones():
    factor, orig = 4.0, 1024
    plain_cos, plain_sin = precompute_rope(64, 4096, 10000.0)
    cos, sin = precompute_rope(64, 4096, 10000.0, "yarn", factor, orig)
    mscale = 0.1 * math.log(factor) + 1.0
    # Dim 0 turns many times within the original context: unchanged (up to the temperature).
    assert torch.allclose(cos[:, 0] / mscale, plain_cos[:, 0], atol=1e-4)
    # The slowest dim is interpolated: position 4p matches the old position p.
    slow = 31
    assert torch.allclose((sin[::4, slow] / mscale)[:1024], plain_sin[:1024, slow], atol=1e-4)


def test_kv_cache_matches_full_forward_with_yarn(tiny_cfg):
    cfg = dataclasses.replace(tiny_cfg, rope_scaling="yarn", rope_factor=4.0, rope_original_max_seq_len=16)
    m = NeuralGTR(cfg).eval()
    x = torch.randint(0, cfg.vocab_size, (1, 40))
    full, _ = m(x)
    cache = KVCache.empty(cfg, 1, "cpu", torch.float32)
    m(x[:, :25], cache=cache)
    outs = [m(x[:, i : i + 1], cache=cache)[0][:, -1] for i in range(25, 40)]
    assert torch.allclose(full[:, 25:40], torch.stack(outs, dim=1), atol=1e-4)


BAD_ROPE = [{"rope_scaling": "ntk"}, {"rope_factor": 2.0}, {"rope_scaling": "yarn", "rope_factor": 0.5}]


@pytest.mark.parametrize("kwargs", BAD_ROPE)
def test_bad_rope_scaling_is_rejected(kwargs):
    with pytest.raises(ValueError):
        ModelConfig(**kwargs)
