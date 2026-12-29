//! The `@` menu: files, folders and references to name in a message, as `web/src/lib/agent/mentions.ts` offers them.

use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Named {
    Reference {
        name: String,
        source: String,
    },
    /// Ends in a slash.
    Folder(String),
    File(String),
}

impl Named {
    /// What is written after the `@`.
    pub fn name(&self) -> &str {
        match self {
            Named::Reference { name, .. } | Named::Folder(name) | Named::File(name) => name,
        }
    }
}

/// The `@word` that `before`, the text before the caret, ends in: where its `@` is and what is typed after it.
pub fn at(before: &str) -> Option<(usize, String)> {
    before.match_indices('@').find_map(|(i, _)| {
        let starts = before[..i].chars().next_back().is_none_or(|c| c.is_whitespace() || c == '(');
        let word = before[i + 1..].replace("\\ ", "\0");
        let whole = !word.contains(|c: char| c.is_whitespace() || c == '#');
        (starts && whole).then(|| (i, word.replace('\0', " ")))
    })
}

/// Whether the letters of `q` are in `text` in this order.
fn in_order(text: &str, q: &str) -> bool {
    let mut left = text.chars();
    q.chars().all(|c| left.any(|l| l == c))
}

/// The paths that match, best first: a name that starts with what is typed, has it, a path that has it, its letters.
fn matching<'a>(paths: impl Iterator<Item = &'a str>, query: &str, max: usize) -> Vec<&'a str> {
    let q = query.to_lowercase();
    let mut found: Vec<(u8, usize, &str)> = paths
        .filter_map(|path| {
            let lower = path.to_lowercase();
            let name = lower.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
            let how = match () {
                () if name.starts_with(&q) => 0,
                () if name.contains(&q) => 1,
                () if lower.contains(&q) => 2,
                () if in_order(&lower, &q) => 3,
                () => return None,
            };
            Some((how, path.encode_utf16().count(), path))
        })
        .collect();
    found.sort_by_key(|f| (f.0, f.1));
    found.into_iter().take(max).map(|f| f.2).collect()
}

/// The menu's rows for what is typed. `references`: names, and what they stand for.
pub fn offered(query: &str, files: &[String], references: &[(String, String)]) -> Vec<Named> {
    const MOST: usize = 50;
    let q = query.to_lowercase();
    let mut all: Vec<Named> = references
        .iter()
        .filter(|(name, _)| name.to_lowercase().starts_with(&q))
        .map(|(name, source)| Named::Reference {
            name: name.clone(),
            source: source.clone(),
        })
        .collect();
    let mut seen = HashSet::new();
    let folders: Vec<&str> = files
        .iter()
        .flat_map(|f| f.match_indices('/').filter(|(i, _)| *i > 0).map(|(i, _)| &f[..=i]))
        .filter(|f| seen.insert(*f))
        .collect();
    let paths = matching(
        files.iter().map(String::as_str).chain(folders),
        query,
        MOST.saturating_sub(all.len()),
    );
    all.extend(paths.into_iter().map(|p| {
        if p.ends_with('/') {
            Named::Folder(p.to_owned())
        } else {
            Named::File(p.to_owned())
        }
    }));
    all
}

/// The text with the word at `start` completed, and where the caret goes. After a folder there is no space, so the menu
/// goes on into it.
pub fn complete(before: &str, after: &str, start: usize, name: &str) -> (String, usize) {
    let space = if name.ends_with('/') { "" } else { " " };
    let put = format!("{}@{}{space}", &before[..start], name.replace(' ', "\\ "));
    let mut rest = after;
    loop {
        rest = match rest.strip_prefix("\\ ") {
            Some(r) => r,
            None => match rest.chars().next().filter(|c| !c.is_whitespace()) {
                Some(c) => &rest[c.len_utf8()..],
                None => break,
            },
        };
    }
    let caret = put.len();
    // The space already there is the one after the word.
    let rest = rest.strip_prefix(space).unwrap_or(rest);
    (put + rest, caret)
}
