//! The app's own pages (`Pages::Own`): diagrams, previews of HTML, Python, the apps of MCP servers, plugins' panels and videos, on
//! systems where there is no web view for them. What is in them is as strange as any website.
//!
//! The app gives the page itself (`html`), and the engine hands it out once, at an address that is nowhere: each page has a site of
//! its own, so none shares a process with another. The page is told to be in a sandbox and so has no origin: it can keep nothing. It
//! stays where it is. What its policy names it may load, through the proxy as a website does.
//!
//! It speaks with the app through two things in its own window (`own.js`): `window.ipc.postMessage` out, and the event `everglass` in.
use crate::{
    engine::{self, OUT},
    inside,
    out::Said,
};
use cef::*;
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    ffi::c_int,
    sync::{Mutex, MutexGuard, PoisonError},
};

/// What no name on the internet ends with (RFC 2606).
const NOWHERE: &str = ".invalid";
/// The longest text that a page may tell the app: a large diagram, light and dark, is one.
pub const MOST: usize = 32 << 20;
/// With so much waiting for the app, nothing more of a page's is passed on. The engine ends when far more waits (`out.rs`).
const WAITS: usize = 64 << 20;
/// So many letters of a text are as much work as one letter of a title: they are only carried on. One of the longest is less than what a page
/// may say while the engine is behind (`crowd.rs`), and two aren't.
const LIGHT: usize = 200;

/// What the page gets with it. Without an origin there is no storage, no cookie and no worker that outlives it. No window, dialog or
/// download is allowed here, and the engine refuses them too.
const HEADERS: [(&str, &str); 4] = [
    ("Content-Security-Policy", "sandbox allow-scripts allow-forms"),
    ("Referrer-Policy", "no-referrer"),
    (
        "Permissions-Policy",
        "camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=()",
    ),
    ("Cache-Control", "no-store"),
];

struct Page {
    address: String,
    /// Until it was handed out.
    html: Option<String>,
}
/// By the pages' numbers. Chromium asks for them on a thread of its own.
static PAGES: Mutex<BTreeMap<i32, Page>> = Mutex::new(BTreeMap::new());

/// What a page is told waits until it can hear: its process says so, and Chromium that the page is there. Either may come first.
#[derive(Default)]
struct Ears {
    can: bool,
    there: bool,
    waits: Vec<String>,
}
thread_local! {
    static NEXT: RefCell<Option<Page>> = const { RefCell::new(None) };
    static COUNT: Cell<u32> = const { Cell::new(0) };
    static EARS: RefCell<BTreeMap<i32, Ears>> = const { RefCell::new(BTreeMap::new()) };
}

fn pages() -> MutexGuard<'static, BTreeMap<i32, Page>> {
    PAGES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The address of a page that is made now. No two have the same.
pub fn next(html: String) -> String {
    let n = COUNT.get() + 1;
    COUNT.set(n);
    let address = format!("https://own-{n}{NOWHERE}/");
    NEXT.set(Some(Page {
        address: address.clone(),
        html: Some(html),
    }));
    address
}
/// It is there, and goes to its address now.
pub fn opened(page: i32) {
    if let Some(its) = NEXT.take() {
        pages().insert(page, its);
        EARS.with_borrow_mut(|e| e.insert(page, Ears::default()));
    }
}
pub fn closed(page: i32) {
    pages().remove(&page);
    EARS.with_borrow_mut(|e| e.remove(&page));
}
/// Whether the page goes to its own address for the first time. It goes nowhere else, and not there again.
pub fn may_go(page: i32, url: &str) -> bool {
    pages().get(&page).is_some_and(|p| p.html.is_some() && p.address == url)
}

/// Whether what is there is the page that the app gave. It can empty itself without anybody being asked, and then it is over.
pub fn is_there(page: i32) -> bool {
    let url = engine::main_frame(page, None).map(|f| CefString::from(&f.url()).to_string());
    url.is_some_and(|url| pages().get(&page).is_some_and(|p| url.starts_with(&p.address)))
}

/// Chromium has another page there now.
pub fn arrived(page: i32) -> bool {
    let there = is_there(page);
    if there {
        opens(page, |e| e.there = true);
    }
    there
}
fn opens(page: i32, what: fn(&mut Ears)) {
    let waits = EARS.with_borrow_mut(|e| {
        let ears = e.get_mut(&page)?;
        what(ears);
        (ears.can && ears.there).then(|| std::mem::take(&mut ears.waits))
    });
    waits.unwrap_or_default().into_iter().for_each(|text| say(page, text));
}

/// The app tells the page something.
pub fn say(page: i32, text: String) {
    let now = EARS.with_borrow_mut(|e| {
        let ears = e.get_mut(&page)?;
        if ears.can && ears.there {
            return Some(text);
        }
        ears.waits.push(text);
        None
    });
    if let (Some(text), Some(frame)) = (now, engine::main_frame(page, None)) {
        inside::send(&frame, ProcessId::RENDERER, inside::ANSWERS, &text);
    }
}

/// A message of the page's process. Whoever broke into it can send any, for its own page.
pub fn heard(browser: &mut Browser, frame: &Frame, message: Option<&mut ProcessMessage>) {
    let page = browser.identifier();
    // What it says at once may come before Chromium says that it is there, and before that no other page ran anything here.
    let before = EARS.with_borrow(|e| e.get(&page).is_some_and(|e| !e.there));
    if frame.is_main() == 0 || !(before || is_there(page)) {
        return engine::refuse(Some(browser), "message");
    }
    // What a page that was stopped had said before is thrown away unread, or the others would wait for it.
    let Some(message) = message.filter(|_| engine::goes_on(page)) else {
        return;
    };
    if let Some(text) = inside::line(Some(message), inside::SPEAKS) {
        engine::counted(page, text.len() / LIGHT);
        engine::carried(page, text.len());
        if !engine::goes_on(page) {
            return;
        }
        if text.len() > MOST || OUT.waits() > WAITS {
            return engine::refuse(Some(browser), "message");
        }
        OUT.say(page, &Said::Message { text: &text });
    } else if inside::line(Some(message), inside::TOO_LONG).is_some() {
        engine::refuse(Some(browser), "message");
    } else if inside::line(Some(message), inside::HEARS).is_some() {
        opens(page, |e| e.can = true);
    }
}

/// For each request of a page. `itself`: the page is to be loaded, and not something in it.
pub fn loads(page: i32, itself: bool) -> ResourceRequestHandler {
    Loads::new(page, itself)
}
fn address(request: Option<&mut Request>) -> String {
    request.map(|r| CefString::from(&r.url()).to_string()).unwrap_or_default()
}
wrap_resource_request_handler! {
    struct Loads { page: i32, itself: bool }
    impl ResourceRequestHandler {
        /// Nothing goes to an address that is nowhere, or the proxy would learn of it.
        fn on_before_resource_load(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, _callback: Option<&mut Callback>) -> ReturnValue {
            let url = address(request);
            let nowhere = url::Url::parse(&url).is_ok_and(|u| u.host_str().is_some_and(|h| h.trim_end_matches('.').ends_with(NOWHERE)));
            if nowhere && !(self.itself && may_go(self.page, &url)) { ReturnValue::CANCEL } else { ReturnValue::CONTINUE }
        }
        fn resource_handler(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>) -> Option<ResourceHandler> {
            let url = address(request);
            let html = pages().get_mut(&self.page).filter(|p| self.itself && p.address == url)?.html.take()?;
            // Chromium makes a copy, and carries it from there by itself (`Given::read`).
            let all = stream_reader_create_for_data(html.as_ptr().cast_mut(), html.len())?;
            Some(Given::new(all, html.len()))
        }
    }
}
wrap_resource_handler! {
    struct Given { all: StreamReader, long: usize }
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
                r.set_charset(Some(&"utf-8".into()));
                for (name, value) in HEADERS {
                    r.set_header_by_name(Some(&name.into()), Some(&value.into()), 1);
                }
            }
            if let Some(long) = response_length {
                *long = self.long as i64;
            }
        }
        fn read(&self, data_out: *mut u8, bytes_to_read: c_int, bytes_read: Option<&mut c_int>, _callback: Option<&mut ResourceReadCallback>) -> c_int {
            let got = self.all.read(data_out, 1, usize::try_from(bytes_to_read).unwrap_or(0));
            if let Some(n) = bytes_read {
                *n = got as c_int;
            }
            c_int::from(got > 0)
        }
    }
}
