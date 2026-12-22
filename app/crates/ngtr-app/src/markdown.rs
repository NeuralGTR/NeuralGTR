//! A reply's blocks as elements.

use everglass::prelude::*;
use ngtr_text::markdown::{self as md, Block, Inline};

use crate::desk::Msg;
use crate::style;

/// Wide enough to read, not wider.
pub const COLUMN: f32 = 720.0;
/// The size of a message's words, and the height of its lines.
pub const SIZE: f32 = 15.0;
const LINE: f32 = 1.8;

pub fn blocks(t: &Theme, all: &[Block]) -> El<Msg> {
    col().align(Align::Stretch).gap(14.0).children(all.iter().map(|b| block(t, b)))
}

fn block(t: &Theme, b: &Block) -> El<Msg> {
    match b {
        Block::Paragraph(line) => words(t, line).font_size(SIZE).line_height(LINE),
        Block::Heading { level, content } => words(t, content)
            .font_size([22.0, 18.5, 16.5][usize::from((*level).clamp(1, 3)) - 1])
            .weight(600.0)
            .line_height(1.35)
            .role(Role::Heading),
        Block::Code { text: code, language, .. } => {
            let name = language
                .as_deref()
                .filter(|l| !l.is_empty())
                .map(|l| text(l).font_size(12.0).color(t.muted));
            col()
                .align(Align::Stretch)
                .gap(6.0)
                .px(14.0)
                .py(12.0)
                .radius(12.0)
                .fill(style::code(t))
                .border(1.0, t.border)
                .maybe(name)
                .child(
                    row().scroll_x().child(
                        text(code.trim_end_matches('\n'))
                            .mono()
                            .font_size(13.0)
                            .line_height(1.6)
                            .selectable(true),
                    ),
                )
        }
        // Formulas are shown as they are written until there is something here that draws them.
        Block::Math { tex, .. } | Block::Html(tex) => text(tex.clone()).mono().font_size(13.0).selectable(true),
        Block::Quote(inside) => row()
            .align(Align::Stretch)
            .gap(12.0)
            .child(row().fixed().w(2.0).fill(t.border))
            .child(blocks(t, inside).grow().color(t.muted)),
        Block::Callout { title, blocks: inside, .. } => col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .radius(10.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .maybe(title.as_ref().map(|s| text(s.clone()).bold()))
            .child(blocks(t, inside)),
        Block::List { start, items, tight } => {
            let line = |(i, item): (usize, &md::ListItem)| {
                let mark = match (item.checked, start) {
                    (Some(on), _) => (if on { "☑" } else { "☐" }).to_owned(),
                    (None, Some(first)) => format!("{}.", first + i),
                    (None, None) => "•".to_owned(),
                };
                row()
                    .align(Align::Start)
                    .gap(4.0)
                    .role(Role::ListItem)
                    .child(text(mark).fixed().min_w(20.0).font_size(SIZE).color(t.muted).line_height(LINE))
                    .child(blocks(t, &item.blocks).grow())
            };
            col()
                .align(Align::Stretch)
                .gap(if *tight { 4.0 } else { 10.0 })
                .role(Role::List)
                .children(items.iter().enumerate().map(line))
        }
        Block::Table { head, rows, .. } => {
            let cell = |c: &Vec<Inline>, first: bool| {
                let it = words(t, c).font_size(14.0);
                row()
                    .align(Align::Start)
                    .px(10.0)
                    .py(8.0)
                    .when(first, |r| r.fill(t.surface))
                    .border(0.5, t.border)
                    .child(if first { it.weight(600.0) } else { it })
            };
            let cells = head
                .iter()
                .map(|c| cell(c, true))
                .chain(rows.iter().flatten().map(|c| cell(c, false)));
            grid(head.len().max(1))
                .align(Align::Stretch)
                .radius(10.0)
                .border(1.0, t.border)
                .clip()
                .children(cells)
        }
        Block::Footnote { name, blocks: inside } => row()
            .align(Align::Start)
            .gap(8.0)
            .color(t.muted)
            .child(text(format!("[{name}]")).fixed())
            .child(blocks(t, inside).grow()),
        Block::Rule => ui::divider(t),
    }
}

fn words(t: &Theme, line: &[Inline]) -> El<Msg> {
    let mut spans = Vec::new();
    add(t, line, &|s| s, &mut spans);
    rich(spans).selectable(true).on_link(Msg::Link)
}

fn add(t: &Theme, line: &[Inline], look: &dyn Fn(Span) -> Span, out: &mut Vec<Span>) {
    for part in line {
        match part {
            Inline::Text(s) => out.push(look(Span::new(s.clone()))),
            Inline::Code(s) => out.push(look(Span::new(s.clone()).mono().chip(t.surface, t.border))),
            Inline::Math { tex: s, .. } => out.push(look(Span::new(s.clone()).mono())),
            Inline::Emphasis(inside) => add(t, inside, &|s| look(s.italic()), out),
            Inline::Strong(inside) => add(t, inside, &|s| look(s.bold()), out),
            Inline::Strikethrough(inside) => add(t, inside, &|s| look(s.strike()), out),
            Inline::Link { href, content } if opens(href) => add(t, content, &|s| look(s.link(href.clone())), out),
            Inline::Link { content, .. } => add(t, content, look, out),
            Inline::Image { alt, src } => out.push(look(Span::new(if alt.is_empty() { src.clone() } else { alt.clone() }).italic())),
            Inline::FootnoteMark(name) => out.push(look(Span::new(format!("[{name}]")))),
            Inline::LineBreak => out.push(Span::new("\n")),
        }
    }
}

/// What a link in a reply may open: a page or a letter, in the user's own programs.
pub fn opens(address: &str) -> bool {
    let a = address.to_ascii_lowercase();
    a.starts_with("https://") || a.starts_with("http://") || a.starts_with("mailto:")
}
