import torch

from neuralgtr.config import Config
from neuralgtr.modeling.runtime import export_model, load_checkpoint, load_model, save_checkpoint, tokenizer_path_for
from neuralgtr.modeling.transformer import NeuralGTR


def test_export_roundtrip(tmp_path, tiny_cfg, tokenizer):
    tok_file = str(tokenizer.path)
    cfg = Config(name="gtr-test", tokenizer_path=tok_file, model=tiny_cfg)
    model = NeuralGTR(tiny_cfg).eval()
    ckpt = tmp_path / "model.pt"
    save_checkpoint(ckpt, model, cfg, step=7)
    assert load_checkpoint(ckpt)["step"] == 7  # loads with weights_only=True

    out = export_model(ckpt, tmp_path / "export")
    loaded, loaded_cfg = load_model(out, "cpu")
    assert loaded_cfg.name == "gtr-test" and loaded_cfg.model == tiny_cfg
    x = torch.randint(0, tiny_cfg.vocab_size, (1, 12))
    with torch.no_grad():
        assert torch.equal(model(x)[0], loaded(x)[0])
    assert tokenizer_path_for(out, loaded_cfg) == str(out / "tokenizer.json")
    assert tokenizer_path_for(ckpt, cfg) == tok_file
