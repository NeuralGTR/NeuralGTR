//! The pages of the browser engine (docs/product/desktop-core.md#the-browser-engine) in the app's window. The host says what they
//! do (`desktop/src/app-host/engine-pages.ts`); this starts the engine for it and carries what both say, away from the window,
//! which only gets a picture to show and a way to tell a page what a person does on it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use everglass::prelude::*;
use everglass::{Feed, Frame, Order, Rect};
use ngtr_engine::{Engine, Heard};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::Msg;
use crate::engine_input::Hands;

/// The size of a page that nobody sees (`UNSEEN` in `engine-pages.ts`).
const UNSEEN: (u32, u32) = (1280, 860);
/// How tall a line is where an input method shows its words, until the page says it.
const LINE: f64 = 20.0;

/// What goes to the host, as the argument of `app:engine-said`. It may wait for the host, so it is called on an engine's own thread.
pub type ToHost = Arc<dyn Fn(Value) + Send + Sync>;
/// What goes to the window.
pub type ToWindow = Arc<dyn Fn(Msg) + Send + Sync>;

/// `EngineNotice` in `engine-pages.ts`.
#[derive(Deserialize)]
#[serde(untagged)]
enum Notice {
    /// The password of its proxy is in it, so it is never written down.
    Start {
        kind: String,
        start: Value,
    },
    Tell {
        kind: String,
        tell: Value,
    },
    Page {
        kind: String,
        page: i32,
        view: Arc<str>,
    },
}

/// A page as the window has it.
#[derive(Clone)]
pub struct EnginePage {
    pub(crate) live: Live,
    page: i32,
    engine: Arc<Engine>,
    hands: Arc<Mutex<Hands>>,
    /// As the engine was told last.
    seen: Arc<AtomicBool>,
}

impl EnginePage {
    /// What a person did on it.
    pub(crate) fn hears(&self, e: &LiveEvent) {
        for order in held(&self.hands).orders(self.page, e) {
            self.engine.tell(&order);
        }
    }

    /// Whether a window shows it. Chromium keeps the pictures of few pages, so the others are hidden. They go on, and the agent
    /// uses them all the same.
    pub(crate) fn seen(&self, yes: bool) {
        let page = self.page;
        if self.seen.swap(yes, Ordering::Relaxed) == yes {
            return;
        }
        if yes {
            // Its size comes from the window.
            return self.engine.tell(&json!({ "hide": { "page": page, "on": false } }));
        }
        *held(&self.hands) = Hands::default();
        self.engine.tell(&json!({ "focus": { "page": page, "on": false } }));
        let size = json!({ "width": UNSEEN.0, "height": UNSEEN.1, "scale": 1 });
        self.engine.tell(&json!({ "size": { "page": page, "size": size } }));
        self.engine.tell(&json!({ "hide": { "page": page, "on": true } }));
    }
}

/// The element of a page. Each has its own, as each is told its size and the keyboard when it comes.
pub(crate) fn key(view: &str) -> String {
    format!("engine-page-{view}")
}

/// One in the engine, from the moment that says it is there.
struct There {
    live: Live,
    feed: Feed,
    hands: Arc<Mutex<Hands>>,
    /// The host's name for it, once that is known.
    view: Option<Arc<str>>,
}

type Pages = Arc<Mutex<HashMap<i32, There>>>;

struct Running {
    engine: Arc<Engine>,
    pages: Pages,
    /// Another took its place, and the host has forgotten this one.
    old: Arc<AtomicBool>,
}

impl Running {
    fn forgotten(self, window: &ToWindow, ending: &Mutex<Vec<Arc<Engine>>>) {
        self.old.store(true, Ordering::Relaxed);
        gone(&self.pages, window);
        self.engine.stop();
        let mut ending = held(ending);
        ending.retain(|e| !e.gone());
        ending.push(self.engine);
    }
}

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The engines of the app: one for the user's own pages, one for websites.
#[derive(Clone)]
pub struct Engines(Arc<Inner>);

struct Inner {
    program: PathBuf,
    running: Mutex<HashMap<String, Running>>,
    /// Those that were told to end, for `close` to wait for.
    ending: Mutex<Vec<Arc<Engine>>>,
}

impl Engines {
    /// `program`: `ngtr-browser`, by its full path.
    pub fn new(program: PathBuf) -> Engines {
        Engines(Arc::new(Inner {
            program,
            running: Mutex::default(),
            ending: Mutex::default(),
        }))
    }

    /// What the host says of its engines (`app:engine`).
    pub fn told(&self, notice: Value, host: &ToHost, window: &ToWindow) {
        match Notice::deserialize(notice) {
            Ok(Notice::Start { kind, start }) => self.start(kind, start, host, window),
            Ok(Notice::Tell { kind, tell }) => {
                if let Some(r) = held(&self.0.running).get(&kind) {
                    r.engine.tell(&tell);
                }
            }
            Ok(Notice::Page { kind, page, view }) => {
                let running = held(&self.0.running);
                let Some(r) = running.get(&kind) else { return };
                let mut pages = held(&r.pages);
                let Some(there) = pages.get_mut(&page) else { return };
                there.view = Some(view.clone());
                let shown = EnginePage {
                    live: there.live.clone(),
                    page,
                    engine: r.engine.clone(),
                    hands: there.hands.clone(),
                    seen: Arc::new(AtomicBool::new(true)),
                };
                // Until a window shows it.
                shown.seen(false);
                window(Msg::EnginePage(view, Some(shown)));
            }
            // A newer host's.
            Err(_) => {}
        }
    }

    fn start(&self, kind: String, start: Value, host: &ToHost, window: &ToWindow) {
        let (pages, old) = (Pages::default(), Arc::new(AtomicBool::new(false)));
        let heard = {
            let (kind, pages, old, host, window) = (kind.clone(), pages.clone(), old.clone(), host.clone(), window.clone());
            move |what: Heard<'_>| {
                let more = match what {
                    Heard::Picture(page, p) => {
                        let frame = Frame::pixels(p.width, p.height, p.width as usize * 4, Order::Bgra, p.rows);
                        if let (Some(there), Ok(frame)) = (held(&pages).get(&page), frame) {
                            there.feed.show(frame);
                        }
                        return;
                    }
                    Heard::Tools(page, message) => json!({ "page": page, "tools": message }),
                    Heard::Said(page, said) => {
                        if !news(&pages, page, &said, &window) {
                            return;
                        }
                        json!({ "page": page, "said": said })
                    }
                    Heard::Ended => {
                        gone(&pages, &window);
                        json!({ "ended": true })
                    }
                };
                if !old.load(Ordering::Relaxed) {
                    let mut all = more;
                    all["kind"] = kind.as_str().into();
                    host(all);
                }
            }
        };
        match Engine::start(&self.0.program, start, heard) {
            Ok(engine) => {
                let now = Running {
                    engine: Arc::new(engine),
                    pages,
                    old,
                };
                // The host is another one, or was told that this one ended.
                let before = held(&self.0.running).insert(kind, now);
                if let Some(before) = before {
                    before.forgotten(window, &self.0.ending);
                }
            }
            Err(_) => {
                let host = host.clone();
                std::thread::spawn(move || host(json!({ "kind": kind, "ended": true })));
            }
        }
    }

    /// The host is gone, and what it had in them with it.
    pub fn stop(&self, window: &ToWindow) {
        let all: Vec<Running> = held(&self.0.running).drain().map(|(_, r)| r).collect();
        for r in all {
            r.forgotten(window, &self.0.ending);
        }
    }

    /// Ends them all, and waits until they are gone, also those that were told to end before.
    pub fn close(&self) {
        let mut all: Vec<Arc<Engine>> = held(&self.0.running).drain().map(|(_, r)| r.engine).collect();
        all.append(&mut held(&self.0.ending));
        std::thread::scope(|s| {
            for engine in &all {
                s.spawn(|| engine.close());
            }
        });
    }
}

fn gone(pages: &Pages, window: &ToWindow) {
    let all: Vec<There> = held(pages).drain().map(|(_, p)| p).collect();
    for view in all.into_iter().filter_map(|p| p.view) {
        window(Msg::EnginePage(view, None));
    }
}

/// What is for the window in what the engine says. False when the host has no use for it.
fn news(pages: &Pages, page: i32, said: &Value, window: &ToWindow) -> bool {
    let mut all = held(pages);
    let number = |name: &str| said[name].as_f64().unwrap_or_default();
    match said["said"].as_str().unwrap_or_default() {
        "opened" => {
            let (live, feed) = Live::new();
            let hands = Arc::default();
            all.insert(
                page,
                There {
                    live,
                    feed,
                    hands,
                    view: None,
                },
            );
        }
        "closed" => {
            let view = all.remove(&page).and_then(|p| p.view);
            drop(all);
            if let Some(view) = view {
                window(Msg::EnginePage(view, None));
            }
        }
        "pointer" => {
            if let Some(p) = all.get(&page) {
                p.feed.point(pointer(said["shape"].as_str().unwrap_or_default()));
            }
            return false;
        }
        // Without a place an input method can't begin, and the page only says one once it has.
        "writes" => {
            if let Some(p) = all.get(&page) {
                let at = held(&p.hands).pressed;
                p.feed
                    .caret((said["on"] == true).then(|| Rect::new(at.x, at.y - LINE / 2.0, at.x, at.y + LINE / 2.0)));
            }
            return false;
        }
        "caret" => {
            if let Some(p) = all.get(&page) {
                let (x, y) = (number("x"), number("y"));
                p.feed.caret(Some(Rect::new(x, y, x + number("width"), y + number("height"))));
            }
            return false;
        }
        _ => {}
    }
    true
}

/// By the names that CSS has for them (`shape` in `app/browser/src/engine.rs`).
fn pointer(shape: &str) -> Pointer {
    match shape {
        "pointer" => Pointer::Hand,
        "text" => Pointer::Text,
        "crosshair" => Pointer::Cross,
        "grab" | "move" => Pointer::Grab,
        "grabbing" => Pointer::Grabbing,
        "not-allowed" => Pointer::No,
        "ew-resize" | "col-resize" => Pointer::ResizeX,
        "ns-resize" | "row-resize" => Pointer::ResizeY,
        _ => Pointer::Arrow,
    }
}
