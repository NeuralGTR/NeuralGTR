//! Mermaid diagrams (`docs/product/desktop-core.md#diagrams`). Mermaid needs a browser, so the host's page
//! (`desktop/src/app-host/diagrams.ts`) draws them in the system's web view, a point large, and gives each one back as a picture.
//! The page is there only while there is something to draw.

use std::collections::VecDeque;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Web, WebDo, WebEvent};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::visuals::Illustration;

/// What the host is asked for it under.
pub(crate) const PAGE: &str = "drawer";
/// The seconds a page has to begin, and then for each diagram.
const PATIENCE: f64 = 20.0;

#[derive(Debug, Clone)]
pub enum Heard {
    Page(WebEvent),
    /// This step should be over by now.
    Late(u64),
}

/// Where the page is.
#[derive(Debug, Default)]
enum Page {
    /// Not asked for yet.
    #[default]
    None,
    Asked,
    /// Here, and on screen while there is something to draw.
    Here(Arc<Sent>, Does),
    /// There is none on this computer.
    Never,
}

#[derive(Debug, Deserialize)]
struct Sent {
    page: Arc<str>,
    parts: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
enum Does {
    Rests,
    Begins,
    Draws(String),
}

#[derive(Debug, Default)]
pub(crate) struct Diagrams {
    waiting: VecDeque<String>,
    page: Page,
    /// Counts the steps, so that an answer or a clock of one before means nothing.
    step: u64,
    /// Counts the pages: one that hangs is replaced.
    turn: u64,
}

/// A diagram in one theme.
#[derive(Debug)]
pub(crate) struct Sheet {
    pub width: f32,
    pub svg: String,
    pub png: Vec<u8>,
}

#[derive(Deserialize)]
struct Drawing {
    width: f32,
    svg: String,
    png: String,
}

/// What the page says. It has read a stranger's text, so everything it says is read as a stranger's too.
#[derive(Deserialize)]
#[serde(untagged)]
enum Says {
    Drawn {
        id: u64,
        light: Box<Drawing>,
        dark: Box<Drawing>,
    },
    Wrong {
        id: u64,
        error: String,
    },
    Failed {
        #[serde(rename = "failed")]
        _why: String,
    },
    Loaded {
        loaded: bool,
    },
    Ready {
        ready: bool,
    },
}

impl Diagrams {
    pub(crate) fn add(&mut self, source: &str) {
        self.waiting.push_back(source.to_owned());
    }

    pub(crate) fn page_came(&mut self, answer: Result<Value, String>) {
        let sent = answer.ok().and_then(|v| serde_json::from_value::<Sent>(v).ok());
        self.page = sent.map_or(Page::Never, |s| Page::Here(Arc::new(s), Does::Rests));
    }

    fn key(&self) -> String {
        format!("diagrams-{}", self.turn)
    }
}

impl Desk {
    /// The page, while it has something to do.
    pub(crate) fn drawing_page(&self) -> Option<El<Msg>> {
        let Page::Here(sent, does) = &self.diagrams.page else { return None };
        if *does == Does::Rests {
            return None;
        }
        // It may go nowhere, load nothing and open nothing: what isn't allowed is refused.
        let page = web(Web::html(sent.page.clone()).messages())
            .key(self.diagrams.key())
            .label(self.words.t("chat.diagramBlock.diagram3"))
            .on_web(|e| Msg::Diagram(Heard::Page(e)))
            .size(1.0, 1.0);
        Some(row().layer().absolute(None, Some(0.0), Some(0.0), None).child(page))
    }

    /// Goes on with what waits.
    pub(crate) fn draw_diagrams(&mut self, cx: &mut Cx<Msg>) {
        let mine = &mut self.diagrams;
        match &mut mine.page {
            Page::None if !mine.waiting.is_empty() => {
                mine.page = Page::Asked;
                self.out(Out::Call(Tag::Visual(PAGE.into()), "app:visual", Some(json!({ "kind": PAGE }))));
            }
            Page::Here(_, does @ Does::Rests) if !mine.waiting.is_empty() => {
                *does = Does::Begins;
                self.step(cx);
            }
            Page::Never => {
                for source in std::mem::take(&mut mine.waiting) {
                    self.illustrated(format!("mermaid\0{source}"), Err(String::new()));
                }
            }
            _ => {}
        }
    }

    fn step(&mut self, cx: &mut Cx<Msg>) {
        self.diagrams.step += 1;
        cx.after(PATIENCE, Msg::Diagram(Heard::Late(self.diagrams.step)));
    }

    pub(crate) fn diagram(&mut self, heard: Heard, cx: &mut Cx<Msg>) {
        let mine = &mut self.diagrams;
        let Page::Here(sent, does) = &mut mine.page else { return };
        let says = match heard {
            Heard::Late(step) if step != mine.step => return,
            Heard::Late(_) => match std::mem::replace(does, Does::Rests) {
                Does::Rests => return,
                Does::Begins => return mine.page = Page::Never,
                Does::Draws(source) => {
                    // It hangs, so the next one gets a new page.
                    mine.turn += 1;
                    return self.illustrated(format!("mermaid\0{source}"), Err("It took too long to draw.".into()));
                }
            },
            Heard::Page(WebEvent::Failed(_)) => {
                if let Does::Draws(source) = std::mem::replace(does, Does::Rests) {
                    mine.waiting.push_front(source);
                }
                return mine.page = Page::Never;
            }
            // Only the page itself, never something in it.
            Heard::Page(WebEvent::Message { from, text }) if from.starts_with("about:blank") => serde_json::from_str::<Says>(&text),
            Heard::Page(_) => return,
        };
        let sent = sent.clone();
        match (says, does.clone()) {
            (Ok(Says::Ready { ready: true }), Does::Begins) => {
                let key = mine.key();
                for part in &sent.parts {
                    cx.web(key.clone(), WebDo::Say(json!({ "part": part }).to_string()));
                }
                cx.web(key, WebDo::Say(json!({ "load": true }).to_string()));
            }
            (Ok(Says::Loaded { loaded: true }), Does::Begins) => self.next_diagram(cx),
            (Ok(Says::Failed { .. }), Does::Begins) => mine.page = Page::Never,
            (Ok(Says::Drawn { id, light, dark }), Does::Draws(source)) if id == mine.step => {
                cx.spawn(move || {
                    let sheet = |d: Drawing| {
                        let png = STANDARD.decode(d.png).map_err(|e| e.to_string())?;
                        Ok::<_, String>(Sheet {
                            width: d.width.clamp(1.0, 10_000.0),
                            svg: d.svg,
                            png,
                        })
                    };
                    let both = sheet(*light).and_then(|l| Ok([l, sheet(*dark)?]));
                    Msg::Illustrated(format!("mermaid\0{source}"), both.and_then(Illustration::of_diagram))
                });
                self.next_diagram(cx);
            }
            (Ok(Says::Wrong { id, error }), Does::Draws(source)) if id == mine.step => {
                let why = if error.trim().is_empty() { "?".to_owned() } else { error };
                self.illustrated(format!("mermaid\0{source}"), Err(why));
                self.next_diagram(cx);
            }
            _ => {}
        }
    }

    fn next_diagram(&mut self, cx: &mut Cx<Msg>) {
        let next = self.diagrams.waiting.pop_front();
        let Page::Here(_, does) = &mut self.diagrams.page else { return };
        let Some(source) = next else {
            // The page goes, and with it everything it held.
            *does = Does::Rests;
            return;
        };
        *does = Does::Draws(source.clone());
        self.step(cx);
        let say = json!({ "id": self.diagrams.step, "text": source }).to_string();
        cx.web(self.diagrams.key(), WebDo::Say(say));
    }
}
