"""A frozen test set from real queries and real search results, never used for training.

The synthetic citation evals (``evals.py``, ``evalgen.py``) use made-up facts on short, clean
pages. v6's worst failure (India's GDP, Nov 2026) came from long, noisy real pages, which no
synthetic case looks like. This set is built the way labs build held-out sets: real queries,
real SearXNG results (and optionally the pages' text, as the web app reads them), saved **once**
and never regenerated, then labeled by hand.

1. Freeze: ``neuralgtr freeze-search-set --queries evals/real-search/queries.txt --out
   data/evals/real-search-v1.jsonl`` runs each query through SearXNG and stores the results
   exactly as the model will see them, with today's date. Run it once; afterwards the file
   only changes by labeling.
2. Label: for each line, fill in what a correct answer must contain (``must``), the figures
   or names it must not give (``never``, e.g. last year's figure on the same page), whether
   part of the question has no answer in the results (``missing``), which sources answer it
   (``answer_n``, ``also_ok``), and set ``labeled: true``. Unlabeled lines are skipped.
3. Evaluate: ``neuralgtr eval-chat --suite real-search --real-set data/evals/real-search-v1.jsonl``.
   The report records the file's SHA-256, so two reports are comparable only if it matches.

The set holds third-party page text, so it lives under ``data/`` (gitignored, like all
data), not in the repository; ``export-sft`` and ``prepare`` check training data against it
(``neuralgtr/training/decontam.py``). Queries in ``queries.txt`` are written by hand: never copy users'
chats into it without their consent.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import html
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from neuralgtr.evals.stats import rates
from neuralgtr.evals.suites import Complete, pmap, score_hard_reply
from neuralgtr.synthetic.grounded import grounded_message

PAGE_CHARS = 1500  # the web app's excerpt budget per source (NEURALGTR_SEARCH_CHARS)
USER_AGENT = "NeuralGTR-eval/1.0"


def _public_host(url: str) -> bool:
    """True if every address the host resolves to is public (no loopback, private or link-local)."""
    host = urllib.parse.urlparse(url).hostname
    if not host or urllib.parse.urlparse(url).scheme not in ("http", "https"):
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            return False
    return True


def page_text(raw: str) -> str:
    """Readable text of an HTML page: scripts, styles and tags removed, whitespace collapsed."""
    raw = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer|header)\b.*?</\1>", " ", raw)
    raw = re.sub(r"(?s)<[^>]+>", " ", raw)
    return re.sub(r"\s+", " ", html.unescape(raw)).strip()


class _PublicRedirects(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only to a public host (the same check as the first request)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _public_host(newurl):
            raise urllib.error.HTTPError(newurl, code, "redirect to a non-public host", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(_PublicRedirects)


def fetch_page(url: str, chars: int = PAGE_CHARS, timeout: float = 15) -> str:
    """The first ``chars`` characters of a public page's text ("" if it can't be read)."""
    if not _public_host(url):
        return ""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with _OPENER.open(req, timeout=timeout) as r:
            if "html" not in r.headers.get("Content-Type", ""):
                return ""
            return page_text(r.read(2_000_000).decode("utf-8", "replace"))[:chars]
    except (OSError, ValueError):
        return ""


def searxng(query: str, url: str, k: int = 5, timeout: float = 20) -> list[dict[str, str]]:
    """The top ``k`` results from a SearXNG instance's JSON API (title, url, snippet, published)."""
    q = urllib.parse.urlencode({"q": query, "format": "json"})
    with urllib.request.urlopen(f"{url.rstrip('/')}/search?{q}", timeout=timeout) as r:
        results = json.load(r).get("results", [])
    return [
        {
            "title": x.get("title", ""),
            "url": x.get("url", ""),
            "snippet": x.get("content", ""),
            "published": (x.get("publishedDate") or "")[:10],
        }
        for x in results[:k]
    ]


def freeze(queries: list[str], out: str | Path, searxng_url: str, fetch: bool = True, k: int = 5) -> Path:
    """Search every query once and write the unlabeled set (existing questions are kept as they are)."""
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    done = {json.loads(ln)["question"] for ln in out.read_text().splitlines() if ln.strip()} if out.exists() else set()
    today = dt.date.today().isoformat()
    next_id = len(done)
    with out.open("a") as f:
        for q in queries:
            if q in done:
                continue
            next_id += 1
            done.add(q)
            sources = []
            for n, r in enumerate(searxng(q, searxng_url, k), 1):
                text = (fetch_page(r["url"]) if fetch else "") or r["snippet"]
                if r["published"]:
                    text = f"Published: {r['published']}\n{text}"
                sources.append({"n": n, "title": r["title"], "url": r["url"], "text": text})
            row = {
                "id": f"rs-{next_id:04d}",
                "question": q,
                "today": today,
                "sources": sources,
                "answer_n": 0,
                "also_ok": [],
                "must": [],
                "never": [],
                "missing": False,
                "labeled": False,
                "note": "",
            }
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    return out


def load(path: str | Path) -> tuple[list[dict], str]:
    """(labeled cases, SHA-256 of the file)."""
    data = Path(path).read_bytes()
    rows = [json.loads(ln) for ln in data.decode().splitlines() if ln.strip()]
    return [r for r in rows if r.get("labeled")], hashlib.sha256(data).hexdigest()


def run_real_search_evals(complete: Complete, path: str | Path) -> dict[str, Any]:
    cases, sha = load(path)
    if not cases:
        raise ValueError(f"{path}: no labeled cases yet (set labeled: true after filling in must/never)")

    def one(c: dict) -> dict:
        reply = complete(grounded_message(c["question"], c["sources"], c["today"]))
        scored = score_hard_reply(c, reply)
        cited = set(scored["cited"])
        scored |= {
            "id": c["id"],
            "invalid": sorted(n for n in cited if not 1 <= n <= len(c["sources"])),
            "ok": scored["correct_source"] and scored["has_answer"] and not scored["invented"],
        }
        return scored

    results = pmap(one, cases)
    out = rates(
        {
            "real_search_correct_rate": (results, "ok"),
            "real_search_invented_rate": (results, "invented"),
            "real_search_invalid_rate": (results, "invalid"),
        }
    )
    return out | {
        "real_search_set": {"path": str(path), "sha256": sha, "cases": len(cases)},
        "real_search_cases": results,
    }
