//! Finding past work across sessions (`web/src/lib/agent/session-search.ts`): a session matches when every word is in its
//! title, the user's messages, the agent's replies or the paths of the files it changed.

use std::cmp::Reverse;
use std::sync::Arc;

use ngtr_protocol::{Item, Session};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum HitField {
    Title,
    File,
    You,
    Agent,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionHit {
    pub session: Arc<Session>,
    /// Where the best match is, and the text around it.
    pub field: HitField,
    pub snippet: String,
}

/// Every file a session changed (its subagents' too), in the order first changed.
pub fn session_files(items: &[Arc<Item>]) -> Vec<String> {
    fn walk(items: &[Arc<Item>], out: &mut Vec<String>) {
        for item in items {
            let Item::Tool(tool) = &**item else { continue };
            for e in tool.changed_files().iter() {
                if !e.path.is_empty() && !out.contains(&e.path) {
                    out.push(e.path.clone());
                }
            }
            walk(&tool.sub, out);
        }
    }
    let mut out = Vec::new();
    walk(items, &mut out);
    out
}

fn parts(s: &Session) -> Vec<(HitField, String)> {
    let said = s.items.iter().filter_map(|i| match &**i {
        Item::User(u) if u.auto.is_none() => Some((HitField::You, u.command.clone().unwrap_or_else(|| u.text.clone()))),
        Item::Assistant(a) if !a.text.is_empty() => Some((HitField::Agent, a.text.clone())),
        _ => None,
    });
    let files = session_files(&s.items).into_iter().map(|f| (HitField::File, f));
    [(HitField::Title, s.title.clone())].into_iter().chain(files).chain(said).collect()
}

/// The text around a match, on one line.
fn around(text: &str, term: &str) -> String {
    const LENGTH: usize = 140;
    // As JavaScript's `/\s+/g`: white space at the ends stays as one space.
    let mut flat: Vec<char> = Vec::with_capacity(text.len());
    for c in text.chars() {
        match (c.is_whitespace(), flat.last()) {
            (true, Some(' ')) => {}
            (true, _) => flat.push(' '),
            (false, _) => flat.push(c),
        }
    }
    let term: Vec<char> = term.chars().collect();
    let lower: Vec<char> = flat.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
    let at = lower.windows(term.len().max(1)).position(|w| w == term).unwrap_or(0);
    let start = at.saturating_sub(40);
    let end = (start + LENGTH).min(flat.len());
    let shown: String = flat[start..end].iter().collect();
    let (before, after) = (if start > 0 { "…" } else { "" }, if end < flat.len() { "…" } else { "" });
    format!("{before}{}{after}", shown.trim())
}

/// Sessions matching the words, best first: titles, then file paths, then messages; newer first within each. No words
/// match nothing.
pub fn search_sessions(sessions: &[Arc<Session>], query: &str, limit: usize) -> Vec<SessionHit> {
    let query = query.to_lowercase();
    let terms: Vec<&str> = query.split_whitespace().collect();
    if terms.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<SessionHit> = sessions
        .iter()
        .filter_map(|session| {
            let parts = parts(session);
            let lower: Vec<String> = parts.iter().map(|p| p.1.to_lowercase()).collect();
            if !terms.iter().all(|t| lower.iter().any(|p| p.contains(t))) {
                return None;
            }
            // The best part: the one with the most words, then by field, then the first.
            let has = |i: usize| terms.iter().filter(|t| lower[i].contains(*t)).count();
            let best = (0..parts.len()).min_by_key(|i| (Reverse(has(*i)), parts[*i].0))?;
            let term = terms.iter().find(|t| lower[best].contains(*t)).copied().unwrap_or_default();
            let (field, text) = &parts[best];
            Some(SessionHit {
                session: session.clone(),
                field: *field,
                snippet: if *field == HitField::Title {
                    String::new()
                } else {
                    around(text, term)
                },
            })
        })
        .collect();
    hits.sort_by_key(|h| (h.field, Reverse(h.session.updated_at)));
    hits.truncate(limit);
    hits
}

/// The folder with the home folder shortened to `~` (macOS, Linux and Windows home paths), as `displayPath` in
/// `web/src/lib/agent/files.ts`.
pub fn display_path(root: &str) -> String {
    for home in ["/Users/", "/home/"] {
        if let Some(rest) = root.strip_prefix(home)
            && !rest.is_empty()
            && !rest.starts_with('/')
        {
            return format!("~{}", rest.find('/').map_or("", |at| &rest[at..]));
        }
    }
    let users = root
        .get(1..9)
        .filter(|s| *s == ":\\Users\\" && root.as_bytes()[0].is_ascii_alphabetic());
    match users.map(|_| &root[9..]) {
        Some(rest) if !rest.is_empty() && !rest.starts_with('\\') => format!("~{}", rest.find('\\').map_or("", |at| &rest[at..])),
        _ => root.to_owned(),
    }
}
