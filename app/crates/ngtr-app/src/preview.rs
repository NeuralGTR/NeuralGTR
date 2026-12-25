//! One of the project's files, shown in the Files tab (`file-preview.tsx`). The host reads it (`app:preview`); here it is
//! only drawn, as an untrusted file: nothing in it runs, and nothing outside it is loaded.

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::rc::Rc;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Film, Image};
use ngtr_pictures::{Document, Shut};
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
use crate::words::Words;

/// Longer files show without colours (`MAX_COLOURED` in text-preview.tsx).
const COLOURED: usize = 200_000;
/// The most pages of a PDF that are shown (`MAX_PAGES` in pdf-preview.tsx).
const PAGES: usize = 500;
/// Pages before and after those in sight that are drawn too.
const NEAR: usize = 2;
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
    Picture(Drawing),
    Pdf(Book),
}

/// What was drawn of a file, away from the window's thread; nothing when it can't be read.
#[derive(Clone)]
pub enum Drawn {
    Nothing,
    /// This computer has no reader for it.
    Never,
    Picture(Drawing),
    /// A PDF, and how tall each page is for its width.
    Pdf(Document, Vec<f32>),
    /// A PDF that wants a password.
    Locked,
    Office(Arc<Office>),
}

/// A picture file: an SVG by what it says, any other by its first bytes.
pub(crate) fn one(bytes: &[u8]) -> Option<Drawing> {
    if let Ok((w, h, pixels)) = ngtr_pictures::small(bytes, SIDE) {
        let (image, wide) = (Image::from_rgba(w, h, pixels)?, Some(w as f32));
        let film = moves(bytes).then(|| Film::decode(bytes).ok()).flatten();
        return Some(Drawing { image, wide, film });
    }
    let d = ngtr_pictures::svg(std::str::from_utf8(bytes).ok()?, ROOM, "#000000").ok()?;
    let image = Image::from_rgba(d.width, d.height, d.pixels)?;
    Some(Drawing {
        image,
        wide: d.wide,
        film: None,
    })
}

/// Whether a picture may have more than one frame. The others aren't read a second time.
fn moves(bytes: &[u8]) -> bool {
    let start = &bytes[..bytes.len().min(4096)];
    start.starts_with(b"GIF8") || start.windows(4).any(|w| w == b"ANIM" || w == b"acTL")
}

/// A PDF. A page is drawn when it comes near what is in sight and let go when it is far, so that a long one fits in memory.
#[derive(Clone)]
pub struct Book {
    file: Document,
    /// An empty sheet for each page, in its shape.
    blank: Rc<[Image]>,
    names: Rc<[String]>,
    drawn: Rc<HashMap<usize, Image>>,
    /// Those that were asked for and are near.
    near: HashSet<usize>,
    more: bool,
}

impl Book {
    fn open(file: Document, shapes: &[f32], words: &Words) -> Self {
        let count = shapes.len();
        let blank = |shape: &f32| {
            let (w, h) = (100, (100.0 * shape).round().max(1.0) as u32);
            Image::from_rgba(w, h, vec![255; (w * h * 4) as usize])
        };
        let name = |i: usize| words.say("code.filePreview.page", &[("number", (i + 1).into()), ("count", count.into())]);
        Self {
            file,
            blank: shapes.iter().take(PAGES).filter_map(blank).collect(),
            names: (0..count.min(PAGES)).map(name).collect(),
            drawn: Rc::default(),
            near: HashSet::new(),
            more: count > PAGES,
        }
    }
}

/// A damaged file may also stop its reader halfway.
fn draw(data: Vec<u8>, pdf: bool) -> Drawn {
    let all = || {
        if !pdf {
            return one(&data).map_or(Drawn::Nothing, Drawn::Picture);
        }
        match Document::open(data) {
            Ok(file) => {
                let shapes = file.shapes();
                // One without a page it can draw is damaged.
                if file.page(0, 16).is_ok() {
                    Drawn::Pdf(file, shapes)
                } else {
                    Drawn::Nothing
                }
            }
            Err(Shut::Locked) => Drawn::Locked,
            Err(Shut::Unreadable) => Drawn::Nothing,
        }
    };
    catch_unwind(AssertUnwindSafe(all)).unwrap_or(Drawn::Nothing)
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
                    let whose = Whose::Preview(asked, None);
                    return self.diagrams.add(Job::Picture(sent.into(), SIDE, whose));
                }
                cx.spawn(move || Msg::Previewed(asked, draw(data.unwrap_or_default(), pdf)));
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
            let whose = Whose::Preview(asked, Some(name));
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
            Drawn::Picture(one) => Shown::Picture(one),
            Drawn::Pdf(file, shapes) => Shown::Pdf(Book::open(file, &shapes, &self.words)),
            Drawn::Locked => Shown::Words(self.words.t("code.filePreview.locked")),
            Drawn::Never => Shown::Words(self.words.t("code.filePreview.binary")),
            Drawn::Nothing => Shown::Words(self.words.t("code.filePreview.unreadable")),
        };
    }

    /// These pages of a PDF are in sight now.
    pub(crate) fn pdf_seen(&mut self, asked: u64, rows: Range<usize>, cx: &mut Cx<Msg>) {
        let Some(p) = self.panes.preview.as_mut().filter(|p| p.asked == asked) else {
            return;
        };
        let Shown::Pdf(book) = &mut p.shown else { return };
        let near = rows.start.saturating_sub(NEAR)..(rows.end + NEAR).min(book.blank.len());
        book.near.retain(|i| near.contains(i));
        Rc::make_mut(&mut book.drawn).retain(|i, _| near.contains(i));
        for at in near {
            if book.near.insert(at) {
                let file = book.file.clone();
                cx.spawn(move || {
                    let page = catch_unwind(AssertUnwindSafe(|| file.page(at, SIDE))).ok().and_then(Result::ok);
                    Msg::PdfPage(asked, at, page.and_then(|(w, h, pixels)| Image::from_rgba(w, h, pixels)))
                });
            }
        }
    }

    /// A page that can't be drawn stays empty, and the others still show.
    pub(crate) fn pdf_drawn(&mut self, asked: u64, at: usize, image: Option<Image>) {
        let shown = self.panes.preview.as_mut().filter(|p| p.asked == asked).map(|p| &mut p.shown);
        if let (Some(Shown::Pdf(book)), Some(image)) = (shown, image)
            && book.near.contains(&at)
        {
            Rc::make_mut(&mut book.drawn).insert(at, image);
        }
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
                    .line_height(1.5)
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
            Shown::Picture(i) => {
                let shown = i.show().radius(8.0).border(1.0, t.border).fill(Color::WHITE).label(name.to_owned());
                col().grow().center().p(16.0).child(i.in_line(shown))
            }
            Shown::Pdf(book) => {
                let (blank, names, drawn) = (book.blank.clone(), book.names.clone(), book.drawn.clone());
                let (count, edge, asked) = (blank.len(), t.border, p.asked);
                let note = book.more.then(|| say("filePreview.moreInFile"));
                let muted = t.muted;
                let row = move |i: usize| {
                    let sheet = everglass::image(drawn.get(&i).unwrap_or(&blank[i]))
                        .fill(Color::WHITE)
                        .radius(6.0)
                        .border(1.0, edge)
                        .label(names[i].clone());
                    // What is left out is said under the last one.
                    let note = note.clone().filter(|_| i + 1 == count);
                    col()
                        .align(Align::Stretch)
                        .gap(12.0)
                        .px(12.0)
                        .py(6.0)
                        .child(sheet)
                        .maybe(note.map(|n| text(n).font_size(14.0).line_height(10.0 / 7.0).color(muted)))
                };
                everglass::feed(count, 500.0, row)
                    .key("preview-pages")
                    .grow()
                    .fill(t.surface)
                    .on_rows(move |rows| Msg::PdfRows(asked, rows))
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
                    // A workbook's rows scroll under its sheets, and a PDF's pages by themselves.
                    .when(
                        !matches!(&p.shown, Shown::Office(o) if matches!(**o, Office::Excel { .. })) && !matches!(p.shown, Shown::Pdf(_)),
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
