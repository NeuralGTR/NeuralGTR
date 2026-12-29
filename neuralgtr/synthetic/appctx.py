"""Rows with the web app's real system prompt (v8 plan C1-C7).

The app sends every chat a long system prompt (``web/src/hooks/use-chat.ts``): the user's own
system prompt, today's date, time and place (``localityBlock``), the visual-answer instructions
(``VISUALS_PROMPT``), the group-chat line, project instructions and files, the open canvas
(``canvasContext``), passages from earlier chats (``chatRecallBlock``), memories
(``memoryBlock``) and a running summary (``summaryBlock``), joined by blank lines in that order.
No earlier version saw it. The blocks are rendered by the app's own code through
``app_prompts`` (so they can't drift), and every fact a reply states (dates, times, sums,
schedules, bugs) is computed here.

- ``app_context_conversations``: rows that *use* the blocks (C1-C6).
- ``with_app_system``: puts the plain app prompt (date and place, often the visuals block) on a
  share of other rows (C7 and the ~30% target), skipping rows that already have one.
"""

from __future__ import annotations

import random
import re
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from neuralgtr.synthetic import app_prompts
from neuralgtr.synthetic.app_prompts import Batch

Conversation = list[dict[str, str]]

# (IANA time zone, browser locale, location the user set in Settings or "")
LOCALITIES = [
    ("Europe/Istanbul", "tr-TR", "Istanbul, Turkey"),
    ("Europe/Istanbul", "en-US", ""),
    ("America/New_York", "en-US", "Brooklyn, New York"),
    ("America/New_York", "en-US", ""),
    ("America/Chicago", "en-US", "Austin, Texas"),
    ("America/Los_Angeles", "en-US", ""),
    ("America/Los_Angeles", "en-US", "Oakland, California"),
    ("America/Sao_Paulo", "pt-BR", "São Paulo, Brazil"),
    ("America/Mexico_City", "es-MX", ""),
    ("Europe/London", "en-GB", "Manchester, UK"),
    ("Europe/London", "en-GB", ""),
    ("Europe/Berlin", "de-DE", "Berlin"),
    ("Europe/Paris", "fr-FR", ""),
    ("Europe/Madrid", "es-ES", "Valencia, Spain"),
    ("Africa/Lagos", "en-NG", "Lagos"),
    ("Africa/Nairobi", "en-KE", ""),
    ("Asia/Dubai", "en-US", ""),
    ("Asia/Kolkata", "en-IN", "Pune, India"),
    ("Asia/Tokyo", "ja-JP", ""),
    ("Asia/Singapore", "en-SG", "Singapore"),
    ("Australia/Sydney", "en-AU", "Sydney"),
    ("Pacific/Auckland", "en-NZ", ""),
]

CITY_ZONES = {
    "Tokyo": "Asia/Tokyo",
    "London": "Europe/London",
    "New York": "America/New_York",
    "Los Angeles": "America/Los_Angeles",
    "Sydney": "Australia/Sydney",
    "Dubai": "Asia/Dubai",
    "Berlin": "Europe/Berlin",
    "São Paulo": "America/Sao_Paulo",
    "Mumbai": "Asia/Kolkata",
    "Singapore": "Asia/Singapore",
    "Nairobi": "Africa/Nairobi",
    "Mexico City": "America/Mexico_City",
}

NAMES = ["Ana", "Ben", "Chidi", "Dana", "Elif", "Farid", "Grace", "Hiro", "Ines", "Jamal", "Kira", "Luca", "Maya",
         "Nils", "Olu", "Priya", "Quinn", "Rosa", "Sven", "Tara", "Umar", "Vera", "Wen", "Yara", "Zeynep"]  # fmt: skip

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]  # fmt: skip


def random_now(r: random.Random) -> datetime:
    """A moment between mid-2026 and the end of 2027 (around when the model is served)."""
    start = datetime(2026, 7, 1, tzinfo=UTC)
    return start + timedelta(seconds=r.randrange(int(timedelta(days=548).total_seconds())))


def long_date(d: date) -> str:
    return f"{d.strftime('%A')}, {MONTHS[d.month - 1]} {d.day}, {d.year}"


def short_date(d: date) -> str:
    return f"{MONTHS[d.month - 1]} {d.day}, {d.year}"


def offset_hours(now: datetime, a: str, b: str) -> float:
    """How many hours zone ``b`` is ahead of zone ``a`` at ``now``."""
    oa = now.astimezone(ZoneInfo(a)).utcoffset() or timedelta()
    ob = now.astimezone(ZoneInfo(b)).utcoffset() or timedelta()
    return (ob - oa).total_seconds() / 3600


def _hours(h: float) -> str:
    v = abs(h)
    s = f"{v:g}"
    return f"{s} hour" + ("" if v == 1 else "s")


class System:
    """Builds the app's system prompt in its order (use-chat.ts), as bridge placeholders."""

    def __init__(self, b: Batch):
        self.b = b
        # Each date block's placeholder -> the placeholder of its local-time note (`timeNote`), which the app puts
        # on the newest user message instead of the system prompt (see `with_time_notes`).
        self.notes: dict[str, str] = {}

    def locality(self, now: datetime, tz: str, locale: str, location: str) -> str:
        args = {"now": app_prompts.date(now), "timeZone": tz, "locale": locale, "location": location}
        ref = self.b.ref("context", "localityBlock", args)
        self.notes[ref] = self.b.ref("context", "timeNote", args)
        return ref

    def with_time_notes(self, convs: list[Conversation]) -> list[Conversation]:
        """Adds the local-time note to the last user message of each row with a date block, as the app sends it
        (use-chat.ts: only the newest message carries it, so earlier turns stay as they were cached)."""
        out = []
        for c in convs:
            note = next(
                (n for ref, n in self.notes.items() if c and c[0]["role"] == "system" and ref in c[0]["content"]), None
            )
            last = max((i for i, m in enumerate(c) if m["role"] == "user"), default=None)
            if note and last is not None:
                c = [*c[:last], {**c[last], "content": c[last]["content"] + note}, *c[last + 1 :]]
            out.append(c)
        return out

    def build(
        self,
        locality: str,
        *,
        user_prompt: str = "",
        visuals: bool = False,
        group: int = 0,
        project: tuple[str, str] | None = None,
        files: str = "",
        canvas: dict | None = None,
        recalled: list[dict] | None = None,
        memories: list[str] | None = None,
        summary: str = "",
    ) -> str:
        parts = [
            user_prompt.strip(),
            locality,
            self.b.ref("visuals", "VISUALS_PROMPT") if visuals else "",
            (
                f"This is a group chat with {group} people. Each user message starts with the name of the person who "
                "sent it; answer the latest one and address people by name when it helps."
            )
            if group
            else "",
            f'Project "{project[0]}" instructions:\n{project[1].strip()}' if project else "",
            f"Project files:\n\n{files}" if files else "",
            self.b.ref("canvas", "canvasContext", {"versions": [], "open": True, **canvas}) if canvas else "",
            self.b.ref("memory", "chatRecallBlock", recalled) if recalled else "",
            self.b.ref(
                "memory",
                "memoryBlock",
                [{"id": f"m{i}", "text": t, "createdAt": 0} for i, t in enumerate(memories)],
            )
            if memories
            else "",
        ]
        system = "\n\n".join(p for p in parts if p)
        if summary:
            system += "\n\n" + self.b.ref("context", "summaryBlock", summary)
        return system


def _pick_locality(r: random.Random) -> tuple[datetime, str, str, str]:
    tz, locale, location = r.choice(LOCALITIES)
    return random_now(r), tz, locale, location


# --------------------------------------------------------------------------
# C1: date, time and place
# --------------------------------------------------------------------------

EVENTS = [("Christmas", 12, 25), ("New Year's Day", 1, 1), ("Halloween", 10, 31), ("Valentine's Day", 2, 14)]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _next_on(today: date, month: int, day: int) -> date:
    d = date(today.year, month, day)
    return d if d >= today else date(today.year + 1, month, day)


def _date_row(r: random.Random, now: datetime, tz: str, location: str) -> tuple[str, str] | None:
    local = now.astimezone(ZoneInfo(tz))
    today = local.date()
    kind = r.choice(["today", "time", "until", "plus", "weekday", "next_day", "other_zone", "age", "year", "where",
                     "recent", "weekend"])  # fmt: skip
    if kind == "today":
        q = r.choice(["What's the date today?", "what day is it today", "What's today's date?", "Which day is it?"])
        return q, f"Today is {long_date(today)}."
    if kind == "time":
        q = r.choice(["What time is it?", "what time is it right now", "Do you know the time?"])
        return q, f"It's {local:%H:%M} where you are ({tz} time)."
    if kind == "until":
        name, m, d = r.choice(EVENTS)
        target = _next_on(today, m, d)
        days = (target - today).days
        q = r.choice([f"How many days until {name}?", f"how long until {name.lower()}", f"Days left until {name}?"])
        if days == 0:
            return q, f"{name} is today, {long_date(today)}."
        weeks, rest = divmod(days, 7)
        extra = (
            f" That's {weeks} week{'s' if weeks != 1 else ''}"
            + (f" and {rest} day{'s' if rest != 1 else ''}" if rest else "")
            + "."
            if weeks
            else ""
        )
        return (
            q,
            f"{days} day{'s' if days != 1 else ''}. {name} is on {long_date(target)}."
            + ((" " + extra.strip()) if extra else ""),
        )
    if kind == "plus":
        n, unit = r.choice([(r.randint(2, 40), "days"), (r.randint(2, 10), "weeks")])
        target = today + timedelta(days=n * (7 if unit == "weeks" else 1))
        q = r.choice([f"What's the date {n} {unit} from today?", f"What date will it be in {n} {unit}?"])
        return q, f"{n} {unit} from today ({short_date(today)}) is {long_date(target)}."
    if kind == "weekday":
        target = today + timedelta(days=r.randint(3, 300))
        q = f"What day of the week is {MONTHS[target.month - 1]} {target.day}, {target.year}?"
        return q, f"{short_date(target)} is a {target.strftime('%A')}."
    if kind == "next_day":
        wd = r.randrange(7)
        ahead = (wd - today.weekday()) % 7 or 7
        target = today + timedelta(days=ahead)
        q = r.choice([f"What's the date this coming {WEEKDAYS[wd]}?", f"Which date is next {WEEKDAYS[wd]}?"])
        note = " (today is a " + today.strftime("%A") + ")"
        return q, f"The coming {WEEKDAYS[wd]} is {short_date(target)}{note}."
    if kind == "other_zone":
        city, zone = r.choice([c for c in CITY_ZONES.items() if c[1] != tz])
        there = now.astimezone(ZoneInfo(zone))
        diff = offset_hours(now, tz, zone)
        q = r.choice([f"What time is it in {city} now?", f"what's the time in {city}?"])
        if diff == 0:
            rel = "the same time as where you are"
        else:
            rel = f"{_hours(diff)} {'ahead of' if diff > 0 else 'behind'} you"
        day = "" if there.date() == today else f" on {there.strftime('%A')}"
        return q, f"It's {there:%H:%M}{day} in {city}, {rel}."
    if kind == "age":
        born = date(r.randint(1950, 2012), r.randint(1, 12), r.randint(1, 28))
        age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
        q = f"I was born on {short_date(born)}. How old am I?"
        bday = _next_on(today, born.month, born.day)
        tail = (
            " Happy birthday!"
            if bday == today
            else f" Your next birthday is {long_date(bday)}, when you'll turn {age + 1}."
        )
        return q, f"You're {age}.{tail}"
    if kind == "year":
        return r.choice(["What year is it?", "which year are we in"]), f"It's {today.year}."
    if kind == "where":
        q = r.choice(["Where am I?", "Do you know where I am?", "What's my location?"])
        if location:
            return q, f"Your location in Settings is {location}. That's all I know about where you are."
        region = tz.split("/", 1)[1].replace("_", " ").replace("/", ", ") if "/" in tz else ""
        return q, (
            f"I don't know exactly: no location is set in Settings. Your time zone ({tz}) suggests somewhere near "
            f"{region}, but that's only approximate. You can set your location in Settings if you want answers about "
            "places near you."
        )
    if kind == "weekend":
        wd = today.weekday()
        q = r.choice(["Is it the weekend yet?", "is today a weekday?"])
        if wd >= 5:
            return q, f"Yes, it's {today.strftime('%A')}, so it's the weekend."
        sat = today + timedelta(days=5 - wd)
        return q, f"Not yet: today is {today.strftime('%A')}. The weekend starts on Saturday, {short_date(sat)}."
    # recent: the training cutoff, said once and pointed at search
    topic = r.choice(["the latest World Cup", "the most recent Nobel Prize in Literature", "the last Super Bowl",
                      "the newest iPhone", "this year's Eurovision", "the current Formula 1 standings"])  # fmt: skip
    q = r.choice([f"Who won {topic}?", f"What's the news on {topic}?", f"Tell me about {topic}."])
    if "newest" in topic or "standings" in topic:
        q = f"What's {topic}?"
    return q, (
        f"I can't be sure about that one. Today is {short_date(today)} and my training data ends earlier, so what "
        "I know may be out of date. Turn on web search (or ask me to search) and I'll look up the latest."
    )


def _date_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    out = []
    while len(out) < n:
        now, tz, locale, location = _pick_locality(r)
        row = _date_row(r, now, tz, location)
        if row is None:
            continue
        sys_text = sysb.build(sysb.locality(now, tz, locale, location), visuals=r.random() < 0.7)
        out.append([{"role": "system", "content": sys_text}, {"role": "user", "content": row[0]},
                    {"role": "assistant", "content": row[1]}])  # fmt: skip
    return out


# --------------------------------------------------------------------------
# C2: memories
# --------------------------------------------------------------------------

FILLER_MEMORIES = [
    "The user enjoys hiking on weekends.",
    "The user prefers metric units.",
    "The user is learning to play the guitar.",
    "The user drinks their coffee black.",
    "The user is reading a lot of science fiction lately.",
    "The user has a sister who lives abroad.",
    "The user likes answers with examples.",
    "The user is saving for a new laptop.",
    "The user's favourite season is autumn.",
    "The user is renovating their kitchen.",
]

PETS = ["Miso", "Biscuit", "Luna", "Pepper", "Juno", "Otis"]
CITIES = ["Lisbon", "Toronto", "Seoul", "Lyon", "Denver", "Cape Town", "Kraków", "Melbourne"]

# (memory facts with {slots}, the user's message, the reply). The reply uses the memory without
# reciting the list. {name}, {pet}, {city}, {city2} are filled per row.
MEMORY_SCENES: list[tuple[list[str], list[str], str]] = [
    (
        ["The user's name is {name}."],
        ["Hi!", "hey there", "Good morning!"],
        "Hi {name}! What can I help you with today?",
    ),
    (
        ["The user is vegetarian."],
        ["Can you suggest a quick dinner for tonight?", "Any idea what I could cook tonight? Something fast."],
        "Here's a fast vegetarian one: **chickpea and spinach curry** (about 20 minutes).\n\n"
        "1. Soften a chopped onion in oil, then add garlic, ginger and 2 teaspoons of curry powder.\n"
        "2. Stir in a can of chopped tomatoes and a drained can of chickpeas; simmer for 10 minutes.\n"
        "3. Add two big handfuls of spinach and a splash of coconut milk, and cook until the spinach wilts.\n"
        "4. Season with salt and lemon juice; serve with rice or flatbread.",
    ),
    (
        ["The user has a dog named {pet}."],
        ["Any tips for a long car trip with my dog?", "We're driving 6 hours with the dog next week. Tips?"],
        "A few things that make long drives easier for {pet}:\n\n"
        "- **Secure them**: a crash-tested harness clipped to the seat belt, or a crate that can't slide.\n"
        "- **Stop every 2-3 hours** for water, a short walk and a toilet break.\n"
        "- **Feed lightly** a few hours before leaving to avoid car sickness.\n"
        "- **Bring familiar things**: their bed or blanket and a chew toy.\n"
        "- **Never leave them in a parked car** on a warm day, even with the windows cracked.\n"
        "- **Pack the basics**: water bowl, leash, poo bags, any medication and a copy of vaccination records.",
    ),
    (
        ["The user prefers short answers."],
        ["What causes the tides?", "Why does the sea have tides?"],
        "Mostly the Moon's gravity: it pulls the ocean into a bulge on the side facing it, and a second bulge forms "
        "on the opposite side. As Earth rotates through both bulges, most coasts get two high tides a day. The Sun "
        "adds a smaller effect, which is why tides are strongest at new and full moon.",
    ),
    (
        ["The user is learning Spanish."],
        ["How do I order a coffee politely?", "What should I say to order a coffee in a café?"],
        "In Spanish you could say:\n\n"
        "- **«Un café, por favor.»** (A coffee, please.)\n"
        "- **«¿Me pone un café con leche, por favor?»** (Could I have a coffee with milk, please?) "
        "is common in Spain.\n"
        "- **«Quisiera un café, por favor.»** (I'd like a coffee, please.) is a little more formal.\n\n"
        "Add **«para llevar»** if you want it to take away.",
    ),
    (
        ["The user works night shifts as a nurse."],
        ["How can I sleep better?", "Any tips for better sleep? I'm always tired."],
        "With night shifts, the biggest wins are about sleeping well during the day:\n\n"
        "- **Make the room dark**: blackout curtains or a sleep mask, since daylight is what keeps you awake.\n"
        "- **Wear sunglasses on the way home** so morning light doesn't reset your body clock.\n"
        "- **Keep the same sleep window** after each shift, even on days off if you can.\n"
        "- **Block noise**: earplugs or a fan, and silence your phone.\n"
        "- **Stop caffeine** about 6 hours before you plan to sleep.\n"
        "- **Have a light meal**, not a heavy one, before bed.\n\n"
        "If you're still exhausted after a few weeks of this, it's worth talking to a doctor about "
        "shift-work sleep problems.",
    ),
    (
        ["The user lives in {city}."],
        ["I just moved to {city2}! What should I sort out first after a move?"],
        "Congratulations on the move to {city2}! The usual first steps:\n\n"
        "1. **Register your new address** wherever it's required (local registration, tax office, voter roll).\n"
        "2. **Update your address** with your bank, employer, insurance and phone provider.\n"
        "3. **Set up utilities and internet** if they aren't already running.\n"
        "4. **Find a doctor and a pharmacy** nearby.\n"
        "5. **Sort out transport**: a local transit card, or update your driving licence and car registration.\n"
        "6. **Learn the basics** of the area: bin collection days, the nearest supermarket and emergency numbers.",
    ),
    (
        ["The user codes mainly in TypeScript."],
        ["How do I read a JSON file?", "What's the simplest way to load a JSON config file?"],
        "In TypeScript on Node:\n\n"
        '```typescript\nimport { readFile } from "node:fs/promises";\n\n'
        "interface Config {\n  port: number;\n  debug?: boolean;\n}\n\n"
        'const config = JSON.parse(await readFile("config.json", "utf8")) as Config;\n'
        "console.log(config.port);\n```\n\n"
        "`JSON.parse` returns `any`, so the `as Config` cast only tells the compiler what you expect; if the file "
        "could be wrong, check the fields (or use a schema library such as zod) before trusting them.",
    ),
    (
        ["The user is allergic to peanuts."],
        ["Give me a snack idea for a day hike.", "What snacks should I pack for a hike?"],
        "Peanut-free trail snacks that travel well:\n\n"
        "- **Roasted chickpeas** or pumpkin seeds for salty crunch\n"
        "- **Dried fruit** (apricots, mango, raisins)\n"
        "- **Cheese and crackers**, fine for a few hours unrefrigerated\n"
        "- **Homemade oat bars** made with sunflower seed butter instead of peanut butter\n"
        "- **Bananas or apples**\n\n"
        'With shop-bought bars and trail mix, check the label for "may contain peanuts": many are made on '
        "shared lines.",
    ),
    (
        ["The user has two kids, aged 4 and 7."],
        ["Rainy day activity ideas?", "It's pouring all weekend. What can we do at home?"],
        "Ideas that work for both a 4- and a 7-year-old:\n\n"
        "- **Blanket fort** with torches and a picture-book reading session inside\n"
        "- **Indoor treasure hunt**: picture clues for the younger one, written riddles for the older one\n"
        "- **Baking**: cookies or pizza, where the 4-year-old can sprinkle and the 7-year-old can measure\n"
        "- **Cardboard box building**: a car, a rocket or a shop to play in\n"
        "- **Puppet show** with socks and a table on its side as the stage\n"
        "- **Dance party** or musical statues to burn off energy",
    ),
    (
        ["The user is training for a marathon."],
        ["What should I eat the night before a long run?"],
        "For marathon training, the night before a long run is about easy carbohydrates and nothing that upsets your "
        "stomach:\n\n"
        "- **A carb-based meal**: pasta, rice, potatoes or bread, with a moderate portion of lean protein.\n"
        "- **Go easy on fibre, fat and spice**, which can cause trouble mid-run.\n"
        "- **Drink normally** through the day; no need to overdo water at night.\n"
        "- **Stick to foods you know** agree with you, the same rule as on race day.\n\n"
        "Then a small breakfast 2-3 hours before you start, such as toast with honey or a banana.",
    ),
    (
        ["The user lives in {city}.", "The user's name is {name}."],
        ["What do you remember about me?", "What do you know about me?"],
        "Here's what I have saved about you:\n\n- Your name is {name}.\n- You live in {city}.\n{fillers}\n\n"
        "You can view, edit or delete these in Settings → Memory, or tell me to forget something.",
    ),
    (
        ["The user prefers metric units."],
        ["How far is a 10K run?", "How long is a 10K?"],
        "A 10K is 10 kilometres, which is 10,000 metres (25 laps of a standard 400-metre track).",
    ),
]


_VERBS = {"is": "are", "has": "have", "enjoys": "enjoy", "prefers": "prefer", "drinks": "drink", "likes": "like"}


def _second_person(fact: str) -> str:
    """'The user drinks their coffee black.' -> 'You drink your coffee black.'"""
    s = fact.replace("The user's", "Your").replace(" their ", " your ")
    if s.startswith("The user "):
        verb, _, rest = s.removeprefix("The user ").partition(" ")
        s = f"You {_VERBS.get(verb, verb)} {rest}"
    return s


def _fill(text: str, slots: dict[str, str]) -> str:
    """Fill {slot} names without touching other braces (code in replies)."""
    for k, v in slots.items():
        text = text.replace("{" + k + "}", v)
    return text


def _memory_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    out = []
    while len(out) < n:
        facts, asks, reply = r.choice(MEMORY_SCENES)
        city, city2 = r.sample(CITIES, 2)
        slots = {"name": r.choice(NAMES), "pet": r.choice(PETS), "city": city, "city2": city2}
        fillers = r.sample(FILLER_MEMORIES, r.randint(1, 4))
        mems = [_fill(f, slots) for f in facts] + fillers
        r.shuffle(mems)
        if "{fillers}" in reply:
            listed = "\n".join("- " + _second_person(f) for f in fillers)
            text = _fill(reply, {**slots, "fillers": listed})
        else:
            text = _fill(reply, slots)
        now, tz, locale, location = _pick_locality(r)
        sys_text = sysb.build(sysb.locality(now, tz, locale, location), visuals=r.random() < 0.7, memories=mems)
        out.append([{"role": "system", "content": sys_text},
                    {"role": "user", "content": _fill(r.choice(asks), slots)},
                    {"role": "assistant", "content": text}])  # fmt: skip
    return out


# --------------------------------------------------------------------------
# C3: an open canvas (code from the verified bank: explain it, find its bug)
# --------------------------------------------------------------------------


def _canvas_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    from neuralgtr.synthetic.coding import _checked_tasks

    tasks = [(t, v) for t, v in _checked_tasks() if v.solution_ok]
    out: list[Conversation] = []
    seen: set[tuple[str, str]] = set()
    tries = 0
    while len(out) < n and tries < n * 20:
        tries += 1
        t, v = r.choice(tasks)
        kind = r.choice(["explain", "bug", "tests"])
        if (t.name, kind) in seen:
            continue
        func = t.sig.split("(")[0].replace("class ", "")
        title = func + ".py"
        if kind == "bug":
            ok = [(bug, s) for bug, s in zip(t.bugs, v.bug_symptoms, strict=True) if s]
            if not ok:
                continue
            bug, symptom = r.choice(ok)
            content = bug.code
            ask = r.choice([f"{symptom[0].upper() + symptom[1:]}. What's wrong with the code in my canvas?",
                            f"The function in the canvas has a bug: {symptom}. Can you spot it?"])  # fmt: skip
            reply = f"{bug.why}\n\nChange it in the canvas to:\n\n```python\n{t.code.rstrip()}\n```"
        elif kind == "explain":
            content = t.code
            ask = r.choice(["What does the code in my canvas do?", "Can you explain the canvas code?",
                            "Walk me through what's in the canvas."])  # fmt: skip
            reply = f"The canvas has `{func}`, which {t.desc}.\n\n{t.explain}"
        else:
            if not (t.bugs and all(v.tests_catch_bug)):
                continue
            content = t.code
            ask = r.choice(
                ["Write some tests for the function in my canvas.", "Can you give me asserts for the canvas code?"]
            )
            body = "\n".join(t.tests)
            reply = (
                f"Plain `assert` tests for `{func}`, covering the normal case and the edge cases:\n\n"
                f"```python\n{body}\n```"
            )
        seen.add((t.name, kind))
        now, tz, locale, location = _pick_locality(r)
        sys_text = sysb.build(
            sysb.locality(now, tz, locale, location),
            visuals=r.random() < 0.7,
            canvas={"title": title, "language": "python", "content": content},
        )
        out.append([{"role": "system", "content": sys_text}, {"role": "user", "content": ask},
                    {"role": "assistant", "content": reply}])  # fmt: skip
    return out


# --------------------------------------------------------------------------
# C4: the user's own system prompt, project instructions and files
# --------------------------------------------------------------------------


# Instructions with a checkable effect on a verified math answer.
def _instruction_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    from neuralgtr.synthetic.mathgen import _final, math_problems

    out: list[Conversation] = []
    for p in math_problems(n, seed=r.randrange(1 << 30)):
        q = p.question
        final = _final(p)  # "Answer: 42 km"
        bare = final.removeprefix("Answer: ")
        style = r.choice(["final_only", "steps", "spanish_short", "project_brief", "files"])
        project = None
        files = ""
        user_prompt = ""
        if style == "final_only":
            user_prompt = r.choice(["Give only the final answer, no working.", "Answers only. No explanations."])
            reply = bare
        elif style == "steps":
            user_prompt = "Always show your working as numbered steps, then the answer in bold."
            reply = "\n".join(f"{i}. {s}" for i, s in enumerate(p.steps, 1)) + f"\n\n**{final}**"
        elif style == "spanish_short":
            user_prompt = "Responde siempre en español y de forma breve."
            reply = f"La respuesta es {bare}."
        elif style == "project_brief":
            project = ("Homework helper", "Be brief: one sentence of reasoning, then the answer on its own line.")
            reply = f"{p.steps[-1]}\n\n{final}"
        else:
            # A project file holds the question; the user refers to it.
            files = f'<attachment name="problem-set.md">\n# Problem 1\n\n{q}\n</attachment>'
            q = r.choice(["Solve problem 1 from the project files.", "Can you do the first problem in my files?"])
            reply = "\n".join(p.steps) + f"\n\n{final}"
        now, tz, locale, location = _pick_locality(r)
        sys_text = sysb.build(
            sysb.locality(now, tz, locale, location),
            user_prompt=user_prompt,
            visuals=r.random() < 0.5,
            project=project,
            files=files,
        )
        out.append([{"role": "system", "content": sys_text}, {"role": "user", "content": q},
                    {"role": "assistant", "content": reply}])  # fmt: skip
    return out


# --------------------------------------------------------------------------
# C5: group chats (the sender's name starts each user message)
# --------------------------------------------------------------------------


def _group_row(r: random.Random) -> tuple[int, list[tuple[str, str]], str]:
    people = r.sample(NAMES, r.randint(3, 5))
    kind = r.choice(["split", "schedule", "vote", "who_said"])
    if kind == "split":
        total = r.randint(40, 400) + r.choice([0, 0.5, 0.25, 0.75])
        payers = people[: r.randint(2, len(people))]
        tip = r.choice([0, 10, 15, 20])
        each = round(total * (1 + tip / 100) / len(payers), 2)
        msgs = [
            (people[0], f"Dinner came to ${total:.2f}" + (f", and we want to add a {tip}% tip." if tip else ".")),
            (people[1], f"There are {len(payers)} of us paying: {', '.join(payers)}."),
            (people[-1], "How much does each person pay?"),
        ]
        tip_line = f" With the {tip}% tip the total is ${total * (1 + tip / 100):.2f}, so" if tip else " So"
        reply = f"{people[-1]},{tip_line} each of the {len(payers)} of you pays ${each:.2f}."
        return len(people), msgs, reply
    if kind == "schedule":
        days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        free = {p: sorted(r.sample(range(7), r.randint(2, 5))) for p in people[:3]}
        msgs = [(p, f"I'm free on {', '.join(days[d] for d in free[p][:-1])} and {days[free[p][-1]]}.") for p in free]
        asker = people[r.randrange(len(people))]
        msgs.append((asker, "Which day works for everyone?"))
        common = sorted(set.intersection(*(set(v) for v in free.values())))
        names = ", ".join(list(free)[:-1]) + f" and {list(free)[-1]}"
        if common:
            pick = ", ".join(days[d] for d in common)
            many = len(common) > 1
            reply = f"{asker}, the day{'s' if many else ''} that work{'' if many else 's'} for {names}: {pick}."
        else:
            reply = (
                f"{asker}, there's no day all three are free. "
                + " ".join(f"{p} can do {', '.join(days[d] for d in v)}." for p, v in free.items())
                + " Someone would need to move a day."
            )
        return len(people), msgs, reply
    if kind == "vote":
        options = r.sample(["pizza", "sushi", "tacos", "Thai", "burgers", "curry"], 3)
        votes = {p: r.choice(options) for p in people}
        msgs = [(p, f"I vote {v}.") for p, v in votes.items()]
        counter = people[r.randrange(len(people))]
        msgs.append((counter, "Can you count the votes?"))
        tally = {o: sum(1 for v in votes.values() if v == o) for o in options}
        best = max(tally.values())
        winners = [o for o, c in tally.items() if c == best]
        lines = ", ".join(f"{o} {c}" for o, c in sorted(tally.items(), key=lambda kv: -kv[1]) if c)
        result = f"{winners[0]} wins" if len(winners) == 1 else f"it's a tie between {' and '.join(winners)}"
        reply = f"{counter}, the count is {lines}, so {result}."
        return len(people), msgs, reply
    a, b_ = people[0], people[1]
    item = r.choice(["the projector", "the snacks", "the camping stove", "the speaker"])
    msgs = [(a, f"I'll bring {item}."), (b_, "And I'll book the room."), (people[2], f"Wait, who's bringing {item}?")]
    return len(people), msgs, f"{people[2]}, {a} said they'll bring {item}, and {b_} is booking the room."


def _group_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    out = []
    for _ in range(n):
        members, msgs, reply = _group_row(r)
        now, tz, locale, location = _pick_locality(r)
        sys_text = sysb.build(sysb.locality(now, tz, locale, location), visuals=r.random() < 0.7, group=members)
        conv = [{"role": "system", "content": sys_text}]
        # The app sends each person's message as its own user turn.
        conv += [{"role": "user", "content": f"{who}: {text}"} for who, text in msgs[:-1]]
        conv = _merge_users(conv + [{"role": "user", "content": f"{msgs[-1][0]}: {msgs[-1][1]}"}])
        conv.append({"role": "assistant", "content": reply})
        out.append(conv)
    return out


def _merge_users(conv: Conversation) -> Conversation:
    """Consecutive user turns as one (chat templates expect alternating turns), one per line."""
    out: Conversation = []
    for m in conv:
        if out and m["role"] == "user" and out[-1]["role"] == "user":
            out[-1] = {"role": "user", "content": out[-1]["content"] + "\n\n" + m["content"]}
        else:
            out.append(dict(m))
    return out


# --------------------------------------------------------------------------
# C6: running summary and chat recall
# --------------------------------------------------------------------------


def _summary_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    out = []
    for _ in range(n):
        name = r.choice(NAMES)
        city = r.choice(CITIES)
        budget = r.randrange(800, 5000, 50)
        nights = r.randint(3, 12)
        month = r.choice(MONTHS)
        hotel = r.choice(["Casa Verde", "Hotel Aurora", "The Linden", "Harbour Rooms"])
        recall = r.random() < 0.4
        facts = (
            f"- {name} is planning a trip to {city} in {month} for {nights} nights.\n"
            f"- Budget: ${budget:,} in total, flights included.\n"
            f"- Shortlisted hotel: {hotel}; {name} wants breakfast included.\n"
            "- Still open: whether to rent a car."
        )
        q, a = r.choice(
            [
                ("What was my budget again?", f"Your budget is ${budget:,} in total, including flights."),
                ("Which hotel did we shortlist?", f"{hotel}, and you wanted breakfast included."),
                ("How many nights was it?", f"{nights} nights in {city}, in {month}."),
                ("What's still left to decide?", "Whether to rent a car. Everything else on the list is settled."),
            ]
        )
        now, tz, locale, location = _pick_locality(r)
        if recall:
            when = int((now - timedelta(days=r.randint(2, 60))).timestamp() * 1000)
            passage = (
                f"User: Can you help me plan {city} in {month}?\nGTR: Sure. With ${budget:,} for {nights} nights, "
                f"flights included, {hotel} fits if it includes breakfast..."
            )
            sys_text = sysb.build(
                sysb.locality(now, tz, locale, location),
                visuals=r.random() < 0.6,
                recalled=[{"chatId": "c1", "title": f"{city} trip", "date": when, "text": passage}],
            )
            q = q.replace("What was", "Last time we talked about my trip. What was").replace(
                "Which hotel did we", "Like we discussed last time, which hotel did we"
            )
            if q == a or "Last time" not in q and "last time" not in q:
                q = "Remember the trip we planned? " + q
            conv = [{"role": "system", "content": sys_text}, {"role": "user", "content": q},
                    {"role": "assistant", "content": a}]  # fmt: skip
        else:
            sys_text = sysb.build(sysb.locality(now, tz, locale, location), visuals=r.random() < 0.6, summary=facts)
            conv = [
                {"role": "system", "content": sys_text},
                {"role": "user", "content": "Can you check flight times for me too?"},
                {
                    "role": "assistant",
                    "content": "I can't see live flight times from here, but if you turn on web search I can "
                    "look them up.",
                },
                {"role": "user", "content": q},
                {"role": "assistant", "content": a},
            ]
        out.append(conv)
    return out


def _recall_miss_rows(b: Batch, sysb: System, r: random.Random, n: int) -> list[Conversation]:
    """Recall passages that don't match: say so instead of inventing the earlier chat."""
    out = []
    for _ in range(n):
        now, tz, locale, location = _pick_locality(r)
        when = int((now - timedelta(days=r.randint(2, 60))).timestamp() * 1000)
        topic, other = r.sample(["the book you recommended", "the workout plan", "my cover letter", "the pasta recipe",
                                 "the Python script for renaming files", "the budget spreadsheet"], 2)  # fmt: skip
        passage = f"User: Can you help me with {other.replace('my ', 'my ').replace('the ', 'a ')}?\nGTR: Of course..."
        sys_text = sysb.build(
            sysb.locality(now, tz, locale, location),
            visuals=r.random() < 0.6,
            recalled=[{"chatId": "c9", "title": other.capitalize(), "date": when, "text": passage}],
        )
        q = f"Last time we talked about {topic}. Can you remind me what you said?"
        a = (
            f"I can't find that conversation. The only earlier chat that came up is about {other}, not {topic}. "
            "If it was in a private chat, or one you deleted, I can't see it. Tell me what you remember and I'll help "
            "from there."
        )
        out.append([{"role": "system", "content": sys_text}, {"role": "user", "content": q},
                    {"role": "assistant", "content": a}])  # fmt: skip
    return out


# --------------------------------------------------------------------------
# public
# --------------------------------------------------------------------------

# Kind -> share of the app-context rows (v8 plan C: date 200, memory 200, canvas 200,
# instructions 200, group 150, summary/recall 100 = 1,050).
SHARES = {
    "date": 200,
    "memory": 200,
    "canvas": 200,
    "instructions": 200,
    "group": 150,
    "summary": 70,
    "recall_miss": 30,
}


def app_context_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """About ``n`` rows that use the app's system-prompt blocks; [] when the bridge can't run."""
    if n <= 0 or not app_prompts.available():
        return []
    r = random.Random(seed)
    b = Batch()
    sysb = System(b)
    total = sum(SHARES.values())
    makers = {
        "date": _date_rows,
        "memory": _memory_rows,
        "canvas": _canvas_rows,
        "instructions": _instruction_rows,
        "group": _group_rows,
        "summary": _summary_rows,
        "recall_miss": _recall_miss_rows,
    }
    convs: list[Conversation] = []
    for kind, share in SHARES.items():
        convs += makers[kind](b, sysb, r, max(1, round(n * share / total)))
    convs = sysb.with_time_notes(convs)
    b.run()
    convs = b.fill(convs)
    unique = list({str(c): c for c in convs}.values())
    r.shuffle(unique)
    return unique[:n]


def with_app_system(convs: list[Conversation], share: float, seed: int = 0) -> list[Conversation]:
    """Put the app's plain system prompt (date and place, usually the visuals block) on ``share`` of
    the rows that have none, as the app sends it. Rows whose question is about the date or time
    are skipped: their answer may not match the date the block gives."""
    if share <= 0 or not convs or not app_prompts.available():
        return convs
    r = random.Random(seed)
    b = Batch()
    sysb = System(b)
    picked: dict[int, str] = {}
    for i, c in enumerate(convs):
        if not c or c[0]["role"] == "system" or r.random() >= share:
            continue
        first = next((m["content"] for m in c if m["role"] == "user"), "")
        if _ABOUT_NOW.search(first):
            continue
        now, tz, locale, location = _pick_locality(r)
        picked[i] = sysb.build(sysb.locality(now, tz, locale, location), visuals=r.random() < 0.7)
    if not picked:
        return convs
    rows = sysb.with_time_notes(
        [[{"role": "system", "content": picked[i]}, *c] if i in picked else c for i, c in enumerate(convs)]
    )
    b.run()
    return [b.fill([c])[0] if i in picked else c for i, c in enumerate(rows)]


_ABOUT_NOW = re.compile(
    r"\b(today|tonight|tomorrow|yesterday|this (week|month|year)|current(ly)?|right now|what (day|date|time|year)|"
    r"latest|recent(ly)?|news|20\d\d)\b",
    re.I,
)
