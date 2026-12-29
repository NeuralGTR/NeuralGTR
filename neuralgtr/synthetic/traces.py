"""Self-distilled reasoning traces for Think mode (v8 plan A4, docs/models/model-versions.md).

The base model, in thinking mode, answers our own math and code prompts; a trace is kept only
if its answer is right (math: the same number as the twice-checked answer; code: the tests
pass). No outside model's outputs, so no licence or identity question. Three steps:

1. ``write_prompts``: the prompts with their checks -> ``prompts.jsonl`` (here, with the repo).
2. ``generate``: send them to any OpenAI-compatible server with thinking on -> ``raw.jsonl``.
   Standard library only, so it also runs as a Kaggle cell (scripts/kaggle/traces.py) with
   just this file; it resumes, skipping ids already in ``raw.jsonl``.
3. ``check``: keep the right ones -> ``traces.jsonl``; ``sft.traces_file`` puts them in the mix
   as ``<think>...</think>`` replies (the chat template keeps the reasoning for the final reply).
"""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Qwen's recommended sampling for thinking mode.
SAMPLING = {"temperature": 0.6, "top_p": 0.95, "top_k": 20, "min_p": 0.0}
MAX_TOKENS = 6000
MAX_REASONING_CHARS = 9000  # longer traces don't fit beside the reply in a 4,096-token row


def write_prompts(path: str | Path, n_math: int = 800, seed: int = 4242) -> int:
    """Math problems (their own seed, apart from the math rows) and every Python code task."""
    from neuralgtr.synthetic.coding import code_tasks
    from neuralgtr.synthetic.mathgen import _final, math_problems

    rows = [
        {"id": f"math-{i}", "kind": "math", "prompt": p.question, "answer": _final(p).removeprefix("Answer: ")}
        for i, p in enumerate(math_problems(n_math, seed=seed))
    ]
    rows += [
        {"id": f"code-{t['name']}", "kind": "code", "prompt": t["prompt"], "tests": t["tests"]} for t in code_tasks()
    ]
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return len(rows)


def _ask(url: str, model: str, prompt: str, key: str | None, timeout: float) -> dict:
    body = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": MAX_TOKENS,
        "chat_template_kwargs": {"enable_thinking": True},
        **SAMPLING,
    }
    req = urllib.request.Request(
        url.rstrip("/") + "/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", **({"authorization": f"Bearer {key}"} if key else {})},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 -- a server the operator chose
        d = json.load(r)
    c = d["choices"][0]
    m = c["message"]
    return {
        "reasoning": m.get("reasoning_content") or "",
        "content": m.get("content") or "",
        "finish": c["finish_reason"],
    }


def generate(
    prompts: str | Path,
    raw: str | Path,
    urls: list[str],
    model: str = "base",
    concurrency: int = 8,
    key: str | None = None,
    timeout: float = 1800,
) -> int:
    """Answer every prompt not yet in ``raw`` (thinking on), spread over ``urls``; returns how many were added."""
    todo = [json.loads(x) for x in open(prompts)]
    done = {json.loads(x)["id"] for x in open(raw)} if Path(raw).exists() else set()
    todo = [p for p in todo if p["id"] not in done]
    lock = threading.Lock()
    added = 0
    start = time.time()

    def one(i: int, p: dict) -> None:
        nonlocal added
        try:
            out = _ask(urls[i % len(urls)], model, p["prompt"], key, timeout)
        except Exception as e:  # noqa: BLE001 -- a failed prompt is retried on the next run
            print(f"[traces] {p['id']}: {e}")
            return
        with lock, open(raw, "a") as f:
            f.write(json.dumps({"id": p["id"], **out}, ensure_ascii=False) + "\n")
            added += 1
            if added % 25 == 0:
                rate = added / (time.time() - start) * 3600
                print(f"[traces] {added:,}/{len(todo):,} ({rate:,.0f} per hour)")

    with ThreadPoolExecutor(concurrency * len(urls)) as pool:
        list(pool.map(one, range(len(todo)), todo))
    print(f"[traces] added {added:,}; {len(done) + added:,} in {raw}")
    return added


_NUM = re.compile(r"-?\$?\d[\d,]*(?:\.\d+)?(?:/\d+)?")


def _numbers(s: str) -> list[str]:
    return [x.replace("$", "").replace(",", "") for x in _NUM.findall(s)]


def math_ok(content: str, answer: str) -> bool:
    """The reply's final answer states the checked answer: its numbers (all of them, in order) or
    its text appear in the last bold or "answer" line."""
    lines = [ln for ln in content.strip().splitlines() if ln.strip()]
    if not lines:
        return False
    tail = next((ln for ln in reversed(lines) if "**" in ln or re.search(r"answer", ln, re.I)), lines[-1])
    want = _numbers(answer)
    if want:
        got = _numbers(tail)
        it = iter(got)
        return all(any(_same(w, g) for g in it) for w in want)
    return answer.lower().strip(".") in tail.lower()


def _same(a: str, b: str) -> bool:
    if a == b:
        return True
    try:
        from fractions import Fraction

        x, y = Fraction(a), Fraction(b)
        return abs(x - y) <= max(Fraction(6, 1000), abs(x) / 1000)  # a rounding step, not a different answer
    except (ValueError, ZeroDivisionError):
        return False


def _last_code(content: str) -> str | None:
    blocks = re.findall(r"```(?:python|py)?\n(.*?)```", content, re.S)
    return blocks[-1] if blocks else None


def check(prompts: str | Path, raw: str | Path, out: str | Path) -> dict:
    """Keep the traces whose answer is right; write them as conversations to ``out``."""
    from neuralgtr.synthetic.coding import run_programs
    from neuralgtr.training.data import keep_conversation

    by_id = {p["id"]: p for p in map(json.loads, open(prompts))}
    rows = [json.loads(x) for x in open(raw)]
    stats = {"raw": len(rows), "not_finished": 0, "too_long": 0, "wrong": 0, "filtered": 0, "kept": 0}
    cands = []
    for r in rows:
        p = by_id.get(r["id"])
        if p is None:
            continue
        if r["finish"] != "stop" or not r["reasoning"].strip() or not r["content"].strip():
            stats["not_finished"] += 1
        elif len(r["reasoning"]) > MAX_REASONING_CHARS:
            stats["too_long"] += 1
        else:
            cands.append((p, r))
    code = [(p, r, _last_code(r["content"])) for p, r in cands if p["kind"] == "code"]
    progs = [{"code": c + "\n" + p["tests"]} for p, _, c in code if c]
    try:
        runs = run_programs(progs)
    except RuntimeError:  # one program took the runner down (os._exit, ...): run them one at a time
        runs = []
        for prog in progs:
            try:
                runs += run_programs([prog])
            except RuntimeError:
                runs.append({"ok": False})
    passed = {p["id"] for (p, _, c), res in zip([x for x in code if x[2]], runs, strict=True) if res["ok"]}
    kept = []
    for p, r in cands:
        ok = math_ok(r["content"], p["answer"]) if p["kind"] == "math" else p["id"] in passed
        if not ok:
            stats["wrong"] += 1
            continue
        reply = f"<think>\n{r['reasoning'].strip()}\n</think>\n\n{r['content'].strip()}"
        conv = [{"role": "user", "content": p["prompt"]}, {"role": "assistant", "content": reply}]
        if not keep_conversation(conv, True, True):
            stats["filtered"] += 1
            continue
        kept.append({"id": p["id"], "kind": p["kind"], "messages": conv})
    stats["kept"] = len(kept)
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w") as f:
        for k in kept:
            f.write(json.dumps(k, ensure_ascii=False) + "\n")
    return stats


def trace_conversations(path: str | Path) -> list[list[dict]]:
    """The checked traces in ``path`` as conversations (``sft.traces_file``)."""
    return [json.loads(x)["messages"] for x in open(path)]
