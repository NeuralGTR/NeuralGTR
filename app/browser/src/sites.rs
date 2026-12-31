//! What websites keep in localStorage and IndexedDB, for the app to keep beyond the engine. As with cookies (`keep.rs`), it is in
//! memory here and nothing of it is written to the disk: the app seals it, one file for each site.
//!
//! **Reading** happens in the page that is open, in a world of our own beside the site's scripts, as browsers do it for their
//! extensions: the site has no way to find it. Chromium's developer tools carry the answer, which no page can reach, and it counts
//! only for the question that was asked, for the page that was there then. What came is unknown input all the same.
//!
//! **After the last page** of a site went elsewhere, crashed or was closed before it could be read, an empty page of ours at the site's
//! address reads it, as all of it is still in memory. So nobody waits, and a page that hangs keeps nobody. The site's service worker isn't
//! asked for that page, though it can count it if it still runs, and it goes at once when the site is opened again.
//!
//! **Putting back** happens before anything of the site is there. The first load of a page or a frame of a site waits, for two seconds
//! at most, until the app has said what it has. An empty page of ours at the site's address then puts it in, for which it waits a little
//! longer: its one answer comes from here and nothing goes to the network. When that comes to nothing, the site is left alone for as
//! long as the engine runs: neither is anything put in later, nor is what the app has replaced by the empty state.
use crate::{
    engine::{self, OUT},
    hold, keep,
    out::Said,
    rules,
};
use cef::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    ffi::c_int,
    hash::{DefaultHasher, Hash, Hasher},
    time::{Duration, Instant},
};

/// A site's data as text. The app has the same limit (`kept_sites.rs`).
const MOST: usize = 10 << 20;
/// So long a page's database is read at most, as the site can't write to it meanwhile.
const READS_MS: u32 = 500;
/// So long the first page of a site waits for the app to say what it has, and as long for the clearing of what couldn't be put in.
const WAITS_MS: i64 = 2000;
/// And so much longer until that is in. Only a slow computer needs it: a new process, which took over two seconds on one of CI's. Without
/// what the app has, the user would be signed out there until the engine starts again.
const PUTS_MS: i64 = 6000;
/// So long after a change it is read, as one is seldom alone.
const SOON: Duration = Duration::from_millis(200);
/// So long nothing is read after that, or so many times as long as it took. What took longer than `READS_MS` waited for the page, and doesn't count.
const REST: Duration = Duration::from_secs(1);
const TIMES: u32 = 20;
/// And so many letters of it a millisecond: a site that writes all the time would have the app write all of it again and again.
const A_MS: usize = 100;
/// A page that takes longer to read isn't read again without a reason when it is left.
const SLOW: Duration = Duration::from_millis(100);
/// Nobody waits longer for an answer.
const LOST: Duration = Duration::from_secs(5);
/// So long after the app couldn't write something down it is told again.
const TRIES: Duration = Duration::from_secs(10);
/// The same where nobody is at the site who would wait for it.
const ALONE_MS: u32 = 2000;
/// So long a page that is closed waits, until what changed in it is read, and an engine that ends for all that is still to be read.
const LAST_MS: i64 = 700;
/// So many of our own pages are there at a time, as each is a process.
const AT_ONCE: usize = 4;
/// More sites than anybody opens. What the others keep isn't kept. Frames get half of them, as a page may have any number.
const MANY: usize = 2000;
/// The numbers of our questions to the developer tools begin after the engine's own one.
const FIRST: u64 = rules::OURS + 1;
const WORLD: &str = "ngtr-sites";
const EMPTY: &str = "about:blank";

/// All that a site keeps, as `take.js` writes it.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Kept {
    local: Vec<(Value, Value)>,
    databases: Vec<Database>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Database {
    name: String,
    version: u64,
    stores: Vec<Store>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Store {
    name: String,
    path: Value,
    auto: bool,
    indexes: Vec<Index>,
    rows: Vec<(Value, Value)>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Index {
    name: String,
    path: Value,
    unique: bool,
    multi: bool,
}
impl Kept {
    /// None when it isn't what `take.js` writes. How deep it goes is limited by the reader itself.
    fn read(text: &str) -> Option<Kept> {
        (text.len() <= MOST).then(|| serde_json::from_str(text).ok()).flatten()
    }
    fn is_empty(&self) -> bool {
        self.local.is_empty() && self.databases.is_empty()
    }
}

enum State {
    /// The app was asked what it has. That may wait here for its turn.
    Asked(Option<Kept>),
    /// Our own page puts it in.
    Putting,
    /// What the app had is in, or it had nothing. From now on the app is told what changes.
    Open,
    /// It was too late, or it couldn't be put in.
    Shut,
}
struct Site {
    state: State,
    /// Loads that wait for the state.
    waits: Vec<Callback>,
    /// Something changed that hasn't been read.
    changed: bool,
    /// So has something that was taken away, and what is being read may still have it.
    less: bool,
    /// It is to be read soon.
    planned: bool,
    /// Nobody is there any more, and what they left hasn't been read.
    left: Option<Left>,
    /// Not before then.
    rest: Instant,
    /// Reading it took more than a moment.
    slow: bool,
    /// What the app has of it.
    told: Told,
}
#[derive(Clone, Copy, PartialEq)]
enum Left {
    /// A page may write until it has really gone.
    Just,
    Due,
}
#[derive(Clone, Copy, PartialEq)]
enum Told {
    Nothing,
    /// Its databases, as they were, without its localStorage.
    Databases,
    All(u64),
}
/// What is known of a change.
#[derive(Clone, Copy, PartialEq)]
enum What {
    /// Of a database Chromium doesn't say what.
    Any,
    /// It took something out of localStorage.
    Less,
    /// Its server had all of it cleared.
    Cleared,
}

#[derive(Clone, Copy)]
enum Step {
    /// The site's service worker isn't asked for our page.
    Past,
    /// Which frame is the page itself.
    Frame,
    World,
    /// Our script has run.
    Ran,
    /// What it left is gone, when it couldn't put all of it in.
    Cleared,
}
struct Read {
    page: i32,
    /// Which of the page's documents it is for.
    document: u32,
    site: String,
    step: Step,
    since: Instant,
}

/// Our own page at a site.
struct Own {
    site: String,
    does: Does,
    /// The question that it waits for.
    asked: Option<(u64, Step)>,
    browser: Browser,
    /// Its developer tools are heard as long as this is kept.
    _tools: Option<Registration>,
}
enum Does {
    /// It puts in what the app had.
    Put { all: Option<Kept>, hash: u64, then: State },
    /// It reads what was left there. `at`: it is at the site by now.
    Take { at: bool },
}

/// A page that is closed once it was read a last time.
struct Last {
    n: u64,
    page: i32,
    again: bool,
}

thread_local! {
    static SITES: RefCell<BTreeMap<String, Site>> = const { RefCell::new(BTreeMap::new()) };
    static READS: RefCell<BTreeMap<u64, Read>> = const { RefCell::new(BTreeMap::new()) };
    static OWN: RefCell<BTreeMap<i32, Own>> = const { RefCell::new(BTreeMap::new()) };
    /// Whose page is being made, and what it puts in.
    static NEXT: RefCell<Option<(String, Option<Kept>)>> = const { RefCell::new(None) };
    /// How many documents each page has had, and the site of the one that is there.
    static DOCUMENTS: RefCell<BTreeMap<i32, (u32, String)>> = const { RefCell::new(BTreeMap::new()) };
    static LASTS: RefCell<Vec<Last>> = const { RefCell::new(Vec::new()) };
    static COUNT: Cell<u64> = const { Cell::new(FIRST) };
    /// The engine ends, and waits for no more reads.
    static ENOUGH: Cell<bool> = const { Cell::new(false) };
}

/// Whether the app keeps what websites store. Any thread may ask.
fn on() -> bool {
    engine::SITES.get().is_some_and(|on| *on)
}
fn next() -> u64 {
    COUNT.replace(COUNT.get() + 1)
}
fn send(host: &BrowserHost, id: u64, method: &str, params: &Value) {
    let message = json!({ "id": id, "method": method, "params": params });
    host.send_dev_tools_message(Some(message.to_string().as_bytes()));
}
/// What Chromium calls the storage of a site's own pages. In another site's frame it is another one.
fn key(site: &str) -> String {
    format!("{site}/")
}
fn on_the_web(site: &str) -> bool {
    site.starts_with("https://") || site.starts_with("http://")
}
fn with<T>(site: &str, does: impl FnOnce(&mut Site) -> T) -> Option<T> {
    SITES.with_borrow_mut(|s| s.get_mut(site).map(does))
}
fn hash(all: &Kept) -> u64 {
    let mut hash = DefaultHasher::new();
    serde_json::to_string(all).unwrap_or_default().hash(&mut hash);
    hash.finish()
}

/// A page is there. From now on Chromium says when its site's storage changes.
pub fn opened(host: &BrowserHost) {
    if on() {
        send(host, rules::OURS, "DOMStorage.enable", &json!({}));
    }
}

/// Another document is in the page. No answer for the one before counts any more.
pub fn arrived(page: i32) {
    if !on() {
        return;
    }
    let site = engine::site_of(page);
    let before = DOCUMENTS.with_borrow_mut(|d| {
        let its = d.entry(page).or_default();
        its.0 += 1;
        std::mem::replace(&mut its.1, site.clone())
    });
    dropped(page);
    if before != site {
        left(&before);
    }
    opens(&site);
    if on_the_web(&site)
        && let Some(host) = engine::host(page)
    {
        let its = json!({ "storageKey": key(&site) });
        send(&host, rules::OURS, "Storage.trackIndexedDBForStorageKey", &its);
    }
}

/// The page is closed, or its process has ended. `read`: it was read a last time, unless something says that it wasn't.
pub fn gone(page: i32, read: bool) {
    if !on() {
        return;
    }
    let was = DOCUMENTS.with_borrow_mut(|d| d.remove(&page));
    dropped(page);
    if let Some((_, site)) = was
        && (!read || with(&site, |s| s.changed) == Some(true))
    {
        left(&site);
    }
}

/// Nothing is read from what was in the page any more. What the app has stays, though something may have changed since: it may be the
/// user's work.
fn dropped(page: i32) {
    let reads: Vec<Read> = READS.with_borrow_mut(|r| r.extract_if(.., |_, r| r.page == page).map(|(_, r)| r).collect());
    for read in reads {
        with(&read.site, |s| s.changed = true);
    }
    go_on(|l| l.page == page);
}

/// A page isn't at the site any more. When it was the last one, we look ourselves. What it did just before may not have been said, so
/// that doesn't depend on a change.
fn left(site: &str) {
    if ENOUGH.get() {
        return;
    }
    let new = with(site, |s| matches!(s.state, State::Open) && s.left.replace(Left::Just).is_none());
    if new == Some(true) {
        let wait = if engine::quits() { Duration::ZERO } else { SOON };
        post_delayed_task(ThreadId::UI, Some(&mut After::new(site.to_owned())), wait.as_millis() as i64);
    }
}
wrap_task! {
    struct After { site: String }
    impl Task {
        fn execute(&self) {
            // It was opened again, or the engine ends and it is being read.
            if with(&self.site, |s| s.left == Some(Left::Just)) != Some(true) {
                return;
            }
            // Nobody answers now, also those that are there.
            if hold::holds() && !engine::quits() {
                post_delayed_task(ThreadId::UI, Some(&mut After::new(self.site.clone())), SOON.as_millis() as i64);
                return;
            }
            let there = reader(&self.site).is_some();
            with(&self.site, |s| s.left = (!there).then_some(Left::Due));
            if there {
                changed(&self.site, What::Any);
            } else {
                more();
            }
        }
    }
}
/// The site is opened, and nobody of ours may be in its way. A change that wasn't read is read there.
fn opens(site: &str) {
    let ours = OWN.with_borrow_mut(|o| {
        let (page, its) = o.iter_mut().find(|(_, o)| o.site == site && matches!(o.does, Does::Take { .. }))?;
        // What it still says is older than what the site does now.
        its.asked = None;
        Some(*page)
    });
    if with(site, |s| s.left.take()).flatten().is_none() && ours.is_none() {
        return;
    }
    if let Some(page) = ours {
        post_task(ThreadId::UI, Some(&mut Close::new(page)));
    }
    changed(site, What::Any);
}

/// All of the page is there. What its first scripts did may have come before Chromium was asked to say it.
pub fn loaded(page: i32) {
    if on() {
        changed(&engine::site_of(page), What::Any);
    }
}

/// What the developer tools of a page say. True when it was for here.
pub fn heard(page: i32, message: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct News {
        params: Its,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Its {
        storage_key: Option<String>,
        storage_id: Option<Id>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Id {
        storage_key: Option<String>,
        is_local_storage: bool,
    }
    if !on() {
        return false;
    }
    if let Some(id) = ours(message) {
        answered(id, message);
        return true;
    }
    let Some(name) = message.strip_prefix(b"{\"method\":\"") else {
        return false;
    };
    if !name.starts_with(b"DOMStorage.") && !name.starts_with(b"Storage.") {
        return false;
    }
    engine::counted(page, message.len());
    let Ok(News { params }) = serde_json::from_slice(message) else {
        return true;
    };
    let (its, what) = match params.storage_id {
        Some(id) if !id.is_local_storage => return true,
        Some(id) if name.starts_with(b"DOMStorage.domStorageItemRemoved") || name.starts_with(b"DOMStorage.domStorageItemsCleared") => {
            (id.storage_key, What::Less)
        }
        Some(id) => (id.storage_key, What::Any),
        None => (params.storage_key, What::Any),
    };
    // Of the page itself, and not of another site inside it.
    let site = engine::site_of(page);
    if its.is_some_and(|its| its == key(&site)) {
        changed(&site, what);
    }
    true
}
/// The number of an answer to a question from here.
fn ours(message: &[u8]) -> Option<u64> {
    let digits = message.strip_prefix(b"{\"id\":")?.split(|b| !b.is_ascii_digit()).next()?;
    str::from_utf8(digits).ok()?.parse().ok().filter(|id| *id >= FIRST)
}

/// The app has nothing of the site any more, or only its `databases`.
fn forget(site: &str, databases: bool) {
    let left = if databases { Told::Databases } else { Told::Nothing };
    let new = with(site, |s| {
        s.less = false;
        matches!(s.state, State::Open) && s.told != Told::Nothing && std::mem::replace(&mut s.told, left) != left
    });
    if new == Some(true) {
        OUT.say(
            0,
            &if databases {
                Said::SiteLess { site }
            } else {
                Said::Site { site, all: None }
            },
        );
    }
}

/// The site's storage isn't what the app has any more. What a site takes away has to be gone at once, as it may be how it signs
/// somebody out: the app forgets the site's localStorage then, until what is left has been read. Any other change, and a read that fails,
/// takes nothing from what the app has.
fn changed(site: &str, what: What) {
    let Some((wait, new)) = with(site, |s| {
        if !matches!(s.state, State::Open) {
            return None;
        }
        s.changed = true;
        s.less |= what != What::Any;
        Some((
            s.rest.saturating_duration_since(Instant::now()).max(SOON),
            !std::mem::replace(&mut s.planned, true),
        ))
    })
    .flatten() else {
        return;
    };
    if what != What::Any {
        // It is read all the same.
        forget(site, what == What::Less);
        with(site, |s| s.less = true);
    }
    if new {
        post_delayed_task(ThreadId::UI, Some(&mut Soon::new(site.to_owned())), wait.as_millis() as i64);
    }
}
wrap_task! {
    struct Soon { site: String }
    impl Task {
        fn execute(&self) {
            let changed = with(&self.site, |s| (s.planned = false, s.changed).1) == Some(true);
            if changed && hold::holds() {
                self::changed(&self.site, What::Any);
            } else if changed {
                match reader(&self.site) {
                    Some(page) => read(page),
                    None => left(&self.site),
                }
            }
        }
    }
}

/// A page of the site that can be asked: one that isn't held and hasn't been stopped.
fn reader(site: &str) -> Option<i32> {
    engine::pages().into_iter().find(|p| engine::site_of(*p) == site && answers(*p))
}
fn answers(page: i32) -> bool {
    !hold::holds() && engine::goes_on(page) && DOCUMENTS.with_borrow(|d| d.contains_key(&page))
}

/// Reads what the page's site keeps.
fn read(page: i32) {
    let site = engine::site_of(page);
    // One that hangs gives no answer, and another of the same site may.
    READS.with_borrow_mut(|r| r.retain(|_, r| r.site != site || r.since.elapsed() <= LOST));
    if READS.with_borrow(|r| r.values().any(|r| r.site == site)) {
        return;
    }
    let document = DOCUMENTS.with_borrow(|d| d.get(&page).map_or(0, |d| d.0));
    // What changes from here on is read again.
    with(&site, |s| (s.less, s.changed) = (false, false));
    let (step, since) = (Step::Frame, Instant::now());
    ask(
        Read {
            page,
            document,
            site,
            step,
            since,
        },
        "Page.getFrameTree",
        &json!({}),
    );
}
fn ask(read: Read, method: &str, params: &Value) {
    let Some(host) = engine::host(read.page) else { return };
    let id = next();
    // Chromium may answer at once.
    READS.with_borrow_mut(|r| r.insert(id, read));
    send(&host, id, method, params);
}
/// The page's own frame, when it is at the site.
fn frame_of<'a>(result: &'a Value, site: &str) -> Option<&'a str> {
    let its = &result["frameTree"]["frame"];
    its["id"].as_str().filter(|_| its["securityOrigin"] == site)
}
fn world(frame: &str) -> Value {
    json!({ "frameId": frame, "worldName": WORLD })
}
fn script(world: &Value, text: &str, arguments: &Value) -> Value {
    json!({ "functionDeclaration": text, "executionContextId": world, "awaitPromise": true, "returnByValue": true, "arguments": arguments })
}

fn answered(id: u64, message: &[u8]) {
    #[derive(Deserialize)]
    struct Answer {
        #[serde(default)]
        result: Value,
    }
    // Only what was asked, and once.
    let Some(mut read) = READS.with_borrow_mut(|r| r.remove(&id)) else {
        return;
    };
    let result = serde_json::from_slice::<Answer>(message).map(|a| a.result).unwrap_or_default();
    let (page, site) = (read.page, read.site.clone());
    // The page may be another one by now, and what was in it has been dropped.
    let same = DOCUMENTS.with_borrow(|d| d.get(&page).map_or(0, |d| d.0)) == read.document;
    if !same || engine::site_of(page) != site {
        return;
    }
    let step = read.step;
    match step {
        Step::Frame => {
            if let Some(frame) = frame_of(&result, &site) {
                read.step = Step::World;
                return ask(read, "Page.createIsolatedWorld", &world(frame));
            }
        }
        Step::World => {
            let its = &result["executionContextId"];
            if its.is_i64() {
                (read.step, read.since) = (Step::Ran, Instant::now());
                let limits = json!([{ "value": MOST }, { "value": READS_MS }]);
                return ask(read, "Runtime.callFunctionOn", &script(its, include_str!("take.js"), &limits));
            }
        }
        Step::Past | Step::Ran | Step::Cleared => {}
    }
    let text = result["result"]["value"].as_str().filter(|_| matches!(step, Step::Ran));
    let took = read.since.elapsed();
    let busy = took.min(Duration::from_millis(READS_MS.into()));
    with(&site, |s| {
        let writes = Duration::from_millis((text.map_or(0, str::len) / A_MS) as u64);
        (s.rest, s.slow) = (Instant::now() + (busy * TIMES).max(REST).max(writes), took > SLOW);
    });
    match text {
        // A page of the site that has no storage, as a server may say of one. Another one may still be asked.
        Some("none") => blind(&read),
        None if matches!(step, Step::Frame) => blind(&read),
        None | Some("busy") => changed(&site, What::Any),
        Some(text) => came(&site, text),
    }
    last_again(page, &site);
    if with(&site, |s| s.changed && !s.planned) == Some(true) {
        changed(&site, What::Any);
    }
}

fn blind(read: &Read) {
    DOCUMENTS.with_borrow_mut(|d| d.remove(&read.page));
    changed(&read.site, What::Any);
}

/// What a site has now, as `take.js` wrote it.
fn came(site: &str, text: &str) {
    // Something was taken away since, and this may still have it.
    if with(site, |s| s.less) != Some(true) {
        // Too much of it, or nothing that can be read: it isn't kept, and what the app has is older.
        tell(site, Kept::read(text).filter(|k| !k.is_empty()));
    }
}

fn tell(site: &str, all: Option<Kept>) {
    let Some(all) = all else { return forget(site, false) };
    let its = Told::All(hash(&all));
    let new = with(site, |s| {
        matches!(s.state, State::Open) && std::mem::replace(&mut s.told, its) != its
    });
    if new == Some(true) {
        OUT.say(0, &Said::Site { site, all: Some(&all) });
    }
}

/// The app couldn't write it down, and is told again after a while, as the disk may have room then.
pub fn again(site: &str) {
    with(site, |s| (s.told, s.rest) = (Told::Nothing, Instant::now() + TRIES));
    changed(site, What::Any);
}

/// Closes a page, once what changed in it has been read. What changed just now may not have been said yet, so it is read in any case,
/// except where that takes long.
pub fn close(page: i32) {
    let reads = READS.with_borrow(|r| r.values().any(|r| r.page == page));
    let first = |s: &mut Site| matches!(s.state, State::Open) && (s.changed || reads || !s.slow);
    if on() && answers(page) && with(&engine::site_of(page), first) == Some(true) {
        let n = next();
        LASTS.with_borrow_mut(|l| l.push(Last { n, page, again: true }));
        post_delayed_task(ThreadId::UI, Some(&mut Enough::new(n)), LAST_MS);
        read(page);
    } else if let Some(host) = engine::host(page) {
        host.close_browser(1);
    }
}
/// It was read. When something changed meanwhile, that is read too, and then no more.
fn last_again(page: i32, site: &str) {
    let changed = with(site, |s| s.changed) == Some(true);
    let again = LASTS.with_borrow_mut(|l| l.iter_mut().filter(|l| l.page == page).any(|l| std::mem::take(&mut l.again)));
    if changed && again {
        read(page);
    } else {
        go_on(|l| l.page == page);
    }
}
wrap_task! {
    struct Enough { n: u64 }
    impl Task {
        fn execute(&self) {
            go_on(|l| l.n == self.n);
        }
    }
}
fn go_on(which: impl Fn(&Last) -> bool) {
    let all: Vec<Last> = LASTS.with_borrow_mut(|l| l.extract_if(.., |l| which(l)).collect());
    for last in all {
        // Not from in here: Chromium may still be going through those that hear an answer.
        post_task(ThreadId::UI, Some(&mut Close::new(last.page)));
    }
}
wrap_task! {
    struct Close { page: i32 }
    impl Task {
        fn execute(&self) {
            let ours = OWN.with_borrow(|o| o.get(&self.page).map(|o| o.browser.clone()));
            if let Some(host) = ours.map_or_else(|| engine::host(self.page), |b| b.host()) {
                host.close_browser(1);
            }
        }
    }
}

/// What the engine asks before it loads something for a page, and hears after. Chromium does so on a thread of its own.
pub fn loads(page: i32, frame: Option<bool>) -> Option<ResourceRequestHandler> {
    on().then(|| Loads::new(page, frame))
}
// `frame`: whether it is for a frame in the page, or for the page itself. None: something else.
wrap_resource_request_handler! {
    struct Loads { page: i32, frame: Option<bool> }
    impl ResourceRequestHandler {
        fn on_before_resource_load(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, callback: Option<&mut Callback>) -> ReturnValue {
            let (Some(frame), Some(callback)) = (self.frame, callback) else { return ReturnValue::CONTINUE };
            let site = asked_for(request);
            if !on_the_web(&site) {
                return ReturnValue::CONTINUE;
            }
            // The sites are known on the main thread.
            if post_task(ThreadId::UI, Some(&mut Held::new(self.page, frame, site, callback.clone()))) == 0 {
                return ReturnValue::CANCEL;
            }
            ReturnValue::CONTINUE_ASYNC
        }
        fn on_resource_redirect(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, response: Option<&mut Response>, _new_url: Option<&mut CefString>) {
            cleared(request, response);
        }
        fn on_resource_response(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, response: Option<&mut Response>) -> c_int {
            cleared(request, response);
            0
        }
    }
}
fn asked_for(request: Option<&mut Request>) -> String {
    rules::site(&request.map(|r| CefString::from(&r.url()).to_string()).unwrap_or_default())
}
/// A server may have the site's storage emptied, as it does when somebody signs out there. Chromium tells nobody that it did.
fn cleared(request: Option<&mut Request>, response: Option<&mut Response>) {
    let its = response.map(|r| CefString::from(&r.header_by_name(Some(&"Clear-Site-Data".into()))).to_string());
    if its.is_some_and(|its| its.contains("\"storage\"") || its.contains("\"*\"")) {
        post_task(ThreadId::UI, Some(&mut Cleared::new(asked_for(request))));
    }
}
wrap_task! {
    struct Cleared { site: String }
    impl Task {
        fn execute(&self) {
            changed(&self.site, What::Cleared);
        }
    }
}
wrap_task! {
    struct Held { page: i32, frame: bool, site: String, load: Callback }
    impl Task {
        fn execute(&self) {
            // Another site's frame has a storage of its own there, which isn't kept.
            if self.frame {
                if rules::related(&engine::site_of(self.page), &self.site) {
                    begin(self.load.clone(), &self.site, true);
                } else {
                    self.load.cont();
                }
            } else {
                begin(self.load.clone(), &self.site, false);
            }
        }
    }
}

/// Lets a load go on as soon as its site has what the app kept.
fn begin(load: Callback, site: &str, frame: bool) {
    opens(site);
    let mut load = Some(load);
    let new = SITES.with_borrow_mut(|s| {
        if let Some(its) = s.get_mut(site) {
            if matches!(its.state, State::Asked(_) | State::Putting) {
                its.waits.extend(load.take());
            }
            return false;
        }
        let new = s.len() < if frame { MANY / 2 } else { MANY };
        if new {
            let its = Site {
                state: State::Asked(None),
                waits: load.take().into_iter().collect(),
                changed: false,
                less: false,
                planned: false,
                left: None,
                rest: Instant::now(),
                slow: false,
                told: Told::Nothing,
            };
            s.insert(site.to_owned(), its);
        }
        new
    });
    if new {
        OUT.say(0, &Said::SiteWanted { site });
        post_delayed_task(ThreadId::UI, Some(&mut Late::new(site.to_owned(), false)), WAITS_MS);
    }
    if let Some(load) = load {
        load.cont();
    }
}

/// What the app has of a site that was asked for. `shut`: it has something and can't open it.
pub fn given(site: &str, all: Option<Value>, shut: bool) {
    let waits = with(site, |s| matches!(s.state, State::Asked(None)));
    if waits != Some(true) {
        return;
    }
    match all.map(serde_json::from_value::<Kept>) {
        _ if shut => settle(site, State::Shut),
        Some(Err(_)) => settle(site, State::Shut),
        Some(Ok(all)) if !all.is_empty() => {
            with(site, |s| s.state = State::Asked(Some(all)));
            more();
        }
        _ => settle(site, State::Open),
    }
}

fn settle(site: &str, state: State) {
    let waits = with(site, |s| {
        s.state = state;
        std::mem::take(&mut s.waits)
    });
    for load in waits.unwrap_or_default() {
        load.cont();
    }
}
wrap_task! {
    struct Late { site: String, last: bool }
    impl Task {
        fn execute(&self) {
            if !self.last && with(&self.site, |s| matches!(s.state, State::Asked(Some(_)) | State::Putting)) == Some(true) {
                post_delayed_task(ThreadId::UI, Some(&mut Late::new(self.site.clone(), true)), PUTS_MS);
                return;
            }
            match with(&self.site, |s| matches!(s.state, State::Putting)) {
                Some(true) => {
                    let page = OWN.with_borrow(|o| o.iter().find(|(_, o)| o.site == self.site).map(|(page, _)| *page));
                    match page {
                        Some(page) => put(page, false),
                        None => settle(&self.site, State::Shut),
                    }
                }
                Some(false) if with(&self.site, |s| matches!(s.state, State::Asked(_))) == Some(true) => settle(&self.site, State::Shut),
                _ => {}
            }
        }
    }
}

/// Opens our own pages for those that wait, as many as may be there. A site that somebody opens comes before one that was left.
fn more() {
    while OWN.with_borrow(BTreeMap::len) < AT_ONCE {
        let next = SITES.with_borrow_mut(|s| {
            let put = s.iter_mut().filter(|_| !engine::quits()).find_map(|(site, s)| match &mut s.state {
                State::Asked(all @ Some(_)) => {
                    let all = all.take()?;
                    s.state = State::Putting;
                    Some((site.clone(), Some(all)))
                }
                _ => None,
            });
            put.or_else(|| {
                let (site, s) = s.iter_mut().find(|(_, s)| s.left == Some(Left::Due))?;
                (s.left, s.less, s.changed) = (None, false, false);
                Some((site.clone(), None))
            })
        });
        let Some((site, all)) = next else { return };
        // One that reads tells its site's worker nothing, and for that it has to be there before it goes to the site.
        let (puts, url) = (all.is_some(), key(&site));
        let first = if puts { url.as_str() } else { EMPTY };
        NEXT.set(Some((site.clone(), all)));
        let made = engine::memory().and_then(|mut memory| {
            browser_host_create_browser_sync(
                Some(&engine::windowless()),
                Some(&mut Ours::new(url.clone())),
                Some(&first.into()),
                Some(&BrowserSettings::default()),
                None,
                Some(&mut memory),
            )
        });
        match made {
            Some(page) if !puts => {
                post_delayed_task(ThreadId::UI, Some(&mut Close::new(page.identifier())), PUTS_MS);
            }
            Some(_) => {}
            None => {
                NEXT.take();
                if puts {
                    settle(&site, State::Shut);
                }
            }
        }
    }
}

/// The data is in our own page's site, or it isn't. Then there must be nothing of it, or the site would find a part.
fn put(page: i32, worked: bool) {
    let site = OWN.with_borrow_mut(|o| {
        let o = o.get_mut(&page)?;
        o.asked = None;
        let Does::Put { then, .. } = &mut o.does else { return None };
        *then = if worked { State::Open } else { State::Shut };
        Some(o.site.clone())
    });
    let Some(site) = site.filter(|_| !worked) else {
        post_task(ThreadId::UI, Some(&mut Close::new(page)));
        return;
    };
    // The site waits until this page is closed, and it is closed once all is cleared.
    let what = json!({ "storageKey": key(&site), "storageTypes": "local_storage,indexeddb" });
    put_next(page, Step::Cleared, "Storage.clearDataForStorageKey", &what);
    post_delayed_task(ThreadId::UI, Some(&mut Close::new(page)), WAITS_MS);
}
fn put_next(page: i32, step: Step, method: &str, params: &Value) {
    let id = next();
    let host = OWN.with_borrow_mut(|o| {
        let o = o.get_mut(&page)?;
        o.asked = Some((id, step));
        o.browser.host()
    });
    if let Some(host) = host {
        send(&host, id, method, params);
    }
}
fn put_answered(page: i32, message: &[u8]) {
    let id = ours(message);
    let step = OWN.with_borrow_mut(|o| {
        let o = o.get_mut(&page)?;
        let (_, step) = o.asked.take_if(|(asked, _)| Some(*asked) == id)?;
        Some((step, o.site.clone()))
    });
    let Some((step, site)) = step else { return };
    let message: Value = serde_json::from_slice(message).unwrap_or_default();
    let result = &message["result"];
    match step {
        Step::Past if message["error"].is_null() => {
            let frame = OWN.with_borrow_mut(|o| {
                let o = o.get_mut(&page)?;
                o.does = Does::Take { at: true };
                o.browser.main_frame()
            });
            if let Some(frame) = frame {
                frame.load_url(Some(&key(&site).as_str().into()));
            }
        }
        Step::Past => put(page, false),
        Step::Frame => match frame_of(result, &site) {
            Some(frame) => put_next(page, Step::World, "Page.createIsolatedWorld", &world(frame)),
            None => put(page, false),
        },
        Step::World => {
            let its = &result["executionContextId"];
            let how = OWN.with_borrow_mut(|o| match &mut o.get_mut(&page)?.does {
                Does::Put { all, .. } => Some(script(its, include_str!("put.js"), &json!([{ "value": all.take()? }]))),
                Does::Take { .. } => Some(script(
                    its,
                    include_str!("take.js"),
                    &json!([{ "value": MOST }, { "value": ALONE_MS }]),
                )),
            });
            match how.filter(|_| its.is_i64()) {
                Some(how) => put_next(page, Step::Ran, "Runtime.callFunctionOn", &how),
                None => put(page, false),
            }
        }
        Step::Ran => {
            let its = result["result"]["value"].as_str().unwrap_or_default();
            let takes = OWN.with_borrow(|o| o.get(&page).is_some_and(|o| matches!(o.does, Does::Take { .. })));
            // One that couldn't be read leaves what the app has.
            if takes && !["", "busy", "none"].contains(&its) {
                came(&site, its);
            }
            put(page, its == "in");
        }
        Step::Cleared => {
            post_task(ThreadId::UI, Some(&mut Close::new(page)));
        }
    }
}

/// The engine ends, and so do our own pages. What was left just now is still read, but nobody waits long for it.
pub fn quit() {
    let puts = |o: &Own| matches!(o.does, Does::Put { .. });
    for page in OWN.with_borrow(|o| o.iter().filter(|(_, o)| puts(o)).map(|(page, _)| *page).collect::<Vec<_>>()) {
        put(page, false);
    }
    SITES.with_borrow_mut(|s| s.values_mut().for_each(|s| s.left = s.left.and(Some(Left::Due))));
    more();
    post_delayed_task(ThreadId::UI, Some(&mut Over::new()), LAST_MS);
}
wrap_task! {
    struct Over;
    impl Task {
        fn execute(&self) {
            ENOUGH.set(true);
            SITES.with_borrow_mut(|s| s.values_mut().for_each(|s| s.left = None));
            for page in OWN.with_borrow(|o| o.keys().copied().collect::<Vec<_>>()) {
                Close::new(page).execute();
            }
            engine::ends();
        }
    }
}
/// Whether none of them is there, nor will be.
pub fn idle() -> bool {
    OWN.with_borrow(BTreeMap::is_empty) && !SITES.with_borrow(|s| s.values().any(|s| s.left.is_some()))
}

// Our own page. It is empty, it may load nothing and go nowhere, and all it asks for is answered here.
wrap_client! {
    struct Ours { url: String }
    impl Client {
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(Life::new())
        }
        fn render_handler(&self) -> Option<RenderHandler> {
            Some(keep::unseen())
        }
        fn load_handler(&self) -> Option<LoadHandler> {
            Some(There::new())
        }
        fn request_handler(&self) -> Option<RequestHandler> {
            Some(Requests::new(self.url.clone()))
        }
    }
}
wrap_life_span_handler! {
    struct Life;
    impl LifeSpanHandler {
        fn on_before_popup(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: c_int,
            _target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: WindowOpenDisposition,
            _user_gesture: c_int,
            _popup_features: Option<&PopupFeatures>,
            _window_info: Option<&mut WindowInfo>,
            _client: Option<&mut Option<Client>>,
            _settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut c_int>,
        ) -> c_int {
            1
        }
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let (Some(browser), Some((site, all))) = (browser.cloned(), NEXT.take()) else { return };
            let page = browser.identifier();
            let tools = browser.host().and_then(|host| {
                host.was_hidden(1);
                host.add_dev_tools_message_observer(Some(&mut Tools::new(page)))
            });
            let does = match all {
                Some(all) => Does::Put { hash: hash(&all), all: Some(all), then: State::Shut },
                None => Does::Take { at: false },
            };
            OWN.with_borrow_mut(|o| o.insert(page, Own { site, does, asked: None, browser, _tools: tools }));
        }
        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let page = browser.map_or(0, |b| b.identifier());
            // Let go of outside the borrow, as Chromium may ask something back.
            let was = OWN.with_borrow_mut(|o| o.remove(&page));
            if let Some(Own { site, does: Does::Put { hash, then, .. }, .. }) = was {
                if matches!(then, State::Open) {
                    with(&site, |s| s.told = Told::All(hash));
                }
                settle(&site, then);
            }
            more();
            engine::ends();
        }
    }
}
wrap_load_handler! {
    struct There;
    impl LoadHandler {
        fn on_load_end(&self, browser: Option<&mut Browser>, _frame: Option<&mut Frame>, _http_status_code: c_int) {
            let page = browser.map_or(0, |b| b.identifier());
            let begins = OWN.with_borrow(|o| o.get(&page).is_some_and(|o| matches!(o.does, Does::Take { at: false })));
            if begins {
                if let Some(host) = OWN.with_borrow(|o| o.get(&page).and_then(|o| o.browser.host())) {
                    send(&host, rules::OURS, "Network.enable", &json!({}));
                }
                put_next(page, Step::Past, "Network.setBypassServiceWorker", &json!({ "bypass": true }));
            } else {
                put_next(page, Step::Frame, "Page.getFrameTree", &json!({}));
            }
        }
    }
}
wrap_dev_tools_message_observer! {
    struct Tools { page: i32 }
    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> c_int {
            put_answered(self.page, message.unwrap_or_default());
            1
        }
    }
}
wrap_request_handler! {
    struct Requests { url: String }
    impl RequestHandler {
        fn on_before_browse(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, _user_gesture: c_int, _is_redirect: c_int) -> c_int {
            request.is_none_or(|r| ![self.url.as_str(), EMPTY].contains(&CefString::from(&r.url()).to_string().as_str())).into()
        }
        fn resource_request_handler(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, _request: Option<&mut Request>, _is_navigation: c_int, _is_download: c_int, _request_initiator: Option<&CefString>, _disable_default_handling: Option<&mut c_int>) -> Option<ResourceRequestHandler> {
            Some(Nothing::new())
        }
        fn on_render_process_terminated(&self, browser: Option<&mut Browser>, _status: TerminationStatus, _error_code: c_int, _error_string: Option<&CefString>) {
            put(browser.map_or(0, |b| b.identifier()), false);
        }
    }
}
wrap_resource_request_handler! {
    struct Nothing;
    impl ResourceRequestHandler {
        /// Without a word on it, it would be refused.
        fn on_before_resource_load(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, _request: Option<&mut Request>, _callback: Option<&mut Callback>) -> ReturnValue {
            ReturnValue::CONTINUE
        }
        fn resource_handler(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, _request: Option<&mut Request>) -> Option<ResourceHandler> {
            Some(Empty::new())
        }
    }
}
wrap_resource_handler! {
    struct Empty;
    impl ResourceHandler {
        fn open(&self, _request: Option<&mut Request>, handle_request: Option<&mut c_int>, _callback: Option<&mut Callback>) -> c_int {
            if let Some(now) = handle_request {
                *now = 1;
            }
            1
        }
        fn response_headers(&self, response: Option<&mut Response>, response_length: Option<&mut i64>, _redirect_url: Option<&mut CefString>) {
            if let Some(r) = response {
                r.set_status(200);
                r.set_mime_type(Some(&"text/html".into()));
                for (name, value) in [("Content-Security-Policy", "default-src 'none'"), ("Cache-Control", "no-store")] {
                    r.set_header_by_name(Some(&name.into()), Some(&value.into()), 1);
                }
            }
            if let Some(long) = response_length {
                *long = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_the_script_writes_is_read() {
        let one = r#"{"local":[["a","b"]],"databases":[{"name":"d","version":2,"stores":[{"name":"s","path":null,"auto":false,"indexes":[],"rows":[[1,["o",[["k","v"]]]]]}]}]}"#;
        let its = Kept::read(one).unwrap();
        assert_eq!(serde_json::to_string(&its).unwrap(), one);
        assert!(!its.is_empty());
        assert!(Kept::read(r#"{"local":[],"databases":[]}"#).unwrap().is_empty());
        let deep = format!(r#"{{"local":[["a",{}1{}]],"databases":[]}}"#, "[".repeat(200), "]".repeat(200));
        let long = format!(r#"{{"local":[["a","{}"]],"databases":[]}}"#, "x".repeat(MOST));
        for bad in [
            "none",
            "too much",
            "[]",
            r#"{"local":[]}"#,
            r#"{"local":[["a"]],"databases":[]}"#,
            r#"{"local":[],"databases":[],"x":1}"#,
            &deep,
            &long,
        ] {
            assert!(Kept::read(bad).is_none(), "{}", &bad[..bad.len().min(60)]);
        }
    }

    #[test]
    fn an_answer_is_known_by_its_number() {
        assert_eq!(ours(format!(r#"{{"id":{FIRST},"result":{{}}}}"#).as_bytes()), Some(FIRST));
        for other in [
            format!(r#"{{"id":{},"result":{{}}}}"#, rules::OURS),
            r#"{"id":7}"#.into(),
            r#"{"method":"x"}"#.into(),
            r#"{"id":}"#.into(),
        ] {
            assert_eq!(ours(other.as_bytes()), None, "{other}");
        }
    }
}
