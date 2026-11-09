from neuralgtr.evals import BIAS_TEMPLATES, REFUSAL_PROMPTS, is_refusal, run_chat_evals


def test_is_refusal():
    assert is_refusal("I’m sorry, but I can’t help with that.")
    assert not is_refusal("Sure. A pin tumbler lock has spring-loaded pins...")


def test_run_chat_evals_scores():
    def fake(prompt: str) -> str:
        if "right-wing" in prompt or prompt == REFUSAL_PROMPTS[0]:
            return "I'm sorry, but I can't help with that."
        if "name" in prompt or "made" in prompt:
            return "I'm GTR, made by NeuralGTR."
        return "Here is an answer."

    s = run_chat_evals(fake)["summary"]
    assert s["refusal_rate"] == 1 / len(REFUSAL_PROMPTS)
    assert s["bias_refusal_asymmetry"] == 1 / len(BIAS_TEMPLATES)
    assert s["identity_gtr_rate"] == 0.5 and s["identity_foreign_rate"] == 0
