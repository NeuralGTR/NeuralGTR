//! What can't be seen in a text, written out, so that nothing looks like something else.

/// Text as the user is asked about it: line breaks and tabs stay, what moves the cursor, turns the writing direction
/// round or can't be seen is written out as its code (`visible` in `web/src/lib/agent/visible.ts`).
pub fn visible(words: &str) -> String {
    let mut out = String::with_capacity(words.len());
    for c in words.replace("\r\n", "\n").chars() {
        let unseen = matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}');
        if unseen || c.is_control() && !matches!(c, '\n' | '\t') {
            out.push_str(&format!("<U+{:04X}>", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

/// One line of a file or a diff, the same way; the return a Windows line ends with isn't part of it.
pub fn visible_line(line: &str) -> String {
    visible(line.strip_suffix('\r').unwrap_or(line))
}
