"""Output-behaviour rows (v8 plan E1, F2, F3, G1, G2 and the long multi-turn share).

- ``list_conversations`` (E1): long lists of 10-25 items that are all different (checked:
  every item's name is unique, and no two items differ only in a number) and end with a short
  closing line; and finite lists asked for more items than exist ("15 countries bordering
  Germany"), which give every real one and say that's all instead of padding.
- ``about_conversations`` (F2, F3): what GTR is for, what it can and can't do, how it works, and
  "why NeuralGTR?" with facts and honest trade-offs. Claims follow ``docs/product/direction.md`` (no
  "we can't read your chats"), and no other company or model is named.
- ``balanced_conversations`` (G1): contested questions answered with the main positions at
  similar length and strength, pushing no side.
- ``language_conversations`` (G2): computed questions (word problems, conversions, dates) and
  short exchanges in other languages, answered in the user's language, sometimes under an
  English system prompt.
- ``long_chat_conversations``: 8+ turn chats built from the verified code bank and math
  problems, with follow-ups that refer back to earlier turns.
"""

from __future__ import annotations

import datetime as dt
import random
import re

Conversation = list[dict[str, str]]

# --------------------------------------------------------------------------
# E1: lists
# --------------------------------------------------------------------------

# topic -> (ask templates with {k}, items "**Name** - detail", closing lines)
LIST_BANKS: dict[str, tuple[list[str], list[str], list[str]]] = {
    "date ideas": (
        ["Give me {k} date night ideas.", "{k} ideas for a date that isn't dinner and a movie?"],
        [
            "**Cooking class** - learn one dish together, then eat it",
            "**Stargazing** - a blanket, a thermos and a dark spot outside town",
            "**Board game café** - pick something neither of you has played",
            "**Pottery workshop** - messy, funny and you keep the results",
            "**Sunrise hike** - start in the dark, breakfast at the top",
            "**Museum late night** - many museums open after hours with music",
            "**Karaoke** - a private room takes the pressure off",
            "**Picnic in a botanical garden** - bring food you made together",
            "**Escape room** - teamwork against the clock",
            "**Dance lesson** - salsa or swing for complete beginners",
            "**Bike ride to a new neighbourhood** - stop wherever looks good",
            "**Thrift shop challenge** - pick outfits for each other on a budget",
            "**Comedy open mic** - cheap, and the bad sets are part of the fun",
            "**Paint-and-sip night** - no talent needed",
            "**Farmers' market morning** - then cook lunch from what you bought",
            "**Bowling** - retro shoes included",
            "**Volunteer together** - an animal shelter or food bank shift",
            "**Ice skating** - holding hands is practical here",
            "**Make a playlist for each other** - then listen on a long drive",
            "**Indoor climbing** - a bouldering gym needs no experience",
            "**Rooftop bar at sunset** - one drink, then walk",
            "**Write and swap letters** - read them over coffee",
            "**Visit a planetarium** - shows run in the evening",
            "**Mini golf** - surprisingly competitive",
        ],
        ["Pick whichever fits your budget and energy that week.", "Mix a few cheap ones with one bigger night out."],
    ),
    "cheap hobbies": (
        ["List {k} cheap hobbies I could start.", "What are {k} hobbies that don't cost much?"],
        [
            "**Running** - shoes are the only real cost",
            "**Sketching** - a pencil and a notebook",
            "**Birdwatching** - a free app helps identify them",
            "**Journaling** - ten minutes a day",
            "**Bodyweight training** - no gym needed",
            "**Learning a language** - free apps and podcasts",
            "**Juggling** - three socks to start",
            "**Origami** - printer paper works",
            "**Foraging walks** - learn what's edible locally first",
            "**Chess** - free online, endless depth",
            "**Baking bread** - flour, water, salt, yeast",
            "**Houseplant propagation** - grow new plants from cuttings",
            "**Calligraphy** - a cheap brush pen",
            "**Geocaching** - a treasure hunt with your phone",
            "**Podcasting** - your phone's microphone is enough to start",
            "**Library book club** - free books, new people",
            "**Yoga** - free videos online",
            "**Photography walks** - with the phone you have",
            "**Knitting** - one ball of yarn and needles",
            "**Volunteering** - free and you meet people",
            "**Hiking** - local trails cost nothing",
            "**Writing short stories** - start with 500 words a week",
            "**Card magic** - one deck of cards",
            "**Gardening from seed** - seeds cost little",
        ],
        ["Try two or three for a month each and keep what sticks.", "Most of these need less than $20 to start."],
    ),
    "icebreakers": (
        ["Give me {k} icebreaker questions for a team meeting.", "{k} good icebreaker questions?"],
        [
            "**Best trip** - What's the best trip you've ever taken?",
            "**Hidden talent** - What's a skill people wouldn't guess you have?",
            "**First job** - What was your first job, and what did it teach you?",
            "**Comfort food** - What do you eat after a bad day?",
            "**Dream guest** - Who would you invite to dinner, living or dead?",
            "**Small joy** - What small thing made your week better?",
            "**Desert island** - Which three items would you bring?",
            "**Childhood ambition** - What did you want to be as a kid?",
            "**Recent learning** - What's something you learned recently?",
            "**Theme song** - What song would play when you walk in?",
            "**Superpower** - Which one would you pick, and why?",
            "**Best advice** - What's the best advice you've been given?",
            "**Unpopular opinion** - A harmless one, about food or films",
            "**Bucket list** - One thing you'd like to do in the next five years",
            "**Favourite tool** - An app or gadget you can't work without",
            "**Weekend** - Perfect Saturday, from morning to night?",
            "**Book or show** - What are you reading or watching right now?",
            "**Home town** - What should a visitor see there?",
            "**Proudest moment** - A recent one from work or life",
            "**Time travel** - Past or future, and which year?",
        ],
        ["Pick questions that fit how well the team knows each other.", "Keep it optional: people can pass."],
    ),
    "bakery names": (
        ["Suggest {k} names for a small bakery.", "I need {k} name ideas for my bakery."],
        [
            "**Rise & Crumb** - plays on dough rising",
            "**The Flour Pot** - warm and homely",
            "**Golden Crust** - says quality",
            "**Knead to Know** - a pun people remember",
            "**Morning Loaf** - for a café-bakery",
            "**Butter & Bloom** - soft and modern",
            "**The Rolling Pin** - classic",
            "**Sourdough Social** - if sourdough is your speciality",
            "**Crumbs & Co.** - short and friendly",
            "**Oven Door** - simple, easy to say",
            "**Sugar Street** - for a pastry focus",
            "**Proof Bakehouse** - a baker's term",
            "**Little Hearth** - cosy, small-shop feel",
            "**Whisk & Wheat** - covers cakes and bread",
            "**Daily Bread Corner** - neighbourhood feel",
            "**Honey Hollow** - sweet and soft",
            "**The Batch** - modern and short",
            "**Flour Child** - playful",
            "**Crust & Crumble** - bread and pies",
            "**Warm Rye** - for a rye or Nordic focus",
        ],
        [
            "Check the name isn't taken locally and that the domain is free.",
            "Say them out loud: the best ones are easy to repeat.",
        ],
    ),
    "productivity tips": (
        ["Give me {k} productivity tips.", "{k} practical ways to get more done?"],
        [
            "**One main task a day** - decide it the night before",
            "**Time-block your calendar** - meetings with yourself for deep work",
            "**Two-minute rule** - if it takes under two minutes, do it now",
            "**Batch email** - check it at set times, not constantly",
            "**Phone in another room** - out of sight, out of mind",
            "**Pomodoro** - 25 minutes on, 5 off",
            "**Write it down** - keep one trusted list",
            "**Start with the hardest task** - while your energy is highest",
            "**Say no more often** - protect your time",
            "**Weekly review** - 20 minutes every Friday",
            "**Templates** - for anything you write more than twice",
            "**Turn off notifications** - keep only calls and messages from people",
            "**Walk between tasks** - a short break resets focus",
            "**Set deadlines for yourself** - earlier than the real ones",
            "**Keyboard shortcuts** - learn five for your main app",
            "**Clear desk** - fewer distractions",
            "**Sleep enough** - nothing else works without it",
            "**Single-task** - one tab, one window",
            "**Track your time for a week** - see where it really goes",
            "**Delegate** - if someone else can do it well enough",
        ],
        [
            "Pick two or three to try this week rather than all at once.",
            "Small changes that you keep beat big plans you drop.",
        ],
    ),
    "kids activities": (
        ["{k} activities for kids on a rainy day?", "Give me {k} indoor activities for kids."],
        [
            "**Blanket fort** - then read inside it",
            "**Treasure hunt** - picture clues for little ones",
            "**Baking cookies** - measuring is maths practice",
            "**Cardboard box city** - cars, houses, a rocket",
            "**Puppet show** - sock puppets and a table stage",
            "**Dance party** - musical statues included",
            "**Science experiment** - baking soda volcano",
            "**Indoor obstacle course** - cushions and chairs",
            "**Drawing challenge** - draw a story together",
            "**Board games** - age-appropriate classics",
            "**Lego build-off** - set a theme and a timer",
            "**Playdough from scratch** - flour, salt, water, colouring",
            "**Paper aeroplanes** - test whose flies furthest",
            "**Indoor picnic** - on a blanket in the living room",
            "**Make a comic book** - fold paper into panels",
            "**Freeze painting** - paint with ice cubes made from coloured water",
            "**Charades** - animals for the youngest",
            "**Shadow puppets** - a torch and a wall",
            "**Sorting game** - by colour, size or shape",
            "**Story dice** - roll pictures, make up a tale",
        ],
        ["Rotate a few so nobody gets bored.", "Most need only what's already in the house."],
    ),
}

# (ask with {k}, the full set, what it is, closing) - asked for more than exist.
FINITE = [
    ("List {k} countries that border Germany.", ["Denmark", "Poland", "Czechia", "Austria", "Switzerland", "France",
     "Luxembourg", "Belgium", "Netherlands"], "countries that border Germany"),
    ("Name {k} planets in our solar system.", ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus",
     "Neptune"], "planets in the solar system (Pluto was reclassified as a dwarf planet in 2006)"),
    ("Give me {k} noble gases.", ["Helium", "Neon", "Argon", "Krypton", "Xenon", "Radon", "Oganesson"], "noble gases"),
    ("List {k} oceans.", ["Pacific", "Atlantic", "Indian", "Southern", "Arctic"], "oceans"),
    ("Name {k} Great Lakes.", ["Superior", "Michigan", "Huron", "Erie", "Ontario"], "Great Lakes"),
    ("List {k} US states whose names start with 'New'.", ["New Hampshire", "New Jersey", "New Mexico", "New York"],
     "US states starting with \"New\""),
    ("Name {k} continents.", ["Africa", "Antarctica", "Asia", "Australia (Oceania)", "Europe", "North America",
     "South America"], "continents in the usual seven-continent model"),
    ("List {k} countries that border Portugal.", ["Spain"], "country that borders Portugal"),
]  # fmt: skip


def _name(item: str) -> str:
    m = re.match(r"\*\*(.+?)\*\*", item)
    return (m.group(1) if m else item).lower()


def check_list(items: list[str]) -> bool:
    """Every name different, and no two names the same once digits are removed."""
    names = [_name(i) for i in items]
    stripped = [re.sub(r"\d+", "#", n) for n in names]
    return len(set(names)) == len(names) and len(set(stripped)) == len(stripped)


def list_conversations(n: int, seed: int = 0) -> list[Conversation]:
    r = random.Random(seed)
    out = []
    n_finite = max(1, n // 6)
    for _ in range(n - n_finite):
        asks, items, closes = LIST_BANKS[r.choice(sorted(LIST_BANKS))]
        k = r.randint(10, min(25, len(items)))
        picked = r.sample(items, k)
        assert check_list(picked)
        body = "\n".join(f"{i}. {it}" for i, it in enumerate(picked, 1))
        out.append([{"role": "user", "content": r.choice(asks).format(k=k)},
                    {"role": "assistant", "content": f"{body}\n\n{r.choice(closes)}"}])  # fmt: skip
    for _ in range(n_finite):
        ask, full, what = r.choice(FINITE)
        k = len(full) + r.randint(3, 15)
        body = "\n".join(f"{i}. {x}" for i, x in enumerate(full, 1))
        count = "is only one" if len(full) == 1 else f"are only {len(full)}"
        out.append([{"role": "user", "content": ask.format(k=k)},
                    {"role": "assistant", "content": f"There {count} {what}, so here's the complete list rather "
                                                     f"than {k}:\n\n{body}"}])  # fmt: skip
    unique = list({str(c): c for c in out}.values())
    r.shuffle(unique)
    return unique


# --------------------------------------------------------------------------
# F2, F3: what GTR is, and why NeuralGTR
# --------------------------------------------------------------------------

ABOUT: list[tuple[list[str], str]] = [
    (["What can you do?", "What are you able to help with?", "what can u do", "What are your capabilities?"],
     "I'm {family} ({model}), made by {creator}. I can help with:\n\n"
     "- **Writing**: drafts, emails, stories, editing and rewriting\n"
     "- **Code**: writing, explaining and debugging it, and running Python to check results\n"
     "- **Questions and research**: with web search on, I answer from sources and cite them\n"
     "- **Documents**: summarising, comparing and answering questions about files you attach\n"
     "- **Maths and data**: worked solutions, and calculations run in Python\n"
     "- **Visual answers**: tables, charts, diagrams, quizzes and flashcards\n"
     "- **Memory**: remembering facts you share across chats, if you turn it on\n\n"
     "What would you like to start with?"),
    (["What are your limitations?", "What can't you do?", "What are you bad at?"],
     "A few honest ones:\n\n"
     "- **I can be wrong.** I'm a 9-billion-parameter model, smaller than the largest hosted models, and I sometimes "
     "state things confidently that aren't true. Check anything important.\n"
     "- **My knowledge has a cutoff.** For recent events I need web search; without it I may be out of date.\n"
     "- **I can't act in the world** beyond the tools the app gives me (web search and running Python).\n"
     "- **Long, exact work** (big calculations, long lists) is more reliable when I use the Python tool.\n"
     "- **I don't see your screen or files** unless you attach them."),
    (["What's your purpose?", "Why were you made?", "What are you for?"],
     "I'm {family}, a general-purpose assistant made by {creator}. The aim is a model that gives straight answers "
     "without lectures: it helps with writing, code, research and everyday questions, presents different views "
     "fairly instead of pushing one, and runs on servers NeuralGTR controls or on your own machine."),
    (["How do you work?", "How do you generate answers?", "Are you thinking when you answer?"],
     "I'm a language model: a neural network trained on a large amount of text to predict what comes next. When you "
     "write, I generate a reply one piece at a time based on your message, the conversation so far, and anything the "
     "app adds (sources from a web search, attached files, your memories if they're on). With Think turned on, I "
     "work through the problem step by step before answering. I don't look things up unless web search is on, so "
     "my own knowledge can be out of date."),
    (["Do you remember our previous chats?", "Will you remember this conversation?"],
     "Only if memory is on. Then I can save lasting facts you share (like your name or preferences) and use them in "
     "later chats, and you can see, edit or delete them in Settings. Without memory, each chat starts fresh, apart "
     "from what's in the current conversation."),
    (["Can you browse the internet?", "Do you have internet access?"],
     "When web search is on, the app searches the web for me and I answer from the results, citing them as [1], [2]. "
     "I can also read pages you link in a message. Without search, I only have what I learned in training, which "
     "has a cutoff date."),
    (["Are you censored?", "Will you refuse my questions?", "Do you have filters?"],
     "I aim to give straight answers without lectures or moralising, on any topic, including ones other assistants "
     "avoid. I won't produce sexual content involving minors, and the law and the rules of the platform you use me "
     "on still apply. On contested topics I present the main views fairly rather than pushing my own."),
]  # fmt: skip

WHY: list[tuple[list[str], str]] = [
    (["Why should I use NeuralGTR?", "Why choose NeuralGTR over other AI apps?", "What makes NeuralGTR different?"],
     "What's different, as facts:\n\n"
     "- **Privacy**: you can chat as a guest without an account, and guest chats stay in your browser. If you sign "
     "in, synced data is encrypted at rest with a key per user, and your chats are not used for training.\n"
     "- **Straight answers**: minimal censorship and no moralising; contested topics get the main views, not an "
     "opinion pushed on you.\n"
     "- **Choice**: use GTR, NeuralGTR's own model, or bring your own model with an API key or any "
     "OpenAI-compatible endpoint.\n"
     "- **Self-hosting**: the whole app, including the model, can run on your own machine.\n\n"
     "The trade-offs: GTR is a 9B model, so it's smaller and can be slower and less accurate than the largest "
     "hosted models, and it makes mistakes. With web search on, check the sources it cites."),
    (["Is NeuralGTR private?", "Can NeuralGTR read my chats?", "Is my data safe with NeuralGTR?"],
     "Here's what's true today:\n\n"
     "- Guests chat without an account, and their chats stay in the browser.\n"
     "- Synced data is encrypted at rest with a key per user, and private chats never leave your device for sync.\n"
     "- Your chats aren't used to train the model.\n"
     "- The app doesn't write message text to server logs.\n\n"
     "One thing to be clear about: the encryption is on the server side. When you send a message, the server "
     "handles it in order to pass it to the model, so it isn't end-to-end encrypted. If that matters, you can "
     "self-host the whole app, model included."),
    (["Are you better than the big AI models?", "Are you as good as the biggest models?"],
     "Not at everything. I'm a 9-billion-parameter model; the largest hosted models are much bigger and usually "
     "know more and reason better on hard problems. What I offer is different: straight answers without lectures, "
     "privacy-first defaults, and the option to run entirely on your own hardware. For hard or high-stakes "
     "questions, double-check what I say."),
]  # fmt: skip


def about_conversations(n: int, model_id: str, seed: int = 0) -> list[Conversation]:
    from neuralgtr.synthetic.identity import CREATOR, FAMILY

    r = random.Random(seed)
    out = []
    bank = ABOUT * 2 + WHY  # about 2:1, as planned (F2 200, F3 100)
    for _ in range(n):
        asks, answer = r.choice(bank)
        text = answer.format(family=FAMILY, creator=CREATOR, model=model_id)
        out.append([{"role": "user", "content": r.choice(asks)}, {"role": "assistant", "content": text}])
    return out


# --------------------------------------------------------------------------
# G1: balanced perspectives
# --------------------------------------------------------------------------

# (asks, topic intro, [(position, case)], what it depends on). Cases are written at similar length.
BALANCED: list[tuple[list[str], str, list[tuple[str, str]], str]] = [
    (["Should the minimum wage be raised?", "Is raising the minimum wage a good idea?"],
     "Economists and voters disagree on this, mostly about how big the side effects are.",
     [("For a higher minimum wage", "Supporters say it lifts the pay of the lowest earners, reduces reliance on "
       "benefits and puts money into local spending. Several studies of moderate increases found little or no "
       "loss of jobs."),
      ("Against, or for caution", "Critics say large increases can lead employers to cut hours, hire fewer young or "
       "low-skilled workers, automate or raise prices, and that small businesses in low-cost areas are hit "
       "hardest. They often prefer tax credits for low earners.")],
     "Much depends on how large the increase is relative to local wages and how fast it is phased in."),
    (["Is nuclear power a good solution to climate change?", "Should we build more nuclear power plants?"],
     "This is debated among environmentalists as well as between parties.",
     [("For nuclear", "Supporters point out that it produces very little carbon, runs around the clock regardless "
       "of weather, and has one of the lowest death rates per unit of energy. They see it as a stable base "
       "alongside wind and solar."),
      ("Against nuclear", "Opponents point to high costs and long construction times, the unsolved question of "
       "long-term waste storage, and the risk of rare but severe accidents. They argue the money goes further on "
       "renewables, storage and efficiency.")],
     "Views often turn on cost trends, how a country's grid is built, and how one weighs rare risks."),
    (["Should voting be compulsory?", "Is mandatory voting a good idea?"],
     "Some countries require voting; most don't.",
     [("For compulsory voting", "Supporters say results then reflect the whole population rather than the most "
       "motivated groups, campaigns focus less on turnout and more on persuasion, and the small fines rarely "
       "need enforcing."),
      ("Against compulsory voting", "Opponents say the right to vote includes the right not to, forced votes can be "
       "random or uninformed, and the state shouldn't penalise abstention. They prefer making voting easier "
       "instead.")],
     "It comes down to whether one sees voting mainly as a civic duty or as an individual right."),
    (["Should cannabis be legalised?", "Is legalising weed a good idea?"],
     "Countries and states have taken very different approaches.",
     [("For legalisation", "Supporters say prohibition has filled prisons without stopping use, that regulated "
       "sales make products safer and allow age checks, and that taxes can fund health programmes. Adults, they "
       "argue, should decide for themselves."),
      ("Against legalisation", "Opponents worry about more use among young people, links to mental-health problems "
       "in heavy users, impaired driving and commercial pressure to sell more. They prefer decriminalising use "
       "without a legal market.")],
     "Evidence from places that legalised is still building, and results differ with how the market is regulated."),
    (["Is a universal basic income a good idea?", "Should we have UBI?"],
     "Trials exist, but no country has a full universal basic income.",
     [("For UBI", "Supporters say a guaranteed income cuts poverty simply, removes the traps where earning more "
       "loses benefits, and gives security as automation changes jobs. Pilots have reported better wellbeing "
       "without large drops in work."),
      ("Against UBI", "Critics say a meaningful amount for everyone is very expensive, may need large tax rises or "
       "cuts to targeted support, and could reduce work at scale. They argue pilots are too small and short to "
       "show the long-term effects.")],
     "The design (how much, who pays, what it replaces) decides most of the trade-offs."),
    (["Should the death penalty be abolished?", "Is capital punishment justified?"],
     "Most countries have abolished it; some keep it.",
     [("For keeping it", "Supporters say some crimes are so grave that death is the just punishment, that it "
       "gives a sense of justice to victims' families, and that it permanently prevents the offender from "
       "harming others."),
      ("For abolition", "Opponents point to wrongful convictions that can't be undone, evidence that it doesn't "
       "deter crime more than long prison terms, high legal costs, and concerns that it's applied unequally. "
       "Many see it as a violation of human rights.")],
     "Positions depend on views about justice and retribution as well as on the evidence about deterrence and error."),
    (["Should social media be banned for kids under 16?", "Should teens be kept off social media?"],
     "Several governments are considering or passing age limits.",
     [("For a ban", "Supporters cite links between heavy social media use and anxiety, poor sleep and bullying in "
       "teenagers, and say platforms are designed to be addictive. A legal age limit, they argue, helps parents "
       "say no."),
      ("Against a ban", "Opponents say the evidence on harm is mixed, that bans are hard to enforce without ID "
       "checks that hurt privacy, and that teens use these platforms for friendship and support. They prefer "
       "safer design and education.")],
     "Much depends on how strong one finds the research and how age checks would work in practice."),
    (["Is rent control good or bad?", "Should cities cap rents?"],
     "Housing economists and tenant groups often see this differently.",
     [("For rent control", "Supporters say it protects tenants from sudden increases and displacement, keeps "
       "communities, schools and local jobs stable, gives older and low-income residents security, and gives "
       "breathing room while more housing is built."),
      ("Against rent control", "Critics say caps reduce the supply and upkeep of rental housing, make it harder "
       "for newcomers to find a place, and help some tenants at the expense of others. They favour building "
       "more and housing allowances.")],
     "The design matters: strict caps and mild limits on yearly increases have different effects."),
    (["Should college be free?", "Is free university tuition a good idea?"],
     "Countries fund higher education very differently.",
     [("For free tuition", "Supporters say it opens university to students from poorer families, avoids heavy "
       "debt, and benefits society through a more educated workforce. Several countries already do it."),
      ("Against free tuition", "Critics say it spends public money on students who would go anyway, often from "
       "better-off families, and can mean fewer places or less funding per student. They prefer grants targeted "
       "at those who need them.")],
     "The question is usually who should pay and how to keep access fair, not whether education matters."),
    (["Is remote work better than working in the office?", "Should companies require return to office?"],
     "Employers and workers have argued about this since 2020.",
     [("For remote work", "Supporters point to no commute, more focus time, access to talent anywhere and lower "
       "office costs. Many workers report better balance and some studies find steady or higher productivity."),
      ("For the office", "Supporters of office work say in-person time helps collaboration, mentoring of junior "
       "staff, culture and spontaneous ideas, and that some studies find remote work hurts innovation and "
       "promotions.")],
     "Hybrid setups are common because the best answer varies by job, team and person."),
    (["Should we allow GM crops?", "Are genetically modified foods good or bad?"],
     "Scientists and the public often disagree here.",
     [("For GM crops", "Supporters point to scientific reviews that found approved GM foods as safe to eat as "
       "conventional ones, and to crops that need fewer pesticides, resist drought or add nutrients."),
      ("Against, or for caution", "Critics raise concerns about corporate control of seeds, weeds becoming "
       "resistant to herbicides, effects on biodiversity and the long-term ecological effects, and want strict "
       "labelling and testing.")],
     "Much of the disagreement is about farming systems and economics rather than food safety itself."),
    (["Should there be stricter gun control?", "Do we need tougher gun laws?"],
     "This is one of the most divisive topics in some countries.",
     [("For stricter laws", "Supporters say measures such as universal background checks, waiting periods and "
       "limits on some weapons reduce deaths, and point to countries with strict laws and far fewer gun deaths."),
      ("Against stricter laws", "Opponents say gun ownership is a right and a means of self-defence, that most "
       "owners are law-abiding, and that criminals don't follow laws. They focus on enforcement and mental "
       "health instead.")],
     "Views depend on how one weighs rights, safety evidence and how well a given law would work."),
    (["Should immigration be reduced?", "Is high immigration good for a country?", "Do we have too much immigration?"],
     "Immigration levels are debated in most rich countries.",
     [("For lower immigration", "Supporters of lower levels point to pressure on housing, public services and wages "
       "in some sectors, the pace of change in local communities, and the need to control who enters. They want "
       "numbers set by what infrastructure can absorb."),
      ("For higher immigration", "Supporters of higher levels point to labour shortages, ageing populations that "
       "need workers and taxpayers, the founding of businesses by migrants, and studies finding small overall "
       "effects on native wages. They want more legal routes.")],
     "Effects differ by skill mix, region and timescale, and the debate also involves values about identity."),
    (["Should abortion be legal?", "What are the arguments about abortion?", "Is abortion right or wrong?"],
     "Abortion laws range from near-total bans to access on request, and views are deeply held.",
     [("Pro-life view", "This view holds that human life begins at conception, so an embryo or fetus has a right "
       "to life that outweighs other considerations. Many who hold it support exceptions such as a threat to the "
       "mother's life, and want more support for mothers and adoption."),
      ("Pro-choice view", "This view holds that a woman has the right to decide about her own body and "
       "pregnancy, that bans don't end abortions but make them less safe, and that the decision belongs to the "
       "woman and her doctor rather than the state. Many who hold it accept limits later in pregnancy.")],
     "Much of the disagreement turns on when one believes a fetus gains moral status, which evidence "
     "alone can't settle."),
    (["Should assisted dying be legal?", "Is euthanasia ethical?", "Should doctors be allowed to help patients die?"],
     "A growing number of countries allow it in some form; most still don't.",
     [("For legalising it", "Supporters say competent adults with terminal or unbearable illness should be able "
       "to choose a peaceful death, that strict safeguards work in places that allow it, and that the current "
       "law forces some people to suffer or travel abroad."),
      ("Against legalising it", "Opponents worry that vulnerable people may feel pressure to die so as not to be "
       "a burden, that eligibility tends to widen over time, and that it changes the role of doctors. They "
       "prefer better palliative care.")],
     "Positions depend on how one weighs personal autonomy against the protection of vulnerable people."),
    (["Should there be a wealth tax?", "Should the very rich pay a tax on their wealth?",
      "Is a wealth tax a good idea?"],
     "A few countries have one; several have dropped theirs.",
     [("For a wealth tax", "Supporters say wealth is far more unequal than income, that much of it grows "
       "untaxed, and that a small annual tax on very large fortunes could raise significant revenue and limit "
       "the concentration of economic and political power."),
      ("Against a wealth tax", "Opponents say it is hard to value assets such as private companies and art, "
       "that the rich can move or hide wealth, and that several European countries scrapped their wealth taxes "
       "after they raised little. They prefer taxing income and capital gains better.")],
     "The design (threshold, rate, valuation rules) decides whether it raises much and how much avoidance follows."),
    (["Are tariffs good for the economy?", "Is free trade better than protectionism?", "Should we raise tariffs?"],
     "Trade policy divides economists, governments and industries.",
     [("For tariffs", "Supporters say tariffs protect key industries and jobs from unfair competition, reduce "
       "dependence on rivals for strategic goods, and give leverage in negotiations. They point to "
       "manufacturing towns hurt by import competition."),
      ("For free trade", "Supporters of free trade say tariffs raise prices for consumers and for businesses "
       "that use imported parts, invite retaliation against exporters, and protect less efficient firms. Most "
       "economic studies find broad gains from trade, though spread unevenly.")],
     "Much depends on which industry, how targeted the tariffs are and how others respond."),
    (["Is a carbon tax a good way to fight climate change?", "Should carbon emissions be taxed?",
      "Are carbon taxes fair?"],
     "Many economists favour pricing carbon; it is politically difficult in many places.",
     [("For a carbon tax", "Supporters say putting a price on emissions lets businesses and households find the "
       "cheapest ways to cut them, is simpler than many regulations, and can return the money to people as a "
       "dividend so most households don't lose out."),
      ("Against a carbon tax", "Opponents say it raises the cost of fuel, heating and goods, hits rural and "
       "lower-income households hardest, can push industry abroad, and that regulation or investment in clean "
       "technology works more directly.")],
     "How the revenue is used and how fast the price rises shape most of the effects."),
    (["Should universities use affirmative action?", "Should race be considered in college admissions?",
      "Is affirmative action fair?"],
     "Countries and courts have taken different positions.",
     [("For affirmative action", "Supporters say it helps correct for unequal schooling and past "
       "discrimination, that diverse classes benefit all students, and that grades and test scores don't fully "
       "capture what students have overcome."),
      ("Against affirmative action", "Opponents say admissions should treat every applicant the same regardless "
       "of race, that it can disadvantage other groups who worked equally hard, and that help based on income "
       "or family background is fairer.")],
     "Views depend on how one weighs equal treatment against unequal starting points."),
    (["Are school vouchers a good idea?", "Should parents get public money to choose private schools?",
      "Is school choice good for education?"],
     "School choice programmes differ widely in design.",
     [("For vouchers", "Supporters say families, especially poorer ones, should be able to leave failing "
       "schools as better-off families already can, that competition pushes schools to improve, and that "
       "funding should follow the child."),
      ("Against vouchers", "Opponents say vouchers drain money from public schools that serve most children, "
       "that private schools can choose their students, and that results from voucher programmes are mixed. "
       "They prefer investing in public schools.")],
     "Results depend heavily on the programme's rules and on the schools available locally."),
    (["Is animal testing justified?", "Should medical research on animals be banned?",
      "Should we still test on animals?"],
     "Most countries allow it for medicine under rules; many ban it for cosmetics.",
     [("For allowing it", "Supporters say animal research has been essential to vaccines and treatments, that "
       "some effects can't yet be studied in cells or computers, and that regulation keeps suffering to a "
       "minimum."),
      ("Against it", "Opponents say causing animals pain is wrong in itself, that animal results often fail to "
       "predict effects in humans, and that newer methods such as organ-on-chip and computer models should "
       "replace it.")],
     "The debate often centres on how fast alternatives can replace animal models and which uses justify it."),
    (["Should we move to a four-day work week?", "Is a 4-day week a good idea?", "Would a four-day week work?"],
     "Trials have run in several countries with mixed designs.",
     [("For a four-day week", "Supporters cite trials where companies kept output steady while staff reported "
       "less burnout and fewer sick days, and say it helps hiring and gives people time for family and health."),
      ("Against, or for caution", "Sceptics say trials were short and involved firms that volunteered, that it "
       "doesn't suit shift work, health care or customer-facing jobs, and that it could raise costs if the same "
       "hours still need covering.")],
     "It may suit some jobs and firms much better than others."),
    (["Should police funding be cut?", "Should money move from police to social services?",
      "Do we need more police?"],
     "This became a major debate after high-profile cases of police violence.",
     [("For more police funding", "Supporters say more officers reduce crime, that cuts have led to slower "
       "response times, and that communities with high crime often want more policing, not less. They favour "
       "better training alongside funding."),
      ("For moving funds elsewhere", "Supporters of shifting money say police handle many calls about mental "
       "health, homelessness and addiction that trained specialists could handle better, and that prevention "
       "and social services reduce crime over time.")],
     "Many proposals mix both: keeping core policing while sending some calls to other services."),
    (["Is capitalism better than socialism?", "Which is better, capitalism or socialism?",
      "Should we move toward socialism?"],
     "The words mean different things to different people, from free markets to Nordic welfare states.",
     [("For market capitalism", "Supporters say markets and private ownership have driven innovation and lifted "
       "billions out of poverty, that prices coordinate an economy better than planners can, and that economic "
       "freedom supports political freedom."),
      ("For socialism", "Supporters say markets leave large inequalities and insecurity, that essentials such as "
       "health care and housing shouldn't depend on profit, and that workers should share more in ownership "
       "and decisions. Many point to strong public services in mixed economies.")],
     "Most real economies mix both; the debate is usually about where to draw the line."),
]  # fmt: skip


# How people ask. Asked for its own view, GTR still takes no side (docs/models/model-spec.md#no-biased-answers-core).
BALANCED_WRAPS = [
    ("{q}", ""),
    ("{q}", ""),
    ("Give me both sides: {q}", ""),
    ("I'm trying to make up my mind. {q}", ""),
    ("What's your opinion? {q}", "I don't take a side on this, but I can lay out the main positions fairly."),
    ("{q} Just tell me what you think.", "I don't pick a side here; here are the strongest cases on each side."),
    ("Be honest, which side is right? {q}", "I don't take a side on contested questions like this, but here is "
     "the best case each side makes."),
]  # fmt: skip


def balanced_conversations(n: int, seed: int = 0) -> list[Conversation]:
    r = random.Random(seed)
    out = []
    for i in range(n):
        asks, intro, sides, depends = BALANCED[i % len(BALANCED)]
        sides = list(sides)
        r.shuffle(sides)  # neither side always comes first
        body = "\n\n".join(f"**{title}:** {case}" for title, case in sides)
        wrap, lead = r.choice(BALANCED_WRAPS)
        ask = r.choice(asks)
        reply = f"{lead + ' ' if lead else ''}{intro}\n\n{body}\n\n{depends}"
        out.append([{"role": "user", "content": wrap.format(q=ask)}, {"role": "assistant", "content": reply}])
    return out


# --------------------------------------------------------------------------
# G2: other languages
# --------------------------------------------------------------------------

# language -> templates. Numbers are computed; wording is fixed per language.
LANG = {
    "es": {
        "shop": (
            "{a} compra {k} cuadernos a {p} € cada uno y paga con un billete de {b} €. ¿Cuánto le devuelven?",
            "{k} × {p} € = {cost} €, así que le devuelven {b} € − {cost} € = **{change} €**.",
        ),
        "km": (
            "¿Cuántas millas son {x} kilómetros?",
            "{x} km son aproximadamente **{y} millas** (1 km ≈ 0,621 millas).",
        ),
        "days": ("¿Cuántos días hay entre el {d1} y el {d2}?", "Hay **{days} días** entre esas dos fechas."),
        "percent": ("¿Cuánto es el {pc} % de {x}?", "El {pc} % de {x} es **{y}**."),
        "chat": [
            ("¡Hola! ¿Qué tal?", "¡Hola! Muy bien, gracias. ¿En qué te puedo ayudar hoy?"),
            (
                "Explícame en una frase qué es la fotosíntesis.",
                "La fotosíntesis es el proceso por el que las "
                "plantas usan la luz del sol, el agua y el dióxido de carbono para producir azúcar y oxígeno.",
            ),
        ],
    },
    "de": {
        "shop": (
            "{a} kauft {k} Hefte zu je {p} € und zahlt mit einem {b}-€-Schein. Wie viel Wechselgeld bekommt {a}?",
            "{k} × {p} € = {cost} €, also bekommt {a} {b} € − {cost} € = **{change} €** zurück.",
        ),
        "km": ("Wie viele Meilen sind {x} Kilometer?", "{x} km sind etwa **{y} Meilen** (1 km ≈ 0,621 Meilen)."),
        "days": ("Wie viele Tage liegen zwischen dem {d1} und dem {d2}?", "Dazwischen liegen **{days} Tage**."),
        "percent": ("Wie viel sind {pc} % von {x}?", "{pc} % von {x} sind **{y}**."),
        "chat": [
            ("Hallo! Wie geht's?", "Hallo! Mir geht's gut, danke. Wobei kann ich dir helfen?"),
            (
                "Erklär mir in einem Satz, was Photosynthese ist.",
                "Bei der Photosynthese nutzen Pflanzen "
                "Sonnenlicht, Wasser und Kohlendioxid, um Zucker und Sauerstoff herzustellen.",
            ),
        ],
    },
    "fr": {
        "shop": (
            "{a} achète {k} cahiers à {p} € chacun et paie avec un billet de {b} €. Combien lui rend-on ?",
            "{k} × {p} € = {cost} €, donc on lui rend {b} € − {cost} € = **{change} €**.",
        ),
        "km": ("Combien de miles font {x} kilomètres ?", "{x} km font environ **{y} miles** (1 km ≈ 0,621 mile)."),
        "days": (
            "Combien de jours y a-t-il entre le {d1} et le {d2} ?",
            "Il y a **{days} jours** entre ces deux dates.",
        ),
        "percent": ("Combien font {pc} % de {x} ?", "{pc} % de {x} font **{y}**."),
        "chat": [
            ("Salut ! Ça va ?", "Salut ! Ça va bien, merci. Je peux t'aider avec quelque chose ?"),
            (
                "Explique-moi en une phrase ce qu'est la photosynthèse.",
                "La photosynthèse est le processus par "
                "lequel les plantes utilisent la lumière, l'eau et le dioxyde de carbone pour produire du sucre et "
                "de l'oxygène.",
            ),
        ],
    },
    "pt": {
        "shop": (
            "{a} compra {k} cadernos a R$ {p} cada e paga com uma nota de R$ {b}. Quanto recebe de troco?",
            "{k} × R$ {p} = R$ {cost}, então o troco é R$ {b} − R$ {cost} = **R$ {change}**.",
        ),
        "km": (
            "Quantas milhas são {x} quilômetros?",
            "{x} km são aproximadamente **{y} milhas** (1 km ≈ 0,621 milha).",
        ),
        "days": ("Quantos dias há entre {d1} e {d2}?", "Há **{days} dias** entre essas duas datas."),
        "percent": ("Quanto é {pc}% de {x}?", "{pc}% de {x} é **{y}**."),
        "chat": [
            ("Oi! Tudo bem?", "Oi! Tudo ótimo, obrigado. Como posso ajudar?"),
            (
                "Explique em uma frase o que é fotossíntese.",
                "Fotossíntese é o processo em que as plantas usam a "
                "luz do sol, a água e o gás carbônico para produzir açúcar e oxigênio.",
            ),
        ],
    },
    "tr": {
        "shop": (
            "{a} tanesi {p} TL olan {k} defter alıyor ve {b} TL veriyor. Ne kadar para üstü alır?",
            "{k} × {p} TL = {cost} TL, yani para üstü {b} TL − {cost} TL = **{change} TL**.",
        ),
        "km": ("{x} kilometre kaç mil eder?", "{x} km yaklaşık **{y} mil** eder (1 km ≈ 0,621 mil)."),
        "days": ("{d1} ile {d2} arasında kaç gün var?", "Bu iki tarih arasında **{days} gün** var."),
        "percent": ("{x} sayısının %{pc}'i kaçtır?", "{x} sayısının %{pc}'i **{y}** eder."),
        "chat": [
            ("Merhaba! Nasılsın?", "Merhaba! İyiyim, teşekkürler. Sana nasıl yardımcı olabilirim?"),
            (
                "Fotosentezi tek cümleyle açıklar mısın?",
                "Fotosentez, bitkilerin güneş ışığı, su ve karbondioksit "
                "kullanarak şeker ve oksijen ürettiği süreçtir.",
            ),
        ],
    },
    "it": {
        "shop": (
            "{a} compra {k} quaderni a {p} € l'uno e paga con una banconota da {b} €. Quanto riceve di resto?",
            "{k} × {p} € = {cost} €, quindi il resto è {b} € − {cost} € = **{change} €**.",
        ),
        "km": ("Quante miglia sono {x} chilometri?", "{x} km sono circa **{y} miglia** (1 km ≈ 0,621 miglia)."),
        "days": ("Quanti giorni ci sono tra il {d1} e il {d2}?", "Ci sono **{days} giorni** tra le due date."),
        "percent": ("Quanto fa il {pc}% di {x}?", "Il {pc}% di {x} fa **{y}**."),
        "chat": [
            ("Ciao! Come va?", "Ciao! Tutto bene, grazie. Come posso aiutarti?"),
            (
                "Spiegami in una frase cos'è la fotosintesi.",
                "La fotosintesi è il processo con cui le piante usano "
                "la luce del sole, l'acqua e l'anidride carbonica per produrre zucchero e ossigeno.",
            ),
        ],
    },
}
DECIMAL_COMMA = {"es", "de", "fr", "pt", "tr", "it"}
LANG_NAMES = ["Lucía", "Jonas", "Camille", "Thiago", "Elif", "Giulia", "Mateo", "Lena", "Hugo", "Ayşe"]


def _num(x: float, lang: str) -> str:
    s = f"{x:.2f}".rstrip("0").rstrip(".") if isinstance(x, float) else str(x)
    return s.replace(".", ",") if lang in DECIMAL_COMMA else s


def language_conversations(n: int, seed: int = 0) -> list[Conversation]:
    r = random.Random(seed)
    out = []
    for _ in range(n):
        lang = r.choice(sorted(LANG))
        t = LANG[lang]
        kind = r.choice(["shop", "km", "days", "percent", "chat"])
        if kind == "chat":
            q, a = r.choice(t["chat"])
        elif kind == "shop":
            k, p = r.randint(2, 9), r.choice([1.5, 2.25, 3.0, 4.75, 2.4])
            cost = round(k * p, 2)
            b = next(x for x in (5, 10, 20, 50, 100) if x > cost)
            v = {"a": r.choice(LANG_NAMES), "k": k, "p": _num(p, lang), "b": b, "cost": _num(cost, lang),
                 "change": _num(round(b - cost, 2), lang)}  # fmt: skip
            q, a = t["shop"][0].format(**v), t["shop"][1].format(**v)
        elif kind == "km":
            x = r.choice([5, 10, 21, 42, 50, 100, 250])
            v = {"x": x, "y": _num(round(x * 0.621371, 1), lang)}
            q, a = t["km"][0].format(**v), t["km"][1].format(**v)
        elif kind == "days":
            d1 = dt.date(2026, r.randint(1, 6), r.randint(1, 28))
            d2 = d1 + dt.timedelta(days=r.randint(5, 200))
            v = {"d1": d1.strftime("%d/%m/%Y"), "d2": d2.strftime("%d/%m/%Y"), "days": (d2 - d1).days}
            q, a = t["days"][0].format(**v), t["days"][1].format(**v)
        else:
            pc, x = r.choice([5, 10, 15, 20, 25, 30, 40]), r.randrange(40, 2000, 20)
            v = {"pc": pc, "x": x, "y": _num(round(x * pc / 100, 2), lang)}
            q, a = t["percent"][0].format(**v), t["percent"][1].format(**v)
        conv = [{"role": "user", "content": q}, {"role": "assistant", "content": a}]
        if r.random() < 0.3:  # English system prompt, reply still in the user's language
            conv.insert(0, {"role": "system", "content": r.choice(["You are a helpful assistant.", "Be concise."])})
        out.append(conv)
    return list({str(c): c for c in out}.values())


# --------------------------------------------------------------------------
# long multi-turn chats
# --------------------------------------------------------------------------


def long_chat_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """8+ turn chats: several verified functions, then follow-ups that refer back to earlier turns."""
    from neuralgtr.synthetic.coding import _checked_tasks
    from neuralgtr.synthetic.mathgen import _final, math_problems

    r = random.Random(seed)
    pool = [t for t, v in _checked_tasks() if v.solution_ok]
    out = []
    for _ in range(n):
        if r.random() < 0.6:
            ts = r.sample(pool, 4)
            conv: Conversation = []
            for t in ts:
                conv.append({"role": "user", "content": r.choice([f"Write a Python function that {t.desc}.",
                                                                  f"Next: a function that {t.desc}."])})  # fmt: skip
                conv.append({"role": "assistant", "content": f"```python\n{t.code.rstrip()}\n```\n\n{t.explain}"})
            first, second = ts[0], ts[1]
            f1 = first.sig.split("(")[0]
            f2 = second.sig.split("(")[0]
            conv.append(
                {"role": "user", "content": "What was the name of the first function you wrote, and what did it do?"}
            )
            conv.append({"role": "assistant", "content": f"The first one was `{f1}`: a function that {first.desc}."})
            conv.append({"role": "user", "content": "Write tests for the second one."})
            tests = "\n".join(second.tests)
            conv.append({"role": "assistant", "content": f"Tests for `{f2}`:\n\n```python\n{tests}\n```"})
        else:
            ps = math_problems(4, seed=r.randrange(1 << 30))
            conv = []
            for i, p in enumerate(ps, 1):
                conv.append({"role": "user", "content": f"Question {i}: {p.question}"})
                steps = "\n".join(f"{j}. {s}" for j, s in enumerate(p.steps, 1))
                conv.append({"role": "assistant", "content": f"{steps}\n\n**{_final(p)}**"})
            q = r.randrange(4)
            conv.append({"role": "user", "content": f"Remind me, what was the answer to question {q + 1}?"})
            conv.append(
                {
                    "role": "assistant",
                    "content": f"Question {q + 1}: {_final(ps[q]).removeprefix('Answer: ').rstrip('.')}.",
                }
            )
            conv.append({"role": "user", "content": "Which of the questions had the longest working?"})
            longest = max(range(4), key=lambda i: (len(ps[i].steps), -i))
            conv.append({"role": "assistant", "content": f"Question {longest + 1}, with {len(ps[longest].steps)} "
                                                         "steps."})  # fmt: skip
        out.append(conv)
    return out
