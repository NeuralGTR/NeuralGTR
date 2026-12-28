//! What websites keep beyond the engine: their cookies. All else that pages store stays in memory and goes with the engine. The
//! app gives the cookies of last time in its first line and gets all of them back when one has changed; it seals them with a key
//! from the system's keychain, which the engine can't ask. Nothing of them is written to the disk here.
//!
//! Chromium tells and takes whole cookies only through a page's developer tools, so there is an empty page for that, which nobody
//! sees and nothing can send anywhere.
use crate::{
    engine::{self, OUT},
    orders::Cookie,
    out::Said,
};
use cef::*;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cell::RefCell, collections::BTreeMap, ffi::c_int};

/// How often it looks whether one has changed. A crash loses what is newer.
const EVERY_MS: i64 = 10_000;

/// Those of the page's own store. What `Storage` has by the same names is Chromium's first one, which writes to the disk.
const GIVE: &str = "Network.getAllCookies";
const TAKE: &str = "Network.setCookies";

/// What waits for an answer of the developer tools.
enum Wait {
    /// One cookie of this batch.
    Set(u32),
    /// All that are there, and what to do then.
    All(Then),
}
#[derive(Clone, Copy)]
enum Then {
    Nothing,
    Leave,
}

struct Batch {
    /// The app's number for it. The first ones have none.
    n: Option<u32>,
    left: usize,
    refused: u32,
}

struct Keeper {
    browser: Browser,
    count: u32,
    waits: BTreeMap<u32, Wait>,
    batches: BTreeMap<u32, Batch>,
    /// As the app has them.
    told: Option<Vec<String>>,
    /// Called once the first ones are in.
    ready: fn(),
    leaving: bool,
    /// Its developer tools are heard as long as this is kept.
    _tools: Option<Registration>,
}

/// The cookies it begins with, and what to call once they are in.
type First = (Vec<Cookie>, fn());

thread_local! {
    static KEEPER: RefCell<Option<Keeper>> = const { RefCell::new(None) };
    /// Until its page is there.
    static FIRST: RefCell<Option<First>> = const { RefCell::new(None) };
}

/// Puts the cookies of last time in, and calls `ready` after that. False when it can't.
pub fn begin(first: Vec<Cookie>, memory: &mut RequestContext, ready: fn()) -> bool {
    FIRST.set(Some((first, ready)));
    let made = browser_host_create_browser_sync(
        Some(&engine::windowless()),
        Some(&mut Blank::new()),
        Some(&"about:blank".into()),
        Some(&BrowserSettings::default()),
        None,
        Some(memory),
    );
    made.is_some()
}

/// More of them, from another browser. Without a keeper they would be gone with the engine, so none is taken.
pub fn put(n: u32, all: Vec<Cookie>) {
    if KEEPER.with_borrow(Option::is_some) {
        set(Some(n), all);
    } else {
        OUT.say(
            0,
            &Said::Took {
                n,
                refused: all.len() as u32,
            },
        );
    }
}

/// The app has none of those it was told, as it couldn't write them down.
pub fn again() {
    KEEPER.with_borrow_mut(|k| k.as_mut().map(|k| k.told = None));
}

/// Tells the app the last ones, and then lets go of the page. False without one.
pub fn leave() -> bool {
    let Some(before) = KEEPER.with_borrow_mut(|k| k.as_mut().map(|k| std::mem::replace(&mut k.leaving, true))) else {
        return false;
    };
    if !before {
        ask(Wait::All(Then::Leave), GIVE, &json!({}));
    }
    true
}

/// Chromium may answer at once, so nothing is held while it is asked.
fn ask(wait: Wait, method: &str, params: &Value) {
    let asked = KEEPER.with_borrow_mut(|k| {
        let k = k.as_mut()?;
        k.count += 1;
        k.waits.insert(k.count, wait);
        Some((k.count, k.browser.host()?))
    });
    if let Some((id, host)) = asked {
        let message = json!({ "id": id, "method": method, "params": params });
        host.send_dev_tools_message(Some(message.to_string().as_bytes()));
    }
}

fn set(n: Option<u32>, all: Vec<Cookie>) {
    let batch = KEEPER.with_borrow_mut(|k| {
        let k = k.as_mut()?;
        k.count += 1;
        let (left, refused) = (all.len(), 0);
        k.batches.insert(k.count, Batch { n, left, refused });
        Some(k.count)
    });
    let Some(batch) = batch else { return };
    if all.is_empty() {
        return over(batch);
    }
    // One by one: Chromium takes none of several when it refuses one.
    for cookie in all {
        ask(Wait::Set(batch), TAKE, &json!({ "cookies": [cookie] }));
    }
}

/// All of a batch are in.
fn over(batch: u32) {
    let was = KEEPER.with_borrow_mut(|k| k.as_mut().and_then(|k| Some((k.batches.remove(&batch)?, k.ready))));
    match was {
        // The next look tells them to the app: an import has thousands, one after the other.
        Some((Batch { n: Some(n), refused, .. }, _)) => OUT.say(0, &Said::Took { n, refused }),
        Some((Batch { n: None, .. }, ready)) => {
            ready();
            later();
        }
        None => {}
    }
}

#[derive(Deserialize)]
struct Answer {
    id: u32,
    #[serde(default)]
    result: Found,
    error: Option<Value>,
}
#[derive(Default, Deserialize)]
struct Found {
    cookies: Option<Vec<Cookie>>,
}

fn answered(message: &[u8]) {
    let Ok(Answer { id, result, error }) = serde_json::from_slice(message) else {
        return;
    };
    match KEEPER.with_borrow_mut(|k| k.as_mut()?.waits.remove(&id)) {
        Some(Wait::Set(batch)) => {
            let last = KEEPER.with_borrow_mut(|k| {
                let b = k.as_mut()?.batches.get_mut(&batch)?;
                b.left -= 1;
                b.refused += u32::from(error.is_some());
                Some(b.left == 0)
            });
            if last == Some(true) {
                over(batch);
            }
        }
        Some(Wait::All(then)) => {
            if let Some(all) = result.cookies {
                tell(all);
            }
            match then {
                Then::Nothing => {}
                // Not from in here: Chromium is still going through those that hear this answer.
                Then::Leave => {
                    post_task(ThreadId::UI, Some(&mut Close::new()));
                }
            }
        }
        None => {}
    }
}

/// Those that outlive a browser, when they aren't what the app has.
fn tell(all: Vec<Cookie>) {
    let mut now: Vec<String> = all
        .iter()
        .filter(|c| c.outlives())
        .filter_map(|c| serde_json::to_string(c).ok())
        .collect();
    // Chromium has no order for them.
    now.sort_unstable();
    let new = KEEPER.with_borrow(|k| k.as_ref().is_some_and(|k| k.told.as_ref() != Some(&now)));
    if new {
        let kept: Vec<&Cookie> = all.iter().filter(|c| c.outlives()).collect();
        OUT.say(0, &Said::Cookies { all: &kept });
        KEEPER.with_borrow_mut(|k| k.as_mut().map(|k| k.told = Some(now)));
    }
}

fn later() {
    post_delayed_task(ThreadId::UI, Some(&mut Look::new()), EVERY_MS);
}

wrap_task! {
    struct Look;
    impl Task {
        fn execute(&self) {
            if KEEPER.with_borrow(|k| k.as_ref().is_some_and(|k| !k.leaving)) {
                ask(Wait::All(Then::Nothing), GIVE, &json!({}));
                later();
            }
        }
    }
}

wrap_task! {
    struct Close;
    impl Task {
        fn execute(&self) {
            if let Some(host) = KEEPER.with_borrow(|k| k.as_ref()?.browser.host()) {
                host.close_browser(1);
            }
        }
    }
}

wrap_client! {
    struct Blank;
    impl Client {
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(Life::new())
        }
        fn render_handler(&self) -> Option<RenderHandler> {
            Some(Unseen::new())
        }
    }
}

/// For a page that nobody sees.
pub fn unseen() -> RenderHandler {
    Unseen::new()
}
wrap_render_handler! {
    struct Unseen;
    impl RenderHandler {
        fn view_rect(&self, _browser: Option<&mut Browser>, rect: Option<&mut Rect>) {
            if let Some(r) = rect {
                (r.width, r.height) = (1, 1);
            }
        }
    }
}

wrap_dev_tools_message_observer! {
    struct Tools;
    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> c_int {
            answered(message.unwrap_or_default());
            1
        }
    }
}

wrap_life_span_handler! {
    struct Life;
    impl LifeSpanHandler {
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let (Some(browser), Some((first, ready))) = (browser.cloned(), FIRST.take()) else { return };
            let Some(host) = browser.host() else { return };
            host.was_hidden(1);
            let tools = host.add_dev_tools_message_observer(Some(&mut Tools::new()));
            KEEPER.set(Some(Keeper {
                browser,
                count: 0,
                waits: BTreeMap::new(),
                batches: BTreeMap::new(),
                told: None,
                ready,
                leaving: false,
                _tools: tools,
            }));
            set(None, first);
        }
        fn on_before_close(&self, _browser: Option<&mut Browser>) {
            // Let go of outside the borrow, as Chromium may ask something back.
            let was = KEEPER.take();
            drop(was);
            engine::over();
        }
    }
}
