"""Questions with clickable answers: the ```choices block the web chat draws as buttons (v8 audit).

The app's visuals prompt (web/src/lib/visuals/visuals.ts) tells the model to end a reply with a
```choices block when it needs the user to pick before it can go on; ``choices.ts`` parses it
(docs/product/web.md#questions) and sends the pick back as the user's next message. No row taught
it before v8. Each row is a request whose answer really depends on a choice (the prompt says to
ask only then), a short line and one block: a question with 2 to 6 options, ``"multi": true`` when
several can apply. Some rows go on: the user's pick (as ``answerText`` joins picks) and a short
answer that uses it. Plain requests without a real choice are the rest of the mix.
"""

from __future__ import annotations

import json
import random

Conversation = list[dict[str, str]]


# (requests, lead-in lines, question, options (label or (label, description)), multi, follow-ups)
# follow-ups: {picked label: answer}, for the rows that go on after the pick.
SCENES: list[tuple[list[str], list[str], str, list, bool, dict[str, str]]] = [
    (
        [
            "Make me a workout plan.",
            "I want to start working out, give me a plan",
            "Can you put together a weekly training plan for me?",
        ],
        ["Happy to. One thing first so the plan fits:", "Sure. To pitch it right:"],
        "Where will you train?",
        [("At home", "No equipment"), ("Gym", "Weights and machines"), ("Outdoors", "Running, bodyweight")],
        False,
        {
            "At home": (
                "Here's a 3-day home plan, no equipment:\n\n- **Day 1:** squats 3×15, push-ups 3×10, plank 3×30 "
                "s\n- **Day 2:** lunges 3×12 per leg, glute bridges 3×15, side plank 3×20 s\n- **Day 3:** burpees "
                "3×8, mountain climbers 3×30 s, wall sit 3×40 s\n\nRest a day between sessions and add reps when "
                "the last set feels easy."
            )
        },
    ),
    (
        ["Recommend me a laptop.", "what laptop should i buy", "Help me pick a new laptop"],
        ["Depends a lot on what it's for:", "Quick question first:"],
        "What will you mostly use it for?",
        ["Office work and browsing", "Programming", "Video editing", "Gaming", "Studying"],
        True,
        {},
    ),
    (
        ['Translate this for me: "Where is the train station?"', 'Can you translate "Thank you for your help"?'],
        ["Into which language?"],
        "Translate into",
        ["Spanish", "French", "German", "Italian", "Japanese"],
        False,
        {
            "Spanish": "**¿Dónde está la estación de tren?**",
            "French": "**Où est la gare ?**",
            "German": "**Wo ist der Bahnhof?**",
        },
    ),
    (
        ["Plan a weekend trip for me.", "I have a free weekend, plan something", "Suggest a weekend getaway"],
        ["Let's narrow it down:", "Sure. First:"],
        "What kind of trip?",
        [
            ("City break", "Museums, food, walking"),
            ("Nature", "Hiking, lakes, quiet"),
            ("Beach", "Sun and swimming"),
            ("Road trip", "A few stops by car"),
        ],
        False,
        {},
    ),
    (
        ["Write me a cover letter.", "I need a cover letter for a job application"],
        ["I can do that. To make it fit the job:"],
        "What kind of role is it?",
        ["Software / IT", "Sales or marketing", "Healthcare", "Teaching", "Hospitality", "Admin or office"],
        False,
        {},
    ),
    (
        ["Give me a recipe for dinner tonight.", "what should i cook tonight", "Suggest a dinner recipe"],
        ["Sure. Any of these to work around?", "Happy to. First:"],
        "Any diet to follow?",
        ["No restrictions", "Vegetarian", "Vegan", "Gluten-free", "Low carb"],
        True,
        {
            "Vegetarian": (
                "**Chickpea and spinach curry** (30 min, serves 2):\n\n1. Fry a chopped onion in oil for 5 min, add "
                "2 garlic cloves, a thumb of ginger and 2 tsp curry powder.\n2. Add a can of chopped tomatoes and a "
                "drained can of chickpeas; simmer 15 min.\n3. Stir in 2 handfuls of spinach and a splash of coconut "
                "milk until it wilts.\n4. Salt to taste; serve with rice or flatbread."
            )
        },
    ),
    (
        ["Explain how the stock market works.", "Can you teach me about investing?"],
        ["Sure. So I pitch it right:"],
        "How much do you know already?",
        [
            ("Beginner", "Start from zero"),
            ("Some basics", "I know what a stock is"),
            ("Experienced", "Skip the basics"),
        ],
        False,
        {},
    ),
    (
        ["Convert 100 degrees for me.", "how much is 100 degrees in the other unit?"],
        ["Which way?"],
        "Convert",
        ["Celsius to Fahrenheit", "Fahrenheit to Celsius"],
        False,
        {
            "Celsius to Fahrenheit": "100 °C = **212 °F** (100 × 9/5 + 32).",
            "Fahrenheit to Celsius": "100 °F ≈ **37.8 °C** ((100 − 32) × 5/9).",
        },
    ),
    (
        ["Help me learn a new language.", "I want to learn a language, where do I start?"],
        ["Great idea. Which one?"],
        "Which language?",
        ["Spanish", "French", "German", "Japanese", "Mandarin", "Other"],
        False,
        {},
    ),
    (
        ["Make me a study schedule for my exams.", "I need a revision timetable"],
        ["Sure. To lay it out:"],
        "How long until the exams?",
        ["Less than a week", "1–2 weeks", "About a month", "More than a month"],
        False,
        {},
    ),
    (
        ["Recommend a book.", "Give me something good to read", "what should I read next"],
        ["Gladly. What are you in the mood for?"],
        "Pick a few genres",
        ["Thriller", "Science fiction", "Fantasy", "History", "Biography", "Literary fiction"],
        True,
        {},
    ),
    (
        ["Write a birthday message.", "Help me write a birthday card"],
        ["Sure. Who's it for?"],
        "Who is it for?",
        ["Partner", "Friend", "Parent", "Coworker", "Child"],
        False,
        {
            "Coworker": (
                "Happy birthday! Thanks for making the workdays better. Hope you get a proper break today and a "
                "year full of good things (and fewer meetings)."
            )
        },
    ),
    (
        ["Set up a budget for me.", "Help me make a monthly budget"],
        ["Let's do it. Which method suits you?"],
        "Budget style",
        [
            ("50/30/20", "Needs, wants, savings by share"),
            ("Zero-based", "Every euro gets a job"),
            ("Envelope", "Fixed amounts per category"),
        ],
        False,
        {},
    ),
    (
        ["Suggest a pet for me.", "What pet should I get?"],
        ["A couple of things matter most:"],
        "What fits your home?",
        ["Small apartment", "House with a garden", "I'm away a lot", "I have kids", "I have allergies"],
        True,
        {},
    ),
    (
        ["Give me a project idea to practice coding.", "What should I build to learn programming?"],
        ["Sure. Which language are you using?"],
        "Language",
        ["Python", "JavaScript", "Java", "C#", "Go", "Rust"],
        False,
        {},
    ),
    (
        ["Make a playlist for me.", "Suggest songs for a playlist"],
        ["Happy to. For what moment?"],
        "What's it for?",
        ["Working out", "Focus", "Road trip", "Dinner party", "Sleep"],
        False,
        {},
    ),
    (
        ["Summarize the news for me.", "What's going on in the world?"],
        ["Sure, I can search for that. Which topics?"],
        "Topics",
        ["World", "Business", "Technology", "Science", "Sports", "Local"],
        True,
        {},
    ),
    (
        ["Write a poem.", "Write me a short poem please"],
        ["With pleasure. What should it be like?"],
        "Style",
        [
            ("Rhyming", "Classic verse"),
            ("Free verse", "No rhyme"),
            ("Haiku", "Three short lines"),
            ("Funny", "Light and silly"),
        ],
        False,
        {"Haiku": "Morning frost on glass,\nthe kettle starts its soft song,\nsteam writes on the cold."},
    ),
]


def block(question: str, options: list, multi: bool) -> str:
    opts = [o if isinstance(o, str) else {"label": o[0], "description": o[1]} for o in options]
    return (
        "```choices\n"
        + json.dumps({"question": question, "options": opts, "multi": multi}, ensure_ascii=False)
        + "\n```"
    )


def answer_text(picked: list[str]) -> str:
    """choices.ts ``answerText``: one label, or several joined with commas and "and"."""
    return picked[0] if len(picked) == 1 else f"{', '.join(picked[:-1])} and {picked[-1]}"


def choice_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """``n`` rows that ask with a ```choices block; some go on with the pick and an answer."""
    r = random.Random(seed)
    out: list[Conversation] = []
    seen: set[str] = set()
    for _ in range(n * 6):
        if len(out) >= n:
            break
        asks, leads, question, options, multi, follow = r.choice(SCENES)
        ask = r.choice(asks)
        reply = f"{r.choice(leads)}\n\n{block(question, options, multi)}"
        row = [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]
        if follow and r.random() < 0.6:
            pick = r.choice(list(follow))
            row += [{"role": "user", "content": answer_text([pick])}, {"role": "assistant", "content": follow[pick]}]
        key = json.dumps(row)
        if key in seen:
            continue
        seen.add(key)
        out.append(row)
    return out


def parse_block(reply: str) -> dict | None:
    """The block as choices.ts reads it (question, 2+ options), or None."""
    import re

    m = re.search(r"```choices[^\n]*\n([\s\S]*?)```", reply)
    if not m:
        return None
    try:
        raw = json.loads(m.group(1))
    except json.JSONDecodeError:
        return None
    opts = raw.get("options") if isinstance(raw, dict) else None
    return raw if isinstance(opts, list) and len(opts) >= 2 else None
