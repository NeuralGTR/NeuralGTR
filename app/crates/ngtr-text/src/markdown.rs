//! A reply's Markdown as a tree of blocks: GitHub's flavor with math, as the web app reads it
//! (`web/src/components/chat/markdown.tsx`). Parsed by comrak.
//!
//! Raw HTML is given as text, and a link or picture only with an address that is safe to open. Fenced blocks the app draws
//! (`chart`, `mermaid`, `quiz`, ...) are [`Block::Code`] with that language; drawing them is the interface's.

use std::borrow::Cow;

use comrak::nodes::{AlertType, AstNode, ListType, NodeValue, TableAlignment};
use comrak::{Arena, Options, parse_document};

use crate::mend::mend;

#[derive(Debug, Clone, PartialEq)]
pub enum Block {
    Paragraph(Vec<Inline>),
    Heading {
        level: u8,
        content: Vec<Inline>,
    },
    Code {
        /// The first word after the fence, as written.
        language: Option<String>,
        text: String,
        /// False while its closing fence hasn't come: a drawing waits for the whole of it.
        closed: bool,
    },
    Math {
        tex: String,
        closed: bool,
    },
    Quote(Vec<Block>),
    /// `> [!NOTE]` and its siblings.
    Callout {
        kind: Callout,
        title: Option<String>,
        blocks: Vec<Block>,
    },
    List {
        /// The first number of an ordered list.
        start: Option<usize>,
        /// Without space between the items.
        tight: bool,
        items: Vec<ListItem>,
    },
    Table {
        columns: Vec<Align>,
        head: Vec<Vec<Inline>>,
        rows: Vec<Vec<Vec<Inline>>>,
    },
    Footnote {
        name: String,
        blocks: Vec<Block>,
    },
    Rule,
    /// Raw HTML, to be shown as the text it is.
    Html(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ListItem {
    /// A task's box; none for a plain item.
    pub checked: Option<bool>,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Callout {
    Note,
    Tip,
    Important,
    Warning,
    Caution,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    None,
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Inline {
    Text(String),
    Code(String),
    Emphasis(Vec<Inline>),
    Strong(Vec<Inline>),
    Strikethrough(Vec<Inline>),
    /// `href` is http, https or mailto, or has no scheme: then it may be a file of the project.
    Link {
        href: String,
        content: Vec<Inline>,
    },
    Image {
        src: String,
        alt: String,
    },
    Math {
        tex: String,
        /// Written to stand on its own line.
        display: bool,
    },
    FootnoteMark(String),
    LineBreak,
}

/// Blocks nested deeper than this are left out: nothing readable is, and drawing them must not run out of stack.
const DEEPEST: usize = 64;
/// Stands for a single `$` while parsing, since prices aren't math. A code point no text may use.
const DOLLAR: char = '\u{FDD0}';
/// Follows each `\[` while parsing: a formula that starts with it was in brackets, not in dollars.
const BRACKET: char = '\u{FDD1}';

/// The blocks of a finished text.
pub fn parse(text: &str) -> Vec<Block> {
    read(&quote_bare_callouts(text))
}

/// The blocks of a text that is still being written: what its last words started is shown as if it were finished (bold
/// without its closing `**` is bold), and what can't be told yet (half a link's address, a table's first line) is held
/// back until it can. The whole text goes in each time.
pub fn parse_streaming(text: &str) -> Vec<Block> {
    read(&mend(&quote_bare_callouts(text)))
}

/// A callout written without its `>` becomes one (`quoteBareCallouts` in `web/src/lib/visuals/visuals.ts`): its marker's
/// paragraph is quoted, code is left alone, and markers with nothing between them are one, of the last kind.
fn quote_bare_callouts(text: &str) -> Cow<'_, str> {
    if !text.contains("[!") {
        return Cow::Borrowed(text);
    }
    fn marker(line: &str) -> Option<(String, &str)> {
        let (kind, rest) = line.trim_start().strip_prefix("[!")?.split_once(']')?;
        let kind = kind.to_ascii_uppercase();
        let known = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"].contains(&kind.as_str());
        known.then(|| (kind, rest.trim_start()))
    }
    let mut out: Vec<Cow<'_, str>> = Vec::new();
    let mut fence: Option<&str> = None;
    let mut quoting = false;
    for line in text.split('\n') {
        let start = line.trim_start();
        let mark = ['`', '~']
            .into_iter()
            .map(|c| &start[..start.len() - start.trim_start_matches(c).len()])
            .find(|m| m.len() >= 3);
        if let Some(mark) = mark.filter(|_| fence.is_none_or(|f| start.starts_with(f))) {
            fence = if fence.is_some() { None } else { Some(mark) };
        }
        if fence.is_some() || mark.is_some() {
            quoting = false;
            out.push(line.into());
        } else if let Some((kind, rest)) = marker(line) {
            let last = out.last().map_or("", |l| &**l);
            if quoting && last.starts_with("> [!") && last.ends_with(']') {
                out.pop();
            } else if !last.trim().is_empty() && !last.starts_with('>') {
                out.push("".into());
            }
            out.push(format!("> [!{kind}]").into());
            if !rest.is_empty() {
                out.push(format!("> {rest}").into());
            }
            quoting = true;
        } else {
            quoting = quoting && !line.trim().is_empty() && !line.starts_with('>');
            out.push(if quoting { format!("> {line}").into() } else { line.into() });
        }
    }
    Cow::Owned(out.join("\n"))
}

pub(crate) fn options() -> Options<'static> {
    let mut o = Options::default();
    o.extension.strikethrough = true;
    o.extension.table = true;
    o.extension.autolink = true;
    o.extension.tasklist = true;
    o.extension.footnotes = true;
    o.extension.alerts = true;
    o.extension.math_dollars = true;
    o.extension.math_dollars_block = true;
    o.extension.math_latex = true;
    // Chinese and Japanese put no spaces around bold text.
    o.extension.cjk_friendly_emphasis = true;
    o
}

fn read(text: &str) -> Vec<Block> {
    let text = hide_dollars(text);
    let arena = Arena::new();
    blocks(parse_document(&arena, &text, &options()), 0)
}

/// Replaces each `$` that stands alone, and marks each `\[`.
fn hide_dollars(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut before = '\0';
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let alone = c == '$' && !matches!(before, '$' | '\\') && chars.peek() != Some(&'$');
        out.push(if alone { DOLLAR } else { c });
        if c == '[' && before == '\\' {
            out.push(BRACKET);
        }
        before = c;
    }
    out
}

fn shown(text: &str) -> String {
    text.replace(DOLLAR, "$").replace(BRACKET, "")
}

fn blocks<'a>(parent: &'a AstNode<'a>, depth: usize) -> Vec<Block> {
    if depth > DEEPEST {
        return Vec::new();
    }
    let mut all = Vec::new();
    for node in parent.children() {
        if matches!(node.data().value, NodeValue::Paragraph) {
            paragraph(inlines(node, depth + 1), &mut all);
        } else {
            all.extend(block(node, depth + 1));
        }
    }
    all
}

/// A formula in `\[ \]` stands on lines of its own, wherever in a paragraph it was written.
fn paragraph(line: Vec<Inline>, all: &mut Vec<Block>) {
    let mut words: Vec<Inline> = Vec::new();
    let end = |words: &mut Vec<Inline>, all: &mut Vec<Block>| {
        let blank = |i: &Inline| matches!(i, Inline::LineBreak) || matches!(i, Inline::Text(s) if s.trim().is_empty());
        while words.last().is_some_and(blank) {
            words.pop();
        }
        if !words.is_empty() {
            if let Some(Inline::Text(s)) = words.last_mut() {
                s.truncate(s.trim_end().len());
            }
            all.push(Block::Paragraph(std::mem::take(words)));
        }
    };
    for part in line {
        match part {
            Inline::Math { tex, display: true } => {
                end(&mut words, all);
                let tex = tex.trim().to_owned();
                all.push(Block::Math { tex, closed: true });
            }
            // What follows a formula starts a line.
            Inline::Text(s) if words.is_empty() && matches!(all.last(), Some(Block::Math { .. })) => {
                let s = s.trim_start();
                if !s.is_empty() {
                    words.push(Inline::Text(s.to_owned()));
                }
            }
            Inline::LineBreak if words.is_empty() => {}
            part => words.push(part),
        }
    }
    end(&mut words, all);
}

fn block<'a>(node: &'a AstNode<'a>, depth: usize) -> Option<Block> {
    Some(match &node.data().value {
        NodeValue::Paragraph => {
            let content = inlines(node, depth);
            if content.is_empty() {
                return None;
            }
            Block::Paragraph(content)
        }
        NodeValue::Heading(h) => Block::Heading {
            level: h.level,
            content: inlines(node, depth),
        },
        NodeValue::CodeBlock(c) => Block::Code {
            language: c.info.split_whitespace().next().map(shown),
            text: shown(c.literal.strip_suffix('\n').unwrap_or(&c.literal)),
            closed: c.closed,
        },
        NodeValue::MathBlock(m) => Block::Math {
            tex: shown(m.literal.trim()),
            closed: m.closed,
        },
        NodeValue::BlockQuote => Block::Quote(blocks(node, depth)),
        NodeValue::Alert(a) => Block::Callout {
            kind: match a.alert_type {
                AlertType::Tip => Callout::Tip,
                AlertType::Important => Callout::Important,
                AlertType::Warning => Callout::Warning,
                AlertType::Caution => Callout::Caution,
                _ => Callout::Note,
            },
            title: a.title.as_deref().map(shown),
            blocks: blocks(node, depth),
        },
        NodeValue::List(l) => Block::List {
            start: (l.list_type == ListType::Ordered).then_some(l.start),
            tight: l.tight,
            items: node
                .children()
                .map(|item| ListItem {
                    checked: match &item.data().value {
                        NodeValue::TaskItem(t) => Some(t.symbol.is_some()),
                        _ => None,
                    },
                    blocks: blocks(item, depth),
                })
                .collect(),
        },
        NodeValue::Table(t) => {
            let cells = |row: &'a AstNode<'a>| row.children().map(|cell| inlines(cell, depth)).collect::<Vec<_>>();
            let mut rows = node.children().map(cells);
            Block::Table {
                columns: t
                    .alignments
                    .iter()
                    .map(|a| match a {
                        TableAlignment::Left => Align::Left,
                        TableAlignment::Center => Align::Center,
                        TableAlignment::Right => Align::Right,
                        _ => Align::None,
                    })
                    .collect(),
                head: rows.next().unwrap_or_default(),
                rows: rows.collect(),
            }
        }
        NodeValue::FootnoteDefinition(f) => Block::Footnote {
            name: f.name.clone(),
            blocks: blocks(node, depth),
        },
        NodeValue::ThematicBreak(_) => Block::Rule,
        NodeValue::HtmlBlock(h) => Block::Html(shown(h.literal.trim_end())),
        _ => return None,
    })
}

fn inlines<'a>(parent: &'a AstNode<'a>, depth: usize) -> Vec<Inline> {
    let mut out = Vec::new();
    if depth <= DEEPEST {
        for node in parent.children() {
            inline(node, depth + 1, &mut out);
        }
    }
    out
}

fn inline<'a>(node: &'a AstNode<'a>, depth: usize, out: &mut Vec<Inline>) {
    let mut say = |text: &str| match out.last_mut() {
        Some(Inline::Text(last)) => last.push_str(text),
        _ => out.push(Inline::Text(text.to_owned())),
    };
    let inner = || inlines(node, depth);
    let new = match &node.data().value {
        NodeValue::Text(t) => return say(&shown(t)),
        NodeValue::HtmlInline(t) | NodeValue::Raw(t) => return say(&shown(t)),
        NodeValue::SoftBreak => return say(" "),
        NodeValue::LineBreak => Inline::LineBreak,
        NodeValue::Code(c) => Inline::Code(shown(&c.literal)),
        NodeValue::Emph(_) => Inline::Emphasis(inner()),
        NodeValue::Strong(_) => Inline::Strong(inner()),
        NodeValue::Strikethrough(_) => Inline::Strikethrough(inner()),
        NodeValue::Math(m) => Inline::Math {
            tex: shown(&m.literal),
            // In dollars on one line it is part of the line, as in the web app.
            display: m.literal.starts_with(BRACKET),
        },
        NodeValue::FootnoteReference(f) => Inline::FootnoteMark(f.name.clone()),
        NodeValue::Link(l) => match safe(&l.url) {
            Some(href) => Inline::Link { href, content: inner() },
            // The words stay, the address doesn't.
            None => return out.extend(inner()),
        },
        NodeValue::Image(l) => {
            let alt = plain(&inner());
            match safe(&l.url) {
                Some(src) => Inline::Image { src, alt },
                None => return say(&alt),
            }
        }
        _ => return out.extend(inner()),
    };
    out.push(new);
}

/// An address that may be opened. Anything with another scheme (`javascript:`, `file:`, an app's own) is refused.
fn safe(url: &str) -> Option<String> {
    // Browsers and systems pass over control characters and spaces in a scheme.
    let url: String = shown(url).chars().filter(|c| !c.is_control()).collect();
    let url = url.trim();
    let scheme = url
        .find([':', '/', '?', '#'])
        .filter(|&at| url[at..].starts_with(':'))
        .map(|at| url[..at].to_ascii_lowercase());
    match scheme.as_deref() {
        Some("http" | "https" | "mailto") => Some(url.to_owned()),
        // `src/app.ts:12` has a slash first; `app.ts:12` is a file name with a dot, and no scheme to open has one.
        Some(name) if name.contains('.') => Some(url.to_owned()),
        Some(_) => None,
        // `//host` and `\\host` name another computer without saying how.
        None => (!url.is_empty() && !url.starts_with("//") && !url.contains('\\')).then(|| url.to_owned()),
    }
}

/// The words of some inlines, without their looks: for a title, a search or a screen reader.
pub fn plain(content: &[Inline]) -> String {
    content.iter().fold(String::new(), |mut out, i| {
        match i {
            Inline::Text(t) | Inline::Code(t) | Inline::Math { tex: t, .. } | Inline::Image { alt: t, .. } => out.push_str(t),
            Inline::Emphasis(c) | Inline::Strong(c) | Inline::Strikethrough(c) | Inline::Link { content: c, .. } => out.push_str(&plain(c)),
            Inline::LineBreak => out.push('\n'),
            Inline::FootnoteMark(_) => {}
        }
        out
    })
}
