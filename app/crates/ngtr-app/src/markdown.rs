//! A reply's blocks as elements, with the sizes and distances of the web app (`.prose-chat` in `globals.css`,
//! `components/chat/markdown.tsx`).

use std::cell::Cell;
use std::collections::HashMap;

use everglass::kurbo::{BezPath, RoundedRect};
use everglass::prelude::*;
use everglass::{Color, Size, Track};
use ngtr_text::markdown::{self as md, Block, Callout, Inline};
use ngtr_text::table;

use crate::desk::Msg;
use crate::style::{self, Pic, hover, pic};
use crate::visuals::{self, Column, Visual, Visuals, lone_formula};
use crate::words::Words;

/// Wide enough to read, not wider.
pub const COLUMN: f32 = 720.0;
/// The size of a reply's words.
pub const SIZE: f32 = 16.0;
pub const LINE: f32 = 1.75;

/// What the user did with the replies they read.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reading {
    /// What was copied a moment ago.
    pub copied: Option<String>,
    /// The column a table is in the order of, and whether it goes up.
    pub sorted: HashMap<String, (usize, bool)>,
    /// The charts and questions in them.
    pub visuals: Visuals,
    /// The pages of servers and plugins in it.
    pub frames: crate::frames::Frames,
    /// Where they are shown.
    pub shower: crate::pages::Shower,
    /// How much larger the user has the system's text, which formulas grow with.
    pub scale: Cell<f32>,
    /// The lines selected in a diff.
    pub picked: Option<crate::comment::Picked>,
    /// The pictures of the Markdown file shown, by the address the file gives them, and how wide each asks to be.
    pub pictures: HashMap<String, Drawing>,
}

/// A picture, and how wide it is at most.
#[derive(Debug, Clone, PartialEq)]
pub struct Drawing {
    pub image: everglass::Image,
    pub wide: Option<f32>,
    /// All of it, when it moves.
    pub film: Option<everglass::Film>,
}

impl Drawing {
    /// As wide as there is room for, and never larger than it is.
    pub(crate) fn show(&self) -> El<Msg> {
        let i = self.film.as_ref().map_or_else(|| everglass::image(&self.image), everglass::film);
        match self.wide {
            Some(w) => i.max_w(w),
            None => i,
        }
    }

    /// This picture of it in a line of its own when it may not fit beside others: there it shrinks with the room.
    pub(crate) fn in_line(&self, shown: El<Msg>) -> El<Msg> {
        match self.wide {
            Some(w) if w < BADGE => shown,
            wide => row()
                .w_full()
                .justify(Justify::Center)
                .child(col().align(Align::Stretch).grow().max_w(wide.unwrap_or(f32::MAX)).child(shown)),
        }
    }
}

/// Pictures narrower than this stand side by side, as badges do. The narrowest window has room for it.
const BADGE: f32 = 280.0;
/// The corners of what fills a frame, inside its line.
const WITHIN: f64 = 15.0;

/// What a reply is drawn with.
#[derive(Clone, Copy)]
pub struct Paper<'a> {
    pub t: &'a Theme,
    pub w: &'a Words,
    /// The message, so that its tables are its own.
    pub id: &'a str,
    pub how: &'a Reading,
    pub size: f32,
    /// Code and tables as they are, without a frame, a name and buttons: a file's preview.
    pub bare: bool,
    /// There is a canvas that code can be opened in.
    pub canvas: bool,
    /// A question in it can be answered: it is the last reply, and nothing is being written.
    pub live: bool,
}

/// The room above and below a block. Of two that meet, the larger counts.
fn room(b: &Block, size: f32) -> (f32, f32) {
    match b {
        Block::Heading { level, .. } => {
            let own = size * heading(*level);
            (own * 1.4, own * 0.5)
        }
        Block::Code { .. } | Block::Table { .. } | Block::Callout { .. } => (16.0, 16.0),
        Block::Rule => (size * 1.5, size * 1.5),
        _ => (size * 0.85, size * 0.85),
    }
}

pub fn heading(level: u8) -> f32 {
    match level {
        0 | 1 => 1.5,
        2 => 1.25,
        3 => 1.1,
        _ => 1.0,
    }
}

impl Paper<'_> {
    pub fn blocks(&self, all: &[Block]) -> El<Msg> {
        let mut above = 0.0_f32;
        col().align(Align::Stretch).children(all.iter().enumerate().map(|(i, b)| {
            let (top, bottom) = room(b, self.size);
            let gap = if i == 0 { 0.0 } else { above.max(top) };
            above = bottom;
            self.block(b).margin(gap, 0.0, 0.0, 0.0)
        }))
    }

    fn block(&self, b: &Block) -> El<Msg> {
        let (t, size) = (self.t, self.size);
        match b {
            Block::Paragraph(line) if self.bare && pictures(line).is_some() => self.pictures(&pictures(line).unwrap_or_default()),
            Block::Paragraph(line) if lone_formula(line).is_some() => self.formula(lone_formula(line).unwrap_or_default(), false),
            Block::Paragraph(line) if line.iter().any(|p| self.long(p)) => {
                let parts = line
                    .chunk_by(|a, b| !self.long(a) && !self.long(b))
                    .map(|part| match lone_formula(part) {
                        Some(tex) => self.formula(tex, false),
                        None => {
                            // A line starts and ends with its words, not with the room around the formula.
                            let mut part = part.to_vec();
                            if let Some(Inline::Text(s)) = part.first_mut() {
                                *s = s.trim_start().to_owned();
                            }
                            if let Some(Inline::Text(s)) = part.last_mut() {
                                s.truncate(s.trim_end().len());
                            }
                            self.words(&part, size).line_height(LINE)
                        }
                    });
                col().align(Align::Stretch).children(parts.collect::<Vec<_>>())
            }
            Block::Paragraph(line) => self.words(line, size).line_height(LINE),
            Block::Heading { level, content } => self
                .words(content, size * heading(*level))
                .letter_spacing(size * heading(*level) * -0.01)
                .weight(600.0)
                .line_height(1.35)
                .role(Role::Heading),
            Block::Code { text, language, closed } => {
                let (code, language) = (text.trim_end_matches('\n'), language.as_deref().filter(|l| !l.is_empty()));
                self.visual(language, code, *closed).unwrap_or_else(|| self.code(code, language))
            }
            Block::Math { tex, .. } => self.formula(tex, true),
            Block::Html(tex) => text(tex.clone()).mono().font_size(13.5).selectable(true),
            Block::Quote(inside) => row()
                .align(Align::Stretch)
                .gap(size)
                .child(row().fixed().w(2.0).fill(t.border))
                .child(self.blocks(inside).grow().color(t.muted)),
            Block::Callout { kind, title, blocks } => self.callout(*kind, title.as_deref(), blocks),
            Block::List { start, items, tight } => self.list(*start, items, *tight),
            Block::Table { head, rows, .. } => self.table(head, rows),
            Block::Footnote { name, blocks: inside } => row()
                .align(Align::Start)
                .gap(8.0)
                .color(t.muted)
                .child(text(format!("[{name}]")).fixed())
                .child(self.blocks(inside).grow()),
            Block::Rule => ui::divider(t),
        }
    }

    /// `MarkdownPicture` in `text-preview.tsx`: one that isn't there, or is on the web, is only named.
    fn pictures(&self, all: &[(&str, &str)]) -> El<Msg> {
        let one = |(src, alt): &(&str, &str)| match self.how.pictures.get(*src) {
            Some(d) => d.in_line(d.show().label((*alt).to_owned())).justify(Justify::Start),
            None => {
                let has = if alt.is_empty() { "false" } else { "true" };
                let words = self
                    .w
                    .say("code.filePreview.picture", &[("hasAlt", has.into()), ("alt", (*alt).into())]);
                let words = text(words).font_size(12.0).line_height(4.0 / 3.0).color(self.t.muted);
                row()
                    .px(6.0)
                    .py(2.0)
                    .radius(4.0)
                    .border(1.0, self.t.border)
                    .tooltip((*src).to_owned())
                    .child(words)
            }
        };
        row().wrap().gap(4.0).children(all.iter().map(one))
    }

    fn list(&self, start: Option<usize>, items: &[md::ListItem], tight: bool) -> El<Msg> {
        let line = |(i, item): (usize, &md::ListItem)| {
            let mark = match start {
                Some(first) => format!("{}.", first + i),
                None => String::new(),
            };
            let dot = start.is_none();
            let after = if dot { 11.0 } else { 4.0 };
            let mark = if dot {
                // As large as a browser's.
                let round = row().size(6.0, 6.0).radius(3.0).fill(self.t.muted);
                row().h(self.size * LINE).child(round)
            } else {
                text(mark).font_size(self.size).color(self.t.muted).line_height(LINE)
            };
            row()
                .align(Align::Start)
                .role(Role::ListItem)
                .child(row().fixed().min_w(self.size * 1.5).justify(Justify::End).pe(after).child(mark))
                .child(self.item(item).grow())
        };
        col()
            .align(Align::Stretch)
            .gap(self.size * if tight { 0.25 } else { 0.85 })
            .role(Role::List)
            .children(items.iter().enumerate().map(line))
    }

    /// What a list's line says. The box of a task stands in its first line, as a browser's own does.
    fn item(&self, item: &md::ListItem) -> El<Msg> {
        let (Some(on), Some((Block::Paragraph(line), rest))) = (item.checked, item.blocks.split_first()) else {
            return self.blocks(&item.blocks);
        };
        let mut spans = vec![self.ticked(on), Span::new(" ")];
        self.add(line, self.size, &|s| s, &mut spans);
        let first = self.line(spans, self.size).line_height(LINE);
        let gap = self.size * 0.85;
        let rest = (!rest.is_empty()).then(|| self.blocks(rest).margin(gap, 0.0, 0.0, 0.0));
        col().align(Align::Stretch).child(first).maybe(rest)
    }

    /// The box of a task, which can't be pressed.
    fn ticked(&self, on: bool) -> Span {
        let (ink, tick) = (self.t.muted, self.t.background);
        let words = if on { "☑" } else { "☐" };
        Span::drawn(words, Size::new(13.0, 13.0), 1.5, move |pen| {
            let square = RoundedRect::new(0.5, 0.5, 12.5, 12.5, 2.0);
            if on {
                pen.fill(&square, ink.with_alpha(0.5));
                let mut line = BezPath::new();
                line.move_to((3.2, 6.8));
                line.line_to((5.6, 9.2));
                line.line_to((9.9, 3.9));
                pen.stroke(&line, 1.6, tick);
            } else {
                pen.stroke(&square, 1.0, ink.with_alpha(0.5));
            }
        })
    }

    fn callout(&self, kind: Callout, title: Option<&str>, inside: &[Block]) -> El<Msg> {
        let t = self.t;
        let (name, mark, bar) = match kind {
            Callout::Note => ("note", "i", 0x2a_78_d6),
            Callout::Tip => ("tip", "✓", 0x1b_af_7a),
            Callout::Important => ("important", "!", 0x62_50_d6),
            Callout::Warning => ("warning", "!", 0xed_a1_00),
            Callout::Caution => ("caution", "!", 0xd0_3b_3b),
        };
        let bar = style::rgb(bar);
        // The room around what is in it stays, as on the website.
        let above = inside.first().map_or(0.0, |b| room(b, self.size).0.max(4.0));
        let below = inside.last().map_or(0.0, |b| room(b, self.size).1);
        let title = title.map_or_else(|| self.w.say("chat.callout.title", &[("kind", name.into())]), str::to_owned);
        let mark = text(mark.to_owned())
            .font_size(10.0)
            .weight(600.0)
            .color(Color::WHITE)
            .allow(everglass::Rule::Contrast, "the mark of a callout, whose name is beside it");
        row()
            .align(Align::Stretch)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .clip()
            .role(Role::Note)
            .label(title.clone())
            .child(row().fixed().w(3.0).fill(bar))
            .child(
                col()
                    .align(Align::Stretch)
                    .grow()
                    .gap(above)
                    .px(16.0)
                    .pt(12.0)
                    .pb(12.0 + below)
                    .child(
                        row()
                            .gap(8.0)
                            .child(row().fixed().size(16.0, 16.0).radius(8.0).fill(bar).center().child(mark))
                            .child(text(title).font_size(14.0).weight(600.0)),
                    )
                    .child(self.blocks(inside)),
            )
    }

    /// The frame of code and tables: what it is at the left, what can be done with it at the right.
    pub(crate) fn frame(&self, name: String, title: Option<&str>, tools: impl IntoIterator<Item = El<Msg>>, inside: El<Msg>) -> El<Msg> {
        let t = self.t;
        let title = title.map(|s| {
            text(s.to_owned())
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .weight(500.0)
                .color(t.text)
                .truncate()
        });
        col()
            .align(Align::Stretch)
            .radius(16.0)
            .border(1.0, t.border)
            .clip()
            .child(
                row()
                    .justify(Justify::Between)
                    .gap(8.0)
                    .px(12.0)
                    .py(4.0)
                    .color(t.muted)
                    .child(
                        row()
                            .gap(8.0)
                            .min_w(0.0)
                            .child(text(name).mono().font_size(12.0).line_height(4.0 / 3.0).truncate())
                            .maybe(title),
                    )
                    .child(row().fixed().gap(4.0).children(tools)),
            )
            .child(ui::divider(t))
            .child(inside)
    }

    pub(crate) fn tool(&self, what: Option<Pic>, words: Option<String>, name: String, press: Msg) -> El<Msg> {
        let t = self.t;
        row()
            .center()
            .gap(6.0)
            .px(8.0)
            .py(2.0)
            .min_h(24.0)
            .radius(10.0)
            .target()
            .role(Role::Button)
            .label(name.clone())
            .tooltip(name)
            .hover_fill(hover(t))
            .on_press(press)
            .maybe(what.map(|p| pic(p, 15.0)))
            .maybe(words.map(|s| text(s).font_size(12.0).line_height(4.0 / 3.0)))
    }

    pub(crate) fn copy(&self, all: String, named: bool) -> El<Msg> {
        let done = self.how.copied.as_ref() == Some(&all);
        let name = self.w.t(if done { "ui.copyButton.copied" } else { "chat.dataTable.copy" });
        let what = if done { Pic::Check } else { Pic::Copy };
        self.tool(Some(what), named.then(|| name.clone()), name, Msg::Copy(all))
    }

    fn code(&self, code: &str, language: Option<&str>) -> El<Msg> {
        let t = self.t;
        let name = language.map_or_else(|| self.w.t("chat.markdown.code"), str::to_owned);
        let words = style::coloured(t, language, code);
        let words = words.mono().font_size(13.5).line_height(1.6).selectable(true).fixed();
        if self.bare {
            // The bar that scrolls it is below the last line, not on it.
            return row().scroll_x().pb(8.0).child(words);
        }
        let words = row().scroll_x().px(16.0).py(12.0).child(words);
        let canvas = self.canvas.then(|| {
            let put = crate::canvas::put(code.to_owned(), Some(language.unwrap_or("text").to_owned()));
            self.tool(
                None,
                Some(self.w.t("chat.markdown.canvas")),
                self.w.t("chat.markdown.openInCanvasTo"),
                put,
            )
        });
        let preview = crate::peek::is_html(language).then(|| {
            let name = self.w.t("chat.markdown.preview");
            self.tool(None, Some(name.clone()), name, crate::peek::open("html", code))
        });
        let tools = preview.into_iter().chain(canvas).chain([self.copy(code.to_owned(), true)]);
        self.frame(name, None, tools, words).fill(style::code(t))
    }

    fn table(&self, head: &[Vec<Inline>], rows: &[Vec<Vec<Inline>>]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let plain = |r: &[Vec<Inline>]| r.iter().map(|c| said(c).trim().to_owned()).collect::<Vec<_>>();
        let names = plain(head);
        let data: Vec<Vec<String>> = rows.iter().map(|r| plain(r)).collect();
        let numeric: Vec<bool> = (0..names.len()).map(|i| table::is_numeric(&data, i)).collect();
        let key = format!("{}-{}", self.id, names.join("|"));
        let sorted = self.how.sorted.get(&key).copied();
        let mut order = sorted.map_or_else(|| (0..rows.len()).collect(), |(at, up)| table::order(&data, at, up));
        let filter = self.how.visuals.filters.get(&key).map_or("", String::as_str);
        let wanted = filter.trim().to_lowercase();
        if !wanted.is_empty() {
            order.retain(|&r| data[r].iter().any(|c| c.to_lowercase().contains(&wanted)));
        }

        let wide = |i: usize| {
            let cell = |r: &Vec<String>| r.get(i).map_or(0, |c| c.chars().count());
            let most = data.iter().map(cell).max().unwrap_or(0).max(names[i].chars().count() + 2);
            // Room is shared by what the columns say, as a browser does, and none is squeezed by a long one.
            #[expect(clippy::cast_precision_loss, reason = "a few hundred letters")]
            Track::Share(most.clamp(4, 60) as f32 * 8.0 + 24.0)
        };
        let columns: Vec<Track> = (0..names.len()).map(wide).collect();
        let cell = |inside: El<Msg>, i: usize| {
            let end = numeric.get(i).copied().unwrap_or(false);
            row()
                .align(Align::Start)
                .justify(if end { Justify::End } else { Justify::Start })
                .px(self.size * 0.74)
                .py(self.size * 0.416)
                .fill(t.background)
                .child(inside)
        };
        let letters = |c: &[Inline]| self.words(c, self.size * 0.925).line_height(LINE);
        let heads = head.iter().enumerate().map(|(i, c)| {
            let here = sorted.filter(|s| s.0 == i).map(|s| s.1);
            // Numbers start with the largest.
            let up = !numeric[i];
            let next = match here {
                None => Some((i, up)),
                Some(now) if now == up => Some((i, !up)),
                Some(_) => None,
            };
            let arrow = pic(if here == Some(true) { Pic::Less } else { Pic::Down }, 12.0).opacity(if here.is_some() { 1.0 } else { 0.0 });
            let name = letters(c).weight(600.0).selectable(false);
            let (first, second) = if numeric[i] { (arrow, name) } else { (name, arrow) };
            cell(row().gap(4.0).child(first).child(second), i)
                .fill(t.surface)
                .hover_fill(hover(t))
                .target()
                .role(Role::ColumnHeader)
                .label(names[i].clone())
                .sorted(here)
                .on_press(Msg::Sort(key.clone(), next))
        });
        let lowest = order.last().copied();
        let cells = order
            .iter()
            .flat_map(|&r| rows[r].iter().enumerate().map(move |(i, c)| (r, i, c)))
            .map(|(r, i, c)| {
                let words = letters(c);
                let cell = cell(if numeric[i] { words.even_figures() } else { words }, i);
                let round = |at: usize| if !self.bare && lowest == Some(r) && i == at { WITHIN } else { 0.0 };
                let cell = cell.corners(0.0, 0.0, round(names.len() - 1), round(0));
                if self.bare {
                    return cell;
                }
                // The whole row lights up, so its cells say together that the pointer is there.
                let lit = self.how.visuals.row.as_ref().is_some_and(|(table, row)| *table == key && *row == r);
                let table = key.clone();
                cell.when(lit, |c| c.fill(t.surface))
                    .on_hover(move |here| Msg::Visual(Visual::Row(table.clone(), r, here)))
            });
        // The lines between the cells are what is behind them.
        let inside = grid_of(&columns)
            .align(Align::Stretch)
            .gap(1.0)
            .fill(t.border)
            .when(!self.bare && !rows.is_empty(), |g| g.corners(0.0, 0.0, WITHIN, WITHIN))
            .children(heads.chain(cells));
        if self.bare || rows.is_empty() || names.is_empty() {
            return inside.border(1.0, t.border);
        }
        let shown: Vec<Vec<String>> = std::iter::once(names.clone())
            .chain(order.iter().map(|&i| data[i].clone()))
            .collect();
        let name = w.say(
            "chat.dataTable.table",
            &[
                ("filtered", if filter.is_empty() { "false" } else { "true" }.into()),
                ("shown", order.len().into()),
                ("rows", rows.len().into()),
            ],
        );
        let csv = self.tool(
            None,
            Some(w.t("chat.dataTable.csv")),
            w.t("chat.dataTable.downloadCsv"),
            Msg::Save("table.csv".to_owned(), table::csv(&shown)),
        );
        let say = |k: &str| w.t(&format!("chat.dataTable.{k}"));
        let can = visuals::columns(names.len(), &data);
        let now = self.how.visuals.columns.get(&key).copied().filter(|c| can.contains(c));
        let to = |at: usize| {
            let what = Column {
                at,
                head: names.clone(),
                rows: data.clone(),
            };
            Visual::Column(key.clone(), Some(what))
        };
        let chart = can.first().map(|&first| {
            let next = if now.is_some() {
                Visual::Column(key.clone(), None)
            } else {
                to(first)
            };
            self.turned(say("chart"), now.is_some(), next).tooltip(say("chartANumericColumn"))
        });
        let find = (rows.len() > 8).then(|| {
            let of = key.clone();
            let field = input(filter)
                .key("filter-rows")
                .label(say("filterRows"))
                .placeholder(say("filterRows"))
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .grow()
                .on_input(move |s| Msg::Visual(Visual::Filter(of.clone(), s)));
            col()
                .align(Align::Stretch)
                .child(row().px(12.0).py(6.0).child(field))
                .child(ui::divider(t))
        });
        let inside = now.map_or(inside, |at| {
            let tabs = (can.len() > 1).then(|| {
                let tab = |&c: &usize| {
                    let name = if names[c].is_empty() {
                        w.say("chat.dataTable.column", &[("value", (c + 1).into())])
                    } else {
                        names[c].clone()
                    };
                    self.turned(name, c == at, to(c)).role(Role::Tab)
                };
                let line = row()
                    .wrap()
                    .gap(4.0)
                    .px(12.0)
                    .py(6.0)
                    .color(t.muted)
                    .role(Role::TabList)
                    .label(say("columnToChart"));
                col()
                    .align(Align::Stretch)
                    .child(line.children(can.iter().map(tab)))
                    .child(ui::divider(t))
            });
            col().align(Align::Stretch).maybe(tabs).child(self.column_chart(&key, at))
        });
        let tools = chart.into_iter().chain([self.copy(table::tsv(&shown), false), csv]);
        self.frame(name, None, tools, col().align(Align::Stretch).maybe(find).child(inside))
    }
}

/// A line that is only pictures, each with its address and what it shows; none when there are words in it.
fn pictures(line: &[Inline]) -> Option<Vec<(&str, &str)>> {
    let mut all = Vec::new();
    for part in line {
        match part {
            Inline::Image { src, alt } => all.push((src.as_str(), alt.as_str())),
            Inline::Link { content, .. } => all.extend(pictures(content)?),
            Inline::Text(s) if s.trim().is_empty() => {}
            Inline::LineBreak => {}
            _ => return None,
        }
    }
    (!all.is_empty()).then_some(all)
}

/// The addresses of every picture in the lines and lists of a file.
pub(crate) fn pictured(blocks: &[Block]) -> Vec<String> {
    fn named(line: &[Inline], all: &mut Vec<String>) {
        for part in line {
            match part {
                Inline::Image { src, .. } if !all.contains(src) => all.push(src.clone()),
                Inline::Emphasis(i) | Inline::Strong(i) | Inline::Strikethrough(i) | Inline::Link { content: i, .. } => named(i, all),
                _ => {}
            }
        }
    }
    fn within(blocks: &[Block], all: &mut Vec<String>) {
        for b in blocks {
            match b {
                Block::Paragraph(line) => named(line, all),
                Block::Quote(i) | Block::Callout { blocks: i, .. } | Block::Footnote { blocks: i, .. } => within(i, all),
                Block::List { items, .. } => items.iter().for_each(|i| within(&i.blocks, all)),
                _ => {}
            }
        }
    }
    let mut all = Vec::new();
    within(blocks, &mut all);
    all
}

/// The words of a line without their looks.
fn said(line: &[Inline]) -> String {
    line.iter()
        .map(|part| match part {
            Inline::Text(s) | Inline::Code(s) | Inline::Math { tex: s, .. } => s.clone(),
            Inline::Emphasis(i) | Inline::Strong(i) | Inline::Strikethrough(i) | Inline::Link { content: i, .. } => said(i),
            Inline::LineBreak => "\n".to_owned(),
            Inline::Image { .. } | Inline::FootnoteMark(_) => String::new(),
        })
        .collect()
}

impl Paper<'_> {
    fn words(&self, line: &[Inline], size: f32) -> El<Msg> {
        let mut spans = Vec::new();
        self.add(line, size, &|s| s, &mut spans);
        self.line(spans, size)
    }

    fn line(&self, spans: Vec<Span>, size: f32) -> El<Msg> {
        rich(spans).font_size(size).selectable(true).on_link(Msg::Link)
    }

    /// A picture in a sentence stands on its line. One that isn't there is only named.
    fn picture_in(&self, src: &str, alt: &str, size: f32) -> Span {
        let name = if alt.is_empty() { src } else { alt };
        let Some(d) = self.how.pictures.get(src) else {
            return Span::new(name).italic();
        };
        let image = d.image.clone();
        let (w, h) = (f64::from(image.width()), f64::from(image.height()));
        // No wider than the narrowest panel has room for.
        let by = (f64::from(d.wide.unwrap_or(BADGE)) / w).min(f64::from(BADGE) / w);
        let room = everglass::Size::new(w * by, h * by);
        Span::drawn(name, room, f64::from(size) * 0.1, move |pen| pen.image(&image, pen.size.to_rect()))
    }

    /// How a part of the text looks inside emphasis and links is up to what is around it.
    fn add(&self, line: &[Inline], size: f32, look: &dyn Fn(Span) -> Span, out: &mut Vec<Span>) {
        for part in line {
            match part {
                Inline::Text(s) => out.push(look(Span::new(s.clone()))),
                Inline::Code(s) => out.push(look(Span::new(s.clone()).mono().chip_like(chip(self.t)))),
                Inline::Math { tex: s, .. } => out.push(look(self.formula_in(s, size))),
                Inline::Emphasis(inside) => self.add(inside, size, &|s| look(s.italic()), out),
                Inline::Strong(inside) => self.add(inside, size, &|s| look(s.bold()), out),
                Inline::Strikethrough(inside) => self.add(inside, size, &|s| look(s.strike()), out),
                // `.prose-chat a` in `globals.css`.
                Inline::Link { href, content } if opens(href) => {
                    let (rest, lit) = (self.t.muted, self.t.text);
                    let link = |s: Span| look(s.link(href.clone()).underline_color(rest).hover_underline_color(lit));
                    self.add(content, size, &link, out);
                }
                Inline::Link { content, .. } => self.add(content, size, look, out),
                Inline::Image { alt, src } => out.push(look(self.picture_in(src, alt, size))),
                Inline::FootnoteMark(name) => out.push(look(Span::new(format!("[{name}]")))),
                Inline::LineBreak => out.push(Span::new("\n")),
            }
        }
    }
}

/// What a link in a reply may open: a page or a letter, in the user's own programs.
pub fn opens(address: &str) -> bool {
    let a = address.to_ascii_lowercase();
    a.starts_with("https://") || a.starts_with("http://") || a.starts_with("mailto:")
}

/// The box behind code in a sentence (`.prose-chat :not(pre) > code` in `globals.css`), its edge included.
fn chip(t: &Theme) -> everglass::Chip {
    everglass::Chip {
        edge: Some(t.border),
        size: 0.875,
        pad: (6.6, 3.0),
        ..everglass::Chip::new(t.surface)
    }
}
