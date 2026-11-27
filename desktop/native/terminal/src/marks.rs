//! What the shell tells the service between its output: OSC 133;D;<code> when a command ends and the prompt comes
//! back, and OSC 7 with the folder it is in. The app sets the shell up to print both (desktop/src/code/terminal.ts);
//! any other escape is left to the screen parser. Sequences can arrive split across reads, so the scanner keeps an
//! unfinished one for the next read.

#[derive(Debug, PartialEq, Eq)]
pub enum Mark {
    /// The prompt is back, after a command that exited with this code.
    Prompt(i32),
    /// The shell's folder.
    Cwd(String),
}

/// An OSC longer than this isn't one of ours: it is dropped rather than held on to.
const MAX_OSC: usize = 4096;

#[derive(Default)]
pub struct Scanner {
    /// The start of an OSC not finished in the last read (from its ESC on).
    pending: Vec<u8>,
}

impl Scanner {
    pub fn feed(&mut self, data: &[u8]) -> Vec<Mark> {
        let mut buf = std::mem::take(&mut self.pending);
        buf.extend_from_slice(data);
        let mut marks = Vec::new();
        let mut i = 0;
        while i + 1 < buf.len() || (i < buf.len() && buf[i] == 0x1b) {
            if buf[i] != 0x1b {
                i += 1;
                continue;
            }
            if i + 1 >= buf.len() {
                // A lone ESC at the end: maybe the start of an OSC.
                self.pending = buf[i..].to_vec();
                return marks;
            }
            if buf[i + 1] != b']' {
                i += 1;
                continue;
            }
            let body = i + 2;
            match find_end(&buf[body..]) {
                Some((len, term)) => {
                    if let Some(m) = parse(&buf[body..body + len]) {
                        marks.push(m);
                    }
                    i = body + len + term;
                }
                None => {
                    if buf.len() - i <= MAX_OSC {
                        self.pending = buf[i..].to_vec();
                    }
                    return marks;
                }
            }
        }
        marks
    }
}

/// The OSC body's length and the terminator's (BEL, or ESC \).
fn find_end(b: &[u8]) -> Option<(usize, usize)> {
    for (j, &c) in b.iter().enumerate() {
        if c == 0x07 {
            return Some((j, 1));
        }
        if c == 0x1b && b.get(j + 1) == Some(&b'\\') {
            return Some((j, 2));
        }
    }
    None
}

fn parse(body: &[u8]) -> Option<Mark> {
    let s = std::str::from_utf8(body).ok()?;
    if let Some(rest) = s.strip_prefix("133;D") {
        let code = rest.strip_prefix(';').and_then(|c| c.trim().parse().ok()).unwrap_or(0);
        return Some(Mark::Prompt(code));
    }
    let url = s.strip_prefix("7;")?;
    cwd_of(url).map(Mark::Cwd)
}

/// `file://host/path` as a path: `/home/me/app`, or `C:/Users/me/app` on Windows (`file://host/C:/...`).
pub fn cwd_of(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let path = &rest[rest.find('/')?..];
    let b = path.as_bytes();
    let windows = b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':';
    Some(if windows { path[1..].to_string() } else { path.to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_prompts_and_folders_between_output() {
        let mut s = Scanner::default();
        let marks = s.feed(b"hello\x1b]133;D;2\x07\x1b]7;file://mac/Users/me/app\x07me $ ");
        assert_eq!(marks, vec![Mark::Prompt(2), Mark::Cwd("/Users/me/app".into())]);
        assert_eq!(s.feed(b"\x1b]133;D\x1b\\"), vec![Mark::Prompt(0)]);
    }

    #[test]
    fn keeps_a_sequence_split_across_reads() {
        let mut s = Scanner::default();
        assert!(s.feed(b"out\x1b").is_empty());
        assert!(s.feed(b"]133;D;1").is_empty());
        assert_eq!(s.feed(b"27\x07rest"), vec![Mark::Prompt(127)]);
    }

    #[test]
    fn leaves_other_escapes_and_drops_runaway_ones() {
        let mut s = Scanner::default();
        assert!(s.feed(b"\x1b[31mred\x1b[0m\x1b]0;title\x07").is_empty());
        let mut long = b"\x1b]7;file://h/".to_vec();
        long.extend(std::iter::repeat_n(b'a', MAX_OSC + 10));
        assert!(s.feed(&long).is_empty());
        assert!(s.pending.is_empty());
        assert_eq!(s.feed(b"\x1b]133;D;0\x07"), vec![Mark::Prompt(0)]);
    }

    #[test]
    fn reads_windows_folders() {
        assert_eq!(cwd_of("file://localhost/C:/Users/me").as_deref(), Some("C:/Users/me"));
        assert_eq!(cwd_of("file:///tmp").as_deref(), Some("/tmp"));
        assert_eq!(cwd_of("http://x/y"), None);
    }
}
