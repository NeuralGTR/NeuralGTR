//! A host that isn't there, with made-up sessions, for the tests and for looking at the window without one
//! (`cargo run -p ngtr-app --example sample`).

use std::sync::{Arc, Mutex};

use everglass::Proxy;
use ngtr_client::State;
use ngtr_protocol::HostView;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};

/// What the window asked, and a way to say something as the host.
#[derive(Clone, Default)]
pub struct Stage {
    pub asked: Arc<Mutex<Vec<Out>>>,
    to: Arc<Mutex<Option<Proxy<Msg>>>>,
}

impl Stage {
    pub fn say(&self, msg: Msg) {
        if let Some(to) = &*self.to.lock().expect("no test panics while it holds this") {
            to.send(msg);
        }
    }

    pub fn take(&self) -> Vec<Out> {
        std::mem::take(&mut *self.asked.lock().expect("no test panics while it holds this"))
    }
}

/// The window with a host that gives `view` (a `HostView` as JSON) and answers the calls it makes at the start.
pub fn desk(language: &str, view: Value) -> (Desk, Stage) {
    let stage = Stage::default();
    let mine = stage.clone();
    let view: Arc<HostView> = Arc::new(serde_json::from_value(view).expect("a view as the host writes it"));
    let connect = Box::new(move |to: Proxy<Msg>| {
        *mine.to.lock().expect("no test panics while it holds this") = Some(to.clone());
        to.send(Msg::View(view));
        to.send(Msg::State(State::Live { attempt: 0 }));
        let asked = mine.asked;
        Box::new(move |out: Out| {
            let reply = match &out {
                Out::Call(Tag::Projects, ..) => Some((Tag::Projects, projects())),
                Out::Call(Tag::Models, ..) => Some((
                    Tag::Models,
                    json!([{ "id": "gpt-oss-20b", "context_length": 131_072 }, { "id": "qwen3.8-27b", "context_length": 65_536 }]),
                )),
                Out::Call(Tag::Info, ..) => Some((Tag::Info, json!({ "sandbox": true, "platform": "linux" }))),
                Out::Call(Tag::Settings, ..) => Some((
                    Tag::Settings,
                    json!({ "settings": { "defaultMode": "auto-edit", "computer": false } }),
                )),
                _ => None,
            };
            if let Some((tag, value)) = reply {
                to.send(Msg::Reply(tag, Ok(value)));
            }
            asked.lock().expect("no test panics while it holds this").push(out);
        }) as Box<dyn Fn(Out)>
    });
    (Desk::new(language, connect), stage)
}

fn projects() -> Value {
    json!([
        { "id": "p1", "name": "shop", "root": "/home/sam/shop", "network": true, "addedAt": 1, "sandbox": true },
        { "id": "p2", "name": "notes", "root": "/home/sam/notes", "network": true, "addedAt": 2 },
    ])
}

/// A session that works, one that waits for an OK, one with a plan and an empty one.
pub fn view() -> Value {
    let reply = "The total was wrong because the **discount** was taken off *after* tax. I moved it before:\n\n1. `total()` takes the discount first\n2. The test covers a cart with both\n\n```ts\nconst net = sum - discount;\nreturn net + tax(net);\n```\n\n| Cart | Before | Now |\n| --- | --- | --- |\n| 100 − 10 | 109.00 | 108.90 |\n\nSee [the tax rules](https://example.com/tax).";
    let session = |id: &str, project: &str, title: &str, at: i64, mode: &str, items: Value| json!({ "id": id, "projectId": project, "title": title, "createdAt": at, "updatedAt": at, "todos": [], "mode": mode, "items": items });
    let tool = |id: &str, name: &str, args: Value, status: &str, more: Value| {
        let mut t = json!({ "kind": "tool", "id": id, "callId": id, "name": name, "args": args, "status": status, "output": "" });
        t.as_object_mut()
            .expect("an object")
            .extend(more.as_object().cloned().unwrap_or_default());
        t
    };
    let edit = json!({ "edit": { "path": "src/cart.ts", "before": "export const total = (sum: number, off: number) =>\n  sum + tax(sum) - off;\n", "after": "export const total = (sum: number, off: number) => {\n  const net = sum - off;\n  return net + tax(net);\n};\n" } });
    json!({
        "loaded": true, "seq": 1, "automations": [],
        "sessions": {
            "s1": session("s1", "p1", "Fix the cart total", 40, "ask", json!([
                { "kind": "user", "id": "u1", "text": "The total is wrong when there's a discount. Can you fix it?", "at": 1 },
                { "kind": "assistant", "id": "a1", "text": "I'll look at how the total is worked out.", "reasoning": "The user says the total is wrong with a discount.", "calls": [], "at": 2 },
                tool("t1", "grep", json!({ "pattern": "total" }), "done", json!({ "output": "src/cart.ts:12" })),
                tool("t2", "read_file", json!({ "path": "src/cart.ts" }), "done", json!({ "output": "export const total = ..." })),
                tool("t3", "run_command", json!({ "command": "npm test" }), "error", json!({ "output": "1 failing" })),
                tool("t4", "edit_file", json!({ "path": "src/cart.ts" }), "done", edit),
                { "kind": "assistant", "id": "a2", "text": reply, "calls": [], "at": 3 },
            ])),
            "s2": session("s2", "p1", "Update the packages", 30, "ask", json!([
                { "kind": "user", "id": "u2", "text": "Update the packages", "at": 1 },
                tool("w1", "run_command", json!({ "command": "npm update --save && rm -rf node_modules/.cache" }), "waiting", json!({})),
            ])),
            "s3": session("s3", "p2", "Search in notes", 20, "plan", json!([
                { "kind": "user", "id": "u3", "text": "Add search", "at": 1 },
                { "kind": "plan", "id": "pl", "plan": "## Search\n\n- Index the titles\n- Show matches as you type", "status": "proposed" },
            ])),
            "s4": session("s4", "p2", "New session", 10, "ask", json!([])),
        },
        "running": { "s2": { "pending": { "toolId": "w1" }, "queue": [] } },
    })
}
