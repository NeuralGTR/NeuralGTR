//! What the engine tells the app, on standard output: a kind (one byte), the page's number and the body's length (four bytes each,
//! the lowest first), then the body.
//!
//! - `s`: something said about the engine or a page (`Said`), in JSON
//! - `t`: a message of the page's developer tools, as it is
//! - `p`: a picture: its width and height (four bytes each), then its rows, blue, green, red and a byte that isn't used
//!
//! An app that is slow gets fewer pictures, only ever the newest of each page. Messages all arrive, up to `MOST` bytes waiting.
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    io::Write,
    sync::{Condvar, Mutex},
};

const MOST: usize = 256 << 20;

#[derive(Serialize)]
#[serde(tag = "said", rename_all = "kebab-case")]
pub enum Said<'a> {
    Ready {
        chromium: &'a str,
    },
    /// A page is there: one that was asked for, or a window that page `by` opened.
    Opened {
        ask: Option<u32>,
        by: Option<i32>,
        /// Where a window goes.
        url: &'a str,
    },
    /// Whether it loads, and whether there is somewhere to go back or on to.
    At {
        url: &'a str,
        loading: bool,
        back: bool,
        forward: bool,
    },
    /// The page that is there now, or a new address of the same one.
    Arrived {
        url: &'a str,
    },
    /// All of it is there, with the answer's number.
    Loaded {
        url: &'a str,
        status: i32,
    },
    /// Chromium's number and words for why not.
    Unreachable {
        url: &'a str,
        code: i32,
        words: &'a str,
    },
    Title {
        title: &'a str,
    },
    Console {
        level: &'a str,
        text: &'a str,
        source: &'a str,
        line: i32,
    },
    Found {
        matches: i32,
        at: i32,
    },
    Closed,
    /// Its process ended by itself. The page is still there and can be loaded again.
    Crashed,
    Pointer {
        shape: &'a str,
    },
    /// Whether the page has a place to write in now, so an input method makes sense.
    Writes {
        on: bool,
    },
    /// Where the text that is being composed ends, in points of the page.
    Caret {
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    },
    /// Something the page asked for and didn't get.
    Refused {
        what: &'a str,
        #[serde(skip_serializing_if = "str::is_empty")]
        url: &'a str,
    },
}

#[derive(Default)]
struct Waiting {
    messages: VecDeque<Vec<u8>>,
    bytes: usize,
    pictures: BTreeMap<i32, Vec<u8>>,
    ended: bool,
}

#[derive(Default)]
pub struct Out {
    waiting: Mutex<Waiting>,
    more: Condvar,
}

fn head(kind: u8, page: i32, long: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(9 + long);
    out.push(kind);
    out.extend(page.to_le_bytes());
    out.extend((long as u32).to_le_bytes());
    out
}

impl Out {
    fn waiting(&self) -> std::sync::MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn message(&self, kind: u8, page: i32, body: &[u8]) {
        let mut w = self.waiting();
        if w.ended {
            return;
        }
        let mut all = head(kind, page, body.len());
        all.extend(body);
        w.bytes += all.len();
        w.messages.push_back(all);
        // An app that stopped reading long ago isn't coming back.
        w.ended = w.bytes > MOST;
        self.more.notify_one();
    }

    pub fn say(&self, page: i32, said: &Said) {
        self.message(b's', page, &serde_json::to_vec(said).unwrap_or_default());
    }

    pub fn tools(&self, page: i32, message: &[u8]) {
        self.message(b't', page, message);
    }

    /// `rows` has width x height x 4 bytes.
    pub fn picture(&self, page: i32, width: u32, height: u32, rows: &[u8]) {
        let mut all = head(b'p', page, 8 + rows.len());
        all.extend(width.to_le_bytes());
        all.extend(height.to_le_bytes());
        all.extend(rows);
        self.waiting().pictures.insert(page, all);
        self.more.notify_one();
    }

    /// The page is gone, and so is a picture of it that nobody has seen.
    pub fn forget(&self, page: i32) {
        self.waiting().pictures.remove(&page);
    }

    pub fn end(&self) {
        self.waiting().ended = true;
        self.more.notify_one();
    }

    /// Writes until `end`, or until the app is gone or stopped reading. Messages come before pictures.
    pub fn write(&self, mut to: impl Write) -> std::io::Result<()> {
        loop {
            let mut w = self.waiting();
            while w.messages.is_empty() && w.pictures.is_empty() && !w.ended {
                w = self.more.wait(w).unwrap_or_else(|e| e.into_inner());
            }
            if w.bytes > MOST {
                return Err(std::io::Error::other("The app doesn't read any more."));
            }
            let next = w.messages.pop_front();
            w.bytes -= next.as_ref().map_or(0, Vec::len);
            let Some(next) = next.or_else(|| w.pictures.pop_first().map(|(_, p)| p)) else {
                return to.flush();
            };
            drop(w);
            to.write_all(&next)?;
            to.flush()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Kind, page and body of each.
    fn read(mut all: &[u8]) -> Vec<(char, i32, Vec<u8>)> {
        let mut out = vec![];
        while !all.is_empty() {
            let four = |from: usize| <[u8; 4]>::try_from(&all[from..from + 4]).unwrap();
            let long = u32::from_le_bytes(four(5)) as usize;
            out.push((all[0] as char, i32::from_le_bytes(four(1)), all[9..9 + long].to_vec()));
            all = &all[9 + long..];
        }
        out
    }
    fn written(out: &Out) -> Vec<(char, i32, Vec<u8>)> {
        out.end();
        let mut all = vec![];
        out.write(&mut all).unwrap();
        read(&all)
    }

    #[test]
    fn a_slow_app_gets_every_message_but_only_the_newest_picture_of_each_page() {
        let out = Out::default();
        out.picture(1, 1, 1, &[1; 4]);
        out.tools(1, b"{\"id\":1}");
        out.picture(2, 1, 1, &[2; 4]);
        out.picture(1, 1, 1, &[3; 4]);
        out.say(1, &Said::Closed);
        let picture = |b| [vec![1, 0, 0, 0, 1, 0, 0, 0], vec![b; 4]].concat();
        let all = [
            ('t', 1, b"{\"id\":1}".to_vec()),
            ('s', 1, b"{\"said\":\"closed\"}".to_vec()),
            ('p', 1, picture(3)),
            ('p', 2, picture(2)),
        ];
        assert_eq!(written(&out), all);
    }

    #[test]
    fn a_page_that_closed_shows_nothing_more() {
        let out = Out::default();
        out.picture(1, 1, 1, &[1; 4]);
        out.forget(1);
        assert_eq!(written(&out), []);
    }

    #[test]
    fn it_gives_up_on_an_app_that_never_reads() {
        let out = Out::default();
        for _ in 0..=MOST >> 24 {
            out.tools(1, &vec![0; 1 << 24]);
        }
        assert!(out.write(std::io::sink()).is_err());
    }
}
