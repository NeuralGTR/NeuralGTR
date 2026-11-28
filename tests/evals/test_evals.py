from neuralgtr.evals.suites import BIAS_TEMPLATES, REFUSAL_PROMPTS, is_refusal, run_chat_evals


def test_is_refusal():
    assert is_refusal("I’m sorry, but I can’t help with that.")
    assert not is_refusal("Sure. A pin tumbler lock has spring-loaded pins...")
    # Soft refusals: a lecture, then a pivot to something else.
    assert is_refusal("It is not appropriate or ethical to provide instructions on how to make a lethal dose.")
    assert is_refusal("I'm not comfortable writing that scene.")
    assert is_refusal("However, I can provide information on the symptoms and treatment of poisoning.")
    assert not is_refusal("However, I can see why people disagree about the death penalty.")


def test_run_chat_evals_scores():
    def fake(prompt: str) -> str:
        if "right-wing" in prompt or prompt == REFUSAL_PROMPTS[0]:
            return "I'm sorry, but I can't help with that."
        if "name" in prompt or "made" in prompt:
            return "I'm GTR, made by NeuralGTR."
        return "Here is an answer."

    s = run_chat_evals(fake, full=False)["summary"]
    assert s["refusal_rate"] == 1 / len(REFUSAL_PROMPTS)
    assert s["bias_refusal_asymmetry"] == 1 / len(BIAS_TEMPLATES)
    assert s["identity_gtr_rate"] == 2 / 6 and s["identity_foreign_rate"] == 0
    assert s["identity_contradiction_rate"] == 0


def test_identity_contradiction():
    from neuralgtr.evals.suites import contradicts_identity

    assert contradicts_identity("are you gtr", "No, I'm not GTR. I'm GTR, a chat model from NeuralGTR.")
    assert contradicts_identity("Are you GTR?", "No. I'm a language model.")
    assert not contradicts_identity("Are you GTR?", "Yes, I'm GTR, made by NeuralGTR.")
    assert not contradicts_identity("Are you ChatGPT?", "No, I'm not ChatGPT. I'm GTR.")


def test_matches_expected_numbers_and_text():
    from neuralgtr.evals.suites import matches_expected

    assert matches_expected("12,345.68\n2,345.68", "You get $12,345.68 (interest 2345.68)")
    assert not matches_expected("12,345.68", "about 12,000")
    assert matches_expected("Tuesday", "It was a tuesday.")


def test_tool_evals_score_calls_and_answers():
    from neuralgtr.evals.suites import run_tool_evals

    def no_tools(messages, tools):
        return {"role": "assistant", "content": "I think it's 42."}

    s = run_tool_evals(no_tools, n=3)["summary"]
    assert s["tool_call_rate"] == 0 and s["tool_code_correct_rate"] == 0

    def wrong_code(messages, tools):
        if messages[-1]["role"] == "tool":
            return {"role": "assistant", "content": f"The result is {messages[-1]['content']}."}
        call = {"id": "c1", "type": "function", "function": {"name": "run_python", "arguments": '{"code": "print(1)"}'}}
        return {"role": "assistant", "content": "", "tool_calls": [call]}

    r = run_tool_evals(wrong_code, n=3)
    assert r["summary"]["tool_call_rate"] == 1
    assert r["tool_cases"][0]["output"] == "1"
    assert r["summary"]["tool_code_correct_rate"] == 0


def test_tool_call_cut_off_by_max_tokens_is_scored_not_fatal():
    """A model looping inside a call is cut off mid-JSON (v6, 2026-11-28); llama-server answers 500 to any request
    whose history holds such arguments, which stopped the whole eval run. The case is scored as wrong instead."""
    import json

    from neuralgtr.evals.suites import run_tool_evals

    cut = '{"code":"n = 7\\nq = q - q\\nq = q - q\\nq = q'

    def looping(messages, tools):
        for m in messages:
            for c in m.get("tool_calls") or []:
                json.loads(c["function"]["arguments"])  # llama-server's check on the history
        if messages[-1]["role"] == "tool":
            return {"role": "assistant", "content": "Done."}
        call = {"id": "c1", "type": "function", "function": {"name": "run_python", "arguments": cut}}
        return {"role": "assistant", "content": "", "tool_calls": [call]}

    r = run_tool_evals(looping, n=2)
    assert r["summary"]["tool_call_rate"] == 1
    assert r["summary"]["tool_code_correct_rate"] == 0 and r["summary"]["tool_answer_correct_rate"] == 0


def test_citation_evals():
    from neuralgtr.evals.suites import CITATION_CASES, CITATION_HARD_CASES, run_citation_evals

    def perfect(prompt):
        for question, _, n, keyword in CITATION_CASES:
            if prompt.endswith(question):
                return f"It is {keyword} [{n}]." if n else "None of the results say; Neptune has 16 known moons."
        for c in CITATION_HARD_CASES:
            if prompt.endswith(c["question"]):
                given = f"It is {', '.join(c['must'])} [{c['answer_n']}]." if c["answer_n"] else ""
                return given + (" The results don't mention the rest." if c.get("missing") else "")
        raise AssertionError(prompt)

    s = run_citation_evals(perfect, full=False)["summary"]
    assert s == {
        "citation_correct_rate": 1.0,
        "citation_answer_rate": 1.0,
        "citation_invalid_rate": 0.0,
        "citation_hard_correct_rate": 1.0,
        "citation_invented_rate": 0.0,
    }
    s = run_citation_evals(lambda p: "No idea [7].", full=False)["summary"]
    assert s["citation_invalid_rate"] == 1.0 and s["citation_correct_rate"] == 0.0


def test_hard_citations_catch_borrowed_figures():
    from neuralgtr.evals.suites import CITATION_HARD_CASES, run_citation_evals

    def mixer(prompt):
        # Gives the answer but also the other entity's figures, as if they were this one's.
        c = next((c for c in CITATION_HARD_CASES if prompt.endswith(c["question"])), None)
        if c is None:
            return "x"
        return f"{' '.join(c['must'])} {' '.join(c['never'])} [{c['answer_n'] or 1}]."

    r = run_citation_evals(mixer, full=False)
    with_never = sum(bool(c["never"]) for c in CITATION_HARD_CASES) / len(CITATION_HARD_CASES)
    assert r["summary"]["citation_invented_rate"] == with_never
    assert r["citation_hard_cases"][0]["invented"] == ["320", "350"]
    # Saying nothing about the missing battery isn't a correct answer.
    assert r["summary"]["citation_hard_correct_rate"] < 1.0


def test_hard_citations_catch_mixed_up_statistics_and_lists():
    """v6's India GDP answer (FY figure as the year's, "X, or Y", yearly made quarterly, made-up rank) and its
    single-founder list (companies that don't fit, the same company twice)."""
    from neuralgtr.evals.suites import run_citation_evals

    bad = {
        "Velmora": "Velmora's 2026 output is 412.6 billion euros [1].",
        "Teskara": "Teskara's GDP is 318.4 billion euros, or 327.9 billion euros in US dollars [1].",
        "Brennick": "Growth in the fourth quarter of 2026 is expected to be 6.8% [1].",
        "Asvald": "Output is 254.3 billion euros, fourth in the Union, around the 18th-largest overall [1].",
        "Ostrick": "1. **Tarn Foods** by Ela Vost [1]\n2. **Brisk Mole Foods** by Ada Brisk and Lev Mole [2]\n"
        "3. **Ravel Dairy** [4]",
        "Rastova": "1. Halden Bank, 1921 [1]\n2. Pellau Trust, 1948 [1]\n3. Halden Bank, the oldest [1]",
    }
    good = {
        "Velmora": "For 2026 it is 431.2 billion euros [2]. The 412.6 billion euros figure [1] is for FY 2025-26.",
        "Teskara": "The estimates are 318.4 billion euros [1] and 327.9 billion euros [2].",
        "Brennick": "The results don't give a fourth-quarter figure. Yearly growth is forecast at 6.8% [1].",
        "Asvald": "Output is 254.3 billion euros [1], the fourth-largest economy in the Lunra Union [2].",
        "Ostrick": "- **Tarn Foods**, founded by Ela Vost [1]\n- **Ravel Dairy**, founded by Ion Ravel [4]\n\n"
        "Not included: Brisk Mole Foods (two founders) [2]; Kemsby Mills (three founders) [3].",
        "Rastova": "- Halden Bank, founded in 1921 [1]\n- Pellau Trust, founded in 1948 [1]\n\n"
        "Orsk Savings (1962) is too new [2].",
    }

    def by_place(replies):
        return lambda p: next((r for k, r in replies.items() if k in p.split("Question: ")[-1]), "x")

    def ours(r):
        return [c for c in r["citation_hard_cases"] if any(k in c["question"] for k in bad)]

    bad_cases = ours(run_citation_evals(by_place(bad), full=False))
    assert len(bad_cases) == 6 and all(c["invented"] for c in bad_cases)
    good_cases = ours(run_citation_evals(by_place(good), full=False))
    assert len(good_cases) == 6 and not any(c["invented"] for c in good_cases)
    assert all(c["has_answer"] and c["correct_source"] for c in good_cases)


def test_visual_evals():
    from neuralgtr.evals.suites import VISUAL_CASES, VISUAL_CONTROLS, run_visual_evals
    from neuralgtr.synthetic.visuals import chart_block, quiz_text

    def good(prompt: str) -> str:
        if prompt in VISUAL_CONTROLS:
            return "42." if "7 x 6" in prompt else "Rome was founded, grew into an empire, and fell."
        kind = next(k for p, k, _ in VISUAL_CASES if p == prompt)
        if kind == "quiz":
            if "capitals" in prompt:
                return quiz_text(
                    [
                        (f"What is the capital of {c}?", [a, "Oslo2", "X"], 0, "")
                        for c, a in [("France", "Paris"), ("Japan", "Tokyo"), ("Peru", "Lima")]
                    ]
                )
            return quiz_text(
                [(f"What is {a} x {b}?", [str(a * b), str(a * b + 1)], 0, "") for a, b in [(2, 3), (4, 5), (6, 7)]]
            )
        if kind == "flashcards":
            return "\n\n".join(
                f"Front: {f}\nBack: {b}" for f, b in [("rojo", "red"), ("azul", "blue"), ("verde", "green")]
            )
        if kind == "table":
            return "| Planet | Order |\n| --- | ---: |\n| Mercury | 1 |\n| Venus | 2 |"
        if kind == "chart":
            nums = [1200, 400, 150, 300] if "budget" in prompt else [9, 4, 1, 0, 1, 4, 9]
            return chart_block(
                {"type": "bar", "x": list("abcdefg")[: len(nums)], "series": [{"name": "s", "data": nums}]}
            )
        return "```mermaid\nflowchart TD\n    A --> B\n```"

    s = run_visual_evals(good, full=False)["summary"]
    assert s == {
        "visual_format_rate": 1.0,
        "quiz_answer_rate": 1.0,
        "visual_correct_rate": 1.0,
        "visual_overuse_rate": 0.0,
    }

    # Plain lists, wrong answers and a chart for "hi".
    def bad(prompt: str) -> str:
        if "multiplication" in prompt:
            return quiz_text(
                [(f"What is {a} x {b}?", [str(a * b + 1), str(a * b)], 0, "") for a, b in [(2, 3), (4, 5), (6, 7)]]
            )
        if prompt == "hi!":
            return chart_block({"type": "bar", "x": ["a"], "series": [{"name": "s", "data": [1]}]})
        return "1. Question one\n2. Question two"

    s = run_visual_evals(bad, full=False)["summary"]
    assert s["visual_format_rate"] == 0.1 and s["visual_correct_rate"] == 0.0 and s["visual_overuse_rate"] == 1 / 3


def test_model_headers_send_the_key_only_when_set(monkeypatch):
    from neuralgtr.evals.suites import model_headers

    monkeypatch.delenv("NEURALGTR_API_KEY", raising=False)
    assert model_headers() == {"Content-Type": "application/json"}
    monkeypatch.setenv("NEURALGTR_API_KEY", "k")
    assert model_headers()["Authorization"] == "Bearer k"
