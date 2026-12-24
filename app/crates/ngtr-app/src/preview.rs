//! One of the project's files, shown in the Files tab (`file-preview.tsx`). The host reads it (`app:preview`); here it is
//! only drawn, as an untrusted file: nothing in it runs, and nothing outside it is loaded.

use std::panic::catch_unwind;
use std::rc::Rc;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Image;
use everglass::prelude::*;
use ngtr_text::markdown::{Block, parse};
use serde_json::{Value, json};

use crate::desk::{Desk, Msg};
use crate::diagrams::{Job, Whose, avif};
use crate::markdown::{Drawing, Paper, SIZE, pictured};
use crate::office::{Office, office};
use crate::panes::{Pane, PaneAsk};
use crate::rows::{can_open, small_button};
use crate::style::{self, Pic};
use crate::view::round;

/// Longer files show without colours (`MAX_COLOURED` in text-preview.tsx).
const COLOURED: usize = 200_000;
/// Pages of a PDF that are drawn.
const PAGES: usize = 20;
/// Pictures of a Markdown file that are drawn.
const PICTURES: usize = 100;
/// The longer side of a picture or a page, in pixels.
const SIDE: u32 = 1600;
/// How wide an SVG is drawn that doesn't say how wide it is.
const ROOM: f32 = 740.0;

pub(crate) struct Preview {
    pub path: String,
    /// Which question's answer counts.
    asked: u64,
    /// The file's time, so that one that didn't change isn't sent again.
    changed: Value,
    note: Option<String>,
    /// The pictures a Markdown file names.
    named: Vec<String>,
    /// Which sheet of a workbook is open.
    pub sheet: usize,
    shown: Shown,
}

enum Shown {
    Reading,
    Words(String),
    Failed(String),
    Text(String),
    Markdown(Vec<Block>),
    Office(Arc<Office>),
    /// Pictures, or a PDF's pages with whether there are more.
    Pictures {
        of: Vec<Drawing>,
        pages: bool,
        more: bool,
    },
}

/// What was drawn of a file, away from the window's thread; nothing when it can't be read.
#[derive(Clone)]
pub enum Drawn {
    Nothing,
    /// This computer has no reader for it.
    Never,
    /// Pictures, and whether the file has more.
    Pictures(Vec<Drawing>, bool),
    Office(Arc<Office>),
}

/// A picture file: an SVG by what it says, any other by its first bytes.
pub(crate) fn one(bytes: &[u8]) -> Option<Drawing> {
    if let Ok((w, h, pixels)) = ngtr_pictures::small(bytes, SIDE) {
        let (image, wide) = (Image::from_rgba(w, h, pixels)?, Some(w as f32));
        return Some(Drawing { image, wide });
    }
    let d = ngtr_pictures::svg(std::str::from_utf8(bytes).ok()?, ROOM, "#000000").ok()?;
    let image = Image::from_rgba(d.width, d.height, d.pixels)?;
    Some(Drawing { image, wide: d.wide })
}

/// A damaged file may also stop its reader halfway.
fn draw(data: &[u8], pdf: bool) -> Drawn {
    let all = || {
        if !pdf {
            return Some((vec![one(data)?], false));
        }
        let mut pages = ngtr_pictures::pages(data, PAGES + 1, SIDE).ok()?;
        let more = pages.len() > PAGES;
        pages.truncate(PAGES);
        Some((pages.iter().map(|p| one(p)).collect::<Option<Vec<_>>>()?, more))
    };
    catch_unwind(all)
        .ok()
        .flatten()
        .map_or(Drawn::Nothing, |(of, more)| Drawn::Pictures(of, more))
}

impl Desk {
    pub(crate) fn show_file(&mut self, path: String) {
        let asked = self.panes.asks;
        Rc::make_mut(&mut self.reading).pictures.clear();
        self.panes.preview = Some(Preview {
            path,
            asked,
            changed: Value::Null,
            note: None,
            named: Vec::new(),
            sheet: 0,
            shown: Shown::Reading,
        });
        self.read_preview();
    }

    /// Reads the file again: the session may have changed it.
    pub(crate) fn read_preview(&mut self) {
        self.panes.asks += 1;
        let asked = self.panes.asks;
        let Some(p) = &mut self.panes.preview else { return };
        p.asked = asked;
        let arg = json!({ "path": p.path, "since": p.changed });
        self.ask_pane(PaneAsk::Preview(asked), "app:preview", arg);
    }

    pub(crate) fn preview_answered(&mut self, asked: u64, answer: Result<Value, String>, cx: &mut Cx<Msg>) {
        let Some(p) = self.panes.preview.as_mut().filter(|p| p.asked == asked) else {
            return;
        };
        let v = match answer {
            Ok(v) if v["state"] == "unchanged" => return,
            Ok(v) => v,
            Err(e) => return p.shown = Shown::Failed(e),
        };
        p.changed = v["changed"].clone();
        p.note = v["note"].as_str().map(str::to_owned);
        let text = v["text"].as_str().unwrap_or_default();
        p.shown = match v["kind"].as_str() {
            Some("markdown") => {
                let blocks = parse(text);
                p.named = pictured(&blocks);
                p.shown = Shown::Markdown(blocks);
                for (i, name) in self.panes.preview.iter().flat_map(|p| p.named.iter().take(PICTURES).enumerate()) {
                    let path = self.panes.preview.as_ref().map(|p| p.path.as_str());
                    self.ask_pane(PaneAsk::Picture(asked, i), "app:preview", json!({ "path": path, "picture": name }));
                }
                return;
            }
            Some("text") => Shown::Text(text.replace("\r\n", "\n")),
            Some("word" | "excel" | "powerpoint") => {
                // Its pictures are drawn while it is read.
                cx.spawn(move || {
                    let read = serde_json::from_value(v).map_or(Drawn::Nothing, |o| Drawn::Office(Arc::new(o)));
                    Msg::Previewed(asked, read)
                });
                return;
            }
            Some(kind) => {
                let pdf = kind == "pdf";
                let sent = v["data"]["$bytes"].as_str().unwrap_or_default();
                let data = STANDARD.decode(sent);
                if !pdf && data.as_ref().is_ok_and(|d| avif(d)) {
                    let whose = Whose { asked, name: None };
                    return self.diagrams.add(Job::Picture(sent.into(), SIDE, whose));
                }
                cx.spawn(move || Msg::Previewed(asked, draw(&data.unwrap_or_default(), pdf)));
                // What was there stays until the new one is drawn.
                return;
            }
            None => Shown::Words(v["words"].as_str().unwrap_or_default().to_owned()),
        };
    }

    pub(crate) fn picture_answered(&mut self, asked: u64, at: usize, answer: Result<Value, String>, cx: &mut Cx<Msg>) {
        let shown = self.panes.preview.as_ref().filter(|p| p.asked == asked);
        let (Some(name), Ok(v)) = (shown.and_then(|p| p.named.get(at)).cloned(), answer) else {
            return;
        };
        let sent = v["data"]["$bytes"].as_str().unwrap_or_default();
        let Ok(data) = STANDARD.decode(sent) else { return };
        if avif(&data) {
            let whose = Whose { asked, name: Some(name) };
            return self.diagrams.add(Job::Picture(sent.into(), SIDE, whose));
        }
        // One that can't be read stays only named, as one that isn't there.
        cx.spawn(move || Msg::Pictured(asked, name, catch_unwind(|| one(&data)).ok().flatten()));
    }

    pub(crate) fn pictured(&mut self, asked: u64, name: String, image: Option<Drawing>) {
        let Some(image) = image else { return };
        if self.panes.preview.as_ref().is_some_and(|p| p.asked == asked) {
            Rc::make_mut(&mut self.reading).pictures.insert(name, image);
        }
    }

    pub(crate) fn preview_drawn(&mut self, asked: u64, drawn: Drawn) {
        let Some(p) = self.panes.preview.as_mut().filter(|p| p.asked == asked) else {
            return;
        };
        p.shown = match drawn {
            Drawn::Office(file) => Shown::Office(file),
            Drawn::Pictures(of, more) => Shown::Pictures {
                of,
                pages: p.path.to_lowercase().ends_with(".pdf"),
                more,
            },
            Drawn::Never => Shown::Words(self.words.t("code.filePreview.binary")),
            Drawn::Nothing => Shown::Words(self.words.t("code.filePreview.unreadable")),
        };
    }

    pub(crate) fn preview_pane(&self, t: &Theme, p: &Preview) -> El<Msg> {
        let say = |key: &str| self.words.t(&format!("code.{key}"));
        let name = p.path.rsplit(['/', '\\']).next().unwrap_or(&p.path);
        let head = row()
            .fixed()
            .min_h(48.0)
            .gap(4.0)
            .px(8.0)
            .py(6.0)
            .child(
                round(t, Pic::Back, 16.0, say("filePreview.back"), Msg::Pane(Pane::Files))
                    .key("preview-back")
                    .size(36.0, 36.0),
            )
            .child(
                text(name.to_owned())
                    .mono()
                    .font_size(13.0)
                    .truncate()
                    .tooltip(p.path.clone())
                    .grow(),
            )
            .when(can_open(&p.path), |r| {
                r.child(small_button(t, say("filesPanel.open"), Msg::OpenFile(p.path.clone())).key("preview-open"))
            })
            .child(small_button(t, say("filesPanel.showInFinder"), Msg::Reveal(Some(p.path.clone()))).key("preview-finder"));
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
        let note = p
            .note
            .clone()
            .map(|s| col().fixed().align(Align::Stretch).fill(t.surface).px(16.0).py(8.0).child(small(s)));
        let said = |s: String| {
            text(s)
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .color(t.muted)
                .margin(16.0, 16.0, 16.0, 16.0)
        };
        let inside = match &p.shown {
            Shown::Reading => said(say("filePreview.reading")),
            Shown::Words(s) => said(s.clone()),
            Shown::Failed(e) => said(e.clone()).color(t.danger).role(Role::Alert),
            Shown::Text(s) => row().scroll_x().child(source(t, name, s).margin(16.0, 16.0, 16.0, 16.0)),
            Shown::Markdown(blocks) => {
                let paper = Paper {
                    t,
                    w: &self.words,
                    id: "preview",
                    how: &self.reading,
                    size: SIZE,
                    bare: true,
                    canvas: false,
                    live: false,
                };
                col().align(Align::Stretch).p(16.0).child(paper.blocks(blocks))
            }
            Shown::Office(file) => office(t, &self.words, file, p.sheet),
            Shown::Pictures { of, pages: false, .. } => col().grow().center().p(16.0).children(
                of.iter()
                    .map(|i| i.in_line(i.show().radius(8.0).border(1.0, t.border).fill(Color::WHITE).label(name.to_owned()))),
            ),
            Shown::Pictures { of, more, .. } => {
                let count = of.len();
                let page = |(i, one): (usize, &Drawing)| {
                    let args = [("number", (i + 1).into()), ("count", count.into())];
                    one.show()
                        .border(1.0, t.border)
                        .label(self.words.say("code.filePreview.page", &args))
                };
                col()
                    .align(Align::Stretch)
                    .gap(12.0)
                    .p(12.0)
                    .fill(t.surface)
                    .children(of.iter().enumerate().map(page))
                    .maybe(more.then(|| small(say("filePreview.moreInFile"))))
            }
        };
        let name = self.words.say("code.filePreview.previewOf", &[("name", (&p.path).into())]);
        col()
            .key("preview")
            .grow()
            .align(Align::Stretch)
            .role(Role::Group)
            .label(name)
            .child(head)
            .child(ui::divider(t))
            .maybe(note)
            .child(
                col()
                    .key(format!("preview-{}", p.path))
                    .grow()
                    .align(Align::Stretch)
                    // A workbook's rows scroll under its sheets.
                    .when(
                        !matches!(&p.shown, Shown::Office(o) if matches!(**o, Office::Excel { .. })),
                        El::scroll,
                    )
                    .child(inside),
            )
    }
}

fn source(t: &Theme, name: &str, code: &str) -> El<Msg> {
    // As in a browser, the end of the last line isn't a line of its own.
    let code = code.strip_suffix('\n').unwrap_or(code);
    let language = name.rsplit_once('.').map(|(_, end)| end).filter(|_| code.len() <= COLOURED);
    style::coloured(t, language, code)
        .key("preview-text")
        .fixed()
        .mono()
        .font_size(13.0)
        .line_height(20.0 / 13.0)
        .selectable(true)
}
