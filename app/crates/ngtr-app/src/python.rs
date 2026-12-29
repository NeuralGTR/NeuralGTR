//! Python in chats (`docs/product/desktop-core.md#python`). Like the web app it runs in a browser's worker, so the host's page
//! (`desktop/src/app-host/python.ts`) runs it in the system's web view, a point large, and says what it printed. The page is a
//! stranger's as soon as code ran in it: it can only answer for a run it was given.

use std::sync::Arc;

use everglass::WebEvent;
use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::pages;

/// The seconds the page has to begin.
const PATIENCE: f64 = 20.0;
/// How long it stays after a run: Python takes a while to load, and what was defined is still there for the next.
const REST: f64 = 600.0;
/// `MAX_OUTPUT` in `python-runner.ts`, in bytes, with room for its last line and for how JSON writes it.
const MOST: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone)]
pub enum Pythoning {
    Page(WebEvent),
    /// The page of this turn should have begun by now.
    Late(u64),
    /// Nothing ran since this many runs.
    Rested(u64),
}

#[derive(Debug, Default, PartialEq)]
enum Page {
    #[default]
    Away,
    Begins,
    Here,
}

#[derive(Debug, Default)]
pub(crate) struct Python {
    /// The host's page; none where the system shows none.
    given: Option<Arc<str>>,
    page: Page,
    /// Counts the pages, so that one starts anew.
    turn: u64,
    /// Told to the page once it is there.
    waiting: Vec<(u64, Value)>,
    /// What runs, by the host's ids.
    runs: Vec<u64>,
    /// Counts the runs.
    count: u64,
}

/// What the host wants done.
#[derive(Deserialize)]
struct Order {
    id: u64,
    code: Option<String>,
    #[serde(default)]
    stop: bool,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Says {
    Ready {
        ready: bool,
    },
    Ran {
        id: u64,
        ok: bool,
        #[serde(default)]
        unavailable: bool,
        output: String,
    },
}

impl Python {
    fn key(&self) -> String {
        format!("python-{}", self.turn)
    }
}

impl Desk {
    /// Tells the host whether Python can run here; it gives the page.
    pub(crate) fn offer_python(&mut self, able: bool) {
        // What ran is over, as far as the host is concerned.
        self.python = Python {
            turn: self.python.turn + 1,
            count: self.python.count,
            ..Python::default()
        };
        self.chats.setup.no_python = !able;
        self.out(Out::Call(
            Tag::Python,
            "app:python",
            Some(json!({ "able": able, "engine": self.shower.in_engine() })),
        ));
    }

    pub(crate) fn python_given(&mut self, answer: &Value) {
        self.python.given = answer["page"].as_str().map(Arc::from);
    }

    /// The page, while it is needed. It goes nowhere and opens nothing: what isn't allowed is refused.
    pub(crate) fn python_page(&self) -> Option<El<Msg>> {
        let mine = &self.python;
        let page = mine.given.as_ref().filter(|_| mine.page != Page::Away)?;
        let page = pages::Page {
            html: page.clone(),
            key: mine.key(),
            label: "Python".to_owned(),
            talks: true,
            parts: None,
        };
        let page = self.shower.show(page, |e| Msg::Python(Pythoning::Page(e))).size(1.0, 1.0);
        // Beside the one that draws diagrams, since one under another is hidden.
        Some(row().layer().absolute(None, Some(2.0), Some(0.0), None).child(page))
    }

    pub(crate) fn python_told(&mut self, order: Value, cx: &mut Cx<Msg>) {
        let Ok(Order { id, code, stop }) = serde_json::from_value(order) else {
            return;
        };
        let mine = &mut self.python;
        if stop {
            mine.waiting.retain(|(of, _)| *of != id);
            if mine.runs.contains(&id) && mine.page == Page::Here {
                self.shower.say(mine.key(), json!({ "id": id, "stop": true }).to_string(), cx);
            }
            mine.runs.retain(|of| *of != id);
            return self.python_rests(cx);
        }
        mine.count += 1;
        mine.runs.push(id);
        let run = json!({ "id": id, "code": code.unwrap_or_default() });
        match mine.page {
            Page::Here => self.shower.say(mine.key(), run.to_string(), cx),
            Page::Begins => mine.waiting.push((id, run)),
            Page::Away => {
                mine.waiting.push((id, run));
                mine.page = Page::Begins;
                cx.after(PATIENCE, Msg::Python(Pythoning::Late(mine.turn)));
            }
        }
    }

    pub(crate) fn python(&mut self, what: Pythoning, cx: &mut Cx<Msg>) {
        let mine = &mut self.python;
        let text = match what {
            Pythoning::Late(turn) if turn == mine.turn && mine.page == Page::Begins => return self.offer_python(false),
            Pythoning::Rested(count) if count == mine.count && mine.runs.is_empty() => {
                mine.page = Page::Away;
                mine.turn += 1;
                return;
            }
            // There is none on this computer after all.
            Pythoning::Page(WebEvent::Failed(_)) => return self.offer_python(false),
            // Its process ended, or it said more than it may. The next run gets a new page.
            Pythoning::Page(WebEvent::Gone) => return self.offer_python(true),
            Pythoning::Page(WebEvent::Message { from, text }) if pages::own(&from) && text.len() <= MOST => text,
            _ => return,
        };
        match serde_json::from_str(&text) {
            Ok(Says::Ready { ready: true }) if mine.page == Page::Begins => {
                mine.page = Page::Here;
                let key = mine.key();
                for (_, run) in std::mem::take(&mut mine.waiting) {
                    self.shower.say(key.clone(), run.to_string(), cx);
                }
            }
            Ok(Says::Ran {
                id,
                ok,
                unavailable,
                output,
            }) if mine.runs.contains(&id) => {
                mine.runs.retain(|of| *of != id);
                let ran = json!({ "id": id, "ok": ok, "unavailable": unavailable, "output": output });
                self.out(Out::Call(Tag::Done, "app:python-done", Some(ran)));
                self.python_rests(cx);
            }
            _ => {}
        }
    }

    fn python_rests(&self, cx: &mut Cx<Msg>) {
        if self.python.runs.is_empty() {
            cx.after(REST, Msg::Python(Pythoning::Rested(self.python.count)));
        }
    }
}
