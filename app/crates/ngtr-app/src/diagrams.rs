//! Mermaid diagrams and AVIF pictures (`docs/product/desktop-core.md#diagrams`). Mermaid needs a browser, so the host's page
//! (`desktop/src/app-host/diagrams.ts`) draws them in the system's web view, a point large, and gives each one back as a picture.
//! The page is there only while there is something to draw. It reads AVIF pictures too, which the app has no reader for.

use std::collections::VecDeque;
use std::panic::catch_unwind;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::WebEvent;
use everglass::prelude::*;
use ngtr_protocol::{Answer, Bytes};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::pages;
use crate::preview::{self, Drawn};
use crate::visuals::Illustration;

/// What the host is asked for it under.
pub(crate) const PAGE: &str = "drawer";
/// The seconds a page has to begin, and then for each diagram.
const PATIENCE: f64 = 20.0;
/// A picture is told in pieces this long.
const PIECE: usize = 400_000;

/// Something to draw.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Job {
    Diagram(String),
    /// A picture in base64, the longer side it may have, and whose it is.
    Picture(Arc<str>, u32, Whose),
}

/// Whom a picture is for.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Whose {
    /// A preview: the question it answers, and its name in a Markdown file, or none for the file itself.
    Preview(u64, Option<String>),
    /// The host, which attaches it to a message: its question.
    Host(u64),
}

/// Whether a file is an AVIF picture, by its first bytes: a box `ftyp` that names the brand.
pub(crate) fn avif(data: &[u8]) -> bool {
    let Some(size) = data.first_chunk::<4>().map(|b| u32::from_be_bytes(*b) as usize) else {
        return false;
    };
    let brands = data.get(8..size.clamp(8, 256).min(data.len())).unwrap_or_default();
    data.get(4..8) == Some(b"ftyp") && brands.chunks(4).any(|b| b == b"avif" || b == b"avis")
}

/// The same of one in base64, by its beginning.
pub(crate) fn avif_in(base64: &str) -> bool {
    let start = base64.get(..base64.len().min(400) / 4 * 4);
    start.and_then(|s| STANDARD.decode(s).ok()).is_some_and(|d| avif(&d))
}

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
    Draws(Job),
}

#[derive(Debug, Default)]
pub(crate) struct Diagrams {
    waiting: VecDeque<Job>,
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
    Picture {
        id: u64,
        png: String,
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
    pub(crate) fn add(&mut self, job: Job) {
        self.waiting.push_back(job);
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
        let page = pages::Page {
            html: sent.page.clone(),
            key: self.diagrams.key(),
            label: self.words.t("chat.diagramBlock.diagram3"),
            talks: true,
            parts: None,
        };
        let page = self.shower.show(page, |e| Msg::Diagram(Heard::Page(e))).size(1.0, 1.0);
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
                for job in std::mem::take(&mut mine.waiting) {
                    self.not_drawn(job, None);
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
                Does::Draws(job) => {
                    // It hangs, so the next one gets a new page.
                    mine.turn += 1;
                    return self.not_drawn(job, Some("It took too long to draw.".into()));
                }
            },
            Heard::Page(WebEvent::Failed(_)) => {
                if let Does::Draws(job) = std::mem::replace(does, Does::Rests) {
                    mine.waiting.push_front(job);
                }
                return mine.page = Page::Never;
            }
            // Its process ended, or it said more than it may. The next one gets a new page.
            Heard::Page(WebEvent::Gone) => {
                let was = std::mem::replace(does, Does::Rests);
                mine.turn += 1;
                return match was {
                    Does::Draws(job) => self.not_drawn(job, Some("The page that draws it ended.".into())),
                    Does::Begins => mine.page = Page::Never,
                    Does::Rests => {}
                };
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
                    self.shower.say(key.clone(), json!({ "part": part }).to_string(), cx);
                }
                self.shower.say(key, json!({ "load": true }).to_string(), cx);
            }
            (Ok(Says::Loaded { loaded: true }), Does::Begins) => self.next_diagram(cx),
            (Ok(Says::Failed { .. }), Does::Begins) => mine.page = Page::Never,
            (Ok(Says::Drawn { id, light, dark }), Does::Draws(Job::Diagram(source))) if id == mine.step => {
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
            (Ok(Says::Picture { id, png }), Does::Draws(Job::Picture(_, side, whose))) if id == mine.step => {
                cx.spawn(move || whose.says(STANDARD.decode(png).ok(), side));
                self.next_diagram(cx);
            }
            (Ok(Says::Wrong { id, error }), Does::Draws(job)) if id == mine.step => {
                let why = if error.trim().is_empty() { "?".to_owned() } else { error };
                self.not_drawn(job, Some(why));
                self.next_diagram(cx);
            }
            _ => {}
        }
    }

    fn next_diagram(&mut self, cx: &mut Cx<Msg>) {
        let next = self.diagrams.waiting.pop_front();
        let Page::Here(_, does) = &mut self.diagrams.page else { return };
        let Some(job) = next else {
            // The page goes, and with it everything it held.
            *does = Does::Rests;
            return;
        };
        *does = Does::Draws(job.clone());
        self.step(cx);
        let (id, key) = (self.diagrams.step, self.diagrams.key());
        let mut say = |what: Value| self.shower.say(key.clone(), what.to_string(), cx);
        match job {
            Job::Diagram(source) => say(json!({ "id": id, "text": source })),
            Job::Picture(data, side, _) => {
                let mut rest = &*data;
                while !rest.is_empty() {
                    let (part, more) = rest.split_at(rest.len().min(PIECE));
                    say(json!({ "part": part }));
                    rest = more;
                }
                say(json!({ "id": id, "side": side }));
            }
        }
    }

    /// An attached picture for the host, as the JPEG it asked for.
    pub(crate) fn fitted(&mut self, id: u64, jpeg: Option<Vec<u8>>) {
        self.out(match jpeg {
            Some(jpeg) => Out::Answer(
                id,
                Answer::Jpeg {
                    jpeg: Bytes {
                        base64: STANDARD.encode(jpeg),
                    },
                },
            ),
            None => Out::Refuse(id, "The file can't be read."),
        });
    }

    /// `why`: none when there is no page to draw it.
    fn not_drawn(&mut self, job: Job, why: Option<String>) {
        match job {
            Job::Diagram(source) => self.illustrated(format!("mermaid\0{source}"), Err(why.unwrap_or_default())),
            Job::Picture(_, _, Whose::Host(id)) => self.fitted(id, None),
            Job::Picture(_, _, Whose::Preview(asked, None)) => {
                self.preview_drawn(asked, if why.is_none() { Drawn::Never } else { Drawn::Nothing })
            }
            // One in a Markdown file stays named, as one that isn't there.
            Job::Picture(..) => {}
        }
    }
}

impl Whose {
    /// With the PNG the page made of it. That is a stranger's too, so breaking its reader ends nothing.
    fn says(self, png: Option<Vec<u8>>, side: u32) -> Msg {
        let shown = |png: Option<Vec<u8>>| png.and_then(|p| catch_unwind(|| preview::one(&p)).ok().flatten());
        match self {
            Whose::Preview(asked, Some(name)) => Msg::Pictured(asked, name, shown(png)),
            Whose::Preview(asked, None) => Msg::Previewed(asked, shown(png).map_or(Drawn::Nothing, Drawn::Picture)),
            Whose::Host(id) => Msg::Fitted(id, png.and_then(|p| catch_unwind(|| ngtr_pictures::fit(&p, side)).ok()?.ok())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_avif_picture_is_known_by_its_beginning() {
        let mut data = b"\0\0\0\x1cftypmif1\0\0\0\0mif1avif".to_vec();
        data.resize(5_000, 7);
        assert!(avif_in(&STANDARD.encode(&data)));
        // HEIC has the same box with another brand, and the word alone is nothing.
        let heic = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic";
        for other in [&heic[..], b"\x89PNG\r\n\x1a\n", b"avif", b""] {
            assert!(!avif_in(&STANDARD.encode(other)));
        }
        assert!(!avif_in("not base64 at all, but long enough to be looked at"));
    }
}
