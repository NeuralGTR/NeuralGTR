//! The browser engine, a program of its own (`app/browser/`): this starts it, tells it what to do and reads what it says and
//! draws. It isn't trusted, as strangers' pages run in it: what it sends is checked, and one that hangs is ended.

#[cfg(target_os = "macos")]
mod trust;

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::Value;
use tempfile::TempDir;

/// How many orders may wait. One that doesn't read for so long isn't coming back.
const WAITING: usize = 10_000;
/// The longest side of a picture, as in `app/browser/src/orders.rs`.
const SIDE: usize = 8192;
/// The longest message, as in `app/browser/src/out.rs`.
const MOST: usize = 256 << 20;
/// How long it has to end by itself; it gives itself five seconds.
const GRACE: Duration = Duration::from_secs(6);

/// What comes from the engine, in its order. The number is a page's, 0 for the engine itself.
#[derive(Debug, PartialEq)]
pub enum Heard<'a> {
    Said(i32, Value),
    /// A message of the page's developer tools.
    Tools(i32, Value),
    Picture(i32, Picture<'a>),
    /// Its program is gone. Nothing comes after this.
    Ended,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Picture<'a> {
    pub width: u32,
    pub height: u32,
    /// Blue, green, red and a byte that isn't used, for each pixel.
    pub rows: &'a [u8],
}

pub struct Engine {
    orders: Mutex<Option<SyncSender<String>>>,
    child: Arc<Mutex<Child>>,
    reading: Mutex<Option<JoinHandle<()>>>,
}

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Engine {
    /// `start` says what its pages are and the way out; the folder for Chromium's own files is made here and goes with the
    /// engine. `heard` is called on a thread of its own. Which certificates count is the system's word alone, whatever `start` says.
    pub fn start(
        program: &Path,
        mut start: Value,
        certificates: Certificates,
        heard: impl FnMut(Heard) + Send + 'static,
    ) -> io::Result<Engine> {
        let folder = folder()?;
        start["folder"] = folder.path().to_string_lossy().into();
        start["certificates"] = certificates.0;
        let mut command = Command::new(program);
        command
            // Chromium reads some of its options from there.
            .env_clear()
            .envs(environment(std::env::consts::OS, folder.path(), std::env::var_os("SystemRoot")))
            .current_dir(folder.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        // A group of its own. The engine holds pages' processes when it is behind (`app/browser/src/hold.rs`), and one that is held can't see
        // that the engine is gone. When a group has lost the last one that was started from outside, the system ends those held in it.
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut child = command.spawn()?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            return Err(io::Error::other("it has no input and output"));
        };
        let child = Arc::new(Mutex::new(child));
        let (orders, waiting) = sync_channel(WAITING);
        let _ = orders.try_send(start.to_string());
        std::thread::spawn(move || write(&waiting, stdin));
        let its = child.clone();
        let reading = std::thread::spawn(move || read(stdout, &its, folder, heard));
        Ok(Engine {
            orders: Mutex::new(Some(orders)),
            child,
            reading: Mutex::new(Some(reading)),
        })
    }

    /// Never waits.
    pub fn tell(&self, order: &Value) {
        if let Some(orders) = &*held(&self.orders)
            && let Err(TrySendError::Full(_)) = orders.try_send(order.to_string())
        {
            let _ = held(&self.child).kill();
        }
    }

    /// Tells it to end, and doesn't wait for that. It is ended when it takes too long.
    pub fn stop(&self) {
        // Without orders to come its input is closed, which ends it.
        if held(&self.orders).take().is_some() {
            let child = self.child.clone();
            std::thread::spawn(move || end(&child, GRACE));
        }
    }

    /// Whether it has ended, and everything of it was heard.
    pub fn gone(&self) -> bool {
        held(&self.reading).as_ref().is_none_or(JoinHandle::is_finished)
    }

    /// Ends it, and waits until it is gone.
    pub fn close(&self) {
        self.stop();
        let reading = held(&self.reading).take();
        if let Some(reading) = reading {
            let _ = reading.join();
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop();
    }
}

/// What the user, a company or a developer told this computer about certificates, which the engine can't ask for itself on macOS.
/// Elsewhere it is empty, and Chromium reads the system's own list.
pub struct Certificates(Value);

impl Certificates {
    /// It may take some seconds when the system doesn't answer, so nothing should wait for it.
    pub fn read() -> io::Result<Certificates> {
        #[cfg(target_os = "macos")]
        return trust::read().map(Certificates);
        #[cfg(not(target_os = "macos"))]
        Ok(Certificates(serde_json::json!({ "trusted": [], "distrusted": [] })))
    }
}

/// For its own files, which nobody else on this computer may read. On Windows the user's folder for such files is theirs alone.
fn folder() -> io::Result<TempDir> {
    let mut how = tempfile::Builder::new();
    how.prefix("ngtr-browser-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        how.permissions(std::fs::Permissions::from_mode(0o700));
    }
    how.tempdir()
}

/// All that it learns of the environment. A Mac needs nothing. Without a home folder Chromium on Linux would take `/tmp` for
/// one, and trust the certificates that anyone on this computer puts there. Some of its processes there don't hear where the
/// engine wants the log, which is nowhere, so they get it here. Nothing starts on Windows without its own folder.
fn environment(system: &str, folder: &Path, windows: Option<OsString>) -> Vec<(&'static str, OsString)> {
    let ours = || folder.as_os_str().to_owned();
    match system {
        "linux" => vec![("HOME", ours()), ("CHROME_LOG_FILE", "/dev/null/none".into())],
        "windows" => [("TEMP", ours()), ("TMP", ours())]
            .into_iter()
            .chain(windows.map(|w| ("SystemRoot", w)))
            .collect(),
        _ => vec![],
    }
}

/// Writing waits while the engine doesn't read, so it has a thread of its own.
fn write(orders: &Receiver<String>, mut to: ChildStdin) {
    for mut order in orders {
        order.push('\n');
        if to.write_all(order.as_bytes()).is_err() {
            return;
        }
    }
}

fn read(mut from: impl Read, child: &Mutex<Child>, folder: TempDir, mut heard: impl FnMut(Heard)) {
    let mut grace = GRACE;
    // The same room for each, as the system doesn't take back at once what is let go.
    let mut rows = Vec::new();
    loop {
        match next(&mut from, &mut rows) {
            Ok(Some(one)) => heard(one),
            Ok(None) => break,
            // It says what makes no sense.
            Err(_) => {
                grace = Duration::ZERO;
                break;
            }
        }
    }
    drop(from);
    end(child, grace);
    // Another process of Chromium's may still be writing there.
    let folder = folder.keep();
    for _ in 0..20 {
        if std::fs::remove_dir_all(&folder).is_ok() || !folder.exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    heard(Heard::Ended);
}

/// Waits until it is gone, and ends it when that takes too long.
fn end(child: &Mutex<Child>, grace: Duration) {
    let since = Instant::now();
    loop {
        // Not while it is locked: `tell` needs it too.
        match held(child).try_wait() {
            Ok(None) => {}
            _ => return,
        }
        if since.elapsed() >= grace {
            let mut child = held(child);
            let _ = child.kill();
            let _ = child.wait();
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// One thing as `app/browser/src/out.rs` writes it. None at the end.
fn next<'a>(from: &mut impl Read, rows: &'a mut Vec<u8>) -> io::Result<Option<Heard<'a>>> {
    let no = || io::Error::from(io::ErrorKind::InvalidData);
    let mut kind = [0];
    if from.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let page = i32::from_le_bytes(four(from)?);
    let long = u32::from_le_bytes(four(from)?) as usize;
    if kind[0] == b'p' {
        let (width, height) = (u32::from_le_bytes(four(from)?), u32::from_le_bytes(four(from)?));
        let (w, h) = (width as usize, height as usize);
        if !(1..=SIDE).contains(&w) || !(1..=SIDE).contains(&h) || long != 8 + w * h * 4 {
            return Err(no());
        }
        body(from, long - 8, rows)?;
        return Ok(Some(Heard::Picture(page, Picture { width, height, rows })));
    }
    if long > MOST {
        return Err(no());
    }
    let mut all = Vec::new();
    body(from, long, &mut all)?;
    let what = serde_json::from_slice(&all)?;
    match kind[0] {
        b's' => Ok(Some(Heard::Said(page, what))),
        b't' => Ok(Some(Heard::Tools(page, what))),
        _ => Err(no()),
    }
}

fn four(from: &mut impl Read) -> io::Result<[u8; 4]> {
    let mut four = [0; 4];
    from.read_exact(&mut four)?;
    Ok(four)
}

/// Room is made for what comes, not for what is said to come.
fn body(from: &mut impl Read, long: usize, all: &mut Vec<u8>) -> io::Result<()> {
    all.clear();
    from.take(long as u64).read_to_end(all)?;
    if all.len() < long {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sent(kind: u8, page: i32, long: u32, body: &[u8]) -> Vec<u8> {
        [&[kind][..], &page.to_le_bytes(), &long.to_le_bytes(), body].concat()
    }

    fn picture(width: u32, height: u32, rows: usize) -> Vec<u8> {
        let body = [&width.to_le_bytes()[..], &height.to_le_bytes(), &vec![7; rows]].concat();
        sent(b'p', 3, body.len() as u32, &body)
    }

    #[test]
    fn what_it_says_is_read_one_by_one() {
        let all = [sent(b's', 0, 2, b"{}"), picture(2, 1, 8), sent(b't', 3, 8, br#"{"id":1}"#)].concat();
        let mut from = &all[..];
        let mut rows = Vec::new();
        assert_eq!(next(&mut from, &mut rows).unwrap(), Some(Heard::Said(0, json!({}))));
        let drawn = Picture {
            width: 2,
            height: 1,
            rows: &[7; 8],
        };
        assert_eq!(next(&mut from, &mut rows).unwrap(), Some(Heard::Picture(3, drawn)));
        assert_eq!(next(&mut from, &mut rows).unwrap(), Some(Heard::Tools(3, json!({ "id": 1 }))));
        assert_eq!(next(&mut from, &mut rows).unwrap(), None);
    }

    #[test]
    fn it_learns_no_more_of_the_environment_than_it_needs() {
        let names = |system| {
            environment(system, Path::new("/own"), Some("C:/Windows".into()))
                .into_iter()
                .map(|(name, value)| format!("{name}={}", value.display()))
                .collect::<Vec<_>>()
        };
        assert_eq!(names("macos"), [""; 0]);
        assert_eq!(names("linux"), ["HOME=/own", "CHROME_LOG_FILE=/dev/null/none"]);
        assert_eq!(names("windows"), ["TEMP=/own", "TMP=/own", "SystemRoot=C:/Windows"]);
    }

    #[test]
    fn what_makes_no_sense_ends_it() {
        for (what, sent) in [
            ("an unknown kind", sent(b'x', 1, 2, b"{}")),
            ("no JSON", sent(b's', 1, 2, b"{x")),
            ("less than it says", sent(b's', 1, 9, b"{}")),
            ("half a head", vec![b's', 1]),
            ("more than a message has", sent(b's', 1, u32::MAX, b"{}")),
            ("a picture of nothing", picture(0, 1, 0)),
            ("a picture with a row too few", picture(2, 2, 8)),
            ("a picture with a row too many", picture(2, 2, 24)),
            ("a picture that is too large", picture(8193, 1, 8193 * 4)),
        ] {
            assert!(next(&mut &sent[..], &mut Vec::new()).is_err(), "{what}");
        }
    }
}
