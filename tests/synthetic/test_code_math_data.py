"""v8 coding and math SFT data (neuralgtr/synthetic/coding.py, mathgen.py): nothing unverified gets in."""

import ast
import random
from pathlib import Path

import pytest

from neuralgtr.evals.skill_evals import CODE_CASES, MATH_CASES, final_number
from neuralgtr.synthetic.coding import (
    JS_TASKS,
    PY_TASKS,
    REPEATS_PER_TASK,
    SQL_TASKS,
    Bug,
    PyTask,
    all_py_tasks,
    code_conversations,
    code_tasks,
    node_available,
    run_programs,
    verify_js,
    verify_py_tasks,
    verify_sql,
)
from neuralgtr.synthetic.mathgen import FAMILIES, _agree, math_conversations, math_problems

NOTEBOOK = Path(__file__).parents[2] / "scripts/kaggle/finetune.py"


@pytest.fixture(scope="module")
def checks():
    return verify_py_tasks(list(all_py_tasks()))


def test_every_python_task_is_verified(checks):
    tasks = all_py_tasks()
    names = [t.name for t in tasks]
    assert len(names) == len(set(names))
    assert len(tasks) > len(PY_TASKS) + 100  # the code_bank tasks are in
    for t in tasks:
        v = checks[t.name]
        assert v.solution_ok, t.name
        assert not t.clumsy or v.clumsy_ok, t.name
        assert not t.extension or v.extension_ok, t.name
        # Every bug really shows on its demo call, and the task's own tests catch it.
        assert all(v.bug_symptoms), (t.name, v.bug_symptoms)
        assert all(v.tests_catch_bug), t.name


def test_mutation_bugs_are_caught_by_the_tests_and_explained():
    from neuralgtr.synthetic.coding import mutation_bugs

    task = next(t for t in PY_TASKS if t.name == all_py_tasks()[0].name)
    bugs = mutation_bugs([task])[task.name]
    assert bugs
    v = verify_py_tasks([PyTask(**{**task.__dict__, "bugs": tuple(bugs)})])[task.name]
    assert all(v.tests_catch_bug)
    for b in bugs:
        assert b.code != task.code and b.why.startswith("The problem is this line:")
        ast.parse(b.code)


@pytest.mark.lang_builds
def test_other_language_tasks_build_and_their_bugs_fail():
    from neuralgtr.synthetic import code_langs as L

    langs = [lang for lang in L.LANGS if L.available(lang)]
    if not langs:
        pytest.skip("no compilers installed")
    names = [t.name for t in L.LANG_TASKS]
    assert len(names) == len(set(names))
    # One task with a bug per installed language (the full bank takes longer; export-sft runs all of it).
    picks = [next(t for t in L.LANG_TASKS if t.lang == lang and t.bug) for lang in langs]
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(len(picks)) as pool:
        results = list(pool.map(L._check_one, picks))
    for t, r in zip(picks, results, strict=True):
        assert r.ok, t.name
        assert r.bug_output and "/tmp" not in r.bug_output and "/var/folders" not in r.bug_output, t.name
        conv = L.fix_row(t, r.bug_output, random.Random(0))
        assert r.bug_output in conv[0]["content"] and t.code.rstrip() in conv[1]["content"]


def test_verifier_rejects_wrong_code():
    wrong = PyTask(
        "wrong",
        "double(x: int) -> int",
        "doubles x",
        "def double(x):\n    return x + 2\n",
        ("assert double(3) == 6",),
        "",
        (Bug("def double(x):\n    return x * 2\n", "double(3)", "no bug at all"),),
    )
    v = verify_py_tasks([wrong])["wrong"]
    assert not v.solution_ok  # so no row of this task is made
    # The symptom compares against the reference, so it shows what the reference does.
    assert v.bug_symptoms == ["`double(3)` returns `6`, but it should be `5`"]


def test_runner_isolates_errors_and_timeouts():
    out = run_programs(
        [
            {"code": "x = 1", "expr": "x + 1"},
            {"code": "raise KeyError('k')"},
            {"code": "while True:\n    pass", "timeout": 0.3},
        ]
    )
    assert out[0] == {"ok": True, "value": "2", "error": None}
    assert not out[1]["ok"] and out[1]["error"].startswith("KeyError")
    assert not out[2]["ok"] and "TimeoutError" in out[2]["error"]


def test_sql_and_javascript_tasks_run():
    assert all(verify_sql(s) for s in SQL_TASKS)
    if node_available():
        assert all(verify_js(j) for j in JS_TASKS)


def test_code_rows_are_unique_capped_and_cover_every_kind():
    convs = code_conversations(10_000, seed=3)
    keys = {str(c) for c in convs}
    assert len(keys) == len(convs)
    first_turns = [c[0]["content"] for c in convs]
    # No solution is shown more than REPEATS_PER_TASK times per kind.
    for t in PY_TASKS:
        writes = sum(
            1 for c in convs if c[1]["content"].count(t.code.rstrip()) and "**How it works:**" in c[1]["content"]
        )
        assert writes <= REPEATS_PER_TASK + (REPEATS_PER_TASK if t.extension else 0), t.name
    replies = "\n".join(c[-1]["content"] for c in convs)
    for mark in ("**How it works:**", "Fixed version:", "These tests cover", "cleaner code:", "```sql\n"):
        assert mark in replies, mark
    assert any(len(c) == 4 for c in convs)  # two-turn follow-ups
    assert all(c[0]["role"] == "user" and c[-1]["role"] == "assistant" for c in convs)
    assert len(first_turns) > 300


def test_fix_rows_show_the_real_symptom():
    convs = code_conversations(2000, seed=1)
    fixes = [c for c in convs if "Fixed version:" in c[1]["content"]]
    assert fixes
    for c in fixes:
        assert "raises `" in c[0]["content"] or "but it should be `" in c[0]["content"] or "\n```\n" in c[0]["content"]


def test_code_tasks_for_reasoning_traces_check_solutions():
    tasks = code_tasks()
    assert len(tasks) == len(all_py_tasks())
    by_name = {t.name: t for t in all_py_tasks()}
    results = run_programs([{"code": by_name[t["name"]].code + "\n" + t["tests"]} for t in tasks])
    assert all(r["ok"] for r in results)


def test_math_answers_are_checked_twice():
    r = random.Random(11)
    for name, family in FAMILIES.items():
        for _ in range(60):
            p = family(r)
            assert _agree(p.answer, p.check), (name, p.question, p.answer, p.check)


def test_math_conversations_end_with_a_parsable_answer():
    probs = math_problems(500, seed=2)
    assert len(probs) == 500 and len({p.question for p in probs}) == 500
    convs = math_conversations(500, seed=2)
    by_q = {p.question: p for p in probs}
    for c in convs:
        reply = c[1]["content"]
        assert "\n\n**Answer: " in reply and reply.endswith("**")
        q = next(p for qq, p in by_q.items() if c[0]["content"].startswith(qq))
        if not isinstance(q.answer, str):
            assert abs(final_number(reply) - float(q.answer)) <= max(1e-3, abs(float(q.answer)) * 2e-3)


def test_code_and_math_rows_stay_apart_from_the_evals():
    from neuralgtr.training.decontam import build_index, decontaminate

    index = build_index()
    for convs in (code_conversations(600, 7), math_conversations(600, 7)):
        kept, dropped = decontaminate(convs, index)
        assert len(dropped) <= 3, dropped[:3]
    bank = " ".join(t.sig for t in PY_TASKS)
    for _, prompt, _ in CODE_CASES:
        fn = prompt.split("`")[1].split("(")[0].replace("class ", "")
        assert f"{fn}(" not in bank, fn
    questions = {p.question for p in math_problems(1500, seed=0)}
    assert not questions & {q for q, _ in MATH_CASES}


def _kind():
    tree = ast.parse(NOTEBOOK.read_text())
    node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_kind")
    scope: dict = {}
    exec(compile(ast.Module(body=[node], type_ignores=[]), str(NOTEBOOK), "exec"), scope)
    return scope["_kind"]


def test_notebook_recognises_code_and_math_rows():
    kind = _kind()

    def row(c):
        return {"messages": c, "tools": "", "tool_messages": ""}

    assert all(kind(row(c)) == "code" for c in code_conversations(400, 5))
    assert all(kind(row(c)) == "math" for c in math_conversations(200, 5))
    chat = [{"role": "user", "content": "Tell me about Lisbon."}, {"role": "assistant", "content": "This is a city."}]
    assert kind(row(chat)) is None
