"""Search rows shaped like what the app really sends (v8 plan B1, B2, B4, B5).

``grounded_hard.py`` keeps each source short and clean. Real pages aren't: the app sends five
sources of 4,000-7,000 characters in all, with navigation and footer text, "related articles",
live counters, and numbers that look like the answer but aren't (another year, another country,
per person, a forecast). v6 took the wrong one (India's GDP: "$1.79T, Q3 2024" against sources
saying $3.92T). These rows use made-up economies and cities (so the facts can only come from the
sources), and the user turn is rendered by the app's own ``groundedMessage``,
``researchMessage`` and ``linksMessage`` through ``app_prompts``.

- ``long``: B1. The right figure sits in a long, noisy page; decoys sit next to it. Agreeing
  sources (within rounding) are both cited; a real conflict is named.
- ``asked``: B2. The question names a month or year; sources cover it and older periods, or
  don't cover it (then the answer says so and gives the latest, labelled).
- ``research``: B4. A report: summary, sections, every side, weak evidence named, cited.
- ``links``: B5. Pages the user linked; one that couldn't be read is said to be unreadable.
"""

from __future__ import annotations

import datetime as dt
import random

from neuralgtr.synthetic import app_prompts
from neuralgtr.synthetic.app_prompts import Batch
from neuralgtr.synthetic.grounded import SITES
from neuralgtr.synthetic.grounded_hard import _PLACES, _word

Conversation = list[dict[str, str]]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]  # fmt: skip

NAV = [
    "Home | News | Data | Publications | About us | Contact | Subscribe",
    "Skip to main content. Menu. Search this site. Sign in. Español | Français",
    "You are here: Home > Statistics > Economy > National accounts",
    "Share this page: Email | Print | Copy link",
]
FOOTER = [
    "© {year} {site}. All rights reserved. Privacy policy | Cookie settings | Terms of use | Accessibility.",
    "Sign up for our newsletter to get the latest updates every week. We never share your email.",
    "This site uses cookies to improve your experience. Accept all | Reject non-essential | Manage settings.",
    "Follow us on social media. Careers | Press office | Sitemap.",
]
RELATED = [
    "Related articles: {other} unveils new rail plan · Five things to know about {place}'s budget · "
    "Opinion: what the next decade holds",
    "Most read: {other} housing prices hit record · Weather warning for the coast · Tourist numbers recover",
    "You may also like: How {place} compares with its neighbours · A short history of the {place} currency",
]
COUNTERS = [
    "Live: {n:,} people are reading this now. Updated 3 minutes ago.",
    "Views: {n:,} · Comments ({c})",
    "Population clock: {n:,} and counting",
]


def _noise(r: random.Random, place: str, other: str, site: str, year: int, k: int) -> list[str]:
    bits = [
        r.choice(NAV),
        r.choice(RELATED).format(place=place, other=other),
        r.choice(FOOTER).format(year=year, site=site),
    ]
    bits.append(r.choice(COUNTERS).format(n=r.randrange(1000, 9_000_000), c=r.randrange(2, 400)))
    r.shuffle(bits)
    return bits[:k]


def _para(r: random.Random, place: str) -> str:
    """Background prose with no answer in it (padding real pages have)."""
    return r.choice(
        [
            f"{place} has long relied on its ports and on farming in the river valley, though services now make up "
            "the larger part of output. Officials say the next few years will test how well the economy adapts to "
            "higher borrowing costs and an ageing workforce.",
            f"Analysts point to three things to watch in {place}: household spending, which has been steady; "
            "investment, which fell last year; and exports, which depend heavily on demand from neighbouring "
            "markets. None of these moved sharply in recent months.",
            f"The figures are compiled from business surveys, tax records and household interviews. Early estimates "
            f"are revised as more data arrives, sometimes by several tenths of a point, so {place}'s numbers for "
            "recent periods should be read as provisional.",
            f"In a statement, the finance ministry of {place} said it welcomed the figures and would publish its own "
            "budget projections in the spring. Opposition members said the numbers hide large differences between "
            "regions.",
            "Methodology note: values are in current prices unless stated otherwise. Totals may not add up because "
            "of rounding. Seasonally adjusted series are marked as such in the tables.",
        ]
    )


def _src(r: random.Random, n: int, title: str, text: str, published: str | None = None) -> tuple[dict, str]:
    site = r.choice(SITES)
    slug = "-".join(title.lower().replace(":", "").replace("'", "").split()[:6])
    s = {
        "n": n,
        "title": title,
        "url": f"https://{site}.example/{slug}",
        "snippet": text[:160].rsplit(" ", 1)[0] + "...",
    }
    if published:
        s["published"] = published
    return s, text


def _number(r: random.Random, pages: list[tuple]) -> tuple[list[dict], list[str], dict[str, int]]:
    r.shuffle(pages)
    sources, excerpts, num = [], [], {}
    for i, (key, title, text, published) in enumerate(pages, 1):
        s, ex = _src(r, i, title, text, published)
        sources.append(s)
        excerpts.append(ex)
        num[key] = i
    return sources, excerpts, num


# --------------------------------------------------------------------------
# B1: long, noisy sources
# --------------------------------------------------------------------------

MEASURES = [
    # (what, unit format, low, high, per-person divisor)
    ("GDP", "${:.2f} trillion", 0.4, 6.0),
    ("population", "{:.1f} million", 3.0, 140.0),
    ("unemployment rate", "{:.1f}%", 2.5, 14.0),
    ("inflation rate", "{:.1f}%", 0.8, 9.5),
    ("exports", "${:.1f} billion", 20.0, 700.0),
]


def _long_row(r: random.Random, today: dt.date) -> tuple[str, list[dict], list[str], str]:
    place, other = r.sample(_PLACES, 2)
    what, unit, lo, hi = r.choice(MEASURES)
    year = today.year - 1
    value = round(r.uniform(lo, hi), 2)
    fmt = unit.format
    prev = round(value * r.uniform(0.85, 0.97), 2)
    other_v = round(value * r.uniform(0.4, 2.2), 2)
    forecast = round(value * r.uniform(1.03, 1.12), 2)
    office = f"{place} Statistics Office"
    site = f"{place.lower()}stats.example"
    agree = r.random() < 0.3
    conflict = not agree and r.random() < 0.2
    second = round(value * (1 + r.choice([-1, 1]) * r.uniform(0.002, 0.008)), 2) if agree else value
    if conflict:
        second = round(value * r.uniform(1.15, 1.3), 2)

    def page(*core: str, k: int = 3, about: str = place) -> str:
        bits = [*_noise(r, about, other, site, today.year, k), _para(r, about), *core, _para(r, about)]
        head, tail = bits[:2], bits[2:]
        r.shuffle(tail)
        return "\n".join(head + tail)

    main = page(
        f"{office}: {place}'s {what} for {year} was {fmt(value)}, according to the annual release published this "
        f"month. The {year - 1} figure was {fmt(prev)}.",
        k=3,
    )
    pages = [
        (
            "main",
            f"{place} {what} {year}: annual figures",
            main,
            f"{today.year}-{r.randint(1, max(1, today.month)):02d}-0{r.randint(1, 9)}",
        ),
        (
            "other",
            f"{other} economy at a glance",
            page(f"{other}'s {what} reached {fmt(other_v)} in {year}, a record for the country.", about=other),
            None,
        ),
        (
            "forecast",
            f"Outlook: {place} in {today.year + 1}",
            page(
                f"Economists at the {_word(r)} Institute forecast {place}'s {what} at {fmt(forecast)} for "
                f"{today.year + 1}, if current trends hold."
            ),  # fmt: skip
            None,
        ),
        (
            "filler",
            f"Visiting {place}: a travel guide",
            page("The old town is best explored on foot; most museums close on Mondays."),
            None,
        ),
    ]
    if agree or conflict:
        pages.append(
            (
                "second",
                f"{_word(r, 2)} Economic Review: {place} {year}",
                page(f"By our estimate, {place}'s {what} in {year} came to {fmt(second)}."),
                None,
            )
        )
    else:
        pages.append(
            (
                "old",
                f"{place} {what} {year - 3}",
                page(f"In {year - 3}, {place}'s {what} stood at {fmt(round(prev * 0.9, 2))}."),
                f"{year - 2}-0{r.randint(1, 9)}-1{r.randint(0, 9)}",
            )
        )
    sources, excerpts, n = _number(r, pages)
    was, are = ("were", "are") if what == "exports" else ("was", "is")
    q = r.choice(
        [
            f"What {are} {place}'s {what}?",
            f"what {'are' if are == 'are' else 'is'} the {what} of {place}",
            f"How big {are} {place}'s {what} right now?",
            f"Give me the latest {what} figure for {place}.",
        ]
    )
    if what == "population":
        q = r.choice([f"What's the population of {place}?", f"How many people live in {place}?"])
    if agree:
        answer = (
            f"{place}'s {what} for {year} {was} {fmt(value)}, according to the {office} [{n['main']}]. "
            + (
                f"An independent estimate gives the same figure [{n['second']}].\n\n"
                if fmt(second) == fmt(value)
                else f"An independent estimate puts it at {fmt(second)} [{n['second']}], so the two agree to "
                "within rounding.\n\n"
            )
            + f"For comparison, the {year - 1} figure was {fmt(prev)} [{n['main']}]. The {fmt(forecast)} figure "
            f"in the results is a forecast for {today.year + 1}, not an actual value [{n['forecast']}]."
        )
    elif conflict:
        answer = (
            f"The sources disagree. The {office} gives {place}'s {what} for {year} as {fmt(value)} [{n['main']}], "
            f"while another estimate puts it at {fmt(second)} [{n['second']}]. The official figure is the "
            f"{office}'s, so I'd go with {fmt(value)}, but the gap is large enough that it's worth checking which "
            "definition each uses.\n\n"
            f"The {fmt(forecast)} in the results is a forecast for {today.year + 1} [{n['forecast']}], and "
            f"{fmt(other_v)} is {other}'s figure, not {place}'s [{n['other']}]."
        )
    else:
        answer = (
            f"{place}'s {what} {was} {fmt(value)} in {year}, the latest annual figure from the {office} "
            f"[{n['main']}]. That's up from {fmt(prev)} in {year - 1} [{n['main']}].\n\n"
            f"Two other numbers in the results are about something else: {fmt(forecast)} is a forecast for "
            f"{today.year + 1} [{n['forecast']}], and {fmt(other_v)} is {other}'s {what} [{n['other']}]."
        )
    return q, sources, excerpts, answer


# --------------------------------------------------------------------------
# B2: the asked month or year
# --------------------------------------------------------------------------


def _asked_row(r: random.Random, today: dt.date) -> tuple[str, list[dict], list[str], str]:
    place = r.choice(_PLACES)
    what, unit = r.choice([("inflation rate", "{:.1f}%"), ("unemployment rate", "{:.1f}%"),
                           ("average house price", "${:,.0f}"), ("fuel price", "${:.2f} a litre")])  # fmt: skip
    fmt = unit.format
    office = f"{place} Statistics Office"
    # The asked month: a month before today.
    months_back = r.randint(1, 8)
    y, m = today.year, today.month - months_back
    while m < 1:
        y, m = y - 1, m + 12
    asked = f"{MONTHS[m - 1]} {y}"
    base = {"inflation rate": 4.0, "unemployment rate": 6.0, "average house price": 310_000, "fuel price": 1.6}[what]
    vals = {}
    for k in range(4):
        mm, yy = m - k * 3, y
        while mm < 1:
            yy, mm = yy - 1, mm + 12
        vals[(yy, mm)] = round(base * r.uniform(0.7, 1.3), 2 if what == "fuel price" else 1 if "rate" in what else 0)
    covered = r.random() < 0.7
    keys = list(vals)[0 if covered else 1 :]
    pages = []
    for i, (yy, mm) in enumerate(keys):
        pages.append(
            (
                f"p{i}",
                f"{place} {what}: {MONTHS[mm - 1]} {yy}",
                f"{r.choice(NAV)}\n{_para(r, place)}\nThe {office} reported a {what} of {fmt(vals[(yy, mm)])} for "
                f"{MONTHS[mm - 1]} {yy}.\n{r.choice(FOOTER).format(year=yy, site=office)}",
                f"{yy if mm < 12 else yy + 1}-{(mm % 12) + 1:02d}-0{r.randint(2, 9)}",
            )
        )
    pages.append(
        ("filler", f"{place} travel tips", f"{r.choice(NAV)}\nPack layers: {place}'s weather changes fast.", None)
    )
    sources, excerpts, n = _number(r, pages)
    q = r.choice([f"What was {place}'s {what} as of {asked}?", f"{place} {what} in {asked}?",
                  f"What was the {what} in {place} in {asked}?"])  # fmt: skip
    if covered:
        v = vals[(y, m)]
        older = keys[1]
        answer = (
            f"{place}'s {what} for {asked} was {fmt(v)}, according to the {office} [{n['p0']}].\n\n"
            f"The other figures in the results are for earlier months, such as {fmt(vals[older])} in "
            f"{MONTHS[older[1] - 1]} {older[0]} [{n['p1']}]."
        )
    else:
        latest = keys[0]
        answer = (
            f"The results don't include a figure for {asked}. The most recent one they have is "
            f"{fmt(vals[latest])} for {MONTHS[latest[1] - 1]} {latest[0]} [{n['p0']}], from the {office}. "
            f"The {asked} figure may not be published yet, or wasn't in these results."
        )
    return q, sources, excerpts, answer


# --------------------------------------------------------------------------
# B4: research reports
# --------------------------------------------------------------------------

POLICIES = [
    ("congestion charge", "traffic in the centre", "drivers entering the centre on weekdays pay a daily fee"),
    ("four-day school week", "test scores", "schools teach four longer days instead of five"),
    ("rent cap", "rents and new building", "yearly rent rises are limited to a fixed percentage"),
    ("free public transport", "car use", "buses and trams are free for residents"),
    ("sugar tax", "sugary drink sales", "drinks above a sugar threshold carry an extra levy"),
]


def _research_row(r: random.Random, today: dt.date) -> tuple[str, list[dict], list[str], str]:
    place = r.choice(_PLACES)
    policy, outcome, how = r.choice(POLICIES)
    start = today.year - r.randint(2, 5)
    drop = r.randint(8, 25)
    survey_for = r.randint(38, 62)
    small = r.randint(40, 120)
    uni = f"University of {_word(r, 2)}"
    group = f"{place} {r.choice(['Chamber of Commerce', 'Business Alliance', 'Retailers Association'])}"
    pages = [
        (
            "official",
            f"{place} city council: {policy} evaluation",
            f"Since the {policy} began in {start}, {how}. The council's evaluation reports a {drop}% fall in {outcome} "
            f"compared with the year before it started.",
            None,
        ),  # fmt: skip
        (
            "critics",
            f"{group}: the {policy} is hurting local business",
            f"The {group} says members in the affected area report lower sales and calls for the {policy} to be "
            "scaled back. It has not published figures to support the claim.",
            None,
        ),  # fmt: skip
        (
            "survey",
            f"Poll: {place} residents split on the {policy}",
            f"In a survey of residents, {survey_for}% supported keeping the {policy} and {100 - survey_for - 7}% "
            "opposed it; the rest were unsure.",
            f"{today.year}-0{r.randint(1, 9)}-15",
        ),  # fmt: skip
        (
            "study",
            f"{uni} study on the {place} {policy}",
            f"A small study of {small} households found changes in {outcome}, but its authors warn that the sample is "
            "small and that other changes in the same period may explain part of the effect.",
            None,
        ),  # fmt: skip
    ]
    sources, excerpts, n = _number(r, pages)
    q = r.choice([f"Has {place}'s {policy} worked?", f"What's the evidence on the {policy} in {place}?",
                  f"Research the effects of {place}'s {policy}."])  # fmt: skip
    answer = (
        f"**Summary:** The evidence so far suggests {place}'s {policy} reduced {outcome}: the council reports a "
        f"{drop}% fall [{n['official']}]. Residents are divided [{n['survey']}], businesses say it has cost them "
        f"sales without publishing figures [{n['critics']}], and the only independent study is small "
        f"[{n['study']}].\n\n"
        f"## What the policy does\n\nSince {start}, {how} [{n['official']}].\n\n"
        f"## Effect on {outcome}\n\nThe council's own evaluation finds a {drop}% fall compared with the year "
        f"before the {policy} began [{n['official']}]. A study by the {uni} of {small} households also saw "
        f"changes in {outcome}, but its authors caution that the sample is small and other changes over the same "
        f"period may explain part of it [{n['study']}].\n\n"
        f"## Business concerns\n\nThe {group} says its members report lower sales and wants the {policy} scaled "
        f"back [{n['critics']}]. It has not published numbers, so the size of any effect is unknown.\n\n"
        f"## Public opinion\n\n{survey_for}% of residents surveyed want to keep it and {100 - survey_for - 7}% "
        f"oppose it, with the rest unsure [{n['survey']}].\n\n"
        "## Where the evidence is weak\n\n"
        f"- The main figure comes from the council that runs the {policy}, not an independent body "
        f"[{n['official']}].\n"
        f"- The independent study is small [{n['study']}].\n"
        f"- The business claims have no published data behind them [{n['critics']}].\n\n"
        "An independent evaluation with a comparison area would settle most of these questions."
    )
    return q, sources, excerpts, answer


# --------------------------------------------------------------------------
# B5: linked pages
# --------------------------------------------------------------------------


def _links_row(r: random.Random, today: dt.date) -> tuple[str, list[dict], list[str], str]:
    place = r.choice(_PLACES)
    name = f"{_word(r, 2)} {r.choice(['Kitchen', 'Bistro', 'Café', 'Grill'])}"
    hours = r.choice(["11:00-22:00", "12:00-23:00", "08:00-16:00"])
    closed = r.choice(["Mondays", "Tuesdays", "Sundays"])
    dish = r.choice(["slow-cooked lamb", "mushroom risotto", "grilled fish tacos", "spinach pie"])
    price = r.randint(12, 38)
    good = (
        f"{r.choice(NAV)}\n{name} in {place} is open {hours}, closed on {closed}. The menu changes weekly; the "
        f"signature dish is the {dish} (${price}). Reservations are recommended at weekends.\n"
        f"{r.choice(FOOTER).format(year=today.year, site=name)}"
    )
    kind = r.choice(["one", "one", "unreadable", "both"])
    url_a = f"https://{name.lower().replace(' ', '').replace('é', 'e')}.example/"
    url_b = f"https://reviews.example/{place.lower()}/{name.lower().replace(' ', '-').replace('é', 'e')}"
    rating = round(r.uniform(3.2, 4.9), 1)
    review = (
        f"{name}: rated {rating} out of 5 from {r.randint(40, 900)} reviews. Diners praise the {dish}; some say "
        "service is slow at weekends."
    )
    if kind == "one":
        sources = [{"n": 1, "title": f"{name} | {place}", "url": url_a, "snippet": ""}]
        excerpts = [good]
        q = r.choice([f"Is this place open on {closed}? {url_a}", f"What are the opening hours here? {url_a}"])
        answer = (
            f"{name} is open {hours} and closed on {closed} [1]. Their signature dish is the {dish} at ${price}, "
            "and they recommend booking at weekends [1]."
        )
        if "open on" in q:
            answer = f"No, {name} is closed on {closed} [1]. On other days it's open {hours} [1]."
    elif kind == "unreadable":
        sources = [{"n": 1, "title": url_b, "url": url_b, "snippet": ""}]
        excerpts = [""]
        q = r.choice([f"What do people say about this restaurant? {url_b}", f"Summarise the reviews: {url_b}"])
        answer = (
            "I couldn't read that page: it may need a login or block automated access, so I don't know what the "
            f"reviews say. If you paste the text here, or turn on web search, I can look at reviews of {name} "
            "another way."
        )
    else:
        sources = [
            {"n": 1, "title": f"{name} | {place}", "url": url_a, "snippet": ""},
            {"n": 2, "title": f"{name} reviews", "url": url_b, "snippet": ""},
        ]
        excerpts = [good, review]
        q = f"Compare what these two pages say about {name}: {url_a} {url_b}"
        answer = (
            f"The restaurant's own page gives the basics: open {hours}, closed on {closed}, with the {dish} "
            f"(${price}) as its signature dish [1]. The review page rates it {rating} out of 5; diners also single "
            f"out the {dish}, but some say service is slow at weekends [2], which fits the restaurant's advice to "
            "book ahead then [1]."
        )
    return q, sources, excerpts, answer


# --------------------------------------------------------------------------
# public
# --------------------------------------------------------------------------

BUILDERS = {
    "long": (_long_row, "groundedMessage"),
    "asked": (_asked_row, "groundedMessage"),
    "research": (_research_row, "researchMessage"),
    "links": (_links_row, "linksMessage"),
}


def long_grounded_conversations(counts: dict[str, int], seed: int = 0) -> list[Conversation]:
    """Rows per kind in ``BUILDERS`` (e.g. ``{"long": 1200, "asked": 400, ...}``); [] without the bridge."""
    if not any(counts.values()) or not app_prompts.available():
        return []
    r = random.Random(seed)
    b = Batch()
    rows: list[Conversation] = []
    for kind, k in counts.items():
        build, fn = BUILDERS[kind]
        for _ in range(k):
            today = dt.date(2026, 1, 1) + dt.timedelta(days=r.randrange(730))
            q, sources, excerpts, answer = build(r, today)
            msg = b.ref("search", fn, q, sources, excerpts, today.isoformat())
            rows.append([{"role": "user", "content": msg}, {"role": "assistant", "content": answer}])
    b.run()
    rows = b.fill(rows)
    r.shuffle(rows)
    return rows
