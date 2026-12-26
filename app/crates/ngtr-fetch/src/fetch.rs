//! The engine's folder: what is there is checked, what is missing is fetched, and the version before goes when the new one runs.

use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use ureq::Agent;
use ureq::tls::{RootCerts, TlsConfig};

use crate::download::{self, Turn};
use crate::files::{self, Entry};
use crate::{Config, Error, Event, Part, State, Wait, Why, unpack};

/// The folder in the app's data. Nothing else is in it.
const FOLDER: &str = "browser-engine";
/// What is left free on the disk for everything else.
const SPARE: u64 = 200 << 20;
/// How often the system is asked whether to wait: before a download, and while one runs or waits.
const ASK: Duration = Duration::from_secs(15);
/// How often progress is said.
const SAY: Duration = Duration::from_millis(200);

/// Fetches the engine for this copy of the app. A data folder has one running app at most, so nobody else is in the folder.
#[derive(Clone)]
pub struct Fetch(Arc<Inner>);

struct Inner {
    config: Config,
    home: PathBuf,
    http: Agent,
    /// Why a download should wait now.
    waits: Box<dyn Fn() -> Option<Wait> + Send + Sync>,
    heard: Box<dyn Fn(State) + Send + Sync>,
    state: Mutex<State>,
    /// Held by the one that looks and fetches. The next then finds it there.
    one: Mutex<()>,
    /// Why nothing is downloaded until the user says so: they cancelled it, or another try would bring the same wrong file.
    stopped: Mutex<Option<Why>>,
    /// The user wants it now, whatever it costs.
    anyway: AtomicBool,
}

/// The engine's program, right a moment ago. Start it at once, and keep this while it runs: on Windows nobody can change its files
/// until this goes.
#[derive(Debug)]
pub struct Program {
    pub path: PathBuf,
    _held: Vec<File>,
}

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Fetch {
    /// `data`: the app's data folder. `waits` may take a moment. `heard` gets every change.
    pub fn new(
        config: Config,
        data: &Path,
        waits: impl Fn() -> Option<Wait> + Send + Sync + 'static,
        heard: impl Fn(State) + Send + Sync + 'static,
    ) -> Self {
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::PlatformVerifier)
            .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()));
        let http = Agent::config_builder()
            // Also where it is sent on to.
            .https_only(!config.loopback)
            // One on this computer sends nobody elsewhere.
            .max_redirects(if config.loopback { 0 } else { 5 })
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(30)))
            // For a reader that nobody listens to any more.
            .timeout_global(Some(Duration::from_secs(6 * 60 * 60)))
            .tls_config(tls.build())
            .user_agent("NeuralGTR-Native")
            .build()
            .new_agent();
        Self(Arc::new(Inner {
            config,
            home: data.join(FOLDER),
            http,
            waits: Box::new(waits),
            heard: Box::new(heard),
            state: Mutex::default(),
            one: Mutex::default(),
            stopped: Mutex::default(),
            anyway: AtomicBool::new(false),
        }))
    }

    pub fn state(&self) -> State {
        *held(&self.0.state)
    }

    /// Ends the download, and lets none begin until `again`. What came is kept. An engine that is there still starts.
    pub fn cancel(&self) {
        *held(&self.0.stopped) = Some(Why::Cancelled);
    }

    /// The user wants it after all.
    pub fn again(&self) {
        *held(&self.0.stopped) = None;
    }

    /// Doesn't wait for power or another network, until this download is over.
    pub fn anyway(&self) {
        self.0.anyway.store(true, Ordering::Relaxed);
    }

    /// The engine, fetched if it isn't there. It is checked each time, and takes as long as it takes: never on the thread that draws.
    pub fn get(&self) -> Result<Program, Error> {
        let _one = held(&self.0.one);
        self.0.tell(Event::Asked);
        let got = Run { all: &self.0 }.get();
        self.0.anyway.store(false, Ordering::Relaxed);
        match &got {
            // Also what was cancelled when it was as good as there.
            Ok(_) => *held(&self.0.stopped) = None,
            Err(Error::Changed | Error::Missing(_) | Error::Pins | Error::Trial | Error::Address) => {
                held(&self.0.stopped).get_or_insert(why(got.as_ref().unwrap_err()));
            }
            Err(_) => {}
        }
        self.0.tell(match &got {
            Ok(_) => Event::Done,
            Err(e) => Event::Failed(why(e)),
        });
        got
    }

    /// The engine runs: the versions before it aren't needed any more.
    pub fn runs(&self) {
        let Ok(_one) = self.0.one.try_lock() else { return };
        let _ = self.0.tidy(&[&self.0.config.pins.id()]);
    }
}

/// What the user is told.
fn why(e: &Error) -> Why {
    match e {
        Error::Network(_) => Why::Offline,
        Error::Missing(_) => Why::Missing,
        Error::Changed | Error::Pins | Error::Trial | Error::Address => Why::Changed,
        Error::NotOurs(_) => Why::NotOurs,
        Error::Full(need) => Why::Full(*need),
        Error::Cancelled => Why::Cancelled,
        Error::Before(why) => *why,
        Error::Io(_) => Why::Disk,
    }
}

impl Inner {
    fn tell(&self, event: Event) {
        let mut state = held(&self.state);
        let after = state.after(event);
        if after != *state {
            *state = after;
            // Still locked, so that nobody hears of them in another order.
            (self.heard)(after);
        }
    }

    /// Removes everything but these. A link is removed, not what it leads to.
    fn tidy(&self, keep: &[&str]) -> Result<(), Error> {
        for entry in fs::read_dir(&self.home)? {
            let entry = entry?;
            if !keep.iter().any(|k| *entry.file_name() == **k) {
                remove(&entry.path())?;
            }
        }
        Ok(())
    }
}

fn remove(path: &Path) -> Result<(), Error> {
    let gone = match fs::symlink_metadata(path) {
        Ok(is) if is.is_dir() => fs::remove_dir_all(path),
        Ok(_) => fs::remove_file(path),
        Err(e) => Err(e),
    };
    match gone {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

/// One `get`.
struct Run<'a> {
    all: &'a Inner,
}

impl Run<'_> {
    fn go_on(&self) -> Result<(), Error> {
        match *held(&self.all.stopped) {
            None => Ok(()),
            Some(Why::Cancelled) => Err(Error::Cancelled),
            Some(why) => Err(Error::Before(why)),
        }
    }

    fn get(&self) -> Result<Program, Error> {
        let (home, pins) = (&self.all.home, &self.all.config.pins);
        files::make(home)?;
        files::mine(home)?;
        let dir = home.join(pins.id());
        let program = |held| Program {
            path: dir.join(&pins.program),
            _held: held,
        };
        match files::check(&dir, pins) {
            Ok(held) => return Ok(program(held)),
            // Others could write to it, as after a backup was put back. Another takes its place, if this one can be put aside, with a
            // copy of each part that is still right. The copy is checked like everything else.
            Err(e @ Error::NotOurs(_)) => {
                let aside = home.join(format!("{}-old", pins.id()));
                if remove(&aside).is_err() || fs::rename(&dir, &aside).is_err() {
                    return Err(e);
                }
            }
            // It isn't there, or isn't what it was. It is never started, and another takes its place.
            Err(_) => {}
        }
        self.go_on()?;
        self.all.sweep(pins.parts.iter().map(archive).collect())?;
        let mut how = tempfile::Builder::new();
        how.prefix("new-");
        // Whatever the system gives new folders: some let the user's group write.
        #[cfg(unix)]
        how.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let new = how.tempdir_in(home)?;
        self.fill(new.path())?;
        remove(&dir)?;
        fs::rename(new.keep(), &dir)?;
        Ok(program(files::check(&dir, pins)?))
    }

    /// Puts every part into this new folder: from another version that has it, or from the server.
    fn fill(&self, new: &Path) -> Result<(), Error> {
        let go_on = || self.go_on();
        let mut missing = Vec::new();
        for part in &self.all.config.pins.parts {
            match self.all.has(part)? {
                Some((from, all)) => unpack::copy(&from, &all, part, new, &go_on)?,
                None => missing.push(part),
            }
        }
        let file = |part: &Part| self.all.home.join(archive(part));
        let of = missing.iter().map(|p| p.size).sum();
        let mut room = SPARE;
        for part in &missing {
            room += part.unpacked + part.size.saturating_sub(download::there(&file(part))?);
        }
        let full = |e| match e {
            Error::Io(e) if matches!(e.kind(), ErrorKind::StorageFull | ErrorKind::QuotaExceeded) => Error::Full(room),
            e => e,
        };
        if !missing.is_empty() && fs4::available_space(&self.all.home)? < room {
            return Err(Error::Full(room));
        }
        let mut before = 0;
        for part in &missing {
            let piece = Piece {
                run: self,
                before,
                of,
                got: AtomicU64::new(0),
                asked: Mutex::new(None),
                said: Mutex::new(None),
            };
            let url = format!("{}/{}", self.all.config.from, part.file);
            download::download(&self.all.http, &url, part, &file(part), &piece).map_err(full)?;
            before += part.size;
        }
        self.all.tell(Event::Whole);
        for part in &missing {
            let from = file(part);
            let done = unpack::unpack(&from, part, new, &go_on);
            // What was right when it came and can't be unpacked won't be another time either.
            if matches!(done, Ok(()) | Err(Error::Changed | Error::Pins)) {
                remove(&from)?;
            }
            done.map_err(full)?;
        }
        Ok(())
    }
}

/// Where a part's archive is until it is unpacked.
fn archive(part: &Part) -> String {
    format!("{}.part", part.sha256)
}

impl Inner {
    /// Removes what was cut off in the middle, and downloads of versions that nobody wants any more. Whole versions stay until the
    /// new one runs.
    fn sweep(&self, wanted: Vec<String>) -> Result<(), Error> {
        for entry in fs::read_dir(&self.home)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if !wanted.contains(&name) && (name.starts_with("new-") || !entry.file_type()?.is_dir()) {
                remove(&entry.path())?;
            }
        }
        Ok(())
    }

    /// A folder here that has this part, all of it right.
    fn has(&self, part: &Part) -> Result<Option<(PathBuf, Vec<Entry>)>, Error> {
        for entry in fs::read_dir(&self.home)? {
            let dir = entry?.path();
            if files::mine(&dir).is_err() {
                continue;
            }
            if let Some(all) = files::listed(&dir, part).filter(|all| files::right(&dir, all).is_ok()) {
                return Ok(Some((dir, all)));
            }
        }
        Ok(None)
    }
}

/// The download of one part, as a piece of all that is missing.
struct Piece<'a> {
    run: &'a Run<'a>,
    /// What the parts before it have.
    before: u64,
    of: u64,
    got: AtomicU64,
    /// When the system was asked last whether to wait, and when progress was said.
    asked: Mutex<Option<Instant>>,
    said: Mutex<Option<Instant>>,
}

/// Whether it is time again.
fn due(last: &Mutex<Option<Instant>>, every: Duration) -> bool {
    let mut last = held(last);
    let due = last.is_none_or(|l| l.elapsed() >= every);
    if due {
        *last = Some(Instant::now());
    }
    due
}

impl Piece<'_> {
    fn say(&self) {
        let got = self.before + self.got.load(Ordering::Relaxed);
        self.run.all.tell(Event::Got { got, of: self.of });
    }
}

impl Turn for Piece<'_> {
    fn go_on(&self) -> Result<(), Error> {
        // Also what came last before the server went quiet.
        if due(&self.said, SAY) {
            self.say();
        }
        self.run.go_on()
    }

    fn waits(&self) -> Option<Wait> {
        if self.run.all.anyway.load(Ordering::Relaxed) || !due(&self.asked, ASK) {
            return None;
        }
        (self.run.all.waits)()
    }

    fn wait(&self, mut why: Wait) -> Result<(), Error> {
        self.say();
        loop {
            self.run.all.tell(Event::Waits(why));
            let since = Instant::now();
            while since.elapsed() < ASK {
                self.run.go_on()?;
                if self.run.all.anyway.load(Ordering::Relaxed) {
                    return Ok(());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            match (self.run.all.waits)() {
                Some(still) => why = still,
                None => return Ok(()),
            }
        }
    }

    fn got(&self, bytes: u64) {
        self.got.store(bytes, Ordering::Relaxed);
        if self.before + bytes == self.of || due(&self.said, SAY) {
            self.say();
        }
    }
}
