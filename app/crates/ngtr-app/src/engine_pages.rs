//! The pages of the browser engine (docs/product/desktop-core.md#the-browser-engine) in the app's window. The host says what they
//! do (`desktop/src/app-host/engine-pages.ts`); this starts the engine for it and carries what both say, away from the window,
//! which only gets a picture to show and a way to tell a page what a person does on it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use everglass::prelude::*;
use everglass::{Feed, Frame, Order, Rect, SoundFeed};
use ngtr_engine::{Certificates, Engine, Heard, Tone};
use ngtr_fetch::{Config, Fetch, Packed, State as Fetched, Wait, Why};
use ngtr_keychain::Keychain;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::Msg;
use crate::engine_input::Hands;
use crate::kept_cookies::Cookies;
use crate::kept_sites::{self, Kept, Sites};
use crate::own_pages::{OWN, Own, OwnPages};

/// The size of a page that nobody sees (`UNSEEN` in `engine-pages.ts`).
pub(crate) const UNSEEN: (u32, u32) = (1280, 860);
/// How tall a line is where an input method shows its words, until the page says it.
const LINE: f64 = 20.0;

/// What goes to the host, as the argument of `app:engine-said`. It may wait for the host, so it is called on an engine's own thread.
pub type ToHost = Arc<dyn Fn(Value) + Send + Sync>;
/// What goes to the window.
pub type ToWindow = Arc<dyn Fn(Msg) + Send + Sync>;

/// `EngineNotice` in `engine-pages.ts`.
#[derive(Deserialize)]
#[serde(untagged)]
enum Notice {
    /// The password of its proxy is in it, so it is never written down.
    Start {
        kind: String,
        start: Value,
        /// Which start it is. All that this engine says has the number, as the last words of the one before may still be on their way.
        #[serde(default)]
        run: Option<u64>,
    },
    Tell {
        kind: String,
        tell: Value,
    },
    Page {
        kind: String,
        page: i32,
        view: Arc<str>,
    },
    /// Ends the engine, and forgets all that its pages kept. The number comes back.
    Clear {
        kind: String,
        clear: u64,
    },
    /// An extension was removed, and what it had stored goes with it.
    Forget {
        kind: String,
        forget: String,
    },
}

/// The engine whose pages may keep something.
const WEB: &str = "web";

/// A page as the window has it.
#[derive(Clone)]
pub struct EnginePage {
    pub(crate) live: Live,
    page: i32,
    engine: Arc<Engine>,
    hands: Arc<Mutex<Hands>>,
    /// As the engine was told last.
    seen: Arc<AtomicBool>,
}

impl EnginePage {
    /// What a person did on it.
    pub(crate) fn hears(&self, e: &LiveEvent) {
        for order in held(&self.hands).orders(self.page, e) {
            self.engine.tell(&order);
        }
    }

    /// Whether a window shows it. Chromium keeps the pictures of few pages, so the others are hidden. They go on, and the agent
    /// uses them all the same.
    pub(crate) fn seen(&self, yes: bool) {
        let page = self.page;
        if self.seen.swap(yes, Ordering::Relaxed) == yes {
            return;
        }
        if yes {
            // Its size comes from the window.
            return self.engine.tell(&json!({ "hide": { "page": page, "on": false } }));
        }
        *held(&self.hands) = Hands::default();
        self.engine.tell(&json!({ "focus": { "page": page, "on": false } }));
        let size = json!({ "width": UNSEEN.0, "height": UNSEEN.1, "scale": 1 });
        self.engine.tell(&json!({ "size": { "page": page, "size": size } }));
        self.engine.tell(&json!({ "hide": { "page": page, "on": true } }));
    }

    /// The engine's number for it.
    pub(crate) fn number(&self) -> i32 {
        self.page
    }

    /// Gives a page of the app's own a text.
    pub(crate) fn says(&self, text: &str) {
        self.engine.tell(&json!({ "say": { "page": self.page, "text": text } }));
    }

    pub(crate) fn close(&self) {
        self.engine.tell(&json!({ "close": { "page": self.page } }));
    }
}

/// The element of a page. Each has its own, as each is told its size and the keyboard when it comes.
pub(crate) fn key(view: &str) -> String {
    format!("engine-page-{view}")
}

/// One in the engine, from the moment that says it is there.
struct There {
    live: Live,
    feed: Feed,
    hands: Arc<Mutex<Hands>>,
    /// The host's name for it, once that is known.
    view: Option<Arc<str>>,
    /// Where what it plays goes, from its first piece on. Only Linux's engine gives any.
    loud: Option<Loud>,
}

/// What a page plays is over with the page: what still waits of it isn't heard any more.
struct Loud {
    sound: LiveSound,
    feed: SoundFeed,
    /// The least that waited lately, in seconds, and how much came in that time.
    least: f64,
    came: f64,
}

/// How long it is watched how much waits, in seconds, before anything of it is left out.
const WATCHED: f64 = 0.5;
/// More than this was there all that time, in seconds: it only makes the sound late. This much of it is kept, for pieces that come late.
const TOO_LATE: f64 = 0.1;
const KEPT: f64 = 0.06;

impl Loud {
    /// One that has nothing yet, with what the window plays.
    fn new() -> (LiveSound, Self) {
        let (sound, feed) = LiveSound::new();
        let loud = Self {
            sound: sound.clone(),
            feed,
            least: f64::INFINITY,
            came: 0.0,
        };
        (sound, loud)
    }

    /// Plays a piece after the others. While the app or the loudspeaker was held up, more came than was played, and all that follows
    /// would be as late for as long as the page plays: a film's words half a second behind its picture. So what waits without need is
    /// left out, the oldest first. A loudspeaker that takes much at once needs what it takes, which the least of a while shows.
    fn play(&mut self, tone: &Tone) {
        self.least = self.least.min(self.sound.waiting());
        self.feed.push(tone.rate, tone.channels, &tone.samples);
        self.came += tone.samples.len() as f64 / f64::from(tone.channels.max(1)) / f64::from(tone.rate.max(1));
        if self.came < WATCHED {
            return;
        }
        if self.least > TOO_LATE {
            self.sound.pass(self.least - KEPT);
        }
        (self.least, self.came) = (f64::INFINITY, 0.0);
    }
}

impl Drop for Loud {
    fn drop(&mut self) {
        self.feed.clear();
    }
}

type Pages = Arc<Mutex<HashMap<i32, There>>>;
/// Engines that were told to end, each with its kind.
type Ending = Vec<(String, Arc<Engine>)>;

struct Running {
    engine: Arc<Engine>,
    pages: Pages,
    /// Another took its place, and the host has forgotten this one.
    old: Arc<AtomicBool>,
}

impl Running {
    fn forgotten(self, kind: &str, window: &ToWindow, ending: &Mutex<Ending>) {
        self.old.store(true, Ordering::Relaxed);
        gone(&self.pages, window);
        self.engine.stop();
        let mut ending = held(ending);
        ending.retain(|(_, e)| !e.gone());
        ending.push((kind.to_owned(), self.engine));
    }
}

fn held<T>(all: &Mutex<T>) -> MutexGuard<'_, T> {
    all.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The engines of the app: one for the user's own pages, one for websites, and one for the app's own (`own_pages.rs`).
#[derive(Clone)]
pub struct Engines(Arc<Inner>);

/// Gets the full path of `ngtr-engine-starter`.
#[cfg(unix)]
pub type Through = fn(&Path) -> std::process::Command;

/// Where the engines' program is.
enum Program {
    Here(PathBuf),
    /// It is in the app's package, and is checked before each start (docs/product/desktop-core.md#the-engine-in-the-package).
    Packed(Packed),
    /// It is fetched when the first engine is to start (docs/product/desktop-core.md#fetching-the-engine).
    Fetched(Fetch),
}

/// What the user wants of a download.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchAsk {
    /// Nothing but `Again` starts it after that: not the host, and not an agent that tries once more.
    Cancel,
    /// Without waiting for power or another network.
    Anyway,
    Again,
}

struct Inner {
    program: Program,
    /// Makes the command that starts the starter beside the engine, where the app's own sandbox can't have the engine in it.
    #[cfg(unix)]
    through: std::sync::OnceLock<Through>,
    /// What websites keep.
    cookies: Arc<Cookies>,
    sites: Arc<Sites>,
    /// What their extensions keep.
    extensions: Arc<Sites>,
    /// Where the download's progress goes: the window that the last engine was started for.
    window: Arc<Mutex<Option<ToWindow>>>,
    /// The app ends: nothing starts any more.
    closed: AtomicBool,
    /// The starts whose program is still on its way, each with what says that nobody waits for it any more.
    wanted: Mutex<HashMap<String, Arc<AtomicBool>>>,
    running: Mutex<HashMap<String, Running>>,
    /// Those that were told to end, for `close` to wait for.
    ending: Mutex<Ending>,
    own: Own,
    draws_own: AtomicBool,
}

impl Engines {
    /// `program`: `ngtr-browser`, by its full path. `data`: the app's folder, where websites' cookies are, sealed.
    pub fn new(program: PathBuf, data: &Path) -> Engines {
        Engines::of(Program::Here(program), data, Arc::default())
    }

    /// The one in the app's own package. Nothing is fetched.
    pub fn packed(packed: Packed, data: &Path) -> Engines {
        Engines::of(Program::Packed(packed), data, Arc::default())
    }

    /// The same for an app in a sandbox of its own, as in a Flatpak: the files are checked as always, and then `through` starts the starter that
    /// lies beside the engine outside (docs/product/desktop-core.md#starting-the-engine-from-a-sandbox). `packed` has the same path there.
    #[cfg(unix)]
    pub fn packed_through(packed: Packed, through: Through, data: &Path) -> Engines {
        let all = Engines::packed(packed, data);
        let _ = all.0.through.set(through);
        all
    }

    /// What seals what websites keep. Without a keychain nothing is kept.
    pub fn sealed_with(&self, keychain: Option<Arc<Keychain>>) {
        let _ = self.0.sites.keychain.set(keychain.clone());
        let _ = self.0.extensions.keychain.set(keychain.clone());
        let _ = self.0.cookies.keychain.set(keychain);
    }

    /// The program is fetched into the app's data folder. `waits`: why a download should wait now.
    pub fn fetched(config: Config, data: &Path, waits: impl Fn() -> Option<Wait> + Send + Sync + 'static) -> Engines {
        let window: Arc<Mutex<Option<ToWindow>>> = Arc::default();
        let to = window.clone();
        let heard = move |state| {
            let to = held(&to).clone();
            if let Some(to) = to {
                to(Msg::EngineFetch(state));
            }
        };
        Engines::of(Program::Fetched(Fetch::new(config, data, waits, heard)), data, window)
    }

    fn of(program: Program, data: &Path, window: Arc<Mutex<Option<ToWindow>>>) -> Engines {
        std::thread::spawn(|| ngtr_engine::clear_left(&std::env::temp_dir()));
        Engines(Arc::new(Inner {
            program,
            #[cfg(unix)]
            through: std::sync::OnceLock::new(),
            cookies: Arc::new(Cookies::new(data)),
            sites: Arc::new(Sites::new(data)),
            extensions: Arc::new(Sites::of_extensions(data)),
            window,
            closed: AtomicBool::new(false),
            wanted: Mutex::default(),
            running: Mutex::default(),
            ending: Mutex::default(),
            own: Own::default(),
            draws_own: AtomicBool::new(false),
        }))
    }

    /// The app's own pages are the engine's too, and not the system's web view's.
    pub fn draw_own(&self) {
        self.0.draws_own.store(true, Ordering::Relaxed);
    }

    /// The way to them, if they are the engine's. One that is still to be fetched has none: a diagram is no reason to load that much.
    pub fn own_pages(&self, host: &ToHost, window: &ToWindow) -> Option<OwnPages> {
        let there = self.0.draws_own.load(Ordering::Relaxed) && !matches!(self.0.program, Program::Fetched(_));
        there.then(|| OwnPages::new(self.clone(), host.clone(), window.clone()))
    }

    pub(crate) fn own(&self) -> &Own {
        &self.0.own
    }

    pub(crate) fn tell_kind(&self, kind: &str, order: &Value) {
        if let Some(r) = held(&self.0.running).get(kind) {
            r.engine.tell(order);
        }
    }

    /// Ends the engine of this kind, also one that is still on its way.
    pub(crate) fn end_kind(&self, kind: &str, window: &ToWindow) {
        if let Some(old) = held(&self.0.wanted).remove(kind) {
            old.store(true, Ordering::Relaxed);
        }
        let was = held(&self.0.running).remove(kind);
        if let Some(was) = was {
            was.forgotten(kind, window, &self.0.ending);
        }
    }

    /// A page that has just opened, which shows itself here from now on.
    pub(crate) fn take_page(&self, kind: &str, page: i32, live: &Live, feed: &Feed) -> Option<EnginePage> {
        let running = held(&self.0.running);
        let r = running.get(kind)?;
        let mut pages = held(&r.pages);
        let there = pages.get_mut(&page)?;
        (there.live, there.feed) = (live.clone(), feed.clone());
        Some(EnginePage {
            live: live.clone(),
            page,
            engine: r.engine.clone(),
            hands: there.hands.clone(),
            seen: Arc::new(AtomicBool::new(true)),
        })
    }

    /// What the user says of the download.
    pub fn asked(&self, what: FetchAsk) {
        let Program::Fetched(fetch) = &self.0.program else { return };
        match what {
            FetchAsk::Cancel => fetch.cancel(),
            FetchAsk::Anyway => fetch.anyway(),
            FetchAsk::Again => {
                fetch.again();
                let fetch = fetch.clone();
                // Also without a page that waits for it. The next start finds it there.
                std::thread::spawn(move || drop(fetch.get()));
            }
        }
    }

    /// What the host says of its engines (`app:engine`).
    pub fn told(&self, notice: Value, host: &ToHost, window: &ToWindow) {
        match Notice::deserialize(notice) {
            Ok(Notice::Start { kind, start, .. }) if kind == OWN => {
                let (all, to) = (self.clone(), window.clone());
                let mine: ToHost = Arc::new(move |said| all.0.own.heard(&all, &said, &to));
                self.start(kind, start, &mine, window);
            }
            Ok(Notice::Start { kind, start, run: None }) => self.start(kind, start, host, window),
            Ok(Notice::Start { kind, start, run }) => {
                let host = host.clone();
                let its: ToHost = Arc::new(move |mut said| {
                    said["run"] = run.into();
                    host(said);
                });
                self.start(kind, start, &its, window);
            }
            Ok(Notice::Tell { kind, tell }) => {
                if let Some(r) = held(&self.0.running).get(&kind) {
                    r.engine.tell(&tell);
                }
            }
            Ok(Notice::Page { kind, page, view }) => {
                let running = held(&self.0.running);
                let Some(r) = running.get(&kind) else { return };
                let mut pages = held(&r.pages);
                let Some(there) = pages.get_mut(&page) else { return };
                there.view = Some(view.clone());
                let shown = EnginePage {
                    live: there.live.clone(),
                    page,
                    engine: r.engine.clone(),
                    hands: there.hands.clone(),
                    seen: Arc::new(AtomicBool::new(true)),
                };
                // Until a window shows it.
                shown.seen(false);
                window(Msg::EnginePage(view, Some(shown)));
            }
            Ok(Notice::Clear { kind, clear }) => {
                if let Some(old) = held(&self.0.wanted).remove(&kind) {
                    old.store(true, Ordering::Relaxed);
                }
                let was = held(&self.0.running).remove(&kind);
                if let Some(was) = was {
                    was.forgotten(&kind, window, &self.0.ending);
                }
                // Here and now: an engine that starts next must find none.
                let error = [self.0.cookies.clear(), self.0.sites.clear(), self.0.extensions.clear()]
                    .into_iter()
                    .find_map(Result::err);
                let host = host.clone();
                std::thread::spawn(move || host(json!({ "kind": kind, "cleared": clear, "error": error })));
            }
            Ok(Notice::Forget { kind, forget }) if kind == WEB => {
                let all = self.0.extensions.clone();
                // It may ask the keychain. Without one there is nothing that anybody could read.
                std::thread::spawn(move || drop(all.remove(&forget)));
            }
            Ok(Notice::Forget { .. }) => {}
            // A newer host's.
            Err(_) => {}
        }
    }

    fn start(&self, kind: String, start: Value, host: &ToHost, window: &ToWindow) {
        let old = Arc::new(AtomicBool::new(false));
        // The host is another one, or was told that the one before ended.
        if let Some(before) = held(&self.0.wanted).insert(kind.clone(), old.clone()) {
            before.store(true, Ordering::Relaxed);
        }
        let fetch = match &self.0.program {
            Program::Here(program) => {
                let (all, program, host, window) = (self.clone(), program.clone(), host.clone(), window.clone());
                // It asks the system for certificates and the keychain, which may wait for the user.
                std::thread::spawn(move || all.begin(&program, |_| (), kind, start, &old, &host, &window));
                return;
            }
            Program::Packed(packed) => {
                let (all, packed, host, window) = (self.clone(), packed.clone(), host.clone(), window.clone());
                std::thread::spawn(move || match packed.get() {
                    Ok(program) => {
                        let path = program.path.clone();
                        // It keeps the program's files as they are for as long as the engine runs.
                        let keep = move |_: &Value| {
                            let _kept = &program;
                        };
                        all.begin(&path, keep, kind, start, &old, &host, &window);
                    }
                    Err(_) if old.load(Ordering::Relaxed) => {}
                    Err(_) => {
                        window(Msg::EngineFetch(Fetched::Failed(Why::Damaged)));
                        host(json!({ "kind": kind, "ended": true }));
                    }
                });
                return;
            }
            Program::Fetched(fetch) => fetch.clone(),
        };
        *held(&self.0.window) = Some(window.clone());
        let (all, host, window) = (self.clone(), host.clone(), window.clone());
        // It may take minutes. The host holds what it has for the engine until it is there.
        std::thread::spawn(move || match fetch.get() {
            Ok(program) => {
                let path = program.path.clone();
                // It keeps the program's files as they are for as long as the engine runs.
                let ready = move |said: &Value| {
                    let _kept = &program;
                    if said["said"] == "ready" {
                        fetch.runs();
                    }
                };
                all.begin(&path, ready, kind, start, &old, &host, &window);
            }
            Err(_) if old.load(Ordering::Relaxed) => {}
            Err(_) => host(json!({ "kind": kind, "ended": true })),
        });
    }

    #[expect(clippy::too_many_arguments, reason = "what a start has, once its program is there")]
    fn begin(
        &self,
        program: &Path,
        hears: impl Fn(&Value) + Send + 'static,
        kind: String,
        mut start: Value,
        old: &Arc<AtomicBool>,
        host: &ToHost,
        window: &ToWindow,
    ) {
        let pages = Pages::default();
        // The user's own pages keep nothing, whatever their engine says.
        let (mut turn, mut sites_turn) = (None, None);
        let mut extensions = Extensions::default();
        if kind == WEB {
            if !self.last_heard(old, window) {
                return;
            }
            let (its, kept) = self.0.cookies.begin();
            turn = Some(its);
            match kept {
                Ok(all) => start["cookies"] = all,
                Err(why) if !old.load(Ordering::Relaxed) => host(json!({ "kind": kind, "unkept": why })),
                Err(_) => return,
            }
            // Why it can't be, the cookies have said.
            sites_turn = self.0.sites.begin().ok();
            start["sites"] = sites_turn.is_some().into();
            extensions.begin(&self.0.extensions, &mut start);
        }
        let (cookies, all) = (self.0.cookies.clone(), Arc::downgrade(&self.0));
        let mut failed = false;
        let sites = self.0.sites.clone();
        // The sites that were opened, as the address said once they were there.
        let mut opened: HashSet<String> = HashSet::new();
        let heard = {
            let (kind, pages, old, host, window) = (kind.clone(), pages.clone(), old.clone(), host.clone(), window.clone());
            move |what: Heard<'_>| {
                let more = match what {
                    Heard::Picture(page, p) => {
                        let frame = Frame::pixels(p.width, p.height, p.width as usize * 4, Order::Bgra, p.rows);
                        if let (Some(there), Ok(frame)) = (held(&pages).get(&page), frame) {
                            there.feed.show(frame);
                        }
                        return;
                    }
                    Heard::Sound(page, tone) => return heard(&pages, page, &tone, &window),
                    Heard::Tools(page, message) => json!({ "page": page, "tools": message }),
                    // The host has no use for them. An engine that was replaced still says its last ones.
                    Heard::Said(_, said) if said["said"] == "cookies" => {
                        let Some(turn) = turn else { return };
                        match cookies.write(turn, &said["all"]) {
                            Ok(()) if !std::mem::take(&mut failed) => return,
                            Ok(()) => json!({ "kept": true }),
                            Err(why) => {
                                failed = true;
                                // It says them only when one has changed, but the disk may have room again before that.
                                if let Some(all) = all.upgrade()
                                    && let Some(r) = held(&all.running).get(WEB)
                                {
                                    r.engine.tell(&json!("cookies-again"));
                                }
                                json!({ "unkept": why })
                            }
                        }
                    }
                    Heard::Said(_, said) if said["said"] == "extension-stored" => return extensions.stored(said),
                    Heard::Said(_, mut said) if ["site", "site-less", "site-wanted"].map(Value::from).contains(&said["said"]) => {
                        let (Some(turn), Some(site)) = (sites_turn, said["site"].as_str().map(str::to_owned)) else {
                            return;
                        };
                        let tell = |order: Value| {
                            if let Some(all) = all.upgrade()
                                && let Some(r) = held(&all.running).get(WEB)
                            {
                                r.engine.tell(&order);
                            }
                        };
                        if said["said"] == "site-wanted" {
                            return tell(match sites.get(turn, &site) {
                                Kept::Nothing => json!({ "site": { "site": site } }),
                                Kept::All(all) => json!({ "site": { "site": site, "all": all } }),
                                Kept::Shut => json!({ "site": { "site": site, "shut": true } }),
                            });
                        }
                        // Forgetting harms nobody, so it isn't asked whether a page was there.
                        if said["said"] == "site-less" {
                            let _ = sites.less(turn, &site);
                            return;
                        }
                        let new = Some(said["all"].take()).filter(|a| !a.is_null());
                        // Whose it is, the address says.
                        if new.is_some() && !opened.contains(&site) {
                            return;
                        }
                        if sites.set(turn, &site, new).is_ok() {
                            return;
                        }
                        return tell(json!({ "site-again": { "site": site } }));
                    }
                    Heard::Said(page, said) => {
                        if said["said"] == "arrived"
                            && sites_turn.is_some()
                            && let Some(site) = said["url"].as_str().and_then(kept_sites::site)
                        {
                            opened.insert(site);
                        }
                        hears(&said);
                        if !news(&pages, page, &said, &window) {
                            return;
                        }
                        json!({ "page": page, "said": said })
                    }
                    Heard::Ended { unloaded } => {
                        gone(&pages, &window);
                        match unloaded {
                            true => json!({ "ended": true, "why": "libraries" }),
                            false => json!({ "ended": true }),
                        }
                    }
                };
                if !old.load(Ordering::Relaxed) {
                    let mut all = more;
                    all["kind"] = kind.as_str().into();
                    host(all);
                }
            }
        };
        // Before anything is locked, as it asks the system. Without it a page could trust what the user doesn't.
        let Ok(certificates) = Certificates::read() else {
            if !old.load(Ordering::Relaxed) {
                host(json!({ "kind": kind, "ended": true, "why": "certificates" }));
            }
            return;
        };
        let mut running = held(&self.0.running);
        // Locked, so that `stop` and `close` either come before this or find the engine.
        {
            // Under one lock, so that a newer start of this kind isn't taken for this one.
            let mut wanted = held(&self.0.wanted);
            if old.load(Ordering::Relaxed) || self.0.closed.load(Ordering::Relaxed) {
                return;
            }
            wanted.remove(&kind);
        }
        #[cfg(unix)]
        let engine = match self.0.through.get() {
            Some(through) => Engine::start_through(through(&program.with_file_name("ngtr-engine-starter")), start, certificates, heard),
            None => Engine::start(program, start, certificates, heard),
        };
        #[cfg(not(unix))]
        let engine = Engine::start(program, start, certificates, heard);
        match engine {
            Ok(engine) => {
                let now = Running {
                    engine: Arc::new(engine),
                    pages,
                    old: old.clone(),
                };
                let before = running.insert(kind.clone(), now);
                drop(running);
                if let Some(before) = before {
                    before.forgotten(&kind, window, &self.0.ending);
                }
            }
            Err(_) => {
                drop(running);
                host(json!({ "kind": kind, "ended": true }));
            }
        }
    }

    /// Ends the engine of websites that is there, and waits until its last cookies are written, so that the next one begins with
    /// them. False when nobody waits for the next one any more.
    fn last_heard(&self, old: &AtomicBool, window: &ToWindow) -> bool {
        // One that was started later has taken this one's place.
        if old.load(Ordering::Relaxed) {
            return false;
        }
        let was = held(&self.0.running).remove(WEB);
        if let Some(was) = was {
            was.forgotten(WEB, window, &self.0.ending);
        }
        // It is ended when it takes too long (`Engine::stop`). It stays where it is, as `close` waits for it as well.
        while held(&self.0.ending).iter().any(|(kind, e)| kind == WEB && !e.gone()) {
            if old.load(Ordering::Relaxed) {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        true
    }

    /// The host is gone, and what it had in them with it.
    pub fn stop(&self, window: &ToWindow) {
        self.unwanted();
        let all: Vec<(String, Running)> = held(&self.0.running).drain().collect();
        for (kind, r) in all {
            r.forgotten(&kind, window, &self.0.ending);
        }
        self.0.own.over(window);
    }

    /// Nobody waits any more for what is still being fetched. It goes on, for the next one.
    fn unwanted(&self) {
        for (_, old) in held(&self.0.wanted).drain() {
            old.store(true, Ordering::Relaxed);
        }
    }

    /// Ends them all, and waits until they are gone, also those that were told to end before.
    pub fn close(&self) {
        self.0.closed.store(true, Ordering::Relaxed);
        self.unwanted();
        self.asked(FetchAsk::Cancel);
        let mut all: Vec<Arc<Engine>> = held(&self.0.running).drain().map(|(_, r)| r.engine).collect();
        all.extend(held(&self.0.ending).drain(..).map(|(_, e)| e));
        std::thread::scope(|s| {
            for engine in &all {
                s.spawn(|| engine.close());
            }
        });
    }
}

/// The extensions that a websites' engine was started with, for what they store. The host names their folders, which are the app's own
/// copies, each called as the app calls the extension.
#[derive(Default)]
struct Extensions {
    names: Vec<String>,
    /// None when nothing can be kept, as without a keychain. Then they begin anew with each engine.
    kept: Option<(Arc<Sites>, u64)>,
}

impl Extensions {
    /// Puts into the start what each had stored.
    fn begin(&mut self, all: &Arc<Sites>, start: &mut Value) {
        let Some(wanted) = start.get_mut("extensions").and_then(Value::as_array_mut) else {
            return;
        };
        if wanted.is_empty() {
            return;
        }
        self.kept = all.begin().ok().map(|turn| (all.clone(), turn));
        for one in wanted {
            let name = one["folder"].as_str().and_then(|f| Path::new(f).file_name()).unwrap_or_default();
            let name = name.to_string_lossy().into_owned();
            if let Some((all, turn)) = &self.kept
                && let Kept::All(its) = all.get(*turn, &name)
            {
                one["kept"] = its;
            }
            self.names.push(name);
        }
    }

    /// One says all it has stored now. What can't be written is written with the next change.
    fn stored(&self, mut said: Value) {
        let name = said["n"].as_u64().and_then(|n| self.names.get(usize::try_from(n).ok()?));
        if let (Some(name), Some((all, turn))) = (name, &self.kept) {
            let _ = all.set(*turn, name, Some(said["all"].take()));
        }
    }
}

fn gone(pages: &Pages, window: &ToWindow) {
    let all: Vec<There> = held(pages).drain().map(|(_, p)| p).collect();
    for view in all.into_iter().filter_map(|p| p.view) {
        window(Msg::EnginePage(view, None));
    }
}

/// Has the window play a piece. It never waits for the loudspeaker, and nothing of the piece goes to the host.
fn heard(pages: &Pages, page: i32, tone: &Tone, window: &ToWindow) {
    /// Two engines may have a page with the same number.
    static LAST: AtomicU64 = AtomicU64::new(0);
    let mut all = held(pages);
    // One that is closed, or an engine that was replaced and still plays.
    let Some(there) = all.get_mut(&page) else { return };
    if tone.samples.is_empty() {
        if let Some(loud) = &there.loud {
            loud.feed.clear();
        }
        return;
    }
    if let Some(loud) = &mut there.loud {
        return loud.play(tone);
    }
    let (sound, mut loud) = Loud::new();
    loud.play(tone);
    there.loud = Some(loud);
    drop(all);
    window(Msg::PageSound(LAST.fetch_add(1, Ordering::Relaxed), sound));
}

/// What is for the window in what the engine says. False when the host has no use for it.
fn news(pages: &Pages, page: i32, said: &Value, window: &ToWindow) -> bool {
    let mut all = held(pages);
    let number = |name: &str| said[name].as_f64().unwrap_or_default();
    match said["said"].as_str().unwrap_or_default() {
        "opened" => {
            let (live, feed) = Live::new();
            let hands = Arc::default();
            all.insert(
                page,
                There {
                    live,
                    feed,
                    hands,
                    view: None,
                    loud: None,
                },
            );
        }
        "closed" => {
            let view = all.remove(&page).and_then(|p| p.view);
            drop(all);
            if let Some(view) = view {
                window(Msg::EnginePage(view, None));
            }
        }
        "pointer" => {
            if let Some(p) = all.get(&page) {
                p.feed.point(pointer(said["shape"].as_str().unwrap_or_default()));
            }
            return false;
        }
        // Without a place an input method can't begin, and the page only says one once it has.
        "writes" => {
            if let Some(p) = all.get(&page) {
                let at = held(&p.hands).pressed;
                p.feed
                    .caret((said["on"] == true).then(|| Rect::new(at.x, at.y - LINE / 2.0, at.x, at.y + LINE / 2.0)));
            }
            return false;
        }
        "caret" => {
            if let Some(p) = all.get(&page) {
                let (x, y) = (number("x"), number("y"));
                p.feed.caret(Some(Rect::new(x, y, x + number("width"), y + number("height"))));
            }
            return false;
        }
        _ => {}
    }
    true
}

/// By the names that CSS has for them (`shape` in `app/browser/src/engine.rs`).
fn pointer(shape: &str) -> Pointer {
    match shape {
        "pointer" => Pointer::Hand,
        "text" => Pointer::Text,
        "crosshair" => Pointer::Cross,
        "grab" | "move" => Pointer::Grab,
        "grabbing" => Pointer::Grabbing,
        "not-allowed" => Pointer::No,
        "ew-resize" | "col-resize" => Pointer::ResizeX,
        "ns-resize" | "row-resize" => Pointer::ResizeY,
        _ => Pointer::Arrow,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 20 ms of a page, as the engine gives them.
    fn piece() -> Tone {
        Tone {
            rate: 48_000,
            channels: 2,
            samples: vec![0.25; 1920],
        }
    }

    #[test]
    fn what_came_too_late_is_left_out_and_no_more_than_that() {
        let (sound, mut loud) = Loud::new();
        // While nobody plays it nearly half a second gathers, and then it is played as fast as it comes.
        (0..24).for_each(|_| loud.play(&piece()));
        assert!(sound.waiting() > 0.4, "{}", sound.waiting());
        for _ in 0..100 {
            loud.play(&piece());
            sound.pass(0.02);
        }
        let waits = sound.waiting();
        assert!((0.04..0.12).contains(&waits), "{waits}");
        // Then it stays, without a gap.
        for _ in 0..200 {
            loud.play(&piece());
            sound.pass(0.02);
            assert!((sound.waiting() - waits).abs() < 0.001, "{}", sound.waiting());
        }
    }

    #[test]
    fn a_loudspeaker_that_takes_much_at_once_gets_all_of_it() {
        let (sound, mut loud) = Loud::new();
        (0..12).for_each(|_| loud.play(&piece()));
        for _ in 0..30 {
            assert!((sound.waiting() - 0.24).abs() < 0.001, "{}", sound.waiting());
            sound.pass(0.2);
            (0..10).for_each(|_| loud.play(&piece()));
        }
    }
}
