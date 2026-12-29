//! The browser engine, a program of its own (`app/browser/`): this starts it, tells it what to do and reads what it says and
//! draws. It isn't trusted, as strangers' pages run in it: what it sends is checked, and one that hangs is ended.

mod folder;
#[cfg(unix)]
mod starter;
#[cfg(target_os = "macos")]
mod trust;

use std::ffi::OsString;
use std::io::{self, PipeWriter, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde_json::Value;

use folder::Folder;
pub use folder::clear_left;
#[cfg(unix)]
pub use starter::starter;

/// How many orders may wait. One that doesn't read for so long isn't coming back.
const WAITING: usize = 10_000;
/// The longest side of a picture, as in `app/browser/src/orders.rs`.
const SIDE: usize = 8192;
/// The longest message, as in `app/browser/src/out.rs`.
const MOST: usize = 256 << 20;
/// How long it has to end by itself; it gives itself five seconds.
const GRACE: Duration = Duration::from_secs(6);
/// How long the starter has to say that all of it is gone, once it was told to kill it.
const LAST: Duration = Duration::from_secs(3);

/// What comes from the engine, in its order. The number is a page's, 0 for the engine itself.
#[derive(Debug, PartialEq)]
pub enum Heard<'a> {
    Said(i32, Value),
    /// A message of the page's developer tools.
    Tools(i32, Value),
    Picture(i32, Picture<'a>),
    /// A piece of what the page plays, on Linux, where it can't by itself. One without samples: it is over, and what waits isn't wanted.
    Sound(i32, Tone),
    /// Its program is gone. Nothing comes after this. `unloaded`: the system couldn't even load it, as a library is missing or too old.
    Ended {
        unloaded: bool,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub struct Picture<'a> {
    pub width: u32,
    pub height: u32,
    /// Blue, green, red and a byte that isn't used, for each pixel.
    pub rows: &'a [u8],
}

/// How loud it is at each moment, from -1 to 1.
#[derive(Debug, PartialEq)]
pub struct Tone {
    /// So many moments a second.
    pub rate: u32,
    /// 1, or 2 for left and right.
    pub channels: u16,
    /// One for each channel, then the next moment.
    pub samples: Vec<f32>,
}

pub struct Engine {
    orders: Arc<Mutex<Option<SyncSender<String>>>>,
    child: Arc<Mutex<Program>>,
    reading: Mutex<Option<JoinHandle<()>>>,
}

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The engine's process, and those that it started.
struct Program {
    child: Child,
    over: bool,
    /// How it ended.
    how: Option<ExitStatus>,
    /// It is the starter's, and ended by it: one byte says so. The end of the pipe closes it, however the app ends.
    pipe: Option<PipeWriter>,
}

impl Program {
    /// Whether the engine is gone, however it ended. The rest of its group is ended then: pages' processes that it held
    /// (`app/browser/src/hold.rs`) can't see that it is gone. A system ends those only when they were already standing still at that
    /// moment, and a process that is left could keep the pipe open, so that the end of the engine would never be heard.
    fn gone(&mut self) -> bool {
        if !self.over && self.has_ended() {
            // Before anyone asks for how it ended: until then nobody else gets its number.
            self.end_group();
            self.how = self.child.wait().ok();
            self.over = true;
        }
        self.over
    }

    /// Whether it was ended here. The starter needs a moment for it.
    fn end(&mut self) -> bool {
        if self.gone() {
            return true;
        }
        match &mut self.pipe {
            Some(pipe) => pipe.write_all(b"x").is_err() && self.kill(),
            None => self.kill(),
        }
    }

    fn kill(&mut self) -> bool {
        self.end_group();
        let _ = self.child.kill();
        self.how = self.child.wait().ok();
        self.over = true;
        true
    }

    /// The loader's own word for it (glibc's and musl's), which the engine never says.
    fn unloaded(&self) -> bool {
        cfg!(unix) && self.how.and_then(|h| h.code()) == Some(127)
    }

    #[cfg(unix)]
    fn has_ended(&self) -> bool {
        use rustix::process::{WaitId, WaitIdOptions, waitid};
        let how = WaitIdOptions::EXITED | WaitIdOptions::NOWAIT | WaitIdOptions::NOHANG;
        !matches!(waitid(WaitId::Pid(rustix::process::Pid::from_child(&self.child)), how), Ok(None))
    }
    #[cfg(not(unix))]
    fn has_ended(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }

    #[cfg(unix)]
    fn end_group(&self) {
        use rustix::process::{Pid, Signal, kill_process_group};
        let _ = kill_process_group(Pid::from_child(&self.child), Signal::KILL);
    }
    #[cfg(not(unix))]
    fn end_group(&self) {}
}

impl Engine {
    /// `start` says what its pages are and the way out; the folder for Chromium's own files is made here and goes with the
    /// engine. `heard` is called on a thread of its own. Which certificates count is the system's word alone, whatever `start` says.
    pub fn start(
        program: &Path,
        start: Value,
        certificates: Certificates,
        heard: impl FnMut(Heard) + Send + 'static,
    ) -> io::Result<Engine> {
        let folder = Folder::new(&std::env::temp_dir())?;
        let mut command = Command::new(program);
        command
            // Chromium reads some of its options from there.
            .env_clear()
            .envs(environment(std::env::consts::OS, folder.path(), std::env::var_os("SystemRoot")))
            .stderr(Stdio::null());
        Engine::run(command, None, folder, start, certificates, heard)
    }

    /// The same by the starter beside the engine (`starter.rs`), for an app whose own sandbox the engine can't be in: `command` starts that
    /// one outside, in the folder that it is started in itself, and hands on its input, its output and what it has for errors.
    #[cfg(unix)]
    pub fn start_through(
        mut command: Command,
        start: Value,
        certificates: Certificates,
        heard: impl FnMut(Heard) + Send + 'static,
    ) -> io::Result<Engine> {
        let (its, ours) = io::pipe()?;
        command.stderr(its);
        Engine::run(command, Some(ours), Folder::new(&std::env::temp_dir())?, start, certificates, heard)
    }

    fn run(
        mut command: Command,
        pipe: Option<PipeWriter>,
        folder: Folder,
        mut start: Value,
        certificates: Certificates,
        heard: impl FnMut(Heard) + Send + 'static,
    ) -> io::Result<Engine> {
        start["folder"] = folder.path().to_string_lossy().into();
        start["certificates"] = certificates.0;
        command.current_dir(folder.path()).stdin(Stdio::piped()).stdout(Stdio::piped());
        // A group of its own, so that all of it can be ended (`Program::gone`).
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut child = command.spawn()?;
        // Its end of the pipe goes with it.
        drop(command);
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            return Err(io::Error::other("it has no input and output"));
        };
        let child = Arc::new(Mutex::new(Program {
            child,
            over: false,
            how: None,
            pipe,
        }));
        let (orders, waiting) = sync_channel(WAITING);
        let _ = orders.try_send(start.to_string());
        let orders = Arc::new(Mutex::new(Some(orders)));
        #[cfg(unix)]
        {
            let orders = orders.clone();
            // An engine whose starter was killed ends when nobody can tell it anything.
            when_gone(&child, move || drop(held(&orders).take()));
        }
        std::thread::spawn(move || write(&waiting, stdin));
        let its = child.clone();
        let reading = std::thread::spawn(move || read(stdout, &its, folder, heard));
        Ok(Engine {
            orders,
            child,
            reading: Mutex::new(Some(reading)),
        })
    }

    /// Never waits.
    pub fn tell(&self, order: &Value) {
        if let Some(orders) = &*held(&self.orders)
            && let Err(TrySendError::Full(_)) = orders.try_send(order.to_string())
        {
            let child = self.child.clone();
            std::thread::spawn(move || end(&child, Duration::ZERO));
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

/// Waits for it on a thread, as its pipe says it only when nobody else has it any more.
#[cfg(unix)]
fn when_gone(child: &Arc<Mutex<Program>>, then: impl FnOnce() + Send + 'static) {
    use rustix::process::{Pid, WaitId, WaitIdOptions, waitid};
    let engine = Pid::from_child(&held(child).child);
    let child = child.clone();
    std::thread::spawn(move || {
        let how = WaitIdOptions::EXITED | WaitIdOptions::NOWAIT;
        while waitid(WaitId::Pid(engine), how).is_err_and(|e| e == rustix::io::Errno::INTR) {}
        held(&child).gone();
        then();
    });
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

fn read(mut from: impl Read, child: &Mutex<Program>, folder: Folder, mut heard: impl FnMut(Heard)) {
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
    drop(folder);
    let unloaded = held(child).unloaded();
    heard(Heard::Ended { unloaded });
}

/// Waits until it is gone, and ends it when that takes too long.
fn end(child: &Mutex<Program>, grace: Duration) {
    if !within(child, grace) && !held(child).end() && !within(child, LAST) {
        held(child).kill();
    }
}
fn within(child: &Mutex<Program>, time: Duration) -> bool {
    let since = Instant::now();
    loop {
        // Not while it is locked: others need it too.
        if held(child).gone() {
            return true;
        }
        if since.elapsed() >= time {
            return false;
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
    if kind[0] == b'a' {
        return Ok(Some(Heard::Sound(page, tone(from, long)?.ok_or_else(no)?)));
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

/// None if that is no sound.
fn tone(from: &mut impl Read, long: usize) -> io::Result<Option<Tone>> {
    let (rate, sides) = (u32::from_le_bytes(four(from)?), u32::from_le_bytes(four(from)?));
    if (rate, sides, long) == (0, 0, 8) {
        return Ok(Some(Tone {
            rate: 0,
            channels: 0,
            samples: vec![],
        }));
    }
    let bytes = long.saturating_sub(8);
    let whole = (1..=2).contains(&sides) && bytes > 0 && bytes.is_multiple_of(4 * sides as usize);
    // Not more than a second, before any room is made for it.
    if !whole || !(8000..=192_000).contains(&rate) || bytes > rate as usize * sides as usize * 4 {
        return Ok(None);
    }
    let mut all = Vec::new();
    body(from, bytes, &mut all)?;
    let samples = all.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    // A number that is none would be heard as a crack, or in all that plays with it.
    let samples = samples.map(|s| if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 });
    Ok(Some(Tone {
        rate,
        channels: sides as u16,
        samples: samples.collect(),
    }))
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

    fn sound(rate: u32, sides: u32, samples: &[f32]) -> Vec<u8> {
        let mut body = [rate.to_le_bytes(), sides.to_le_bytes()].concat();
        samples.iter().for_each(|s| body.extend(s.to_le_bytes()));
        sent(b'a', 4, body.len() as u32, &body)
    }

    #[test]
    fn what_a_page_plays_is_never_louder_than_loud() {
        let all = [sound(48_000, 2, &[0.5, 7.0, f32::NAN, f32::NEG_INFINITY]), sound(0, 0, &[])].concat();
        let (mut from, mut rows) = (&all[..], Vec::new());
        let tone = |rate, channels, samples: &[f32]| {
            Heard::Sound(
                4,
                Tone {
                    rate,
                    channels,
                    samples: samples.into(),
                },
            )
        };
        assert_eq!(next(&mut from, &mut rows).unwrap(), Some(tone(48_000, 2, &[0.5, 1.0, 0.0, 0.0])));
        assert_eq!(next(&mut from, &mut rows).unwrap(), Some(tone(0, 0, &[])));
        assert_eq!(next(&mut from, &mut rows).unwrap(), None);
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
            ("a sound without a head", sent(b'a', 1, 2, b"{}")),
            ("a sound of three sides", sound(48_000, 3, &[0.0; 3])),
            ("a sound of half a moment", sound(48_000, 2, &[0.0; 3])),
            ("a sound without a rate", sound(0, 2, &[0.0; 2])),
            ("a sound that is too fast", sound(400_000, 1, &[0.0])),
            (
                "a sound that is too long",
                sent(b'a', 1, 8 + 48_001 * 8, &[128, 187, 0, 0, 2, 0, 0, 0]),
            ),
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
