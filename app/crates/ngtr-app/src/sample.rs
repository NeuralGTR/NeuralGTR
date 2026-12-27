//! A host that isn't there, with made-up sessions, for the tests and for looking at the window without one
//! (`cargo run -p ngtr-app --example sample`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Proxy;
use ngtr_client::State;
use ngtr_protocol::HostView;
use serde_json::{Value, json};

use crate::account_settings::AccountAsk;
use crate::attach::Handed;
use crate::chats::Asked;
use crate::code_settings::CodingAsk;
use crate::control_settings::ControlAsk;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::joins::JoinAsk;
use crate::mention::Half;
use crate::overview::Fact;
use crate::panes::PaneAsk;
use crate::plugins_settings::PlugAsk;
use crate::projects::Ask as ProjectAsk;
use crate::share::Ask as ShareAsk;
use crate::skills::SkillAsk;
use crate::skills_settings::SkillsAsk;

const PATHS: &str = "README.md\ndocs/costs.xlsx\ndocs/opening.pptx\ndocs/plan.docx\npackage.json\nsrc/cart.test.ts\nsrc/cart.ts\nsrc/lib/money.ts\nsrc/lib/my notes.md";
const DIFF: &str = "diff --git a/src/cart.ts b/src/cart.ts\nindex 1a2b3c4..5d6e7f8 100644\n--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1,3 +1,5 @@\n-export const total = (sum: number, off: number) =>\n-  sum + tax(sum) - off;\n+export const total = (sum: number, off: number) => {\n+  const net = sum - off;\n+  return net + tax(net);\n+};\n \ndiff --git a/src/lib/money.ts b/src/lib/money.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/lib/money.ts\n@@ -0,0 +1 @@\n+export const round = (n: number) => Math.round(n * 100) / 100;\n";

/// What the window asked, and a way to say something as the host.
#[derive(Clone, Default)]
pub struct Stage {
    pub asked: Arc<Mutex<Vec<Out>>>,
    to: Arc<Mutex<Option<Proxy<Msg>>>>,
    /// Also answers for a session's read-only link, as the account's service would.
    pub links: Arc<AtomicBool>,
    /// What it answers when it is asked to read a chart or a question, as in `fixtures/visuals.json`.
    pub visuals: Arc<Mutex<Vec<Value>>>,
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
    desk_with(language, view, None)
}

/// The same with a host that has chats too: a `ChatState` as JSON, such as `chats_sample::talk`.
pub fn desk_with(language: &str, view: Value, chats: Option<Value>) -> (Desk, Stage) {
    let stage = Stage::default();
    let mine = stage.clone();
    let view: Arc<HostView> = Arc::new(serde_json::from_value(view).expect("a view as the host writes it"));
    let connect = Box::new(move |to: Proxy<Msg>| {
        *mine.to.lock().expect("no test panics while it holds this") = Some(to.clone());
        to.send(Msg::View(view));
        to.send(Msg::State(State::Live { attempt: 0 }));
        if chats.is_some() {
            // The program around the window says how its updates are.
            let update = crate::chats_sample::update(json!({}));
            to.send(Msg::Notice(crate::about_settings::UPDATES.to_owned(), update));
        }
        let (asked, links, visuals) = (mine.asked, mine.links, mine.visuals);
        Box::new(move |mut out: Out| {
            let window = asked_by(&mut out);
            if chats.is_none() && matches!(out, Out::Call(Tag::Chat(Asked::State), ..)) {
                to.send(Msg::Reply(Tag::Chat(Asked::State), Err("This host has no chats.".to_owned())));
            }
            let reply = match &out {
                Out::Call(Tag::Chat(Asked::State), ..) => chats.clone().map(|c| (Tag::Chat(Asked::State), c)),
                Out::Call(Tag::Chat(Asked::Offers), ..) => Some((Tag::Chat(Asked::Offers), crate::chats_sample::answered("skills"))),
                Out::Call(Tag::Chat(Asked::Providers), ..) => Some((Tag::Chat(Asked::Providers), crate::chats_sample::providers())),
                Out::Call(tag @ Tag::Chat(Asked::Skills(ask)), _, arg) => match ask {
                    SkillsAsk::All => Some((tag.clone(), crate::chats_sample::skills())),
                    SkillsAsk::Catalogs => Some((tag.clone(), crate::chats_sample::catalogs())),
                    SkillsAsk::Text(_) => {
                        let name = arg.as_ref().map(|a| a["name"].clone());
                        Some((
                            tag.clone(),
                            json!({ "name": name, "description": "What it is for", "body": "1. Ask who it is for." }),
                        ))
                    }
                    _ => None,
                },
                Out::Call(tag @ Tag::Chat(Asked::Coding(CodingAsk::Hooks)), ..) => {
                    Some((tag.clone(), crate::chats_sample::coded("code.hooks")))
                }
                Out::Call(tag @ Tag::Chat(Asked::Coding(CodingAsk::Servers | CodingAsk::SignIns)), ..) => {
                    Some((tag.clone(), crate::chats_sample::coded("code.mcp")))
                }
                Out::Call(tag @ Tag::Chat(Asked::Control(ControlAsk::Approvals)), ..) => {
                    Some((tag.clone(), crate::chats_sample::answered("approvals")))
                }
                Out::Call(tag @ Tag::Chat(Asked::Voices), ..) => Some((tag.clone(), crate::chats_sample::answered("voice.choices"))),
                Out::Call(tag @ Tag::Chat(Asked::Join(asked)), ..) => match asked {
                    JoinAsk::Plugin(PlugAsk::List) => Some((tag.clone(), crate::chats_sample::answered("code.plugins"))),
                    JoinAsk::Browser(_) => Some((tag.clone(), crate::chats_sample::browser())),
                    JoinAsk::Phones => Some((tag.clone(), crate::chats_sample::answered("code.phones"))),
                    JoinAsk::Plan => Some((tag.clone(), json!({ "status": "signed-out" }))),
                    JoinAsk::Computers => Some((tag.clone(), crate::chats_sample::answered("computers"))),
                    JoinAsk::Shares(false) => Some((tag.clone(), crate::chats_sample::answered("model-shares"))),
                    JoinAsk::Anywhere => Some((tag.clone(), crate::chats_sample::answered("anywhere"))),
                    _ => None,
                },
                Out::Call(Tag::Chat(Asked::Engines), ..) => Some((Tag::Chat(Asked::Engines), crate::chats_sample::engines())),
                Out::Call(tag @ Tag::Chat(Asked::Account(asked)), ..) => match asked {
                    AccountAsk::Page => Some((tag.clone(), crate::chats_sample::answered("account.page"))),
                    AccountAsk::Activity => Some((tag.clone(), crate::chats_sample::answered("account.activity"))),
                    _ => None,
                },
                Out::Call(tag @ Tag::Chat(Asked::Awake(None)), ..) => {
                    Some((tag.clone(), json!({ "ok": true, "value": { "mode": "working" } })))
                }
                Out::Call(tag @ Tag::Chat(Asked::Counting(None) | Asked::AtLogin(None) | Asked::InMenu(None)), ..) => {
                    Some((tag.clone(), json!({ "ok": true, "value": true })))
                }
                Out::Call(Tag::Chat(Asked::Devices), ..) => Some((Tag::Chat(Asked::Devices), crate::chats_sample::devices())),
                Out::Call(tag @ Tag::Chat(Asked::Project(ask)), ..) => match ask {
                    ProjectAsk::People(_) => Some((tag.clone(), crate::chats_sample::people())),
                    ProjectAsk::Computer => Some((tag.clone(), crate::chats_sample::computer())),
                    ProjectAsk::Folders => Some((tag.clone(), projects())),
                    ProjectAsk::Files(_) | ProjectAsk::Made(_) => None,
                },
                Out::Call(tag @ Tag::Chat(Asked::Share(_, ShareAsk::People)), ..) => Some((tag.clone(), crate::chats_sample::people())),
                Out::Call(Tag::Projects, ..) => Some((Tag::Projects, projects())),
                Out::Call(Tag::Models, ..) => Some((
                    Tag::Models,
                    json!([{ "id": "gpt-oss-20b", "title": "GPT-OSS 20B", "context_length": 131_072 }, { "id": "qwen3.8-27b", "title": "Qwen3.8 27B", "context_length": 65_536, "vision": true }]),
                )),
                Out::Call(Tag::Commands(p), ..) => {
                    let menu: Value = serde_json::from_str(include_str!("../../../fixtures/slash.json")).expect("a recorded menu");
                    Some((Tag::Commands(p.clone()), menu["commands"].clone()))
                }
                Out::Call(Tag::Mentionable(half, p), ..) => {
                    let list = match half {
                        Half::Files => json!([
                            "src/cart.ts",
                            "src/cart.test.ts",
                            "src/lib/money.ts",
                            "src/lib/my notes.md",
                            "package.json",
                            "README.md"
                        ]),
                        Half::References => {
                            json!({ "references": [{ "name": "docs", "source": "~/NeuralGTR Code/shop-docs" }], "notes": [] })
                        }
                    };
                    Some((Tag::Mentionable(*half, p.clone()), list))
                }
                Out::Call(Tag::Pane(ask, p), _, arg) => {
                    let known = match ask {
                        PaneAsk::Paths => json!(PATHS.split('\n').collect::<Vec<_>>()),
                        PaneAsk::Diff => json!(DIFF),
                        PaneAsk::Repo => json!({ "output": "On branch main" }),
                        PaneAsk::Commit => json!({ "output": "", "exitCode": 0 }),
                        PaneAsk::Undo => json!(""),
                        PaneAsk::Picture(..) if arg.as_ref().is_some_and(|a| a["picture"] == "docs/logo.svg") => json!({
                            "state": "file", "kind": "image", "changed": 1, "note": null, "data": { "$bytes": STANDARD.encode(LOGO) }
                        }),
                        PaneAsk::Picture(..) => json!({ "state": "none", "words": "This file can't be previewed." }),
                        PaneAsk::Preview(_) => preview(arg.as_ref().and_then(|a| a["path"].as_str()).unwrap_or_default()),
                    };
                    Some((Tag::Pane(*ask, p.clone()), known))
                }
                Out::Call(Tag::Plugins(p), ..) => Some((Tag::Plugins(p.clone()), plugins(p))),
                Out::Call(Tag::Fact(fact, p), ..) => {
                    let known = match fact {
                        Fact::Instructions => json!("# shop"),
                        Fact::Git => json!({ "output": "On branch main" }),
                        Fact::Hooks => json!({ "user": [], "userError": null, "project": null }),
                        Fact::Servers if p == "p2" => json!({
                            "user": [
                                { "type": "http", "name": "issues", "url": "https://mcp.example/issues", "needsSignIn": true },
                                { "type": "http", "name": "wiki", "url": "https://mcp.example/wiki", "signedIn": true }
                            ],
                            "userError": null, "project": null
                        }),
                        Fact::Servers => json!({ "user": [], "userError": null, "project": null }),
                        Fact::Background => json!([]),
                        Fact::Rules => json!([
                            { "rule": "allow command(npm test)", "effect": "allow", "target": "command(npm test)" },
                            { "rule": "deny command(git push *)", "effect": "deny", "target": "command(git push *)" }
                        ]),
                    };
                    Some((Tag::Fact(*fact, p.clone()), known))
                }
                Out::Call(Tag::Link(at), _, Some(ask)) if links.load(Ordering::Relaxed) => {
                    let there = ask["type"] == "session-link.share" || ask["type"] == "session-link.new";
                    let link = there.then(|| {
                        json!({ "id": "cs1", "url": "https://neuralgtr.example/share/made-up", "diffs": ask["diffs"] == true,
                            "sessionUpdatedAt": i64::MAX, "removed": null })
                    });
                    Some((Tag::Link(*at), json!(link)))
                }
                Out::Call(Tag::Info, ..) => Some((Tag::Info, json!({ "sandbox": true, "platform": "linux" }))),
                Out::Call(Tag::Settings, ..) => Some((
                    Tag::Settings,
                    json!({ "settings": { "defaultMode": "auto-edit", "computer": false } }),
                )),
                Out::Call(Tag::AutomationWords(ask), _, arg) => {
                    Some((Tag::AutomationWords(*ask), automation_words(arg.as_ref().unwrap_or(&Value::Null))))
                }
                Out::Call(tag @ Tag::Visual(_), _, Some(ask)) => {
                    let known = visuals.lock().expect("no test panics while it holds this");
                    known.iter().find(|v| v["ask"] == *ask).map(|v| (tag.clone(), v["value"].clone()))
                }
                Out::Call(Tag::Skill(ask, p), _, arg) => {
                    skills(ask, arg.as_ref().unwrap_or(&Value::Null)).map(|v| (Tag::Skill(ask.clone(), p.clone()), v))
                }
                Out::Call(Tag::Editors, ..) => Some((Tag::Editors, json!([{ "id": "code", "name": "VS Code" }]))),
                Out::Call(Tag::Worktree(p), ..) => Some((
                    Tag::Worktree(p.clone()),
                    json!({ "id": "w9", "name": "shop", "root": "/home/sam/NeuralGTR Code/.worktrees/shop-1", "network": true, "addedAt": 3, "worktreeOf": p, "branch": "ngtr/session-1" }),
                )),
                Out::Read {
                    files, images, taken, to, ..
                } => read(files, *images, taken).map(|v| (to.clone(), v)),
                Out::Call(Tag::Terminal(project, does), channel, arg) => {
                    shell(&to, project, channel, arg.as_ref()).map(|v| (Tag::Terminal(project.clone(), *does), v))
                }
                _ => None,
            };
            if let Some((tag, value)) = reply {
                let tag = match window {
                    Some(window) => Tag::Of(window, Box::new(tag)),
                    None => tag,
                };
                to.send(Msg::Reply(tag, Ok(value)));
            }
            asked.lock().expect("no test panics while it holds this").push(out);
        }) as Box<dyn Fn(Out)>
    });
    (Desk::new(language, connect), stage)
}

/// The window besides the main one that asked, which is taken out of the tag.
fn asked_by(out: &mut Out) -> Option<Arc<str>> {
    let (Out::Order(tag, _) | Out::Call(tag, ..) | Out::Offer(tag, _) | Out::Read { to: tag, .. }) = out else {
        return None;
    };
    match std::mem::replace(tag, Tag::Done) {
        Tag::Of(window, asked) => {
            *tag = *asked;
            Some(window)
        }
        asked => {
            *tag = asked;
            None
        }
    }
}

/// A shell that knows `npm test`, `sleep` (which goes on until it is stopped) and `vim`.
fn shell(to: &Proxy<Msg>, project: &str, channel: &str, arg: Option<&Value>) -> Option<Value> {
    let say = |added: &str, busy: bool, screen: Value| {
        let said = json!({ "project": project, "added": added, "busy": busy, "alive": channel != "code:terminal-close", "cwd": "/home/sam/shop/src", "code": null, "screen": screen });
        to.send(Msg::Notice("code:terminal".to_owned(), said));
    };
    let vim = |mode: &str| {
        let mut lines = vec![
            "export const total = (sum, off) => {",
            "  const net = sum - off;",
            "  return net + tax(net);",
            "};",
        ];
        lines.extend(std::iter::repeat_n("~", 12));
        lines.push(mode);
        json!({ "lines": lines, "cursor": [1, 8], "cols": 80, "rows": 17 })
    };
    match channel {
        "code:terminal-open" => {
            return Some(
                json!({ "output": "", "cwd": "/home/sam/shop", "busy": false, "alive": true, "code": null, "network": true, "pty": true, "screen": null }),
            );
        }
        "code:terminal-input" => match arg?["line"].as_str()? {
            "npm test" => say(
                "$ npm test\n\u{1b}[32m✓\u{1b}[0m cart › adds the tax\n\u{1b}[32m✓\u{1b}[0m cart › takes the discount off first\n\n10%\r60%\r2 tests passed in 0.4 s\n",
                false,
                Value::Null,
            ),
            "vim" => say("$ vim src/cart.ts\n", true, vim("\"src/cart.ts\" 4L, 98B")),
            line => say(&format!("$ {line}\n"), line.starts_with("sleep"), Value::Null),
        },
        "code:terminal-keys" if arg?["data"] == "i" => say("", true, vim("-- INSERT --")),
        "code:terminal-keys" if arg?["data"] == "\u{3}" => say("", false, Value::Null),
        "code:terminal-close" => say("", false, Value::Null),
        "code:terminal-interrupt" => say("^C\n", false, Value::Null),
        _ => {}
    }
    Some(json!(true))
}

/// What the host makes of files: pictures by their ending, the rest as text. It takes its time with one in `/slow`.
fn read(files: &[Handed], images: bool, taken: &[String]) -> Option<Value> {
    let (mut all, mut mention, mut error) = (Vec::new(), Vec::new(), Value::Null);
    for f in files {
        let name = match f {
            Handed::File(p) if p.starts_with("/slow") => return None,
            Handed::File(p) => p.file_name()?.to_string_lossy().into_owned(),
            Handed::Picture(_) => format!("pasted-image-{}.png", taken.len() + 1),
        };
        if name.ends_with(".png") {
            if images {
                all.push(picture(&name));
                mention.push(name);
            } else {
                error = json!(format!("{name}: this model can't read images."));
            }
        } else {
            all.push(document(&name, 2_300, false));
        }
    }
    Some(json!({ "attachments": all, "mention": mention, "error": error }))
}

fn document(name: &str, size: usize, cut: bool) -> Value {
    let kind = if name.ends_with(".pdf") { "pdf" } else { "text" };
    json!({ "id": format!("f-{name}"), "name": name, "size": size, "kind": kind, "text": "...", "truncated": cut })
}

/// A cart with lines and a total, as far as a small picture shows.
fn picture(name: &str) -> Value {
    const W: u32 = 160;
    const H: u32 = 128;
    let ink = |x: u32, y: u32| match (x, y) {
        (_, 0..24) => [30, 90, 200, 255],
        (14..=110, 40..=48 | 60..=68 | 80..=88) => [170, 175, 185, 255],
        (120..=146, 100..=112) => [210, 60, 50, 255],
        _ => [246, 247, 250, 255],
    };
    let pixels: Vec<u8> = (0..H).flat_map(|y| (0..W).flat_map(move |x| ink(x, y))).collect();
    let png = ngtr_pictures::png(W, H, &pixels, W).expect("a picture of this size");
    json!({ "id": format!("f-{name}"), "name": name, "size": png.len(), "kind": "image", "text": "", "truncated": false,
        "dataUrl": format!("data:image/png;base64,{}", STANDARD.encode(png)) })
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
                { "kind": "user", "id": "u1", "text": "The total is wrong when there's a discount, see @cart.png. Can you fix it?", "at": 1,
                    "attachments": [picture("cart.png"), document("checkout.log", 148_000, true)] },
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
        "running": { "s2": { "pending": { "toolId": "w1", "ask": "q1" }, "queue": [] } },
    })
}

/// `app:automations`, for any schedule the same.
fn automation_words(arg: &Value) -> Value {
    let list = arg["list"].as_array().into_iter().flatten().map(|a| {
        let runs = a["runs"].as_array().map_or(0, Vec::len);
        let next = a["nextAt"].is_number().then_some("Wed 9:00 AM");
        let script = a["script"].as_str().map(|s| format!("bash {s}"));
        let words = json!({ "schedule": "Weekdays at 09:00", "next": next, "script": script, "runs": vec!["Dec 21, 2026, 9:00 AM"; runs] });
        (a["id"].as_str().unwrap_or_default().to_owned(), words)
    });
    let draft = (!arg["draft"].is_null()).then(|| match arg["draft"]["minutes"].as_u64() {
        Some(n) if n < 15 => json!({ "error": "An automation runs at most every 15 minutes." }),
        _ => json!({ "words": "Weekdays at 09:00", "runs": ["Wednesday, December 23 at 9:00 AM", "Thursday, December 24 at 9:00 AM", "Friday, December 25 at 9:00 AM"] }),
    });
    json!({ "list": list.collect::<serde_json::Map<_, _>>(), "draft": draft, "days": ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "timeZone": "Europe/Berlin", "zones": ["UTC", "Europe/Berlin", "Europe/Paris"] })
}

/// Every group of skills, with one of the user's own that replaces a built-in one.
fn skills(ask: &SkillAsk, arg: &Value) -> Option<Value> {
    Some(match ask {
        SkillAsk::List => json!([
            { "name": "release", "description": "Cut a release: bump the version, update the changelog, tag it.", "source": "project" },
            { "name": "review", "description": "", "source": "user" },
            { "name": "tickets:triage", "description": "Sort the new tickets by how urgent they are", "source": "mcp" },
            { "name": "init", "description": "Write or improve the project's AGENTS.md", "source": "built-in" },
            { "name": "review", "description": "Review changes and report findings", "source": "built-in" },
        ]),
        SkillAsk::Off => json!({ "skillsOff": arg.get("skillsOff").cloned().unwrap_or_else(|| json!(["init"])) }),
        SkillAsk::Text(_) => {
            json!({ "name": arg["name"], "description": "What it is for", "body": "1. Read the project.\n2. Write it down." })
        }
        SkillAsk::Done(..) => json!(true),
        SkillAsk::Written(_) => json!({ "name": "meals", "description": "Plan meals", "body": "1. Ask about diet." }),
    })
}

/// The shop's logo, which names its own size.
const LOGO: &str = "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='48'><rect width='160' height='48' rx='12' fill='#1e5ac8'/><text x='80' y='31' text-anchor='middle' font-family='system-ui' font-weight='600' font-size='20' fill='white'>The shop</text></svg>";

/// A file of each kind, by its ending.
fn preview(path: &str) -> Value {
    match path.rsplit_once('.').map(|p| p.1) {
        Some("md") => json!({ "state": "file", "kind": "markdown", "changed": 1, "note": null,
            "text": "# Shop\n\n![Our logo](docs/logo.svg) ![Build](https://example.com/build.svg)\n\nA small shop, with **tax** on the total.\n\n- `cart.ts` adds up\n- see [the rules](https://example.com/tax)\n\n```ts\nconst net = sum - off; // what is left once the discount is taken off, before tax\n```\n" }),
        // As the host really read them.
        Some(end @ ("docx" | "xlsx" | "pptx")) => {
            let at = ["docx", "xlsx", "pptx"].iter().position(|e| *e == end).unwrap_or(0);
            let line = include_str!("../../../fixtures/office.json").lines().nth(at).unwrap_or("null");
            let mut file: Value = serde_json::from_str(line).unwrap_or_default();
            (file["state"], file["changed"]) = (json!("file"), json!(1));
            file
        }
        Some("json") => json!({ "state": "none", "words": "This file can't be previewed." }),
        _ => json!({ "state": "file", "kind": "text", "changed": 1, "note": "Showing the first 1 MB.",
            "text": "// Adds up a cart.\nexport const total = (sum: number, off: number) => {\n  const net = sum - off;\n  return net + tax(net);\n};\n" }),
    }
}

/// As `code:plugins` answers: the second project has some.
fn plugins(project: &str) -> Value {
    let all = json!([
        { "id": "notes", "scope": "user", "name": "Team notes", "dir": "/plugins/notes", "approved": true, "slots": [
            { "slot": "composer", "label": "Write a note", "prompt": "Write a note about what changed." },
            { "slot": "inspector", "title": "How we work", "markdown": "Notes go in **docs/**, one file each." },
            { "slot": "panel", "id": "board", "title": "Board", "file": "board.html", "place": "inspector" }
        ] },
        { "id": "lint", "scope": "project", "name": "Lint", "dir": "/notes/.neuralgtr/plugins/lint", "approved": true, "slots": [] },
        { "id": "dusk", "scope": "project", "name": "Dusk", "dir": "/notes/.neuralgtr/plugins/dusk", "approved": false },
        { "id": "old", "scope": "project", "name": "Old", "dir": "/notes/.neuralgtr/plugins/old", "approved": false, "error": "plugin.json isn't valid JSON." }
    ]);
    json!({ "plugins": if project == "p2" { all } else { json!([]) } })
}
