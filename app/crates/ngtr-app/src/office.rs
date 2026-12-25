//! A Word, Excel or PowerPoint file in the Files tab (`office-preview.tsx`): its text, tables and pictures, not its layout.
//! The host read it into plain data (`desktop/src/app-host/office.ts`); a sheet's rows are built as they come into sight.

use std::panic::catch_unwind;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Image;
use everglass::prelude::*;
use serde::{Deserialize, Deserializer};

use crate::desk::Msg;
use crate::markdown::{LINE, SIZE, heading};
use crate::panes::Pane;
use crate::style::hover;
use crate::words::Words;

/// The longer side of a picture in one, in pixels.
const SIDE: u32 = 1200;
/// A sheet's row, its line included, and the widest a column gets.
const ROW: f32 = 28.0;
const WIDEST: f32 = 256.0;

#[derive(Debug, Deserialize)]
pub struct Run {
    text: String,
    #[serde(default)]
    bold: bool,
    #[serde(default)]
    italic: bool,
    #[serde(default)]
    underline: bool,
    #[serde(default)]
    strike: bool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Part {
    Heading {
        level: u8,
        runs: Vec<Run>,
    },
    Text {
        runs: Vec<Run>,
    },
    Item {
        level: u8,
        runs: Vec<Run>,
    },
    Table {
        rows: Vec<Vec<Vec<Part>>>,
    },
    Image {
        /// Nothing when it can't be read.
        #[serde(deserialize_with = "drawn")]
        data: Option<Image>,
        alt: String,
    },
}

#[derive(Debug, Deserialize)]
pub struct Line {
    n: usize,
    cells: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct Sheet {
    name: String,
    columns: usize,
    rows: Vec<Line>,
    cut: bool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Office {
    Word { blocks: Vec<Part>, cut: bool },
    Excel { sheets: Vec<Arc<Sheet>> },
    PowerPoint { slides: Vec<Vec<Part>>, cut: bool },
}

/// A picture is drawn as the file is read, away from the window's thread. A damaged one may also stop its reader halfway.
fn drawn<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Image>, D::Error> {
    #[derive(Deserialize)]
    struct Bytes {
        #[serde(rename = "$bytes")]
        bytes: String,
    }
    let data = Bytes::deserialize(from)?.bytes;
    let read = || {
        let (w, h, pixels) = ngtr_pictures::small(&STANDARD.decode(data).ok()?, SIDE).ok()?;
        Image::from_rgba(w, h, pixels)
    };
    Ok(catch_unwind(read).ok().flatten())
}

/// What the file is drawn with. `open` is the sheet that is shown.
pub fn office(t: &Theme, w: &Words, file: &Office, open: usize) -> El<Msg> {
    let say = |key: &str| w.t(&format!("code.filePreview.{key}"));
    let quiet = |s: String| text(s).font_size(14.0).line_height(10.0 / 7.0).color(t.muted);
    let more = |cut: bool| cut.then(|| quiet(say("moreInFile")));
    match file {
        Office::Word { blocks, cut } => col()
            .align(Align::Stretch)
            .gap(SIZE * 0.85)
            .p(16.0)
            .child(if blocks.is_empty() {
                text(say("nothingToShow")).font_size(SIZE).line_height(LINE).color(t.muted)
            } else {
                parts(t, w, blocks)
            })
            .maybe(more(*cut)),
        Office::PowerPoint { slides, cut } => {
            let slide = |(i, inside): (usize, &Vec<Part>)| {
                let args = [("number", (i + 1).into()), ("count", slides.len().into())];
                col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .p(16.0)
                    .radius(12.0)
                    .border(1.0, t.border)
                    .fill(t.surface)
                    .role(Role::ListItem)
                    .child(
                        text(w.say("code.filePreview.slide", &args))
                            .font_size(12.0)
                            .line_height(4.0 / 3.0)
                            .color(t.muted),
                    )
                    .child(parts(t, w, inside))
            };
            col()
                .align(Align::Stretch)
                .gap(12.0)
                .p(16.0)
                .role(Role::List)
                .children(slides.iter().enumerate().map(slide))
                .maybe(more(*cut))
        }
        Office::Excel { sheets } => {
            let Some(sheet) = sheets.get(open).or(sheets.first()) else {
                return quiet(say("nothingToShow")).margin(16.0, 16.0, 16.0, 16.0);
            };
            let tab = |(i, s): (usize, &Arc<Sheet>)| {
                let on = Arc::ptr_eq(s, sheet);
                row()
                    .fixed()
                    .min_h(32.0)
                    .px(12.0)
                    .radius(16.0)
                    .center()
                    .when(on, |r| r.fill(hover(t)))
                    .hover_fill(hover(t))
                    .role(Role::Tab)
                    .label(s.name.clone())
                    .checked(on)
                    .on_press(Msg::Pane(Pane::Sheet(i)))
                    .child(
                        text(s.name.clone())
                            .font_size(14.0)
                            .line_height(10.0 / 7.0)
                            .weight(if on { 500.0 } else { 400.0 })
                            .color(if on { t.text } else { t.muted })
                            .no_wrap(),
                    )
            };
            let tabs = (sheets.len() > 1).then(|| {
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .child(
                        row()
                            .scroll_x()
                            .gap(4.0)
                            .px(12.0)
                            .py(8.0)
                            .role(Role::TabList)
                            .label(say("sheets"))
                            .children(sheets.iter().enumerate().map(tab)),
                    )
                    .child(ui::divider(t))
            });
            let inside = if sheet.rows.is_empty() {
                quiet(say("nothingToShow")).margin(16.0, 16.0, 16.0, 16.0)
            } else {
                cells(t, sheet).key(format!("sheet-{open}"))
            };
            let more = more(sheet.cut).map(|m| col().fixed().p(16.0).child(m));
            col().grow().align(Align::Stretch).maybe(tabs).child(inside).maybe(more)
        }
    }
}

fn runs(all: &[Run]) -> El<Msg> {
    let span = |r: &Run| {
        let mut s = Span::new(r.text.clone());
        if r.bold {
            s = s.bold();
        }
        if r.italic {
            s = s.italic();
        }
        if r.underline {
            s = s.underline();
        }
        if r.strike { s.strike() } else { s }
    };
    rich(all.iter().map(span).collect::<Vec<_>>()).selectable(true)
}

/// The blocks with the distances of `.prose-chat`. Of two that meet, the larger counts.
fn parts(t: &Theme, w: &Words, all: &[Part]) -> El<Msg> {
    let mut above = 0.0_f32;
    col().align(Align::Stretch).children(all.iter().enumerate().map(|(i, p)| {
        let (top, bottom) = match p {
            Part::Heading { level, .. } => {
                let own = SIZE * heading((*level).min(4));
                (own * 1.4, own * 0.5)
            }
            Part::Text { .. } | Part::Table { .. } => (SIZE * 0.85, SIZE * 0.85),
            Part::Item { .. } => (4.0, 4.0),
            Part::Image { .. } => (12.0, 12.0),
        };
        let gap = if i == 0 { 0.0 } else { above.max(top) };
        above = bottom;
        part(t, w, p).margin(gap, 0.0, 0.0, 0.0)
    }))
}

fn part(t: &Theme, w: &Words, p: &Part) -> El<Msg> {
    match p {
        Part::Heading { level, runs: r } => runs(r)
            .font_size(SIZE * heading((*level).min(4)))
            .weight(600.0)
            .line_height(1.35)
            .role(Role::Heading),
        Part::Text { runs: r } => runs(r).font_size(SIZE).line_height(LINE),
        Part::Item { level, runs: r } => {
            let dot = row().size(6.0, 6.0).radius(3.0).fill(t.muted);
            row()
                .align(Align::Start)
                .role(Role::ListItem)
                .child(
                    row()
                        .fixed()
                        .h(SIZE * LINE)
                        .min_w(f32::from(*level) * 18.0 + SIZE * 1.5)
                        .justify(Justify::End)
                        .pe(11.0)
                        .child(dot),
                )
                .child(runs(r).font_size(SIZE).line_height(LINE).grow())
        }
        Part::Image { data: Some(i), alt } => {
            let shown = image(i).max_w(i.width() as f32).radius(6.0);
            row().child(if alt.is_empty() { shown } else { shown.label(alt.clone()) })
        }
        Part::Image { data: None, .. } => text(w.t("code.filePreview.unreadable"))
            .font_size(14.0)
            .line_height(10.0 / 7.0)
            .color(t.muted),
        Part::Table { rows } => {
            let columns = rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
            let cell = |inside: Option<&Vec<Part>>| {
                let inside = inside.map(|c| parts(t, w, c));
                col()
                    .align(Align::Stretch)
                    .px(SIZE * 0.74)
                    .py(SIZE * 0.416)
                    .fill(t.background)
                    .maybe(inside)
            };
            let each = rows.iter().flat_map(|r| (0..columns).map(move |i| cell(r.get(i))));
            // The lines between the cells are what is behind them.
            grid_of(&vec![Track::Share(1.0); columns])
                .align(Align::Stretch)
                .gap(1.0)
                .fill(t.border)
                .border(1.0, t.border)
                .children(each)
        }
    }
}

/// A column's letters: 0 is A, 26 is AA.
fn letters(i: usize) -> String {
    let first = if i >= 26 { letters(i / 26 - 1) } else { String::new() };
    format!("{first}{}", char::from(b'A' + u8::try_from(i % 26).unwrap_or(0)))
}

/// A sheet as a table that goes on to the right, with the letters above it.
fn cells(t: &Theme, sheet: &Arc<Sheet>) -> El<Msg> {
    #[expect(clippy::cast_precision_loss, reason = "a few hundred letters")]
    let room = |letters: usize| (letters as f32 * 7.6 + 17.0).min(WIDEST);
    let most = |i: usize| {
        let long = sheet.rows.iter().filter_map(|r| r.cells.get(i)).map(|c| c.chars().count());
        long.max().unwrap_or(0).max(3)
    };
    let wide: Arc<[f32]> = (0..sheet.columns).map(|i| room(most(i))).collect();
    let first = room(sheet.rows.last().map_or(1, |r| r.n).to_string().len().max(2));
    let all = first + wide.iter().sum::<f32>();

    let t = *t;
    let boxed = move |w: f32, inside: El<Msg>| {
        row()
            .fixed()
            .w(w)
            .align(Align::Stretch)
            .child(row().grow().px(8.0).child(inside))
            .child(row().fixed().w(1.0).fill(t.border))
    };
    let small = move |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted).no_wrap();
    let line = move |inside: El<Msg>| {
        col()
            .fixed()
            .align(Align::Stretch)
            .min_h(ROW)
            .child(inside.grow().align(Align::Stretch))
            .child(ui::divider(&t))
    };
    let heads = wide.iter().enumerate().map(|(i, &w)| {
        boxed(w, row().grow().center().child(small(letters(i))))
            .key(format!("column-{}", letters(i)))
            .role(Role::ColumnHeader)
    });
    let head = line(
        row()
            .child(boxed(first, row()).key("corner").fill(t.surface).stays_at_start())
            .children(heads),
    )
    .fill(t.surface);
    let (of, tracks) = (sheet.clone(), wide.clone());
    let body = feed(sheet.rows.len(), ROW, move |i| {
        let r = &of.rows[i];
        let number = boxed(first, row().grow().justify(Justify::End).child(small(r.n.to_string())))
            .fill(t.surface)
            .stays_at_start();
        let each = tracks.iter().enumerate().map(|(c, &w)| {
            let said = r.cells.get(c).cloned().unwrap_or_default();
            // It may be cut off, as in the web app.
            let cell = text(said.clone()).font_size(13.0).line_height(1.5).truncate().grow();
            boxed(w, if said.is_empty() { cell } else { cell.tooltip(said) })
        });
        line(row().child(number).children(each)).role(Role::Row)
    });
    row().grow().align(Align::Stretch).scroll_x().child(
        col()
            .fixed()
            .w(all)
            .align(Align::Stretch)
            .role(Role::Table)
            .label(sheet.name.clone())
            .child(head)
            .child(body.grow()),
    )
}
