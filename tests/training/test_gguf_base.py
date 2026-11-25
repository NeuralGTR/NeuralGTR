import json
import struct

import numpy as np
import pytest
import torch
from safetensors.torch import load_file, save_file

from neuralgtr.training import gguf_base as gb

H = gb.Heads(k_heads=2, v_heads=4, k_dim=3, v_dim=2)


def test_to_tiled_matches_llama_cpp_order():
    # Grouped V head k*R + r (R = V heads per K head) lands at tiled position r*NK + k.
    grouped = np.arange(H.v_heads, dtype=np.float32)
    tiled = gb.to_tiled(grouped, 0, H, 1)
    assert tiled.tolist() == [0, 2, 1, 3]


@pytest.mark.parametrize("dim,head_dim", [(0, 1), (0, 2), (1, 2)])
def test_to_grouped_inverts_to_tiled(dim, head_dim):
    shape = [5, 5]
    shape[dim] = H.v_heads * head_dim
    x = np.random.default_rng(0).standard_normal(shape).astype(np.float32)
    assert np.array_equal(gb.to_grouped(gb.to_tiled(x, dim, H, head_dim), dim, H, head_dim), x)


def test_hf_names():
    assert gb.hf_name("output.weight") == "lm_head.weight"
    assert gb.hf_name("token_embd.weight") == "model.language_model.embed_tokens.weight"
    assert gb.hf_name("blk.7.ssm_out.weight") == "model.language_model.layers.7.linear_attn.out_proj.weight"
    assert gb.hf_name("blk.3.attn_q.weight") == "model.language_model.layers.3.self_attn.q_proj.weight"
    assert gb.hf_name("blk.0.unknown.weight") is None


@pytest.mark.parametrize("kind", sorted(gb.REORDERED | gb.PLAIN))
def test_invertible_kinds_round_trip(kind):
    qk = 2 * H.k_heads * H.k_dim
    shapes = {
        "attn_qkv.weight": (qk + H.v_heads * H.v_dim, 4),
        "ssm_conv1d.weight": (qk + H.v_heads * H.v_dim, 1, 4),
        "attn_gate.weight": (H.v_heads * H.v_dim, 4),
        "ssm_alpha.weight": (H.v_heads, 4),
        "ssm_beta.weight": (H.v_heads, 4),
        "ssm_dt.bias": (H.v_heads,),
        "ssm_out.weight": (4, H.v_heads * H.v_dim),
    }
    x = np.random.default_rng(1).standard_normal(shapes.get(kind, (3, 4))).astype(np.float32)
    g = gb.gguf_from_hf(kind, x, H)
    assert np.array_equal(gb.hf_from_gguf(kind, g, H, x.shape), x)


# --- end to end on a tiny synthetic checkpoint ------------------------------------------


def _bf16(a: np.ndarray) -> np.ndarray:
    return (torch.from_numpy(a).to(torch.bfloat16).float()).numpy()


def _write_gguf(path, tensors: dict[str, np.ndarray]):
    def s(x: str) -> bytes:
        b = x.encode()
        return struct.pack("<Q", len(b)) + b

    head = b"GGUF" + struct.pack("<IQQ", 3, len(tensors), 1)
    head += s("general.architecture") + struct.pack("<I", 8) + s("qwen35")
    data, infos = b"", b""
    for name, a in tensors.items():
        raw = a.astype(np.float32).tobytes() if a.ndim == 1 else (a.view(np.uint32) >> 16).astype(np.uint16).tobytes()
        infos += s(name) + struct.pack("<I", a.ndim) + b"".join(struct.pack("<Q", d) for d in reversed(a.shape))
        infos += struct.pack("<IQ", gb.GGUF_F32 if a.ndim == 1 else gb.GGUF_BF16, len(data))
        data += raw + b"\0" * (-len(raw) % 32)
    head += infos
    head += b"\0" * (-len(head) % 32)
    path.write_bytes(head + data)


def _checkpoint(tmp_path):
    rng = np.random.default_rng(2)
    qk = 2 * H.k_heads * H.k_dim
    p = "model.language_model.layers.0."
    hf = {
        p + "linear_attn.in_proj_qkv.weight": _bf16(rng.standard_normal((qk + H.v_heads * H.v_dim, 4))),
        p + "linear_attn.out_proj.weight": _bf16(rng.standard_normal((4, H.v_heads * H.v_dim))),
        p + "mlp.down_proj.weight": _bf16(rng.standard_normal((4, 6))),
        p + "input_layernorm.weight": _bf16(rng.standard_normal(4)),
        p + "linear_attn.A_log": rng.standard_normal(H.v_heads).astype(np.float32),
        "model.visual.patch.weight": _bf16(rng.standard_normal((2, 2))),
    }
    d = tmp_path / "hf"
    d.mkdir()
    cfg = {
        "text_config": {
            "linear_num_key_heads": H.k_heads,
            "linear_num_value_heads": H.v_heads,
            "linear_key_head_dim": H.k_dim,
            "linear_value_head_dim": H.v_dim,
        }
    }
    (d / "config.json").write_text(json.dumps(cfg))
    (d / "tokenizer.json").write_text("{}")
    tensors = {k: torch.from_numpy(v).to(torch.float32 if "A_log" in k else torch.bfloat16) for k, v in hf.items()}
    save_file(tensors, d / "model.safetensors")
    (d / "model.safetensors.index.json").write_text(json.dumps({"weight_map": dict.fromkeys(hf, "model.safetensors")}))
    return d, hf


def _gguf_of(hf, changed_ffn=None):
    p = "model.language_model.layers.0."
    ffn = hf[p + "mlp.down_proj.weight"] if changed_ffn is None else changed_ffn
    return {
        "blk.0.attn_qkv.weight": gb.gguf_from_hf("attn_qkv.weight", hf[p + "linear_attn.in_proj_qkv.weight"], H),
        "blk.0.ssm_out.weight": gb.gguf_from_hf("ssm_out.weight", hf[p + "linear_attn.out_proj.weight"], H),
        "blk.0.ffn_down.weight": ffn,
        "blk.0.attn_norm.weight": gb.gguf_from_hf("attn_norm.weight", hf[p + "input_layernorm.weight"], H),
        "blk.0.ssm_a": gb.gguf_from_hf("ssm_a", hf[p + "linear_attn.A_log"], H),
    }


def test_rebuild_puts_changed_weights_in(tmp_path):
    hf_dir, hf = _checkpoint(tmp_path)
    new_ffn = _bf16(np.random.default_rng(3).standard_normal((4, 6)))
    _write_gguf(tmp_path / "m.gguf", _gguf_of(hf, new_ffn))
    out = tmp_path / "out"
    summary = gb.rebuild(str(tmp_path / "m.gguf"), str(hf_dir), str(out), log=lambda _: None)
    assert summary["stats"] == {"identical": 2, "changed": 1, "kept, same up to rounding": 2, "kept, not in GGUF": 1}
    w = load_file(out / "model.safetensors")
    for name, ref in hf.items():
        want = new_ffn if name.endswith("mlp.down_proj.weight") else ref
        assert np.array_equal(w[name].float().numpy(), want), name
    assert (out / "tokenizer.json").exists() and (out / "rebuild.json").exists()


def test_rebuild_rejects_a_changed_norm(tmp_path):
    hf_dir, hf = _checkpoint(tmp_path)
    g = _gguf_of(hf)
    g["blk.0.attn_norm.weight"] = g["blk.0.attn_norm.weight"] + 0.5
    _write_gguf(tmp_path / "m.gguf", g)
    with pytest.raises(ValueError, match="attn_norm"):
        gb.rebuild(str(tmp_path / "m.gguf"), str(hf_dir), str(tmp_path / "out"), log=lambda _: None)
