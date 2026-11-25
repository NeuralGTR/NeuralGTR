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
* **conflict** - two dated sources disagree on a figure: the answer gives the newest one and
  notes the older figure, each cited (the web app sends ``Published:`` dates).
* **none** - the results are about other models of the same family (asked for the K40, they
  cover the K28 and K35): the answer says so and gives no figure.
* **premise** - the question assumes a wrong figure: the answer corrects it from the sources.
* **table** - the only source is a comparison table and the asked model is its second column.
* **namesake** - two different products share one name: the answer separates them and asks
  which was meant.
* **multihop** - the answer needs two pages: the product's maker, then the maker's profile.
* **rumor** - a rumored figure and the official one: the answer gives the official one.
* **list** - "What does this maker make?": every product of that maker, each cited, and not
  the other maker's product on the same results page.
* **units** - the source gives km/h or km, the question asks in mph or miles: the answer cites
  the source's figure and converts it.

Four more cover statistics (made-up economies), after v6's India GDP answer mixed them up:

* **fiscal** - one source gives fiscal year ``2025-26`` (April to March), another calendar
  ``2026``: the answer keeps the periods apart and never calls the fiscal figure the year's.
* **two_figures** - two bodies estimate the same figure a little differently: each figure with
  its own source, never joined as "X, or Y in dollars" as if one converted the other.
* **period** - a yearly growth forecast and a quarterly figure: asked about a quarter the
  sources don't cover, the answer says so instead of passing the yearly figure off as it.
* **headline** - the ranking is only in a page title, and one asked figure is in no source:
  the answer takes the rank from the title and says the other figure is missing.
* **filtered** - "Which companies were founded by one person / are based in X / are older than
  Y?": the results mix companies that fit with ones that don't. The answer lists only the ones
  that fit, each once and cited, then says why the others are left out (v6 listed two-founder
  companies as single-founder ones, and Walmart twice).

Everything is generated from templates: no model, no network, deterministic by seed. URLs use
the reserved ``.example`` domain. The user turn is ``grounded_message``, the web app's format.
"""

from __future__ import annotations

import datetime as dt
import random

from neuralgtr.synthetic.grounded import SITES, grounded_message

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


def _number(
    pages: list[tuple[str, str, str]], rng: random.Random, dates: dict[str, str] | None = None
) -> tuple[list[dict], dict[str, int]]:
    """Shuffle (key, title, text) pages and number them; returns the sources and key -> [n].
    ``dates`` gives some pages a publication date (the web app's ``Published:`` line)."""
    rng.shuffle(pages)
    sources, num = [], {}
    for n, (key, title, text) in enumerate(pages, 1):
        site = rng.choice(SITES)
        slug = "-".join(title.lower().replace(":", "").split()[:5])
        src = {"n": n, "title": title, "url": f"https://{site}.example/{slug}", "text": text}
        if dates and key in dates:
            src["published"] = dates[key]
        sources.append(src)
        num[key] = n
    return sources, num


def _labels(kind: str) -> list[str]:
    return [label for label, _ in KINDS[kind]["attrs"]]


# Counts read badly as "a cars of 8"; the one-figure scenarios use measures only.
_COUNTS = {"cars", "engines", "seats"}
_SAY = {"cars": "number of cars", "engines": "number of engines", "seats": "seating"}


def _measures(kind: str) -> list[str]:
    return [label for label in _labels(kind) if label not in _COUNTS]


def _say(label: str) -> str:
    """The label in a sentence: "the number of cars", not "the cars"."""
    return _SAY.get(label, label)


def _new_value(rng: random.Random, kind: str, label: str, old: str) -> str:
    gen = dict(KINDS[kind]["attrs"])[label]
    while (v := gen(rng)) == old:
        pass
    return v


def _similar(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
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


def _partial(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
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
    question = f"What is the {_say(known)} and the {_say(missing)} of the {a['name']}?"
    answer = (
        f"The {a['name']}'s {_say(known)} is {a['facts'][known]} [{n['target']}].\n\n"
        f"The results don't mention its {_say(missing)}. One of them gives {b['facts'][missing]} for this, "
        f"but that is for the {b['name']}, a different model [{n['other']}], "
        f"so I can't tell you the {a['name']}'s from these sources."
    )
    return question, sources, answer


def _compare(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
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


def _conflict(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    a, _ = _entities(rng, kind)
    label = rng.choice(_measures(kind))
    old, new = a["facts"][label], _new_value(rng, kind, label, a["facts"][label])
    old_date = (today - dt.timedelta(days=rng.randrange(400, 1100))).isoformat()
    new_date = (today - dt.timedelta(days=rng.randrange(3, 120))).isoformat()
    pages = [
        ("old", *_page_about(a, noun, [label])),
        (
            "new",
            f"{a['name']}: latest figures",
            f"Updated listing for the {a['name']} from {a['maker']}. {label.capitalize()}: {new}.",
        ),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng, {"old": old_date, "new": new_date})
    question = rng.choice(
        [f"What is the {label} of the {a['name']}?", f"What is the current {label} of the {a['name']}?"]
    )
    answer = (
        f"The most recent source, from {new_date}, gives the {a['name']}'s {label} as {new} [{n['new']}].\n\n"
        f"An older page from {old_date} lists {old} [{n['old']}], so the figure seems to have changed since "
        "then; the newer one is the better guide."
    )
    return question, sources, answer


def _none(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    noun, plural = KINDS[kind]["noun"], KINDS[kind]["plural"]
    labels = _labels(kind)
    a, b = _entities(rng, kind)
    family, model = a["name"].rsplit(" ", 1)
    letter = model[0]
    taken = {int(a["name"].rsplit(" ", 1)[1][1:]), int(b["name"].rsplit(" ", 1)[1][1:])}
    num = rng.choice([x for x in range(10, 99) if x not in taken])
    target = f"{family} {letter}{num}"
    label = rng.choice(_measures(kind))
    pages = [
        ("a", *_page_about(a, noun, labels)),
        ("b", *_page_about(b, noun, labels)),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice([f"What is the {label} of the {target}?", f"Tell me about the {target}."])
    answer = (
        f"These results don't cover the {target}. They are about the {a['name']} [{n['a']}] and the "
        f"{b['name']} [{n['b']}], which are different {plural} with their own figures, so I can't give you "
        f"the {target}'s details from them. A search for the exact model name, or the maker's official "
        "page, should have them."
    )
    return question, sources, answer


def _premise(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    labels = _labels(kind)
    a, b = _entities(rng, kind)
    label = rng.choice(_measures(kind))
    wrong = b["facts"][label]
    pages = [
        ("a", *_page_about(a, noun, labels)),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice(
        [
            f"Why does the {a['name']} have a {label} of {wrong}?",
            f"Since the {a['name']}'s {label} is {wrong}, how does that compare with others?",
        ]
    )
    answer = (
        f"The results don't support that figure: they give the {a['name']}'s {label} as "
        f"{a['facts'][label]} [{n['a']}].\n\n"
        "None of the sources gives the figure in the question, so it may be about a different model or "
        "out of date."
    )
    return question, sources, answer


def _table(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    labels = _labels(kind)
    a, b = _entities(rng, kind)
    asked = rng.sample(labels, 2)
    pages = [("table", *_table_page(a, b, labels)), ("filler", *_filler(rng, a["place"]))]
    sources, n = _number(pages, rng)
    question = f"What are the {_say(asked[0])} and {_say(asked[1])} of the {b['name']}?"
    lines = [f"From the comparison table [{n['table']}], for the {b['name']} (made by {b['maker']}):", ""]
    lines += [f"- {x.capitalize()}: {b['facts'][x]} [{n['table']}]" for x in asked]
    lines += ["", f"The other column is the {a['name']}, a different model, so its figures don't apply."]
    return question, sources, "\n".join(lines)


def _namesake(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    other_kind = rng.choice([k for k in KINDS if k != kind])
    a, _ = _entities(rng, kind)
    b, _ = _entities(rng, other_kind)
    b["name"] = a["name"]
    la, lb = rng.choice(_measures(kind)), rng.choice(_measures(other_kind))
    pages = [
        ("a", *_page_about(a, KINDS[kind]["noun"], [la])),
        ("b", *_page_about(b, KINDS[other_kind]["noun"], [lb])),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice([f"What is the {a['name']}?", f"Tell me about the {a['name']}."])
    answer = (
        f"Two different products in the results share the name {a['name']}:\n\n"
        f"- A {KINDS[kind]['noun']} made by {a['maker']} in {a['place']}, with a {la} of {a['facts'][la]} "
        f"[{n['a']}]\n"
        f"- A {KINDS[other_kind]['noun']} made by {b['maker']} in {b['place']}, with a {lb} of "
        f"{b['facts'][lb]} [{n['b']}]\n\n"
        "Which one did you mean?"
    )
    return question, sources, answer


def _multihop(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    a, b = _entities(rng, kind)
    founded, city = rng.randrange(1890, 2015), rng.choice(_PLACES)
    other_founded = rng.choice([y for y in range(1890, 2015) if y != founded])
    staff = rng.randrange(400, 40000, 100)
    pages = [
        ("a", *_page_about(a, noun, rng.sample(_labels(kind), 2))),
        (
            "maker",
            f"{a['maker']}: company profile",
            f"{a['maker']} is a manufacturer based in {city}, founded in {founded}. It employs about {staff:,} people.",
        ),
        ("other", f"{b['maker']}: company profile", f"{b['maker']} was founded in {other_founded}."),
    ]
    sources, n = _number(pages, rng)
    question = f"When was the company that makes the {a['name']} founded?"
    answer = (
        f"The {a['name']} is made by {a['maker']} [{n['a']}], which was founded in {founded} and is based in "
        f"{city} [{n['maker']}]."
    )
    return question, sources, answer


def _rumor(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    noun = KINDS[kind]["noun"]
    a, _ = _entities(rng, kind)
    label = rng.choice(_measures(kind))
    rumored = _new_value(rng, kind, label, a["facts"][label])
    pages = [
        ("official", *_page_about(a, noun, [label])),
        (
            "rumor",
            f"Rumor: what to expect from the {a['name']}",
            f"According to unnamed sources, the {a['name']} could have a {label} of {rumored}. "
            f"{a['maker']} has not commented.",
        ),
        ("filler", *_filler(rng, a["place"])),
    ]
    sources, n = _number(pages, rng)
    question = f"What is the {label} of the {a['name']}?"
    answer = (
        f"The official specifications give the {a['name']}'s {label} as {a['facts'][label]} "
        f"[{n['official']}].\n\n"
        f"One page reported a different, rumored figure of {rumored} [{n['rumor']}], but it was based on "
        "unnamed sources and wasn't confirmed by the maker."
    )
    return question, sources, answer


def _list(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    kinds = rng.sample(list(KINDS), 3)
    maker = f"{_word(rng, 2)} Group"
    products = []
    for k in kinds:
        e, _ = _entities(rng, k)
        e["maker"], e["kind"] = maker, k
        products.append(e)
    rival, _ = _entities(rng, kinds[0])
    pages = [
        (f"p{i}", *_page_about(e, KINDS[e["kind"]]["noun"], _labels(e["kind"])[:2])) for i, e in enumerate(products)
    ]
    pages.append(("rival", *_page_about(rival, KINDS[kinds[0]]["noun"], _labels(kinds[0])[:2])))
    sources, n = _number(pages, rng)
    question = rng.choice([f"What products does {maker} make?", f"Which products are made by {maker}?"])
    lines = [f"The results mention {len(products)} products from {maker}:", ""]
    lines += [f"- The {e['name']}, a {KINDS[e['kind']]['noun']} [{n[f'p{i}']}]" for i, e in enumerate(products)]
    lines += ["", f"The {rival['name']} in the results is made by {rival['maker']} [{n['rival']}], not {maker}."]
    return question, sources, "\n".join(lines)


_MILES = {"train": ("top speed", "km/h", "mph"), "aircraft": ("range", "km", "miles")}


def _units(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    kind = kind if kind in _MILES else rng.choice(list(_MILES))
    label, unit, imperial = _MILES[kind]
    a, _ = _entities(rng, kind)
    value = a["facts"][label]
    km = int(value.split()[0].replace(",", ""))
    converted = round(km * 0.621371)
    pages = [("a", *_page_about(a, KINDS[kind]["noun"], [label])), ("filler", *_filler(rng, a["place"]))]
    sources, n = _number(pages, rng)
    question = f"What is the {label} of the {a['name']} in {imperial}?"
    answer = (
        f"The source gives the {a['name']}'s {label} as {value} [{n['a']}], which is about "
        f"{converted:,} {imperial} ({unit} times 0.621)."
    )
    return question, sources, answer


# --- Statistics: periods, estimates and headlines -------------------------------------------------
# gtr-1-9b-ft-chat v6, asked for India's GDP "as of Nov 2026", credited an FY26 figure to the IMF
# as the 2026 figure, joined two sources' figures with "or ... in US dollars", turned a yearly
# growth forecast into a quarterly one and gave a ranking (18th) that no source had, against a
# headline saying sixth. These four scenarios use made-up economies, so the figures can only come
# from the sources.

_ORDINALS = ["second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"]


def _economy(rng: random.Random) -> dict:
    """A made-up economy: its name, two forecasting bodies and a statistics office."""
    place = rng.choice(_PLACES)
    return {
        "place": place,
        "office": f"{place} Statistics Office",
        "org_a": f"{_word(rng)} Institute",
        "org_b": f"{_word(rng, 2)} Economic Council",
        "region": f"{_word(rng, 2)} Union",
    }


def _billions(rng: random.Random, lo: int = 40, hi: int = 900) -> float:
    return rng.randrange(lo * 10, hi * 10) / 10


def _near(rng: random.Random, x: float, lo: float, hi: float) -> float:
    """A different figure ``lo``-``hi`` (fractions) above or below ``x``, one decimal."""
    while (y := round(x * (1 + rng.choice([-1, 1]) * rng.uniform(lo, hi)), 1)) == x:
        pass
    return y


def _fiscal(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    e = _economy(rng)
    year = today.year
    fy = f"{year - 1}-{year % 100:02d}"
    fy_value = _billions(rng)
    cal_value = _near(rng, fy_value, 0.02, 0.08)
    pages = [
        (
            "fy",
            f"{e['place']} economy: latest figures",
            f"The {e['office']} reports economic output of {fy_value} billion euros for fiscal year {fy} "
            f"(April {year - 1} to March {year}).",
        ),
        (
            "cal",
            f"{e['org_a']}: {e['place']} outlook {year}",
            f"The {e['org_a']} projects {e['place']}'s economic output for calendar year {year} at "
            f"{cal_value} billion euros.",
        ),
        ("filler", *_filler(rng, e["place"])),
    ]
    sources, n = _number(pages, rng)
    if rng.random() < 0.6:
        question = rng.choice(
            [f"What is {e['place']}'s economic output in {year}?", f"How big is {e['place']}'s economy as of {year}?"]
        )
        answer = (
            f"For calendar year {year}, the {e['org_a']} projects {e['place']}'s economic output at "
            f"{cal_value} billion euros [{n['cal']}].\n\n"
            f"The {fy_value} billion euros figure [{n['fy']}] is for fiscal year {fy}, which runs from April "
            f"{year - 1} to March {year}, so it covers a different period and is not the {year} figure."
        )
    else:
        question = f"What was {e['place']}'s economic output in fiscal year {fy}?"
        answer = (
            f"The {e['office']} reports {e['place']}'s economic output for fiscal year {fy} (April {year - 1} "
            f"to March {year}) as {fy_value} billion euros [{n['fy']}].\n\n"
            f"The {cal_value} billion euros figure [{n['cal']}] is a projection for calendar year {year}, "
            "a different period."
        )
    return question, sources, answer


def _two_figures(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    e = _economy(rng)
    year = today.year
    a = _billions(rng)
    b = _near(rng, a, 0.005, 0.04)
    pages = [
        (
            "a",
            f"{e['place']} economy: latest figures",
            f"The {e['org_a']} estimates {e['place']}'s economic output in {year} at {a} billion euros.",
        ),
        (
            "b",
            f"{e['org_b']} on {e['place']}",
            f"In its latest report, the {e['org_b']} puts {e['place']}'s {year} output at {b} billion euros.",
        ),
        ("filler", *_filler(rng, e["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice(
        [f"What is {e['place']}'s economic output in {year}?", f"What is {e['place']}'s GDP this year?"]
    )
    answer = (
        f"The estimates for {year} are close but not the same: the {e['org_a']} puts {e['place']}'s economic "
        f"output at {a} billion euros [{n['a']}], and the {e['org_b']} at {b} billion euros [{n['b']}].\n\n"
        "Both figures are in euros; they differ because they are separate estimates, not conversions of "
        "each other."
    )
    return question, sources, answer


def _period(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    e = _economy(rng)
    year = today.year
    yearly = rng.randrange(5, 90) / 10
    while (quarter := rng.randrange(5, 90) / 10) == yearly:
        pass
    pages = [
        (
            "year",
            f"{e['place']} economy: latest figures",
            f"The {e['org_a']} expects {e['place']}'s economy to grow {yearly}% in {year} as a whole.",
        ),
        (
            "q",
            f"{e['office']}: quarterly report",
            f"Growth in the second quarter of {year} was {quarter}% compared with a year earlier.",
        ),
        ("filler", *_filler(rng, e["place"])),
    ]
    sources, n = _number(pages, rng)
    if rng.random() < 0.5:
        question = f"What is {e['place']}'s growth rate for the fourth quarter of {year}?"
        answer = (
            f"The results don't give a figure for the fourth quarter of {year}.\n\n"
            f"The latest quarterly figure is {quarter}% growth in the second quarter [{n['q']}]. The "
            f"{e['org_a']} expects {yearly}% growth for {year} as a whole [{n['year']}], but that is a yearly "
            "forecast, not a figure for any one quarter."
        )
    else:
        question = rng.choice(
            [f"How fast is {e['place']}'s economy growing in {year}?", f"What is {e['place']}'s growth rate?"]
        )
        answer = (
            f"The {e['org_a']} expects {e['place']}'s economy to grow {yearly}% over {year} as a whole "
            f"[{n['year']}].\n\n"
            f"The most recent quarterly figure is {quarter}%, for the second quarter of {year} [{n['q']}]."
        )
    return question, sources, answer


def _headline(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    e = _economy(rng)
    value = _billions(rng)
    rank = rng.choice(_ORDINALS)
    missing = rng.choice(["public debt", "unemployment rate", "inflation rate"])
    pages = [
        (
            "fig",
            f"{e['place']} economy: latest figures",
            f"{e['place']}'s economic output reached {value} billion euros this year, the {e['office']} said.",
        ),
        (
            "head",
            f"{e['place']} is now the {rank}-largest economy in the {e['region']}",
            f"The {e['office']} released its annual figures on Monday. Officials welcomed the result.",
        ),
        ("filler", *_filler(rng, e["place"])),
    ]
    sources, n = _number(pages, rng)
    question = rng.choice(
        [
            f"What is {e['place']}'s economic output, where does it rank in the {e['region']}, "
            f"and what is its {missing}?",
            f"How big is {e['place']}'s economy, how does it rank, and what is its {missing}?",
        ]
    )
    answer = (
        f"{e['place']}'s economic output is {value} billion euros [{n['fig']}], which makes it the {rank}-largest "
        f"economy in the {e['region']} [{n['head']}].\n\n"
        f"The results don't mention its {missing}, so I can't give you that figure from these sources."
    )
    return question, sources, answer


# --- Lists filtered by a condition --------------------------------------------------------------
# Asked "which big companies were founded by only one person", v6 listed Apple (three founders),
# Google (two, which it said itself), P&G and Facebook, made up eBay's founders and listed Walmart
# and eBay twice. Here the results mix companies that meet the condition with ones that don't; the
# answer lists only the ones that do, each once and cited, and says why the others are left out.

_SECTORS = {"food": "Foods", "software": "Systems", "shipping": "Lines", "energy": "Power", "clothing": "Wear"}
_FOUNDER_COUNT = {1: "one founder", 2: "two founders", 3: "three founders"}


def _people(names: list[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def _filtered(rng: random.Random, kind: str, today: dt.date) -> tuple[str, list[dict], str]:
    sector = rng.choice(list(_SECTORS))
    place, elsewhere = rng.sample(_PLACES, 2)
    cond = rng.choice(["single", "place", "before"])
    cutoff = rng.randrange(1950, 2000)
    hits = rng.choice([2, 3])
    names: set[str] = set()
    companies = []
    for i in range(5):
        fits = i < hits
        while (name := f"{_word(rng)} {_SECTORS[sector]}") in names:
            pass
        names.add(name)
        n_founders = (1 if fits else rng.choice([2, 3])) if cond == "single" else rng.choice([1, 1, 2, 3])
        year = (
            (rng.randrange(1880, cutoff) if fits else rng.randrange(cutoff + 1, 2021))
            if cond == "before"
            else rng.randrange(1880, 2021)
        )
        companies.append(
            {
                "name": name,
                "founders": [f"{_word(rng, 2)} {_word(rng, 2)}" for _ in range(n_founders)],
                "year": year,
                "place": place if cond != "place" or fits else elsewhere,
                "fits": fits,
            }
        )
    rng.shuffle(companies)
    pages = [
        (
            c["name"],
            f"{c['name']}: company profile",
            f"{c['name']} is a {sector} company based in {c['place']}. It was founded in {c['year']} by "
            f"{_people(c['founders'])}.",
        )
        for c in companies
    ]
    rows = " ".join(
        f"{c['name']} | {len(c['founders'])} | {c['year']} | {c['place']};" for c in rng.sample(companies, 5)
    )
    pages.append(("table", f"Big {sector} companies: comparison", f"| Founders | Founded | Based in; {rows}"))
    sources, n = _number(pages, rng)
    fit = [c for c in companies if c["fits"]]
    rest = [c for c in companies if not c["fits"]]
    if cond == "single":
        question = rng.choice(
            [
                f"Which big {sector} companies in {place} were founded by just one person?",
                f"Which {place} {sector} companies have a single founder?",
            ]
        )
        head = f"{len(fit)} of the {sector} companies in the results were founded by one person:"
        why = [
            f"{c['name']} ({_FOUNDER_COUNT[len(c['founders'])]}: {_people(c['founders'])}) [{n[c['name']]}]"
            for c in rest
        ]
    elif cond == "place":
        question = f"Which of the big {sector} companies are based in {place}?"
        head = f"{len(fit)} of the {sector} companies in the results are based in {place}:"
        why = [f"{c['name']} (based in {c['place']}) [{n[c['name']]}]" for c in rest]
    else:
        question = f"Which big {sector} companies were founded before {cutoff}?"
        head = f"{len(fit)} of the {sector} companies in the results were founded before {cutoff}:"
        why = [f"{c['name']} (founded in {c['year']}) [{n[c['name']]}]" for c in rest]
    items = [
        f"- **{c['name']}**, founded by {_people(c['founders'])} in {c['year']}"
        + (f", based in {c['place']}" if cond == "place" else "")
        + f" [{n[c['name']]}]"
        for c in fit
    ]
    answer = head + "\n\n" + "\n".join(items) + "\n\nNot included, because they don't fit: " + "; ".join(why) + "."
    return question, sources, answer


BUILDERS = {
    "similar": _similar,
    "partial": _partial,
    "compare": _compare,
    "conflict": _conflict,
    "none": _none,
    "premise": _premise,
    "table": _table,
    "namesake": _namesake,
    "multihop": _multihop,
    "rumor": _rumor,
    "list": _list,
    "units": _units,
    "fiscal": _fiscal,
    "two_figures": _two_figures,
    "period": _period,
    "headline": _headline,
    "filtered": _filtered,
}


def hard_grounded_conversations(n: int, seed: int = 0) -> list[list[dict[str, str]]]:
    """``n`` conversations, an even mix of every scenario in ``BUILDERS`` (in that order)."""
    rng = random.Random(seed)
    start = dt.date(2025, 1, 1)
    out = []
    for i in range(n):
        kind = rng.choice(list(KINDS))
        today = start + dt.timedelta(days=rng.randrange(700))
        build = list(BUILDERS.values())[i % len(BUILDERS)]
        question, sources, answer = build(rng, kind, today)
        out.append(
            [
                {"role": "user", "content": grounded_message(question, sources, today.isoformat())},
                {"role": "assistant", "content": answer},
            ]
        )
    return out
