"""Harder synthetic search-grounded conversations: stick to the sources.

``grounded.py`` teaches the format (answer from numbered results, cite ``[n]``). A model
trained only on that still mixes up similar things and fills gaps with guesses: asked about
India's B28 bullet train, gtr-1-9b-ft-chat v6 took the speed of the B35 mentioned on the same
page and the maker of the Japanese train in a comparison table. These examples target exactly
that, with made-up entities (so the facts can only come from the sources) in three kinds:

* **similar** - two entities with near-identical names (``Corvane K28`` / ``Corvane K35``),
  each with its own page, one page that mentions both, and a comparison table written the way
  the web app turns HTML tables into text (``Top speed | 280 km/h | 350 km/h;``). The question
  is about one of them; the answer gives only its facts, each cited, and says the other is a
  different model.
* **partial** - the question asks for two facts, the results hold one. The answer gives that
  one with its citation and says the results don't mention the other, instead of guessing.
* **compare** - "How is A different from B?": both sides from their own sources, cited.

Everything is generated from templates: no model, no network, deterministic by seed. URLs use
the reserved ``.example`` domain. The user turn is ``grounded_message``, the web app's format.
"""

from __future__ import annotations

import datetime as dt
import random

from .grounded import SITES, grounded_message

_SYL = "cor va ne tel mar ost ri ka lun dra ves po bel tor sa qui ren hal".split()
_PLACES = ["Ostrick", "Velmora", "Dunhallow", "Teskara", "Brennick", "Asvald", "Kemsby", "Lorrin", "Pellau", "Rastova"]

# A kind of thing, its attributes as (label, how to make a value, unit-free formatter).
KINDS: dict[str, dict] = {
    "train": {
        "noun": "high-speed train",
        "plural": "high-speed trains",
        "attrs": [
            ("top speed", lambda r: f"{r.randrange(200, 360, 10)} km/h"),
            ("seats", lambda r: f"about {r.randrange(300, 900, 7)}"),
            ("cars", lambda r: f"{r.choice([6, 8, 10, 12, 16])}"),
            ("first service", lambda r: f"{r.randrange(2026, 2034)}"),
        ],
    },
    "phone": {
        "noun": "smartphone",
        "plural": "smartphones",
        "attrs": [
            ("battery", lambda r: f"{r.randrange(3800, 6200, 50)} mAh"),
            ("screen", lambda r: f"{r.choice(['6.1', '6.3', '6.5', '6.7', '6.9'])} inches"),
            ("price at launch", lambda r: f"{r.randrange(299, 1299, 50)} euros"),
            ("release year", lambda r: f"{r.randrange(2025, 2029)}"),
        ],
    },
    "aircraft": {
        "noun": "passenger aircraft",
        "plural": "passenger aircraft",
        "attrs": [
            ("range", lambda r: f"{r.randrange(2500, 15000, 100):,} km"),
            ("seats", lambda r: f"up to {r.randrange(70, 420, 5)}"),
            ("engines", lambda r: f"{r.choice([2, 4])}"),
            ("first flight", lambda r: f"{r.randrange(2024, 2032)}"),
        ],
    },
    "satellite": {
        "noun": "weather satellite",
        "plural": "weather satellites",
        "attrs": [
            ("mass", lambda r: f"{r.randrange(400, 6000, 25):,} kg"),
            ("orbit", lambda r: f"{r.randrange(500, 36000, 100):,} km"),
            ("planned life", lambda r: f"{r.randrange(5, 16)} years"),
            ("launch year", lambda r: f"{r.randrange(2025, 2033)}"),
        ],
    },
}


def _word(rng: random.Random, n: int = 3) -> str:
    return "".join(rng.choice(_SYL) for _ in range(n)).capitalize()


def _entities(rng: random.Random, kind: str) -> tuple[dict, dict]:
    """Two things of one kind with near-identical names and different facts."""
    family = _word(rng)
    letter = rng.choice("BKLMRTVX")
    a_num = rng.randrange(10, 60)
    b_num = a_num + rng.randrange(3, 12)
    maker_a, maker_b = f"{_word(rng, 2)} Works", f"{_word(rng, 2)} Industries"
    place = rng.choice(_PLACES)

    def make(num: int, maker: str) -> dict:
        facts = {label: gen(rng) for label, gen in KINDS[kind]["attrs"]}
        return {"name": f"{family} {letter}{num}", "maker": maker, "facts": facts}

    a, b = make(a_num, maker_a), make(b_num, maker_b)
    a["place"] = b["place"] = place
    for label in a["facts"]:
        # Keep every fact different, so mixing them up is always wrong.
        while b["facts"][label] == a["facts"][label]:
            b["facts"][label] = dict(KINDS[kind]["attrs"])[label](rng)
    return a, b


def _facts_text(e: dict, labels: list[str]) -> str:
    return " ".join(f"{label.capitalize()}: {e['facts'][label]}." for label in labels)


def _page_about(e: dict, noun: str, labels: list[str]) -> tuple[str, str]:
    body = f"The {e['name']} is a {noun} made by {e['maker']} in {e['place']}. {_facts_text(e, labels)}"
    return f"{e['name']}: specifications and status", body


def _table_page(a: dict, b: dict, labels: list[str]) -> tuple[str, str]:
    rows = [f"| {a['name']} | {b['name']};", f"Maker | {a['maker']} | {b['maker']};"]
    rows += [f"{label.capitalize()} | {a['facts'][label]} | {b['facts'][label]};" for label in labels]
    return f"{a['name']} vs {b['name']}: comparison", " ".join(rows)


def _filler(rng: random.Random, place: str) -> tuple[str, str]:
    return rng.choice(
        [
            (f"{place} transport news", f"{place} opened two new bus routes this year and plans a third."),
            (f"Visiting {place}", f"{place} is known for its harbour markets and the annual lantern festival."),
            ("Glossary of engineering terms", "A specification lists the measured properties a product must meet."),
        ]
    )


def _number(pages: list[tuple[str, str, str]], rng: random.Random) -> tuple[list[dict], dict[str, int]]:
    """Shuffle (key, title, text) pages and number them; returns the sources and key -> [n]."""
    rng.shuffle(pages)
    sources, num = [], {}
    for n, (key, title, text) in enumerate(pages, 1):
        site = rng.choice(SITES)
        slug = "-".join(title.lower().replace(":", "").split()[:5])
        sources.append({"n": n, "title": title, "url": f"https://{site}.example/{slug}", "text": text})
        num[key] = n
    return sources, num


def _similar(rng: random.Random, kind: str) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    labels = [label for label, _ in KINDS[kind]["attrs"]]
    a, b = _entities(rng, kind)
    target, other = (a, b) if rng.random() < 0.5 else (b, a)
    shown = rng.sample(labels, 3)
    pages = [
        ("target", *_page_about(target, noun, shown)),
        ("other", *_page_about(other, noun, labels)),
        ("table", *_table_page(a, b, labels)),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice([f"Tell me about the {target['name']}.", f"What do we know about the {target['name']}?"])
    lines = [f"The {target['name']} is a {noun} made by {target['maker']} in {target['place']} [{n['target']}]."]
    for label in shown:
        cite = rng.choice([n["target"], n["table"]])
        lines.append(f"- {label.capitalize()}: {target['facts'][label]} [{cite}]")
    rest = [x for x in labels if x not in shown]
    for label in rest:
        lines.append(f"- {label.capitalize()}: {target['facts'][label]} [{n['table']}]")
    lines.append(
        f"\nThe {other['name']} is a different model, made by {other['maker']}, with its own figures "
        f"(for example a {labels[0]} of {other['facts'][labels[0]]}) [{n['other']}]; "
        f"those don't apply to the {target['name']}."
    )
    answer = lines[0] + "\n\n" + "\n".join(lines[1:])
    return question, sources, answer


def _partial(rng: random.Random, kind: str) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    labels = [label for label, _ in KINDS[kind]["attrs"]]
    a, b = _entities(rng, kind)
    known, missing = rng.sample(labels, 2)
    title, body = _page_about(a, noun, [known])
    pages = [
        ("target", title, body),
        ("other", *_page_about(b, noun, [missing])),  # the other model's value for the missing fact
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = f"What is the {known} and the {missing} of the {a['name']}?"
    answer = (
        f"The {a['name']}'s {known} is {a['facts'][known]} [{n['target']}].\n\n"
        f"The results don't mention its {missing}. One of them gives a {missing} of "
        f"{b['facts'][missing]}, but that is for the {b['name']}, a different model [{n['other']}], "
        f"so I can't tell you the {a['name']}'s from these sources."
    )
    return question, sources, answer


def _compare(rng: random.Random, kind: str) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    plural = KINDS[kind]["plural"]
    labels = [label for label, _ in KINDS[kind]["attrs"]]
    a, b = _entities(rng, kind)
    shown = rng.sample(labels, 3)
    pages = [
        ("a", *_page_about(a, noun, shown)),
        ("b", *_page_about(b, noun, shown)),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = f"How is the {b['name']} different from the {a['name']}?"
    lines = [
        f"They are two different {plural}: the {a['name']} is made by {a['maker']} [{n['a']}] "
        f"and the {b['name']} by {b['maker']} [{n['b']}]."
    ]
    for label in shown:
        lines.append(
            f"- {label.capitalize()}: {a['facts'][label]} for the {a['name']} [{n['a']}], "
            f"{b['facts'][label]} for the {b['name']} [{n['b']}]"
        )
    answer = lines[0] + "\n\n" + "\n".join(lines[1:])
    return question, sources, answer


BUILDERS = {"similar": _similar, "partial": _partial, "compare": _compare}


def hard_grounded_conversations(n: int, seed: int = 0) -> list[list[dict[str, str]]]:
    """``n`` conversations, an even mix of the similar, partial and compare kinds."""
    rng = random.Random(seed)
    start = dt.date(2025, 1, 1)
    out = []
    for i in range(n):
        kind = rng.choice(list(KINDS))
        build = list(BUILDERS.values())[i % len(BUILDERS)]
        question, sources, answer = build(rng, kind)
        today = (start + dt.timedelta(days=rng.randrange(700))).isoformat()
        out.append(
            [
                {"role": "user", "content": grounded_message(question, sources, today)},
                {"role": "assistant", "content": answer},
            ]
        )
    return out
