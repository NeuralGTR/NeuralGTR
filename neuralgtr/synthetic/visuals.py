"""Synthetic visual-answer conversations: teach the model the formats the web chat draws.

The web app (``web/src/lib/visuals/quiz.ts``, ``chart.ts``, ``components/chat/visuals/``) turns
parts of a reply into interactive visuals: lettered multiple-choice questions become a quiz,
``Front:``/``Back:`` pairs become flip cards, a ```chart block of JSON becomes a chart, a
```mermaid block becomes a diagram and a markdown table becomes a sortable table. Without
examples a small model answers "quiz me" with a plain list (docs/project/decisions.md), so each
example here is a request and a reply in exactly those formats.

Every fact is generated or looked up here, never written by a model, so the answers are
right: arithmetic is computed, conversions are computed, and the few lookup tables (capitals,
element symbols, planets, basic Spanish and French words) are stable, uncontroversial facts.
Charts and diagrams mostly draw numbers and steps the user gives, so the model learns to use
what it was given and not invent figures.

The parsers below (``parse_text_quiz``, ``parse_flashcards``, ``chart_blocks``, ...) read the
same formats the web app reads; the tests and the ``visuals`` eval suite use them.
"""

from __future__ import annotations

import json
import math
import random
import re
from collections.abc import Callable

Conversation = list[dict[str, str]]
LETTERS = "ABCDEFGH"

# --------------------------------------------------------------------------
# facts (stable and uncontroversial; extend with care)
# --------------------------------------------------------------------------

CAPITALS = {
    "France": "Paris",
    "Germany": "Berlin",
    "Italy": "Rome",
    "Spain": "Madrid",
    "Portugal": "Lisbon",
    "Netherlands": "Amsterdam",
    "Belgium": "Brussels",
    "Austria": "Vienna",
    "Switzerland": "Bern",
    "Poland": "Warsaw",
    "Sweden": "Stockholm",
    "Norway": "Oslo",
    "Finland": "Helsinki",
    "Denmark": "Copenhagen",
    "Ireland": "Dublin",
    "Greece": "Athens",
    "Hungary": "Budapest",
    "Czech Republic": "Prague",
    "Romania": "Bucharest",
    "Egypt": "Cairo",
    "Kenya": "Nairobi",
    "Nigeria": "Abuja",
    "Ghana": "Accra",
    "Morocco": "Rabat",
    "Ethiopia": "Addis Ababa",
    "Japan": "Tokyo",
    "China": "Beijing",
    "India": "New Delhi",
    "Thailand": "Bangkok",
    "Vietnam": "Hanoi",
    "Indonesia": "Jakarta",
    "Philippines": "Manila",
    "South Korea": "Seoul",
    "Canada": "Ottawa",
    "Mexico": "Mexico City",
    "Argentina": "Buenos Aires",
    "Brazil": "Brasília",
    "Peru": "Lima",
    "Chile": "Santiago",
    "Colombia": "Bogotá",
    "Australia": "Canberra",
    "New Zealand": "Wellington",
    "Turkey": "Ankara",
    "United States": "Washington, D.C.",
}

ELEMENTS = [  # (name, symbol, atomic number)
    ("Hydrogen", "H", 1),
    ("Helium", "He", 2),
    ("Lithium", "Li", 3),
    ("Carbon", "C", 6),
    ("Nitrogen", "N", 7),
    ("Oxygen", "O", 8),
    ("Fluorine", "F", 9),
    ("Neon", "Ne", 10),
    ("Sodium", "Na", 11),
    ("Magnesium", "Mg", 12),
    ("Aluminium", "Al", 13),
    ("Silicon", "Si", 14),
    ("Phosphorus", "P", 15),
    ("Sulfur", "S", 16),
    ("Chlorine", "Cl", 17),
    ("Potassium", "K", 19),
    ("Calcium", "Ca", 20),
    ("Iron", "Fe", 26),
    ("Copper", "Cu", 29),
    ("Zinc", "Zn", 30),
    ("Silver", "Ag", 47),
    ("Tin", "Sn", 50),
    ("Gold", "Au", 79),
    ("Mercury", "Hg", 80),
    ("Lead", "Pb", 82),
    ("Uranium", "U", 92),
]

PLANETS = [  # (name, order from the Sun, type, mean diameter in km)
    ("Mercury", 1, "rocky", 4879),
    ("Venus", 2, "rocky", 12104),
    ("Earth", 3, "rocky", 12742),
    ("Mars", 4, "rocky", 6779),
    ("Jupiter", 5, "gas giant", 139820),
    ("Saturn", 6, "gas giant", 116460),
    ("Uranus", 7, "ice giant", 50724),
    ("Neptune", 8, "ice giant", 49244),
]

WORDS = {  # language -> topic -> (word, English)
    "Spanish": {
        "colours": [
            ("rojo", "red"),
            ("azul", "blue"),
            ("verde", "green"),
            ("amarillo", "yellow"),
            ("negro", "black"),
            ("blanco", "white"),
            ("naranja", "orange"),
            ("morado", "purple"),
            ("gris", "grey"),
            ("rosa", "pink"),
        ],
        "numbers": [
            ("uno", "one"),
            ("dos", "two"),
            ("tres", "three"),
            ("cuatro", "four"),
            ("cinco", "five"),
            ("seis", "six"),
            ("siete", "seven"),
            ("ocho", "eight"),
            ("nueve", "nine"),
            ("diez", "ten"),
        ],
        "days of the week": [
            ("lunes", "Monday"),
            ("martes", "Tuesday"),
            ("miércoles", "Wednesday"),
            ("jueves", "Thursday"),
            ("viernes", "Friday"),
            ("sábado", "Saturday"),
            ("domingo", "Sunday"),
        ],
    },
    "French": {
        "colours": [
            ("rouge", "red"),
            ("bleu", "blue"),
            ("vert", "green"),
            ("jaune", "yellow"),
            ("noir", "black"),
            ("blanc", "white"),
            ("gris", "grey"),
            ("rose", "pink"),
            ("violet", "purple"),
            ("marron", "brown"),
        ],
        "numbers": [
            ("un", "one"),
            ("deux", "two"),
            ("trois", "three"),
            ("quatre", "four"),
            ("cinq", "five"),
            ("six", "six"),
            ("sept", "seven"),
            ("huit", "eight"),
            ("neuf", "nine"),
            ("dix", "ten"),
        ],
        "days of the week": [
            ("lundi", "Monday"),
            ("mardi", "Tuesday"),
            ("mercredi", "Wednesday"),
            ("jeudi", "Thursday"),
            ("vendredi", "Friday"),
            ("samedi", "Saturday"),
            ("dimanche", "Sunday"),
        ],
    },
}

# --------------------------------------------------------------------------
# quizzes
# --------------------------------------------------------------------------

# A question: (question, options, index of the correct option, explanation).
Question = tuple[str, list[str], int, str]


def _options(r: random.Random, correct: str, wrong: list[str], k: int = 4) -> tuple[list[str], int]:
    """``correct`` plus ``k - 1`` distinct wrong options, shuffled; returns (options, index)."""
    seen = {correct.lower()}
    picked = []
    for w in wrong:
        if w.lower() not in seen:
            seen.add(w.lower())
            picked.append(w)
        if len(picked) == k - 1:
            break
    opts = [correct, *picked]
    r.shuffle(opts)
    return opts, opts.index(correct)


def _near(r: random.Random, value: int, spread: int, extra: tuple[int, ...] | list[int] = ()) -> list[str]:
    """Plausible wrong numbers: the given ones first (common mistakes), then nearby values."""
    out = [str(v) for v in extra if v != value and v > 0]
    while len(out) < 6:
        v = value + r.choice([-1, 1]) * r.randint(1, max(1, spread))
        if v > 0 and v != value:
            out.append(str(v))
    return out


def _times_q(r: random.Random, table: int | None = None) -> Question:
    a = table or r.randint(2, 12)
    b = r.randint(2, 12)
    a, b = (a, b) if table or r.random() < 0.5 else (b, a)
    v = a * b
    sign = r.choice(["x", "x", "×"])
    opts, i = _options(r, str(v), _near(r, v, max(a, b), [v + a, v - a, v + b, v - b, (a + 1) * (b + 1)]))
    return f"What is {a} {sign} {b}?", opts, i, f"{a} {sign} {b} = {v}."


def _add_q(r: random.Random) -> Question:
    a, b = r.randint(12, 999), r.randint(12, 999)
    v = a + b
    opts, i = _options(r, str(v), _near(r, v, 20, [v + 10, v - 10, v + 1, v - 100]))
    return f"What is {a} + {b}?", opts, i, f"{a} + {b} = {v}."


def _sub_q(r: random.Random) -> Question:
    a = r.randint(50, 999)
    b = r.randint(10, a - 1)
    v = a - b
    opts, i = _options(r, str(v), _near(r, v, 20, [v + 10, v - 10, v + 1, a + b]))
    return f"What is {a} - {b}?", opts, i, f"{a} - {b} = {v}."


def _div_q(r: random.Random) -> Question:
    b, v = r.randint(2, 12), r.randint(2, 12)
    a = b * v
    sign = r.choice(["÷", "/"])
    opts, i = _options(r, str(v), _near(r, v, 3, [v + 1, v - 1, b]))
    return f"What is {a} {sign} {b}?", opts, i, f"{a} {sign} {b} = {v}, because {b} x {v} = {a}."


def _square_q(r: random.Random) -> Question:
    n = r.randint(2, 20)
    v = n * n
    opts, i = _options(r, str(v), _near(r, v, 2 * n, [2 * n, v + n, v - n, (n + 1) ** 2]))
    return f"What is {n} squared?", opts, i, f"{n} squared is {n} x {n} = {v}."


def _percent_q(r: random.Random) -> Question:
    p = r.choice([5, 10, 15, 20, 25, 30, 40, 50, 75])
    base = r.choice([20, 40, 60, 80, 120, 160, 200, 240, 300, 400, 500, 800])
    v = base * p // 100
    if base * p % 100:
        return _square_q(r)
    opts, i = _options(r, str(v), _near(r, v, max(2, v // 3), [base * p // 10, v * 2, v + p]))
    return f"What is {p}% of {base}?", opts, i, f"{p}% of {base} is {base} x {p} / 100 = {v}."


def _capital_q(r: random.Random) -> Question:
    country = r.choice(sorted(CAPITALS))
    right = CAPITALS[country]
    wrong = r.sample([c for k, c in CAPITALS.items() if k != country], 3)
    opts, i = _options(r, right, wrong)
    return f"What is the capital of {country}?", opts, i, f"The capital of {country} is {right}."


def _symbol_q(r: random.Random) -> Question:
    name, sym, num = r.choice(ELEMENTS)
    if r.random() < 0.5:
        wrong = r.sample([s for n, s, _ in ELEMENTS if s != sym], 3)
        opts, i = _options(r, sym, wrong)
        return f"What is the chemical symbol for {name.lower()}?", opts, i, f"{name}'s symbol is {sym}."
    wrong = r.sample([n for n, s, _ in ELEMENTS if s != sym], 3)
    opts, i = _options(r, name, wrong)
    return f"Which element has the symbol {sym}?", opts, i, f"{sym} is {name.lower()}, atomic number {num}."


def _planet_q(r: random.Random) -> Question:
    kind = r.randrange(4)
    names = [p[0] for p in PLANETS]
    if kind == 0:
        p = r.choice(PLANETS)
        opts, i = _options(r, ordinal(p[1]), [ordinal(k) for k in r.sample(range(1, 9), 5)])
        return f"Which planet from the Sun is {p[0]}?", opts, i, f"{p[0]} is the {ordinal(p[1])} planet from the Sun."
    if kind == 1:
        opts, i = _options(r, "Jupiter", r.sample([n for n in names if n != "Jupiter"], 3))
        return "Which is the largest planet in the Solar System?", opts, i, "Jupiter, about 139,820 km across."
    if kind == 2:
        opts, i = _options(r, "Mercury", r.sample([n for n in names if n != "Mercury"], 3))
        return "Which planet is closest to the Sun?", opts, i, "Mercury is the first planet from the Sun."
    giant = r.choice([p for p in PLANETS if p[2] != "rocky"])
    rocky = r.sample([p[0] for p in PLANETS if p[2] == "rocky"], 3)
    opts, i = _options(r, giant[0], rocky)
    return "Which of these is not a rocky planet?", opts, i, f"{giant[0]} is a {giant[2]}; the others are rocky."


def _word_q(r: random.Random, lang: str | None = None) -> Question:
    lang = lang or r.choice(sorted(WORDS))
    topic = r.choice(sorted(WORDS[lang]))
    pairs = WORDS[lang][topic]
    word, meaning = r.choice(pairs)
    if r.random() < 0.5:
        wrong = r.sample([m for w, m in pairs if m != meaning], 3)
        opts, i = _options(r, meaning, wrong)
        return f'What does the {lang} word "{word}" mean?', opts, i, f'"{word}" means "{meaning}".'
    wrong = r.sample([w for w, m in pairs if w != word], 3)
    opts, i = _options(r, word, wrong)
    return f'How do you say "{meaning}" in {lang}?', opts, i, f'"{meaning}" in {lang} is "{word}".'


def _roman_q(r: random.Random) -> Question:
    n = r.randint(4, 2030)
    right = roman(n)
    wrong = [roman(k) for k in {n + 1, n - 1, n + 10, n - 10, n + 5, n + 100} if 0 < k < 4000]
    opts, i = _options(r, right, wrong)
    return f"How is {n} written in Roman numerals?", opts, i, f"{n} is {right} in Roman numerals."


def _convert_q(r: random.Random) -> Question:
    kind = r.randrange(3)
    if kind == 0:
        km = r.randint(1, 20)
        right = f"{km * 1000:,} m"
        wrong = [f"{km * 100:,} m", f"{km * 10_000:,} m", f"{km * 1000 + 100:,} m"]
        opts, i = _options(r, right, wrong)
        return f"How many metres are in {km} km?", opts, i, f"1 km is 1,000 m, so {km} km is {right}."
    if kind == 1:
        h = r.randint(2, 12)
        right = str(h * 60)
        opts, i = _options(r, right, _near(r, h * 60, 30, [h * 100, h * 30, (h + 1) * 60]))
        return f"How many minutes are in {h} hours?", opts, i, f"{h} x 60 = {h * 60} minutes."
    c = r.choice([0, 10, 20, 25, 30, 37, 40, 100])
    f = c * 9 / 5 + 32
    right = f"{f:g} °F"
    wrong = [f"{c + 32:g} °F", f"{c * 2:g} °F", f"{f + 10:g} °F", f"{f - 9:g} °F"]
    opts, i = _options(r, right, wrong)
    return f"What is {c} °C in Fahrenheit?", opts, i, f"°F = °C x 9/5 + 32, so {c} °C = {right}."


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def roman(n: int) -> str:
    out = ""
    for v, s in ((1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL")):
        out += s * (n // v)
        n %= v
    for v, s in ((10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")):
        out += s * (n // v)
        n %= v
    return out


# Topic -> (how users name it, question maker). Makers take only the RNG.
QUIZ_TOPICS: dict[str, tuple[list[str], Callable[[random.Random], Question]]] = {
    "multiplication": (["the multiplication table", "multiplication", "my times tables", "times tables"], _times_q),
    "arithmetic": (
        ["basic arithmetic", "mental math", "addition and subtraction", "maths"],
        lambda r: r.choice([_add_q, _sub_q, _div_q, _times_q, _square_q])(r),
    ),
    "percentages": (["percentages", "working out percentages"], _percent_q),
    "capitals": (["world capitals", "capital cities", "geography", "capitals of the world"], _capital_q),
    "elements": (["chemical symbols", "the periodic table", "chemistry elements"], _symbol_q),
    "planets": (["the planets", "the Solar System", "astronomy basics"], _planet_q),
    "spanish": (["basic Spanish", "Spanish vocabulary"], lambda r: _word_q(r, "Spanish")),
    "french": (["basic French", "French vocabulary"], lambda r: _word_q(r, "French")),
    "roman": (["Roman numerals"], _roman_q),
    "units": (["unit conversions", "converting units"], _convert_q),
}

QUIZ_ASKS = [
    "quiz me on {topic}",
    "Quiz me on {topic}",
    "Can you quiz me on {topic}?",
    "test me on {topic}",
    "Give me a quiz about {topic}",
    "make a {n}-question quiz on {topic}",
    "I want to practise {topic}. Give me some multiple-choice questions.",
    "Give me {n} multiple choice questions on {topic}",
    "practice quiz: {topic}",
    "Test my knowledge of {topic} please",
    "can u make me a quiz for {topic}",
]

QUIZ_INTROS = [
    "Here's a {n}-question quiz on {topic}. Pick an answer for each one.",
    "Sure! {n} questions on {topic}. Good luck!",
    "Here you go: a quick quiz on {topic}.",
    "Let's test your {topic}. Choose one answer per question.",
    "Here's a quiz on {topic} with {n} questions.",
]

QUIZ_OUTROS = ["", "", "Tell me if you'd like harder questions or another round.", "Want another set when you're done?"]


def quiz_text(questions: list[Question]) -> str:
    """Questions in the lettered format ``splitTextQuiz`` (web/src/lib/visuals/quiz.ts) draws."""
    blocks = []
    for k, (q, opts, ans, why) in enumerate(questions, 1):
        lines = [f"**{k}. {q}**", *(f"{LETTERS[j]}) {o}" for j, o in enumerate(opts))]
        lines += [f"Answer: {LETTERS[ans]}", f"Explanation: {why}"]
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def _quiz(r: random.Random) -> Conversation:
    key = r.choice(sorted(QUIZ_TOPICS))
    names, make = QUIZ_TOPICS[key]
    topic = r.choice(names)
    n = r.randint(5, 10)
    if key == "multiplication" and r.random() < 0.4:  # one table: "the 7 times table"
        t = r.randint(2, 12)
        topic = f"the {t} times table"
        questions = _distinct(r, lambda rr: _times_q(rr, t), n)
    else:
        questions = _distinct(r, make, n)
    n = len(questions)
    ask = r.choice(QUIZ_ASKS).format(topic=topic, n=n)
    title = topic[0].upper() + topic[1:]
    title = title[4:5].upper() + title[5:] if title.startswith("The ") else title
    parts = [r.choice(QUIZ_INTROS).format(topic=topic, n=n), f"### Quiz: {title}", quiz_text(questions)]
    if outro := r.choice(QUIZ_OUTROS):
        parts.append(outro)
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": "\n\n".join(parts)}]


def _distinct(r: random.Random, make: Callable[[random.Random], Question], n: int) -> list[Question]:
    out, seen = [], set()
    for _ in range(n * 20):
        q = make(r)
        if q[0] not in seen:
            seen.add(q[0])
            out.append(q)
        if len(out) == n:
            break
    return out


# --------------------------------------------------------------------------
# flashcards
# --------------------------------------------------------------------------


def _flashcards(r: random.Random) -> Conversation:
    kind = r.randrange(5)
    if kind == 0:
        lang = r.choice(sorted(WORDS))
        topic = r.choice(sorted(WORDS[lang]))
        cards = list(WORDS[lang][topic])
        name = f"{lang} {topic}"
    elif kind == 1:
        cards = [(name, sym) for name, sym, _ in r.sample(ELEMENTS, r.randint(8, 12))]
        name = "chemical symbols"
    elif kind == 2:
        cards = [(f"Capital of {c}", CAPITALS[c]) for c in r.sample(sorted(CAPITALS), r.randint(8, 12))]
        name = "capital cities"
    elif kind == 3:
        t = r.randint(2, 12)
        cards = [(f"{t} x {k}", str(t * k)) for k in range(1, 13)]
        name = f"the {t} times table"
    else:
        cards = [(str(n), roman(n)) for n in sorted(r.sample(range(1, 100), r.randint(8, 12)))]
        name = "Roman numerals"
    r.shuffle(cards)
    ask = r.choice(
        [
            "make flashcards for {t}",
            "Can you make me flashcards to learn {t}?",
            "flash cards: {t}",
            "I need to memorise {t}. Flashcards please.",
            "Create a set of flashcards on {t}",
        ]
    ).format(t=name)
    body = "\n\n".join(f"Front: {f}\nBack: {b}" for f, b in cards)
    intro = r.choice(
        [
            f"Here are {len(cards)} flashcards for {name}. Flip each one to check yourself.",
            f"Sure, {len(cards)} cards on {name}:",
            f"Here's a deck for {name}.",
        ]
    )
    return [
        {"role": "user", "content": ask},
        {"role": "assistant", "content": f"{intro}\n\n### Flashcards: {name[0].upper() + name[1:]}\n\n{body}"},
    ]


# --------------------------------------------------------------------------
# tables
# --------------------------------------------------------------------------


def markdown_table(head: list[str], rows: list[list[str]], numeric: set[int] = frozenset()) -> str:
    align = ["---:" if i in numeric else "---" for i in range(len(head))]
    lines = [f"| {' | '.join(head)} |", f"| {' | '.join(align)} |"]
    lines += [f"| {' | '.join(row)} |" for row in rows]
    return "\n".join(lines)


def _table(r: random.Random) -> Conversation:
    kind = r.randrange(5)
    if kind == 0:
        ask = r.choice(["Make a table of the planets", "table comparing the planets", "List the planets in a table"])
        rows = [[n, str(o), t, f"{d:,}"] for n, o, t, d in PLANETS]
        table = markdown_table(["Planet", "Order from Sun", "Type", "Diameter (km)"], rows, {1, 3})
        intro = "Here are the eight planets, in order from the Sun:"
        outro = "Jupiter is the largest; Mercury is the smallest and closest to the Sun."
    elif kind == 1:
        els = sorted(r.sample(ELEMENTS, r.randint(6, 10)), key=lambda e: e[2])
        ask = r.choice(["Put some common elements in a table with symbols and atomic numbers", "table of elements"])
        table = markdown_table(["Element", "Symbol", "Atomic number"], [[n, s, str(z)] for n, s, z in els], {2})
        intro = "Here are some common elements:"
        outro = "The atomic number is the number of protons in the nucleus."
    elif kind == 2:
        t = r.randint(2, 15)
        ask = r.choice([f"Show the {t} times table as a table", f"{t} times table in a table please"])
        table = markdown_table(["Calculation", "Result"], [[f"{t} x {k}", str(t * k)] for k in range(1, 13)], {1})
        intro = f"The {t} times table, from 1 to 12:"
        outro = f"Each row adds {t} to the one before."
    elif kind == 3:
        p, rate, years = r.choice([1000, 5000, 10000]), r.choice([3, 4, 5, 6, 7, 8]), r.choice([5, 8, 10])
        ask = f"Make a table of how ${p:,} grows at {rate}% a year, compounded yearly, over {years} years"
        rows, bal = [], float(p)
        for y in range(1, years + 1):
            interest = bal * rate / 100
            bal += interest
            rows.append([str(y), f"${interest:,.2f}", f"${bal:,.2f}"])
        table = markdown_table(["Year", "Interest earned", "Balance"], rows, {0, 1, 2})
        intro = f"Starting with ${p:,} at {rate}% a year:"
        outro = f"After {years} years the balance is {rows[-1][2]}, of which ${bal - p:,.2f} is interest."
    else:
        items = _user_items(r)
        ask, (head, rows), intro, outro = items
        table = markdown_table(head, rows, {1})
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": f"{intro}\n\n{table}\n\n{outro}"}]


# Things users list with numbers: (what, unit, item names, value range).
USER_DATA = [
    (
        "monthly budget",
        "$",
        ["Rent", "Groceries", "Transport", "Utilities", "Savings", "Eating out", "Phone"],
        (40, 1600),
    ),
    ("sales by month", "units", ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"], (80, 900)),
    ("study hours this week", "hours", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], (0, 8)),
    ("survey answers", "%", ["Very happy", "Happy", "Neutral", "Unhappy", "Very unhappy"], (3, 45)),
    ("website visitors by source", "visits", ["Search", "Direct", "Social", "Email", "Referral"], (120, 9000)),
    ("steps per day", "steps", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], (2000, 15000)),
    ("team scores", "points", ["Red", "Blue", "Green", "Yellow"], (10, 99)),
]


def _given(r: random.Random) -> tuple[str, str, list[str], list[int]]:
    what, unit, names, (lo, hi) = r.choice(USER_DATA)
    if names[0] in ("Jan", "Mon"):
        names = names[: r.randint(4, len(names))]
    else:
        names = r.sample(names, r.randint(3, len(names)))
    values = [r.randint(lo, hi) for _ in names]
    if unit == "%":  # shares that add up to 100
        values = [max(1, round(v * 100 / sum(values))) for v in values]
        values[values.index(max(values))] += 100 - sum(values)
    return what, unit, names, values


def _fmt(v: float, unit: str) -> str:
    s = f"{v:,.0f}" if float(v).is_integer() else f"{v:,.2f}"
    return f"${s}" if unit == "$" else f"{s}%" if unit == "%" else f"{s} {unit}"


def _user_items(r: random.Random) -> tuple[str, tuple[list[str], list[list[str]]], str, str]:
    what, unit, names, values = _given(r)
    listed = ", ".join(f"{n} {_fmt(v, unit)}" for n, v in zip(names, values, strict=True))
    ask = r.choice(["Put this in a table: {l}", "Make a table of my {w}: {l}", "{w}: {l}. table please"])
    head = ["Item" if names[0] not in ("Jan", "Mon") else "Period", f"Value ({unit})"]
    rows = [[n, f"{v:,}"] for n, v in zip(names, values, strict=True)]
    total = sum(values)
    big = names[values.index(max(values))]
    outro = f"The largest is {big}." + ("" if unit == "%" else f" The total is {_fmt(total, unit)}.")
    return ask.format(l=listed, w=what), (head, rows), f"Here's your {what}:", outro


# --------------------------------------------------------------------------
# charts
# --------------------------------------------------------------------------


def chart_block(spec: dict) -> str:
    return "```chart\n" + json.dumps(spec, ensure_ascii=False) + "\n```"


def _chart(r: random.Random) -> Conversation:
    kind = r.randrange(5)
    if kind <= 1:  # numbers the user gives
        what, unit, names, values = _given(r)
        listed = ", ".join(f"{n}: {_fmt(v, unit)}" for n, v in zip(names, values, strict=True))
        timeline = names[0] in ("Jan", "Mon")
        shares = unit == "%" or (unit == "$" and r.random() < 0.5)
        ctype = "line" if timeline and r.random() < 0.5 else "pie" if shares and not timeline else "bar"
        ask = r.choice(
            [
                "Can you chart my {w}? {l}",
                "Make a chart of this: {l}",
                "plot my {w}: {l}",
                "Graph these numbers ({w}): {l}",
                "Visualize my {w} as a {t} chart: {l}",
            ]
        ).format(w=what, l=listed, t=ctype)
        spec = {"type": ctype, "title": what[0].upper() + what[1:], "x": names}
        spec["series"] = [{"name": what[0].upper() + what[1:], "data": values}]
        if unit in ("$", "%"):
            spec["unit"] = unit
        else:
            spec["yLabel"] = unit[0].upper() + unit[1:]
        big = names[values.index(max(values))]
        small = names[values.index(min(values))]
        words = (
            f"{big} is the highest at {_fmt(max(values), unit)} and {small} the lowest at {_fmt(min(values), unit)}."
        )
        intro = r.choice([f"Here's your {what}:", f"Here's a {ctype} chart of your {what}."])
    elif kind == 2:  # compound growth, computed
        p, rate, years = r.choice([1000, 5000, 10000]), r.choice([3, 5, 7, 10]), r.choice([10, 15, 20])
        ask = r.choice(
            [
                f"Chart how ${p:,} grows at {rate}% a year over {years} years",
                f"plot compound growth of {p} dollars at {rate} percent for {years} years",
            ]
        )
        data = [round(p * (1 + rate / 100) ** y, 2) for y in range(years + 1)]
        spec = {"type": "line", "title": f"${p:,} at {rate}% a year", "x": [str(y) for y in range(years + 1)]}
        spec |= {"series": [{"name": "Balance", "data": data}], "unit": "$", "xLabel": "Year"}
        words = f"After {years} years the balance is ${data[-1]:,.2f}."
        words += " The curve bends upward because interest earns interest."
        intro = "Here's the balance year by year, compounded yearly:"
    elif kind == 3:  # a function, computed
        f, name = r.choice(
            [(lambda x: x * x, "y = x²"), (lambda x: x**3, "y = x³"), (lambda x: 2 * x + 1, "y = 2x + 1")]
        )
        xs = list(range(-5, 6))
        ask = r.choice([f"plot {name} from -5 to 5", f"Graph {name} for x between -5 and 5"])
        spec = {
            "type": "line",
            "title": name,
            "x": [str(x) for x in xs],
            "series": [{"name": "y", "data": [f(x) for x in xs]}],
        }
        spec |= {"xLabel": "x", "yLabel": "y"}
        words = {
            "y = x²": "A parabola: symmetric about x = 0, with its minimum at (0, 0).",
            "y = x³": "An S-shaped curve through the origin: negative for x < 0, positive for x > 0.",
            "y = 2x + 1": "A straight line with slope 2 that crosses the y-axis at 1.",
        }[name]
        intro = f"Here's {name} for x from -5 to 5:"
    else:  # planet sizes, looked up
        ask = r.choice(["Make a bar chart comparing the sizes of the planets", "chart the planets by diameter"])
        spec = {"type": "bar", "title": "Planet diameters", "x": [p[0] for p in PLANETS]}
        spec |= {"series": [{"name": "Diameter", "data": [p[3] for p in PLANETS]}], "yLabel": "km", "horizontal": True}
        words = "Jupiter and Saturn dwarf the rest; Earth is the largest of the rocky planets."
        intro = "Mean diameters of the planets, in km:"
    return [
        {"role": "user", "content": ask},
        {"role": "assistant", "content": f"{intro}\n\n{chart_block(spec)}\n\n{words}"},
    ]


# --------------------------------------------------------------------------
# diagrams
# --------------------------------------------------------------------------

PROCESSES = [  # (name, steps) the user describes; the reply draws them
    ("our signup flow", ["User enters email", "We send a code", "User enters the code", "Account created"]),
    (
        "making tea",
        ["Boil water", "Put a tea bag in a cup", "Pour the water", "Steep 3 to 5 minutes", "Remove the bag"],
    ),
    (
        "our order process",
        ["Customer places order", "Payment taken", "Order packed", "Order shipped", "Order delivered"],
    ),
    ("the bug triage process", ["Bug reported", "Reproduce it", "Assign a priority", "Fix it", "Review and release"]),
    ("publishing a blog post", ["Draft the post", "Edit", "Add images", "Schedule", "Publish", "Share"]),
    (
        "onboarding a new hire",
        ["Send contract", "Set up accounts", "First-day welcome", "Training week", "30-day check-in"],
    ),
]
CHECKS = [  # (step after which a check happens, the question, what happens when it fails)
    ("User enters the code", "Code correct?", "Show an error"),
    ("Payment taken", "Payment OK?", "Ask for another card"),
    ("Reproduce it", "Reproducible?", "Ask for more details"),
    ("Edit", "Approved?", "Revise the draft"),
]
KNOWN_FLOWS = [
    ("the water cycle", "flowchart LR", ["Evaporation", "Condensation", "Precipitation", "Collection"], True),
    (
        "how a bill becomes a law in the US",
        "flowchart TD",
        ["Bill introduced", "Committee review", "House vote", "Senate vote", "President signs or vetoes"],
        False,
    ),
    (
        "the scientific method",
        "flowchart TD",
        ["Ask a question", "Research", "Form a hypothesis", "Experiment", "Analyse results", "Draw a conclusion"],
        False,
    ),
    (
        "the software development lifecycle",
        "flowchart LR",
        ["Plan", "Design", "Build", "Test", "Release", "Maintain"],
        True,
    ),
]


def _node(i: int, label: str) -> str:
    return f'S{i}["{label}"]' if re.search(r"[()\[\]{}:;,\"']", label) else f"S{i}[{label}]"


def _diagram(r: random.Random) -> Conversation:
    kind = r.randrange(4)
    if kind <= 1:
        name, steps = r.choice(PROCESSES)
        check = next((c for c in CHECKS if c[0] in steps), None) if kind == 0 else None
        listed = ", then ".join(s[0].lower() + s[1:] for s in steps)
        if check:
            listed += f". After '{check[0].lower()}' we check: {check[1].lower()} If not, {check[2].lower()}."
        ask = r.choice(
            ["Draw a flowchart of {n}: {l}", "Make a diagram for {n}. Steps: {l}", "flowchart please: {n} - {l}"]
        )
        ask = ask.format(n=name, l=listed)
        lines = ["flowchart TD"]
        for i, s in enumerate(steps):
            lines.append(f"    {_node(i, s)}")
        k = steps.index(check[0]) if check else -1
        for i in range(len(steps) - 1):
            if i == k:
                lines.append(f"    S{i} --> C{{{check[1]}}}")
                lines.append(f"    C -- Yes --> S{i + 1}")
                lines.append(f'    C -- No --> E["{check[2]}"]')
                lines.append(f"    E --> S{i}")
            else:
                lines.append(f"    S{i} --> S{i + 1}")
        words = f"It runs top to bottom from {steps[0].lower()} to {steps[-1].lower()}."
        if check:
            words += f" The diamond is the check: {check[1].lower()} A no loops back after the error step."
        intro = f"Here's {name} as a flowchart:"
    elif kind == 2:
        name, header, steps, cycle = r.choice(KNOWN_FLOWS)
        ask = r.choice([f"Draw a diagram of {name}", f"diagram explaining {name}", f"Show me {name} as a flowchart"])
        lines = [header, *(f"    {_node(i, s)}" for i, s in enumerate(steps))]
        lines += [f"    S{i} --> S{i + 1}" for i in range(len(steps) - 1)]
        if cycle:
            lines.append(f"    S{len(steps) - 1} --> S0")
        words = " → ".join(steps) + (", and then it repeats." if cycle else ".")
        intro = f"Here's {name}:"
    else:
        events = sorted(r.sample(range(1990, 2026), r.randint(4, 6)))
        # Milestones in an order a company could reach them, so the story reads right.
        milestones = [
            "Founded",
            "First product",
            "Reached 1,000 customers",
            "Opened a second office",
            "Hired the 100th employee",
            "Moved to a new building",
            "Launched the app",
            "Expanded abroad",
        ]
        labels = [milestones[i] for i in sorted(r.sample(range(len(milestones)), len(events)))]
        listed = "; ".join(f"{y}: {e.lower()}" for y, e in zip(events, labels, strict=True))
        ask = r.choice([f"Make a timeline of our company history: {listed}", f"timeline please - {listed}"])
        lines = [
            "timeline",
            "    title Company history",
            *(f"    {y} : {e}" for y, e in zip(events, labels, strict=True)),
        ]
        words = f"It spans {events[-1] - events[0]} years, from {events[0]} to {events[-1]}."
        intro = "Here's your timeline:"
    block = "```mermaid\n" + "\n".join(lines) + "\n```"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": f"{intro}\n\n{block}\n\n{words}"}]


# --------------------------------------------------------------------------
# the mix
# --------------------------------------------------------------------------

# Kind -> (share of the examples, maker). Quizzes get the most: they are what users ask for
# most and the format with the most to get right.
KINDS: dict[str, tuple[float, Callable[[random.Random], Conversation]]] = {
    "quiz": (0.4, _quiz),
    "flashcards": (0.15, _flashcards),
    "table": (0.15, _table),
    "chart": (0.15, _chart),
    "diagram": (0.15, _diagram),
}


def visual_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """``n`` request/reply conversations in the formats the web chat draws, mixed by ``KINDS``."""
    r = random.Random(seed)
    kinds = list(KINDS)
    weights = [KINDS[k][0] for k in kinds]
    out = [KINDS[k][1](r) for k in (kinds[i % len(kinds)] for i in range(min(n, len(kinds))))]
    out += [KINDS[r.choices(kinds, weights)[0]][1](r) for _ in range(n - len(out))]
    r.shuffle(out)
    return out


# --------------------------------------------------------------------------
# parsers (the same formats the web app reads; used by tests and evals)
# --------------------------------------------------------------------------

_Q_RE = re.compile(r"^\s*(?:\*\*)?\s*(?:Question\s*)?(\d+)[.):]\s*(.+?)\s*(?:\*\*)?\s*$", re.I)
_OPT_RE = re.compile(r"^\s*(?:[-*]\s*)?\(?([A-Ha-h])[).:]\s+(.+?)\s*$")
_ANS_RE = re.compile(r"^\s*(?:\*\*)?\s*(?:Correct\s+)?Answer\s*(?:\*\*)?\s*[:\-]\s*(?:\*\*)?\s*\(?([A-Ha-h])\b", re.I)


def parse_text_quiz(text: str) -> list[dict]:
    """Lettered questions in a reply: ``[{"question", "options", "answer"}]`` (answer is an index or None)."""
    out: list[dict] = []
    cur: dict | None = None
    for line in text.splitlines():
        if (m := _Q_RE.match(line)) and not _OPT_RE.match(line):
            cur = {"question": m.group(2).strip("* "), "options": [], "answer": None}
            out.append(cur)
        elif cur is not None and (m := _OPT_RE.match(line)) and cur["answer"] is None:
            cur["options"].append(m.group(2).strip())
        elif cur is not None and (m := _ANS_RE.match(line)) and cur["answer"] is None:
            i = LETTERS.index(m.group(1).upper())
            cur["answer"] = i if i < len(cur["options"]) else None
    return [q for q in out if len(q["options"]) >= 2]


_FRONT_RE = re.compile(r"^\s*(?:\*\*)?(?:Front|Term|Q)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+?)\s*$", re.I)
_BACK_RE = re.compile(r"^\s*(?:\*\*)?(?:Back|Definition|A)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+?)\s*$", re.I)


def parse_flashcards(text: str) -> list[tuple[str, str]]:
    cards, front = [], None
    for line in text.splitlines():
        if m := _FRONT_RE.match(line):
            front = m.group(1)
        elif (m := _BACK_RE.match(line)) and front is not None:
            cards.append((front.strip("* "), m.group(1).strip("* ")))
            front = None
    return cards


def fenced_blocks(text: str, lang: str) -> list[str]:
    return re.findall(rf"```{lang}[ \t]*\n(.*?)```", text, re.S)


def chart_blocks(text: str) -> list[dict]:
    """The ```chart blocks that parse as JSON with at least one numeric series."""
    out = []
    for body in fenced_blocks(text, "chart"):
        try:
            spec = json.loads(body)
        except ValueError:
            continue
        series = spec.get("series") if isinstance(spec, dict) else None
        if isinstance(series, list) and series and all(isinstance(s, dict) and s.get("data") for s in series):
            out.append(spec)
    return out


_MERMAID_HEAD = re.compile(
    r"^\s*(flowchart|graph|sequenceDiagram|timeline|mindmap|stateDiagram(?:-v2)?|erDiagram|gantt|pie|classDiagram|journey|quadrantChart)\b"
)


def mermaid_blocks(text: str) -> list[str]:
    return [b for b in fenced_blocks(text, "mermaid") if _MERMAID_HEAD.match(b)]


_SEP_RE = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$")


def markdown_tables(text: str) -> list[list[list[str]]]:
    """Markdown tables as rows of cells (header first, separator dropped)."""
    lines, out, i = text.splitlines(), [], 0
    while i < len(lines) - 1:
        if "|" in lines[i] and _SEP_RE.match(lines[i + 1]):
            rows = [lines[i]]
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(lines[i])
                i += 1
            out.append([[c.strip() for c in row.strip().strip("|").split("|")] for row in rows])
        else:
            i += 1
    return out


def solve_arithmetic(question: str) -> float | None:
    """The value of a plain arithmetic question ("What is 7 x 6?"), or None. No ``eval``."""
    m = re.search(r"(\d[\d,.]*\s*(?:[-+x×*/÷]\s*\d[\d,.]*\s*)+)", question)
    if not m or not re.search(r"[-+x×*/÷]", m.group(1)):
        return None
    tokens = re.findall(r"\d[\d,]*(?:\.\d+)?|[-+x×*/÷]", m.group(1))
    try:
        nums = [float(tokens[0].replace(",", ""))]
        ops = []
        for op, num in zip(tokens[1::2], tokens[2::2], strict=True):
            ops.append(op)
            nums.append(float(num.replace(",", "")))
    except (ValueError, IndexError):
        return None
    # x × * / ÷ first, then + -.
    vals, pending = [nums[0]], []
    for op, v in zip(ops, nums[1:], strict=True):
        if op in "x×*":
            vals[-1] *= v
        elif op in "/÷":
            if v == 0:
                return None
            vals[-1] /= v
        else:
            pending.append(op)
            vals.append(v)
    total = vals[0]
    for op, v in zip(pending, vals[1:], strict=True):
        total = total + v if op == "+" else total - v
    return total


def same_number(a: str, b: float) -> bool:
    m = re.search(r"-?\d[\d,]*(?:\.\d+)?", a)
    return bool(m) and math.isclose(float(m.group().replace(",", "")), b, rel_tol=1e-9, abs_tol=1e-9)
