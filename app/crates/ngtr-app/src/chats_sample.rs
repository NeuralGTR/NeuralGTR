//! Made-up chats for the tests and for looking at their screen without a host.

use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

/// Minutes, hours and days ago.
fn ago(minutes: u64) -> u64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    (now - minutes * 60) * 1000
}
const DAY: u64 = 24 * 60;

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
    json!({
        "seq": 0, "chats": chats, "open": null, "messages": [], "rows": [], "queue": [], "canvas": null, "typing": null, "zone": 0,
        "settings": { "model": "gpt-oss-20b", "webSearch": false, "think": false, "research": false,
            "temperature": 0.7, "maxTokens": 4096, "systemPrompt": "", "autoSearch": true, "readLinks": true, "citations": false,
            "visuals": true, "codeTool": true, "computerAccess": true, "memory": true, "chatRecall": true, "location": "" },
        "look": { "theme": "system", "look": null, "language": "auto" }, "themes": themes(),
        "models": [{ "id": "gpt-oss-20b", "context_length": 131_072 }, { "id": "qwen3.8-27b", "context_length": 65_536, "vision": true }],
        "modelNames": {
            "gpt-oss-20b": { "title": "gpt-oss 20B", "place": "hosted", "blurb": "Quick everyday answers with adjustable thinking", "best": ["chat"],
                "ranks": { "chat": 6, "coding": 6 }, "fast": true, "facts": [{ "label": "131K", "note": "Remembers about 131,072 tokens of a chat" }] },
            "qwen3.8-27b": { "title": "Qwen3.8 27B", "place": "device", "provider": "This computer", "best": ["coding", "vision"],
                "ranks": { "chat": 5, "coding": 9, "vision": 10 }, "fast": false, "facts": [{ "label": "66K", "note": "Remembers about 65,536 tokens of a chat" }] },
        },
        "serverError": null, "memories": memories(), "notice": null, "streaming": [], "replying": [],
        "projects": [{ "id": "p1", "name": "New kitchen", "instructions": "", "files": [] }],
        "knowledge": { "bases": [], "reading": {}, "error": null, "missing": 0, "syncError": null },
        "schedules": { "status": "off" },
        "account": { "status": "signed-out", "host": "neuralgtr.example", "mode": null, "user": null, "error": null, "keychain": true, "announcement": "",
            "off": [], "sharedProjects": false, "sync": { "status": "off", "at": null, "error": null, "tooBig": 0, "usage": null } },
        "meter": { "context": { "used": 0, "exact": false }, "usage": { "replies": 0, "input": 0, "output": 0, "estimated": false, "cost": null, "unpriced": 0 },
            "summarized": false, "switched": null, "total": null, "rows": [["Model", "gpt-oss 20B"], ["Runs on", "NeuralGTR servers"], ["Messages", "0"], ["Longest reply", "8,192 tokens"]] },
    })
}

/// The account's part of the state, in one of its ways to be.
pub fn account(status: &str) -> Value {
    let mut a = start()["account"].clone();
    a["status"] = json!(status);
    if status == "signed-in" {
        a["user"] = json!({ "id": "u1", "email": "sam@example.test", "name": "Sam Rivera",
            "picture": { "colors": ["#5b8cff", "#8fe3ff", "#7a5cff"], "angle": 220 } });
    }
    a
}

/// Our own themes, from the recording of the real ones.
fn themes() -> Value {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap_or_default();
    rows[0]["state"]["themes"].clone()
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
        { "id": "m2", "at": [1], "joined": true, "goesOn": false },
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
