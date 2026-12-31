//! Made-up chats for the tests and for looking at their screen without a host.

use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

/// Minutes, hours and days ago.
fn ago(minutes: u64) -> u64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    (now - minutes * 60) * 1000
}
const DAY: u64 = 24 * 60;

/// As the host has them in English.
fn ago_words() -> Value {
    let most = [
        ("second", 59),
        ("minute", 60),
        ("hour", 24),
        ("day", 7),
        ("week", 5),
        ("month", 12),
        ("year", 30),
    ];
    let words = |unit: &str, n: u32| match (unit, n) {
        ("second", 0) => "now".to_owned(),
        (_, 1) => format!("1 {unit} ago"),
        _ => format!("{n} {unit}s ago"),
    };
    let all = most.map(|(unit, most)| (unit.to_owned(), json!((0..=most).map(|n| words(unit, n)).collect::<Vec<_>>())));
    all.into_iter().collect::<serde_json::Map<_, _>>().into()
}

/// The app when it has just been opened: some chats, none of them shown (a `ChatState` as JSON).
pub fn start() -> Value {
    let chat = |id: &str, title: &str, minutes: u64| json!({ "id": id, "title": title, "updatedAt": ago(minutes) });
    let mut pinned = chat("c1", "Sourdough schedule", 3 * DAY);
    pinned["pinned"] = json!(true);
    let mut inside = chat("c2", "Kitchen measurements", 40);
    inside["projectId"] = json!("p1");
    let mut shared = chat("c4", "Trip to Lisbon", DAY + 60);
    shared["shared"] = json!({ "id": "s1", "role": "owner", "members": 3, "ownerName": "Sam", "linkOn": false });
    let chats = [
        pinned,
        inside,
        chat("c3", "Seasons, explained", 1),
        shared,
        chat("c5", "Words for a birthday card", 5 * DAY),
        chat("c6", "Learn Spanish in an hour a week", 60 * DAY),
    ];
    let chats: serde_json::Map<String, Value> = chats
        .into_iter()
        .map(|c| (c["id"].as_str().unwrap_or_default().to_owned(), c))
        .collect();
    let mut all = json!({
        "seq": 0, "chats": chats, "open": null, "messages": [], "rows": [], "queue": [], "canvas": null, "typing": null, "zone": 0,
        "settings": { "model": "gpt-oss-20b", "webSearch": false, "think": false, "research": false,
            "temperature": 0.7, "maxTokens": 4096, "systemPrompt": "", "autoSearch": true, "readLinks": true, "citations": false, "naturalVoice": true, "voiceLanguage": "auto",
            "visuals": true, "codeTool": true, "computerAccess": true, "memory": true, "chatRecall": true, "mcpInChats": true, "skills": true, "location": "" },
        "look": { "theme": "system", "look": null, "language": "auto" }, "themes": themes(), "shortcuts": shortcuts(),
        "models": [{ "id": "gpt-oss-20b", "context_length": 131_072 }, { "id": "qwen3.8-27b", "context_length": 65_536, "vision": true }],
        "modelNames": {
            "gpt-oss-20b": { "title": "gpt-oss 20B", "place": "hosted", "blurb": "Quick everyday answers with adjustable thinking", "best": ["chat"],
                "ranks": { "chat": 6, "coding": 6 }, "fast": true, "facts": [{ "label": "131K", "note": "Remembers about 131,072 tokens of a chat" }] },
            "qwen3.8-27b": { "title": "Qwen3.8 27B", "place": "device", "provider": "This computer", "best": ["coding", "vision"],
                "ranks": { "chat": 5, "coding": 9, "vision": 10 }, "fast": false, "facts": [{ "label": "66K", "note": "Remembers about 65,536 tokens of a chat" }] },
        },
        "serverError": null, "memories": memories(), "notice": null, "streaming": [], "replying": [],
        "projects": [{ "id": "p1", "name": "New kitchen", "instructions": "", "files": [] }],
        "codeSessions": [], "ago": ago_words(),
        "knowledge": knowledge(),
        "schedules": { "status": "off" },
        "account": { "status": "signed-out", "host": "neuralgtr.example", "mode": "optional", "user": null, "error": null, "keychain": true, "announcement": "",
            "off": [], "sharedProjects": false, "sync": { "status": "off", "at": null, "error": null, "tooBig": 0, "usage": null } },
        "meter": { "context": { "used": 0, "exact": false }, "usage": { "replies": 0, "input": 0, "output": 0, "estimated": false, "cost": null, "unpriced": 0 },
            "summarized": false, "switched": null, "total": null, "rows": [["Model", "gpt-oss 20B"], ["Runs on", "NeuralGTR servers"], ["Messages", "0"], ["Longest reply", "8,192 tokens"]] },
    });
    all["account"]["sharing"] = json!(true);
    all["local"] = local();
    all["localDownload"] = json!({ "status": "idle" });
    all["localSetup"] = json!({ "plan": null, "state": { "status": "idle" } });
    all["localImport"] = json!({ "status": "idle" });
    all["localApi"] = api();
    all["connectors"] = connectors();
    all["computers"] = computers();
    all["code"] = code();
    all["connectorDirectory"] = first("connectorDirectory");
    all["makerTiles"] = first("makerTiles");
    all
}

/// Two scheduled chats, one of them paused after it failed.
pub fn schedules() -> Value {
    let one = |id: &str, chat: &str, title: &str, often: &str, next: Value, error: &str| {
        json!({ "id": id, "chatId": chat, "title": title, "prompt": "What happened?", "model": "gpt-oss-20b", "search": next != Value::Null,
            "cadence": { "kind": "daily", "hour": 8 }, "tz": "Europe/Lisbon", "often": often, "paused": next == Value::Null, "next": next,
            "nextRunAt": null, "lastError": error, "createdAt": 1 })
    };
    json!({ "status": "ready", "limits": { "schedules": 10, "runsPerDay": 24 }, "tz": "Europe/Lisbon", "models": ["gpt-oss-20b"],
        "days": ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
        "schedules": [
            one("s1", "c3", "Morning news", "Every day at 08:00", json!("Fri, Jan 1, 08:00 AM"), ""),
            one("s2", "gone", "Tides this week", "Every Monday at 09:00", Value::Null, "The model isn't available any more."),
        ] })
}

/// A document beside the open chat, or code.
pub fn canvas(code: bool) -> Value {
    if code {
        return json!({ "title": "ratio.py", "language": "python", "content": "def ratio(a, b):\n    return (a / b) ** 4\n\nprint(ratio(700, 400))\n",
            "versions": 0, "open": true, "file": "ratio-py.py", "quick": ["bugs", "comments", "logs", "cleanUp"] });
    }
    json!({ "title": "Why the sky is blue", "language": "markdown", "content": "# Why the sky is blue\n\nSunlight is a mix of every color. Air scatters **blue** light about nine times more than red.\n\n- Violet: 400 nm\n- Red: 700 nm\n",
        "versions": 2, "open": true, "file": "why-the-sky-is-blue.md", "quick": ["grammar", "shorter", "longer", "simpler"] })
}

/// The keyboard shortcuts, one of them the user's own and one without keys.
pub fn shortcuts() -> Value {
    let mac = cfg!(target_os = "macos");
    let (primary, shift, tab) = if mac {
        ("\u{2318}", "\u{21e7}", "\u{21e5}")
    } else {
        ("Ctrl", "Shift", "Tab")
    };
    let control = if mac { "\u{2303}" } else { "Ctrl" };
    let ctrl = |rest: &str| if mac { format!("ctrl+{rest}") } else { format!("mod+{rest}") };
    let one =
        |id: &str, keys: &str, also: &[&str], shown: &[&str]| json!({ "id": id, "keys": keys, "also": also, "shown": shown, "own": false });
    let mut list = vec![
        one("newChat", "mod+o", &["mod+shift+o"], &[primary, "O"]),
        one("privateChat", "mod+shift+p", &[], &[primary, shift, "P"]),
        one("searchChats", "mod+k", &[], &[primary, "K"]),
        one("sidebar", "mod+b", &[], &[primary, "B"]),
        one("shortcuts", "mod+/", &["mod+?"], &[primary, "/"]),
        one("terminal", &ctrl("`"), &[], &[control, "`"]),
        one("nextTab", &ctrl("tab"), &[], &[control, tab]),
        one("previousTab", &ctrl("shift+tab"), &[], &[control, shift, tab]),
        one("newTab", "mod+t", &[], &[primary, "T"]),
        one("closeTab", "mod+w", &[], &[primary, "W"]),
        one("reopenTab", "mod+shift+t", &[], &[primary, shift, "T"]),
    ];
    list[3] = json!({ "id": "sidebar", "keys": "mod+j", "also": [], "shown": [primary, "J"], "own": true });
    list[10] = json!({ "id": "reopenTab", "keys": null, "also": [], "shown": [], "own": true });
    json!({ "mac": mac, "list": list })
}

/// Two presets, one of a model that isn't there any more.
pub fn presets() -> Value {
    json!([
        { "id": "r1", "name": "Recipe helper", "model": "gpt-oss-20b", "instructions": "Give amounts in grams.", "temperature": 0.3, "think": true, "knowledge": ["b1"] },
        { "id": "r2", "name": "Contract reader", "model": "old-model" },
    ])
}

/// How the program's updates are (`about_settings.rs`).
pub fn update(change: Value) -> Value {
    let mut view = json!({ "version": "0.3.0", "status": "idle", "error": null, "checkedAt": ago(5), "newer": null });
    for (name, value) in change.as_object().into_iter().flatten() {
        view[name] = value.clone();
    }
    view
}

/// Where the account is signed in.
pub fn devices() -> Value {
    json!([
        { "id": "d1", "name": "NeuralGTR Desktop on macOS", "admin": false, "current": true, "used": "just now" },
        { "id": "d2", "name": "Safari on iOS", "admin": false, "current": false, "used": "2 h ago" },
        { "id": "d3", "name": "Chrome on Windows", "admin": true, "current": false, "used": "3 d ago" },
    ])
}

/// The account's part of the state, in one of its ways to be.
pub fn account(status: &str) -> Value {
    let mut a = start()["account"].clone();
    a["status"] = json!(status);
    if status == "signed-in" {
        a["user"] = json!({ "id": "u1", "email": "sam@example.test", "name": "Sam Rivera",
            "picture": { "colors": ["#6bbf4b", "#f3ee8b", "#16967a"], "angle": 250 } });
    }
    a
}

/// The models on this computer, as the host says them (made up).
pub fn local() -> Value {
    const GB: f64 = 1e9;
    let fit = |level: &str, need: f64| json!({ "level": level, "need": need * GB, "memory": 25.8 * GB, "gpu": true, "diskShort": false });
    let suggestion = |repo: &str, name: &str, size: f64, need: f64, top: bool, chat: Option<u32>| {
        json!({ "repo": repo, "name": name, "quant": "Q4_K_M", "size": size * GB, "fit": fit("fits", need), "recommended": true, "top": top,
            "maker": "Qwen", "score": chat.map(|c| json!({ "date": "2026-12-09", "code": { "passed": 9, "of": 12 }, "chat": { "passed": c, "of": 14 } })) })
    };
    let model = |id: &str, name: &str, size: f64| {
        json!({ "id": id, "name": name, "path": format!("/models/{id}.gguf"), "size": size * GB, "managed": true, "maker": "Qwen", "quant": "Q4_K_M",
            "engine": "llama", "fit": fit("fits", 8.0), "context": 65_536, "jobs": ["chat"], "drafts": "repeats", "images": null, "running": null })
    };
    let mut running = model("qwen3.8-9b", "Qwen3.8 9B", 5.7);
    running["running"] = json!({ "ready": true });
    running["offered"] = json!(true);
    running["images"] = json!("on");
    running["speed"] = json!({ "read": 612.4, "write": 41.8, "at": "2026-12-19T10:00:00.000Z", "engine": "bundled" });
    let mut big = model("gpt-oss-20b-local", "gpt-oss 20B", 12.1);
    big["maker"] = Value::Null;
    big["managed"] = json!(false);
    big["app"] = json!("Ollama");
    big["images"] = json!("get");
    big["fit"] = fit("tight", 18.0);
    let mut voice = model("kokoro-82m", "Kokoro 82M", 0.4);
    voice["jobs"] = json!(["speak"]);
    voice["drafts"] = Value::Null;
    voice["maker"] = Value::Null;
    let mut own = model("support-writer", "Support writer", 0.1);
    own["custom"] = json!({ "base": "qwen3.8-9b", "baseName": "Qwen3.8 9B", "system": "You write replies to customers. Be warm.",
        "options": { "temperature": 0.4 }, "adapter": { "name": "support-lora.gguf", "size": 0.1 * GB }, "scale": 0.8 });
    (own["drafts"], own["maker"]) = (Value::Null, Value::Null);
    let mut judge = model("noul-1b", "Noul 1B", 0.8);
    judge["jobs"] = json!(["decide"]);
    judge["drafts"] = Value::Null;
    judge["maker"] = Value::Null;
    json!({
        "server": "/opt/llama-server",
        "hardware": { "platform": "darwin", "memory": 34_359_738_368_u64, "gpu": { "name": "Apple M4 Pro", "vram": 25.8 * GB, "unified": true }, "freeDisk": 212.0 * GB },
        "models": [running, big, voice, own, judge],
        "found": [{ "id": "f1", "name": "llama3.3:8b", "size": 4.9 * GB, "app": "Ollama", "engine": "llama", "fit": fit("fits", 7.0) }],
        "mlx": { "available": true, "installed": false, "outdated": false }, "engines": null, "cache": { "gb": 10, "size": 0 },
        "settings": { "idleMinutes": 15, "context": 0, "loadWhen": "pick", "loadIn": "both", "speakWith": null, "listenWith": null },
        "folder": { "path": "/Users/sam/Library/Application Support/NeuralGTR/models", "custom": false },
        "suggestions": [
            suggestion("ggml-org/Qwen3.8-14B-GGUF", "Qwen3.8 14B", 9.0, 12.0, true, Some(12)),
            suggestion("ggml-org/Qwen3.8-4B-GGUF", "Qwen3.8 4B", 2.7, 5.0, false, Some(9)),
            suggestion("ggml-org/Qwen3.8-1.7B-GGUF", "Qwen3.8 1.7B", 1.3, 3.0, false, None),
        ],
        "customLimits": recorded("local")["customLimits"],
        "specialists": [{ "repo": "ggml-org/Qwen3-Embedding-0.6B-GGUF", "name": "Qwen3 Embedding 0.6B", "job": "embed", "size": 0.6 * GB, "license": "Apache-2.0", "maker": "Qwen" }],
    })
}

/// The last this part of the state was in the recording.
fn recorded(part: &str) -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap_or_default();
    let mut all = rows.as_array().into_iter().flatten().rev().map(|r| &r["state"][part]);
    all.find(|p| !p.is_null()).cloned().unwrap_or_default()
}

/// The local API, answering.
pub fn api() -> Value {
    recorded("localApi")
}

/// Settings for Code as they start, with two permission rules.
pub fn code() -> Value {
    let mut code = recorded("code");
    let rules = [("deny", "command(git push *)"), ("allow", "command(npm test)")];
    let rules = rules.map(|(effect, target)| json!({ "rule": format!("{effect} {target}"), "effect": effect, "target": target }));
    code["rules"] = json!(rules);
    code
}

/// The recorded answer to a command.
pub fn answered(asked: &str) -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chat-answers.json")).unwrap_or_default();
    let row = rows.as_array().into_iter().flatten().find(|r| r["type"] == asked);
    row.map(|r| r["answer"].clone()).unwrap_or_default()
}

/// A browser that is connected, and none being paired.
pub fn browser() -> Value {
    let mut link = answered("code.browser");
    link["code"] = Value::Null;
    link
}

/// What the host answers about the user's hooks and MCP servers.
pub fn coded(asked: &str) -> Value {
    let mut answer = answered(asked);
    answer["error"] = Value::Null;
    answer
}

/// Three connectors, one that wants a sign-in.
pub fn connectors() -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap_or_default();
    let three = rows.as_array().into_iter().flatten().find(|r| r["did"] == "three connectors");
    three.map(|r| r["state"]["connectors"].clone()).unwrap_or_default()
}

/// Two other computers whose models are used here, one of them someone else's.
pub fn computers() -> Value {
    json!({ "list": [
        { "id": "anywhere0000abcd", "account": null, "name": "Studio", "reach": "live", "line": "On now", "about": [{ "words": "3 models" }] },
        { "id": "anywhere0000abce", "account": null, "name": "Robin's computer", "reach": "away", "line": "Not reachable now",
            "about": [{ "words": "1 model" }, { "words": "Shared with you by its owner" }, { "words": "12 of 50 requests left today" }] },
    ], "join": { "status": "idle" } })
}

/// Every skill as `skills.all` gives them, one of the user's own in a built-in one's place and one turned off.
pub fn skills() -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chat-answers.json")).unwrap_or_default();
    let all = rows.as_array().into_iter().flatten().find(|r| r["type"] == "skills.all");
    let mut all = all.map(|r| r["answer"].clone()).unwrap_or_default();
    all["off"] = json!(["translate"]);
    all
}

/// Two catalogs, one with an update that waits.
pub fn catalogs() -> Value {
    json!([
        { "url": "https://skills.example.com/index.json", "name": "Example team", "version": "1.2.0", "skills": ["deck", "report"] },
        { "url": "https://example.org/skills/index.json", "name": "", "version": "3", "skills": ["notes"], "pending": "4" },
    ])
}

/// What never changes, like the makers' marks, from the same recording.
fn first(part: &str) -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap_or_default();
    rows[0]["state"][part].clone()
}

/// Our own themes, from the recording of the real ones.
fn themes() -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap_or_default();
    rows[0]["state"]["themes"].clone()
}

/// Two knowledge bases, one with a page and files of a folder in it.
pub fn knowledge() -> Value {
    json!({ "bases": [
        { "id": "b1", "name": "Kitchen manuals", "createdAt": ago(20 * DAY), "sources": [
            { "id": "s1", "name": "kettle.pdf", "kind": "file", "path": "Manuals/kettle.pdf", "chars": 7_400, "addedAt": ago(20 * DAY) },
            { "id": "s2", "name": "How to descale a kettle", "kind": "link", "url": "https://help.example.test/descale", "chars": 2_900, "addedAt": 1_796_000_000_000_u64 },
            { "id": "s3", "name": "oven.txt", "kind": "file", "chars": 4_000_000, "cut": true, "addedAt": ago(DAY) },
        ] },
        { "id": "b2", "name": "Contracts", "createdAt": ago(DAY), "sources": [] },
    ], "reading": {}, "error": null, "missing": 0, "syncError": null })
}

fn memories() -> Value {
    let one = |id: &str, category: &str, text: &str, days: u64| json!({ "id": id, "text": text, "category": category, "createdAt": ago(days * DAY), "source": "chat" });
    let mut pinned = one("k1", "preference", "Prefers short answers with one example.", 9);
    pinned["pinned"] = json!(true);
    let mut inside = one("k3", "project", "The kitchen is 3.2 by 4.1 meters.", 2);
    (inside["projectId"], inside["source"], inside["uses"]) = (json!("p1"), json!("manual"), json!(3));
    json!([one("k2", "preference", "Drinks tea, not coffee.", 30), pinned, inside])
}

/// The providers there are, with two connected.
pub fn providers() -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chat-answers.json")).unwrap_or_default();
    let said = rows.as_array().into_iter().flatten().find(|r| r["type"] == "providers");
    let mut list = said.map(|r| r["answer"].clone()).unwrap_or_default();
    let mut one = list["connections"][0].clone();
    (one["id"], one["label"]) = (json!("m1"), json!("OpenAI"));
    let mut own = one.clone();
    (own["id"], own["kind"], own["label"]) = (json!("m2"), json!("custom"), json!("Garage server"));
    (own["baseUrl"], own["models"], own["keyHint"]) = (json!("https://models.example.test/v1"), json!(["qwen3.8-27b"]), json!(""));
    list["connections"] = json!([one, own]);
    list
}

/// The search engines there are to choose from.
pub fn engines() -> Value {
    json!({ "kinds": {
        "brave": { "label": "Brave", "keysUrl": "https://example.com/keys", "price": "$5 per 1,000 searches" },
        "tavily": { "label": "Tavily", "keysUrl": "https://example.com/keys", "price": "$8 per 1,000 searches" },
    }, "engine": null })
}

/// What the host gives for charts, questions and formulas (`desktop/src/app-host/visuals.test.ts` records it).
pub fn visuals() -> Vec<Value> {
    serde_json::from_str(include_str!("../../../fixtures/visuals.json")).expect("recorded visuals")
}

/// The chat of the README's pictures (`scripts/readme/demo.mjs`): a chart, made by a model on this computer.
pub fn readme() -> Value {
    let chart = visuals().pop().expect("recorded ones");
    let chart = chart["ask"]["source"].as_str().unwrap_or_default();
    let mut all = start();
    all["settings"]["model"] = json!("qwen3.8-27b");
    all["open"] = json!("c3");
    all["chats"]["c3"]["title"] = json!("Spending by month");
    all["messages"] = json!([
        { "id": "m1", "role": "user", "content": "Chart my groceries and eating out for the first half of the year." },
        { "id": "m2", "role": "assistant", "finish": "stop", "stats": { "tokens": 236, "ms": 3300, "model": "qwen3.8-27b" },
          "content": format!("Here are both by month, from your export.\n\n```chart\n{chart}\n```\n\nEating out rose the most: May was almost **double February**.") },
    ]);
    all["rows"] = json!([
        { "id": "m1", "at": [0], "joined": false, "goesOn": false },
        { "id": "m2", "at": [1], "joined": false, "goesOn": false },
    ]);
    all
}

/// A chat is open, with thinking, tools, a search and a reply in it.
pub fn talk() -> Value {
    let mut all = start();
    all["open"] = json!("c3");
    all["messages"] = json!([
        { "id": "m1", "role": "user", "content": "Explain why the sky is blue, simply." },
        { "id": "m2", "role": "assistant", "content": "Sunlight is a mix of every color. Air scatters **blue** light about nine times more than red, so blue reaches your eyes from every direction.\n\n## Why sunsets are red\n\n1. The light crosses more air.\n2. The blue is scattered away first.\n3. What is left is orange and red.\n\nTry it: shine a torch through a glass of water with a drop of milk in it.",
          "reasoning": "Keep it short. Rayleigh scattering goes with the fourth power of the frequency.", "finish": "stop",
          "stats": { "tokens": 128, "ms": 2000, "model": "gpt-oss-20b" } },
        { "id": "m3", "role": "user", "content": "How much more, in numbers? Look it up." },
        { "id": "m4", "role": "assistant", "content": "", "toolCalls": [{ "id": "k1", "name": "web_search", "arguments": "{}" }] },
        { "id": "m5", "role": "user", "content": "", "codeRun": { "code": "Searched the web: Rayleigh scattering", "output": "3 results", "ok": true, "tool": "web_search" } },
        { "id": "m6", "role": "user", "content": "", "codeRun": { "code": "print((700/400)**4)", "output": "9.378906249999998\n", "ok": true } },
        { "id": "m7", "role": "assistant", "content": "About **9.4 times**: `(700 / 400) ** 4` for violet at 400 nm against red at 700 nm.", "finish": "stop",
          "stats": { "tokens": 42, "ms": 1000, "model": "gpt-oss-20b" } },
    ]);
    all["rows"] = json!([
        { "id": "m1", "at": [0], "joined": false, "goesOn": false },
        { "id": "m2", "at": [1], "joined": false, "goesOn": false },
        { "id": "m3", "at": [2], "joined": false, "goesOn": false },
        { "id": "m5", "at": [4, 5], "joined": false, "goesOn": true, "tools": { "words": "Ran Python, searched the web", "failed": 0, "running": false } },
        { "id": "m7", "at": [6], "joined": true, "goesOn": false },
    ]);
    all["meter"] = json!({
        "context": { "used": 940, "exact": true }, "contextLength": 131_072, "summarized": false, "switched": null, "total": "170 tokens",
        "usage": { "replies": 2, "input": 0, "output": 170, "estimated": false, "cost": null, "unpriced": 0 },
        "rows": [["Model", "gpt-oss 20B"], ["Runs on", "NeuralGTR servers"], ["Messages", "7"], ["Longest reply", "8,192 tokens"],
            ["Last reply", "42 tokens · 42/s"], ["This chat", "0 in · 170 out"]],
    });
    all
}

/// Two pictures and a video the model made. The host is asked for them (`made`).
pub fn media() -> Value {
    let mut all = start();
    let run = |id: &str, tool: &str, kind: &str, code: &str| {
        json!({ "id": id, "role": "user", "content": "", "codeRun": { "code": code, "output": "Made with a made-up model.", "ok": true,
            "tool": tool, "media": { "kind": kind, "id": format!("media-{id}") } } })
    };
    all["open"] = json!("c3");
    all["messages"] = json!([
        { "id": "m1", "role": "user", "content": "Draw a dusk sky, then make it move." },
        run("m2", "generate_image", "image", "Made a picture: a dusk sky"),
        run("m3", "generate_video", "video", "Made a video: a dusk sky, moving"),
        run("m4", "generate_image", "image", "Made a picture: a sky from another computer"),
        { "id": "m5", "role": "assistant", "content": "Here they are.", "finish": "stop" },
    ]);
    all["rows"] = json!([
        { "id": "m1", "at": [0], "joined": false, "goesOn": false },
        { "id": "m2", "at": [1], "joined": false, "goesOn": true },
        { "id": "m3", "at": [2], "joined": true, "goesOn": true },
        { "id": "m4", "at": [3], "joined": true, "goesOn": true },
        { "id": "m5", "at": [4], "joined": true, "goesOn": false },
    ]);
    all
}

/// A chat with a quote and a long message in it, another model picked, and knowledge to search.
pub fn quotes() -> Value {
    let mut all = talk();
    let long = "The kitchen is 3.2 by 4.1 meters, with the window on the long side and the door across from it. ".repeat(16);
    all["messages"][0]["content"] = json!("> Air scatters blue light more than red.\n\nWhy is that?");
    all["messages"][0]["quoted"] = json!([
        { "quote": true, "text": "Air scatters blue light more than red." }, { "quote": false, "text": "Why is that?" }]);
    all["messages"][2]["content"] = json!(long);
    all["messages"][2]["long"] = json!(true);
    all["meter"]["switched"] = json!({ "where": "local", "tokens": 12_400 });
    all["meter"]["bases"] = json!(["Kitchen manuals", "Contracts"]);
    all["meter"]["searched"] = json!("Kitchen manuals, Contracts");
    all["chats"]["c3"]["knowledge"] = json!(["b2"]);
    all["chats"]["c3"]["projectId"] = json!("p1");
    all["projects"][0]["knowledge"] = json!(["b1"]);
    all["settings"]["model"] = json!("qwen3.8-27b");
    all
}

/// **Continue in Code** for the open chat.
pub fn handoff() -> Value {
    let mut all = talk();
    let folder = |id: &str, name: &str| json!({ "id": id, "name": name, "root": format!("/Users/sam/dev/{name}") });
    all["handoff"] = json!({ "id": "h1", "via": "menu", "goal": "Why is the sky blue?", "include": true, "messages": 4, "files": 1, "busy": false,
        "projects": [folder("p1", "shop"), folder("p2", "notes")], "project": "p1", "error": null });
    all
}

/// A side question about the Code session that is open, answered.
pub fn side() -> Value {
    let mut all = start();
    all["side"] = json!({ "session": "s1", "status": "answered", "quote": "", "question": "What does the cart do with a coupon?",
        "answer": "It takes the discount off **before** tax, in `cart/total.ts`.", "stopped": false, "error": null,
        "message": "What does the cart do with a coupon?" });
    all
}

/// A project's page, signed in where projects can be shared: one of the user's own, and one of somebody else.
pub fn project() -> Value {
    let mut all = start();
    all["account"] = account("signed-in");
    for on in ["sharing", "sharedProjects", "sharedModels"] {
        all["account"][on] = json!(true);
    }
    let file = |id: &str, name: &str, size: u64, chars: u64| json!({ "id": id, "name": name, "size": size, "kind": "text", "chars": chars, "truncated": false });
    all["projects"] = json!([
        { "id": "p1", "name": "New kitchen", "description": "Plans, quotes and measurements for the summer.", "icon": "bulb", "color": "orange",
            "instructions": "Give sizes in centimeters. We cook a lot and have two children, so nothing sharp at their height.",
            "files": [file("f1", "Floor plan.pdf", 482_133, 12_400), file("f2", "Quotes.csv", 3_120, 3_050)], "knowledge": ["b1"], "updatedAt": ago(40),
            "code": [{ "computer": "mac", "computerName": "Sam's Mac", "project": "p-shop", "name": "kitchen-planner" }] },
        { "id": "p2", "name": "Book club", "icon": "book", "color": "teal", "instructions": "", "files": [], "updatedAt": ago(3 * DAY),
            "shared": { "id": "sp2", "role": "member", "ownerName": "Robin Vale", "members": 3 } },
    ]);
    let titles = [
        (
            "Which worktop lasts",
            "Quartz takes heat less well than granite, but never needs sealing.",
        ),
        ("Lights over the island", "Three pendants, 60 cm apart."),
        ("Where the sink goes", "Under the window, if the drain can move 40 cm."),
        ("Oven at eye height", "Yes: 90 cm from the floor to its lower edge."),
        ("Colors that go with oak", "Warm white, sage or a deep blue."),
        ("What the builder needs", "The plan, the socket list and a start date."),
    ];
    for (n, (title, last)) in titles.into_iter().enumerate() {
        let id = format!("k{n}");
        all["chats"][&id] =
            json!({ "id": id, "title": title, "updatedAt": ago((n as u64 + 1) * DAY + 60), "projectId": "p1", "last": last });
    }
    all["chats"]["c2"]["last"] = json!("The kitchen is 3.2 by 4.1 meters.");
    all["chats"]["h1"] = json!({ "id": "h1", "title": "New chat", "updatedAt": ago(0), "projectId": "p1", "empty": true });
    all["chats"]["h2"] = json!({ "id": "h2", "title": "New chat", "updatedAt": ago(0), "projectId": "p2", "empty": true });
    all["codeSessions"] = json!([{ "id": "cs1", "title": "Draw the island to scale", "updatedAt": ago(2 * DAY), "computer": "mac", "computerName": "Sam's Mac", "folder": "kitchen-planner" }]);
    all["open"] = json!("h1");
    all
}

/// Who is in the other project of `project`, and in the chat that is shared.
pub fn people() -> Value {
    let one = |id: &str, name: &str, email: &str, role: &str, colors: [&str; 3], angle: u32| json!({ "id": id, "name": name, "email": email, "role": role, "picture": { "colors": colors, "angle": angle } });
    json!({ "members": [
        one("u2", "Robin Vale", "robin@example.test", "owner", ["#ff8a5b", "#ffd36e", "#f2547d"], 102),
        one("u1", "Sam Rivera", "sam@example.test", "member", ["#6bbf4b", "#f3ee8b", "#16967a"], 250),
        one("u3", "Alex Moreno", "alex@example.test", "member", ["#ffb52e", "#fff0a3", "#ff7a45"], 231),
    ] })
}

/// This computer, as `code:info` says it.
pub fn computer() -> Value {
    json!({ "sandbox": true, "platform": "darwin", "computer": { "id": "mac", "name": "Sam's Mac" } })
}
