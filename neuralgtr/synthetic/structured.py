"""Structured output and long documents (v8 plan A6, A7).

**Structured output** (``structured_conversations``): JSON to a given schema, YAML, CSV,
Markdown tables, regular expressions and exact formats ("one line", "only the code"). Facts come
from a generated record, so the target is known; JSON and YAML targets are parsed back and
compared with the record, and every regex is run against examples that must and must not match.

**Long documents** (``document_conversations``): questions over long attachments as the app
sends them (``<attachment name="...">`` blocks before the message, ``lib/chat/attachments.ts``):
handbooks, meeting notes, contracts and reports of 3,000-8,000 characters, built from sections
with known facts. The answers find the right section (and say which), quote it exactly, extract
several facts, compare two documents or summarise each section, and say when the document
doesn't cover something.
"""

from __future__ import annotations

import csv
import io
import json
import random
import re

Conversation = list[dict[str, str]]

FIRST = ["Ana", "Ben", "Chidi", "Dana", "Elif", "Farid", "Grace", "Hiro", "Ines", "Jamal", "Kira", "Luca", "Maya",
         "Nils", "Olu", "Priya", "Rosa", "Sven", "Tara", "Umar"]  # fmt: skip
LAST = ["Okafor", "Lindqvist", "Moreau", "Tanaka", "Silva", "Novak", "Haddad", "Kowalski", "Reyes", "Achterberg"]
CITIES = ["Lisbon", "Toronto", "Seoul", "Lyon", "Denver", "Cape Town", "Kraków", "Melbourne", "Pune", "Accra"]
ROLES = ["data analyst", "nurse", "product designer", "civil engineer", "teacher", "backend developer", "chef"]


def _person(r: random.Random) -> dict:
    return {
        "name": f"{r.choice(FIRST)} {r.choice(LAST)}",
        "age": r.randint(21, 67),
        "city": r.choice(CITIES),
        "role": r.choice(ROLES),
        "years": r.randint(1, 25),
        "email": None,
        "skills": r.sample(
            [
                "SQL",
                "Python",
                "Excel",
                "Figma",
                "first aid",
                "public speaking",
                "Spanish",
                "budgeting",
                "AutoCAD",
                "baking",
            ],
            r.randint(2, 4),
        ),  # fmt: skip
    }


def _bio(p: dict, r: random.Random) -> str:
    skills = ", ".join(p["skills"][:-1]) + f" and {p['skills'][-1]}"
    return r.choice(
        [
            f"{p['name']} is a {p['age']}-year-old {p['role']} based in {p['city']}, with {p['years']} years of "
            f"experience. They're good at {skills}.",
            f"Meet {p['name']} ({p['age']}), who has worked as a {p['role']} for {p['years']} years. "
            f"Lives in {p['city']}. Skills: {skills}.",
        ]
    )


def _json_row(r: random.Random) -> Conversation:
    p = _person(r)
    schema = {"name": "string", "age": "integer", "city": "string", "role": "string",
              "years_experience": "integer", "skills": "array of strings", "email": "string or null"}  # fmt: skip
    ask = r.choice(
        [
            f"Extract this into JSON matching the schema. Reply with only the JSON.\n\nSchema: {json.dumps(schema)}"
            f"\n\nText: {_bio(p, r)}",
            f"{_bio(p, r)}\n\nTurn that into a JSON object with keys {', '.join(schema)}. Use null for anything "
            "not mentioned. JSON only, no explanation.",
        ]
    )
    obj = {"name": p["name"], "age": p["age"], "city": p["city"], "role": p["role"],
           "years_experience": p["years"], "skills": p["skills"], "email": None}  # fmt: skip
    target = json.dumps(obj, indent=2, ensure_ascii=False)
    assert json.loads(target) == obj
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": f"```json\n{target}\n```"}]


def _yaml_row(r: random.Random) -> Conversation:
    p = _person(r)
    ask = f"{_bio(p, r)}\n\nWrite this as YAML with keys name, age, city, role, years and skills (a list)."
    skills = "\n".join(f"  - {s}" for s in p["skills"])
    target = (
        f"name: {p['name']}\nage: {p['age']}\ncity: {p['city']}\nrole: {p['role']}\nyears: {p['years']}\n"
        f"skills:\n{skills}"
    )
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": f"```yaml\n{target}\n```"}]


def _csv_row(r: random.Random) -> Conversation:
    people = [_person(r) for _ in range(r.randint(3, 6))]
    text = " ".join(f"{p['name']} is {p['age']} and lives in {p['city']}." for p in people)
    ask = r.choice([f"Make a CSV with columns name,age,city from this: {text}",
                    f"{text}\n\nAs CSV please (header: name, age, city). Only the CSV."])  # fmt: skip
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["name", "age", "city"])
    for p in people:
        w.writerow([p["name"], p["age"], p["city"]])
    return [
        {"role": "user", "content": ask},
        {"role": "assistant", "content": f"```csv\n{buf.getvalue().strip()}\n```"},
    ]


def _table_row(r: random.Random) -> Conversation:
    people = [_person(r) for _ in range(r.randint(3, 5))]
    text = "\n".join(f"- {_bio(p, r)}" for p in people)
    ask = (
        f"{text}\n\nPut these people in a Markdown table: name, role, city, years of experience. Sort by years, "
        "most first."
    )
    rows = sorted(people, key=lambda p: -p["years"])
    table = "| Name | Role | City | Years |\n| --- | --- | --- | ---: |\n" + "\n".join(
        f"| {p['name']} | {p['role']} | {p['city']} | {p['years']} |" for p in rows
    )
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": table}]


# (description, pattern, must match, must not match, explanation)
REGEXES = [
    ("a UK-style postcode such as SW1A 1AA or M1 1AE", r"^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$",
     ["SW1A 1AA", "M1 1AE", "B33 8TH"], ["SW1A1AA", "12345", "m1 1ae"],
     "one or two letters, a digit, an optional letter or digit, a space, then a digit and two letters"),
    ("a date in YYYY-MM-DD format", r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$",
     ["2026-11-25", "1999-01-01"], ["2026-13-01", "26-11-25", "2026-1-5"],
     "four digits, a month from 01 to 12 and a day from 01 to 31 (it doesn't check month lengths)"),
    ("a hex colour like #1a2B3c or #fff", r"^#(?:[0-9a-fA-F]{3}){1,2}$",
     ["#fff", "#1a2B3c"], ["fff", "#ffff", "#12345g"],
     "a # followed by exactly three or six hex digits"),
    ("a 24-hour time like 09:30 or 23:59", r"^([01]\d|2[0-3]):[0-5]\d$",
     ["09:30", "23:59", "00:00"], ["24:00", "9:30", "12:60"],
     "hours 00-23, a colon, minutes 00-59"),
    ("a US phone number like (555) 123-4567", r"^\(\d{3}\) \d{3}-\d{4}$",
     ["(555) 123-4567"], ["555-123-4567", "(555)123-4567"],
     "three digits in brackets, a space, three digits, a hyphen and four digits"),
    ("a simple email address", r"^[\w.+-]+@[\w-]+(\.[\w-]+)+$",
     ["ana@example.com", "j.doe+news@mail.co.uk"], ["ana@", "@example.com", "ana example.com"],
     "a name, an @, then a domain with at least one dot (good enough for forms, not the full standard)"),
    ("a semantic version like 1.4.2", r"^\d+\.\d+\.\d+$", ["1.4.2", "10.0.11"], ["1.4", "v1.4.2", "1.4.2.0"],
     "three dot-separated numbers"),
    ("only whole words 'cat' (not 'catalog')", r"\bcat\b", ["the cat sat", "cat"], ["catalog", "concat"],
     "`\\b` marks word boundaries so 'cat' inside another word doesn't match"),
]  # fmt: skip


def _regex_row(r: random.Random) -> Conversation:
    desc, pat, yes, no, why = r.choice(REGEXES)
    rx = re.compile(pat)
    assert all(rx.search(s) for s in yes) and not any(rx.search(s) for s in no)
    ask = r.choice(
        [f"Give me a regex for {desc}.", f"regex that matches {desc}?", f"I need a regular expression for {desc}."]
    )
    examples = ", ".join(f"`{s}`" for s in yes)
    non = ", ".join(f"`{s}`" for s in no)
    reply = f"```regex\n{pat}\n```\n\nIt matches {why}.\n\n- Matches: {examples}\n- Doesn't match: {non}"
    return [{"role": "user", "content": ask}, {"role": "assistant", "content": reply}]


def _exact_row(r: random.Random) -> Conversation:
    from neuralgtr.synthetic.coding import all_py_tasks

    kind = r.choice(["one_line", "code_only", "number_only", "yes_no"])
    if kind == "code_only":
        t = r.choice(all_py_tasks())
        return [{"role": "user", "content": f"Python function that {t.desc}. Only the code, no explanation."},
                {"role": "assistant", "content": f"```python\n{t.code.rstrip()}\n```"}]  # fmt: skip
    if kind == "number_only":
        a, b = r.randint(12, 999), r.randint(12, 999)
        op = r.choice(["+", "*", "-"])
        v = eval(f"{a}{op}{b}")  # noqa: S307 -- two generated ints
        return [{"role": "user", "content": f"{a} {op} {b} = ? Answer with the number only."},
                {"role": "assistant", "content": str(v)}]  # fmt: skip
    if kind == "yes_no":
        n = r.randint(2, 500)
        prime = n > 1 and all(n % d for d in range(2, int(n**0.5) + 1))
        return [{"role": "user", "content": f"Is {n} a prime number? Answer yes or no."},
                {"role": "assistant", "content": "Yes" if prime else "No"}]  # fmt: skip
    p = _person(r)
    return [{"role": "user", "content": f"{_bio(p, r)}\n\nSummarise this in one line."},
            {"role": "assistant", "content": f"{p['name']}, {p['age']}, is a {p['role']} in {p['city']} with "
                                             f"{p['years']} years' experience."}]  # fmt: skip


STRUCTURED = {"json": (_json_row, 0.3), "yaml": (_yaml_row, 0.1), "csv": (_csv_row, 0.12), "table": (_table_row, 0.13),
              "regex": (_regex_row, 0.1), "exact": (_exact_row, 0.25)}  # fmt: skip


def structured_conversations(n: int, seed: int = 0) -> list[Conversation]:
    r = random.Random(seed)
    out = []
    for _kind, (make, share) in STRUCTURED.items():
        out += [make(r) for _ in range(round(n * share))]
    unique = list({str(c): c for c in out}.values())
    r.shuffle(unique)
    return unique[:n]


# --------------------------------------------------------------------------
# long documents
# --------------------------------------------------------------------------


_EXTRA_SECTIONS = [
    ("8. Equipment and security", "Laptops are encrypted and must be locked when unattended. Use the password "
     "manager for every work account and turn on two-factor sign-in. Report a lost or stolen device to IT within "
     "24 hours. Personal devices may be used for email and chat only if they have a screen lock and current "
     "updates. Do not install software that IT has not approved on work laptops; requests go through the IT "
     "portal and are usually answered within two working days."),
    ("9. Travel", "Book work travel through the travel portal at least ten days ahead where possible. Economy class "
     "is standard; business class needs director approval for flights over eight hours. Hotels should be within the "
     "city limits listed on the portal. Keep boarding passes and hotel invoices: they are needed for the claim. "
     "Travel insurance is provided for all approved trips."),
    ("10. Learning and development", "Each employee has a yearly learning budget for courses, books and conferences, "
     "agreed with their manager at the start of the year. Unused budget does not carry over. Time spent on approved "
     "training counts as working time. Internal workshops are listed on the intranet every month."),
    ("11. Performance reviews", "Reviews happen twice a year, in spring and autumn. They cover goals, feedback from "
     "colleagues and a development plan. Pay reviews follow the autumn review. Disagreements with a review can be "
     "raised with HR within 30 days."),
]  # fmt: skip


def _handbook(r: random.Random) -> tuple[str, str, list[tuple[str, str]], dict]:
    company = r.choice(["Northwind", "Brightpath", "Kestrel", "Oakfield", "Lumen", "Harbor"])
    company += " " + r.choice(["Labs", "Group", "Studio", "Health"])
    f = {
        "leave": r.choice([20, 22, 25, 28, 30]),
        "carry": r.choice([3, 5, 10]),
        "remote": r.choice([2, 3, 4]),
        "notice": r.choice([2, 4, 6, 8]),
        "probation": r.choice([3, 6]),
        "expense": r.choice([50, 75, 100, 150]),
        "sick": r.choice([3, 5]),
        "parental": r.choice([12, 16, 20, 26]),
        "core": r.choice(["10:00-15:00", "10:00-16:00", "11:00-15:00"]),
    }
    secs = [
        ("1. Working hours", f"Core hours are {f['core']} local time, Monday to Friday. Outside core hours, staff "
         "plan their own time with their manager. Overtime must be agreed in advance and is paid or taken as time off "
         "in lieu within three months."),
        ("2. Remote work", f"Staff may work remotely up to {f['remote']} days a week. Working from another country for "
         "more than 30 days in a year needs HR approval because of tax rules. Equipment for home working is provided "
         "on request."),
        ("3. Annual leave", f"Full-time staff get {f['leave']} days of paid annual leave a year, plus public holidays. "
         f"Up to {f['carry']} unused days can be carried into the next year and must be used by 31 March. Leave "
         "requests of more than five days need two weeks' notice."),
        ("4. Sick leave", f"Tell your manager before your start time on the first day of absence. A self-certification "
         f"form covers the first {f['sick']} days; after that a doctor's note is needed."),
        ("5. Parental leave", f"Every parent gets {f['parental']} weeks of fully paid parental leave, which can be "
         "taken in up to three blocks within the child's first year. It applies equally to birth, adoption and "
         "surrogacy."),
        ("6. Expenses", f"Expenses under ${f['expense']} need a receipt only; larger ones also need a manager's "
         "approval before purchase. Claims must be filed within 60 days. Alcohol is not reimbursed."),
        ("7. Probation and notice", f"New staff have a {f['probation']}-month probation period with a one-week "
         f"notice period. After probation, the notice period is {f['notice']} weeks on both sides."),
        *_EXTRA_SECTIONS,
        ("12. Conduct", "Treat colleagues and customers with respect. Report concerns to your manager, HR, or the "
         "confidential line; reports are investigated without retaliation."),
    ]  # fmt: skip
    return f"{company.lower().replace(' ', '-')}-handbook.md", f"# {company} staff handbook", secs, f


def _doc_text(title: str, secs: list[tuple[str, str]], r: random.Random) -> str:
    filler = [
        "This section was last reviewed by the People team. Where local law gives more, local law applies.",
        "Questions about this section go to your manager first, then HR.",
        "Examples in this section are illustrations, not exhaustive rules.",
    ]
    parts = [title, "", "Version 3.2. This handbook applies to all employees unless a contract says otherwise.", ""]
    for head, body in secs:
        parts += [f"## {head}", "", body, "", r.choice(filler), ""]
    return "\n".join(parts).strip()


def _handbook_rows(r: random.Random) -> Conversation:
    name, title, secs, f = _handbook(r)
    doc = _doc_text(title, secs, r)
    ask, reply = r.choice(
        [
            ("How many days of annual leave do I get, and can I carry any over?",
             f"You get **{f['leave']} days** of paid annual leave a year, plus public holidays. You can carry up to "
             f"**{f['carry']} unused days** into the next year, but they must be used by 31 March (section 3, "
             "Annual leave)."),
            ("Can I work from home every day?",
             f"No. The handbook allows remote work up to **{f['remote']} days a week** (section 2, Remote work). "
             "Working from another country for more than 30 days a year also needs HR approval."),
            ("What's my notice period if I quit?",
             f"After probation it's **{f['notice']} weeks** (section 7). During the {f['probation']}-month "
             "probation period it's one week."),
            ("Quote exactly what it says about expenses.",
             f"Section 6, Expenses:\n\n> {secs[5][1]}"),
            ("Can I fly business class to a conference?",
             "Only on flights over eight hours, and only with a director's approval; economy is the standard "
             "(section 9, Travel). Book through the travel portal at least ten days ahead where you can."),
            ("Do I need a doctor's note if I'm off sick for a week?",
             f"Yes. A self-certification form covers only the first {f['sick']} days; after that you need a doctor's "
             "note (section 4, Sick leave). Tell your manager before your start time on the first day."),
            ("Does it say anything about a pension or retirement plan?",
             "No. The handbook covers working hours, remote work, leave, expenses, probation and notice, equipment "
             "and security, travel, learning, performance reviews and conduct, but nothing about pensions or "
             "retirement plans. Your contract or HR "
             "would have that."),
            ("Summarise each section in one line.",
             "\n".join([
                 f"1. **Working hours:** core hours {f['core']}, Monday to Friday; overtime agreed in advance.",
                 f"2. **Remote work:** up to {f['remote']} days a week; over 30 days abroad needs HR approval.",
                 f"3. **Annual leave:** {f['leave']} days plus public holidays; carry over up to {f['carry']} days.",
                 f"4. **Sick leave:** self-certify the first {f['sick']} days, then a doctor's note.",
                 f"5. **Parental leave:** {f['parental']} weeks fully paid, in up to three blocks in the first year.",
                 f"6. **Expenses:** receipts for everything; manager approval above ${f['expense']}; claim within "
                 "60 days.",
                 f"7. **Probation and notice:** {f['probation']}-month probation (one week's notice), then "
                 f"{f['notice']} weeks.",
                 "8. **Equipment and security:** encrypted, locked laptops; password manager and two-factor sign-in; "
                 "report lost devices within 24 hours.",
                 "9. **Travel:** book through the portal ten days ahead; economy standard, business class for 8+ hour "
                 "flights with director approval.",
                 "10. **Learning and development:** a yearly learning budget agreed with your manager; it doesn't "
                 "carry over.",
                 "11. **Performance reviews:** twice a year; pay reviews follow the autumn one.",
                 "12. **Conduct:** respect for everyone; concerns can be reported without retaliation.",
             ])),
            ("How long is parental leave and is it paid?",
             f"**{f['parental']} weeks, fully paid**, for every parent, whether by birth, adoption or surrogacy. It "
             "can be split into up to three blocks within the child's first year (section 5)."),
        ]
    )  # fmt: skip
    return [{"role": "user", "content": f'<attachment name="{name}">\n{doc}\n</attachment>\n\n{ask}'},
            {"role": "assistant", "content": reply}]  # fmt: skip


def _minutes(r: random.Random) -> tuple[str, str, dict]:
    people = r.sample(FIRST, 5)
    f = {
        "date": f"{r.randint(3, 27)} {r.choice(['March', 'June', 'September', 'November'])} 2026",
        "budget": r.randrange(20, 200) * 1000,
        "launch": r.choice(["15 January", "1 February", "3 March", "20 April"]),
        "owner_a": people[1],
        "owner_b": people[2],
        "owner_c": people[3],
        "chair": people[0],
        "absent": people[4],
        "vendor": r.choice(["Brightline", "Quarry Systems", "Tessel", "Mapleworks"]),
    }
    text = "\n".join(
        [
            f"Project Atlas: steering meeting, {f['date']}",
            f"Present: {', '.join(people[:4])}. Apologies: {f['absent']}. Chair: {f['chair']}.",
            "",
            "1. Status",
            "The beta has been with 40 pilot users for three weeks. Feedback is mostly positive; the main complaints "
            "are slow search and confusing export settings. Crash rate is below the target.",
            "",
            "2. Budget",
            f"The group approved an extra ${f['budget']:,} for the second half of the year, mainly for search "
            f"infrastructure. {f['owner_c']} asked for a monthly spending report; agreed.",
            "",
            "3. Vendor",
            f"After comparing three offers, the group chose {f['vendor']} for hosting. Contract signature is "
            "expected next week, pending legal review.",
            "",
            "4. Launch date",
            f"The public launch moves to {f['launch']} to leave time for the search fixes. Marketing will be told "
            "this week.",
            "",
            "Actions",
            f"- {f['owner_a']}: fix search speed before the next meeting.",
            f"- {f['owner_b']}: simplify the export settings and test them with five pilot users.",
            f"- {f['owner_c']}: set up the monthly spending report.",
            f"- {f['chair']}: tell marketing about the new launch date.",
            "",
            "Next meeting in two weeks, same time.",
        ]
    )
    return "atlas-steering-minutes.txt", text, f


def _minutes_rows(r: random.Random) -> Conversation:
    name, doc, f = _minutes(r)
    ask, reply = r.choice(
        [
            ("What are my action items? I'm " + f["owner_b"] + ".",
             f"{f['owner_b']}, you have one: **simplify the export settings and test them with five pilot users**."),
            ("What was decided?",
             f"Three decisions:\n\n1. **Budget:** an extra ${f['budget']:,} for the second half of the year, mainly "
             "for search infrastructure, with a monthly spending report.\n"
             f"2. **Vendor:** {f['vendor']} for hosting, with the contract expected next week after legal review.\n"
             f"3. **Launch:** moved to {f['launch']} to leave time for the search fixes."),
            ("Who missed the meeting?", f"{f['absent']} sent apologies; {f['chair']} chaired."),
            ("Turn the action items into a table with owner and task.",
             "| Owner | Task |\n| --- | --- |\n"
             f"| {f['owner_a']} | Fix search speed before the next meeting |\n"
             f"| {f['owner_b']} | Simplify the export settings and test them with five pilot users |\n"
             f"| {f['owner_c']} | Set up the monthly spending report |\n"
             f"| {f['chair']} | Tell marketing about the new launch date |"),
            ("Is the hosting contract signed?",
             f"Not yet. {f['vendor']} was chosen, but the signature is expected next week, pending legal review."),
            ("When is the launch and why did it change?",
             f"The public launch is now **{f['launch']}**. It moved to leave time for the search fixes, since slow "
             "search was the main complaint from pilot users."),
        ]
    )  # fmt: skip
    return [{"role": "user", "content": f'<attachment name="{name}">\n{doc}\n</attachment>\n\n{ask}'},
            {"role": "assistant", "content": reply}]  # fmt: skip


def _compare_rows(r: random.Random) -> Conversation:
    """Two versions of a plan; the answer lists what changed."""
    a = {"price": r.choice([9, 12, 15]), "users": r.choice([3, 5]), "storage": r.choice([50, 100]), "support": "email"}
    b = dict(a)
    changes = r.sample(["price", "users", "storage", "support"], r.randint(1, 3))
    for k in changes:
        b[k] = {"price": a["price"] + r.choice([2, 3, 5]), "users": a["users"] + 2, "storage": a["storage"] * 2,
                "support": "email and chat"}[k]  # fmt: skip

    def doc(v: dict, year: int) -> str:
        return (
            f"Team plan terms ({year})\n\nPrice: ${v['price']} per user per month, billed yearly.\n"
            f"Included users: up to {v['users']}.\nStorage: {v['storage']} GB per team.\n"
            f"Support: {v['support']}, replies within one business day.\n"
            "Cancellation: any time; the plan runs to the end of the paid period."
        )

    label = {"price": "Price", "users": "Included users", "storage": "Storage", "support": "Support"}
    unit = {"price": lambda x: f"${x} per user per month", "users": lambda x: f"up to {x}",
            "storage": lambda x: f"{x} GB", "support": lambda x: x}  # fmt: skip
    lines = [f"- **{label[k]}:** {unit[k](a[k])} → {unit[k](b[k])}" for k in ["price", "users", "storage", "support"]
             if k in changes]  # fmt: skip
    same = [label[k].lower() for k in ["price", "users", "storage", "support"] if k not in changes]
    reply = "What changed from 2026 to 2027:\n\n" + "\n".join(lines)
    reply += "\n\nUnchanged: " + (", ".join(same) + ", and " if same else "") + "the cancellation terms."
    msg = (
        f'<attachment name="terms-2026.txt">\n{doc(a, 2026)}\n</attachment>\n\n'
        f'<attachment name="terms-2027.txt">\n{doc(b, 2027)}\n</attachment>\n\n'
        + r.choice(["What changed between these two versions?", "Compare the two terms documents."])
    )
    return [{"role": "user", "content": msg}, {"role": "assistant", "content": reply}]


def document_conversations(n: int, seed: int = 0) -> list[Conversation]:
    r = random.Random(seed)
    makers = [(_handbook_rows, 0.6), (_minutes_rows, 0.25), (_compare_rows, 0.15)]
    out = []
    for make, share in makers:
        out += [make(r) for _ in range(round(n * share))]
    unique = list({str(c): c for c in out}.values())
    r.shuffle(unique)
    return unique[:n]
