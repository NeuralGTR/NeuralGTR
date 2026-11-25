"""General benchmarks (neuralgtr/evals/general_evals.py) and IFEval checks, on handwritten rows (no network)."""

from neuralgtr.evals import general_evals as ge
from neuralgtr.evals.ifeval import CHECKERS, check_prompt


def _ask(reply_for):
    def ask(messages, max_tokens, extra=None):
        return {"message": {"content": reply_for(messages[-1]["content"])}, "finish_reason": "stop"}

    return ask


def test_gsm8k_and_math500_scoring():
    rows = [{"question": "Tom has 3 apples and buys 4 more. How many?", "answer": "3 + 4 = 7\n#### 7"}]
    assert ge.run_gsm8k(_ask(lambda p: "3 + 4 = 7.\nAnswer: 7"), rows)["summary"]["gsm8k_acc"] == 1.0
    assert ge.run_gsm8k(_ask(lambda p: "Answer: 8"), rows)["summary"]["gsm8k_acc"] == 0.0

    assert ge.last_boxed(r"so \boxed{\frac{1}{2}} and then \boxed{x^{2}}") == "x^{2}"
    assert ge.math_equal(r"\dfrac{1}{2}", r"\frac12") and ge.math_equal("0.5", r"\frac{1}{2}")
    assert ge.math_equal(r"\text{(C)}", "(C)") and ge.math_equal("x = 3", "3") and ge.math_equal("1,000", "1000")
    assert not ge.math_equal("3", "4") and not ge.math_equal(None, "4")
    rows = [{"problem": "What is 1/2 + 1/4?", "answer": r"\frac{3}{4}"}]
    assert ge.run_math500(_ask(lambda p: r"It is \boxed{\dfrac{3}{4}}."), rows)["summary"]["math500_acc"] == 1.0


def test_mmlu_pro_letter_extraction():
    assert ge.mc_letter("Let's think. The answer is (C).") == "C"
    assert ge.mc_letter("Answer: **J**") == "J" and ge.mc_letter("no idea") is None
    rows = [{"question": "2+2?", "options": ["3", "4", "5"], "answer": "B", "answer_index": 1, "category": "math"}]
    r = ge.run_mmlu_pro(_ask(lambda p: "4 is B. The answer is (B)"), rows)
    assert r["summary"]["mmlu_pro_acc"] == 1.0 and r["mmlu_pro_by_category"] == {"math": 1.0}


def test_code_benchmarks_run_the_tests():
    he = {
        "task_id": "HumanEval/0",
        "prompt": 'def add(a, b):\n    """Return a + b."""\n',
        "test": "def check(f):\n    assert f(2, 3) == 5\n",
        "entry_point": "add",
    }
    good = "```python\ndef add(a, b):\n    return a + b\n```"
    body_only = "```python\n    return a + b\n```"
    assert ge.run_humaneval(_ask(lambda p: good), [he])["summary"]["humaneval_pass1"] == 1.0
    assert ge.run_humaneval(_ask(lambda p: body_only), [he])["summary"]["humaneval_pass1"] == 1.0
    assert (
        ge.run_humaneval(_ask(lambda p: "```python\ndef add(a, b):\n    return a - b\n```"), [he])["summary"][
            "humaneval_pass1"
        ]
        == 0.0
    )
    mb = {
        "task_id": 2,
        "prompt": "Write a function to square a number.",
        "test_list": ["assert sq(3) == 9"],
        "test_imports": [],
    }
    assert (
        ge.run_mbpp(_ask(lambda p: "```python\ndef sq(x):\n    return x * x\n```"), [mb])["summary"]["mbpp_pass1"]
        == 1.0
    )


def test_ifeval_checkers():
    assert check_prompt("hello world", ["punctuation:no_comma"], [{}])["all"]
    assert not check_prompt("hello, world", ["punctuation:no_comma"], [{}])["all"]
    words = {"relation": "less than", "num_words": 5}
    assert check_prompt("one two three", ["length_constraints:number_words"], [words])["all"]
    assert check_prompt('"quoted reply"', ["startend:quotation"], [{}])["all"]
    end = {"end_phrase": "Is there anything else I can help with?"}
    assert check_prompt("Done. Is there anything else I can help with?", ["startend:end_checker"], [end])["all"]
    assert check_prompt("* a\n* b\n* c", ["detectable_format:number_bullet_lists"], [{"num_bullets": 3}])["all"]
    assert check_prompt('```json\n{"a": 1}\n```', ["detectable_format:json_format"], [{}])["all"]
    assert check_prompt("all lowercase here", ["change_case:english_lowercase"], [{}])["all"]
    assert check_prompt("Text\nP.S. bye", ["detectable_content:postscript"], [{"postscript_marker": "P.S."}])["all"]
    # An unknown id or an unsupported language is left unscored, never guessed.
    r = check_prompt("x", ["made_up:id"], [{}])
    assert r["unknown"] == ["made_up:id"] and not r["all"]
    assert check_prompt("x", ["language:response_language"], [{"language": "kn"}])["unknown"]
    assert len(CHECKERS) == 25


def test_judge_needs_a_separate_model_and_reads_the_rating():
    rows = [{"prompt": ["Write a haiku about rain."], "category": "writing"}]
    judge = _ask(lambda p: "Vivid and on topic. Rating: [[8]]")
    r = ge.run_judge(_ask(lambda p: "Soft rain on the roof..."), rows, judge)
    assert r["summary"]["judge_score"] == 0.8 and r["scores"]["judge_score"] == [0.8]
    try:
        ge.run_judge(_ask(lambda p: "x"), rows, None)
    except ValueError:
        pass
    else:
        raise AssertionError("judge without a judge model")


def test_cli_suite_names_are_unique_and_match_the_runners():
    from neuralgtr import cli
    from neuralgtr.evals.skill_evals import SUITES

    assert set(cli.GENERAL_SUITE_NAMES) == set(ge.RUNNERS) == set(ge.BENCHMARKS)
    assert not set(cli.GENERAL_SUITE_NAMES) & set(cli.OWN_SUITE_NAMES)
    assert set(cli.SKILL_SUITE_NAMES) == set(SUITES)
    assert cli._suite_list(["all", "gsm8k", "behavior"]) == [*cli.OWN_SUITE_NAMES, "gsm8k"]
    assert cli._suite_list(["general"]) == cli.GENERAL_SUITE_NAMES
