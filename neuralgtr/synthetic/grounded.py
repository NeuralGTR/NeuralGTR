"""Synthetic search-grounded conversations: teach the model to answer from web search
results and cite them as [n].

The web app's search layer (``web/src/lib/search/prompt.ts``, ``groundedMessage``)
puts numbered sources in front of the user's question. A model never trained on
that format often ignores the citation instructions. These examples are built from
real SFT conversations, without any extra model or network:

* the question is the conversation's user message;
* the answer's paragraphs become excerpts of numbered "pages", mixed with
  distractor pages taken from other conversations, in random order;
* the target answer is the original reply with ``[n]`` after each paragraph that
  came from source ``n``.

Some examples have only distractors; there the target is the plain reply, which
teaches the model to fall back on its own knowledge when results don't help.
URLs use the reserved ``.example`` domain, so nothing points at a real site.
"""

from __future__ import annotations

import datetime as dt
import random
import re

# Keep in sync with groundedMessage in web/src/lib/search/prompt.ts.
INSTRUCTIONS = [
    "Answer the question below directly and in full, using these results where they are relevant "
    "and your own knowledge otherwise.",
    "Your own knowledge may be out of date: for recent or current facts, trust the results over memory.",
    "Give each figure with its own source and the period it covers (a fiscal year is not a calendar year; "
    "a yearly figure is not a quarterly one). Never merge figures from different sources into one, "
    "and cite a source only for what it actually says.",
    "When the question sets a condition (one founder, a place, a year), list only the items the results "
    "show meet it, each once.",
    "Cite the sources you use inline as [1], [2] after the sentence they support. "
    "If the results disagree, say so and prefer the most recent. Do not list the sources again at the end.",
]

SITES = ["encyclopedia", "news", "library", "journal", "guide", "reference", "archive", "review", "wiki", "times"]
_CODE = re.compile(r"```")


def grounded_message(question: str, sources: list[dict], today: str) -> str:
    """The user turn exactly as the web app sends it (sources: ``{n, title, url, text}``, optional
    ``published`` YYYY-MM-DD)."""

    def head(s: dict) -> str:
        published = f"\nPublished: {s['published']}" if s.get("published") else ""
        return f"[{s['n']}] {s['title']}\nURL: {s['url']}{published}"

    blocks = "\n\n".join(f"{head(s)}\n{s['text']}" for s in sources)
    return "\n".join(
        [f"Web search results (retrieved {today}):", "", blocks, "", *INSTRUCTIONS, "", f"Question: {question}"]
    )


def _paragraphs(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def _usable(msgs: list[dict]) -> bool:
    """Single-turn, prose answer of a useful size."""
    if len(msgs) != 2 or msgs[0]["role"] != "user" or msgs[1]["role"] != "assistant":
        return False
    q, a = msgs[0]["content"], msgs[1]["content"]
    return 10 <= len(q) <= 400 and 400 <= len(a) <= 4000 and not _CODE.search(a) and len(_paragraphs(a)) >= 3


def _title(text: str) -> str:
    first = re.split(r"(?<=[.!?])\s", re.sub(r"^[#*\-\d.\s]+", "", text), maxsplit=1)[0]
    return first[:70].rstrip(" ,;:") or "Untitled"


def _slug(text: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", text.lower())[:6]) or "page"


def _cite(paragraph: str, n: int) -> str:
    # After the paragraph's last sentence; list items and headings get it at the end too.
    return re.sub(r"(\s*)$", f" [{n}]\\1", paragraph, count=1)


def grounded_conversations(convs: list[list[dict]], n: int, seed: int = 0) -> list[list[dict[str, str]]]:
    """``n`` grounded conversations built from the usable ones in ``convs``."""
    rng = random.Random(seed)
    pool = [c for c in convs if _usable(c)]
    if len(pool) < 2:
        return []
    out = []
    start = dt.date(2025, 1, 1)
    for _ in range(n):
        msgs = rng.choice(pool)
        question, reply = msgs[0]["content"], msgs[1]["content"]
        paras = _paragraphs(reply)
        today = (start + dt.timedelta(days=rng.randrange(700))).isoformat()
        distractors = []
        for _ in range(rng.randint(1, 2)):
            other = rng.choice(pool)
            if other is not msgs:
                distractors.append(" ".join(rng.sample(_paragraphs(other[1]["content"]), 2)))
        relevant = rng.random() > 0.15
        groups: list[list[int]] = []
        if relevant:
            # Split the answer's paragraphs among 1-3 pages (some paragraphs come from no page).
            k = min(rng.randint(1, 3), len(paras))
            idx = [i for i in range(len(paras)) if rng.random() > 0.2] or [0]
            groups = [idx[j::k] for j in range(k)]
            groups = [g for g in groups if g]
        pages = [(" ".join(paras[i] for i in g), g) for g in groups] + [(d, []) for d in distractors]
        rng.shuffle(pages)
        sources, cited = [], {}
        for num, (text, g) in enumerate(pages, 1):
            site = rng.choice(SITES)
            sources.append(
                {"n": num, "title": _title(text), "url": f"https://{site}.example/{_slug(text)}", "text": text}
            )
            for i in g:
                cited[i] = num
        answer = "\n\n".join(_cite(p, cited[i]) if i in cited else p for i, p in enumerate(paras))
        out.append(
            [
                {"role": "user", "content": grounded_message(question, sources, today)},
                {"role": "assistant", "content": answer},
            ]
        )
    return out
