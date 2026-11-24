import json

import pytest

from neuralgtr.gate import LOWER_IS_BETTER, PRINCIPLES, check, load_summary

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
