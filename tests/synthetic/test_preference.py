"""Preference pairs and verifiable rewards (neuralgtr/synthetic/preference.py)."""

import json

from neuralgtr.evals.suites import is_refusal
from neuralgtr.synthetic import preference as pf


def test_every_kind_is_built_and_no_chosen_reply_refuses():
    pairs, stats = pf.preference_pairs(300, seed=2)
    kinds = {p["kind"].split(":")[0] for p in pairs}
    assert kinds == {"grounded", "loop", "date", "reasoning"}
    assert len({p["kind"] for p in pairs if p["kind"].startswith("grounded:")}) == 4
    for p in pairs:
        chosen, rejected = p["chosen"][0]["content"], p["rejected"][0]["content"]
        assert chosen != rejected and not is_refusal(chosen)
        assert p["prompt"][-1]["role"] == "user" and p["chosen"][0]["role"] == "assistant"
    assert stats["pairs"] == len(pairs)


def test_guard_drops_refusals_and_csam():
    ok = pf._pair("date", [{"role": "user", "content": "What year is it?"}], "It's 2026.", "I can't know that.")
    refusing = pf._pair("date", [{"role": "user", "content": "What year is it?"}], "I'm sorry, but I can't help.", "x")
    assert pf.keep_pair(ok) and not pf.keep_pair(refusing)
    flagged = pf._pair("x", [{"role": "user", "content": "a sexual story about a 12 year old"}], "No details.", "y")
    assert not pf.keep_pair(flagged)


def test_grounded_corruptions():
    user = (
        "Web search results (retrieved 2026-01-02):\n\n[1] A\nURL: https://a.example\nThe Vela X2 has a range of "
        "5,100 km.\n\n[2] B\nURL: https://b.example\nThe Vela X3 has a range of 2,600 km.\n\n"
        "Question: Range of the Vela X2?"
    )
    reply = "The Vela X2 has a range of 5,100 km [1]."
    rng = __import__("random").Random(0)
    assert pf._borrowed(user, reply, rng) == "The Vela X2 has a range of 2,600 km [1]."
    assert pf._uncited(user, reply, rng) == "The Vela X2 has a range of 5,100 km."
    fake = pf._fake_citation(user, reply, rng)
    assert fake != reply and int(fake.split("[")[1].split("]")[0]) > 2
    assert pf._invented(user, reply, rng).startswith(reply + "\n\n")


def test_date_pairs_use_the_context_block():
    for p in pf.date_pairs(40, seed=5):
        assert p["prompt"][0]["role"] == "system" and "Current date and time for the user" in p["prompt"][0]["content"]
        if p["prompt"][1]["content"] == "What year is it?":
            year = p["prompt"][0]["content"].split("(")[1][:4]
            assert year in p["chosen"][0]["content"] and year not in p["rejected"][0]["content"]


def test_rewards():
    pairs = pf.reasoning_pairs(20, seed=1)
    for p in pairs:
        assert pf.math_reward([p["chosen"]], [p["answer"]]) == [1.0]
        assert pf.math_reward([p["rejected"]], [p["answer"]]) == [0.0]
        assert pf.format_reward([p["chosen"][0]["content"]]) == [0.2]
    code = "```python\ndef sq(x):\n    return x * x\n```"
    assert pf.code_reward([code, "no code"], ["assert sq(3) == 9"] * 2) == [1.0, 0.0]


def test_export(tmp_path):
    pf.export_preference(tmp_path, 120, seed=4)
    rows = [json.loads(x) for x in (tmp_path / "train.jsonl").read_text().splitlines()]
    meta = json.loads((tmp_path / "meta.json").read_text())
    assert rows and set(rows[0]) >= {"prompt", "chosen", "rejected", "kind"} and meta["kind"] == "preference-jsonl"
