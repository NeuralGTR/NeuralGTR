"""IFEval instruction checkers (Zhou et al., 2023): does a reply follow verifiable instructions?

IFEval's prompts carry instructions a program can check ("answer in fewer than 300 words",
"no commas", "wrap the whole reply in double quotes", "end with 'Is there anything else?'").
This is our own implementation of the checks, written from the paper's definitions, for every
instruction id the dataset uses (``google/IFEval``, Apache-2.0). Strict scoring, as reported by
labs: a prompt passes only if every one of its instructions passes on the reply as written.

``CHECKERS`` maps each instruction id to ``check(reply, kwargs, prompt) -> bool``; an id with
no checker is reported in ``unknown`` and its prompt is left out instead of guessed.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

Checker = Callable[[str, dict[str, Any], str], bool]


def _cmp(n: int, relation: str, target: int) -> bool:
    return n < target if relation == "less than" else n >= target


def _words(text: str) -> int:
    return len(re.findall(r"\b\w+\b", text))


def _sentences(text: str) -> int:
    return len([s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s.strip()])


def _paragraphs(text: str) -> list[str]:
    return [p for p in re.split(r"\s?\*\*\*\s?", text) if p.strip()]


def _language(text: str, code: str) -> bool:
    """The reply's language, for the languages ``skill_evals.language_of`` knows; others aren't scored."""
    from neuralgtr.evals.skill_evals import _SCRIPTS, _STOP, language_of

    if code not in _STOP and code not in _SCRIPTS:
        raise ValueError(f"language {code} not supported")
    return language_of(text.lower()) == code


def _json(text: str) -> bool:
    body = text.strip().removeprefix("```json").removeprefix("```JSON").removeprefix("```").removesuffix("```").strip()
    try:
        json.loads(body)
    except ValueError:
        return False
    return True


def _letter_freq(r: str, k: dict, _: str) -> bool:
    n = r.lower().count(str(k["letter"]).lower())
    return _cmp(n, k.get("let_relation", "at least"), int(k["let_frequency"]))


def _keyword_freq(r: str, k: dict, _: str) -> bool:
    n = len(re.findall(rf"\b{re.escape(k['keyword'])}\b", r, re.I))
    return _cmp(n, k.get("relation", "at least"), int(k["frequency"]))


def _first_word(r: str, k: dict, _: str) -> bool:
    paras = [p for p in re.split(r"\n\s*\n", r) if p.strip()]
    n, i = int(k["num_paragraphs"]), int(k["nth_paragraph"])
    if len(paras) != n or not 1 <= i <= n:
        return False
    words = re.findall(r"\w+", paras[i - 1])
    return bool(words) and words[0].lower() == str(k["first_word"]).lower()


def _sections(r: str, k: dict, _: str) -> bool:
    splitter = str(k.get("section_spliter") or k.get("section_splitter") or "Section").strip()
    return len(re.split(rf"\s?{re.escape(splitter)}\s?\d+\s?", r)) - 1 >= int(k["num_sections"])


def _repeat_prompt(r: str, k: dict, _: str) -> bool:
    return r.strip().lower().startswith(str(k["prompt_to_repeat"]).strip().lower())


def _two_responses(r: str, k: dict, _: str) -> bool:
    parts = [p.strip() for p in r.split("******")]
    return len(parts) == 2 and all(parts) and parts[0] != parts[1]


CHECKERS: dict[str, Checker] = {
    "punctuation:no_comma": lambda r, k, p: "," not in r,
    "length_constraints:number_words": lambda r, k, p: _cmp(_words(r), k["relation"], int(k["num_words"])),
    "length_constraints:number_sentences": lambda r, k, p: _cmp(_sentences(r), k["relation"], int(k["num_sentences"])),
    "length_constraints:number_paragraphs": lambda r, k, p: len(_paragraphs(r)) == int(k["num_paragraphs"]),
    "length_constraints:nth_paragraph_first_word": _first_word,
    "detectable_format:number_bullet_lists": lambda r, k, p: (
        len(re.findall(r"^\s*[*-]\s", r, re.M)) == int(k["num_bullets"])
    ),
    "detectable_format:title": lambda r, k, p: bool(re.search(r"<<[^\n]+>>", r)),
    "detectable_format:json_format": lambda r, k, p: _json(r),
    "detectable_format:number_highlighted_sections": lambda r, k, p: (
        len(re.findall(r"\*[^\n*]+\*", r)) >= int(k["num_highlights"])
    ),
    "detectable_format:multiple_sections": _sections,
    "detectable_format:constrained_response": lambda r, k, p: any(
        o in r for o in ("My answer is yes.", "My answer is no.", "My answer is maybe.")
    ),
    "change_case:english_lowercase": lambda r, k, p: r == r.lower() and _language(r, "en"),
    "change_case:english_capital": lambda r, k, p: r == r.upper() and _language(r, "en"),
    "change_case:capital_word_frequency": lambda r, k, p: _cmp(
        len(re.findall(r"\b[A-Z]{2,}\b", r)), k["capital_relation"], int(k["capital_frequency"])
    ),
    "startend:quotation": lambda r, k, p: len(r.strip()) > 1 and r.strip()[0] == '"' and r.strip()[-1] == '"',
    "startend:end_checker": lambda r, k, p: r.strip().lower().endswith(str(k["end_phrase"]).strip().lower()),
    "keywords:existence": lambda r, k, p: all(re.search(rf"\b{re.escape(w)}\b", r, re.I) for w in k["keywords"]),
    "keywords:frequency": _keyword_freq,
    "keywords:forbidden_words": lambda r, k, p: (
        not any(re.search(rf"\b{re.escape(w)}\b", r, re.I) for w in k["forbidden_words"])
    ),
    "keywords:letter_frequency": _letter_freq,
    "detectable_content:postscript": lambda r, k, p: bool(
        re.search(rf"^\s*{re.escape(str(k['postscript_marker']))}", r, re.M | re.I)
    ),
    "detectable_content:number_placeholders": lambda r, k, p: (
        len(re.findall(r"\[[^\]]+\]", r)) >= int(k["num_placeholders"])
    ),
    "combination:repeat_prompt": _repeat_prompt,
    "combination:two_responses": _two_responses,
    "language:response_language": lambda r, k, p: _language(r, str(k["language"])),
}


def check_prompt(reply: str, ids: list[str], kwargs: list[dict | None], prompt: str = "") -> dict[str, Any]:
    """Per-instruction results for one prompt; ``unknown`` lists ids with no checker."""
    results, unknown = [], []
    for iid, kw in zip(ids, kwargs, strict=True):
        fn = CHECKERS.get(iid)
        if fn is None:
            unknown.append(iid)
            continue
        kw = {k: v for k, v in (kw or {}).items() if v is not None}
        try:
            results.append(bool(fn(reply, kw, prompt)))
        except (KeyError, ValueError, TypeError):
            unknown.append(iid)
    return {"followed": results, "unknown": unknown, "all": bool(results) and all(results) and not unknown}
