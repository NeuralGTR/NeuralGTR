"""The app's helper calls as training rows (v8 plan D1-D6 and A2).

Besides chatting, the web app asks the model for small jobs, each as one user message built by
the app's own code (``web/src/lib``): a chat title (``titlePrompt``), a running summary as a
structured checkpoint (``summaryPrompt``), memory changes (``memoryPrompt``, JSON), whether to search (``planPrompt``),
search queries (``queryPrompt``), a quiz answer key (``answerKeyPrompt``) and canvas edits
(``editPrompt``). Earlier versions often failed these formats. Here the prompts come from the app
through ``app_prompts`` (so they can't drift), the targets are computed from known facts, and
every target is run through the app's own parser (``cleanTitle``, ``parseMemoryOps``,
``parsePlan``, ``parseQueries``, ``answerKeyComment``, ``extractEdit``); a row whose target the
app would read differently is dropped.
"""

from __future__ import annotations

import json
import random
import re

from neuralgtr.synthetic import app_prompts
from neuralgtr.synthetic.app_prompts import Batch

Conversation = list[dict[str, str]]

NAMES = ["Ana", "Ben", "Chidi", "Dana", "Elif", "Farid", "Grace", "Hiro", "Ines", "Jamal", "Kira", "Luca", "Maya",
         "Nils", "Olu", "Priya", "Rosa", "Sven", "Tara", "Umar", "Vera", "Wen", "Yara", "Zeynep"]  # fmt: skip
TODAYS = [f"2026-{m:02d}-{d:02d}" for m in range(7, 13) for d in (3, 11, 19, 27)] + [
    f"2027-{m:02d}-{d:02d}" for m in range(1, 13) for d in (5, 14, 23)
]


def _row(prompt: str, target: str) -> Conversation:
    return [{"role": "user", "content": prompt}, {"role": "assistant", "content": target}]


# --------------------------------------------------------------------------
# D1: titles
# --------------------------------------------------------------------------

# (first message, start of the reply, label). Languages follow the user's message.
TITLE_SEEDS = [
    (
        "How do I make a sourdough starter from scratch?",
        "You only need flour and water. Mix equal weights...",
        "Making a sourdough starter",
    ),
    (
        "My Python script says 'KeyError: user_id'. What does that mean?",
        "A KeyError means the dictionary has no...",
        "Fixing a Python KeyError",
    ),
    (
        "Plan a 5-day trip to Japan in April for two people",
        "Here's a 5-day plan: Day 1 Tokyo...",
        "Japan trip in April",
    ),
    (
        "Can you explain how compound interest works?",
        "Compound interest is interest on interest...",
        "How compound interest works",
    ),
    (
        "Write a cover letter for a junior data analyst job",
        "Dear Hiring Manager, I'm applying for...",
        "Junior data analyst cover letter",
    ),
    (
        "What's the difference between a virus and a bacterium?",
        "Bacteria are living single cells; viruses...",
        "Viruses vs bacteria",
    ),
    (
        "Help me write a birthday message for my grandma",
        "Here are a few ideas: Happy birthday, Grandma...",
        "Birthday message for grandma",
    ),
    ("¿Cuántos habitantes tiene Madrid?", "Madrid tiene unos 3,4 millones de habitantes...", "Población de Madrid"),
    (
        "Wie funktioniert eine Wärmepumpe?",
        "Eine Wärmepumpe nimmt Wärme aus der Umgebung...",
        "Funktionsweise einer Wärmepumpe",
    ),
    (
        "Comment faire une pâte à crêpes ?",
        "Pour environ 12 crêpes, mélangez 250 g de farine...",
        "Recette de pâte à crêpes",
    ),
    ("Bugün akşam yemeği için ne pişirebilirim?", "Hızlı bir seçenek: mercimek çorbası...", "Akşam yemeği fikirleri"),
    (
        "Como faço para economizar dinheiro todo mês?",
        "Comece anotando todos os gastos...",
        "Dicas para economizar dinheiro",
    ),
    (
        "Quanto tempo leva para cozinhar arroz integral?",
        "Cerca de 40 a 45 minutos em fogo baixo...",
        "Tempo de cozimento do arroz integral",
    ),
    (
        "Was ist der Unterschied zwischen Wetter und Klima?",
        "Wetter beschreibt den Zustand der Atmosphäre...",
        "Wetter und Klima",
    ),
    (
        "Translate 'where is the train station' into Italian",
        '"Dov\'è la stazione ferroviaria?"',
        "Italian translation request",
    ),
    (
        "Give me a 20-minute bodyweight workout",
        "Do 3 rounds: 15 squats, 10 push-ups...",
        "20-minute bodyweight workout",
    ),
    (
        "Why is the sky blue?",
        "Sunlight scatters off air molecules, and blue light scatters most...",
        "Why the sky is blue",
    ),
    (
        "Can you review my SQL query? SELECT * FROM orders WHERE date > '2026-01-01'",
        "It works, but a few improvements: select only the columns...",
        "Reviewing an SQL query",
    ),
    (
        "I'm feeling overwhelmed with my thesis. Any advice?",
        "That's very common. Try breaking it into...",
        "Managing thesis stress",
    ),
    (
        "What should I name my new golden retriever puppy?",
        "Some ideas: Sunny, Maple, Biscuit...",
        "Golden retriever puppy names",
    ),
    ("Explain recursion like I'm 10", "Imagine a set of nesting dolls...", "Recursion explained simply"),
    ("How do I center a div in CSS?", "The simplest way today is flexbox: display: flex...", "Centering a div in CSS"),
    (
        "Is it safe to eat raw cookie dough?",
        "Raw dough carries two risks: raw flour and raw eggs...",
        "Raw cookie dough safety",
    ),
    (
        "Summarise the causes of the French Revolution",
        "The main causes were fiscal crisis, social inequality...",
        "French Revolution causes",
    ),
    (
        "日本語で「ありがとう」の丁寧な言い方は？",
        "「ありがとうございます」が一般的な丁寧な言い方です...",
        "ありがとうの丁寧な言い方",
    ),
    (
        "Help me split rent fairly between three roommates with different room sizes",
        "One fair method is to price each room by its share of the floor area...",
        "Splitting rent by room size",
    ),
    (
        "What are good houseplants for low light?",
        "Snake plants, ZZ plants and pothos all cope well...",
        "Low-light houseplants",
    ),
    ("Write a haiku about autumn rain", "Cold rain on the roof / ...", "Autumn rain haiku"),
    (
        "How do I negotiate a higher salary?",
        "Start by researching the market rate for the role...",
        "Negotiating a higher salary",
    ),
    (
        "Kann man Spinat aufwärmen?",
        "Ja, wenn er schnell abgekühlt und im Kühlschrank aufbewahrt wurde...",
        "Spinat aufwärmen",
    ),
    (
        "¿Qué libros me recomiendas para aprender a programar?",
        "Para empezar, «Automate the Boring Stuff»...",
        "Libros para aprender a programar",
    ),
    (
        "Quelle est la différence entre « savoir » et « connaître » ?",
        "« Savoir » s'utilise pour des faits...",
        "Savoir ou connaître",
    ),
]


def _code_titles(r: random.Random) -> list[tuple[str, str, str]]:
    from neuralgtr.synthetic.coding import all_py_tasks

    out = []
    for t in all_py_tasks():
        words = t.name.replace("_", " ")
        label = r.choice([f"Python {words} function", f"Writing {words} in Python", f"{words.capitalize()} in Python"])
        if len(label.split()) > 6:
            continue
        out.append((f"Write a Python function that {t.desc}.", f"```python\n{t.code.splitlines()[0]}\n...", label))
    return out


def _title_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, str, Conversation]]:
    pool = TITLE_SEEDS * 4 + _code_titles(r)
    r.shuffle(pool)
    rows = []
    for user, reply, label in pool[:n]:
        prompt = b.ref("title", "titlePrompt", user, reply)
        check = b.ref("title", "cleanTitle", label, reply)
        rows.append((check, label, _row(prompt, label)))
    return rows


# --------------------------------------------------------------------------
# D2: running summaries
# --------------------------------------------------------------------------


# Section titles of web/src/lib/chat/checkpoint.ts SECTIONS.
CHECKPOINT_TITLES = {
    "objective": "Objective",
    "requirements": "Requirements",
    "decisions": "Decisions",
    "sources": "Files and sources",
    "done": "Done",
    "open": "Open",
}


def _summary_scene(r: random.Random) -> tuple[list[dict], dict[str, list[str]], str]:
    """A conversation whose facts are known and the checkpoint sections that keep them (lib/chat/checkpoint.ts)."""
    name = r.choice(NAMES)
    kind = r.choice(["trip", "project", "job", "recipe", "move"])
    if kind == "trip":
        city = r.choice(["Lisbon", "Kyoto", "Mexico City", "Prague", "Marrakesh", "Vancouver"])
        nights, budget = r.randint(3, 12), r.randrange(900, 6000, 100)
        hotel = r.choice(["Casa Azul", "Hotel Meridian", "The Larch", "Riverside Inn"])
        turns = [
            ("user", f"I'm planning {nights} nights in {city}. Budget is ${budget:,} including flights."),
            (
                "assistant",
                f"Great. For {nights} nights in {city} on ${budget:,}, I'd keep the hotel under about "
                f"${budget * 4 // 10 // nights} a night. Do you have a hotel in mind?",
            ),  # fmt: skip
            ("user", f"{hotel} looks nice. I want breakfast included and I don't want to rent a car."),
            (
                "assistant",
                f"{hotel} fits if breakfast is included. Without a car, stay near the centre and use public transport.",
            ),  # fmt: skip
        ]
        notes = {
            "objective": [f"Plan a trip: {nights} nights in {city}."],
            "requirements": [
                f"Budget: ${budget:,} total, flights included.",
                "Breakfast must be included.",
                "No rental car.",
            ],
            "decisions": [f"Hotel: {hotel}, if breakfast is included.", "Stay central and use public transport."],
        }
    elif kind == "project":
        tool = r.choice(["React", "Flask", "Django", "Svelte", "FastAPI"])
        deadline = r.choice(["Friday", "the 15th", "end of the month", "next Monday"])
        db = r.choice(["PostgreSQL", "SQLite", "MySQL"])
        turns = [
            ("user", f"I'm building a habit tracker with {tool}. It has to be done by {deadline}."),
            ("assistant", "Nice. What do you need first: data model, UI or deployment?"),
            ("user", f"Data model. I'll use {db}. Users, habits and daily check-ins."),
            (
                "assistant",
                "Three tables: users, habits (user_id, name, created_at) and checkins (habit_id, date), "
                "with a unique constraint on (habit_id, date).",
            ),  # fmt: skip
            ("user", "Good. I still haven't decided how to handle reminders."),
        ]
        notes = {
            "objective": [f"Build a habit tracker in {tool}, due {deadline}."],
            "decisions": [
                f"Database: {db}.",
                "Data model: users; habits (user_id, name, created_at); checkins (habit_id, date), unique on "
                "(habit_id, date).",
            ],
            "done": ["Data model designed."],
            "open": ["How to handle reminders."],
        }
    elif kind == "job":
        role = r.choice(["UX designer", "backend developer", "data analyst", "nurse practitioner", "project manager"])
        company = r.choice(["Northwind", "Brightpath", "Kestrel Labs", "Oakfield Health"])
        date_ = r.choice(["Tuesday", "Thursday at 10:00", "the 22nd"])
        turns = [
            ("user", f"I have an interview for a {role} role at {company} on {date_}."),
            ("assistant", "Congratulations! Do you know the format?"),
            (
                "user",
                "Two rounds: a portfolio or case review, then a culture chat with the team lead. "
                "I'm nervous about salary questions.",
            ),  # fmt: skip
            ("assistant", "For salary, research the range first and give a range rather than one number."),
        ]
        notes = {
            "objective": [f"Prepare {name} for an interview: {role} at {company}, on {date_}."],
            "requirements": ["Format: case/portfolio review, then culture chat with the team lead."],
            "done": ["Salary advice given: research the range, answer with a range."],
            "open": ["Worried about salary questions."],
        }
    elif kind == "recipe":
        guests = r.randint(4, 12)
        diet = r.choice(["vegetarian", "gluten-free", "dairy-free", "vegan"])
        dish = r.choice(["lasagne", "a curry", "tacos", "a paella"])
        turns = [
            ("user", f"I'm cooking for {guests} people on Saturday. One guest is {diet}."),
            ("assistant", f"Do you want one dish that works for everyone, or a separate {diet} option?"),
            ("user", f"One dish for everyone. I was thinking {dish}."),
            ("assistant", f"{dish[0].upper() + dish[1:]} can be made {diet}; I'll scale it to {guests} servings."),
        ]
        notes = {
            "objective": [f"Cook dinner on Saturday for {guests} people."],
            "requirements": [f"One guest is {diet}."],
            "decisions": [f"One {diet} dish for everyone: {dish}, scaled to {guests} servings."],
        }
    else:
        frm, to = r.sample(["Leeds", "Bristol", "Glasgow", "Cardiff", "Belfast", "Norwich"], 2)
        when = r.choice(["March", "June", "September", "next month"])
        turns = [
            ("user", f"We're moving from {frm} to {to} in {when}. Two kids and a cat."),
            ("assistant", "Exciting. Do you need help with schools, packing or the move itself?"),
            ("user", "Schools first. The kids are 8 and 11."),
            (
                "assistant",
                f"An 8-year-old needs a primary school and an 11-year-old may be starting secondary, "
                f"so check {to}'s admission deadlines for both.",
            ),  # fmt: skip
        ]
        notes = {
            "objective": [f"Move from {frm} to {to} in {when}, with two kids (8 and 11) and a cat."],
            "decisions": ["Schools first."],
            "open": [f"Check {to}'s primary and secondary admission deadlines."],
        }
    msgs = [{"role": role, "content": text} for role, text in turns]
    return msgs, notes, kind


def _summary_rows(b: Batch, r: random.Random, n: int) -> list[Conversation]:
    rows = []
    for _ in range(n):
        msgs, notes, _kind = _summary_scene(r)
        previous = ""
        if r.random() < 0.35:
            # An earlier checkpoint to update: what still holds is kept (a preference, a finished task).
            key, fact = r.choice(
                [
                    ("requirements", "The user prefers short answers."),
                    ("requirements", "The user's name is " + r.choice(NAMES) + "."),
                    ("done", "Helped with a budget spreadsheet."),
                ]
            )
            # Bridge results can't be another call's argument, so this one-line checkpoint is written here in
            # formatCheckpoint's form (web/src/lib/chat/checkpoint.ts).
            previous = f"## {CHECKPOINT_TITLES[key]}\n- {fact}"
            notes = {**notes, key: [fact, *notes.get(key, [])]}
        prompt = b.ref("context", "summaryPrompt", previous, msgs, False)
        rows.append(_row(prompt, b.ref("checkpoint", "formatCheckpoint", notes)))
    return rows


# --------------------------------------------------------------------------
# D3: memory changes (JSON, checked with parseMemoryOps)
# --------------------------------------------------------------------------

PETS = ["Miso", "Biscuit", "Luna", "Pepper", "Juno", "Otis"]
CITIES = ["Lisbon", "Toronto", "Seoul", "Lyon", "Denver", "Cape Town", "Kraków", "Melbourne", "Madrid", "Austin"]
JOBS = ["a nurse", "a software engineer", "a teacher", "an architect", "a chef", "an accountant", "a student"]

FILLER = ["The user prefers metric units.", "The user likes answers with examples.", "The user enjoys hiking.",
          "The user is learning the guitar.", "The user drinks their coffee black."]  # fmt: skip


def _memory_case(r: random.Random) -> tuple[str, list[str], list[dict], str]:
    """(message, known memories, expected changes, reply context)."""
    known = r.sample(FILLER, r.randint(0, 3))
    name, pet, city, job = r.choice(NAMES), r.choice(PETS), r.choice(CITIES), r.choice(JOBS)
    kind = r.choice(["add", "add2", "update", "delete", "none", "none", "ask_remember", "known"])
    if kind == "add":
        msg = r.choice([f"I'm {job}, so my shifts are all over the place. Any tips for meal prep?",
                        f"As {job} I barely have time. How do I learn Spanish faster?"])  # fmt: skip
        return msg, known, [{"op": "add", "n": 0, "category": "work", "fact": f"The user works as {job}."}], ""
    if kind == "add2":
        msg = f"My name's {name} and I just got a dog called {pet}. What should I buy first?"
        return (
            msg,
            known,
            [
                {"op": "add", "n": 0, "category": "identity", "fact": f"The user's name is {name}."},
                {"op": "add", "n": 0, "category": "relationship", "fact": f"The user has a dog named {pet}."},
            ],
            "",
        )
    if kind == "update":
        old, new = r.sample(CITIES, 2)
        known = [*known, f"The user lives in {old}."]
        r.shuffle(known)
        n = known.index(f"The user lives in {old}.") + 1
        msg = r.choice(
            [
                f"We finally moved to {new}! What's the best way to meet people here?",
                f"I don't live in {old} anymore, I'm in {new} now. Any good weekend trips nearby?",
            ]
        )
        return msg, known, [{"op": "update", "n": n, "category": "identity", "fact": f"The user lives in {new}."}], ""
    if kind == "delete":
        fact = f"The user has a dog named {pet}."
        known = [*known, fact]
        r.shuffle(known)
        n = known.index(fact) + 1
        msg = r.choice(
            [f"Please forget about my dog {pet}.", f"Forget that I have a dog called {pet}, that's not true."]
        )
        return msg, known, [{"op": "delete", "n": n, "category": "relationship", "fact": fact}], ""
    if kind == "ask_remember":
        day = r.choice(["Mondays", "Wednesdays", "Fridays"])
        msg = f"Remember that I have band practice on {day}."
        return (
            msg,
            known,
            [{"op": "add", "n": 0, "category": "other", "fact": f"The user has band practice on {day}."}],
            "",
        )
    if kind == "known":
        fact = f"The user lives in {city}."
        known = [*known, fact]
        r.shuffle(known)
        msg = f"I live in {city}. What's a good day trip from here?"
        return msg, known, [], ""
    msg = r.choice(
        [
            "What's the capital of Australia?",
            "Can you convert 5 miles to km?",
            "Write a short poem about the sea.",
            "I'm so tired today lol",
            "How do I reverse a list in Python?",
            "My friend Sam loves jazz. What should I get him?",
        ]
    )
    return msg, known, [], ""


def _memory_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, list, int, Conversation]]:
    rows = []
    for _ in range(n):
        msg, known, changes, reply = _memory_case(r)
        target = json.dumps({"changes": changes}, ensure_ascii=False)
        prompt = b.ref("memory", "memoryPrompt", msg, known, reply)
        check = b.ref("memory", "parseMemoryOps", target, len(known))
        rows.append((check, changes, len(known), _row(prompt, target)))
    return rows


# --------------------------------------------------------------------------
# D4/D5: search plan and queries
# --------------------------------------------------------------------------

# Messages the app's rules can't settle ("ask"): the model decides. (message, queries or None)
PLAN_CASES = [
    ("What is the boiling point of water at the top of Everest?", None),
    ("How many bones are in the human body?", None),
    ("Who wrote One Hundred Years of Solitude?", None),
    ("What's the difference between affect and effect?", None),
    ("Why do cats purr?", None),
    ("How does a refrigerator keep things cold?", None),
    ("What does GDP measure?", None),
    ("Is a tomato a fruit or a vegetable?", None),
    ("How long should I boil an egg for a runny yolk?", None),
    ("What's the tallest mountain in Africa?", None),
    ("Should I learn piano or guitar first?", None),
    ("I can't decide between two job offers, one pays more and one is closer to home.", None),
    ("What are the opening hours of the Louvre?", ["Louvre opening hours", "Louvre museum hours tickets"]),
    ("Does the Kestrel X2 e-bike have a removable battery?", ["Kestrel X2 e-bike removable battery"]),
    ("What did the Riverside council decide about the new bike lanes?", ["Riverside council bike lanes decision"]),
    (
        "How much does a Tesla Model 3 cost in Germany?",
        ["Tesla Model 3 Preis Deutschland", "Tesla Model 3 price Germany"],
    ),
    ("Who is the coach of the Brazilian women's national football team?", ["Brazil women's national team coach"]),
    ("Is the Golden Gate Bridge open to cyclists at night?", ["Golden Gate Bridge cyclists night access"]),
    ("What are the visa requirements for Indians visiting Japan?", ["Japan visa requirements Indian citizens"]),
    ("How many employees does Spotify have?", ["Spotify number of employees"]),
    ("Which airlines fly direct from Lagos to London?", ["direct flights Lagos London airlines"]),
    ("What's the rating of the restaurant Noma?", ["Noma restaurant rating reviews"]),
]


# The same question with the conversation in view (api/chat/route.ts passes the last two turns as
# "role: text" lines): a reply to the assistant's own question or a pick from its ```choices block
# continues the task and needs no search; a follow-up that asks for new facts still does.
# (earlier user turn, assistant turn, message, queries or None)
CONV_PLAN_CASES = [
    (
        "Plan a weekend trip for me.",
        "Sure. What kind of trip? City break, nature, beach or a road trip?",
        "Nature, somewhere with lakes",
        None,
    ),
    ("Give me a recipe for dinner tonight.", "Happy to. Any diet to follow?", "Vegetarian please", None),
    ("Write me a cover letter.", "I can do that. What kind of role is it?", "Sales or marketing", None),
    ("Help me learn a new language.", "Great idea. Which one?", "Japanese, I'm going there next spring", None),
    ("Recommend a book.", "Gladly. What are you in the mood for?", "Science fiction and History", None),
    (
        "Make me a workout plan.",
        "One thing first so the plan fits: where will you train?",
        "At home, no equipment",
        None,
    ),
    ('Translate this for me: "Where is the train station?"', "Into which language?", "German", None),
    (
        "Write a short story about a lighthouse keeper.",
        "Here it is: ... Want a different ending?",
        "Yes, make it a happy one",
        None,
    ),
    (
        "Explain how vaccines work.",
        "Vaccines train the immune system ... Should I go deeper into mRNA ones?",
        "Sure, explain the mRNA ones",
        None,
    ),
    ("What laptop should I buy?", "What will you mostly use it for?", "Video editing and some gaming", None),
    (
        "Tell me about the Kestrel X2 e-bike.",
        "The Kestrel X2 is a commuter e-bike ...",
        "What does it cost in the Netherlands?",
        ["Kestrel X2 e-bike price Netherlands", "Kestrel X2 prijs"],
    ),
    (
        "Who is the mayor of Riverside?",
        "Riverside's mayor is ...",
        "What did the council decide about the bike lanes?",
        ["Riverside council bike lanes decision"],
    ),
]


def _plan_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, str, str, list | None, Conversation]]:
    rows = []
    for _ in range(n):
        today = r.choice(TODAYS)
        if r.random() < 0.3:
            prev_user, prev_reply, msg, queries = r.choice(CONV_PLAN_CASES)
            conv = f"user: {prev_user}\nassistant: {prev_reply}"
        else:
            (msg, queries), conv = r.choice(PLAN_CASES), ""
        target = "NO_SEARCH" if queries is None else "\n".join(queries)
        prompt = b.ref("decide", "planPrompt", msg, today, conv)
        decision = b.ref("decide", "autoDecision", msg, today)
        parsed = b.ref("decide", "parsePlan", target, msg, conv, today)
        rows.append((decision, parsed, msg, queries, _row(prompt, target)))
    return rows


# (message, the queries to write). The app puts the user's own words first, so the targets add
# what helps: names spelled out, the language of the place, no invented years.
QUERY_CASES = [
    (
        "what's the weather going to be like this weekend in Porto",
        ["Porto weather forecast weekend", "previsão do tempo Porto fim de semana"],
    ),
    ("latest news about the Artemis program", ["Artemis program news", "NASA Artemis latest update"]),
    ("who won the last Ballon d'Or", ["Ballon d'Or winner", "Ballon d'Or latest ceremony results"]),
    ("current price of bitcoin", ["bitcoin price today", "BTC USD price"]),
    (
        "¿cuál es el precio actual del dólar en México?",
        ["tipo de cambio dólar peso mexicano hoy", "precio dólar México"],
    ),
    ("Wer ist der aktuelle Bundeskanzler?", ["aktueller Bundeskanzler Deutschland"]),
    ("new features in the latest Python release", ["latest Python release new features", "Python what's new"]),
    ("is the M25 closed tonight", ["M25 closures tonight", "M25 roadworks overnight closures"]),
    (
        "best-reviewed noise cancelling headphones right now",
        ["best noise cancelling headphones review", "top rated noise cancelling headphones"],
    ),
    (
        "Quels sont les horaires du musée d'Orsay aujourd'hui ?",
        ["horaires musée d'Orsay", "musée d'Orsay ouverture aujourd'hui"],
    ),
    (
        "recent studies on intermittent fasting and heart health",
        ["intermittent fasting heart health study", "time-restricted eating cardiovascular research"],
    ),
    ("exchange rate euro to Turkish lira", ["EUR TRY exchange rate", "euro Türk lirası kuru"]),
    (
        "what are the release dates for upcoming Nintendo games",
        ["upcoming Nintendo games release dates", "Nintendo Switch release schedule"],
    ),
    ("who is the CEO of Airbus", ["Airbus CEO"]),
]


def _query_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, list, Conversation]]:
    rows = []
    for _ in range(n):
        msg, queries = r.choice(QUERY_CASES)
        today = r.choice(TODAYS)
        target = "\n".join(queries)
        prompt = b.ref("search", "queryPrompt", msg, today)
        parsed = b.ref("search", "parseQueries", target, msg, "", today)
        rows.append((parsed, queries, _row(prompt, target)))
    return rows


# Deep research's second round (web/src/lib/server/web-search.ts): queries for what the first
# searches missed. (question, first queries, what they found, the follow-up queries to write)
FOLLOWUP_CASES = [
    ("How do heat pumps compare to gas boilers for heating a house?",
     ["heat pump vs gas boiler", "heat pump running costs"],
     ["- Heat pumps explained: how air-source heat pumps move heat from outside air",
      "- Heat pump running costs: typical yearly electricity use for a three-bed house"],
     ["heat pump performance in cold climates", "gas boiler replacement installation cost comparison"]),
    ("Is intermittent fasting effective for weight loss?",
     ["intermittent fasting weight loss evidence"],
     ["- Review: time-restricted eating and body weight in adults, modest losses over 12 weeks"],
     ["intermittent fasting vs calorie restriction randomized trial", "intermittent fasting side effects long term"]),
    ("What are the pros and cons of a four-day work week?",
     ["four-day work week trial results"],
     ["- Pilot programme: companies report steady output and lower burnout after six months"],
     ["four-day work week criticism productivity", "four-day week effects on small businesses"]),
    ("Should cities ban cars from their centers?",
     ["car-free city center effects"],
     ["- Car-free zones: air quality improved and foot traffic rose in several European centers"],
     ["car-free zone impact on local shops", "car ban city center opposition accessibility"]),
    ("How safe are self-driving cars compared to human drivers?",
     ["self-driving car safety statistics"],
     ["- Robotaxi operator report: crash rates per million miles in its service area"],
     ["independent study autonomous vehicle crash rates", "self-driving car regulation safety standards"]),
    ("What is the best way to learn a language as an adult?",
     ["adult language learning methods"],
     ["- Spaced repetition and daily practice: what learners report works"],
     ["second language acquisition research adults", "language immersion vs classes effectiveness"]),
    ("Is nuclear power a good option for cutting emissions?",
     ["nuclear power emissions lifecycle"],
     ["- Lifecycle emissions of electricity sources: nuclear among the lowest per kWh"],
     ["nuclear power plant construction costs delays", "nuclear waste storage solutions"]),
    ("How does remote work affect productivity?",
     ["remote work productivity study"],
     ["- Survey: employees report fewer interruptions and longer focus time at home"],
     ["remote work productivity measured output research", "hybrid work collaboration downsides"]),
    ("What should I know before buying an electric car?",
     ["electric car buying guide"],
     ["- Buying an EV: range, charging at home and total cost of ownership"],
     ["electric car battery degradation over time", "public charging network reliability"]),
    ("Are standing desks good for your health?",
     ["standing desk health benefits"],
     ["- Office study: standing desks cut sitting time by about an hour a day"],
     ["prolonged standing health risks", "standing desk back pain research"]),
]  # fmt: skip


def _followup_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, list, Conversation]]:
    rows = []
    for _ in range(n):
        question, first, found, more = r.choice(FOLLOWUP_CASES)
        today = r.choice(TODAYS)
        found_text = "\n".join(found)
        target = "\n".join(more)
        prompt = b.ref("search", "followUpPrompt", question, first, found_text, today)
        parsed = b.ref("search", "parseQueries", target, question, f"\n{found_text}", today)
        rows.append((parsed, more, _row(prompt, target)))
    return rows


# --------------------------------------------------------------------------
# D6: quiz answer keys
# --------------------------------------------------------------------------


def _key_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, str, Conversation]]:
    from neuralgtr.synthetic import visuals as v

    makers = [v._times_q, v._add_q, v._sub_q, v._square_q, v._percent_q, v._capital_q, v._symbol_q, v._planet_q,
              v._roman_q, v._convert_q]  # fmt: skip
    rows = []
    for _ in range(n):
        k = r.randint(3, 8)
        qs = []
        seen = set()
        while len(qs) < k:
            q, opts, i, _why = r.choice(makers)(r)
            if q in seen:
                continue
            seen.add(q)
            qs.append({"n": len(qs) + 1, "question": q, "options": opts, "answer": i})
        target = "\n".join(f"{q['n']} = {v.LETTERS[q['answer']]}" for q in qs)
        plain = [{"n": q["n"], "question": q["question"], "options": q["options"]} for q in qs]
        expect = "\n\n<!-- answer-key: " + " ".join(f"{q['n']}={v.LETTERS[q['answer']]}" for q in qs) + " -->"
        rows.append((b.ref("quiz", "answerKeyComment", target, plain), expect,
                     _row(b.ref("quiz", "answerKeyPrompt", plain), target)))  # fmt: skip
    return rows


# --------------------------------------------------------------------------
# A2: canvas edits (whole document or a selection), checked with extractEdit
# --------------------------------------------------------------------------


def _rename(code: str, r: random.Random) -> tuple[str, str, str] | None:
    """A local variable renamed to a clearer name; (instruction, before, after)."""
    names = [n for n in dict.fromkeys(re.findall(r"\b([a-z])\b(?=\s*=[^=])", code)) if n not in "rl"]
    if not names:
        return None
    old = r.choice(names)
    new = {"n": "count", "s": "text", "t": "total", "x": "value", "i": "index", "k": "key", "v": "val", "d": "lookup",
           "c": "char", "w": "word", "a": "first", "b": "second", "m": "middle", "p": "item", "q": "queue",
           "e": "entry", "j": "pos"}.get(old)  # fmt: skip
    if not new or re.search(rf"\b{new}\b", code):
        return None
    return f"Rename the variable `{old}` to `{new}` everywhere.", code, re.sub(rf"\b{old}\b", new, code)


_TYPO_WORDS = [("return", "retrun"), ("result", "resutl"), ("length", "lenght"), ("value", "vlaue")]


def _comment_typos(code: str, r: random.Random) -> tuple[str, str, str] | None:
    """Typos put into the docstring and comments; the edit fixes them."""
    doc = re.search(r'"""(.*?)"""', code, re.S)
    if not doc:
        return None
    text = doc.group(1)
    bad = text
    for right, wrong in _TYPO_WORDS:
        bad = re.sub(rf"\b{right}\b", wrong, bad, count=1)
    if bad == text:
        words = re.findall(r"\b[a-z]{6,}\b", text)
        if not words:
            return None
        w = r.choice(words)
        bad = text.replace(w, w[0] + w[2] + w[1] + w[3:], 1)
    broken = code.replace(text, bad, 1)
    return r.choice(["Fix the typos in the docstring.", "Fix the spelling mistakes in the comments."]), broken, code


def _add_docstring(code: str, desc: str) -> tuple[str, str, str] | None:
    """The docstring removed; the edit adds one."""
    doc = re.search(r'\n(\s+)"""(.*?)"""\n', code, re.S)
    if not doc:
        lines = code.splitlines()
        if not lines or not lines[0].startswith("def "):
            return None
        indent = "    "
        sentence = desc[0].upper() + desc[1:]
        added = "\n".join([lines[0], f'{indent}"""{sentence}."""', *lines[1:]])
        if len(added.splitlines()[1]) > 100:
            return None
        return "Add a docstring.", code, added
    stripped = code.replace(doc.group(0), "\n", 1)
    return "Add a docstring to the function.", stripped, code


def _fix_bug(t, v) -> tuple[str, str, str] | None:
    ok = [(bug, s) for bug, s in zip(t.bugs, v.bug_symptoms, strict=True) if s]
    if not ok:
        return None
    bug, symptom = ok[0]
    return f"Fix the bug: {symptom}.", bug.code, t.code


def _edit_rows(b: Batch, r: random.Random, n: int) -> list[tuple[str, str, Conversation]]:
    from neuralgtr.synthetic.coding import _checked_tasks

    tasks = [(t, v) for t, v in _checked_tasks() if v.solution_ok]
    rows = []
    seen = set()
    for _ in range(n * 6):
        if len(rows) >= n:
            break
        t, v = r.choice(tasks)
        kind = r.choice(["rename", "typos", "docstring", "bug", "bug"])
        if (t.name, kind) in seen:
            continue
        seen.add((t.name, kind))
        code = t.code.rstrip("\n")
        if kind == "rename":
            edit = _rename(code, r)
        elif kind == "typos":
            edit = _comment_typos(code, r)
        elif kind == "docstring":
            edit = _add_docstring(code, t.desc)
        else:
            edit = _fix_bug(t, v)
        if not edit:
            continue
        instruction, before, after = edit
        before, after = before.rstrip("\n"), after.rstrip("\n")
        if before == after:
            continue
        rng = None
        target_text = after
        if kind == "bug" and r.random() < 0.5:
            # Select only the lines that differ (with the app's selection prompt).
            bl, al = before.split("\n"), after.split("\n")
            if len(bl) == len(al):
                diff = [i for i, (x, y) in enumerate(zip(bl, al, strict=True)) if x != y]
                if diff and diff[-1] - diff[0] < 4:
                    lo, hi = diff[0], diff[-1] + 1
                    start = sum(len(x) + 1 for x in bl[:lo])
                    end = start + len("\n".join(bl[lo:hi]))
                    rng = {"start": start, "end": end}
                    target_text = "\n".join(al[lo:hi])
                    instruction = r.choice(["Fix this.", "This part is wrong, fix it.", f"Fix: {instruction[9:]}"])
        canvas = {"language": "python", "content": before}
        prompt = (
            b.ref("canvas", "editPrompt", canvas, instruction, rng)
            if rng
            else b.ref("canvas", "editPrompt", canvas, instruction)
        )
        target = f"```python\n{target_text}\n```"
        rows.append((b.ref("canvas", "extractEdit", target), target_text, _row(prompt, target)))
    return rows


# --------------------------------------------------------------------------
# public
# --------------------------------------------------------------------------

SHARES = {"titles": 250, "summaries": 200, "memory": 300, "plan": 150, "queries": 150, "followups": 60, "keys": 150,
          "edits": 300}  # fmt: skip


def helper_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """About ``n`` helper-call rows, each target checked by the app's parser; [] without the bridge."""
    if n <= 0 or not app_prompts.available():
        return []
    r = random.Random(seed)
    b = Batch()
    total = sum(SHARES.values())
    k = {name: max(1, round(n * s / total)) for name, s in SHARES.items()}
    titles = _title_rows(b, r, k["titles"])
    summaries = _summary_rows(b, r, k["summaries"])
    memory = _memory_rows(b, r, k["memory"])
    plans = _plan_rows(b, r, k["plan"])
    queries = _query_rows(b, r, k["queries"])
    followups = _followup_rows(b, r, k["followups"])
    keys = _key_rows(b, r, k["keys"])
    edits = _edit_rows(b, r, k["edits"])
    b.run()
    out: list[Conversation] = []
    out += [b.fill([c])[0] for check, label, c in titles if b.value(check) == label]
    out += b.fill(summaries)
    for check, changes, _known, c in memory:
        ops = b.value(check)
        if len(ops) == len(changes) and all(o["op"] == ch["op"] for o, ch in zip(ops, changes, strict=True)):
            out.append(b.fill([c])[0])
    for decision, parsed, _msg, queries_, c in plans:
        if b.value(decision) != "ask":
            continue
        got = b.value(parsed)
        if (queries_ is None and got is None) or (queries_ is not None and got and got[1:] == queries_):
            out.append(b.fill([c])[0])
    for parsed, qs, c in queries:
        if b.value(parsed)[1:] == qs:
            out.append(b.fill([c])[0])
    for parsed, qs, c in followups:
        if b.value(parsed)[1:] == qs:
            out.append(b.fill([c])[0])
    out += [b.fill([c])[0] for check, expect, c in keys if b.value(check) == expect]
    out += [b.fill([c])[0] for check, text, c in edits if b.value(check) == text]
    unique = list({str(c): c for c in out}.values())
    r.shuffle(unique)
    return unique[:n]
