//! What can't be seen in a text, written out, so that nothing looks like something else.

/// Text as the user is asked about it: line breaks and tabs stay, what moves the cursor, turns the writing direction
/// round or can't be seen is written out as its code (`visible` in `web/src/lib/agent/visible.ts`).
pub fn visible(words: &str) -> String {
    let mut out = String::with_capacity(words.len());
    let mut before = None;
    let mut chars = words.chars().peekable();
    while let Some(c) = chars.next() {
        if unseen(before, c, chars.peek().copied()) {
            out.push_str(&format!("<U+{:04X}>", u32::from(c)));
        } else {
            out.push(c);
        }
        before = Some(c);
    }
    out
}

fn unseen(before: Option<char>, c: char, after: Option<char>) -> bool {
    match c {
        '\n' | '\t' => false,
        '\u{a0}'
        | '\u{ad}'
        | '\u{34f}'
        | '\u{61c}'
        | '\u{115f}'
        | '\u{1160}'
        | '\u{17b4}'
        | '\u{17b5}'
        | '\u{1680}'
        | '\u{180e}'
        | '\u{2000}'..='\u{200b}'
        | '\u{200e}'
        | '\u{200f}'
        | '\u{2028}'..='\u{202f}'
        | '\u{205f}'..='\u{206f}'
        | '\u{2800}'
        | '\u{3164}'
        | '\u{fe00}'..='\u{fe0d}'
        | '\u{feff}'
        | '\u{ffa0}'
        | '\u{fff0}'..='\u{fffb}'
        | '\u{1d173}'..='\u{1d17a}'
        | '\u{e0000}'..='\u{e0fff}' => true,
        // Emoji need these, and only after a symbol, or in a key such as 1️⃣.
        '\u{fe0e}' | '\u{fe0f}' => !before.is_some_and(symbol) && after != Some('\u{20e3}'),
        // Mongolian letters need these after them, and Chinese and Japanese have a wide space of their own.
        '\u{180b}'..='\u{180d}' | '\u{180f}' => !before.is_some_and(|b| matches!(b, '\u{1820}'..='\u{18aa}')),
        '\u{3000}' => !before.is_some_and(wide) && !after.is_some_and(wide),
        // Scripts and emoji need these, and only between two of their characters.
        '\u{200c}' | '\u{200d}' => !(before.is_some_and(joined) && after.is_some_and(joined)),
        _ => c.is_control(),
    }
}

/// What a style selector may follow: the symbols and emoji that have a text and a picture form.
fn symbol(c: char) -> bool {
    matches!(c, '\u{a9}' | '\u{ae}' | '\u{203c}' | '\u{2049}' | '\u{2100}'..='\u{27bf}' | '\u{2900}'..='\u{2bff}' | '\u{3030}' | '\u{303d}'
        | '\u{3297}' | '\u{3299}' | '\u{1f000}'..='\u{1faff}')
}

/// What a joiner may stand between: letters and emoji after the Latin ones, but no other joiner.
fn joined(c: char) -> bool {
    c >= '\u{300}' && !matches!(c, '\u{200c}' | '\u{200d}')
}

/// What the wide space of Chinese and Japanese may stand beside.
fn wide(c: char) -> bool {
    matches!(c, '\u{2e80}'..='\u{2fff}' | '\u{3001}'..='\u{9fff}' | '\u{ac00}'..='\u{d7a3}' | '\u{f900}'..='\u{faff}' | '\u{ff01}'..='\u{ff60}')
}

/// Whether lines end in different ways in these texts, so that a diff has to say which way each one does.
pub fn mixed_returns(texts: &[&str]) -> bool {
    let returns = |t: &&str| t.contains("\r\n");
    let plain = |t: &&str| t.matches('\n').count() > t.matches("\r\n").count();
    texts.iter().any(|t| t.ends_with('\r')) || texts.iter().any(returns) && texts.iter().any(plain)
}

/// One line of a file or a diff, the same way; the return that every line of a Windows file ends with is left out, unless `returns`.
pub fn visible_line(line: &str, returns: bool) -> String {
    visible(if returns { line } else { line.strip_suffix('\r').unwrap_or(line) })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same cases as in `web/src/lib/agent/question.test.ts`.
    #[test]
    fn what_cant_be_seen_is_written_out_and_scripts_and_emoji_stay() {
        for (words, shown) in [
            ("a\r\nb", "a<U+000D>\nb"),
            ("a\u{3164}\u{ffa0}\u{115f}b", "a<U+3164><U+FFA0><U+115F>b"),
            ("a\u{2800}\u{34f}\u{180e}\u{fffa}", "a<U+2800><U+034F><U+180E><U+FFFA>"),
            ("a\u{fe0f}b\u{e0100}", "a<U+FE0F>b<U+E0100>"),
            ("❤\u{fe0f}\u{fe0f}", "❤\u{fe0f}<U+FE0F>"),
            ("ab\u{200d}c 日\u{200c}", "ab<U+200D>c 日<U+200C>"),
            (
                "x\u{a0}=\u{2003}1\u{202f}\u{3000}a\u{180b}",
                "x<U+00A0>=<U+2003>1<U+202F><U+3000>a<U+180B>",
            ),
            ("日本\u{3000}語 ᠠ\u{180b}", "日本\u{3000}語 ᠠ\u{180b}"),
            (
                "می\u{200c}خواهم 1\u{fe0f}\u{20e3} ❤\u{fe0f}\u{200d}🔥 👩🏽\u{200d}💻 ©\u{fe0f}",
                "می\u{200c}خواهم 1\u{fe0f}\u{20e3} ❤\u{fe0f}\u{200d}🔥 👩🏽\u{200d}💻 ©\u{fe0f}",
            ),
        ] {
            assert_eq!(visible(words), shown, "{words:?}");
        }
    }

    #[test]
    fn a_change_of_line_endings_alone_is_seen() {
        for (before, after, mixed) in [
            ("a\r\nb", "a\r\nc", false),
            ("a\nb", "a\nc", false),
            ("", "a\r\nb\r\n", false),
            ("a\r\nb\r\n", "a\nb\n", true),
            ("a\r\nb\nc", "", true),
            ("a\r", "a", true),
        ] {
            assert_eq!(mixed_returns(&[before, after]), mixed, "{before:?} {after:?}");
        }
        assert_eq!(
            (visible_line("a\r", false), visible_line("a\r", true)),
            ("a".into(), "a<U+000D>".into())
        );
    }
}
