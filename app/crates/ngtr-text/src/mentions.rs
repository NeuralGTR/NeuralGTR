//! Pictures named in a message, `@pasted-image-1.png`, as `web/src/lib/chat/image-mentions.ts` has them.

/// The text cut at each `@name` of a picture in `names`: a piece, and whether it is a name.
pub fn parts<'a>(text: &'a str, names: &[&str]) -> Vec<(&'a str, bool)> {
    let mut known = names.to_vec();
    // Longest first, so `@a.png` never takes the start of `@a.png-2`.
    known.sort_by_key(|n| std::cmp::Reverse(n.len()));
    let (mut out, mut from) = (Vec::new(), 0);
    for (i, _) in text.match_indices('@') {
        let before = text[..i].chars().next_back();
        if i < from || before.is_some_and(|c| !c.is_whitespace() && c != '(') {
            continue;
        }
        let rest = &text[i + 1..];
        let ends = |n: &str| !rest[n.len()..].starts_with(|c: char| c.is_alphanumeric() || c == '_' || c == '-');
        let Some(name) = known.iter().find(|n| rest.starts_with(**n) && ends(n)) else {
            continue;
        };
        if i > from {
            out.push((&text[from..i], false));
        }
        from = i + 1 + name.len();
        out.push((&text[i..from], true));
    }
    if from < text.len() || out.is_empty() {
        out.push((&text[from..], false));
    }
    out
}

/// What to write between `before` and `after` to name these, with spaces where they'd touch a word.
pub fn put(before: &str, after: &str, names: &[String]) -> String {
    let start = !before.is_empty() && !before.ends_with(|c: char| c.is_whitespace() || c == '(');
    let end = !after.starts_with(|c: char| c.is_whitespace() || ".,;:!?)".contains(c));
    let all: Vec<String> = names.iter().map(|n| format!("@{n}")).collect();
    format!("{}{}{}", if start { " " } else { "" }, all.join(" "), if end { " " } else { "" })
}

/// The text without `@name`, and without the space it leaves doubled.
pub fn remove(text: &str, name: &str) -> String {
    let parts = parts(text, &[name]);
    if !parts.iter().any(|p| p.1) {
        return text.to_owned();
    }
    let mut out = String::new();
    for (piece, _) in parts.into_iter().filter(|p| !p.1) {
        let doubled = piece.starts_with(' ') && (out.is_empty() || out.ends_with(char::is_whitespace));
        out.push_str(if doubled { &piece[1..] } else { piece });
    }
    out
}

/// The name that Backspace took out whole, when that is all that changed and the text names it nowhere else.
pub fn taken<'a>(old: &str, new: &str, names: &[&'a str]) -> Option<&'a str> {
    let mut at = 0;
    for (piece, is_name) in parts(old, names) {
        let end = at + piece.len();
        let gone = |to: usize| old[..at].len() + old[to..].len() == new.len() && new.starts_with(&old[..at]) && new.ends_with(&old[to..]);
        if is_name && (gone(end) || (old[end..].starts_with(' ') && gone(end + 1))) {
            let name = names.iter().find(|n| **n == &piece[1..])?;
            return (!new.contains(piece)).then_some(*name);
        }
        at = end;
    }
    None
}
