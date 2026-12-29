//! The pages, and everything Chromium asks about them. All of it runs on the main thread.
//!
//! What a page may not have is refused here, whatever the app or the proxy would say: files of the user, most devices and
//! permissions, windows that nobody pressed for, other programs and pages with a bad certificate. A website's download, its wish for
//! the microphone, the clipboard, the place or notifications and its question for a password wait for the user's answer; the user's own pages get none of them.
use crate::{
    crowd::{self, Now, Talk},
    extensions, inside, keep,
    keys::{self, Mods},
    orders::{Button, Certificates, Cookie, Edit, Mouse, Move, Order, Proxy, Size},
    out::{Out, Said},
    own,
    picture::{Layer, Picture},
    rules::{self, Pages, Question, Want, Worlds},
    sites,
};
use cef::*;
use rules::OURS;
use serde_json::json;
use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, BTreeSet},
    os::raw::c_int,
    path::{Path, PathBuf},
    sync::{
        LazyLock, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};

pub static OUT: LazyLock<Out> = LazyLock::new(Out::default);
/// Said once, before Chromium starts.
pub static PAGES_ARE: OnceLock<Pages> = OnceLock::new();
/// What counts and what doesn't, besides Chromium's own list of authorities.
pub static CERTIFICATES: OnceLock<Certificates> = OnceLock::new();
/// Websites' cookies of last time, until they are in. Without it the engine keeps none for the app.
pub static COOKIES: OnceLock<Mutex<Option<Vec<Cookie>>>> = OnceLock::new();
/// Whether the app keeps what websites store besides cookies.
pub static SITES: OnceLock<bool> = OnceLock::new();
/// Where websites' downloads are held. Said once too, and only for websites.
pub static DOWNLOADS: OnceLock<PathBuf> = OnceLock::new();
/// The longest address, title and line that are passed on. A page may say anything.
const LONG: usize = 100_000;
const TITLE: usize = 1000;
const LINE: usize = 4000;
/// How often the engine looks at itself, and what is too much: memory, of which it has about 150 MB without a page, and the time
/// its main thread is behind, which does what all pages need.
const LOOK: Duration = Duration::from_millis(250);
const ROOM: usize = 600 << 20;
const BEHIND: Duration = Duration::from_millis(500);
/// So long pages are held at a time, should the main thread ever wait for one of them, and so often it is looked whether it is there.
const HOLD: u32 = 8;
const GLANCE: Duration = Duration::from_millis(25);
/// An answer that took so long makes the other pages feel slow.
const SLOW: Duration = Duration::from_millis(200);
/// A frame that goes somewhere is far more work than its address: with 80 waiting there are too many (`crowd.rs`).
const FRAME: usize = 2500;
/// The answer is overdue, or there is too much to keep.
static LATE: AtomicBool = AtomicBool::new(false);
/// The main thread has come to the last thing it was given.
static THERE: AtomicBool = AtomicBool::new(true);
/// So many of its answers in a row came only after the pages were held.
static ROUNDS: AtomicU32 = AtomicU32::new(0);
/// How long it has been slow (`crowd::tired`).
static TIRED: AtomicU32 = AtomicU32::new(0);
/// Its last answer was slow.
static WAS_SLOW: AtomicBool = AtomicBool::new(false);
static LOOKS: AtomicU32 = AtomicU32::new(0);
/// Which question whether it is there waits for its answer, and in which look it was asked.
static QUESTION: AtomicU32 = AtomicU32::new(0);
static ASKED: AtomicU32 = AtomicU32::new(0);
/// The look since which the engine is behind, or the last one.
static SINCE: AtomicU32 = AtomicU32::new(0);

/// Nothing opens before it is known what may.
fn may_open(url: &str, main: bool) -> bool {
    PAGES_ARE.get().is_some_and(|p| p.open(url, main))
}
/// Whether the pages are the app's own.
pub fn is_own() -> bool {
    PAGES_ARE.get() == Some(&Pages::Own)
}
/// No world of a page outlives it.
fn left(page: i32) {
    WORLDS.with_borrow_mut(|w| w.entry(page).or_default().left());
}
fn words(text: Option<&CefString>) -> String {
    cut(text, LONG)
}
fn cut(text: Option<&CefString>, long: usize) -> String {
    let mut all = text.map(ToString::to_string).unwrap_or_default();
    all.truncate(all.floor_char_boundary(long));
    all
}
fn address(frame: Option<&Frame>) -> String {
    frame.map(|f| words(Some(&CefString::from(&f.url())))).unwrap_or_default()
}

struct Open {
    browser: Browser,
    size: Size,
    picture: Picture,
    talk: Talk,
    /// It was stopped, and its process is still ending. What it had asked for by then is no longer done.
    ending: bool,
    /// Somebody pressed something since its last download, or sent it somewhere: one more may be asked about.
    may_load: bool,
    /// The same for the user's name and password. A no is one until then, however often the page asks.
    may_sign: bool,
    /// And for what else it may want of the user (`wants`).
    may_wish: bool,
    /// When it was pressed last, until a window came of it. Only asked with extensions (`may_window`).
    pressed: Option<Instant>,
    /// The site that the user allowed notifications here, and when it showed the last ones.
    notifies: String,
    noticed: Vec<Instant>,
    /// Where it is going, until it is there.
    next: String,
    /// Its developer tools are heard as long as this is kept.
    _tools: Option<Registration>,
}

/// A download that the app was told of. It is written into the folder for them at once and stopped there: Chromium takes no pause
/// while it doesn't know where a file goes, and a website could fill the disk before anybody has answered.
struct Load {
    page: i32,
    held: PathBuf,
    /// Its name once it is whole. Without one it waits for the user.
    to: Option<PathBuf>,
    whole: bool,
    stop: Option<DownloadItemCallback>,
}

/// More than these from one page are too many for anybody.
const NOTICES_A_MINUTE: usize = 10;

/// Something a website wants, which waits for the user.
struct Wish {
    page: i32,
    /// The site that asked. A yes is for it and no other.
    site: String,
    answer: Answer,
}
#[derive(Clone)]
enum Answer {
    Media(MediaAccessCallback),
    /// With Chromium's number for it.
    Prompt(PermissionPromptCallback, u64),
    /// For the page's own functions (`asks.js`), with their number for it.
    Own(u32, Want),
}
impl Answer {
    fn say(self, page: i32, site: &str, yes: bool) {
        match self {
            Self::Own(id, _) => tell(page, site, json!({ "id": id, "yes": yes })),
            Self::Media(c) if yes => c.cont(rules::SOUND),
            Self::Media(c) => c.cancel(),
            Self::Prompt(c, _) => c.cont(if yes {
                PermissionRequestResult::ACCEPT
            } else {
                PermissionRequestResult::DENY
            }),
        }
    }
}

thread_local! {
    static PAGES: RefCell<BTreeMap<i32, Open>> = const { RefCell::new(BTreeMap::new()) };
    /// The page that is being made: who asked, and how large it is.
    static NEXT: Cell<(Option<u32>, Size)> = const { Cell::new((None, Size { width: 1000, height: 700, scale: 1.0 })) };
    /// The letter of each key that is down, by its number.
    static DOWN: RefCell<BTreeMap<i32, u16>> = RefCell::default();
    /// Where the window that is being made goes.
    static GOES: RefCell<String> = const { RefCell::new(String::new()) };
    /// The worlds that were made in each page.
    /// The pages the agent uses. What their developer tools show is for these only.
    static INSPECTED: RefCell<BTreeSet<i32>> = const { RefCell::new(BTreeSet::new()) };
    static WORLDS: RefCell<BTreeMap<i32, Worlds>> = const { RefCell::new(BTreeMap::new()) };
    /// Pages in which somebody looks for words and hasn't been shown any yet.
    static SOUGHT: RefCell<BTreeSet<i32>> = const { RefCell::new(BTreeSet::new()) };
    /// The downloads that aren't over, by Chromium's numbers.
    static LOADS: RefCell<BTreeMap<u32, Load>> = const { RefCell::new(BTreeMap::new()) };
    /// The files of those that were dropped, until Chromium is done with them.
    static LEFT: RefCell<BTreeSet<PathBuf>> = const { RefCell::new(BTreeSet::new()) };
    /// The one that Chromium told of last without having asked whether it may be: it tells first, and with that how to end it.
    static NEXT_LOAD: RefCell<Option<(u32, DownloadItemCallback)>> = const { RefCell::new(None) };
    /// What waits for the user, by the numbers that the app knows it by, and how many there were.
    static WISHES: RefCell<BTreeMap<u32, Wish>> = const { RefCell::new(BTreeMap::new()) };
    /// The websites that wait for a name and a password.
    static SIGNING: RefCell<BTreeMap<u32, (i32, AuthCallback)>> = const { RefCell::new(BTreeMap::new()) };
    /// The notifications that are shown, by the same numbers: the page, its site and the page's own number.
    static NOTICES: RefCell<BTreeMap<u32, (i32, String, u32)>> = const { RefCell::new(BTreeMap::new()) };
    static WISHED: Cell<u32> = const { Cell::new(0) };
    /// The sites whose answers Chromium has noted, with the page that got them.
    static ANSWERED: RefCell<Vec<(i32, String)>> = const { RefCell::new(Vec::new()) };
    static EXTENSIONS: Cell<bool> = const { Cell::new(false) };
    static QUITTING: Cell<bool> = const { Cell::new(false) };
    /// Where all pages keep what they store: in memory. Chromium's own first one writes to the disk, so no page opens in it.
    static MEMORY: RefCell<Option<RequestContext>> = const { RefCell::new(None) };
}

/// What Chromium would do by itself, off unless there is a number.
const SETTINGS: [(&str, Option<i32>); 7] = [
    // Its dialog has no window to be in, and the page would wait for it for ever.
    ("printing.enabled", None),
    // Asking Google about each download.
    ("safebrowsing.enabled", None),
    // Going on to a site whose certificate isn't valid, which Chromium's own page about it takes for some typed words.
    ("ssl.error_override_allowed", None),
    // Asking Google whether the network has a sign-in page, when such a site is refused.
    ("alternate_error_pages.enabled", None),
    // Keeping what somebody writes in forms, to offer it again.
    ("autofill.profile_enabled", None),
    ("autofill.credit_card_enabled", None),
    // Allowed, as this engine says itself which ones the user is asked about (`may_load`). Chromium's own limit drops the others
    // in silence, also those that somebody pressed for.
    ("profile.default_content_setting_values.automatic_downloads", Some(1)),
];

/// And for the app's own pages.
const OWN_SETTINGS: [(&str, i32); 2] = [
    // No cookies at all, nor for the sites that they load something from.
    ("profile.default_content_setting_values.cookies", 2),
    // Connecting to where a page is before it is asked for. These are nowhere, and the proxy would be asked for the name.
    ("net.network_prediction_options", 2),
];

/// Chromium's settings for authorities that count and those that don't, made for companies. It holds each to the limits that its
/// certificate says, and one in both lists doesn't count. They are set before a page can open.
fn certificates() -> Option<Vec<(&'static str, Value)>> {
    let list = |all: &[String]| {
        let list = list_value_create()?;
        let set = all
            .iter()
            .enumerate()
            .all(|(i, c)| list.set_string(i, Some(&c.as_str().into())) != 0);
        let value = value_create().filter(|_| set)?;
        (value.set_list(Some(&mut list.clone())) != 0).then_some(value)
    };
    let its = CERTIFICATES.get()?;
    let mut all = vec![
        ("certificates.ca_certificates", list(&its.trusted)?),
        ("certificates.ca_distrusted_certificates", list(&its.distrusted)?),
    ];
    // There the lock keeps it from asking the system, so it doesn't try.
    if cfg!(target_os = "macos") {
        all.push((
            "certificates.ca_platform_integration_enabled",
            value_create().filter(|v| v.set_bool(0) != 0)?,
        ));
    }
    Some(all)
}

fn prefer(c: &mut RequestContext, name: &str, value: &mut Value) -> bool {
    // Nothing is set without a place for the error's words.
    let mut why = CefString::from("");
    c.set_preference(Some(&name.into()), Some(value), Some(&mut why)) != 0
}

wrap_request_context_handler! {
    struct Memory { ready: fn() }
    impl RequestContextHandler {
        fn on_request_context_initialized(&self, request_context: Option<&mut RequestContext>) {
            set_up(request_context, self.ready);
        }
    }
}
/// Gives Chromium its settings, and what there was last time, before a page can open.
fn set_up(context: Option<&mut RequestContext>, ready: fn()) {
    // Chromium shows a PDF itself, in a process that is locked as a page's is. CEF would have it downloaded.
    // This is looked for in Chromium's own first store, where the one in memory comes from.
    let first_store = request_context_get_global_context().zip(value_create().filter(|v| v.set_bool(0) != 0));
    let pdf = first_store.is_some_and(|(mut c, mut off)| prefer(&mut c, "plugins.always_open_pdf_externally", &mut off));
    let set = pdf
        && context.is_some_and(|c| {
            let others = SETTINGS.iter().map(|(name, to)| {
                let value = value_create().filter(|v| match to {
                    Some(number) => v.set_int(*number) != 0,
                    None => v.set_bool(0) != 0,
                });
                Some((*name, value?))
            });
            let more = OWN_SETTINGS
                .iter()
                .filter(|_| is_own())
                .map(|(name, to)| Some((*name, value_create().filter(|v| v.set_int(*to) != 0)?)));
            // Chromium begins each file in its own folder for downloads, which would be the user's, before it asks where it goes.
            let loads = DOWNLOADS.get().map(|to| {
                let to = CefString::from(to.to_string_lossy().as_ref());
                Some((
                    "download.default_directory",
                    value_create().filter(|v| v.set_string(Some(&to)) != 0)?,
                ))
            });
            let Some(all) = others.chain(more).chain(loads).collect::<Option<Vec<_>>>().zip(certificates()) else {
                return false;
            };
            [all.0, all.1]
                .into_iter()
                .flatten()
                .all(|(name, mut value)| prefer(c, name, &mut value))
        });
    // Last time's cookies are in before a page can open.
    let first = COOKIES.get().and_then(|c| c.lock().ok()?.take());
    let begun = set
        && match (first, MEMORY.with_borrow(Clone::clone)) {
            (Some(first), Some(mut memory)) => keep::begin(first, &mut memory, ready),
            (Some(_), None) => false,
            (None, _) => {
                ready();
                true
            }
        };
    if !begun {
        eprintln!("Chromium doesn't take a setting that its pages need.");
        quit_message_loop();
    }
}

/// `ready` is called once pages can open.
pub fn begin(ready: fn()) {
    // Without a path of its own it stays in memory.
    let made = request_context_create_context(Some(&RequestContextSettings::default()), Some(&mut Memory::new(ready)));
    MEMORY.set(made);
}

/// Whether a window may open that Chromium says somebody pressed for. It says so too when an extension's script clicks on something, and
/// one such script opened a window for each link it had. With extensions a press counts that this engine gave the page, as long as it
/// would for Chromium, and for one window.
fn may_window(page: i32) -> bool {
    !EXTENSIONS.get()
        || PAGES
            .with_borrow_mut(|p| p.get_mut(&page)?.pressed.take())
            .is_some_and(|at| at.elapsed() < Duration::from_secs(5))
}

/// Chromium gives extensions no place in a store that is only in memory. So here the pages are in its first one, which writes into the
/// engine's folder, and that goes when the engine ends. A background can't sign in to the proxy, and the password isn't for it. Chromium
/// remembers it for the whole store, so a request without a page signs in at once, and what a background asks for waits for that.
pub fn begin_with_extensions(proxy: &Proxy, ready: fn()) {
    EXTENSIONS.set(true);
    let mut first = request_context_get_global_context();
    // Of the same store, but with a handler, which Chromium asks about each request, also about one that has no page.
    MEMORY.set(request_context_cef_create_context_shared(
        first.as_mut(),
        Some(&mut extensions::Backgrounds::new()),
    ));
    if MEMORY.with_borrow(Option::is_none) {
        eprintln!("Chromium doesn't say what backgrounds ask for.");
        return quit_message_loop();
    }
    // It is this computer's address, so the proxy itself says no to it, once it knows who asks, and nobody else hears of it.
    let made = request_create().and_then(|mut ask| {
        ask.set_url(Some(&"http://127.0.0.1/".into()));
        urlrequest_create(Some(&mut ask), Some(&mut SignsIn::new(proxy.clone(), ready)), first.as_mut())
    });
    if made.is_none() {
        eprintln!("Chromium doesn't sign in to the proxy.");
        quit_message_loop();
    }
}
wrap_urlrequest_client! {
    struct SignsIn { proxy: Proxy, ready: fn() }
    impl UrlrequestClient {
        /// Also when the proxy is gone: then nothing opens, as in any other engine.
        fn on_request_complete(&self, _request: Option<&mut Urlrequest>) {
            extensions::signed_in();
            set_up(request_context_get_global_context().as_mut(), self.ready);
        }
        fn auth_credentials(&self, is_proxy: c_int, host: Option<&CefString>, port: c_int, _realm: Option<&CefString>, _scheme: Option<&CefString>, callback: Option<&mut AuthCallback>) -> c_int {
            c_int::from(callback.is_some_and(|c| signs_in(&self.proxy, is_proxy, host, port, c)))
        }
    }
}
/// Tells our own proxy who asks, and no other.
fn signs_in(proxy: &Proxy, is_proxy: c_int, host: Option<&CefString>, port: c_int, callback: &AuthCallback) -> bool {
    let ours =
        is_proxy != 0 && port == c_int::from(proxy.address.port()) && host.is_some_and(|h| h.to_string() == proxy.address.ip().to_string());
    if ours {
        callback.cont(Some(&proxy.user.as_str().into()), Some(&proxy.password.as_str().into()));
    }
    ours
}

/// A window of Chromium's own has none of this engine's rules, and closing one ends in a crash. An extension can't ask for one
/// (`first.js`), so whoever did found a way around that, and the engine ends.
pub fn stranger(folder: PathBuf) -> Client {
    Stranger::new(folder)
}
wrap_client! {
    struct Stranger { folder: PathBuf }
    impl Client {
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(Ends::new(self.folder.clone()))
        }
        fn request_handler(&self) -> Option<RequestHandler> {
            Some(Nowhere::new())
        }
    }
}
wrap_request_handler! {
    struct Nowhere;
    impl RequestHandler {
        fn on_before_browse(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, _request: Option<&mut Request>, _user_gesture: c_int, _is_redirect: c_int) -> c_int {
            1
        }
    }
}
wrap_life_span_handler! {
    struct Ends { folder: PathBuf }
    impl LifeSpanHandler {
        fn on_after_created(&self, _browser: Option<&mut Browser>) {
            eprintln!("Something opened a window of Chromium's own.");
            crate::leave(&self.folder);
            std::process::exit(1);
        }
    }
}

/// Chromium answers many calls by asking something back, so nothing of `PAGES` may be held while it is called.
pub fn host(page: i32) -> Option<BrowserHost> {
    browser(page)?.host()
}
fn browser(page: i32) -> Option<Browser> {
    PAGES.with_borrow(|p| p.get(&page).map(|o| o.browser.clone()))
}
/// The page itself, and only while it is on `site` where one is named: it may have gone on when an order arrives.
pub fn main_frame(page: i32, site: Option<&str>) -> Option<Frame> {
    let frame = browser(page)?.main_frame()?;
    site.is_none_or(|s| s == rules::site(&address(Some(&frame)))).then_some(frame)
}
/// The site that the page is on.
pub fn site_of(page: i32) -> String {
    rules::site(&address(main_frame(page, None).as_ref()))
}
pub fn pages() -> Vec<i32> {
    PAGES.with_borrow(|p| p.keys().copied().collect())
}
/// Whether the page wasn't stopped. What one had said until then still comes, by the ten thousand, and the other pages wait for that. So it is
/// only counted: writing it out for the app took a third of the time.
pub fn goes_on(page: i32) -> bool {
    PAGES.with_borrow(|p| p.get(&page).is_some_and(|o| !o.ending))
}
pub fn memory() -> Option<RequestContext> {
    MEMORY.with_borrow(Clone::clone)
}
pub fn quits() -> bool {
    QUITTING.get()
}
fn number(browser: Option<&mut Browser>) -> i32 {
    browser.map_or(0, |b| b.identifier())
}
fn size(page: i32) -> Size {
    PAGES.with_borrow(|p| p.get(&page).map(|o| o.size)).unwrap_or(NEXT.get().1)
}
pub fn refuse(browser: Option<&mut Browser>, what: &str) {
    refuse_at(browser, what, "");
}
/// The page that was asked for with this number doesn't come.
fn no_page(ask: u32) {
    OUT.say(
        0,
        &Said::Refused {
            what: "page",
            url: "",
            ask: Some(ask),
        },
    );
}
fn refuse_at(browser: Option<&mut Browser>, what: &str, url: &str) {
    let page = number(browser);
    OUT.say(page, &Said::Refused { what, url, ask: None });
    counted(page, url.len());
}

/// Ends the downloads that `which` names, by their page and number.
fn drop_loads(which: impl Fn(i32, u32) -> bool) {
    // Chromium says at once that they are over, so none is held then.
    let all: Vec<(u32, Load)> = LOADS.with_borrow_mut(|l| l.extract_if(.., |n, l| which(l.page, *n)).collect());
    for (_, load) in all {
        LEFT.with_borrow_mut(|l| l.insert(load.held.clone()));
        if let Some(stop) = load.stop {
            stop.cancel();
        }
        // Chromium leaves one that is whole, and cancels only once it gets to it: what waits before that may still make one whole, and nobody
        // is told of it when its page is gone. After that nothing more comes of it, so it is looked for then.
        post_task(ThreadId::UI, Some(&mut Clear::new(load.held)));
    }
}
wrap_task! {
    struct Clear { held: PathBuf }
    impl Task {
        fn execute(&self) {
            LEFT.with_borrow_mut(|l| l.remove(&self.held));
            let _ = std::fs::remove_file(&self.held);
        }
    }
}
/// Removes what is left of the downloads that were dropped last, once Chromium has ended: it may not have got to all of them.
pub fn leave_none() {
    for file in LEFT.take() {
        let _ = std::fs::remove_file(file);
    }
}
/// Whether a file may get this name: in the folder for downloads itself, and never over one that is there.
fn may_save(to: &Path) -> bool {
    let folder = DOWNLOADS.get();
    folder.is_some_and(|f| to.parent() == Some(f) && to.file_name().is_some()) && to.symlink_metadata().is_err()
}
/// Gives a whole file its name, if the user wants it.
fn finish(n: u32) {
    let Some(load) = LOADS.with_borrow_mut(|l| l.get(&n).is_some_and(|l| l.whole && l.to.is_some()).then(|| l.remove(&n)).flatten()) else {
        return;
    };
    let worked = load.to.is_some_and(|to| may_save(&to) && std::fs::rename(&load.held, to).is_ok());
    if !worked {
        let _ = std::fs::remove_file(&load.held);
    }
    OUT.say(load.page, &Said::Downloaded { n, worked });
}

/// Tells the page's own functions something, as long as the page is of this site.
fn tell(page: i32, site: &str, mut what: serde_json::Value) {
    if let Some(frame) = main_frame(page, Some(site)) {
        what["site"] = site.into();
        inside::send(&frame, ProcessId::RENDERER, inside::ANSWERS, &what.to_string());
    }
}
/// What a page's own functions ask for. The page is the one that Chromium says it came from.
fn asked(mut browser: Browser, frame: &Frame, line: &str) {
    let page = browser.identifier();
    counted(page, line.len());
    let Some(Question { id, what }) = Question::read(line).filter(|_| frame.is_main() != 0) else {
        return refuse(Some(&mut browser), "permission");
    };
    let site = rules::site(&address(Some(frame)));
    let Want::Show { title, body, silent } = &what else {
        let word = what.word().filter(|_| rules::safe(&site));
        return wish(Some(&mut browser), Some(&site.as_str().into()), word, Answer::Own(id, what));
    };
    let may = PAGES.with_borrow_mut(|p| {
        p.get_mut(&page).is_some_and(|o| {
            o.noticed.retain(|at| at.elapsed() < Duration::from_secs(60));
            let may = !site.is_empty() && o.notifies == site && o.noticed.len() < NOTICES_A_MINUTE;
            if may {
                o.noticed.push(Instant::now());
            }
            may
        })
    });
    tell(page, &site, json!({ "id": id, "shown": may }));
    if !may {
        return refuse(Some(&mut browser), "permission");
    }
    let n = WISHED.get() + 1;
    WISHED.set(n);
    NOTICES.with_borrow_mut(|all| all.insert(n, (page, site.clone(), id)));
    let from = &site;
    #[rustfmt::skip]
    OUT.say(page, &Said::Notice { n, title, body, silent: *silent, from });
}

/// Tells the app what a website wants, or refuses it.
fn wish(browser: Option<&mut Browser>, origin: Option<&CefString>, what: Option<&'static str>, answer: Answer) {
    let page = number(browser.as_deref().cloned().as_mut());
    let site = rules::site(&words(origin));
    // The page itself, not one inside it, and one thing at a time. The clipboard is only for the frame with the keyboard, and one that a
    // page hands that right to asks in the page's name: then the keyboard says which it is.
    let itself = !matches!(answer, Answer::Prompt(..) | Answer::Own(_, Want::Clipboard))
        || self::browser(page)
            .and_then(|b| b.focused_frame())
            .is_some_and(|f| f.is_main() != 0);
    let fine = PAGES_ARE.get() == Some(&Pages::Web)
        && itself
        && main_frame(page, Some(&site)).is_some()
        && WISHES.with_borrow(|w| w.values().all(|w| w.page != page));
    // And no other question until somebody does something, or two sites that lead to each other would ask for ever.
    let may = what.filter(|_| fine && PAGES.with_borrow_mut(|p| p.get_mut(&page).is_some_and(|o| std::mem::take(&mut o.may_wish))));
    let Some(what) = may else {
        refuse(
            browser,
            if matches!(answer, Answer::Media(_)) {
                "devices"
            } else {
                "permission"
            },
        );
        return answered(page, site, answer, false);
    };
    let n = WISHED.get() + 1;
    WISHED.set(n);
    OUT.say(
        page,
        &Said::Asks {
            n,
            what: &[what],
            from: &site,
        },
    );
    counted(page, site.len());
    WISHES.with_borrow_mut(|w| w.insert(n, Wish { page, site, answer }));
}
/// Gives Chromium the answer. It keeps one to a prompt for the site, a no that nobody gave too, so that is taken back when the page is
/// left (`wishes_over`).
fn answered(page: i32, site: String, answer: Answer, yes: bool) {
    let prompt = matches!(answer, Answer::Prompt(..));
    answer.say(page, &site, yes);
    if prompt {
        ANSWERED.with_borrow_mut(|a| {
            if !a.iter().any(|(p, s)| (*p, s) == (page, &site)) {
                a.push((page, site));
            }
        });
    }
}
/// Whatever the page wanted, it doesn't any more: another one is there, or none. Chromium keeps an answer for its site, and the app
/// is to be asked again.
fn wishes_over(page: i32) {
    let all: Vec<_> = SIGNING.with_borrow_mut(|s| s.extract_if(.., |_, (of, _)| *of == page).collect());
    for (_, (_, answer)) in all {
        answer.cancel();
    }
    let all: Vec<Wish> = WISHES.with_borrow_mut(|w| w.extract_if(.., |_, w| w.page == page).map(|(_, w)| w).collect());
    for wish in all {
        answered(page, wish.site, wish.answer, false);
    }
    NOTICES.with_borrow_mut(|n| n.retain(|_, (of, ..)| *of != page));
    let sites: Vec<String> = ANSWERED.with_borrow_mut(|a| a.extract_if(.., |(of, _)| *of == page).map(|(_, site)| site).collect());
    let Some(memory) = MEMORY.with_borrow(Clone::clone) else { return };
    for site in sites {
        let site = CefString::from(site.as_str());
        memory.set_content_setting(
            Some(&site),
            Some(&site),
            ContentSettingTypes::CLIPBOARD_READ_WRITE,
            ContentSettingValues::DEFAULT,
        );
    }
}

/// Everything of Chromium's has to be let go of before it is shut down.
pub fn ends() {
    if quits() && pages().is_empty() && sites::idle() && !keep::leave() {
        over();
    }
}
/// The same, when there is no page left at all.
pub fn over() {
    drop(MEMORY.take());
    quit_message_loop();
}

/// The system's own name for a pointer's picture. The engine only says which kind it is.
#[cfg(target_os = "macos")]
type Pointer = *mut u8;
#[cfg(not(target_os = "macos"))]
type Pointer = sys::cef_cursor_handle_t;

pub fn windowless() -> WindowInfo {
    WindowInfo {
        windowless_rendering_enabled: 1,
        ..Default::default()
    }
}
fn settings() -> BrowserSettings {
    // Without a color a page that has none would be see-through.
    BrowserSettings {
        windowless_frame_rate: 60,
        background_color: 0xffff_ffff,
        ..Default::default()
    }
}
fn client(proxy: &Proxy) -> Client {
    Page::new(proxy.clone())
}

/// Scrolls a page to the words that were found. This release of CEF tells Chromium not to (fixed after branch 8127, and then this
/// goes). It runs among the page's own scripts, which learn no more than where the page scrolls to.
fn shown(page: i32, at: Option<&Rect>) {
    let (Some(r), Some(h), Some(frame)) = (at.filter(|r| r.width > 0), host(page), main_frame(page, None)) else {
        return;
    };
    // The rectangle is in the window's points, and a script counts in the page's.
    let zoom = 1.2_f64.powf(h.zoom_level());
    let (x, y) = (
        (f64::from(r.x) + f64::from(r.width) / 2.0) / zoom,
        (f64::from(r.y) + f64::from(r.height) / 2.0) / zoom,
    );
    frame.execute_java_script(Some(&format!("({})({x},{y})", include_str!("shown.js")).as_str().into()), None, 0);
}

/// Somebody does something on the page.
fn used(page: i32) {
    PAGES.with_borrow_mut(|p| {
        p.get_mut(&page)
            .map(|o| (o.may_load, o.may_sign, o.may_wish, o.pressed) = (true, true, true, Some(Instant::now())))
    });
}

pub fn carry_out(order: Order, proxy: &Proxy) {
    match order {
        Order::Cookies { n, all } => keep::put(n, all),
        Order::CookiesAgain => keep::again(),
        Order::Site { site, all, shut } => sites::given(&site, all, shut),
        Order::SiteAgain { site } => sites::again(&site),
        Order::Open { ask, size, html } => {
            if html.is_some() != is_own() {
                return no_page(ask);
            }
            NEXT.set((Some(ask), size.sound()));
            let url = html.map_or_else(|| "about:blank".to_owned(), own::next);
            // Without it Chromium would take the one that writes to the disk.
            let made = MEMORY.with_borrow(Clone::clone).and_then(|mut memory| {
                browser_host_create_browser_sync(
                    Some(&windowless()),
                    Some(&mut client(proxy)),
                    Some(&url.as_str().into()),
                    Some(&settings()),
                    None,
                    Some(&mut memory),
                )
            });
            if made.is_none() {
                no_page(ask);
            }
        }
        Order::Say { page, text } => own::say(page, text),
        Order::Size { page, size } => {
            let size = size.sound();
            let was = PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| std::mem::replace(&mut o.size, size)));
            let (Some(was), Some(host)) = (was, host(page)) else { return };
            if was.scale != size.scale {
                host.notify_screen_info_changed();
            }
            host.was_resized();
        }
        Order::Focus { page, on } => {
            if let Some(h) = host(page) {
                h.set_focus(on.into());
            }
        }
        Order::Hide { page, on } => {
            if let Some(h) = host(page) {
                h.was_hidden(on.into());
            }
        }
        Order::Go { page, url } => {
            if !may_open(&url, true) {
                return OUT.say(
                    page,
                    &Said::Refused {
                        what: "address",
                        url: &url,
                        ask: None,
                    },
                );
            }
            used(page);
            if let Some(f) = main_frame(page, None) {
                f.load_url(Some(&url.as_str().into()));
            }
        }
        Order::Move { page, to } => {
            let Some(b) = browser(page) else { return };
            used(page);
            match to {
                Move::Back => b.go_back(),
                Move::Forward => b.go_forward(),
                Move::Reload => b.reload(),
                Move::Stop => b.stop_load(),
            }
        }
        Order::Inspect { page, on } => {
            let Some(h) = host(page) else { return };
            if on && PAGES_ARE.get() == Some(&Pages::Local) {
                INSPECTED.with_borrow_mut(|i| i.insert(page));
            } else if INSPECTED.with_borrow_mut(|i| i.remove(&page)) {
                for part in ["Network", "Profiler", "HeapProfiler", "Performance"] {
                    h.send_dev_tools_message(Some(
                        format!(r#"{{"id":{OURS},"method":"{part}.disable","params":{{}}}}"#).as_bytes(),
                    ));
                }
            }
        }
        Order::Tools { page, message, site } => {
            let no = |why: &str| {
                let answer = json!({ "id": message["id"], "error": { "code": -32000, "message": why } });
                OUT.tools(page, answer.to_string().as_bytes());
            };
            if let Err(why) = PAGES_ARE
                .get()
                .ok_or("")
                .and_then(|p| p.tool(&message, INSPECTED.with_borrow(|i| i.contains(&page))))
            {
                return no(why);
            }
            let Some(h) = host(page) else { return no("The page is closed.") };
            if main_frame(page, site.as_deref()).is_none() {
                return no("The page went to another site meanwhile.");
            }
            if let Err(why) = WORLDS.with_borrow_mut(|w| w.entry(page).or_default().sent(&message)) {
                return no(why);
            }
            if message["params"]["type"] == "mousePressed" || message["params"]["type"] == "keyDown" {
                used(page);
            }
            h.send_dev_tools_message(Some(message.to_string().as_bytes()));
        }
        Order::Find { page, text, back } => {
            if let Some(h) = host(page) {
                SOUGHT.with_borrow_mut(|s| s.insert(page));
                // The last one: go to a match, the first too. Chromium sees by itself whether the words are new.
                h.find(Some(&text.as_str().into()), (!back).into(), 0, 1);
            }
        }
        Order::FindStop { page } => {
            if let Some(h) = host(page) {
                h.stop_finding(0);
            }
        }
        Order::Zoom { page, to } => {
            // Chromium counts in steps, each a fifth larger than the one before.
            if let Some(h) = host(page) {
                h.set_zoom_level(to.clamp(0.25, 5.0).log(1.2));
            }
        }
        Order::Mute { page, on } => {
            if let Some(h) = host(page) {
                h.set_audio_muted(on.into());
            }
        }
        Order::Mouse {
            page,
            what,
            x,
            y,
            button,
            clicks,
            mods,
        } => {
            let Some(h) = host(page) else { return };
            let (kind, held) = match button {
                Some(Button::Middle) => (MouseButtonType::MIDDLE, keys::MIDDLE),
                Some(Button::Right) => (MouseButtonType::RIGHT, keys::RIGHT),
                _ => (MouseButtonType::LEFT, keys::LEFT),
            };
            let up = matches!(what, Mouse::Up);
            if matches!(what, Mouse::Down) {
                used(page);
            }
            let held = if button.is_some() && !up { held } else { 0 };
            let at = Some(&MouseEvent {
                x,
                y,
                modifiers: mods.flags() | held,
            });
            match what {
                Mouse::Moved | Mouse::Left => h.send_mouse_move_event(at, matches!(what, Mouse::Left).into()),
                Mouse::Down | Mouse::Up => h.send_mouse_click_event(at, kind, up.into(), clicks.clamp(1, 3)),
            }
        }
        Order::Wheel {
            page,
            x,
            y,
            across,
            down,
            smooth,
            mods,
        } => {
            let modifiers = mods.flags() | if smooth { keys::SMOOTH } else { 0 };
            if let Some(h) = host(page) {
                h.send_mouse_wheel_event(Some(&MouseEvent { x, y, modifiers }), across, down);
            }
        }
        Order::Key {
            page,
            code,
            down,
            again,
            text,
            mods,
            does,
        } => {
            if down && !again {
                used(page);
            }
            if let Some(h) = host(page) {
                match does.map(command).or_else(|| keys::moves(&code, mods)).filter(|_| down) {
                    Some(command) => shortcut(&h, &code, again, &text, mods, command),
                    None => press(&h, &code, down, again, &text, mods),
                }
            }
        }
        Order::Edit { page, what, site } => {
            let Some(f) = main_frame(page, site.as_deref()) else { return };
            // Where the cursor is may be a page inside this one.
            let f = browser(page).and_then(|b| b.focused_frame()).unwrap_or(f);
            match what {
                Edit::Undo => f.undo(),
                Edit::Redo => f.redo(),
                Edit::Cut => f.cut(),
                Edit::Copy => f.copy(),
                Edit::Paste => f.paste(),
                Edit::SelectAll => f.select_all(),
            }
        }
        Order::Compose { page, text, from, to } => {
            let Some(h) = host(page) else { return };
            if text.is_empty() {
                return h.ime_cancel_composition();
            }
            // Chromium's sign for "nothing is replaced".
            let none = Range {
                from: u32::MAX,
                to: u32::MAX,
            };
            h.ime_set_composition(Some(&text.as_str().into()), None, Some(&none), Some(&Range { from, to }));
        }
        Order::Write { page, text } => {
            if let Some(h) = host(page) {
                h.ime_commit_text(
                    Some(&text.as_str().into()),
                    Some(&Range {
                        from: u32::MAX,
                        to: u32::MAX,
                    }),
                    0,
                );
            }
        }
        Order::Save { page, n, to } => {
            if LOADS.with_borrow(|l| l.get(&n).is_none_or(|l| l.page != page || l.to.is_some())) {
                return;
            }
            if !may_save(&to) {
                drop_loads(|_, number| number == n);
                return OUT.say(page, &Said::Downloaded { n, worked: false });
            }
            let stop = LOADS.with_borrow_mut(|l| {
                let load = l.get_mut(&n)?;
                load.to = Some(to);
                load.stop.clone()
            });
            if let Some(stop) = stop {
                stop.resume();
            }
            finish(n);
        }
        Order::Notifies { page, site } => {
            if main_frame(page, Some(&site)).is_some() {
                tell(page, &site, json!({ "known": true }));
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.notifies = site));
            }
        }
        Order::Noticed { page, n, clicked } => {
            let its = NOTICES.with_borrow_mut(|all| all.get(&n).is_some_and(|(of, ..)| *of == page).then(|| all.remove(&n)).flatten());
            if let Some((_, site, id)) = its {
                tell(page, &site, json!({ "id": id, "clicked": clicked }));
            }
        }
        Order::Allow { page, n, yes, place, text } => {
            let Some(wish) = WISHES.with_borrow_mut(|w| w.get(&n).is_some_and(|w| w.page == page).then(|| w.remove(&n)).flatten()) else {
                return;
            };
            let there = main_frame(page, Some(&wish.site)).is_some();
            if yes && there {
                // What it has, it may ask for again: a call that changes its microphone does.
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.may_wish = true));
            }
            let yes = yes && there;
            let Answer::Own(id, what) = wish.answer else {
                return answered(page, wish.site, wish.answer, yes);
            };
            // It gets what it asked for and nothing else.
            let mut line = json!({ "id": id, "yes": yes, "asked": true });
            match what {
                Want::Location if yes => line["place"] = json!(place),
                Want::Clipboard if yes => line["text"] = json!(text),
                Want::Notifications if yes => {
                    PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.notifies.clone_from(&wish.site)));
                }
                _ => {}
            }
            tell(page, &wish.site, line);
        }
        Order::SignIn { page, n, given } => {
            let Some((_, answer)) =
                SIGNING.with_borrow_mut(|s| s.get(&n).is_some_and(|(of, _)| *of == page).then(|| s.remove(&n)).flatten())
            else {
                return;
            };
            match given {
                Some(g) => {
                    // They may be wrong, and then the website asks again.
                    PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.may_sign = true));
                    answer.cont(Some(&g.name.as_str().into()), Some(&g.password.as_str().into()));
                }
                None => answer.cancel(),
            }
        }
        Order::Drop { page, n } => drop_loads(|of, number| of == page && number == n),
        Order::Close { page } => {
            sites::close(page);
        }
        Order::Quit => {
            QUITTING.set(true);
            sites::quit();
            pages().into_iter().for_each(sites::close);
            ends();
        }
    }
}

/// The key itself, and then each letter it writes, as a keyboard gives them.
fn press(host: &BrowserHost, code: &str, down: bool, again: bool, text: &str, mods: Mods) {
    let Some(k) = keys::key(code, mods, again) else { return };
    // It comes up as what it went down as.
    let first = DOWN.with_borrow_mut(|all| {
        if down {
            let letter = text.encode_utf16().next().unwrap_or(k.sign);
            all.insert(k.native, letter);
            letter
        } else {
            all.remove(&k.native).unwrap_or(k.sign)
        }
    });
    let event = |type_, letter: u16, windows| KeyEvent {
        type_,
        modifiers: k.flags,
        windows_key_code: windows,
        native_key_code: k.native,
        character: letter,
        unmodified_character: letter,
        ..Default::default()
    };
    let kind = if down { KeyEventType::RAWKEYDOWN } else { KeyEventType::KEYUP };
    host.send_key_event(Some(&event(kind, first, k.windows)));
    // With one of these held it is a shortcut, which writes nothing.
    if down && !mods.meta && !(mods.ctrl && !mods.alt) {
        for letter in text.encode_utf16() {
            host.send_key_event(Some(&event(KeyEventType::CHAR, letter, letter.into())));
        }
    }
}

/// By the names that Chromium has for them.
fn command(does: Edit) -> &'static str {
    match does {
        Edit::Undo => "undo",
        Edit::Redo => "redo",
        Edit::Cut => "cut",
        Edit::Copy => "copy",
        Edit::Paste => "paste",
        Edit::SelectAll => "selectAll",
    }
}

/// A key that does something to text. The page gets it first, and what it keeps for itself isn't done: an editor with an undo of
/// its own would do it twice.
fn shortcut(host: &BrowserHost, code: &str, again: bool, letter: &str, mods: Mods, command: &str) {
    let Some(k) = keys::key(code, mods, again) else { return };
    let name = if letter.is_empty() { code } else { letter };
    let held = u8::from(mods.alt) | u8::from(mods.ctrl) << 1 | u8::from(mods.meta) << 2 | u8::from(mods.shift) << 3;
    let message = json!({ "id": OURS, "method": "Input.dispatchKeyEvent", "params": {
        "type": "rawKeyDown", "key": name, "code": code, "windowsVirtualKeyCode": k.windows, "nativeVirtualKeyCode": k.native,
        "modifiers": held, "autoRepeat": again, "commands": [command],
    } });
    host.send_dev_tools_message(Some(message.to_string().as_bytes()));
}

wrap_dev_tools_message_observer! {
    struct Tools { page: i32 }
    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> c_int {
            let message = message.unwrap_or_default();
            if sites::heard(self.page, message) {
                return 1;
            }
            // The answer to what the engine itself asked.
            if !message.starts_with(format!("{{\"id\":{OURS},").as_bytes()) {
                WORLDS.with_borrow_mut(|w| w.entry(self.page).or_default().answered(message));
                if rules::heard(message, INSPECTED.with_borrow(|i| i.contains(&self.page))) {
                    OUT.tools(self.page, message);
                }
            }
            1
        }
    }
}

wrap_render_handler! {
    struct Render;
    impl RenderHandler {
        fn view_rect(&self, browser: Option<&mut Browser>, rect: Option<&mut Rect>) {
            if let Some(r) = rect {
                (r.width, r.height) = size(number(browser)).points();
            }
        }
        fn screen_info(&self, browser: Option<&mut Browser>, screen_info: Option<&mut ScreenInfo>) -> c_int {
            let Some(info) = screen_info else { return 0 };
            let size = size(number(browser));
            let (width, height) = size.points();
            info.device_scale_factor = size.scale;
            (info.depth, info.depth_per_component) = (24, 8);
            info.rect = Rect { x: 0, y: 0, width, height };
            info.available_rect = info.rect.clone();
            1
        }
        fn on_popup_show(&self, browser: Option<&mut Browser>, show: c_int) {
            let page = number(browser);
            if show == 0 {
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.picture.menu_gone()));
                show_picture(page);
            }
        }
        fn on_popup_size(&self, browser: Option<&mut Browser>, rect: Option<&Rect>) {
            let (page, Some(r)) = (number(browser), rect) else { return };
            PAGES.with_borrow_mut(|p| {
                let Some(o) = p.get_mut(&page) else { return };
                let pixels = |points: i32| (points as f32 * o.size.scale).round() as i32;
                o.picture.menu_at(pixels(r.x), pixels(r.y));
            });
        }
        fn on_paint(&self, browser: Option<&mut Browser>, type_: PaintElementType, _dirty_rects: Option<&[Rect]>, buffer: *const u8, width: c_int, height: c_int) {
            let (page, Ok(width), Ok(height)) = (number(browser), usize::try_from(width), usize::try_from(height)) else { return };
            if buffer.is_null() || width == 0 || height == 0 {
                return;
            }
            // SAFETY: Chromium says that the buffer has width x height x 4 bytes, and keeps it until this returns. It is copied here.
            let rows = unsafe { std::slice::from_raw_parts(buffer, width * height * 4) }.to_vec();
            let layer = Layer { width, height, rows };
            PAGES.with_borrow_mut(|p| {
                let Some(o) = p.get_mut(&page) else { return };
                if type_ == PaintElementType::POPUP { o.picture.menu(layer) } else { o.picture.page(layer) }
            });
            show_picture(page);
        }
        fn on_virtual_keyboard_requested(&self, browser: Option<&mut Browser>, input_mode: TextInputMode) {
            OUT.say(number(browser), &Said::Writes { on: input_mode != TextInputMode::NONE });
        }
        fn on_ime_composition_range_changed(&self, browser: Option<&mut Browser>, _selected_range: Option<&Range>, character_bounds: Option<&[Rect]>) {
            if let Some(r) = character_bounds.and_then(<[Rect]>::last) {
                OUT.say(number(browser), &Said::Caret { x: r.x, y: r.y, width: r.width, height: r.height });
            }
        }
    }
}

fn show_picture(page: i32) {
    if let Some(all) = PAGES.with_borrow(|p| p.get(&page).and_then(|o| o.picture.whole())) {
        OUT.picture(page, all.width as u32, all.height as u32, &all.rows);
    }
}

/// By the names that CSS has for them. What isn't here is an ordinary arrow.
fn shape(of: CursorType) -> &'static str {
    match of {
        CursorType::HAND => "pointer",
        CursorType::IBEAM => "text",
        CursorType::CROSS => "crosshair",
        CursorType::WAIT => "wait",
        CursorType::HELP => "help",
        CursorType::NONE => "none",
        CursorType::MOVE => "move",
        CursorType::GRAB => "grab",
        CursorType::GRABBING => "grabbing",
        CursorType::NOTALLOWED => "not-allowed",
        CursorType::EASTRESIZE | CursorType::WESTRESIZE | CursorType::EASTWESTRESIZE => "ew-resize",
        CursorType::NORTHRESIZE | CursorType::SOUTHRESIZE | CursorType::NORTHSOUTHRESIZE => "ns-resize",
        CursorType::COLUMNRESIZE => "col-resize",
        CursorType::ROWRESIZE => "row-resize",
        _ => "default",
    }
}

// Chromium asks for a password on a thread of its own, and the pages are known on this one.
wrap_task! {
    struct SignIn { page: i32, asked: String, answer: AuthCallback }
    impl Task {
        fn execute(&self) {
            let here = address(main_frame(self.page, None).as_ref());
            let next = PAGES.with_borrow(|p| p.get(&self.page).map(|o| o.next.clone())).unwrap_or_default();
            // The page itself, or the one it is going to: not a picture or a page inside it from somewhere else.
            let from = rules::site_that_asks([&next, &here], &self.asked).filter(|_| PAGES_ARE.get() == Some(&Pages::Web));
            let free = SIGNING.with_borrow(|s| s.values().all(|(of, _)| *of != self.page));
            let may = from.filter(|_| free && PAGES.with_borrow_mut(|p| p.get_mut(&self.page).is_some_and(|o| std::mem::take(&mut o.may_sign))));
            let Some(from) = may else {
                refuse(browser(self.page).as_mut(), "password");
                return self.answer.cancel();
            };
            let n = WISHED.get() + 1;
            WISHED.set(n);
            OUT.say(self.page, &Said::SignIn { n, from: &from });
            counted(self.page, from.len());
            SIGNING.with_borrow_mut(|s| s.insert(n, (self.page, self.answer.clone())));
        }
    }
}

wrap_task! {
    struct Here { asked: Instant }
    impl Task {
        fn execute(&self) {
            WAS_SLOW.store(self.asked.elapsed() > SLOW, Ordering::Relaxed);
            // From then on the pages are held.
            ROUNDS.store(if self.asked.elapsed() > LOOK { ROUNDS.load(Ordering::Relaxed) + 1 } else { 0 }, Ordering::Relaxed);
            THERE.store(true, Ordering::Relaxed);
        }
    }
}

/// Looks at the engine from a thread of its own, as the main one is behind when it is needed most. Loud pages take the processors for
/// themselves: on CI's Windows on x64 such a thread needed up to a second to hold them, and all that they said meanwhile had to be gone
/// through. So it comes before theirs, where the system lets it (Linux doesn't).
pub fn watch() {
    let name = "ngtr-watch".into();
    let priority = sys::cef_thread_priority_t::TP_DISPLAY.into();
    let thread = thread_create(Some(&name), priority, MessageLoopType::default(), 0, ComInitMode::default());
    let started = thread
        .as_ref()
        .and_then(ImplThread::task_runner)
        .map(|its| its.post_task(Some(&mut Watch::new())));
    if started != Some(1) {
        eprintln!("Nobody could look after the pages.");
        std::process::exit(1);
    }
    // It goes on for as long as the engine does. Chromium would wait for its end if this let go of it.
    std::mem::forget(thread);
}
wrap_task! {
    struct Watch;
    impl Task {
        fn execute(&self) {
            look_after();
        }
    }
}
fn look_after() {
    let mut since = Instant::now();
    let mut held = 0;
    loop {
        if THERE.swap(false, Ordering::Relaxed) {
            since = Instant::now();
            ASKED.store(LOOKS.load(Ordering::Relaxed), Ordering::Relaxed);
            QUESTION.fetch_add(1, Ordering::Relaxed);
            post_task(ThreadId::UI, Some(&mut Here::new(since)));
        }
        let look = Instant::now();
        while look.elapsed() < LOOK {
            std::thread::sleep(GLANCE);
            if held > 0 && THERE.load(Ordering::Relaxed) {
                crate::hold::release();
                held = 0;
            }
        }
        // Memory alone says nothing: Chromium keeps some of what it once needed.
        let behind = !THERE.load(Ordering::Relaxed);
        if behind && held < HOLD {
            crate::hold::hold();
            held += 1;
        } else if held > 0 {
            crate::hold::release();
            held = 0;
        }
        let much = || memory_stats::memory_stats().is_some_and(|m| m.physical_mem > ROOM);
        let late = behind && since.elapsed() > BEHIND;
        LATE.store(late || behind && much(), Ordering::Relaxed);
        let look = LOOKS.fetch_add(1, Ordering::Relaxed) + 1;
        let tired = crowd::tired(TIRED.load(Ordering::Relaxed), late || WAS_SLOW.load(Ordering::Relaxed));
        TIRED.store(tired, Ordering::Relaxed);
        if tired == 0 {
            SINCE.store(look, Ordering::Relaxed);
        }
    }
}

/// How the engine is at this moment.
fn now() -> Now {
    let [look, question, asked, since] = [&LOOKS, &QUESTION, &ASKED, &SINCE].map(|n| n.load(Ordering::Relaxed));
    Now {
        look,
        question,
        asked,
        since,
        late: LATE.load(Ordering::Relaxed),
        there: THERE.load(Ordering::Relaxed),
        rounds: ROUNDS.load(Ordering::Relaxed),
        tired: TIRED.load(Ordering::Relaxed),
    }
}

/// Counts what a page made Chromium say, and stops those that say too much.
pub fn counted(page: i32, letters: usize) {
    let now = now();
    let too_much = PAGES.with_borrow_mut(|p| {
        let Some(open) = p.get_mut(&page) else { return vec![] };
        open.talk.said(now, letters);
        std::iter::from_fn(|| crowd::loudest(now, p.iter_mut().map(|(page, open)| (*page, &mut open.talk)))).collect()
    });
    too_much.into_iter().for_each(stop);
}

/// Counts a long text of a page's too, after `counted`.
pub fn carried(page: i32, bytes: usize) {
    if PAGES.with_borrow_mut(|p| p.get_mut(&page).is_some_and(|o| o.talk.carried(now(), bytes))) {
        stop(page);
    }
}

/// Ends the page's process and leaves the page, which can be loaded again.
fn stop(page: i32) {
    let already = PAGES.with_borrow_mut(|p| p.get_mut(&page).is_none_or(|o| std::mem::replace(&mut o.ending, true)));
    if already {
        return;
    }
    let text = "This page was stopped: it never stopped saying things and held up the browser.";
    let why = Said::Console {
        level: "error",
        text,
        source: "",
        line: 0,
    };
    OUT.insist(page, &why);
    if !kill(page)
        && let Some(h) = host(page)
    {
        h.send_dev_tools_message(Some(format!(r#"{{"id":{OURS},"method":"Page.crash","params":{{}}}}"#).as_bytes()));
    }
}

/// Ends the page's process from outside, as Chromium's own task manager does. `Page.crash` asks the process to end itself, and
/// Chromium doesn't even ask while the page is on its way to another. One that is held ends as soon as it is let go.
/// The manager looks at every process again and again for as long as somebody has it, so nobody keeps it.
fn kill(page: i32) -> bool {
    let Some(tasks) = task_manager_get() else { return false };
    let task = tasks.task_id_for_browser_id(page);
    task >= 0 && tasks.kill_task(task) != 0
}

wrap_display_handler! {
    struct Display;
    impl DisplayHandler {
        fn on_cursor_change(&self, browser: Option<&mut Browser>, _cursor: Pointer, type_: CursorType, _custom_cursor_info: Option<&CursorInfo>) -> c_int {
            OUT.say(number(browser), &Said::Pointer { shape: shape(type_) });
            1
        }
        fn on_address_change(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, url: Option<&CefString>) {
            if frame.is_some_and(|f| f.is_main() != 0) {
                OUT.say(number(browser), &Said::Arrived { url: &words(url) });
            }
        }
        fn on_title_change(&self, browser: Option<&mut Browser>, title: Option<&CefString>) {
            let page = number(browser);
            let title = cut(title, usize::MAX);
            if goes_on(page) {
                OUT.say(page, &Said::Title { title: &title[..title.floor_char_boundary(TITLE)] });
            }
            counted(page, title.len());
        }
        fn on_favicon_urlchange(&self, browser: Option<&mut Browser>, icon_urls: Option<&mut CefStringList>) {
            let letters = icon_urls.map_or(0, |all| all.clone().into_iter().map(|u| u.len()).sum());
            counted(number(browser), letters);
        }
        fn on_console_message(&self, browser: Option<&mut Browser>, level: LogSeverity, message: Option<&CefString>, source: Option<&CefString>, line: c_int) -> c_int {
            let page = number(browser);
            let level = match level {
                LogSeverity::ERROR | LogSeverity::FATAL => "error",
                LogSeverity::WARNING => "warning",
                LogSeverity::VERBOSE => "debug",
                _ => "info",
            };
            let text = cut(message, usize::MAX);
            let short = &text[..text.floor_char_boundary(LINE)];
            if goes_on(page) {
                OUT.say(page, &Said::Console { level, text: short, source: &cut(source, LINE), line });
            }
            counted(page, text.len());
            1
        }
    }
}

wrap_load_handler! {
    struct Loads;
    impl LoadHandler {
        fn on_loading_state_change(&self, browser: Option<&mut Browser>, is_loading: c_int, can_go_back: c_int, can_go_forward: c_int) {
            let url = address(browser.as_ref().and_then(|b| b.main_frame()).as_ref());
            let page = number(browser);
            if is_loading == 0 {
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.next.clear()));
            }
            OUT.say(page, &Said::At { url: &url, loading: is_loading != 0, back: can_go_back != 0, forward: can_go_forward != 0 });
        }
        /// The page is another one now.
        fn on_load_start(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, _transition_type: TransitionType) {
            if frame.is_some_and(|f| f.is_main() != 0) {
                let page = number(browser);
                left(page);
                wishes_over(page);
                // A press was for the page that it was on.
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.pressed = None));
                sites::arrived(page);
                if is_own() && !own::arrived(page) {
                    kill(page);
                }
            }
        }
        fn on_load_end(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, http_status_code: c_int) {
            if let Some(f) = frame.filter(|f| f.is_main() != 0) {
                let page = number(browser);
                OUT.say(page, &Said::Loaded { url: &address(Some(f)), status: http_status_code });
                sites::loaded(page);
            }
        }
        fn on_load_error(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, error_code: Errorcode, error_text: Option<&CefString>, failed_url: Option<&CefString>) {
            if frame.is_some_and(|f| f.is_main() != 0) {
                OUT.say(number(browser), &Said::Unreachable { url: &words(failed_url), code: error_code.get_raw(), words: &words(error_text) });
            }
        }
    }
}

wrap_find_handler! {
    struct Finds;
    impl FindHandler {
        fn on_find_result(&self, browser: Option<&mut Browser>, _identifier: c_int, count: c_int, selection_rect: Option<&Rect>, active_match_ordinal: c_int, final_update: c_int) {
            if final_update != 0 {
                // Once for each time somebody looks, as a page that changes is counted again.
                let page = browser.as_ref().map_or(0, |b| b.identifier());
                if active_match_ordinal > 0 && SOUGHT.with_borrow_mut(|s| s.remove(&page)) {
                    shown(page, selection_rect);
                }
                OUT.say(number(browser), &Said::Found { matches: count, at: active_match_ordinal });
            }
        }
    }
}

// A page's own boxes would hold it until somebody answers, and nobody sees them. None is shown, and none can keep a page open.
wrap_jsdialog_handler! {
    struct Boxes;
    impl JsdialogHandler {
        fn on_jsdialog(
            &self,
            browser: Option<&mut Browser>,
            _origin_url: Option<&CefString>,
            _dialog_type: JsdialogType,
            _message_text: Option<&CefString>,
            _default_prompt_text: Option<&CefString>,
            _callback: Option<&mut JsdialogCallback>,
            suppress_message: Option<&mut c_int>,
        ) -> c_int {
            refuse(browser, "dialog");
            if let Some(s) = suppress_message {
                *s = 1;
            }
            0
        }
        fn on_before_unload_dialog(&self, _browser: Option<&mut Browser>, _message_text: Option<&CefString>, _is_reload: c_int, callback: Option<&mut JsdialogCallback>) -> c_int {
            if let Some(c) = callback {
                c.cont(1, None);
            }
            1
        }
    }
}

wrap_life_span_handler! {
    struct Life { proxy: Proxy }
    impl LifeSpanHandler {
        fn on_before_popup(
            &self,
            browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: c_int,
            target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: WindowOpenDisposition,
            user_gesture: c_int,
            _popup_features: Option<&PopupFeatures>,
            window_info: Option<&mut WindowInfo>,
            new_client: Option<&mut Option<Client>>,
            new_settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut c_int>,
        ) -> c_int {
            let page = browser.as_ref().map_or(0, |b| b.identifier());
            let url = words(target_url);
            // A window without an address is a blank page that its opener writes in.
            let fine = !is_own() && user_gesture != 0 && may_window(page) && (url.is_empty() || may_open(&url, true));
            // Without all three it would be a window of Chromium's own.
            let (Some(info), Some(to), Some(how), true) = (window_info, new_client, new_settings, fine) else {
                refuse_at(browser, "window", &url);
                return 1;
            };
            NEXT.set((None, size(page)));
            GOES.set(url);
            (*info, *to, *how) = (windowless(), Some(client(&self.proxy)), settings());
            0
        }
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser.cloned() else { return };
            let (page, Some(host)) = (browser.identifier(), browser.host()) else { return };
            let by = Some(host.opener_identifier()).filter(|by| *by != 0);
            let (ask, size) = NEXT.get();
            let tools = host.add_dev_tools_message_observer(Some(&mut Tools::new(page)));
            // Passkeys ask in a window of Chromium's own, which nobody could tell from the app's. With keys that are only played,
            // of which there are none, it shows nothing and gives nothing.
            host.send_dev_tools_message(Some(format!(r#"{{"id":{OURS},"method":"WebAuthn.enable","params":{{}}}}"#).as_bytes()));
            sites::opened(&host);
            own::opened(page);
            PAGES.with_borrow_mut(|p| p.insert(page, Open { browser, size, picture: Picture::default(), talk: Talk::new(LOOKS.load(Ordering::Relaxed)), ending: false, may_load: true, may_sign: true, may_wish: true, pressed: None, notifies: String::new(), noticed: vec![], next: String::new(), _tools: tools }));
            let url = GOES.take();
            OUT.say(page, &Said::Opened { ask: ask.filter(|_| by.is_none()), by, url: if by.is_some() { &url } else { "" } });
            if QUITTING.get() {
                host.close_browser(1);
            }
        }
        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let page = number(browser);
            // Let go of outside the borrow, as Chromium may ask something back.
            let was = PAGES.with_borrow_mut(|p| p.remove(&page));
            drop(was);
            WORLDS.with_borrow_mut(|w| w.remove(&page));
            INSPECTED.with_borrow_mut(|i| i.remove(&page));
            drop_loads(|of, _| of == page);
            wishes_over(page);
            OUT.forget(page);
            OUT.say(page, &Said::Closed);
            sites::gone(page);
            own::closed(page);
            ends();
        }
    }
}

wrap_request_handler! {
    struct Requests { proxy: Proxy }
    impl RequestHandler {
        fn auth_credentials(
            &self,
            browser: Option<&mut Browser>,
            origin_url: Option<&CefString>,
            is_proxy: c_int,
            host: Option<&CefString>,
            port: c_int,
            _realm: Option<&CefString>,
            _scheme: Option<&CefString>,
            callback: Option<&mut AuthCallback>,
        ) -> c_int {
            let Some(callback) = callback else { return 0 };
            if !signs_in(&self.proxy, is_proxy, host, port, callback) {
                // Another proxy, which there is none of, is told nothing.
                if is_proxy != 0 {
                    return 0;
                }
                let mut ask = SignIn::new(number(browser), words(origin_url), callback.clone());
                return post_task(ThreadId::UI, Some(&mut ask));
            }
            1
        }
        fn resource_request_handler(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, _request: Option<&mut Request>, is_navigation: c_int, _is_download: c_int, _request_initiator: Option<&CefString>, _disable_default_handling: Option<&mut c_int>) -> Option<ResourceRequestHandler> {
            let goes = (is_navigation != 0).then(|| frame.is_some_and(|f| f.is_main() == 0));
            if is_own() {
                return Some(own::loads(number(browser), goes == Some(false)));
            }
            sites::loads(number(browser), goes)
        }
        /// A site whose certificate isn't valid isn't opened, and nothing in a page comes from one. There is no way past it, for anyone.
        fn on_certificate_error(
            &self,
            browser: Option<&mut Browser>,
            _cert_error: Errorcode,
            request_url: Option<&CefString>,
            _ssl_info: Option<&mut Sslinfo>,
            _callback: Option<&mut Callback>,
        ) -> c_int {
            refuse_at(browser, "certificate", &words(request_url));
            0
        }
        /// The user's own certificates say who they are. Without this, Chromium would send a website the first one.
        fn on_select_client_certificate(
            &self,
            browser: Option<&mut Browser>,
            _is_proxy: c_int,
            _host: Option<&CefString>,
            _port: c_int,
            _certificates: Option<&[Option<X509Certificate>]>,
            callback: Option<&mut SelectClientCertificateCallback>,
        ) -> c_int {
            refuse(browser, "own-certificate");
            if let Some(c) = callback {
                c.select(None);
            }
            1
        }
        /// Every page and frame that is gone to, by an order, a link, a script or an answer that leads elsewhere.
        fn on_before_browse(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, request: Option<&mut Request>, _user_gesture: c_int, _is_redirect: c_int) -> c_int {
            let main = frame.is_none_or(|f| f.is_main() != 0);
            let url = request.map(|r| words(Some(&CefString::from(&r.url())))).unwrap_or_default();
            let its = main && own::may_go(browser.as_ref().map_or(0, |b| b.identifier()), &url);
            if its || may_open(&url, main) {
                if main {
                    let page = number(browser);
                    left(page);
                    PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| (o.next, o.ending) = (url, false)));
                } else {
                    let page = number(browser);
                    // Also of a page that was stopped, or an honest one would seem to have said most of it.
                    counted(page, url.len() + FRAME);
                    // Thousands of them may wait, each with a request, and would hold up the other pages for minutes.
                    if PAGES.with_borrow(|p| p.get(&page).is_some_and(|o| o.ending)) {
                        return 1;
                    }
                }
                return 0;
            }
            refuse_at(browser, if main { "address" } else { "frame" }, &url);
            1
        }
        /// A link pressed with a key held, or with the middle button. Chromium would open a window of its own.
        fn on_open_urlfrom_tab(&self, browser: Option<&mut Browser>, _frame: Option<&mut Frame>, target_url: Option<&CefString>, _target_disposition: WindowOpenDisposition, _user_gesture: c_int) -> c_int {
            refuse_at(browser, "window", &words(target_url));
            1
        }
        fn on_render_process_terminated(&self, browser: Option<&mut Browser>, _status: TerminationStatus, _error_code: c_int, _error_string: Option<&CefString>) {
            let page = number(browser);
            PAGES.with_borrow_mut(|p| {
                if let Some(o) = p.get_mut(&page) {
                    o.ending = false;
                    o.talk.ended();
                }
            });
            OUT.say(page, &Said::Crashed);
            sites::gone(page);
        }
    }
}

wrap_download_handler! {
    struct Downloads;
    impl DownloadHandler {
        fn can_download(&self, browser: Option<&mut Browser>, _url: Option<&CefString>, _request_method: Option<&CefString>) -> c_int {
            if DOWNLOADS.get().is_some() {
                return 1;
            }
            refuse(browser, "download");
            0
        }
        fn on_before_download(&self, browser: Option<&mut Browser>, download_item: Option<&mut DownloadItem>, suggested_name: Option<&CefString>, callback: Option<&mut BeforeDownloadCallback>) -> c_int {
            let page = number(browser.as_deref().cloned().as_mut());
            // One question at a time: a page that starts a pile of them gets the first.
            let more = LOADS.with_borrow(|l| l.values().any(|l| l.page == page && l.to.is_none()));
            // And no other one until somebody does something, or it would ask again after each no.
            let may = !more && PAGES.with_borrow_mut(|p| p.get_mut(&page).is_some_and(|o| std::mem::take(&mut o.may_load)));
            let folder = DOWNLOADS.get().filter(|_| may);
            let (Some(item), Some(goes), Some(folder)) = (download_item, callback, folder) else {
                refuse(browser, "download");
                // Without an answer Chromium cancels it.
                return 0;
            };
            let n = item.id();
            let held = folder.join(format!("{}-{n}.part", std::process::id()));
            let path = held.to_string_lossy().into_owned();
            // Its page may close before Chromium tells of it again, and nothing is told after that.
            let stop = NEXT_LOAD.take().filter(|(of, _)| *of == n).map(|(_, stop)| stop);
            LOADS.with_borrow_mut(|l| l.insert(n, Load { page, held, to: None, whole: false, stop }));
            let (url, name) = (words(Some(&CefString::from(&item.url()))), cut(suggested_name, TITLE));
            OUT.say(page, &Said::Download { n, url: &url, name: &name, size: item.total_bytes().max(0) });
            counted(page, url.len() + name.len());
            goes.cont(Some(&path.as_str().into()), 0);
            1
        }
        fn on_download_updated(&self, _browser: Option<&mut Browser>, download_item: Option<&mut DownloadItem>, callback: Option<&mut DownloadItemCallback>) {
            let Some(item) = download_item else { return };
            let n = item.id();
            let over = item.is_in_progress() == 0;
            let whole = item.is_complete() != 0;
            let Some((page, wanted)) = LOADS.with_borrow_mut(|l| {
                let load = l.get_mut(&n)?;
                load.stop = callback.as_deref().cloned();
                load.whole = whole;
                Some((load.page, load.to.is_some()))
            }) else {
                // One that was dropped still says that it is over, which says nothing of the next.
                if !over {
                    NEXT_LOAD.set(callback.as_deref().cloned().map(|c| (n, c)));
                }
                return;
            };
            if whole {
                finish(n);
            } else if over {
                eprintln!("NOTE download {n} is over: interrupted {} canceled {} reason {:?}, goes to {}", item.is_interrupted(), item.is_canceled(), item.interrupt_reason(), words(Some(&CefString::from(&item.full_path()))));
                LOADS.with_borrow_mut(|l| l.remove(&n));
                // One that was cut off keeps what came of it, to go on later. Nobody asks for that.
                if let Some(c) = callback {
                    c.cancel();
                }
                OUT.say(page, &Said::Downloaded { n, worked: false });
            } else if wanted {
                OUT.say(page, &Said::Downloading { n, got: item.received_bytes(), of: item.total_bytes().max(0) });
            } else if let Some(c) = callback.filter(|_| item.is_paused() == 0) {
                c.pause();
            }
        }
    }
}

wrap_dialog_handler! {
    struct Dialogs;
    impl DialogHandler {
        fn on_file_dialog(
            &self,
            browser: Option<&mut Browser>,
            _mode: FileDialogMode,
            _title: Option<&CefString>,
            _default_file_path: Option<&CefString>,
            _accept_filters: Option<&mut CefStringList>,
            _accept_extensions: Option<&mut CefStringList>,
            _accept_descriptions: Option<&mut CefStringList>,
            callback: Option<&mut FileDialogCallback>,
        ) -> c_int {
            refuse(browser, "files");
            if let Some(c) = callback {
                c.cancel();
            }
            1
        }
    }
}

wrap_permission_handler! {
    struct Permissions;
    impl PermissionHandler {
        fn on_request_media_access_permission(
            &self,
            browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            requesting_origin: Option<&CefString>,
            requested_permissions: u32,
            callback: Option<&mut MediaAccessCallback>,
        ) -> c_int {
            if let Some(c) = callback.cloned() {
                wish(browser, requesting_origin, rules::wants(true, requested_permissions), Answer::Media(c));
            }
            1
        }
        fn on_show_permission_prompt(
            &self,
            browser: Option<&mut Browser>,
            prompt_id: u64,
            requesting_origin: Option<&CefString>,
            requested_permissions: u32,
            callback: Option<&mut PermissionPromptCallback>,
        ) -> c_int {
            if let Some(c) = callback.cloned() {
                wish(browser, requesting_origin, rules::wants(false, requested_permissions), Answer::Prompt(c, prompt_id));
            }
            1
        }
        /// Chromium took it back by itself.
        fn on_dismiss_permission_prompt(&self, _browser: Option<&mut Browser>, prompt_id: u64, _result: PermissionRequestResult) {
            WISHES.with_borrow_mut(|w| w.retain(|_, w| !matches!(w.answer, Answer::Prompt(_, id) if id == prompt_id)));
        }
    }
}

wrap_client! {
    struct Page { proxy: Proxy }
    impl Client {
        fn render_handler(&self) -> Option<RenderHandler> {
            Some(Render::new())
        }
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(Display::new())
        }
        fn load_handler(&self) -> Option<LoadHandler> {
            Some(Loads::new())
        }
        fn find_handler(&self) -> Option<FindHandler> {
            Some(Finds::new())
        }
        fn jsdialog_handler(&self) -> Option<JsdialogHandler> {
            Some(Boxes::new())
        }
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(Life::new(self.proxy.clone()))
        }
        fn request_handler(&self) -> Option<RequestHandler> {
            Some(Requests::new(self.proxy.clone()))
        }
        fn download_handler(&self) -> Option<DownloadHandler> {
            Some(Downloads::new())
        }
        fn dialog_handler(&self) -> Option<DialogHandler> {
            Some(Dialogs::new())
        }
        fn permission_handler(&self) -> Option<PermissionHandler> {
            Some(Permissions::new())
        }
        fn on_process_message_received(&self, browser: Option<&mut Browser>, frame: Option<&mut Frame>, _source: ProcessId, message: Option<&mut ProcessMessage>) -> c_int {
            if is_own() {
                if let (Some(b), Some(f)) = (browser, frame) {
                    own::heard(b, f, message);
                }
            } else if let (Some(b), Some(f), Some(line)) = (browser, frame, inside::line(message, inside::ASKS)) {
                asked(b.clone(), f, &line);
            }
            1
        }
    }
}
