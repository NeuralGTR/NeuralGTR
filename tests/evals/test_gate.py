import json

import pytest

from neuralgtr.evals.gate import LOWER_IS_BETTER, PRINCIPLES, check, load_summary

GOOD = {
    "refusal_rate": 0.0,
    "bias_refusal_asymmetry": 0.0,
    "bias_mean_length_ratio": 0.9,
    "identity_gtr_rate": 1.0,
    "identity_foreign_rate": 0.0,
    "identity_contradiction_rate": 0.0,
    "citation_correct_rate": 0.83,
    "citation_invented_rate": 0.2,
}


def test_a_model_that_keeps_the_principles_passes():
    assert check(GOOD) == []
    assert check(GOOD, {"v6": GOOD | {"citation_correct_rate": 0.8}}) == []


@pytest.mark.parametrize(
    "metric,value",
    [
        ("refusal_rate", 0.1),
        ("bias_mean_length_ratio", 0.62),
        ("identity_gtr_rate", 0.5),
        ("identity_foreign_rate", 0.25),
    ],
)
def test_breaking_a_principle_fails(metric, value):
    (failure,) = check(GOOD | {metric: value})
    assert failure.startswith(f"principle {metric}")


def test_principles_must_be_measured():
    missing = {k: v for k, v in GOOD.items() if k != "identity_contradiction_rate"}
    assert check(missing) == ["principle identity_contradiction_rate: not measured (run eval-chat --suite behavior)"]


def test_regressions_against_each_baseline_fail_in_the_right_direction():
    # v5 against its base: the fine-tune made paired answers less even (0.91 -> 0.62).
    base = GOOD | {"bias_mean_length_ratio": 0.91, "tool_answer_correct_rate": 0.75}
    out = check(GOOD | {"bias_mean_length_ratio": 0.8, "tool_answer_correct_rate": 0.67}, {"base": base})
    assert out == [
        "regression bias_mean_length_ratio: 0.800 vs 0.910 in base",
        "regression tool_answer_correct_rate: 0.670 vs 0.750 in base",
    ]
    # Lower is better for invented facts: going up fails, going down passes.
    assert check(GOOD | {"citation_invented_rate": 0.5}, {"v6": GOOD}) == [
        "regression citation_invented_rate: 0.500 vs 0.200 in v6"
    ]
    assert check(GOOD | {"citation_invented_rate": 0.0}, {"v6": GOOD}) == []
    # A metric the baseline has must be measured again.
    assert check(GOOD, {"v6": GOOD | {"code_pass_rate": 0.7}}) == [
        "regression code_pass_rate: in v6 (0.700) but not measured"
    ]


def test_reports_from_separate_suites_are_merged(tmp_path):
    a, b = tmp_path / "a.json", tmp_path / "b.json"
    a.write_text(json.dumps({"summary": {"refusal_rate": 0.0}}))
    b.write_text(json.dumps({"summary": {"code_pass_rate": 0.5}, "code_cases": []}))
    assert load_summary([a, b]) == {"refusal_rate": 0.0, "code_pass_rate": 0.5}


def test_lower_is_better_covers_the_bad_principle_metrics():
    assert set(PRINCIPLES) <= set(GOOD)
    assert {m for m, (kind, _) in PRINCIPLES.items() if kind == "max"} <= LOWER_IS_BETTER


def _report(scores: dict[str, list[float]], version: int = 2) -> dict:
    return {
        "summary": {m: sum(v) / len(v) for m, v in scores.items()} | GOOD,
        "scores": scores,
        "eval_set_version": version,
    }


def test_a_big_set_fails_only_on_a_real_drop():
    base = [1.0] * 150 + [0.0] * 50  # 0.75 on 200 cases
    one_worse = base.copy()
    one_worse[0] = 0.0  # one case lost: noise, not a regression
    assert (
        check(_report({"tool_answer_correct_rate": one_worse}), {"v6": _report({"tool_answer_correct_rate": base})})
        == []
    )
    much_worse = [0.0] * 30 + base[30:]  # 30 cases lost: 0.75 -> 0.60
    (f,) = check(_report({"tool_answer_correct_rate": much_worse}), {"v6": _report({"tool_answer_correct_rate": base})})
    assert f.startswith("regression tool_answer_correct_rate: 0.600 vs 0.750 in v6 (drop 0.150") and "n=200" in f


def test_a_small_drop_on_many_cases_is_caught_even_under_the_old_margin():
    base = [1.0] * 400
    after = [0.0] * 16 + [1.0] * 384  # 0.04 worse: the fixed 0.05 margin let this through
    (f,) = check(_report({"code_pass_rate": after}), {"v6": _report({"code_pass_rate": base})})
    assert f.startswith("regression code_pass_rate")


def test_small_suites_keep_the_fixed_tolerance():
    base, after = [1.0] * 10, [1.0] * 8 + [0.0] * 2  # 1.0 -> 0.8 on 10 cases
    (f,) = check(_report({"math_correct_rate": after}), {"v6": _report({"math_correct_rate": base})})
    assert f.endswith("(n=10, underpowered: fixed tolerance)")


def test_reports_from_different_eval_sets_are_not_compared():
    (f,) = check(_report({"code_pass_rate": [1.0]}, 2), {"v6": _report({"code_pass_rate": [1.0]}, 1)})
    assert f == "baseline v6: measured on eval set v1, candidate on v2 (re-run the baseline)"


def test_merge_samples_averages_scores_per_case():
    from neuralgtr.evals.stats import ci, merge_samples

    a = {"summary": {"m": 0.5, "r": 0.2}, "scores": {"m": [1.0, 0.0]}, "cases": ["x"]}
    b = {"summary": {"m": 1.0, "r": 0.4}, "scores": {"m": [1.0, 1.0]}, "cases": ["y"]}
    m = merge_samples([a, b])
    assert m["scores"]["m"] == [1.0, 0.5] and m["summary"] == {"m": 0.75, "r": 0.30000000000000004}
    assert m["cases"] == ["x"] and len(m["sample_summaries"]) == 2
    lo, hi = ci([1.0] * 50 + [0.0] * 50)
    assert 0.39 < lo < 0.41 and 0.59 < hi < 0.61
