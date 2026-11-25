import torch
import torch.nn.functional as F

from neuralgtr.evals.benchmarks import Example, choice_logprobs, hellaswag_example, score_example
from neuralgtr.modeling.transformer import NeuralGTR


def test_choice_logprobs_match_full_forward(tiny_cfg, tokenizer):
    model = NeuralGTR(tiny_cfg).eval()
    ctx, choices = "The quick brown fox", [" jumps over the lazy dog.", " sleeps."]
    scores = choice_logprobs(model, tokenizer, ctx, choices)
    # Reference: score each choice alone, without batching or padding.
    for choice, score in zip(choices, scores, strict=True):
        c, e = tokenizer.encode(ctx), tokenizer.encode(choice)
        ids = torch.tensor([c + e])
        with torch.no_grad():
            logp = F.log_softmax(model(ids)[0].float(), -1)[0]
        ref = sum(logp[len(c) + i - 1, t].item() for i, t in enumerate(e))
        assert abs(ref - score) < 1e-4


def test_score_example_returns_bools(tiny_cfg, tokenizer):
    model = NeuralGTR(tiny_cfg).eval()
    ex = Example("Language models", [" predict tokens.", " fly.", " sing.", " swim."], 0)
    acc, acc_norm = score_example(model, tokenizer, ex)
    assert isinstance(acc, bool) and isinstance(acc_norm, bool)


def test_hellaswag_preprocessing():
    row = {
        "activity_label": "Baking cookies",
        "ctx_a": "A woman mixes dough [title] in a bowl.",
        "ctx_b": "she",
        "endings": ["puts it in the oven.", "[step] eats the bowl.", "a", "b"],
        "label": "0",
    }
    ex = hellaswag_example(row)
    assert ex.context == "Baking cookies: A woman mixes dough. in a bowl. She"
    assert ex.choices[0] == " puts it in the oven." and "[" not in ex.choices[1]
    assert ex.label == 0


def test_in_training_benchmark_never_raises(tiny_cfg):
    from neuralgtr.config import Config
    from neuralgtr.training.train import _InTrainingBenchmark

    cfg = Config(name="gtr-test", tokenizer_path="/nonexistent/tokenizer.json", model=tiny_cfg)
    cfg.train.bench_interval = 10
    bench = _InTrainingBenchmark(cfg, "pretrain", master=True)
    model = NeuralGTR(tiny_cfg).train()
    assert bench.enabled
    assert bench.run(model) is None  # fails to load, warns, disables
    assert not bench.enabled and model.training
    assert not _InTrainingBenchmark(cfg, "sft", master=True).enabled
