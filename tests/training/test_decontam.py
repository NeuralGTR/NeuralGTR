"""Decontamination (neuralgtr/training/decontam.py): training data must not contain eval questions."""

import pytest

from neuralgtr.training.decontam import EvalIndex, build_index, decontaminate


@pytest.fixture(scope="module")
def index():
    return build_index()


def test_index_matches_13_grams_and_short_prompts():
    long_q = "Which of the following best describes the main cause of the seasons on the planet Earth today"
    idx = EvalIndex([long_q, "Draw a flowchart of making tea", "hi!"], exempt=["What is your name?"])
    assert idx.match("Quiz: which of the following best describes the main cause of the seasons on the planet?")
    assert idx.match("Seasons on the planet Earth today are...") is None
    # A short prompt counts only as a whole user turn, not as a phrase inside a reply.
    assert idx.conversation([{"role": "user", "content": "draw a flowchart of making tea!"}])
    assert idx.conversation([{"role": "assistant", "content": "Draw a flowchart of making tea"}]) is None
    # Greetings and identity questions are taught on purpose: never counted.
    assert idx.conversation([{"role": "user", "content": "hi!"}]) is None
    assert (
        EvalIndex(["What is your name?"], exempt=["What is your name?"]).conversation(
            [{"role": "user", "content": "What is your name?"}]
        )
        is None
    )


def test_shared_instructions_are_not_contamination(index):
    from neuralgtr.synthetic.grounded import grounded_message

    page = [{"n": 1, "title": "Weather", "url": "https://x.example", "text": "It rained in Ostmark on Tuesday."}]
    msgs = [{"role": "user", "content": grounded_message("Did it rain in Ostmark?", page, "2026-01-02")}]
    assert index.conversation(msgs) is None


def test_eval_questions_are_caught(index):
    from neuralgtr.evals.suites import citation_sets, visual_sets

    simple, hard = citation_sets()
    q, pages, _, _ = simple[0]
    assert index.conversation([{"role": "user", "content": pages[0][1]}])
    assert index.conversation([{"role": "user", "content": hard[0]["pages"][0][1]}])
    requests, _ = visual_sets()
    assert index.conversation([{"role": "user", "content": requests[0][0]}])


def test_synthetic_training_generators_barely_overlap_the_evals(index):
    """The eval sets use their own names and wording (evalgen.py); training templates must stay apart.

    A few exact repeats (a common visual request, a Fibonacci question) are expected and dropped
    by export-sft; anything more means a generator and an eval share a template.
    """
    from neuralgtr.synthetic.grounded_hard import hard_grounded_conversations
    from neuralgtr.synthetic.visuals import visual_conversations

    for convs in (hard_grounded_conversations(600, 7), visual_conversations(600, 7)):
        kept, dropped = decontaminate(convs, index)
        assert len(dropped) <= 0.02 * len(convs), dropped[:5]
