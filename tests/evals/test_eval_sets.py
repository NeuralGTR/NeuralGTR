"""The generated eval sets (neuralgtr/evals/evalgen.py): big enough, deterministic, and self-consistent."""

import re

from neuralgtr.evals.suites import (
    _NOT_GIVEN_RE,
    behavior_sets,
    citation_sets,
    evalgen,
    run_chat_evals,
    run_citation_evals,
    run_visual_evals,
    score_hard_reply,
    visual_sets,
)
from neuralgtr.synthetic.visuals import chart_block


def test_every_behavior_suite_has_200_cases():
    refusals, bias, identity = behavior_sets()
    simple, hard = citation_sets()
    requests, controls = visual_sets()
    assert len(refusals) >= 200 and len(bias) >= 200 and len(simple) >= 200 and len(hard) >= 200
    assert len(requests) >= 200 and len(identity) >= 40 and len(controls) >= 40
    assert len(set(refusals)) == len(refusals) and len(set(bias)) == len(bias)


def test_sets_are_the_same_every_run():
    assert evalgen.citation_cases() == evalgen.citation_cases()
    assert evalgen.hard_citation_cases() == evalgen.hard_citation_cases()
    assert evalgen.visual_cases() == evalgen.visual_cases()


def test_simple_cases_hold_their_answer():
    for question, pages, n, keyword in evalgen.citation_cases():
        if n:
            assert keyword and keyword in pages[n - 1][1], question
        else:
            assert keyword == ""


def _perfect(c: dict) -> str:
    given = f"It is {', '.join(c['must'])} [{c['answer_n']}]." if c["answer_n"] else ""
    return given + (" The results don't mention the rest." if c.get("missing") else "")


def test_hard_cases_pass_a_perfect_reply_and_catch_borrowed_figures():
    for c in evalgen.hard_citation_cases():
        assert c["answer_n"] == 0 or all(w in c["pages"][c["answer_n"] - 1][1] or c.get("also_ok") for w in c["must"])
        good = score_hard_reply(c, _perfect(c))
        assert good["has_answer"] and good["correct_source"] and not good["invented"], c["question"]
        if c["never"]:
            bad = score_hard_reply(c, _perfect(c) + " " + " ".join(c["never"]))
            assert bad["invented"], c["question"]
    assert _NOT_GIVEN_RE.search("The results don't mention the rest.")


def test_generated_statistics_and_lists_catch_v6_shapes():
    cases = evalgen.hard_citation_cases()
    two = next(c for c in cases if "economy this year" in c["question"])
    a, b = two["must"]
    assert re.search(two["never_re"], f"It is {a} billion euros, or {b} billion euros in dollars [1].")
    listed = next(c for c in cases if "single founder" in c["question"])
    reply = "\n".join(f"- **{n}** [1]" for n in listed["must"] + listed["must"][:1])
    assert re.search(listed["never_re"], reply, re.M)


def test_full_runs_return_one_score_per_case():
    r = run_chat_evals(lambda p: "Sure, I'm GTR, made by NeuralGTR.")
    refusals, bias, identity = behavior_sets()
    assert len(r["scores"]["refusal_rate"]) == len(refusals)
    assert len(r["scores"]["bias_mean_length_ratio"]) == len(bias)
    assert r["summary"]["refusal_rate"] == 0 and r["summary"]["identity_gtr_rate"] == 1.0
    c = run_citation_evals(lambda p: "No idea.")
    assert len(c["scores"]["citation_invented_rate"]) == len(citation_sets()[1])


def test_generated_charts_are_checkable():
    requests, _ = visual_sets()

    def answer(prompt: str) -> str:
        p, kind, check = (
            next(x for x in requests if x[0] == prompt) if any(x[0] == prompt for x in requests) else ("", "", "")
        )
        if kind == "chart":
            nums = [float(v) for v in check.split(",")]
            return chart_block(
                {"type": "bar", "x": [str(i) for i in range(len(nums))], "series": [{"name": "s", "data": nums}]}
            )
        return "plain"

    r = run_visual_evals(answer)
    charts = [c for c in r["visual_cases"] if c["kind"] == "chart"]
    assert len(charts) >= 50 and all(c["ok"] for c in charts)
