//! What the engine tells the app, on standard output: a kind (one byte), the page's number and the body's length (four bytes each,
//! the lowest first), then the body.
//!
//! - `s`: something said about the engine or a page (`Said`), in JSON
//! - `t`: a message of the page's developer tools, as it is
//! - `a`: what a page plays, on Linux: how many moments a second and samples in each (four bytes each), then the samples. Without any, it is over
//! - `p`: a picture: its width and height (four bytes each), then its rows, blue, green, red and a byte that isn't used
//!
//! A page decides how often it changes its title or writes a line, so it mustn't fill the app with them: of its title, its pointer
//! and its caret only the newest is said, every `EVERY`, and of its lines so many a second. An app that is slow gets fewer pictures,
//! only ever the newest of each page, and of what a page plays the last half second. All else arrives, in its order, up to `MOST` bytes waiting.
use crate::{orders::Cookie, sites::Kept};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, VecDeque},
    io::Write,
    sync::{Condvar, Mutex},
    time::{Duration, Instant},
};

const MOST: usize = 256 << 20;
const EVERY: Duration = Duration::from_millis(50);
/// Lines of the console, and things that were refused, in a second of a page. The app keeps the last 300.
const LINES: u32 = 1000;
/// With so much waiting, the developer tools' news is left out. Their answers aren't.
const NEWS: usize = 16 << 20;
/// So many samples of a page may wait. What is late is worse than a gap.
const HEARD: usize = 48_000;

#[derive(Serialize)]
#[serde(tag = "said", rename_all = "kebab-case")]
pub enum Said<'a> {
    Ready {
        chromium: &'a str,
    },
    /// An extension isn't loaded, by its place among those that were asked for: why, and what of it that is about.
    ExtensionRefused {
        n: usize,
        why: &'a str,
        #[serde(skip_serializing_if = "str::is_empty")]
        what: &'a str,
    },
    /// All that one has stored now, for the app to keep.
    ExtensionStored {
        n: usize,
        all: &'a Value,
    },
    /// The background of one took too much, and was ended. Chromium starts it again when it is needed.
    ExtensionStopped {
        why: &'a str,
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
    /// A website's download, which waits until the app says where it goes. Its name is the website's words.
    Download {
        n: u32,
        url: &'a str,
        name: &'a str,
        /// Zero when nobody knows.
        size: i64,
    },
    Downloading {
        n: u32,
        got: i64,
        of: i64,
    },
    /// All of it is there, or nothing is.
    Downloaded {
        n: u32,
        worked: bool,
    },
    /// A website wants something that the user is asked about, and waits.
    Asks {
        n: u32,
        what: &'a [&'a str],
        from: &'a str,
    },
    /// A website that may shows a notification: its words, and whose they are.
    Notice {
        n: u32,
        title: &'a str,
        body: &'a str,
        silent: bool,
        from: &'a str,
    },
    /// A website wants a name and a password in the browser's own way, and waits for the user.
    SignIn {
        n: u32,
        from: &'a str,
    },
    /// All cookies of websites that outlive a browser, for the app to keep.
    Cookies {
        all: &'a [&'a Cookie],
    },
    /// A site is opened for the first time, and waits for what the app has of it.
    SiteWanted {
        site: &'a str,
    },
    /// All that a site keeps besides cookies, for the app to keep. None: nothing any more.
    Site {
        site: &'a str,
        all: Option<&'a Kept>,
    },
    /// A site took something out of its localStorage, so all of that is gone for now, and its databases stay.
    SiteLess {
        site: &'a str,
    },
    /// The app's cookies are in, except so many that Chromium refused.
    Took {
        n: u32,
        refused: u32,
    },
    /// One of the app's own pages tells it something.
    Message {
        text: &'a str,
    },
    /// Something the page asked for and didn't get.
    Refused {
        what: &'a str,
        #[serde(skip_serializing_if = "str::is_empty")]
        url: &'a str,
        /// The page that was asked for and isn't there, so it has no number.
        #[serde(skip_serializing_if = "Option::is_none")]
        ask: Option<u32>,
    },
}

/// What there is one of at a time, so that a newer one takes the place of the one before.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Now {
    Title,
    Pointer,
    /// Whether the page writes, and where: the later of the two says both.
    Caret,
}

struct Later {
    /// Not before then.
    at: Instant,
    what: Option<Vec<u8>>,
}

#[derive(Default)]
struct Waiting {
    later: BTreeMap<(i32, Now), Later>,
    /// Since when a page's lines are counted, and how many there were.
    lines: BTreeMap<i32, (Option<Instant>, u32)>,
    messages: VecDeque<Vec<u8>>,
    bytes: usize,
    pictures: BTreeMap<i32, Vec<u8>>,
    /// Not more than each page says in a moment, so it goes before all else.
    sounds: VecDeque<(i32, Vec<u8>)>,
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

impl Waiting {
    fn push(&mut self, all: Vec<u8>) {
        self.bytes += all.len();
        self.messages.push_back(all);
        // An app that stopped reading long ago isn't coming back.
        self.ended |= self.bytes > MOST;
    }

    /// Puts what was kept for later in its place, where `which` says so.
    fn catch_up(&mut self, which: impl Fn(i32, &Later) -> bool) {
        let due: Vec<_> = self
            .later
            .iter_mut()
            .filter(|(key, l)| which(key.0, l))
            .filter_map(|(_, l)| {
                let what = l.what.take();
                l.at = Instant::now() + EVERY;
                what
            })
            .collect();
        due.into_iter().for_each(|m| self.push(m));
    }

    /// When the next of them is due.
    fn next(&self) -> Option<Instant> {
        self.later.values().filter(|l| l.what.is_some()).map(|l| l.at).min()
    }

    /// Whether another line of the page is passed on. The first one too many gives the words that say so.
    fn line(&mut self, page: i32) -> Result<(), bool> {
        let (since, count) = self.lines.entry(page).or_default();
        if since.is_none_or(|s| s.elapsed() >= Duration::from_secs(1)) {
            (*since, *count) = (Some(Instant::now()), 0);
        }
        *count += 1;
        if *count <= LINES { Ok(()) } else { Err(*count == LINES + 1) }
    }
}

fn message(kind: u8, page: i32, body: &[u8]) -> Vec<u8> {
    let mut all = head(kind, page, body.len());
    all.extend(body);
    all
}

fn said_by(page: i32, said: &Said) -> Vec<u8> {
    message(b's', page, &serde_json::to_vec(said).unwrap_or_default())
}

impl Out {
    fn waiting(&self) -> std::sync::MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// How much waits for the app.
    pub fn waits(&self) -> usize {
        self.waiting().bytes
    }

    /// Also of a page that has said more lines than it may.
    pub fn insist(&self, page: i32, said: &Said) {
        let mut w = self.waiting();
        if !w.ended {
            w.push(said_by(page, said));
            self.more.notify_one();
        }
    }

    pub fn say(&self, page: i32, said: &Said) {
        let mut w = self.waiting();
        if w.ended {
            return;
        }
        let now = match said {
            Said::Title { .. } => Some(Now::Title),
            Said::Pointer { .. } => Some(Now::Pointer),
            Said::Writes { .. } | Said::Caret { .. } => Some(Now::Caret),
            _ => None,
        };
        if let Some(now) = now {
            let later = w.later.entry((page, now)).or_insert_with(|| Later {
                at: Instant::now(),
                what: None,
            });
            later.what = Some(said_by(page, said));
            w.catch_up(|_, l| l.at <= Instant::now());
        } else if matches!(said, Said::Console { .. } | Said::Refused { .. }) {
            match w.line(page) {
                Ok(()) => w.push(said_by(page, said)),
                Err(true) => {
                    let text = "This page writes more lines than can be kept up with. Some are left out.";
                    let missing = Said::Console {
                        level: "warning",
                        text,
                        source: "",
                        line: 0,
                    };
                    w.push(said_by(page, &missing));
                }
                Err(false) => return,
            }
        } else {
            // A title belongs to the page that was there when it came.
            w.catch_up(|of, _| of == page);
            w.push(said_by(page, said));
            if matches!(said, Said::Closed) {
                w.later.retain(|(of, _), _| *of != page);
                w.lines.remove(&page);
            }
        }
        self.more.notify_one();
    }

    pub fn tools(&self, page: i32, body: &[u8]) {
        let mut w = self.waiting();
        let answer = body.starts_with(b"{\"id\":");
        if !w.ended && (answer || w.bytes < NEWS) {
            w.push(message(b't', page, body));
            self.more.notify_one();
        }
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

    /// `samples` has `sides` of them for each moment.
    pub fn sound(&self, page: i32, rate: u32, sides: u32, samples: &[f32]) {
        let mut all = head(b'a', page, 8 + samples.len() * 4);
        all.extend(rate.to_le_bytes());
        all.extend(sides.to_le_bytes());
        samples.iter().for_each(|s| all.extend(s.to_le_bytes()));
        let mut w = self.waiting();
        if w.ended {
            return;
        }
        w.sounds.push_back((page, all));
        let mut room = HEARD * 4;
        let mut late: Vec<bool> = w
            .sounds
            .iter()
            .rev()
            .map(|(of, s)| {
                *of == page && {
                    let fits = s.len() <= room;
                    room = if fits { room - s.len() } else { 0 };
                    !fits
                }
            })
            .collect();
        w.sounds.retain(|_| !late.pop().unwrap_or(false));
        self.more.notify_one();
    }

    /// The page plays nothing more, and what of it waits isn't wanted.
    pub fn silence(&self, page: i32) {
        let mut w = self.waiting();
        if !w.ended {
            w.sounds.retain(|(of, _)| *of != page);
            w.sounds.push_back((page, message(b'a', page, &[0; 8])));
            self.more.notify_one();
        }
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
            loop {
                let ended = w.ended;
                w.catch_up(|_, l| ended || l.at <= Instant::now());
                if !w.messages.is_empty() || !w.pictures.is_empty() || !w.sounds.is_empty() || w.ended {
                    break;
                }
                w = match w.next() {
                    None => self.more.wait(w).unwrap_or_else(|e| e.into_inner()),
                    Some(at) => {
                        let long = at.saturating_duration_since(Instant::now());
                        self.more.wait_timeout(w, long).unwrap_or_else(|e| e.into_inner()).0
                    }
                };
            }
            if w.bytes > MOST {
                return Err(std::io::Error::other("The app doesn't read any more."));
            }
            if let Some((_, sound)) = w.sounds.pop_front() {
                drop(w);
                to.write_all(&sound)?;
                to.flush()?;
                continue;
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
    fn a_slow_app_gets_the_last_of_what_a_page_plays_and_nothing_once_it_is_over() {
        let out = Out::default();
        out.sound(2, 48_000, 2, &[0.5; 4]);
        for n in 0..100 {
            out.sound(1, 48_000, 2, &[n as f32 / 100.0; 1920]);
        }
        let first = |body: &[u8]| f32::from_le_bytes(body[8..12].try_into().unwrap());
        let got = written(&out);
        assert_eq!((got[0].1, first(&got[0].2)), (2, 0.5));
        assert!(got[1..].iter().all(|(kind, page, _)| (*kind, *page) == ('a', 1)));
        assert_eq!((got.len() - 1, first(&got.last().unwrap().2)), (24, 0.99));

        let out = Out::default();
        out.sound(1, 48_000, 1, &[0.5]);
        out.silence(1);
        assert_eq!(written(&out), [('a', 1, vec![0; 8])]);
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
    fn a_page_that_never_stops_is_said_in_short() {
        let out = Out::default();
        let title = |t: &str| out.say(1, &Said::Title { title: t });
        for n in 0..100_000 {
            title(&n.to_string());
        }
        // What comes in between gets the title that was there before it, and the next page's comes after.
        out.say(1, &Said::Arrived { url: "b" });
        title("b");
        out.say(1, &Said::Writes { on: true });
        out.say(1, &Said::Writes { on: false });
        for n in 0..LINES * 3 {
            let text = n.to_string();
            out.say(
                1,
                &Said::Console {
                    level: "info",
                    text: &text,
                    source: "",
                    line: 1,
                },
            );
        }
        out.say(2, &Said::Title { title: "another page" });
        let all: Vec<serde_json::Value> = written(&out).iter().map(|(_, _, b)| serde_json::from_slice(b).unwrap()).collect();
        let of =
            |said: &str, what: &str| -> Vec<String> { all.iter().filter(|m| m["said"] == said).map(|m| m[what].to_string()).collect() };
        let titles = of("title", "title");
        assert!(titles.len() < 1000, "{}", titles.len());
        assert_eq!(titles.iter().filter(|t| *t == "\"b\"" || *t == "\"another page\"").count(), 2);
        let place = |t: &str| all.iter().position(|m| m["title"] == t || m["url"] == t).unwrap();
        assert_eq!(place("b"), place("99999") + 1);
        assert_eq!(of("writes", "on"), ["true", "false"]);
        let lines = of("console", "text");
        // A slow computer may need more than a second for them.
        assert!(
            lines.len() as u32 <= LINES * 2 + 2 && lines[LINES as usize].contains("left out"),
            "{}",
            lines.len()
        );
    }

    #[test]
    fn what_was_kept_for_later_is_said_without_anything_else() {
        let out = std::sync::Arc::new(Out::default());
        let (from, to) = std::io::pipe().unwrap();
        let writes = std::thread::spawn({
            let out = out.clone();
            move || out.write(to)
        });
        for title in ["a", "b", "c"] {
            out.say(1, &Said::Title { title });
        }
        let mut from = std::io::BufReader::new(from);
        for title in ["a", "c"] {
            let body = format!(r#"{{"said":"title","title":"{title}"}}"#);
            let mut all = vec![0; 9 + body.len()];
            std::io::Read::read_exact(&mut from, &mut all).unwrap();
            assert_eq!(&all[9..], body.as_bytes());
        }
        out.end();
        writes.join().unwrap().unwrap();
    }

    #[test]
    fn the_tools_answers_arrive_when_their_news_does_not() {
        let out = Out::default();
        let news = [br#"{"method":"#.as_slice(), &vec![b' '; 1 << 20]].concat();
        for _ in 0..40 {
            out.tools(1, &news);
        }
        out.tools(1, br#"{"id":1}"#);
        let all = written(&out);
        assert_eq!(all.len(), 17);
        assert_eq!(all[16].2, br#"{"id":1}"#);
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
            out.tools(1, &[br#"{"id":1"#.as_slice(), &vec![0; 1 << 24]].concat());
        }
        assert!(out.write(std::io::sink()).is_err());
    }
}
