//! Finishes what a half-written Markdown text has started, so a reply can be drawn while it streams in without its marks
//! flashing by. Only the last paragraph, heading or table cell can be unfinished; a code or math block that is still open
//! is the parser's own business.

use comrak::nodes::{AstNode, NodeValue};
use comrak::{Arena, parse_document};

/// An unclosed `[` further back than this is taken for a bracket, not for a link being written.
const LINK_TEXT: usize = 200;

pub(crate) fn mend(text: &str) -> String {
    // A blank line ended the last paragraph: nothing of it is still to come.
    if text.trim_end_matches([' ', '\t']).ends_with("\n\n") {
        return text.to_owned();
    }
    let text = hold_back(text);
    let Some((from, kind)) = last_leaf(text) else {
        return text.to_owned();
    };
    // Its closing bar ended the cell.
    if kind == NodeKind::Cell && text[from..].replace("\\|", "").contains('|') {
        return text.to_owned();
    }
    format!("{}{}", &text[..from], finish(&text[from..]))
}

/// Without the last lines when they may still become something else than the paragraph they look like now: a table's first
/// lines, or the `---` that would make the line above it a heading.
fn hold_back(text: &str) -> &str {
    let Some((from, NodeKind::Paragraph)) = last_leaf(text) else {
        return text;
    };
    let mut kept = text;
    loop {
        let body = kept.trim_end_matches('\n');
        let start = body[from..].rfind('\n').map_or(from, |at| from + at + 1);
        let line = body[start..].trim_start_matches(['>', ' ', '\t']);
        let underline = start > from && body.len() == kept.len() && !line.is_empty() && line.chars().all(|c| matches!(c, '-' | '=' | ' '));
        if !line.starts_with('|') && !underline {
            return kept;
        }
        kept = &kept[..start];
        if start == from {
            return kept;
        }
    }
}

#[derive(PartialEq)]
enum NodeKind {
    Paragraph,
    Cell,
    Other,
}

/// Where the text's last paragraph, heading or table cell starts; none when it ends in anything else.
fn last_leaf(text: &str) -> Option<(usize, NodeKind)> {
    let arena = Arena::new();
    let mut node: &AstNode = parse_document(&arena, text, &crate::markdown::options());
    loop {
        // A row being written is filled up with empty cells that end before they start.
        node = node
            .reverse_children()
            .find(|n| !matches!(n.data().value, NodeValue::TableCell) || n.data().sourcepos.end >= n.data().sourcepos.start)?;
        let data = node.data();
        let kind = match &data.value {
            NodeValue::Paragraph => NodeKind::Paragraph,
            // A line of `---` or `===` below a paragraph made it one.
            NodeValue::Heading(h) if h.setext => NodeKind::Paragraph,
            NodeValue::Heading(_) => NodeKind::Other,
            NodeValue::TableCell => NodeKind::Cell,
            NodeValue::CodeBlock(_) | NodeValue::MathBlock(_) | NodeValue::HtmlBlock(_) | NodeValue::ThematicBreak(_) => return None,
            _ => continue,
        };
        let at = data.sourcepos.start;
        let line = text
            .split_inclusive('\n')
            .take(at.line.checked_sub(1)?)
            .map(str::len)
            .sum::<usize>();
        let from = line + at.column.checked_sub(1)?;
        return text.is_char_boundary(from).then_some((from, kind));
    }
}

/// The inline text with its open marks closed.
fn finish(text: &str) -> String {
    let bytes = text.as_bytes();
    // Marks that are open: the character and how many of it.
    let mut open: Vec<(u8, usize)> = Vec::new();
    // Where each open `[` is, and whether it starts a picture.
    let mut brackets: Vec<(usize, bool)> = Vec::new();
    // The end of what is kept, and the `[` to leave out.
    let mut end = text.len();
    let mut without = Vec::new();
    let mut closing = String::new();

    let mut i = 0;
    while i < end {
        match bytes[i] {
            b'\\' => {
                let close = match bytes.get(i + 1) {
                    Some(b'(') => "\\)",
                    Some(b'[') => "\\]",
                    Some(_) => {
                        i += 2;
                        continue;
                    }
                    None => {
                        end = i;
                        break;
                    }
                };
                match text[i + 2..].find(close) {
                    Some(at) => i += 2 + at + 2,
                    // Half a formula says nothing.
                    None => end = i,
                }
            }
            b'$' if bytes.get(i + 1) == Some(&b'$') => match text[i + 2..].find("$$") {
                Some(at) => i += 2 + at + 2,
                None => end = i,
            },
            b'`' => {
                let n = run(bytes, i);
                match closing_ticks(bytes, i + n, n) {
                    Some(after) => i = after,
                    None if text[i + n..].trim().is_empty() => end = i,
                    None => {
                        // Closed before the marks around it; the first ticks of its own closing may be here already.
                        end = text.trim_end_matches('`').len().max(i + n);
                        closing = "`".repeat(n);
                        break;
                    }
                }
            }
            b'!' if bytes.get(i + 1) == Some(&b'[') => {
                brackets.push((i, true));
                i += 2;
            }
            b'[' => {
                brackets.push((i, false));
                i += 1;
            }
            b']' => {
                let bracket = brackets.pop();
                i += 1;
                let Some((start, picture)) = bracket else { continue };
                if text[i..].trim().is_empty() {
                    // The address may be next.
                    if picture {
                        end = start;
                    } else {
                        without.push(start);
                        end = i - 1;
                    }
                } else if bytes[i] == b'(' {
                    match text[i..].find([')', '\n']) {
                        Some(at) => i += at + 1,
                        // Half an address: a link's words without it, a picture not at all.
                        None if picture => end = start,
                        None => {
                            without.push(start);
                            end = i - 1;
                        }
                    }
                }
            }
            b'<' if bytes.get(i + 1).is_none_or(|c| c.is_ascii_alphabetic() || *c == b'/') && !text[i..].contains(['>', ' ', '\n']) => {
                end = i
            }
            mark @ (b'*' | b'_' | b'~') => {
                let n = run(bytes, i);
                let before = text[..i].chars().next_back();
                let after = text[i + n..].chars().next();
                let inside_word = |c: Option<char>| mark == b'_' && c.is_some_and(char::is_alphanumeric);
                let opens = after.is_some_and(|c| !c.is_whitespace()) && !inside_word(before);
                let closes = before.is_some_and(|c| !c.is_whitespace()) && !inside_word(after);
                let mut left = n;
                while closes && left > 0 {
                    let Some(at) = open.iter().rposition(|(c, _)| *c == mark) else {
                        break;
                    };
                    open.truncate(at + 1);
                    let used = left.min(open[at].1);
                    left -= used;
                    open[at].1 -= used;
                    if open[at].1 == 0 {
                        open.pop();
                    }
                }
                if left > 0 && after.is_none() {
                    // The start of something with nothing in it yet.
                    end = i + n - left;
                    break;
                }
                if left > 0 && opens && (mark != b'~' || left == 2) {
                    open.push((mark, left));
                }
                i += n;
            }
            _ => i += 1,
        }
    }

    for (start, picture) in brackets {
        if start < end && end - start < LINK_TEXT && !text[start..end].contains('\n') {
            if picture {
                end = start;
            } else {
                without.push(start);
            }
        }
    }
    without.sort_unstable();
    let mut out = String::with_capacity(end + 8);
    let mut from = 0;
    for at in without.into_iter().filter(|at| *at < end) {
        out.push_str(&text[from..at]);
        from = at + 1;
    }
    out.push_str(&text[from..end]);
    if closing.is_empty() && open.is_empty() {
        return out;
    }
    // A closing mark has to follow a word.
    out.truncate(out.trim_end().len());
    out.push_str(&closing);
    for (mark, n) in open.into_iter().rev() {
        out.extend(std::iter::repeat_n(char::from(mark), n));
    }
    out
}

/// How many times the character at `i` comes in a row.
fn run(bytes: &[u8], i: usize) -> usize {
    bytes[i..].iter().take_while(|b| **b == bytes[i]).count()
}

/// The place after the next run of exactly `n` backticks.
fn closing_ticks(bytes: &[u8], mut i: usize, n: usize) -> Option<usize> {
    while i < bytes.len() {
        if bytes[i] != b'`' {
            i += 1;
            continue;
        }
        let found = run(bytes, i);
        i += found;
        if found == n {
            return Some(i);
        }
    }
    None
}
