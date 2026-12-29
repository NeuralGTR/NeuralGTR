//! Changes to files as lines to draw: from two texts (an edit the agent made) or from git's own output, in one column
//! ([`Hunk::lines`]) or side by side ([`Hunk::side_by_side`]). The line differences are the `similar` crate's.

use std::ops::Range;
use std::time::{Duration, Instant};

use similar::{Algorithm, ChangeTag, DiffOp, TextDiff, capture_diff_slices_deadline};

use crate::visible::mixed_returns;

/// Unchanged lines shown around a change, as git does.
pub const CONTEXT: usize = 3;
/// After this a diff of two very different large texts is finished roughly rather than exactly.
const PATIENCE: Duration = Duration::from_millis(300);
/// Longer lines (minified code) aren't compared by words.
const WORDS_LINE: usize = 2_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineKind {
    Same,
    Added,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub kind: LineKind,
    pub text: String,
    /// Its number in the file before; none for an added line.
    pub old: Option<usize>,
    /// Its number in the file now; none for a removed line.
    pub new: Option<usize>,
}

/// A part of a file with changes, and the lines around them.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Hunk {
    pub old_start: usize,
    pub new_start: usize,
    /// What git names after the numbers: the function the change is in.
    pub heading: String,
    pub lines: Vec<Line>,
}

/// A row of the side-by-side view. Both sides are there for an unchanged line and for a changed one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pair<'a> {
    pub left: Option<&'a Line>,
    pub right: Option<&'a Line>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Diff {
    pub hunks: Vec<Hunk>,
    pub added: usize,
    pub removed: usize,
    /// Its lines end in different ways, so each says how.
    pub returns: bool,
}

/// The changes from `before` to `after`. A file that wasn't there is the empty text.
pub fn diff(before: &str, after: &str, context: usize) -> Diff {
    let lines = |text: &'_ str| -> Vec<String> {
        if text.is_empty() {
            Vec::new()
        } else {
            text.split('\n').map(str::to_owned).collect()
        }
    };
    let (old, new) = (lines(before), lines(after));
    let ops = capture_diff_slices_deadline(Algorithm::Myers, &old, &new, Some(Instant::now() + PATIENCE));
    let mut out = Diff {
        returns: mixed_returns(&[before, after]),
        ..Diff::default()
    };
    // More than all lines is the same as all, and the crate doubles it.
    for group in similar::group_diff_ops(ops, context.min(old.len() + new.len())) {
        let Some(first) = group.first() else { continue };
        let mut hunk = Hunk {
            old_start: first.old_range().start + 1,
            new_start: first.new_range().start + 1,
            ..Hunk::default()
        };
        for op in &group {
            if let DiffOp::Equal { .. } = op {
                hunk.lines.extend(op.old_range().zip(op.new_range()).map(|(o, n)| Line {
                    kind: LineKind::Same,
                    text: old[o].clone(),
                    old: Some(o + 1),
                    new: Some(n + 1),
                }));
                continue;
            }
            out.removed += op.old_range().len();
            out.added += op.new_range().len();
            hunk.lines.extend(op.old_range().map(|o| Line {
                kind: LineKind::Removed,
                text: old[o].clone(),
                old: Some(o + 1),
                new: None,
            }));
            hunk.lines.extend(op.new_range().map(|n| Line {
                kind: LineKind::Added,
                text: new[n].clone(),
                old: None,
                new: Some(n + 1),
            }));
        }
        out.hunks.push(hunk);
    }
    out
}

impl Hunk {
    /// Its rows for two columns: removed lines on the left beside the added ones that took their place.
    pub fn side_by_side(&self) -> Vec<Pair<'_>> {
        let mut rows = Vec::new();
        let mut rest = self.lines.as_slice();
        while let Some(line) = rest.first() {
            if line.kind == LineKind::Same {
                rows.push(Pair {
                    left: Some(line),
                    right: Some(line),
                });
                rest = &rest[1..];
                continue;
            }
            let changed = rest.iter().take_while(|l| l.kind != LineKind::Same).count();
            let (block, after) = rest.split_at(changed);
            let mut left = block.iter().filter(|l| l.kind == LineKind::Removed);
            let mut right = block.iter().filter(|l| l.kind == LineKind::Added);
            loop {
                let pair = Pair {
                    left: left.next(),
                    right: right.next(),
                };
                if pair.left.is_none() && pair.right.is_none() {
                    break;
                }
                rows.push(pair);
            }
            rest = after;
        }
        rows
    }
}

/// The parts of a changed line that differ, as byte ranges of the line before and the line now. Empty when the two have
/// too little in common for the parts to say anything.
pub fn changed_words(before: &str, after: &str) -> (Vec<Range<usize>>, Vec<Range<usize>>) {
    let (mut old, mut new) = (Vec::new(), Vec::new());
    if before.len() > WORDS_LINE || after.len() > WORDS_LINE {
        return (old, new);
    }
    let diff = TextDiff::configure().diff_words(before, after);
    let (mut o, mut n, mut same) = (0, 0, 0);
    let mark = |ranges: &mut Vec<Range<usize>>, at: usize, len: usize| match ranges.last_mut() {
        Some(last) if last.end == at => last.end += len,
        _ => ranges.push(at..at + len),
    };
    for change in diff.iter_all_changes() {
        let word = change.value();
        match change.tag() {
            ChangeTag::Equal => {
                o += word.len();
                n += word.len();
                same += word.trim().len();
            }
            ChangeTag::Delete => {
                mark(&mut old, o, word.len());
                o += word.len();
            }
            ChangeTag::Insert => {
                mark(&mut new, n, word.len());
                n += word.len();
            }
        }
    }
    if same * 3 < before.trim().len().max(after.trim().len()) {
        return (Vec::new(), Vec::new());
    }
    (old, new)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FileChange {
    #[default]
    Changed,
    Added,
    Deleted,
    Renamed,
}

/// One file of a `git diff`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FileDiff {
    /// Its path now, or before for a deleted one.
    pub path: String,
    /// Its path before, for a renamed one.
    pub old_path: Option<String>,
    pub change: FileChange,
    /// Git gives no lines for it.
    pub binary: bool,
    pub diff: Diff,
}

/// The files in the output of `git diff`. Lines are counted by each hunk's numbers, so a removed line that starts with `--`
/// isn't taken for a header; an output that was cut short gives what is there.
pub fn parse_git_diff(text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    // Lines of the current hunk still to come, before and after, and the numbers they have.
    let (mut old_left, mut new_left, mut old, mut new) = (0usize, 0usize, 0usize, 0usize);
    for line in text.split('\n') {
        if (old_left, new_left) != (0, 0)
            && let Some(diff) = files.last_mut().map(|f| &mut f.diff)
            && let Some(hunk) = diff.hunks.last_mut()
        {
            let (kind, body) = match line.as_bytes().first() {
                Some(b'+') if new_left > 0 => (LineKind::Added, &line[1..]),
                Some(b'-') if old_left > 0 => (LineKind::Removed, &line[1..]),
                Some(b' ') => (LineKind::Same, &line[1..]),
                // Some tools cut the space of an empty line.
                None => (LineKind::Same, line),
                // "\ No newline at end of file"
                Some(b'\\') => continue,
                Some(_) => {
                    (old_left, new_left) = (0, 0);
                    continue;
                }
            };
            let (in_old, in_new) = (kind != LineKind::Added, kind != LineKind::Removed);
            hunk.lines.push(Line {
                kind,
                text: body.to_owned(),
                old: in_old.then_some(old),
                new: in_new.then_some(new),
            });
            diff.added += usize::from(kind == LineKind::Added);
            diff.removed += usize::from(kind == LineKind::Removed);
            old += usize::from(in_old);
            new += usize::from(in_new);
            old_left = old_left.saturating_sub(usize::from(in_old));
            new_left = new_left.saturating_sub(usize::from(in_new));
            continue;
        }
        if let Some(names) = line.strip_prefix("diff --git ") {
            files.push(FileDiff {
                path: same_name(names).unwrap_or_default(),
                ..FileDiff::default()
            });
            continue;
        }
        let Some(file) = files.last_mut() else { continue };
        if let Some(h) = hunk_header(line) {
            (old, old_left, new, new_left) = (h.old_start, h.old_lines, h.new_start, h.new_lines);
            file.diff.hunks.push(Hunk {
                old_start: old,
                new_start: new,
                heading: h.heading.to_owned(),
                lines: Vec::new(),
            });
        } else if let Some(name) = line.strip_prefix("+++ ").and_then(|n| side(n, "b/")) {
            file.path = name;
        } else if let Some(name) = line.strip_prefix("--- ").and_then(|n| side(n, "a/")) {
            if file.path.is_empty() || file.change == FileChange::Deleted {
                file.path = name;
            }
        } else if line.starts_with("new file mode ") {
            file.change = FileChange::Added;
        } else if line.starts_with("deleted file mode ") {
            file.change = FileChange::Deleted;
        } else if let Some(name) = line.strip_prefix("rename from ") {
            file.change = FileChange::Renamed;
            file.old_path = Some(unquote(name));
        } else if let Some(name) = line.strip_prefix("rename to ") {
            file.path = unquote(name);
        } else if line.starts_with("Binary files ") || line == "GIT binary patch" {
            file.binary = true;
        }
    }
    files
}

/// What a line of git's output is, for its color.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RawKind {
    /// A header, or a line that is the same.
    Plain,
    Hunk,
    Added,
    Removed,
}

/// One file's part of a `git diff` as git wrote it (`splitUnifiedDiff` and `unifiedKinds` in diff.ts).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawFile {
    pub path: String,
    pub added: usize,
    pub removed: usize,
    pub lines: Vec<(RawKind, String)>,
}

pub fn raw_files(text: &str) -> Vec<RawFile> {
    let mut starts: Vec<usize> = text.match_indices("diff --git ").map(|(i, _)| i).collect();
    starts.retain(|&i| i == 0 || text.as_bytes()[i - 1] == b'\n');
    let ends = starts.iter().skip(1).copied().chain([text.len()]);
    starts
        .iter()
        .zip(ends)
        .map(|(&start, end)| {
            let part = &text[start..end];
            let mut inside = false;
            let lines = part.split('\n').map(|l| {
                let kind = match l.as_bytes().first() {
                    _ if l.starts_with("@@ ") => {
                        inside = true;
                        RawKind::Hunk
                    }
                    Some(b'+') if inside => RawKind::Added,
                    Some(b'-') if inside => RawKind::Removed,
                    _ => RawKind::Plain,
                };
                (kind, l.to_owned())
            });
            let lines: Vec<_> = lines.collect();
            let count = |kind| lines.iter().filter(|l| l.0 == kind).count();
            RawFile {
                path: parse_git_diff(part).pop().map(|f| f.path).unwrap_or_default(),
                added: count(RawKind::Added),
                removed: count(RawKind::Removed),
                lines,
            }
        })
        .collect()
}

impl RawFile {
    /// Where each line is in the file as it is now (`newLineNumbers`).
    pub fn numbers(&self) -> Vec<Option<usize>> {
        let mut next = None;
        let number = |(kind, l): &(RawKind, String)| {
            if *kind == RawKind::Hunk {
                next = hunk_header(l).map(|h| h.new_start);
                return None;
            }
            if *kind == RawKind::Removed || l.starts_with('\\') {
                return None;
            }
            let now = next?;
            next = Some(now + 1);
            Some(now)
        };
        let mut numbers: Vec<_> = self.lines.iter().map(number).collect();
        // What follows the last line break is no line of the file.
        if let (Some(last), Some((_, line))) = (numbers.last_mut(), self.lines.last())
            && line.is_empty()
        {
            *last = None;
        }
        numbers
    }
}

struct Header<'a> {
    old_start: usize,
    old_lines: usize,
    new_start: usize,
    new_lines: usize,
    heading: &'a str,
}

/// `@@ -1,4 +1,6 @@ fn main()`; a count that is left out is 1.
fn hunk_header(line: &str) -> Option<Header<'_>> {
    let (numbers, heading) = line.strip_prefix("@@ -")?.split_once(" @@")?;
    let (old, new) = numbers.split_once(" +")?;
    let range = |r: &str| -> Option<(usize, usize)> {
        let (start, count) = r.split_once(',').unwrap_or((r, "1"));
        Some((start.parse().ok()?, count.parse().ok()?))
    };
    let ((old_start, old_lines), (new_start, new_lines)) = (range(old)?, range(new)?);
    Some(Header {
        old_start,
        old_lines,
        new_start,
        new_lines,
        heading: heading.trim_start(),
    })
}

/// The path of a `---` or `+++` line; none for `/dev/null`.
fn side(name: &str, prefix: &str) -> Option<String> {
    // Git ends a name that has spaces with a tab.
    let name = unquote(name.trim_end_matches('\t'));
    name.strip_prefix(prefix).map(str::to_owned)
}

/// The path in `a/x b/x`. The two are the same wherever no later line names the file (a mode change, a binary), so the
/// middle is known even when the path has spaces.
fn same_name(names: &str) -> Option<String> {
    let (a, b) = names.split_at_checked(names.len() / 2)?;
    let (a, b) = (unquote(a), unquote(b.strip_prefix(' ')?));
    (a.strip_prefix("a/")? == b.strip_prefix("b/")?).then(|| b[2..].to_owned())
}

/// Git writes a path with unusual characters in quotes, its bytes as `\303\251`.
fn unquote(name: &str) -> String {
    let Some(inner) = name.strip_prefix('"').and_then(|n| n.strip_suffix('"')) else {
        return name.to_owned();
    };
    let mut out = Vec::with_capacity(inner.len());
    let mut bytes = inner.bytes().peekable();
    while let Some(b) = bytes.next() {
        if b != b'\\' {
            out.push(b);
            continue;
        }
        match bytes.next() {
            Some(first @ b'0'..=b'7') => {
                let mut value = u32::from(first - b'0');
                for _ in 0..2 {
                    if let Some(digit) = bytes.next_if(|d| matches!(d, b'0'..=b'7')) {
                        value = value * 8 + u32::from(digit - b'0');
                    }
                }
                out.push(value as u8);
            }
            Some(b'n') => out.push(b'\n'),
            Some(b't') => out.push(b'\t'),
            Some(other) => out.push(other),
            None => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
