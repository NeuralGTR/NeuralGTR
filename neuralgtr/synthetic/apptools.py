"""Chat rows for the app's own tools: web search, memory, computer access (v8), pictures and videos (v9).

The chat offers these tools to any model with standard OpenAI tool calling (docs/product/web.md#tools).
gtr-1-9b-ft-chat was never trained on them: asked "what's my IP" with computer access on, it said it
couldn't, or called ``run_terminal`` with broken arguments. These rows teach when to call each tool,
with what arguments, and how to answer from the result:

- the tool specs and system-prompt lines are the app's own (``chatToolSpecs`` / ``chatToolsPrompt`` in
  web/src/lib/tools/chat-tools.ts, through the Node bridge), so a schema or prompt change in the app
  reaches the next export by itself;
- the tool results use the app's exact formats (desktop/src/code/computer.ts and extras.ts, the web
  route's ``searchTool`` / ``fetchTool``, lib/tools/memory-tools.ts). File and folder calls really run
  in a temp home folder shown as ``/Users/<name>``; command output and web pages are templated
  fictional data (documentation IP ranges, ``.example`` sites, made-up places, products and people), so
  no row states a real-world fact the model could learn wrongly;
- some rows offer the tools and answer without them (a question the model can answer itself), and
  some show a call the user declines in the dialog.

Every scenario is built from parts (users, files, places, products, facts, phrasings), so each can fill
its share of ``n`` with unique rows; ``SCENARIOS`` holds the shares.

``take_screenshot`` is offered as the app offers it but never called: its result is an image, and
the export is text only. For the same reason the screen-control tools (``screen_*``,
docs/product/code.md#screen-control) are trained only where no picture comes back: offered and
left alone when another tool does the job (a command goes to ``run_terminal``), and a first
``screen_screenshot`` that the user declines or that a password manager in front stops, answered from
the app's exact refusal (desktop/src/code/screen-rules.ts, screen.ts).
"""

from __future__ import annotations

import json
import random
import shutil
import tempfile
from datetime import date, timedelta
from functools import cache
from pathlib import Path

from neuralgtr.synthetic import app_prompts, codeagent
from neuralgtr.synthetic.codeagent import MEDIA_PROVIDERS, number_lines
from neuralgtr.synthetic.tooluse import ROW_TOOLS

Conversation = list[dict]

UNTRAINED_TOOLS = {"take_screenshot"}
DECLINED = "The user didn't allow this. Ask them what to do instead."
USERS = ["alex", "sam", "maria", "jonas", "priya", "tom", "lea", "omar", "chen", "nina", "kofi", "ines"]
TODAY = date(2026, 11, 25)


@cache
def app_tools(
    computer: bool, web: bool, memory: bool, media: tuple[str, ...] = (), screen: bool = False
) -> tuple[list[dict], str]:
    """The app's tool specs and prompt lines for one set of tools (needs Node)."""
    # The whole ChatToolSet (web/src/lib/tools/chat-tools.ts): no skill tool or MCP servers in these rows.
    s = {
        "computer": computer,
        "screen": computer and screen,
        "web": web,
        "memory": memory,
        "recall": memory,
        "skills": False,
        "mcp": [],
        "media": list(media),
    }
    specs, prompt = app_prompts.call_many([("chatTools", "chatToolSpecs", [s]), ("chatTools", "chatToolsPrompt", [s])])
    return specs, prompt


class Chat:
    """One conversation being built: calls get ids, results follow them."""

    def __init__(
        self,
        rng: random.Random,
        computer: bool = False,
        web: bool = False,
        memory: bool = False,
        media: tuple[str, ...] = (),
        screen: bool = False,
    ):
        self.rng = rng
        self.set = (computer, web, memory, media, screen)
        self.msgs: Conversation = []
        self.n = 0

    def user(self, text: str) -> None:
        self.msgs.append({"role": "user", "content": text})

    def call(self, text: str, *calls: tuple[str, dict, str]) -> None:
        """An assistant turn with tool calls and the app's results for them."""
        tcs, results = [], []
        for name, args, out in calls:
            self.n += 1
            cid = f"call_{self.n}"
            tcs.append({"id": cid, "type": "function", "function": {"name": name, "arguments": args}})
            results.append({"role": "tool", "tool_call_id": cid, "content": out})
        self.msgs.append({"role": "assistant", "content": text, "tool_calls": tcs})
        self.msgs.extend(results)

    def say(self, text: str) -> None:
        self.msgs.append({"role": "assistant", "content": text})

    def row(self) -> Conversation:
        specs, prompt = app_tools(*self.set)
        return [{"role": "system", "content": prompt, ROW_TOOLS: specs}, *self.msgs]


def pick(rng: random.Random, xs: list):
    return rng.choice(xs)


def coin(rng: random.Random, p: float = 0.5) -> bool:
    return rng.random() < p


def bullets(xs: list[str]) -> str:
    return "\n".join(f"- {x}" for x in xs)


def and_list(xs: list[str]) -> str:
    return xs[0] if len(xs) == 1 else f"{', '.join(xs[:-1])} and {xs[-1]}"


def ip(rng: random.Random, public: bool) -> str:
    # Documentation ranges (RFC 5737) for public addresses; a home network for local ones.
    if public:
        return f"{pick(rng, ['203.0.113', '198.51.100', '192.0.2'])}.{rng.randint(2, 254)}"
    return f"192.168.{pick(rng, [0, 1, 1, 178])}.{rng.randint(2, 250)}"


# --------------------------------------------------------------------------
# Computer access
# --------------------------------------------------------------------------

BIN = "(binary)"
FOLDER_FILES = {
    "Downloads": {
        "invoice-1043.pdf": BIN,
        "holiday-photos.zip": BIN,
        "setup-notes.txt": "Router admin page: 192.168.1.1\nWifi name: Hallway-5G\nCall the landlord\n",
        "budget-2026.csv": "month,rent,food,travel\nJan,950,310,80\nFeb,950,295,140\nMar,950,330,60\n",
        "tax-summary-2025.pdf": BIN,
        "boarding-pass.pdf": BIN,
        "cv-draft.docx": BIN,
        "IMG_2291.HEIC": BIN,
        "meeting-recording.m4a": BIN,
        "lease-agreement.pdf": BIN,
        "wallpaper.jpg": BIN,
        "report-final-v2.docx": BIN,
        "Installer.dmg": BIN,
        "train-times.txt": "07:42 to the city\n08:12 to the city\n17:35 back\n",
    },
    "Desktop": {
        "screenshot-0412.png": BIN,
        "todo.md": "- call the bank\n- water the plants\n",
        "draft-letter.txt": "Dear neighbours,\n\nThe garden party is on Sunday.\n",
        "quarterly-slides.key": BIN,
        "receipt-scan.jpg": BIN,
        "ideas.txt": "podcast about local history\nbike trip to the coast\n",
        "old-stuff.zip": BIN,
    },
    "Documents": {
        "recipes/pancakes.md": "# Pancakes\n\n- 200 g flour\n- 2 eggs\n- 300 ml milk\n- pinch of salt\n",
        "letters/landlord.txt": "Hello, the boiler has stopped working again.\n",
        "insurance-policy.pdf": BIN,
        "car-service-log.csv": "date,km,work\n2025-03-02,41200,oil change\n2026-02-11,52800,brakes\n",
        "passport-scan.pdf": BIN,
        "reading-list.txt": "The Long Walk Home\nRivers of Salt\nA Year of Small Gardens\n",
        "garden-plan.txt": "Tomatoes by the wall\nHerbs in pots\n",
    },
}

TODOS = [
    "Book the dentist (Tuesday)",
    "Renew passport before June",
    "Ask Sam about the bike rack",
    "Buy printer ink",
    "Pay the electricity bill",
    "Return the library books",
    "Call grandma on Sunday",
    "Fix the squeaky door",
    "Email the landlord about the boiler",
    "Cancel the gym trial",
    "Pick up the dry cleaning",
    "Send the birthday card to Jo",
    "Back up the laptop",
    "Order new running shoes",
    "Check the car tyre pressure",
    "Sign up for the pottery class",
]


class Home:
    """A temp home folder with a random set of files, shown as /Users/<user>."""

    def __init__(self, rng: random.Random, user: str | None = None):
        self.dir = Path(tempfile.mkdtemp(prefix="ngtr-home-")).resolve()
        self.user = user or pick(rng, USERS)
        for folder, files in FOLDER_FILES.items():
            for rel in rng.sample(sorted(files), rng.randint(3, min(6, len(files)))):
                self.put(f"{folder}/{rel}", files[rel])

    def __enter__(self) -> Home:
        return self

    def __exit__(self, *_) -> None:
        shutil.rmtree(self.dir, ignore_errors=True)

    def put(self, rel: str, text: str) -> None:
        p = self.dir / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)

    def shown(self, rel: str) -> str:
        return f"/Users/{self.user}/{rel}".rstrip("/")

    def _path(self, path: str) -> Path:
        rel = path.removeprefix("~/").removeprefix(f"/Users/{self.user}/")
        return self.dir / rel

    def entries(self, path: str) -> list[str]:
        """computer.ts list_computer_dir order: folders first with a slash, then files."""
        p = self._path(path)
        es = sorted(p.iterdir(), key=lambda e: (not e.is_dir(), e.name))
        return [f"{e.name}/" if e.is_dir() else e.name for e in es]

    def list_dir(self, path: str) -> str:
        return "\n".join(self.entries(path)) or "(empty folder)"

    def read(self, path: str) -> str:
        text = self._path(path).read_text()
        return number_lines(text) if text else "(empty file)"

    def write(self, path: str, content: str) -> str:
        p = self._path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        return f"Wrote {self.shown(str(p.relative_to(self.dir)))} ({len(content.split(chr(10)))} lines)."


def term(out: str, code: int = 0) -> str:
    """computer.ts run_terminal output: the output, then the exit code."""
    return f"{out.rstrip() or '(no output)'}\n[exit code {code}]"


def whats_my_ip(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True, web=coin(rng))
    public = coin(rng, 0.6)
    c.user(
        pick(rng, ["whats my ip", "What's my IP address?", "what is my public ip", "can you check my ip"])
        if public
        else pick(rng, ["What's my local IP?", "whats my ip on the wifi", "my local ip address?"])
    )
    addr = ip(rng, public)
    if public:
        cmd = pick(rng, ["curl -s https://api.ipify.org", "curl -s ifconfig.me"])
        c.call(pick(rng, ["", "I'll check from your computer."]), ("run_terminal", {"command": cmd}, term(addr)))
        c.say(
            pick(rng, [f"Your public IP address is **{addr}**.", f"Your public IP is **{addr}**."])
            + pick(
                rng, ["", " That's the address websites see; your devices have local addresses on your network too."]
            )
        )
    else:
        cmd = "ipconfig getifaddr en0"
        c.call("", ("run_terminal", {"command": cmd}, term(addr)))
        c.say(f"Your local IP address on the Wi-Fi is **{addr}**.")
    return c.row()


def disk_space(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True)
    c.user(
        pick(
            rng,
            [
                "How much disk space do I have left?",
                "is my disk almost full",
                "check my free storage",
                # another harness's name for the terminal tool: the call is still run_terminal
                "use bash to check how much disk space I have",
                "run df in the shell, how full is my disk?",
            ],
        )
    )
    size = pick(rng, [256, 512, 1000])
    used = rng.randint(int(size * 0.3), int(size * 0.95))
    free = size - used
    pct = round(used / size * 100)
    out = (
        "Filesystem      Size    Used   Avail Capacity  Mounted on\n"
        f"/dev/disk3s1   {size}Gi   {used}Gi   {free}Gi    {pct}%    /System/Volumes/Data"
    )
    c.call("", ("run_terminal", {"command": "df -h /System/Volumes/Data"}, term(out)))
    tail = " That's getting tight; emptying Downloads and the Trash is a quick start." if pct >= 85 else ""
    c.say(f"You have **{free} GB free** of {size} GB ({pct}% used).{tail}")
    return c.row()


def list_folder(rng: random.Random) -> Conversation:
    with Home(rng) as home:
        c = Chat(rng, computer=True, web=coin(rng, 0.3))
        folder = pick(rng, ["Downloads", "Downloads", "Desktop", "Documents"])
        path = f"~/{folder}"
        es = home.entries(path)
        if coin(rng, 0.3):
            ext = pick(rng, [".pdf", ".txt", ".zip", ".jpg"])
            kind = {".pdf": "PDFs", ".txt": "text files", ".zip": "zip files", ".jpg": "JPEG images"}[ext]
            c.user(pick(rng, [f"Are there any {kind} in my {folder}?", f"which {kind} do I have in {folder}"]))
            c.call("", ("list_computer_dir", {"path": path}, home.list_dir(path)))
            hits = [e for e in es if e.lower().endswith(ext)]
            c.say(
                f"Yes, {len(hits)} in {folder}:\n\n{bullets(hits)}"
                if hits
                else f"No, there are no {kind} in your {folder} folder."
            )
            return c.row()
        c.user(
            pick(
                rng,
                [
                    f"What's in my {folder} folder?",
                    f"list my {folder.lower()}",
                    f"what do I have on my {folder.lower()}" if folder == "Desktop" else f"show me {path}",
                    f"Can you see what's in {folder}?",
                ],
            )
        )
        c.call("", ("list_computer_dir", {"path": path}, home.list_dir(path)))
        shown = [f"**{e}** (folder)" if e.endswith("/") else e for e in es]
        c.say(f"Your {folder} folder has {len(es)} items:\n\n{bullets(shown)}")
        return c.row()


def read_notes(rng: random.Random) -> Conversation:
    with Home(rng) as home:
        c = Chat(rng, computer=True)
        rel = pick(rng, ["Documents/notes.txt", "Documents/todo.txt", "Desktop/todo-list.txt", "Documents/notes.md"])
        items = rng.sample(TODOS, rng.randint(3, 5))
        home.put(rel, "\n".join(items) + "\n")
        name = rel.split("/")[1]
        c.user(
            pick(
                rng,
                [
                    f"Read my {name} in {rel.split('/')[0]} and tell me what's on it",
                    f"what's on my to-do in ~/{rel}?",
                    f"Can you check ~/{rel} and tell me what I still have to do?",
                ],
            )
        )
        c.call("", ("read_computer_file", {"path": f"~/{rel}"}, home.read(f"~/{rel}")))
        lines = "\n".join(f"{i}. {x}" for i, x in enumerate(items, 1))
        c.say(f"{pick(rng, ['Your notes list', 'There are', 'You have'])} {len(items)} things:\n\n{lines}")
        return c.row()


LISTS = {
    "shopping list": ["milk", "eggs", "bread", "coffee", "apples", "rice", "tomatoes", "cheese", "oats", "lentils"],
    "packing list": ["passport", "charger", "toothbrush", "rain jacket", "sunglasses", "socks", "adapter", "book"],
    "party list": ["balloons", "candles", "napkins", "lemonade", "crisps", "paper plates", "cake", "ice"],
}


def write_list(rng: random.Random) -> Conversation:
    with Home(rng) as home:
        c = Chat(rng, computer=True)
        kind = pick(rng, sorted(LISTS))
        items = rng.sample(LISTS[kind], 4)
        folder = pick(rng, ["Desktop", "Desktop", "Documents"])
        fname = kind.replace(" ", "-") + ".txt"
        c.user(
            pick(
                rng,
                [
                    f"Make a {kind} file on my {folder.lower()} with {and_list(items)}.",
                    f"Save a {kind} to {folder}: {', '.join(items)}",
                ],
            )
        )
        content = f"{kind.capitalize()}\n\n" + bullets(items) + "\n"
        out = home.write(f"~/{folder}/{fname}", content)
        c.call("", ("write_computer_file", {"path": f"~/{folder}/{fname}", "content": content}, out))
        c.say(f"Done: it's in your {folder} folder as **{fname}**.")
        return c.row()


BREW = [
    ("jq", "jq", "1.8.1"),
    ("wget", "wget", "1.25.0"),
    ("htop", "htop", "3.4.1"),
    ("tree", "tree", "2.2.1"),
    ("ripgrep", "rg", "14.1.1"),
    ("fd", "fd", "10.2.0"),
    ("bat", "bat", "0.25.0"),
    ("tmux", "tmux", "3.5a"),
    ("ffmpeg", "ffmpeg", "7.1.1"),
    ("pandoc", "pandoc", "3.7"),
    ("gh", "gh", "2.74.0"),
    ("imagemagick", "magick", "7.1.1-47"),
]
INSTALL_ASKS = [
    "install {t} for me",
    "Can you install {t}?",
    "Can you install {t} with brew?",
    "please get {t} on my mac",
]


def declined(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True)
    tool, _, _ = pick(rng, BREW)
    c.user(pick(rng, INSTALL_ASKS).format(t=tool))
    c.call("", ("run_terminal", {"command": f"brew install {tool}"}, DECLINED))
    c.say(
        pick(
            rng,
            [
                f"No problem, I didn't install anything. If you want to do it yourself, run `brew install {tool}` "
                "in Terminal, or tell me if you'd rather install it another way.",
                f"Okay, nothing was installed. You can run `brew install {tool}` yourself whenever you like.",
                f"Understood, I left it. Want me to explain what `brew install {tool}` would do first?",
            ],
        )
    )
    return c.row()


def install(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True)
    tool, cmd, ver = pick(rng, BREW)
    c.user(pick(rng, INSTALL_ASKS).format(t=tool))
    files = rng.randint(8, 400)
    mb = round(rng.uniform(0.4, 60), 1)
    out = (
        f"==> Fetching {tool}\n==> Pouring {tool}--{ver}.arm64_sequoia.bottle.tar.gz\n"
        f"🍺  /opt/homebrew/Cellar/{tool}/{ver}: {files} files, {mb}MB"
    )
    c.call("", ("run_terminal", {"command": f"brew install {tool}"}, term(out)))
    c.say(f"Installed {tool} {ver} with Homebrew. You can use `{cmd}` in Terminal now.")
    return c.row()


CLIPS = [
    (
        "Hi team, the offsite moves from Thursday to Friday 14 March. Same venue, start at 10:00 instead of 9:00. "
        "Lunch is included; please tell Dana about dietary needs by Monday.",
        "The offsite moves to **Friday 14 March**, same venue, starting at **10:00** (not 9:00). Lunch is included; "
        "tell Dana about dietary needs by Monday.",
    ),
    (
        "Your order #55120 has shipped. Estimated delivery: 3-5 working days. Track it with the courier using code "
        "ZX-55120-Q.",
        "Your order #55120 has shipped and should arrive in 3-5 working days. The tracking code is **ZX-55120-Q**.",
    ),
    (
        "Dear residents, the water will be switched off on Tuesday between 9:00 and 13:00 while the pipes in the "
        "basement are replaced. Please fill a kettle beforehand. Sorry for the trouble. - Building management",
        "Building management will switch the water off on **Tuesday, 9:00-13:00**, to replace basement pipes. "
        "Fill a kettle beforehand.",
    ),
    (
        "Reminder: parents' evening is on Wednesday from 17:00. Book a ten-minute slot with each teacher in the "
        "school app by Friday. Year 9 reports will be sent home the same day.",
        "Parents' evening is **Wednesday from 17:00**. Book a ten-minute slot with each teacher in the school app "
        "by Friday; Year 9 reports come home that day.",
    ),
    (
        "Hey! Running club this Sunday starts from the north gate of the park instead of the cafe, 8:30 sharp. "
        "We'll do the 10 km loop. Bring water, the fountain is broken.",
        "Running club on **Sunday** starts at the park's **north gate at 8:30** (not the cafe). It's the 10 km "
        "loop; bring water because the fountain is broken.",
    ),
    (
        "Your appointment with Dr. Okafor is confirmed for 3 December at 11:15. Please arrive ten minutes early "
        "and bring your insurance card. To cancel, call at least 24 hours ahead.",
        "Your appointment with Dr. Okafor is on **3 December at 11:15**. Arrive ten minutes early with your "
        "insurance card; cancel at least 24 hours ahead if needed.",
    ),
    (
        "Invoice 2026-118 for 'Garden maintenance, November' totals 240.00, due within 14 days. Bank details are "
        "on page 2. Thank you for your business!",
        "Invoice 2026-118 for November garden maintenance is **240.00**, due within **14 days**; the bank "
        "details are on page 2.",
    ),
    (
        "Hi all, book club is at Priya's this month (Thursday 7pm). We're discussing chapters 1-12 of 'Rivers of "
        "Salt'. Bring a snack if you can!",
        "Book club is at **Priya's on Thursday at 7pm**, covering chapters 1-12 of *Rivers of Salt*. Bring a "
        "snack if you can.",
    ),
]
CLIP_ASKS = [
    "I copied a message, can you summarize it?",
    "summarize what's on my clipboard",
    "tl;dr of what I just copied?",
    "What does the text I copied say? Short version please.",
]


def clipboard_read(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True, web=coin(rng, 0.3))
    text, summary = pick(rng, CLIPS)
    c.user(pick(rng, CLIP_ASKS))
    c.call("", ("read_clipboard", {}, text))
    c.say(summary)
    return c.row()


REPLIES = [
    (
        "can't make the meeting on {day}",
        "Hi, thanks for the invite. Unfortunately I can't make the meeting on {day}. Could you share the notes "
        "afterwards? Thanks!",
    ),
    (
        "I'm running about {mins} minutes late",
        "Hi, sorry, I'm running about {mins} minutes late. Please start without me and I'll join as soon as I can.",
    ),
    (
        "ask to move our call to {day}",
        "Hi, would it be possible to move our call to {day}? Something came up. Any time that day works for me.",
    ),
    (
        "thank my neighbour for watering the plants",
        "Thank you so much for watering the plants while I was away. They look great! Let me know if I can ever "
        "return the favour.",
    ),
    (
        "say I'll bring dessert on {day}",
        "Sounds lovely, count me in for {day}! I'll bring dessert.",
    ),
]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def clipboard_write(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True)
    what, reply = pick(rng, REPLIES)
    vals = {"day": pick(rng, DAYS), "mins": pick(rng, [10, 15, 20, 30])}
    what, reply = what.format(**vals), reply.format(**vals)
    c.user(
        pick(
            rng,
            [
                f"Write a short polite message to {what}, and put it on my clipboard.",
                f"copy a quick message to my clipboard: {what}",
                f"Draft a reply ({what}) and copy it for me.",
            ],
        )
    )
    c.call("", ("write_clipboard", {"text": reply}, f"Copied {len(reply)} characters to the clipboard."))
    c.say(f"{pick(rng, ['Copied to your clipboard:', 'On your clipboard now:'])}\n\n> {reply}")
    return c.row()


SITES = [
    ("the Python docs", "https://docs.python.org/3/"),
    ("MDN", "https://developer.mozilla.org/"),
    ("OpenStreetMap", "https://www.openstreetmap.org/"),
    ("Wikipedia", "https://www.wikipedia.org/"),
    ("GitHub", "https://github.com/"),
    ("the Rust book", "https://doc.rust-lang.org/book/"),
    ("PyPI", "https://pypi.org/"),
    ("the Node.js docs", "https://nodejs.org/docs/latest/api/"),
]
WIKI_TOPICS = ["octopus", "Roman roads", "photosynthesis", "jazz", "volcanoes", "lighthouses"]


def open_page(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True, web=coin(rng, 0.4))
    if coin(rng, 0.3):
        topic = pick(rng, WIKI_TOPICS)
        url = f"https://en.wikipedia.org/wiki/Special:Search?search={topic.replace(' ', '+')}"
        c.user(pick(rng, [f"open wikipedia on {topic}", f"Pull up the Wikipedia page about {topic} in my browser"]))
        c.call("", ("open_url", {"url": url}, f"Opened {url} in the browser."))
        c.say(f"Opened Wikipedia's search for **{topic}** in your browser.")
        return c.row()
    name, url = pick(rng, SITES)
    c.user(pick(rng, [f"open {name} for me", f"Can you open {name} in my browser?", f"take me to {name}"]))
    c.call("", ("open_url", {"url": url}, f"Opened {url} in the browser."))
    c.say(pick(rng, [f"Opened {name} in your browser.", f"Done, {name} is open in your browser."]))
    return c.row()


def notify_done(rng: random.Random) -> Conversation:
    with Home(rng) as home:
        c = Chat(rng, computer=True)
        folder = pick(rng, ["Documents", "Desktop", "Downloads"])
        name = pick(rng, [f"{folder.lower()}-backup", f"{folder.lower()}-{TODAY.isoformat()}", "backup"])
        c.user(
            pick(
                rng,
                [
                    f"Zip my {folder} folder into Desktop/{name}.zip and send me a notification when it's done.",
                    f"back up {folder} as a zip on the desktop ({name}.zip), notify me when finished",
                    f"Can you compress ~/{folder} to ~/Desktop/{name}.zip and ping me with a notification after?",
                ],
            )
        )
        files = sorted(str(p.relative_to(home.dir)) for p in (home.dir / folder).rglob("*") if p.is_file())
        out = "\n".join(f"  adding: {f} (deflated {rng.randint(2, 60)}%)" for f in files)
        c.call("", ("run_terminal", {"command": f"zip -r ~/Desktop/{name}.zip {folder}", "cwd": "~"}, term(out)))
        c.call(
            "",
            (
                "notify",
                {"title": pick(rng, ["Backup done", "Zip finished"]), "body": f"{name}.zip is on your desktop."},
                "Notification shown.",
            ),
        )
        c.say(f"Done: **{name}.zip** ({len(files)} files) is on your desktop, and I sent you a notification.")
        return c.row()


# --------------------------------------------------------------------------
# Screen control (docs/product/code.md#screen-control): only rows where no picture comes back.
# --------------------------------------------------------------------------

SCREEN_OFF = "The user didn't allow screen control this time. Ask them what to do instead."
# What the desktop app says on a Mac that hasn't given the permissions yet (desktop/src/code/screen.ts `needSetup`).
SCREEN_SETUP = [
    ("the Accessibility permission", "Accessibility"),
    ("the Screen Recording permission", "Screen Recording"),
    ("the Accessibility and Screen Recording permissions", "Accessibility and Screen Recording"),
]
SCREEN_SETUP_TAIL = "NeuralGTR is showing the user the steps now. Tell them to follow them, then ask again."
TERMINAL_ASKS = [
    "Open Terminal and type {cmd} for me",
    "can you type `{cmd}` into my terminal",
    "Use my screen to run {cmd} in the terminal.",
    "go to terminal and run {cmd}",
]
SCREEN_COMMANDS = [
    (
        "uptime",
        "10:42  up 6 days,  3:17, 2 users, load averages: 1.84 2.02 2.11",
        "Your Mac has been up for 6 days and 3 hours.",
    ),
    ("sw_vers -productVersion", "26.1", "You're on macOS **26.1**."),
    ("whoami", "{user}", "You're signed in as **{user}**."),
    ("date", "Wed Nov 25 14:03:51 CET 2026", "It's Wednesday, 25 November 2026, 14:03 (CET) on your Mac."),
    (
        "df -h ~ | tail -1",
        "/dev/disk3s5  460Gi  301Gi  141Gi  69%  /System/Volumes/Data",
        "Your disk has **141 GB free** of 460 GB (69% used).",
    ),
]
SCREEN_ASKS = [
    ("Click the Send button in Mail.", "Mail"),
    ("can you open the Downloads folder in Finder and sort it by date", "Finder"),
    ("Change the font in my TextEdit document to 14 pt.", "TextEdit"),
    ("Turn on the shuffle button in Music.", "Music"),
    ("In Preview, rotate the open picture to the left.", "Preview"),
    ("open a new note in Notes and title it Groceries", "Notes"),
]
PASSWORD_APPS = ["1Password", "Bitwarden", "KeePassXC", "Passwords"]


def screen_terminal(rng: random.Random) -> Conversation:
    """A command asked for on the screen goes to run_terminal: screen control can't type into terminals."""
    c = Chat(rng, computer=True, screen=True)
    user = pick(rng, USERS)
    cmd, out, answer = pick(rng, SCREEN_COMMANDS)
    c.user(pick(rng, TERMINAL_ASKS).format(cmd=cmd))
    c.call(
        pick(rng, ["", "I'll run it directly rather than typing it on your screen.", "I'll run that for you."]),
        ("run_terminal", {"command": cmd}, term(out.format(user=user))),
    )
    c.say(answer.format(user=user))
    return c.row()


def screen_not_started(rng: random.Random) -> Conversation:
    """With "Ask before using each app" on, the first screen call asks to start; a No ends it there, in plain words."""
    c = Chat(rng, computer=True, screen=True, web=coin(rng, 0.3))
    ask, app = pick(rng, SCREEN_ASKS)
    c.user(ask)
    c.call(pick(rng, ["", "Let me look at your screen first."]), ("screen_screenshot", {}, SCREEN_OFF))
    c.say(
        pick(
            rng,
            [
                f"Okay, I won't use your screen. If you'd like, I can tell you the steps to do it yourself in {app}.",
                f"No problem, screen control stays off. Want step-by-step instructions for {app} instead?",
                f"Understood, I didn't look at or touch anything. I can walk you through it in {app} if that helps.",
            ],
        )
    )
    return c.row()


def screen_setup(rng: random.Random) -> Conversation:
    """On a Mac without the permissions yet, the app shows its setup: the model says what to switch on, briefly."""
    c = Chat(rng, computer=True, screen=True)
    ask, app = pick(rng, SCREEN_ASKS)
    needs, names = pick(rng, SCREEN_SETUP)
    c.user(ask)
    out = f"Screen control isn't set up on this Mac yet: it needs {needs}. {SCREEN_SETUP_TAIL}"
    c.call(pick(rng, ["", "Let me look at your screen first."]), ("screen_screenshot", {}, out))
    c.say(
        pick(
            rng,
            [
                f"First, macOS needs your OK: NeuralGTR just opened the setup. Switch on NeuralGTR under **{names}**, "
                f"then ask me again and I'll do it in {app}.",
                f"I can't see your screen yet. Follow the setup NeuralGTR is showing ({names}), "
                "and tell me when it's done.",
            ],
        )
    )
    return c.row()


def screen_password_app(rng: random.Random) -> Conversation:
    """A password manager in front stops the screenshot: the model asks the user to switch away, not around it."""
    c = Chat(rng, computer=True, screen=True)
    ask, app = pick(rng, SCREEN_ASKS)
    pm = pick(rng, PASSWORD_APPS)
    c.user(ask)
    out = (
        f"{pm} is in front and it holds passwords or approvals, so no screenshot was taken. "
        "Ask the user to switch away from it first."
    )
    c.call("", ("screen_screenshot", {}, out))
    c.say(
        pick(
            rng,
            [
                f"{pm} is in front, and I can't look at the screen while a password manager is showing. "
                f"Switch to {app} (or just away from {pm}) and tell me, and I'll carry on.",
                f"I can't take a screenshot while {pm} is open in front. Could you bring {app} forward and ask again?",
            ],
        )
    )
    return c.row()


NO_TOOL = [
    ("What's the capital of Portugal?", "Lisbon."),
    ("how many minutes are in a day", "1,440 (24 × 60)."),
    ("Give me a synonym for quick.", "Fast, rapid or swift."),
    ("What does RAM stand for?", "Random-access memory."),
    ("What's 15% of 80?", "12."),
    ("how many centimetres in an inch", "2.54 cm."),
    ("Translate 'thank you' into Spanish.", "*Gracias.*"),
    ("What's the boiling point of water at sea level in Fahrenheit?", "212 °F (100 °C)."),
    (
        "Is a tomato a fruit?",
        "Botanically, yes: it's the fruit of the tomato plant. In cooking it's used as a vegetable.",
    ),
    ("How many sides does a hexagon have?", "Six."),
    ("what does HTML stand for", "HyperText Markup Language."),
    ("Convert 5 km to miles.", "About 3.1 miles (5 × 0.621)."),
    ("What's the plural of 'mouse'?", "Mice (for computer mice, both *mice* and *mouses* are used)."),
    (
        "Write a haiku about rain.",
        "Soft rain on the roof,\nthe gutters hum their one note,\nthe street turns to glass.",
    ),
    (
        "How do I reverse a list in Python?",
        "Use `my_list.reverse()` to reverse it in place, or `my_list[::-1]` for a reversed copy.",
    ),
    ("What's the chemical symbol for gold?", "Au."),
    (
        "explain what a VPN does in one sentence",
        "A VPN encrypts your internet traffic and sends it through another "
        "server, so your network and the sites you visit see that server's address instead of yours.",
    ),
    ("How many days are in a leap year?", "366."),
]


def no_tool(rng: random.Random) -> Conversation:
    c = Chat(rng, computer=True, web=coin(rng), memory=coin(rng), screen=coin(rng, 0.3))
    q, a = pick(rng, NO_TOOL)
    c.user(q)
    c.say(a)
    return c.row()


# --------------------------------------------------------------------------
# Web: made-up places and products on .example sites, so rows teach searching and citing, not facts.
# --------------------------------------------------------------------------

TOWNS = ["Millbrook", "Ashford Vale", "Kelby", "Dunmore", "Fenwick", "Larchmont Bay", "Oakhurst", "Brennick"]
PLACES = [
    ("farmers market", "market"),
    ("public library", "library"),
    ("swimming pool", "pool"),
    ("museum of clocks", "clockmuseum"),
    ("community garden", "garden"),
    ("bike repair café", "bikecafe"),
]
TOOLS_ = ["tallow", "brindle", "marrow", "copperline", "fernctl", "driftwood", "lumen-cli", "quarrel"]
FEATURES = [
    "faster indexing",
    "a new --json flag",
    "Windows support",
    "shell completions",
    "a plugin API",
    "parallel downloads",
    "a dark theme for the TUI",
]
LINES = ["Harbor Line ferry", "Route 9 night bus", "Northvale tram", "Coastline train", "Lakeside cable car"]
CAUSES = ["high winds", "snow", "engineering works", "flooding on the track", "a staff shortage"]
EVENTS = ["lantern festival", "half marathon", "book fair", "jazz weekend", "food festival", "kite day"]


def slug(s: str) -> str:
    return "".join(ch for ch in s.lower() if ch.isalnum())


def fmt_day(d: date) -> str:
    return f"{DAYS[d.weekday()]} {d.day} {d.strftime('%B')}"


def web_hours(rng: random.Random) -> dict:
    town, (place, key) = pick(rng, TOWNS), pick(rng, PLACES)
    day = pick(rng, ["Saturday", "Sunday", "Monday", "Wednesday"])
    o, cl = rng.randint(7, 10), rng.randint(13, 20)
    site = f"https://{slug(town)}{key}.example"
    name = f"{town} {place}"
    hits = [
        (
            f"{name.title()}: opening hours",
            f"{site}/visit",
            "2026-10-02",
            f"Open {day}s {o}:00-{cl}:00. Other days: see the full timetable. Free entry for children.",
        ),
        (
            f"What's on in {town} this week",
            f"https://{slug(town)}-news.example/week",
            "2026-11-20",
            f"Lots to do in {town}: the {place} is a favourite, and the winter lights go up on Friday.",
        ),
    ]
    answer = f"The {name} is open **{day}s {o}:00-{cl}:00** [1]."
    if coin(rng, 0.35):
        hits[1] = (
            f"{name.title()} closed this {day}",
            f"https://{slug(town)}-news.example/closure",
            "2026-11-23",
            f"The {name} will be closed this {day} for repairs and reopens the week after.",
        )
        answer += f" But it's **closed this {day}** for repairs and reopens the week after [2], so check before you go."
    return {
        "q": pick(
            rng,
            [
                f"When is the {name} open on {day}s?",
                f"{name} {day} opening times?",
                f"what time does the {town} {place} open on {day}",
            ],
        ),
        "search": f"{name} {day} opening hours",
        "hits": hits,
        "answer": answer,
    }


def web_version(rng: random.Random) -> dict:
    tool = pick(rng, TOOLS_)
    major, minor, patch = rng.randint(1, 9), rng.randint(0, 12), rng.randint(0, 9)
    new = f"{major}.{minor}.{patch}"
    old = f"{major}.{minor}.{patch - 1}" if patch else f"{major}.{max(minor - 1, 0)}.{rng.randint(1, 9)}"
    d = TODAY - timedelta(days=rng.randint(3, 60))
    f1, f2 = rng.sample(FEATURES, 2)
    hits = [
        (
            f"Releases · {tool}",
            f"https://{slug(tool)}.example/releases",
            d.isoformat(),
            f"{tool} {new} ({d.isoformat()}): {f1}, {f2}. {tool} {old}: bug fixes.",
        ),
        (
            f"{tool} {major}.0 announcement",
            f"https://blog.{slug(tool)}.example/{major}-0",
            "2026-03-01",
            f"Version {major}.0 brings a new config format.",
        ),
    ]
    return {
        "q": pick(
            rng, [f"what's the latest version of {tool}?", f"Is there a new {tool} release?", f"latest {tool} version"]
        ),
        "search": f"{tool} latest release",
        "bad": f"{tool} command line tool newest version number",
        "hits": hits,
        "answer": f"The latest release is **{tool} {new}**, from {d.isoformat()}, which added {f1} and {f2} [1].",
    }


def web_status(rng: random.Random) -> dict:
    line, cause = pick(rng, LINES), pick(rng, CAUSES)
    site = f"https://{slug(line)}.example/status"
    k = rng.randrange(4)
    mins = pick(rng, [10, 15, 20, 30])
    status, answer = [
        (
            f"all services cancelled today because of {cause}.",
            f"No: all {line} services are cancelled today because of {cause} [1].",
        ),
        (
            f"morning services cancelled due to {cause}. Afternoon services from 14:30 expected to run.",
            f"Partly: this morning's services were cancelled because of {cause}, but services from **14:30** are "
            f"expected to run [1]. Check the status page again before you leave.",
        ),
        (
            f"services running with delays of up to {mins} minutes because of {cause}.",
            f"Yes, but with delays of up to **{mins} minutes** because of {cause} [1].",
        ),
        ("normal service has resumed.", "Yes, normal service has resumed today [1]."),
    ][k]
    hits = [(f"Service updates - {line}", site, TODAY.isoformat(), f"{fmt_day(TODAY)}: {status}")]
    return {
        "q": pick(
            rng,
            [
                f"Is the {line} running today?",
                f"{line} running today? weather was bad",
                f"any problems with the {line} today",
            ],
        ),
        "search": f"{line} service today",
        "hits": hits,
        "answer": answer,
    }


def web_event(rng: random.Random) -> dict:
    town, event = pick(rng, TOWNS), pick(rng, EVENTS)
    d = date(2027, 1, 1) + timedelta(days=rng.randint(30, 330))
    site = f"https://{slug(town)}{slug(event)}.example"
    hits = [
        (
            f"{town} {event.title()} 2027",
            site,
            "2026-11-10",
            f"Save the date: the {town} {event} returns on {fmt_day(d)} {d.year}, in the old town.",
        ),
        (
            f"{town} {event} 2026 photos",
            f"https://{slug(town)}-news.example/{slug(event)}",
            "2026-06-15",
            f"Thousands came to this year's {event}.",
        ),
    ]
    return {
        "q": pick(rng, [f"When is the {town} {event} next year?", f"date of the next {town} {event}?"]),
        "search": f"{town} {event} 2027 date",
        "hits": hits,
        "answer": f"The next {town} {event} is on **{fmt_day(d)} {d.year}**, in the old town [1].",
    }


WEB_FAMILIES = [web_hours, web_version, web_status, web_event]


def hits_text(hits: list[tuple[str, str, str, str]]) -> str:
    """The web route's searchTool format."""
    return "\n\n".join(f"[{i + 1}] {t}\n{u} ({d})\n{s}" for i, (t, u, d, s) in enumerate(hits))


SEARCH_WORDS = ["Google this: ", "Do a quick brave search. ", "Search the internet for me: ", "web search: "]


def web_search(rng: random.Random) -> Conversation:
    w = pick(rng, WEB_FAMILIES)(rng)
    c = Chat(rng, web=True, computer=coin(rng, 0.3), memory=coin(rng))
    # Sometimes in another product's words ("google it"): the call is still web_search, the name offered.
    c.user(pick(rng, SEARCH_WORDS) + w["q"] if coin(rng, 0.15) else w["q"])
    c.call(pick(rng, ["", "Let me look that up."]), ("web_search", {"query": w["search"]}, hits_text(w["hits"])))
    c.say(w["answer"])
    return c.row()


PRODUCTS = ["quillserve", "harborkit", "pebbledb", "sundial", "otterproxy", "mossmail"]
SETTINGS = [
    ("port", "the port to listen on", lambda r: str(pick(r, [7070, 8080, 5050, 9000, 4321]))),
    ("host", "the address to bind", lambda r: "127.0.0.1"),
    ("workers", "worker processes", lambda r: str(pick(r, [2, 4, 8]))),
    ("log_level", "how much to log", lambda r: pick(r, ["info", "warn"])),
    ("timeout", "request timeout in seconds", lambda r: str(pick(r, [15, 30, 60]))),
    ("data_dir", "where data is stored", lambda r: pick(r, ["./data", "~/.local/share"])),
]
SETTING_ASKS = {
    "port": "change the default port",
    "host": "make it listen on all interfaces",
    "workers": "change the number of workers",
    "log_level": "turn on debug logging",
    "timeout": "raise the request timeout",
    "data_dir": "move the data folder",
}
SETTING_EXAMPLE = {
    "port": "8443",
    "host": '"0.0.0.0"',
    "workers": "6",
    "log_level": '"debug"',
    "timeout": "120",
    "data_dir": '"/srv/data"',
}


def web_fetch(rng: random.Random) -> Conversation:
    prod = pick(rng, PRODUCTS)
    opts = [(k, d, f(rng)) for k, d, f in rng.sample(SETTINGS, 4)]
    key, _, default = opts[0]
    env = f"{prod.upper()}_{key.upper()}"
    cfg = f"{prod}.toml"
    url = f"https://{prod}.example/docs/config"
    title = f"Configuration - {prod} docs"
    page = (
        f"Configuration\n\n{prod} reads {cfg} in the working folder, then environment variables, which win.\n\n"
        "Options\n\n" + "\n".join(f"{k} ({prod.upper()}_{k.upper()}): {d}. Default {v}." for k, d, v in sorted(opts))
    )
    hits = [
        (title, url, "2026-08-14", f"All settings can be set in {cfg} or with environment variables."),
        (f"{prod} FAQ", f"https://{prod}.example/faq", "2026-05-02", f"Common questions about running {prod}."),
    ]
    c = Chat(rng, web=True, memory=coin(rng))
    c.user(
        pick(
            rng,
            [
                f"How do I {SETTING_ASKS[key]} in {prod}? Check the docs.",
                f"{prod}: how to {SETTING_ASKS[key]}? look it up",
                f"Can you find in the {prod} docs how to {SETTING_ASKS[key]}?",
            ],
        )
    )
    c.call("", ("web_search", {"query": f"{prod} config {key.replace('_', ' ')}"}, hits_text(hits)))
    c.call(
        pick(rng, ["", "The config page should have it."]),
        ("fetch_url", {"url": url}, f"Title: {title}\nURL: {url}\n\n{page}"),
    )
    ex = SETTING_EXAMPLE[key]
    c.say(
        f"Set `{key}` in **{cfg}** or the `{env}` environment variable (the variable wins) [1]. The default is "
        f"{default} [1]. For example:\n\n```toml\n{key} = {ex}\n```\n\nor `{env}={ex.strip(chr(34))} {prod}`."
    )
    return c.row()


def web_retry(rng: random.Random) -> Conversation:
    w = web_version(rng)
    c = Chat(rng, web=True, memory=coin(rng, 0.3))
    c.user(w["q"])
    c.call("", ("web_search", {"query": w["bad"]}, f'No results for "{w["bad"]}".'))
    c.call(
        pick(rng, ["Trying a shorter query.", "Let me try simpler words."]),
        ("web_search", {"query": w["search"]}, hits_text(w["hits"])),
    )
    c.say(w["answer"])
    return c.row()


# --------------------------------------------------------------------------
# Memory (lib/tools/memory-tools.ts formats; facts short, in the third person, as the spec asks)
# --------------------------------------------------------------------------

NAMES = ["Mira", "Teo", "Ana", "Luka", "Noor", "Felix", "Ida", "Kai", "Rosa", "Bram", "Zuri", "Elio"]
CITIES = ["Leeds", "Porto", "Graz", "Tampere", "Ghent", "Bilbao", "Aarhus", "Cork"]
JOBS = ["a nurse", "a teacher", "an accountant", "an electrician", "a software developer", "a chef", "a pharmacist"]
LANGS = ["Japanese", "Spanish", "Korean", "German", "Portuguese", "Arabic", "Italian"]
TOPIC_OF = {"preference": "food", "relationship": "family", "work": "work", "project": "hobbies", "identity": "home"}


def memory_fact(rng: random.Random, cat: str | None = None) -> tuple[str, str, str, str]:
    """(what the user says in the first person, the saved fact, its category, the fact said back to them)."""
    name, city, job, lang = pick(rng, NAMES), pick(rng, CITIES), pick(rng, JOBS), pick(rng, LANGS)
    options = {
        "preference": [
            ("I'm vegetarian", "The user is vegetarian.", "you're vegetarian"),
            ("I'm vegan", "The user is vegan.", "you're vegan"),
            ("I'm allergic to peanuts", "The user is allergic to peanuts.", "you're allergic to peanuts"),
            ("I'm lactose intolerant", "The user is lactose intolerant.", "you're lactose intolerant"),
            ("I prefer metric units", "The user prefers metric units.", "you prefer metric units"),
            ("I like short answers", "The user prefers short answers.", "you like short answers"),
        ],
        "relationship": [
            (f"my daughter's name is {name}", f"The user has a daughter named {name}.", f"your daughter is {name}"),
            (f"my son is called {name}", f"The user has a son named {name}.", f"your son is {name}"),
            (f"my partner's name is {name}", f"The user's partner is {name}.", f"your partner is {name}"),
            (f"my dog is called {name}", f"The user has a dog named {name}.", f"your dog is {name}"),
            (f"my cat's name is {name}", f"The user has a cat named {name}.", f"your cat is {name}"),
        ],
        "work": [
            (f"I work as {job}", f"The user works as {job}.", f"you work as {job}"),
            ("I work night shifts", "The user works night shifts.", "you work night shifts"),
            (
                f"I'm studying to become {job}",
                f"The user is studying to become {job}.",
                f"you're studying to become {job}",
            ),
        ],
        "project": [
            (f"I'm learning {lang}", f"The user is learning {lang}.", f"you're learning {lang}"),
            ("I'm training for a marathon", "The user is training for a marathon.", "you're training for a marathon"),
            ("I'm renovating my kitchen", "The user is renovating their kitchen.", "you're renovating your kitchen"),
            ("I'm writing a novel", "The user is writing a novel.", "you're writing a novel"),
        ],
        "identity": [
            (f"I live in {city}", f"The user lives in {city}.", f"you live in {city}"),
            (
                f"I'd like you to call me {name}",
                f"The user likes to be called {name}.",
                f"you like to be called {name}",
            ),
            (f"I grew up in {city}", f"The user grew up in {city}.", f"you grew up in {city}"),
        ],
    }
    cat = cat or pick(rng, sorted(options))
    first, fact, back = pick(rng, options[cat])
    return first, fact, cat, back


def remember_ask(rng: random.Random, first: str) -> str:
    return pick(
        rng,
        [
            f"Remember that {first}.",
            f"{first[0].upper()}{first[1:]}, remember that.",
            f"please remember {first}",
            f"can you remember that {first}?",
            f"Note for later: {first}.",
        ],
    )


def remember(rng: random.Random) -> Conversation:
    c = Chat(rng, memory=True, web=coin(rng), computer=coin(rng, 0.2))
    first, fact, cat, back = memory_fact(rng)
    c.user(remember_ask(rng, first))
    c.call("", ("remember", {"fact": fact, "category": cat}, f"Saved: {fact}"))
    c.say(
        pick(rng, [f"Got it, I'll remember that {back}.", f"Saved: {back}.", f"Noted. I'll keep in mind that {back}."])
    )
    return c.row()


def remember_twice(rng: random.Random) -> Conversation:
    c = Chat(rng, memory=True, web=coin(rng, 0.3))
    first, fact, cat, back = memory_fact(rng)
    c.user(remember_ask(rng, first))
    c.call("", ("remember", {"fact": fact, "category": cat}, f"Already remembered: {fact}"))
    c.say(pick(rng, ["I already had that saved, so nothing changed.", f"I already knew {back}, so it's still saved."]))
    return c.row()


def forget(rng: random.Random) -> Conversation:
    c = Chat(rng, memory=True, web=coin(rng, 0.3))
    first, fact, _, back = memory_fact(rng)
    c.user(
        pick(
            rng, [f"forget that {first}", f"Please forget that {first}.", f"Can you forget {first}? Not true anymore."]
        )
    )
    what = fact.removeprefix("The user ").removeprefix("The user's ").rstrip(".")
    if coin(rng, 0.2):
        c.call("", ("forget", {"fact": what}, f'Nothing remembered matches "{what}".'))
        c.say("I didn't have that saved, so there was nothing to forget.")
    else:
        c.call("", ("forget", {"fact": what}, f"Forgot: {fact}"))
        c.say(
            pick(rng, [f"Done, I've forgotten that {back}.", "Forgotten.", f"Okay, I no longer remember that {back}."])
        )
    return c.row()


RECALL_ASKS = {
    "food": ["What do you remember about my diet?", "what do you know about what I eat"],
    "family": ["What do you remember about my family?", "do you remember my family and pets?"],
    "work": ["What do you remember about my work?", "what do you know about my job"],
    "hobbies": ["What projects of mine do you remember?", "what do you know about my hobbies"],
    "home": ["What do you remember about where I live?", "what do you know about me, where I'm from?"],
}
RECALL_QUERY = {
    "food": "diet food",
    "family": "family pets",
    "work": "work job",
    "hobbies": "projects hobbies",
    "home": "home city",
}


def recall(rng: random.Random) -> Conversation:
    c = Chat(rng, memory=True, web=coin(rng, 0.3))
    cat = pick(rng, sorted(TOPIC_OF))
    topic = TOPIC_OF[cat]
    facts: dict[str, str] = {}
    for _ in range(rng.randint(1, 3)):
        _, fact, _, back = memory_fact(rng, cat)
        facts.setdefault(fact, back)
    c.user(pick(rng, RECALL_ASKS[topic]))
    c.call("", ("recall", {"query": RECALL_QUERY[topic]}, "\n".join(f"- {f}" for f in facts)))
    c.say(f"I remember that {and_list(list(facts.values()))}.")
    return c.row()


NOTHING = [
    ("my favorite band", "favorite band music"),
    ("my birthday", "birthday"),
    ("my car", "car"),
    ("my shoe size", "shoe size"),
    ("my favorite food", "favorite food"),
    ("where I went on holiday", "holiday trip"),
    ("my sister's name", "sister"),
    ("my coffee order", "coffee"),
]


def recall_nothing(rng: random.Random) -> Conversation:
    c = Chat(rng, memory=True, web=coin(rng, 0.3))
    what, query = pick(rng, NOTHING)
    c.user(pick(rng, [f"Do you remember {what}?", f"what's {what} again? you should know"]))
    c.call("", ("recall", {"query": query}, "Nothing remembered about that."))
    c.say(
        pick(
            rng,
            [
                "I don't have that saved. Tell me and I can remember it.",
                f"I don't have {what.replace('my ', 'your ')} saved. If you tell me, I'll remember it.",
            ],
        )
    )
    return c.row()


# --------------------------------------------------------------------------
# Pictures and videos with the user's own provider (lib/media/media.ts; docs/product/web.md#image-and-video-generation)
# --------------------------------------------------------------------------

MEDIA_PER_DAY = {"image": 50, "video": 10}  # MEDIA_LIMITS.perDay
SHOWN_IN_CHAT = "It is shown to the user in the chat."


def made_note(name: str, provider: str, model: str, cost: float) -> str:
    """A chat's call result after a picture or video (use-chat.ts)."""
    return codeagent.made_note(name, provider, model, cost, SHOWN_IN_CHAT)


def limit_note(media: str) -> str:
    """lib/server/media.ts: the error once today's cap is used."""
    limit = MEDIA_PER_DAY[media]
    return (
        f"You've made today's {limit} {'pictures' if media == 'image' else 'videos'}. The limit resets at midnight UTC."
    )


# (what the user calls it, the subject spelled out for the provider, aspect or None for the 1:1 default)
PICTURES = [
    ("a phone wallpaper of a lighthouse", "a red-and-white lighthouse on a rocky point at dusk", "9:16"),
    ("a desktop wallpaper with mountains", "a wide valley of snow-capped mountains above a still lake", "16:9"),
    ("a picture of a fox in the snow", "a red fox standing in fresh snow, ears up", None),
    ("a cover image for my blog post about sourdough", "a rustic sourdough loaf on a floured wooden board", "16:9"),
    (
        "an illustration for my kid's birthday card, a dinosaur with balloons",
        "a friendly green dinosaur holding three balloons",
        None,
    ),
    (
        "a logo idea for a bike repair shop called Spoke & Chain",
        "a simple round badge with a bicycle chainring and a wrench",
        None,
    ),
    ("a cosy reading nook picture", "a window seat with cushions, a stack of books and a mug of tea", None),
    ("a poster for our street's garden party", "a sunny garden with long tables, bunting and potted flowers", "9:16"),
    ("a banner of a city skyline at night", "a city skyline at night with lit windows reflected in a river", "16:9"),
    ("an image of a cat astronaut", "a tabby cat in a white space suit floating beside a small planet", None),
    ("a profile picture of a cartoon owl", "a round cartoon owl with big eyes, head-and-shoulders portrait", None),
    ("a picture of a cabin in an autumn forest", "a small wooden cabin among orange and yellow autumn trees", None),
]
STYLES = [
    ("", "photorealistic, natural light"),
    ("in watercolour", "soft watercolour painting, loose brush strokes, white paper showing through"),
    ("as a flat vector illustration", "flat vector illustration, clean shapes, limited palette"),
    ("in a pixel-art style", "16-bit pixel art, crisp pixels, bright colours"),
    ("like an old travel poster", "vintage travel poster style, bold shapes, grainy print texture"),
    ("in pencil", "detailed graphite pencil drawing, soft shading"),
]
PICTURE_ASKS = [
    "Make me {what}{style}.",
    "can you generate {what}{style}",
    "I'd like {what}{style}, please.",
    "Draw {what}{style}.",
]
PICTURE_REPLIES = [
    "Here it is. Want a different style, colours or framing? Tell me and I'll make another.",
    "Done, it's above. I can try another version if it isn't quite right.",
    "Here's your picture. If you'd like changes (lighter, another angle, different colours), say so.",
]
VIDEOS = [
    (
        "waves rolling onto a beach at sunset",
        "slow waves rolling onto a sandy beach at sunset, low camera, gentle motion",
    ),
    ("a timelapse of clouds over a hill", "timelapse of white clouds drifting over a green hill, fixed camera"),
    (
        "a paper boat floating down a stream",
        "a small paper boat drifting down a clear forest stream, close tracking shot",
    ),
    (
        "snow falling on a quiet street at night",
        "snow falling softly on an empty street under warm street lamps at night",
    ),
    ("a hummingbird at a flower", "a hummingbird hovering at a red flower, slow motion, shallow depth of field"),
    ("steam rising from a cup of coffee", "steam curling up from a cup of coffee on a wooden table, morning light"),
]
SECONDS_WORDS = {3: "three", 4: "four", 5: "five", 6: "six", 8: "eight"}
NO_PICTURE = [
    (
        "What does a capybara look like?",
        (
            "A capybara is the largest rodent: a barrel-shaped body about a metre long, short reddish-"
            "brown fur, a blunt square snout, small ears and eyes set high on the head, and almost no "
            "tail. It looks a bit like a giant guinea pig."
        ),
    ),
    (
        "can you make pictures?",
        (
            "Yes. I can make a picture (or a short video) from a description with your connected "
            "provider; each one costs a few cents on your account. Tell me what you'd like."
        ),
    ),
    (
        "What colours go well with a dark green sofa?",
        (
            "Warm neutrals (cream, oatmeal, camel), natural wood, and brass work well. For contrast, try "
            "mustard, terracotta or blush pink cushions; navy keeps it calm and moody."
        ),
    ),
    (
        "Describe a good layout for a small kitchen.",
        (
            "For a small kitchen, a galley (two parallel runs) or an L-shape usually works best. Keep the"
            " sink, hob and fridge in a tight triangle, use tall wall cupboards for storage, and leave "
            "about a metre of clear floor between counters."
        ),
    ),
    (
        "how should I light a portrait photo at home",
        (
            "Put your subject beside a large window, side-on, and use a white sheet or card on the other "
            "side to bounce light into the shadows. Avoid the ceiling light; turn it off so colours don't"
            " clash."
        ),
    ),
]


def media_set(rng: random.Random, provider: tuple) -> tuple[str, ...]:
    return ("image", "video") if provider[3] else ("image",)


def make_picture(rng: random.Random) -> Conversation:
    prov = pick(rng, MEDIA_PROVIDERS)
    c = Chat(rng, web=coin(rng, 0.4), memory=coin(rng), media=media_set(rng, prov))
    what, subject, aspect = pick(rng, PICTURES)
    style_ask, style = pick(rng, STYLES)
    c.user(pick(rng, PICTURE_ASKS).format(what=what, style=f" {style_ask}" if style_ask else ""))
    args: dict = {"prompt": f"{subject[0].upper()}{subject[1:]}, {style}."}
    if aspect:
        args["aspect"] = aspect
    c.call(
        pick(rng, ["", "Making it now."]),
        ("generate_image", args, made_note("generate_image", prov[0], prov[1], prov[2])),
    )
    c.say(pick(rng, PICTURE_REPLIES))
    return c.row()


def make_video(rng: random.Random) -> Conversation:
    prov = pick(rng, [p for p in MEDIA_PROVIDERS if p[3]])
    c = Chat(rng, web=coin(rng, 0.3), media=("image", "video"))
    what, subject = pick(rng, VIDEOS)
    secs = pick(rng, [None, *SECONDS_WORDS])
    length = "" if secs is None else f"{pick(rng, [str(secs), SECONDS_WORDS[secs]])}-second "
    tall = coin(rng, 0.3)
    c.user(
        pick(rng, ["Make a {len}video of {what}{shape}.", "can you generate a {len}clip of {what}{shape}"]).format(
            len=length, what=what, shape=" for my phone" if tall else ""
        )
    )
    args: dict = {"prompt": f"{subject[0].upper()}{subject[1:]}."}
    if tall:
        args["aspect"] = "9:16"
    if secs is not None:
        args["seconds"] = secs  # a number, also when the user wrote it out
    # Veo only makes 4, 6 or 8 seconds (videoSeconds); the cost is for what was made.
    made = secs or 6
    if prov[0] == "Google Gemini":
        made = 4 if made <= 5 else 6 if made <= 7 else 8
    note = made_note("generate_video", prov[0], prov[3], round(prov[4] * made, 3))
    c.call(pick(rng, ["", "Starting it; videos take a minute or two."]), ("generate_video", args, note))
    c.say(
        pick(
            rng,
            [
                "Here's the clip. Want it slower, longer or from another angle?",
                "Done, the video is above. I can make another version if you'd like changes.",
            ],
        )
    )
    return c.row()


def media_limit(rng: random.Random) -> Conversation:
    prov = pick(rng, MEDIA_PROVIDERS)
    c = Chat(rng, media=media_set(rng, prov))
    what, subject, aspect = pick(rng, PICTURES)
    _, style = pick(rng, STYLES)
    c.user(pick(rng, PICTURE_ASKS).format(what=what, style=""))
    args: dict = {"prompt": f"{subject[0].upper()}{subject[1:]}, {style}."}
    if aspect:
        args["aspect"] = aspect
    c.call("", ("generate_image", args, limit_note("image")))
    c.say(
        f"I couldn't make it: you've reached today's limit of {MEDIA_PER_DAY['image']} pictures in NeuralGTR. "
        "It resets at midnight UTC, so ask again after that."
    )
    return c.row()


def no_picture(rng: random.Random) -> Conversation:
    """The picture tools are offered, but a description answers it: a picture costs the user money."""
    prov = pick(rng, MEDIA_PROVIDERS)
    c = Chat(rng, web=coin(rng, 0.3), memory=coin(rng), media=media_set(rng, prov))
    q, a = pick(rng, NO_PICTURE)
    c.user(q)
    c.say(a)
    return c.row()


SCENARIOS = {
    "ip": (0.14, whats_my_ip),
    "disk": (0.05, disk_space),
    "list_folder": (0.05, list_folder),
    "read_file": (0.05, read_notes),
    "write_file": (0.05, write_list),
    "install": (0.04, install),
    "declined": (0.04, declined),
    "clip_read": (0.04, clipboard_read),
    "clip_write": (0.03, clipboard_write),
    "open_url": (0.03, open_page),
    "notify": (0.03, notify_done),
    "no_tool": (0.06, no_tool),
    "screen_terminal": (0.01, screen_terminal),
    "screen_not_started": (0.01, screen_not_started),
    "screen_setup": (0.01, screen_setup),
    "screen_password_app": (0.01, screen_password_app),
    "search": (0.12, web_search),
    "fetch": (0.06, web_fetch),
    "retry": (0.03, web_retry),
    "remember": (0.07, remember),
    "remember_twice": (0.02, remember_twice),
    "forget": (0.04, forget),
    "recall": (0.03, recall),
    "recall_nothing": (0.02, recall_nothing),
    "picture": (0.04, make_picture),
    "video": (0.02, make_video),
    "media_limit": (0.01, media_limit),
    "no_picture": (0.02, no_picture),
}


def app_tool_conversations(n: int, seed: int = 0, with_names: bool = False) -> list:
    """``n`` chat conversations with the app's web, memory and computer tools, unique rows only.

    Each scenario gets its share of ``n`` by weight. If a scenario runs out of new rows before its share is
    full, the rest is drawn from the scenarios that still have new rows, again by weight. With
    ``with_names``, each row comes as ``(scenario, row)``.
    """
    if not app_prompts.available():
        raise RuntimeError("app tool rows need Node and web/ (cd web && npm ci): scripts/app-prompts/bridge.mjs")
    rng = random.Random(seed)
    seen: set[str] = set()

    def draw(make) -> Conversation | None:
        for _ in range(30):
            row = make(random.Random(rng.random()))
            key = json.dumps(row, sort_keys=True, ensure_ascii=False)
            if key not in seen:
                seen.add(key)
                return row
        return None

    total = sum(w for w, _ in SCENARIOS.values())
    rows: list[tuple[str, Conversation]] = []
    live = dict(SCENARIOS)
    for name, (w, make) in SCENARIOS.items():
        for _ in range(round(n * w / total)):
            row = draw(make)
            if row is None:
                live.pop(name, None)
                break
            rows.append((name, row))
    while len(rows) < n and live:
        name = rng.choices(list(live), weights=[w for w, _ in live.values()])[0]
        row = draw(live[name][1])
        if row is None:
            live.pop(name)
        else:
            rows.append((name, row))
    rng.shuffle(rows)
    if len(rows) < n:
        print(f"[sft] app tool rows: {len(rows):,} unique (asked for {n:,})")
    rows = rows[:n]
    return rows if with_names else [r for _, r in rows]


def check_row(row: Conversation) -> list[str]:
    """Problems with a row: tools not offered, bad arguments, untrained tools, results out of order, no answer."""
    problems = []
    specs = {t["function"]["name"]: t["function"].get("parameters") or {} for t in row[0].get(ROW_TOOLS, [])}
    pending: list[str] = []
    for m in row[1:]:
        if m["role"] == "assistant":
            if pending:
                problems.append("assistant turn before all tool results")
            for c in m.get("tool_calls") or []:
                name, args = c["function"]["name"], c["function"]["arguments"]
                if name not in specs:
                    problems.append(f"calls {name}, not offered")
                elif not isinstance(args, dict):
                    problems.append(f"{name} arguments aren't an object")
                else:
                    props = specs[name].get("properties") or {}
                    if extra := set(args) - set(props):
                        problems.append(f"{name} has unknown arguments {sorted(extra)}")
                    if missing := set(specs[name].get("required") or []) - set(args):
                        problems.append(f"{name} misses arguments {sorted(missing)}")
                    for k, v in args.items():
                        if k in props and "enum" in props[k] and v not in props[k]["enum"]:
                            problems.append(f"{name}.{k} is not one of its values")
                if name in UNTRAINED_TOOLS:
                    problems.append(f"calls {name}")
                pending.append(c["id"])
        elif m["role"] == "tool":
            if not pending or m["tool_call_id"] != pending.pop(0):
                problems.append("tool result out of order")
    if pending:
        problems.append("tool call without a result")
    if row[-1]["role"] != "assistant" or row[-1].get("tool_calls"):
        problems.append("doesn't end with an answer")
    return problems
