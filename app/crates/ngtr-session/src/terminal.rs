//! What the terminal panel makes of a shell's output and of keys (`web/src/lib/agent/terminal.ts`).

use unicode_width::UnicodeWidthChar;

/// The most characters of output kept.
pub const KEPT: usize = 200_000;

/// One line of the panel, as wide as it at most.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub text: String,
    /// The line was too long and goes on in the next row.
    pub goes_on: bool,
}

/// Keeps the last `max` characters, cut at a line start so the view never begins in the middle of one.
pub fn trim_output(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let from = max
        .checked_sub(1)
        .and_then(|n| text.char_indices().rev().nth(n))
        .map_or(0, |(at, _)| at);
    let cut = &text[from..];
    match cut.find('\n') {
        Some(nl) if from > 0 && nl < 2000 => &cut[nl + 1..],
        _ => cut,
    }
}

/// Adds a typed command: newest last, no repeats in a row, at most 200.
pub fn push_history(list: &mut Vec<String>, line: &str) {
    let line = line.trim();
    if line.is_empty() || list.last().is_some_and(|l| l == line) {
        return;
    }
    list.push(line.to_owned());
    list.drain(..list.len().saturating_sub(200));
}

/// What is shown of the output: colours and cursor movements dropped, and a line written again and again (a progress
/// bar) as it was last. In a real terminal of `cols` columns a longer line goes on in the next row, and a carriage return
/// only goes back to the start of that row (how bash lets a long command go on).
pub fn clean(text: &str, cols: Option<usize>) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('\x1b') {
        plain.push_str(&rest[..at]);
        rest = &rest[at..];
        let n = escape(rest.as_bytes());
        if n == 0 {
            plain.push('\x1b');
        }
        rest = &rest[n.max(1)..];
    }
    plain.push_str(rest);
    let mut out = String::with_capacity(plain.len());
    let mut lines = plain.split('\n').peekable();
    while let Some(line) = lines.next() {
        // Returns right before the end of a line belong to it.
        let line = if lines.peek().is_some() {
            line.trim_end_matches('\r')
        } else {
            line
        };
        let start = out.len();
        let mut parts = line.split('\r').peekable();
        while let Some(part) = parts.next() {
            if !part.is_empty() || parts.peek().is_none() {
                let full = cols.map_or(0, |cols| full_rows(&out[start..], cols));
                out.truncate(start + full);
                out.push_str(part);
            }
        }
        if lines.peek().is_some() {
            out.push('\n');
        }
    }
    out
}

/// How much of a line is in rows that are full, before the row the cursor is in.
fn full_rows(line: &str, cols: usize) -> usize {
    let (mut end, mut wide) = (0, 0);
    for (at, c) in line.char_indices() {
        let n = c.width().unwrap_or(0);
        if wide + n > cols {
            (end, wide) = (at, 0);
        }
        wide += n;
    }
    end
}

/// How long the escape sequence at the start is; 0 when it isn't a whole one.
fn escape(s: &[u8]) -> usize {
    let run = |from: usize, of: fn(u8) -> bool| from + s[from..].iter().take_while(|b| of(**b)).count();
    match s.get(1) {
        Some(b'[') => {
            let at = run(run(2, |b| matches!(b, b'0'..=b'?')), |b| matches!(b, b' '..=b'/'));
            if matches!(s.get(at), Some(b'@'..=b'~')) { at + 1 } else { 0 }
        }
        Some(b']') => {
            let at = run(2, |b| b != 0x07 && b != 0x1b);
            match (s.get(at), s.get(at + 1)) {
                (Some(0x07), _) => at + 1,
                (Some(0x1b), Some(b'\\')) => at + 2,
                _ => 2,
            }
        }
        Some(b'@'..=b'Z' | b'\\'..=b'_') => 2,
        _ => 0,
    }
}

/// Clean output in rows of `cols` columns, broken anywhere.
pub fn rows(clean: &str, cols: usize) -> Vec<Row> {
    let mut out = Vec::new();
    for line in clean.split('\n') {
        let (mut row, mut wide) = (String::new(), 0);
        for c in line.chars() {
            // To the next column that is a multiple of eight.
            let (n, c) = if c == '\t' {
                (8 - wide % 8, ' ')
            } else {
                (c.width().unwrap_or(0), c)
            };
            if wide + n > cols && wide > 0 {
                out.push(Row {
                    text: std::mem::take(&mut row),
                    goes_on: true,
                });
                wide = 0;
            }
            let times = if c == ' ' { n.min(cols.max(1)) } else { 1 };
            row.extend(std::iter::repeat_n(c, times));
            wide += n;
        }
        out.push(Row { text: row, goes_on: false });
    }
    out
}

/// A line of a full-screen program in three: before the cursor, under it, after it. `col` counts columns.
pub fn at_cursor(line: &str, col: usize) -> (&str, &str, &str) {
    let mut wide = 0;
    for (at, c) in line.char_indices() {
        let n = c.width().unwrap_or(0);
        if n > 0 && wide + n > col {
            let end = at + c.len_utf8();
            return (&line[..at], &line[at..end], &line[end..]);
        }
        wide += n;
    }
    (line, " ", "")
}

/// The folder as it is shown: from the project's own folder on ("app/src"), else the full path.
pub fn short_cwd<'a>(cwd: &'a str, root: &str) -> &'a str {
    let base = root.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
    if base.is_empty() {
        return cwd;
    }
    if cwd.ends_with(&format!("/{base}")) {
        return &cwd[cwd.len() - base.len()..];
    }
    cwd.rfind(&format!("/{base}/")).map_or(cwd, |at| &cwd[at + 1..])
}

/// The modifiers held with a key.
#[derive(Debug, Clone, Copy, Default)]
pub struct Held {
    pub ctrl: bool,
    pub alt: bool,
    pub meta: bool,
    pub shift: bool,
}

/// What a key sends to a full-screen program, as an xterm does. `key` is a web page's name for it (`ArrowUp`, `a`). None
/// for keys that are the window's.
pub fn key_bytes(key: &str, held: Held) -> Option<String> {
    if held.meta {
        return None;
    }
    let alt = if held.alt { "\x1b" } else { "" };
    let named = match key {
        "Tab" if held.shift => return Some("\x1b[Z".to_owned()),
        "ArrowUp" => "\x1b[A",
        "ArrowDown" => "\x1b[B",
        "ArrowRight" => "\x1b[C",
        "ArrowLeft" => "\x1b[D",
        "Home" => "\x1b[H",
        "End" => "\x1b[F",
        "Enter" => "\r",
        "Backspace" => "\x7f",
        "Tab" => "\t",
        "Escape" => "\x1b",
        "Delete" => "\x1b[3~",
        "PageUp" => "\x1b[5~",
        "PageDown" => "\x1b[6~",
        "Insert" => "\x1b[2~",
        _ => "",
    };
    if !named.is_empty() {
        return Some(format!("{alt}{named}"));
    }
    let mut letters = key.chars();
    let first = letters.next()?;
    if letters.next().is_some() {
        let n: usize = key.strip_prefix('F')?.parse().ok()?;
        return match n {
            1..=4 => Some(format!("\x1bO{}", ["P", "Q", "R", "S"][n - 1])),
            5..=12 => Some(format!("\x1b[{}~", [15, 17, 18, 19, 20, 21, 23, 24][n - 5])),
            _ => None,
        };
    }
    if !held.ctrl {
        return Some(format!("{alt}{first}"));
    }
    match first.to_ascii_uppercase() {
        c @ '@'..='_' => Some(format!("{alt}{}", char::from(c as u8 - 64))),
        ' ' => Some("\0".to_owned()),
        _ => None,
    }
}
