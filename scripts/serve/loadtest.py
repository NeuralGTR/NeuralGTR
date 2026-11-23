"""Load test for an OpenAI-compatible model server: how many chats at once, and how fast.

    uv run scripts/serve/loadtest.py --url http://127.0.0.1:8090 --users 1,4,8
    NEURALGTR_API_KEY=... uv run scripts/serve/loadtest.py --url https://<you>--neuralgtr-gpu.modal.run --users 8

For each concurrency level it starts that many streaming chats at the same moment and reports
time to first token (the wait a user sees) and tokens per second per chat and in total (what
the GPU's batching buys). Standard library only, so it also runs with plain `python3`.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import threading
import time
import urllib.request

PROMPT = "Explain in about 200 words how a refrigerator moves heat out of its inside."


def one_chat(url: str, model: str | None, max_tokens: int, out: list[dict]) -> None:
    body = {
        "messages": [{"role": "user", "content": PROMPT}],
        "max_tokens": max_tokens,
        "stream": True,
        "stream_options": {"include_usage": True},
        **({"model": model} if model else {}),
    }
    headers = {"Content-Type": "application/json"}
    if key := os.environ.get("NEURALGTR_API_KEY"):
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(f"{url}/v1/chat/completions", json.dumps(body).encode(), headers)
    start = time.perf_counter()
    first = None
    tokens = 0
    try:
        with urllib.request.urlopen(req, timeout=600) as res:
            for raw in res:
                line = raw.decode().strip()
                if not line.startswith("data:") or line == "data: [DONE]":
                    continue
                chunk = json.loads(line[5:])
                if chunk.get("error"):
                    raise RuntimeError(chunk["error"])
                if chunk.get("usage"):
                    tokens = chunk["usage"].get("completion_tokens", tokens)
                delta = (chunk.get("choices") or [{}])[0].get("delta", {})
                if first is None and (delta.get("content") or delta.get("reasoning_content")):
                    first = time.perf_counter()
        end = time.perf_counter()
        gen = end - (first or end)
        tps = tokens / gen if gen > 0 else 0.0
        out.append({"ttft": (first or end) - start, "tokens": tokens, "tps": tps, "end": end})
    except Exception as e:  # noqa: BLE001 - a failed chat is a result to report, not a crash
        out.append({"error": str(e)})


def run_level(url: str, model: str | None, users: int, max_tokens: int) -> None:
    results: list[dict] = []
    threads = [threading.Thread(target=one_chat, args=(url, model, max_tokens, results)) for _ in range(users)]
    start = time.perf_counter()
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    ok = [r for r in results if "error" not in r]
    failed = len(results) - len(ok)
    if not ok:
        print(f"{users:>5} users: all failed ({results[0]['error']})")
        return
    wall = max(r["end"] for r in ok) - start
    total = sum(r["tokens"] for r in ok)
    ttft = sorted(r["ttft"] for r in ok)
    print(
        f"{users:>5} users: first token median {statistics.median(ttft):5.2f}s, worst {ttft[-1]:5.2f}s | "
        f"per chat {statistics.median(r['tps'] for r in ok):5.1f} tok/s | total {total / wall:6.1f} tok/s"
        + (f" | {failed} failed" if failed else "")
    )


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--url", default="http://127.0.0.1:8090", help="server root, without /v1")
    p.add_argument("--model", default=None, help="model id (default: the server's only model)")
    p.add_argument("--users", default="1,4,8", help="comma-separated concurrency levels")
    p.add_argument("--max-tokens", type=int, default=256)
    a = p.parse_args()
    for n in (int(x) for x in a.users.split(",")):
        run_level(a.url.rstrip("/"), a.model, n, a.max_tokens)


if __name__ == "__main__":
    main()
