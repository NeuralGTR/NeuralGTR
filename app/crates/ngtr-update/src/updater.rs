//! One check, and the loop that checks by itself.

use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aws_lc_rs::digest::{Context, SHA256};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use ngtr_package::Install;
use semver::Version;
use tokio::runtime::Handle;
use tokio::sync::watch;
use ureq::Agent;
use ureq::tls::{RootCerts, TlsConfig};

use crate::place::{self, Restart};
use crate::{Artifact, By, Error, Event, Release, State};

/// The feed's answer is a page of text.
const LONGEST_ANSWER: u64 = 1 << 20;
const FIRST: Duration = Duration::from_secs(10);
const AGAIN: Duration = Duration::from_secs(4 * 60 * 60);

/// Where updates come from and who signs them, fixed when the app is built.
#[derive(Debug, Clone)]
pub struct Config {
    feed: String,
    keys: Vec<[u8; 32]>,
    /// Only for trying updates on one computer.
    loopback: bool,
}

impl Config {
    /// `keys`: Ed25519 public keys in base64. More than one while a key is being replaced.
    pub fn new(feed: &str, keys: &[&str]) -> Result<Self, Error> {
        let loopback = is_loopback(feed);
        if !loopback && !feed.starts_with("https://") {
            return Err(Error::Address);
        }
        let read = |k: &&str| {
            BASE64_STANDARD
                .decode(k.trim())
                .ok()
                .and_then(|k| k.try_into().ok())
                .ok_or(Error::Key)
        };
        let keys: Vec<[u8; 32]> = keys.iter().map(read).collect::<Result<_, _>>()?;
        if keys.is_empty() {
            return Err(Error::Key);
        }
        Ok(Self {
            feed: feed.to_owned(),
            keys,
            loopback,
        })
    }

    /// What this build was given (`app/packaging/`): none without both, and then it never updates itself.
    pub fn built() -> Option<Self> {
        let (feed, keys) = (option_env!("NGTR_UPDATE_FEED")?, option_env!("NGTR_UPDATE_KEYS")?);
        Self::new(feed, &keys.split(',').collect::<Vec<_>>()).ok()
    }
}

fn is_loopback(url: &str) -> bool {
    url.strip_prefix("http://127.0.0.1:")
        .and_then(|r| r.split('/').next())
        .is_some_and(|port| port.parse::<u16>().is_ok())
}

/// Checks for this copy of the app. Its calls wait for the network, so they never go on the thread that draws.
pub struct Updater {
    config: Config,
    install: Install,
    version: Version,
    folder: PathBuf,
    group: u64,
    http: Agent,
}

/// What a check found.
#[derive(Debug)]
pub enum Found {
    Nothing,
    Update(Release),
    /// Newer, and not for this copy to install.
    Elsewhere(Release),
}

/// A verified update, waiting for the app to end.
#[derive(Debug)]
pub struct Ready {
    file: PathBuf,
    artifact: Artifact,
    version: Version,
    install: Install,
}

impl Updater {
    /// `data`: the app's data folder. What an earlier run left of a download is deleted.
    pub fn new(config: Config, install: Install, version: &str, data: &Path) -> Result<Self, Error> {
        let folder = data.join("updates");
        match fs::remove_dir_all(&folder) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
        fs::create_dir_all(&folder)?;
        let tls = TlsConfig::builder()
            .root_certs(RootCerts::PlatformVerifier)
            .unversioned_rustls_crypto_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()));
        let http = Agent::config_builder()
            // Also where it is sent on to.
            .https_only(!config.loopback)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_global(Some(Duration::from_secs(60 * 60)))
            .tls_config(tls.build())
            .user_agent("NeuralGTR")
            .build()
            .new_agent();
        let version = Version::parse(version).map_err(|_| Error::Unreadable)?;
        Ok(Self {
            config,
            install,
            version,
            group: group(data),
            folder,
            http,
        })
    }

    pub fn check(&self, by: By) -> Result<Found, Error> {
        let answer = self.get(&self.config.feed)?;
        let mut text = Vec::new();
        answer.take(LONGEST_ANSWER).read_to_end(&mut text).map_err(network)?;
        let release = Release::read(&text, &self.config.keys)?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        // Never an older one: someone who can only repeat an old answer must not bring an old flaw back.
        if release.version <= self.version || (by == By::App && release.waits(self.group, now)) {
            return Ok(Found::Nothing);
        }
        Ok(if release.file().is_some() && place::possible(&self.install) {
            Found::Update(release)
        } else {
            Found::Elsewhere(release)
        })
    }

    pub fn download(&self, release: &Release) -> Result<Ready, Error> {
        let artifact = release.file().ok_or(Error::Place)?.clone();
        if self.config.loopback && !is_loopback(&artifact.url) {
            return Err(Error::Address);
        }
        let ending = if cfg!(windows) { "exe" } else { "download" };
        let file = self.folder.join(format!("update-{}.{ending}", release.version));
        let got = self.get(&artifact.url).and_then(|from| save(from, &file, &artifact));
        if let Err(e) = got {
            let _ = fs::remove_file(&file);
            return Err(e);
        }
        Ok(Ready {
            file,
            artifact,
            version: release.version.clone(),
            install: self.install.clone(),
        })
    }

    fn get(&self, url: &str) -> Result<impl Read + use<>, Error> {
        let answer = self.http.get(url).call().map_err(network)?;
        Ok(answer.into_body().into_reader())
    }
}

fn network(e: impl std::fmt::Display) -> Error {
    Error::Network(e.to_string())
}

/// Writes at most what was signed for, and gives an error unless it is exactly that.
fn save(from: impl Read, file: &Path, artifact: &Artifact) -> Result<(), Error> {
    let _ = fs::remove_file(file);
    let mut to = OpenOptions::new().write(true).create_new(true).open(file)?;
    let mut from = from.take(artifact.size + 1);
    let (mut sum, mut size, mut part) = (Context::new(&SHA256), 0, vec![0; 1 << 16]);
    loop {
        let n = from.read(&mut part).map_err(network)?;
        if n == 0 {
            break;
        }
        sum.update(&part[..n]);
        to.write_all(&part[..n])?;
        size += n as u64;
    }
    to.sync_all()?;
    check(sum, size, artifact)
}

fn check(sum: Context, size: u64, artifact: &Artifact) -> Result<(), Error> {
    let sum: String = sum.finish().as_ref().iter().map(|b| format!("{b:02x}")).collect();
    if size == artifact.size && sum.eq_ignore_ascii_case(&artifact.sha256) {
        Ok(())
    } else {
        Err(Error::Changed)
    }
}

impl Ready {
    pub fn version(&self) -> &Version {
        &self.version
    }

    /// Puts it in place, and with `restart` gives how to start it. The app has ended its host by now, and ends itself right
    /// after. On an error the app that was there is still there.
    pub fn install(self, restart: bool) -> Result<Option<Restart>, Error> {
        // It may have waited for days: what was verified then must be what is used now.
        let mut file = held(&self.file)?;
        let (mut sum, mut size, mut part) = (Context::new(&SHA256), 0, vec![0; 1 << 16]);
        loop {
            let n = file.read(&mut part)?;
            if n == 0 {
                break;
            }
            sum.update(&part[..n]);
            size += n as u64;
        }
        check(sum, size, &self.artifact)?;
        let done = place::replace(&self.install, &self.file, &self.version, restart);
        drop(file);
        done
    }
}

/// Opened so that on Windows no program can change the file until it is dropped.
fn held(file: &Path) -> io::Result<File> {
    let mut how = OpenOptions::new();
    how.read(true);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut how, 1);
    how.open(file)
}

/// This copy's place in a staged rollout, 0 to 6: made once at random, kept here and never sent.
fn group(data: &Path) -> u64 {
    let file = data.join("update-group");
    let kept = fs::read_to_string(&file)
        .ok()
        .and_then(|t| t.trim().parse().ok())
        .filter(|g| *g < 7);
    kept.unwrap_or_else(|| {
        let group = RandomState::new().hash_one(0) % 7;
        // Without it there is a new one next time, which only moves the day.
        let _ = fs::write(&file, group.to_string());
        group
    })
}

/// Checks 10 seconds after the start and every four hours, and holds what is ready.
#[derive(Clone)]
pub struct Updates {
    state: watch::Sender<State>,
    ready: Arc<Mutex<Option<Ready>>>,
    updater: Option<(Arc<Updater>, Handle)>,
}

impl Updates {
    /// Without an updater they are off. Inside a tokio runtime.
    pub fn start(updater: Option<Updater>) -> Self {
        let first = if updater.is_some() {
            State::Idle { checked: false }
        } else {
            State::Off
        };
        let updates = Self {
            state: watch::Sender::new(first),
            ready: Arc::default(),
            updater: updater.map(|u| (Arc::new(u), Handle::current())),
        };
        if updates.updater.is_some() {
            let own = updates.clone();
            tokio::spawn(async move {
                let mut wait = FIRST;
                loop {
                    tokio::time::sleep(wait).await;
                    own.check(By::App);
                    wait = AGAIN;
                }
            });
        }
        updates
    }

    pub fn watch(&self) -> watch::Receiver<State> {
        self.state.subscribe()
    }

    /// Starts a check, unless one runs or an update is ready. From any thread: the window's is in no runtime.
    pub fn check(&self, by: By) {
        let Some((updater, runtime)) = self.updater.clone() else { return };
        let mut starts = false;
        self.state.send_if_modified(|s| {
            starts = s.can_check();
            if starts {
                *s = s.clone().after(Event::Check(by));
            }
            starts
        });
        if starts {
            let own = self.clone();
            runtime.spawn_blocking(move || own.run(&updater, by).unwrap_or_else(|e| own.tell(Event::Failed(e.to_string()))));
        }
    }

    fn run(&self, updater: &Updater, by: By) -> Result<(), Error> {
        match updater.check(by)? {
            Found::Nothing => self.tell(Event::Nothing),
            Found::Elsewhere(r) => self.tell(Event::Elsewhere {
                version: r.version.to_string(),
                page: r.page,
            }),
            Found::Update(r) => {
                self.tell(Event::Found {
                    version: r.version.to_string(),
                });
                let ready = updater.download(&r)?;
                *self.ready.lock().unwrap_or_else(PoisonError::into_inner) = Some(ready);
                self.tell(Event::Downloaded);
            }
        }
        Ok(())
    }

    fn tell(&self, event: Event) {
        self.state.send_modify(|s| *s = s.clone().after(event));
    }

    /// The update to install once the app has ended.
    pub fn take_ready(&self) -> Option<Ready> {
        self.ready.lock().unwrap_or_else(PoisonError::into_inner).take()
    }
}
