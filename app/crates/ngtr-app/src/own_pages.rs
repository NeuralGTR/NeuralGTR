//! The app's own pages in the browser engine, where there is no web view of the system's (docs/product/desktop-core.md#the-apps-own-pages):
//! diagrams, previews of HTML, Python, the apps of MCP servers, plugins' panels and videos. The engine has a kind for them, `own`, whose
//! pages have no address, keep nothing and reach what their policy names and no more. The window opens and closes them itself. The host
//! only gives the engine its way out, a proxy as for websites, which leads to nothing on this computer or its network.
//!
//! The engine is started for the first page and ends some time after the last.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use everglass::prelude::*;
use everglass::{Feed, WebEvent};
use serde_json::{Value, json};

use crate::desk::Msg;
use crate::engine_pages::{EnginePage, Engines, ToHost, ToWindow, UNSEEN};

/// Its kind, as the host and the engine say it.
pub(crate) const OWN: &str = "own";
/// How long the engine stays without a page: one diagram seldom comes alone, and it takes a moment to start.
const RESTS: Duration = Duration::from_secs(30);
/// How long it has to begin. After that the host is gone, or has no way out for it.
const BEGINS: Duration = Duration::from_secs(60);

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Default)]
enum Life {
    #[default]
    Off,
    /// Asked for. What it is to be told once it is there.
    Starting(Vec<Value>),
    On,
}

/// All there is of them. `Engines` has one.
#[derive(Default)]
pub(crate) struct Own(Mutex<All>);

#[derive(Default)]
struct All {
    life: Life,
    /// The number of the last page, which none gets again.
    last: u32,
    pages: HashMap<u32, Arc<Page>>,
    /// How many times it was asked for.
    starts: u64,
}

impl All {
    /// What the engine is to be told now, and whether it is to be started for it.
    fn tell(&mut self, order: Value) -> (Option<Value>, bool) {
        match &mut self.life {
            Life::On => (Some(order), false),
            Life::Starting(waits) => {
                waits.push(order);
                (None, false)
            }
            Life::Off => {
                self.life = Life::Starting(vec![order]);
                self.starts += 1;
                (None, true)
            }
        }
    }
}

struct Page {
    live: Live,
    feed: Feed,
    now: Mutex<Now>,
}

/// What it was told before the engine had it is told once it does.
enum Now {
    Comes {
        texts: Vec<String>,
        size: Option<LiveEvent>,
        focus: Option<LiveEvent>,
    },
    Here(EnginePage),
}

impl Page {
    /// What a person does on it.
    fn hears(&self, e: LiveEvent) {
        match &mut *held(&self.now) {
            Now::Here(page) => page.hears(&e),
            Now::Comes { size, .. } if matches!(e, LiveEvent::Size { .. }) => *size = Some(e),
            Now::Comes { focus, .. } if matches!(e, LiveEvent::Focus(_)) => *focus = Some(e),
            Now::Comes { .. } => {}
        }
    }

    fn told(&self, text: String) {
        match &mut *held(&self.now) {
            Now::Here(page) => page.says(&text),
            Now::Comes { texts, .. } => texts.push(text),
        }
    }

    /// The engine has it.
    fn came(&self, page: EnginePage) {
        let mut now = held(&self.now);
        if let Now::Comes { texts, size, focus } = &mut *now {
            for e in size.take().iter().chain(focus.take().iter()) {
                page.hears(e);
            }
            for text in texts.drain(..) {
                page.says(&text);
            }
        }
        *now = Now::Here(page);
    }
}

/// The way to them, for a window.
#[derive(Clone)]
pub struct OwnPages {
    engines: Engines,
    host: ToHost,
    window: ToWindow,
}

/// One that is there for as long as something has this.
pub(crate) struct Kept {
    pub n: u32,
    page: Arc<Page>,
    all: OwnPages,
}

impl Kept {
    pub fn live(&self) -> &Live {
        &self.page.live
    }

    pub fn hears(&self, e: LiveEvent) {
        self.page.hears(e);
    }

    pub fn told(&self, text: String) {
        self.page.told(text);
    }
}

impl Drop for Kept {
    fn drop(&mut self) {
        self.all.close(self.n);
    }
}

impl OwnPages {
    pub(crate) fn new(engines: Engines, host: ToHost, window: ToWindow) -> OwnPages {
        OwnPages { engines, host, window }
    }

    /// Opens a page with this HTML. What it says comes as [`Msg::OwnPage`], with its number.
    pub(crate) fn open(&self, html: &str) -> Kept {
        let (live, feed) = Live::new();
        let page = Arc::new(Page {
            live,
            feed,
            now: Mutex::new(Now::Comes {
                texts: Vec::new(),
                size: None,
                focus: None,
            }),
        });
        let size = json!({ "width": UNSEEN.0, "height": UNSEEN.1, "scale": 1 });
        let mut all = held(&self.engines.own().0);
        all.last += 1;
        let n = all.last;
        all.pages.insert(n, page.clone());
        let (now, start) = all.tell(json!({ "open": { "ask": n, "size": size, "html": html } }));
        if let Some(order) = now {
            self.engines.tell_kind(OWN, &order);
        }
        let starts = all.starts;
        drop(all);
        if start {
            let mine = self.clone();
            // It may wait for the host. Its answer is the notice that starts an engine.
            std::thread::spawn(move || {
                (mine.host)(json!({ "kind": OWN, "wanted": true }));
                std::thread::sleep(BEGINS);
                mine.late(starts);
            });
        }
        Kept {
            n,
            page,
            all: self.clone(),
        }
    }

    fn close(&self, n: u32) {
        let mut all = held(&self.engines.own().0);
        let Some(page) = all.pages.remove(&n) else { return };
        if let Now::Here(page) = &*held(&page.now) {
            page.close();
        } else if let Life::Starting(waits) = &mut all.life {
            waits.retain(|w| w["open"]["ask"] != n);
        }
        if !all.pages.is_empty() {
            return;
        }
        let last = all.last;
        drop(all);
        let mine = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(RESTS);
            mine.rest(last);
        });
    }

    fn late(&self, starts: u64) {
        let all = held(&self.engines.own().0);
        if all.starts == starts && matches!(all.life, Life::Starting(_)) {
            self.engines.end_kind(OWN, &self.window);
            drop(all);
            self.engines.own().over(&self.window);
        }
    }

    /// Ends the engine, unless a page came since this one.
    fn rest(&self, last: u32) {
        let mut all = held(&self.engines.own().0);
        if all.last == last && all.pages.is_empty() && !matches!(all.life, Life::Off) {
            all.life = Life::Off;
            // Locked, so that one that is started next isn't the one that ends.
            self.engines.end_kind(OWN, &self.window);
        }
    }
}

impl Own {
    /// What the engine says, which isn't for the host.
    pub(crate) fn heard(&self, engines: &Engines, said: &Value, window: &ToWindow) {
        if said["ended"] == true {
            return self.over(window);
        }
        let Some(number) = said["page"].as_i64().and_then(|n| i32::try_from(n).ok()) else {
            return;
        };
        let said = &said["said"];
        let mut all = held(&self.0);
        match said["said"].as_str().unwrap_or_default() {
            "ready" => {
                if let Life::Starting(waits) = std::mem::replace(&mut all.life, Life::On) {
                    for order in waits {
                        engines.tell_kind(OWN, &order);
                    }
                }
            }
            "opened" => {
                let ask = said["ask"].as_u64().and_then(|n| u32::try_from(n).ok());
                match ask.and_then(|n| all.pages.get(&n)) {
                    Some(page) => {
                        if let Some(there) = engines.take_page(OWN, number, &page.live, &page.feed) {
                            page.came(there);
                        }
                    }
                    // It was closed meanwhile.
                    None => engines.tell_kind(OWN, &json!({ "close": { "page": number } })),
                }
            }
            // Chromium made none. It is taken out as any other, once it is off the screen.
            "refused" if said["what"] == "page" => {
                let ask = said["ask"].as_u64().and_then(|n| u32::try_from(n).ok());
                let n = ask.filter(|n| all.pages.contains_key(n));
                drop(all);
                if let Some(n) = n {
                    window(Msg::OwnPage(n, WebEvent::Gone));
                }
            }
            what => {
                let event = match (what, &said["text"]) {
                    ("message", Value::String(text)) => WebEvent::Message {
                        from: crate::pages::ITSELF.to_owned(),
                        text: text.clone(),
                    },
                    ("crashed" | "closed", _) => WebEvent::Gone,
                    // More than the engine passes on: what the page was asked for never comes.
                    ("refused", _) if said["what"] == "message" => WebEvent::Gone,
                    ("refused", _) if said["what"] == "address" => {
                        WebEvent::Refused(WebAsk::Go(said["url"].as_str().unwrap_or_default().to_owned()))
                    }
                    _ => return,
                };
                let is = |p: &Arc<Page>| matches!(&*held(&p.now), Now::Here(there) if there.number() == number);
                let n = all.pages.iter().find(|(_, p)| is(p)).map(|(n, _)| *n);
                drop(all);
                if let Some(n) = n {
                    window(Msg::OwnPage(n, event));
                }
            }
        }
    }

    /// The engine is gone, and its pages with it. One that never began says that this computer has none.
    pub(crate) fn over(&self, window: &ToWindow) {
        let (life, pages) = {
            let mut all = held(&self.0);
            (std::mem::take(&mut all.life), std::mem::take(&mut all.pages))
        };
        for n in pages.into_keys() {
            window(Msg::OwnPage(
                n,
                match life {
                    Life::On => WebEvent::Gone,
                    _ => WebEvent::Failed("The browser engine didn't start.".to_owned()),
                },
            ));
        }
    }
}
