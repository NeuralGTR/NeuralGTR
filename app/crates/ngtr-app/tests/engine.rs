//! The browser engine's pages in the window, with a stand-in for the engine: this program again, which is started without an
//! environment. It paints a page in one colour and says back what it is told. The host is played too. The real engine is tried
//! in `app/browser/test/window.test.mjs`.

use std::io::{BufRead, Write, stdin, stdout};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use aws_lc_rs::digest::{SHA256, digest};
use everglass::Input;
use everglass::agent::Session;
use everglass::prelude::*;
use keyring_core::CredentialStore;
use keyring_core::mock::Store;
use ngtr_app::address::Address;
use ngtr_app::engine_pages::{Engines, FetchAsk, ToHost, ToWindow};
use ngtr_app::sample::{self, Stage};
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{Msg, Out, Tag};
use ngtr_fetch::{Config, Packed, State as Fetched, Wait, Why};
use ngtr_keychain::Keychain;
use ngtr_protocol::HostCommand;
use serde_json::{Value, json};
use tempfile::TempDir;

/// Blue, green, red, as the engine sends it.
const PAINT: [u8; 4] = [30, 160, 230, 0];

fn frame(kind: u8, page: i32, body: &[u8]) {
    let mut out = stdout().lock();
    let head = [&[kind][..], &page.to_le_bytes(), &(body.len() as u32).to_le_bytes()].concat();
    out.write_all(&[&head, body].concat()).unwrap();
    out.flush().unwrap();
}

fn played() {
    let say = |page: i32, said: Value| frame(b's', page, said.to_string().as_bytes());
    let (mut pages, mut lingers) = (0, false);
    let mut lines = stdin().lock().lines();
    let start: Value = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
    say(
        0,
        json!({ "said": "ready", "cookies": start["cookies"], "sites": start["sites"], "extensions": start["extensions"] }),
    );
    let mut last = Value::Null;
    let mut waits: Option<(i32, Value)> = None;
    let mut closed = Vec::new();
    let mut held = None;
    for line in lines {
        let order: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if let Some(has) = order.get("has") {
            say(0, json!({ "said": "cookies", "all": has }));
        }
        if let Some(what) = order.get("says") {
            say(1, what.clone());
        }
        if let Some(ends) = order.get("ends-with") {
            last = ends.clone();
        }
        say(0, json!({ "said": "told", "order": order }));
        if order == "linger" {
            lingers = true;
            say(0, json!({ "said": "lingers", "folder": std::env::current_dir().unwrap() }));
        }
        if let Some(open) = order.get("open") {
            pages += 1;
            if open["html"].as_str().is_some_and(|h| h.contains("REFUSED")) {
                say(0, json!({ "said": "refused", "what": "page", "ask": open["ask"] }));
                continue;
            }
            // One that takes its time: it comes once something is run that waits.
            if open["html"].as_str().is_some_and(|h| h.contains("HELD")) {
                held = Some((pages, open["ask"].clone()));
                continue;
            }
            say(pages, json!({ "said": "opened", "ask": open["ask"] }));
            if let Some(html) = open.get("html") {
                say(pages, json!({ "said": "message", "text": json!({ "ready": true }).to_string() }));
                // What ends a page, for the tests.
                if html.as_str().unwrap().contains("CRASHES") {
                    say(pages, json!({ "said": "crashed" }));
                }
                if html.as_str().unwrap().contains("LINKED") {
                    for (what, url) in [
                        ("window", "https://window.test/"),
                        ("frame", "https://frame.test/"),
                        ("address", "https://own-1.invalid/inside"),
                        ("address", "https://example.test/tides"),
                    ] {
                        say(pages, json!({ "said": "refused", "what": what, "url": url }));
                    }
                }
            }
        }
        if let Some(size) = order.get("size") {
            let side = |name: &str| (size["size"][name].as_f64().unwrap() * size["size"]["scale"].as_f64().unwrap()).round() as u32;
            let (w, h) = (side("width"), side("height"));
            let body = [&w.to_le_bytes()[..], &h.to_le_bytes(), &PAINT.repeat((w * h) as usize)].concat();
            frame(b'p', size["page"].as_i64().unwrap() as i32, &body);
        }
        // So many moments of a tone, or that it is over.
        if let Some(play) = order.get("play") {
            let long = play["long"].as_u64().unwrap() as usize;
            let (rate, sides) = if long == 0 { (0, 0) } else { (48_000_u32, 2_u32) };
            let body = [
                &rate.to_le_bytes()[..],
                &sides.to_le_bytes(),
                &0.25_f32.to_le_bytes().repeat(long * 2),
            ]
            .concat();
            frame(b'a', play["page"].as_i64().unwrap() as i32, &body);
        }
        // What a page would do for a press at the left: there is a field.
        if order["mouse"]["what"] == "down" {
            let page = order["mouse"]["page"].as_i64().unwrap() as i32;
            say(page, json!({ "said": "pointer", "shape": "text" }));
            say(page, json!({ "said": "writes", "on": true }));
        }
        // As the Python page would. A run that waits is done once another page is closed, or was before.
        if let Some(told) = order.get("say") {
            let run: Value = serde_json::from_str(told["text"].as_str().unwrap()).unwrap();
            let page = told["page"].as_i64().unwrap() as i32;
            let ran = json!({ "id": run["id"], "ok": true, "output": run["code"] });
            if run["code"] == "PAGES" {
                let ran = json!({ "id": run["id"], "ok": true, "output": pages.to_string() });
                say(page, json!({ "said": "message", "text": ran.to_string() }));
            } else if run["code"] == "WAITS" && !closed.iter().any(|c| *c != page) {
                waits = Some((page, ran));
                if let Some((late, ask)) = held.take() {
                    say(late, json!({ "said": "opened", "ask": ask }));
                }
            } else {
                say(page, json!({ "said": "message", "text": ran.to_string() }));
            }
        }
        if let Some(close) = order.get("close")
            && let Some((page, ran)) = waits.take_if(|(page, _)| close["page"] != *page)
        {
            say(page, json!({ "said": "message", "text": ran.to_string() }));
        }
        if order["compose"]["text"] == "に" {
            let page = order["compose"]["page"].as_i64().unwrap() as i32;
            say(page, json!({ "said": "caret", "x": 70, "y": 50, "width": 1, "height": 18 }));
        }
        if let Some(close) = order.get("close") {
            let page = close["page"].as_i64().unwrap() as i32;
            closed.push(page);
            say(page, json!({ "said": "closed" }));
        }
    }
    if lingers {
        std::thread::sleep(Duration::from_millis(500));
    }
    if !last.is_null() {
        say(0, json!({ "said": "cookies", "all": last }));
    }
}

/// Whether the middle of this page has the engine's colour.
fn painted(s: &mut Session, page: &str) -> bool {
    let Ok(page) = s.find(page) else { return false };
    let (scale, at) = (s.app().env().scale, page.rect.center());
    let picture = s.picture();
    let (width, rgba) = (picture.width, picture.rgba);
    let first = ((at.y * scale) as usize * width as usize + (at.x * scale) as usize) * 4;
    let [b, g, r, _] = PAINT;
    rgba[first..first + 3].iter().zip([r, g, b]).all(|(is, was)| is.abs_diff(was) < 4)
}

struct Trial {
    s: Session,
    stage: Stage,
    project: String,
    engines: Engines,
    host: ToHost,
    window: ToWindow,
    /// What the engine says to the host, and to the window.
    to_host: Receiver<Value>,
    to_window: Receiver<Msg>,
    heard: Vec<Value>,
    told: Vec<Value>,
    marks: u32,
    kind: &'static str,
    data: TempDir,
    /// What the window was given to play.
    sounds: Vec<LiveSound>,
    /// Hardly any time goes by in the window, less than one moment of a sound. Otherwise some does with every look, so more of it on
    /// a slow computer.
    still: bool,
}

impl Trial {
    fn new() -> Trial {
        let (desk, stage) = sample::desk("en", sample::view());
        let mut s = everglass::test(Windows::new("en", desk, Saved::default(), Box::new(|_| {})));
        s.settle();
        stage.take();
        s.click("#side-browser").unwrap();
        s.settle();
        let project = stage.take().into_iter().find_map(|o| match o {
            Out::Call(_, "code:browser-view", Some(arg)) => arg["project"].as_str().map(str::to_owned),
            _ => None,
        });
        let ((said, to_host), (msg, to_window)) = (channel(), channel());
        let (said, msg) = (Mutex::new(said), Mutex::new(msg));
        let data = tempfile::tempdir().unwrap();
        let mut t = Trial {
            s,
            stage,
            project: project.expect("it asks how the browser is"),
            engines: Engines::new(std::env::current_exe().unwrap(), data.path()),
            host: Arc::new(move |v| drop(said.lock().unwrap().send(v))),
            window: Arc::new(move |m| drop(msg.lock().unwrap().send(m))),
            to_host,
            to_window,
            heard: Vec::new(),
            told: Vec::new(),
            marks: 0,
            kind: "local",
            data,
            sounds: Vec::new(),
            still: false,
        };
        t.start();
        t.ready();
        t
    }

    fn start(&mut self) {
        let proxy = json!({ "address": "127.0.0.1:9", "user": "u", "password": "p" });
        self.notice(json!({ "kind": self.kind, "start": { "pages": self.kind, "proxy": proxy } }));
    }

    /// The host tells an engine nothing before. Gives the cookies that it began with.
    fn ready(&mut self) -> Value {
        let is = |h: &Value| h["said"]["said"] == "ready";
        self.until("the engine", |t| t.heard.iter().any(is));
        let at = self.heard.iter().position(is).unwrap();
        self.heard.remove(at)["said"]["cookies"].take()
    }

    fn notice(&mut self, notice: Value) {
        self.engines.told(notice, &self.host, &self.window);
    }

    fn tell(&mut self, order: Value) {
        self.notice(json!({ "kind": self.kind, "tell": order }));
    }

    /// Carries what came to where it goes.
    fn pump(&mut self) {
        while let Ok(msg) = self.to_window.try_recv() {
            if let Msg::PageSound(_, sound) = &msg {
                self.sounds.push(sound.clone());
            }
            self.stage.say(msg);
        }
        while let Ok(mut said) = self.to_host.try_recv() {
            assert_eq!(said["kind"], self.kind);
            match said.pointer_mut("/said/order").map(Value::take) {
                None => self.heard.push(said),
                Some(order) => self.told.push(order),
            }
        }
        self.s.wait(if self.still { 1e-9 } else { 0.01 });
    }

    fn until(&mut self, what: &str, there: impl Fn(&mut Trial) -> bool) {
        let since = Instant::now();
        loop {
            self.pump();
            if there(self) {
                return;
            }
            assert!(
                since.elapsed() < Duration::from_secs(20),
                "it never came: {what}\n{:?}\n{}",
                self.told,
                self.s.look()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Everything so far has been told, and what comes now is new.
    fn calm(&mut self) {
        self.marks += 1;
        let mark = json!({ "mark": self.marks });
        self.tell(mark.clone());
        self.until("the mark", |t| t.told.contains(&mark));
        self.told.clear();
    }

    /// The engine was told this, since the last time.
    fn was_told(&mut self, order: Value) {
        let what = order.to_string();
        self.until(&what, |t| t.told.contains(&order));
        self.told.clear();
    }

    /// A page of the engine, which the host knows by this name.
    fn page(&mut self, page: i32, view: &str) {
        self.tell(json!({ "open": { "ask": page, "size": { "width": 1280, "height": 860, "scale": 1 } } }));
        self.until("the page", |t| {
            t.heard.iter().any(|h| h["page"] == page && h["said"]["said"] == "opened")
        });
        self.notice(json!({ "kind": "local", "page": page, "view": view }));
        self.was_told(json!({ "hide": { "page": page, "on": true } }));
    }

    /// How the browser is: with one tab in it, or none.
    fn shows(&mut self, view: Option<&str>) {
        let tab = json!({ "id": "t1", "kind": "local", "title": "My shop", "url": "http://localhost:3000/", "loading": false, "audible": false, "muted": false });
        let state = json!({
            "project": self.project, "open": view.is_some(), "url": "http://localhost:3000/", "title": "My shop", "loading": false,
            "canGoBack": false, "canGoForward": false, "tabs": if view.is_some() { json!([tab]) } else { json!([]) },
            "active": view.map(|_| "t1"), "kind": view.map(|_| "local"), "view": view, "zoom": 100, "downloads": [], "held": false,
        });
        self.stage.say(Msg::Notice("code:browser-state".into(), state));
        self.s.settle();
    }

    /// Whether the middle of the page has the engine's colour.
    fn painted(&mut self) -> bool {
        ["v1", "v2", "v3"]
            .iter()
            .map(|v| format!("#engine-page-{v}"))
            .find(|page| self.s.find(page).is_ok())
            .is_some_and(|page| painted(&mut self.s, &page))
    }

    /// These words are in the window.
    fn reads(&mut self, words: &str) {
        self.until(words, |t| t.s.look().to_string().contains(words));
        assert_eq!(self.s.audit(), [], "{words}");
    }

    fn shown(&mut self) {
        self.page(1, "v1");
        self.shows(Some("v1"));
        self.until("its picture", Trial::painted);
        self.calm();
    }
}

fn a_page_is_drawn_where_it_is_seen_and_hidden_where_not() {
    for size in ["size 1280x860", "size 1100x720, dark", "size 375x812"] {
        let mut t = Trial::new();
        t.s.set(size).unwrap();
        t.page(1, "v1");
        t.page(2, "v2");
        t.shows(Some("v1"));
        t.until("its size", |t| t.told.iter().any(|o| o["size"]["page"] == 1));
        t.until("its picture", Trial::painted);
        assert!(
            t.told.contains(&json!({ "hide": { "page": 1, "on": false } })),
            "{size}: {:?}",
            t.told
        );
        let rect = t.s.find("#engine-page-v1").unwrap().rect;
        let scale = t.s.app().env().scale;
        let its = json!({ "size": { "page": 1, "size": { "width": rect.width(), "height": rect.height(), "scale": scale } } });
        let sizes = t.told.iter().filter(|o| o["size"]["page"] == 1).cloned().collect::<Vec<_>>();
        let number = |v: &Value, name: &str| v["size"]["size"][name].as_f64().unwrap();
        for name in ["width", "height", "scale"] {
            assert!(
                (number(sizes.last().unwrap(), name) - number(&its, name)).abs() < 1.0,
                "{size}: {sizes:?} for {its}"
            );
        }
        assert_eq!(t.s.audit(), [], "{size}");
        // The other tab, then none.
        t.calm();
        t.shows(Some("v2"));
        t.until("the change", |t| t.told.contains(&json!({ "hide": { "page": 2, "on": false } })));
        t.until("the other's size", |t| t.told.iter().any(|o| o["size"]["page"] == 2));
        t.was_told(json!({ "hide": { "page": 1, "on": true } }));
        // Back again it is as large as its place, and not as it was while nobody saw it.
        t.shows(Some("v1"));
        t.until("its size again", |t| {
            t.told
                .iter()
                .rev()
                .find(|o| o["size"]["page"] == 1)
                .is_some_and(|o| (number(o, "width") - rect.width()).abs() < 1.0)
        });
        t.shows(Some("v2"));
        t.calm();
        t.shows(None);
        t.was_told(json!({ "hide": { "page": 2, "on": true } }));
        assert!(["v1", "v2"].iter().all(|v| t.s.find(&format!("#engine-page-{v}")).is_err()));
    }
}

fn a_page_is_in_one_window_only() {
    let mut t = Trial::new();
    t.shown();
    for id in ["s1", "s2"] {
        t.stage.say(Msg::Address(Address::Session(id.to_owned())));
        t.s.settle();
    }
    // The other window gets a browser panel of the same project too.
    let step = |t: &mut Trial, step: &str| {
        t.s.step(step).unwrap_or_else(|e| panic!("{step}: {e}\n{}", t.s.look()));
        t.s.settle();
    };
    step(&mut t, "click #tab-away");
    step(&mut t, "window main");
    if t.s.find("#side-browser").is_err() {
        step(&mut t, "click #toggle-panel");
    }
    step(&mut t, "click #side-browser");
    t.shows(Some("v1"));
    step(&mut t, "window code-1");
    if t.s.find("#side-browser").is_err() {
        step(&mut t, "click #toggle-panel");
    }
    step(&mut t, "click #side-browser");
    t.shows(Some("v1"));
    let has = |t: &mut Trial, window: &str| {
        step(t, &format!("window {window}"));
        t.s.find("#engine-page-v1").is_ok()
    };
    assert_eq!((has(&mut t, "main"), has(&mut t, "code-1")), (true, false), "it stays where it is");
    // The main window shows something else: the page goes to the other one, and isn't hidden.
    t.calm();
    step(&mut t, "window main");
    step(&mut t, "click #side-files");
    assert_eq!((has(&mut t, "main"), has(&mut t, "code-1")), (false, true));
    t.until("its size there", |t| t.told.iter().any(|o| o["size"]["page"] == 1));
    assert!(!t.told.iter().any(|o| o["hide"].is_object()), "{:?}", t.told);
    step(&mut t, "choose File > Close Window");
    t.was_told(json!({ "hide": { "page": 1, "on": true } }));
}

fn what_a_person_does_reaches_the_page() {
    let mut t = Trial::new();
    t.shown();
    t.s.step("click-at #engine-page-v1 60 90").unwrap();
    t.until("the press", |t| t.told.iter().any(|o| o["mouse"]["what"] == "up"));
    let down = t.told.iter().find(|o| o["mouse"]["what"] == "down").unwrap()["mouse"].clone();
    assert_eq!(
        (&down["page"], &down["x"], &down["y"], &down["button"]),
        (&json!(1), &json!(60), &json!(90), &json!("left"))
    );
    assert!(t.told.contains(&json!({ "focus": { "page": 1, "on": true } })), "{:?}", t.told);
    // Now it writes there, so an input method may begin.
    t.until("a place to write", |t| t.s.app().caret().is_some());
    t.until("its pointer", |t| t.s.app().pointer() == Pointer::Text);
    t.calm();
    t.s.app().handle(Input::Preedit {
        text: "に".into(),
        selected: None,
    });
    t.until("what is composed", |t| t.told.iter().any(|o| o["compose"]["text"] == "に"));
    let page = t.s.find("#engine-page-v1").unwrap().rect;
    t.until("the place of it", |t| {
        t.s.app()
            .caret()
            .is_some_and(|c| (c.x0 - page.x0 - 70.0).abs() < 1.0 && (c.y0 - page.y0 - 50.0).abs() < 1.0)
    });
    t.s.app().handle(Input::Text("日本".into()));
    t.was_told(json!({ "write": { "page": 1, "text": "日本" } }));
    t.s.key("enter").unwrap();
    t.until("Enter", |t| {
        t.told.iter().any(|o| o["key"]["code"] == "Enter" && o["key"]["text"] == "\r")
    });
    // The app's own shortcut stays the app's: the page is left, for the address.
    t.calm();
    t.s.key(if cfg!(target_os = "macos") { "cmd+l" } else { "ctrl+l" }).unwrap();
    t.was_told(json!({ "focus": { "page": 1, "on": false } }));
    t.s.type_text("3000").unwrap();
    t.s.settle();
    assert!(!t.told.iter().any(|o| o["write"].is_object()), "{:?}", t.told);
}

fn the_keys_for_tabs_are_the_browsers_while_its_page_has_the_keyboard() {
    let mut t = Trial::new();
    t.shown();
    // What its browser is asked, or that a session is made.
    let does = |t: &mut Trial, key: &str| {
        t.stage.take();
        t.s.key(key).unwrap();
        t.s.settle();
        let out = t.stage.take();
        if out.iter().any(|o| {
            matches!(
                o,
                Out::Command(HostCommand::Create { .. }) | Out::Order(_, HostCommand::Create { .. })
            )
        }) {
            return "a session".to_owned();
        }
        let op = out.iter().find_map(|o| match o {
            Out::Call(_, "code:browser-view", Some(arg)) => arg["op"].as_str().map(str::to_owned),
            _ => None,
        });
        op.unwrap_or_default()
    };
    let page = |t: &mut Trial| {
        t.s.step("click-at #engine-page-v1 60 90").unwrap();
        t.s.settle();
    };
    page(&mut t);
    assert_eq!(does(&mut t, "primary+w"), "close-tab");
    assert!(t.s.find("#tab-s1").is_ok(), "the session stays: {}", t.s.look());
    assert_ne!(does(&mut t, "primary+t"), "a session");
    assert!(t.s.find("#browser-fresh-close").is_ok(), "{}", t.s.look());
    t.s.click("#browser-fresh-close").unwrap();
    t.s.settle();
    page(&mut t);
    // Out of sight and back, the page hasn't the keyboard any more.
    for tab in ["#side-files", "#side-browser"] {
        t.s.click(tab).unwrap();
        t.s.settle();
    }
    assert!(t.s.find("#engine-page-v1").is_ok());
    assert_eq!(does(&mut t, "primary+t"), "a session");
}

fn a_page_or_an_engine_that_is_gone_is_gone_from_the_window() {
    let mut t = Trial::new();
    t.shown();
    t.tell(json!({ "close": { "page": 1 } }));
    t.until("it closed", |t| t.s.find("#engine-page-v1").is_err());
    let closed = json!({ "kind": "local", "page": 1, "said": { "said": "closed" } });
    t.until("the host hears of it", |t| t.heard.contains(&closed));
    // What only the window needs isn't said to the host.
    assert!(
        !t.heard
            .iter()
            .any(|h| ["pointer", "writes", "caret"].contains(&h["said"]["said"].as_str().unwrap_or_default()))
    );

    t.page(2, "v2");
    t.shows(Some("v2"));
    t.until("its picture", Trial::painted);
    // The host is gone: a new one mustn't hear of the engine of the one before.
    t.engines.stop(&t.window);
    t.until("nothing to see", |t| t.s.find("#engine-page-v1").is_err());
    t.heard.clear();
    t.start();
    t.ready();
    t.page(1, "v3");
    t.shows(Some("v3"));
    t.until("the new one's picture", Trial::painted);
    assert!(!t.heard.iter().any(|h| h["ended"] == true), "{:?}", t.heard);
    t.engines.close();
    t.until("the end", |t| t.heard.contains(&json!({ "kind": "local", "ended": true })));
    assert!(t.s.find("#engine-page-v1").is_err());
}

fn what_a_page_plays_is_played_here_until_it_is_over() {
    let mut t = Trial::new();
    t.page(1, "v1");
    t.page(2, "v2");
    let plays = |t: &mut Trial, page: i32, long: usize| t.tell(json!({ "play": { "page": page, "long": long } }));
    let heard = |t: &mut Trial| t.s.look().to_string().matches("the app plays a sound: /page").count();
    let waits = |t: &Trial| t.sounds.iter().map(LiveSound::waiting).collect::<Vec<_>>();
    // What waits is what came, as long as no time goes by.
    t.still = true;
    // One that isn't there, and the end of what never began.
    plays(&mut t, 9, 960);
    plays(&mut t, 1, 0);
    t.calm();
    assert_eq!((t.sounds.len(), heard(&mut t)), (0, 0));
    // In pieces, each page by itself.
    for page in [1, 2, 1] {
        plays(&mut t, page, 9600);
    }
    t.calm();
    assert_eq!((t.sounds.len(), heard(&mut t)), (2, 2), "{}", t.s.look());
    assert_eq!(waits(&t), [0.4, 0.2]);
    // It is over: nothing that waits is heard, and the page may play again.
    plays(&mut t, 1, 0);
    t.calm();
    assert_eq!(waits(&t), [0.0, 0.2]);
    plays(&mut t, 1, 19_200);
    plays(&mut t, 2, 19_200);
    t.calm();
    assert_eq!(t.sounds.len(), 2);
    assert_eq!(waits(&t), [0.4, 0.5], "half a second at most");
    // With the page it ends at once, and with the engine all of it.
    t.tell(json!({ "close": { "page": 1 } }));
    t.calm();
    assert_eq!(waits(&t), [0.0, 0.5]);
    t.still = false;
    t.until("the end of the one", |t| heard(t) == 1);
    t.still = true;
    plays(&mut t, 1, 9600);
    plays(&mut t, 2, 19_200);
    t.calm();
    assert_eq!(waits(&t)[0], 0.0, "a closed page plays nothing");
    let (engines, window) = (t.engines.clone(), t.window.clone());
    engines.stop(&window);
    assert_eq!(waits(&t), [0.0, 0.0]);
    t.still = false;
    t.until("silence", |t| heard(t) == 0);
    // The host has no use for any of it.
    assert!(
        t.heard
            .iter()
            .all(|h| ["opened", "closed"].contains(&h["said"]["said"].as_str().unwrap_or("?"))),
        "{:?}",
        t.heard
    );
}

fn the_app_waits_for_an_engine_that_was_told_to_end_before() {
    let mut t = Trial::new();
    t.tell(json!("linger"));
    t.until("it takes its time", |t| t.heard.iter().any(|h| h["said"]["said"] == "lingers"));
    let folder = t
        .heard
        .iter()
        .find_map(|h| h["said"]["folder"].as_str())
        .map(PathBuf::from)
        .unwrap();
    // The host is gone first, as when the app closes.
    t.engines.stop(&t.window);
    assert!(folder.exists());
    t.engines.close();
    assert!(!folder.exists());
}

fn what_websites_keep_is_there_after_a_restart_until_it_is_cleared() {
    let mut t = Trial::new();
    t.engines.close();
    t.pump();
    t.heard.clear();
    t.kind = "web";
    let keys: Arc<CredentialStore> = Store::new().unwrap();
    let again = |t: &mut Trial, keychain: bool| {
        t.engines = Engines::new(std::env::current_exe().unwrap(), t.data.path());
        t.engines
            .sealed_with(keychain.then(|| Arc::new(Keychain::in_store(keys.clone(), "NeuralGTR test"))));
        t.start();
        t.ready()
    };
    let cookie = |value: &str| json!([{ "name": "session", "value": value, "domain": "shop.test", "path": "/", "expires": 9e9 }]);
    assert_eq!(again(&mut t, true), json!([]));
    t.tell(json!({ "has": cookie("one") }));
    // What it says only as the app closes counts too.
    t.tell(json!({ "ends-with": cookie("two") }));
    t.engines.stop(&t.window);
    t.engines.close();
    t.pump();
    // The host never sees them.
    assert!(!t.heard.iter().any(|h| h["said"]["said"] == "cookies"), "{:?}", t.heard);

    // Without a keychain none is kept, the host is told, and those of before stay.
    assert_eq!(again(&mut t, false), Value::Null);
    assert!(t.heard.iter().any(|h| h["unkept"].is_string()), "{:?}", t.heard);
    t.engines.close();
    t.heard.clear();
    assert_eq!(again(&mut t, true), cookie("two"));

    // One that takes the place of another begins with what that one said last.
    t.tell(json!("linger"));
    t.tell(json!({ "ends-with": cookie("last") }));
    t.start();
    assert_eq!(t.ready(), cookie("last"));

    // What couldn't be written down is asked for again, and the host hears when it could.
    let file = t.data.path().join("browser-cookies");
    std::fs::remove_file(&file).unwrap();
    std::fs::create_dir(&file).unwrap();
    t.heard.clear();
    t.tell(json!({ "has": cookie("late") }));
    t.until("why", |t| t.heard.iter().any(|h| h["unkept"].is_string()));
    t.was_told(json!("cookies-again"));
    std::fs::remove_dir(&file).unwrap();
    t.tell(json!({ "has": cookie("late") }));
    t.until("kept", |t| t.heard.contains(&json!({ "kind": "web", "kept": true })));

    // Cleared, also of what the engine says as it ends, and for one that starts at once.
    t.tell(json!({ "ends-with": cookie("three") }));
    t.notice(json!({ "kind": "web", "clear": 7 }));
    t.start();
    assert_eq!(t.ready(), json!([]));
    t.until("cleared", |t| {
        t.heard.contains(&json!({ "kind": "web", "cleared": 7, "error": null }))
    });
    t.engines.close();
    assert_eq!(again(&mut t, true), json!([]));
    t.engines.close();
}

fn what_websites_store_is_there_when_they_are_opened_again() {
    let mut t = Trial::new();
    t.engines.close();
    t.pump();
    t.kind = "web";
    let keys: Arc<CredentialStore> = Store::new().unwrap();
    let again = |t: &mut Trial, keychain: bool| {
        t.engines.close();
        t.pump();
        t.heard.clear();
        t.engines = Engines::new(std::env::current_exe().unwrap(), t.data.path());
        t.engines
            .sealed_with(keychain.then(|| Arc::new(Keychain::in_store(keys.clone(), "NeuralGTR test"))));
        t.start();
        t.ready();
    };
    let its = |value: &str| json!({ "local": [["token", value]], "databases": [] });
    let stored = |of: &str, all: Value| json!({ "says": { "said": "site", "site": of, "all": all } });
    let wanted = |of: &str| json!({ "says": { "said": "site-wanted", "site": of } });
    let (shop, bank) = ("https://shop.test", "https://bank.test");
    again(&mut t, true);
    t.tell(json!({ "says": { "said": "arrived", "url": "https://shop.test/cart?x" } }));
    t.tell(stored(shop, its("one")));
    // One that no page was at.
    t.tell(stored(bank, its("planted")));
    t.tell(wanted(shop));
    t.was_told(json!({ "site": { "site": shop, "all": its("one") } }));

    again(&mut t, true);
    t.tell(wanted(bank));
    t.was_told(json!({ "site": { "site": bank } }));
    t.tell(wanted(shop));
    t.was_told(json!({ "site": { "site": shop, "all": its("one") } }));
    // The host hears nothing of it.
    assert!(!t.heard.iter().any(|h| h.to_string().contains("token")), "{:?}", t.heard);

    // What can't be written is asked for again, and nothing older is left.
    let folder = t.data.path().join("browser-sites");
    std::fs::remove_dir_all(&folder).unwrap();
    std::fs::write(&folder, "").unwrap();
    t.tell(json!({ "says": { "said": "arrived", "url": "https://shop.test/" } }));
    t.tell(stored(shop, its("two")));
    t.was_told(json!({ "site-again": { "site": shop } }));
    std::fs::remove_file(&folder).unwrap();
    t.tell(stored(shop, its("three")));
    t.tell(wanted(shop));
    t.was_told(json!({ "site": { "site": shop, "all": its("three") } }));

    // Cleared, also of what the engine still says.
    t.notice(json!({ "kind": "web", "clear": 7 }));
    t.until("cleared", |t| {
        t.heard.contains(&json!({ "kind": "web", "cleared": 7, "error": null }))
    });
    assert!(!folder.exists());

    // Without a keychain nothing is kept, not even unsealed, and the user is told.
    again(&mut t, false);
    t.tell(json!({ "says": { "said": "arrived", "url": "https://shop.test/" } }));
    t.tell(stored(shop, its("one")));
    t.tell(wanted(shop));
    t.calm();
    assert!(t.heard.iter().any(|h| h["unkept"].is_string()), "{:?}", t.heard);
    t.engines.close();
    assert!(!folder.exists());
}

fn what_an_extension_stores_is_there_with_the_next_engine_until_it_is_removed() {
    let mut t = Trial::new();
    t.engines.close();
    t.pump();
    t.kind = "web";
    let keys: Arc<CredentialStore> = Store::new().unwrap();
    // What each has when its engine starts.
    let again = |t: &mut Trial, keychain: bool, run: u64| {
        t.engines.close();
        t.pump();
        t.heard.clear();
        t.engines = Engines::new(std::env::current_exe().unwrap(), t.data.path());
        t.engines
            .sealed_with(keychain.then(|| Arc::new(Keychain::in_store(keys.clone(), "NeuralGTR test"))));
        let proxy = json!({ "address": "127.0.0.1:9", "user": "u", "password": "p" });
        let extensions = json!([{ "folder": "/data/one", "sum": "1" }, { "folder": "/data/two", "sum": "2" }]);
        t.notice(json!({ "kind": "web", "run": run, "start": { "pages": "web", "proxy": proxy, "extensions": extensions } }));
        let is = |h: &Value| h["said"]["said"] == "ready";
        t.until("the engine", |t| t.heard.iter().any(is));
        let said = t.heard.iter().find(|h| is(h)).unwrap();
        assert_eq!(said["run"], run);
        [0, 1].map(|n| said["said"]["extensions"][n]["kept"].clone())
    };
    let its = |value: &str| json!({ "local": { "token": value }, "sync": {} });
    let stored = |n: u64, all: Value| json!({ "says": { "said": "extension-stored", "n": n, "all": all } });
    assert_eq!(again(&mut t, true, 1), [Value::Null, Value::Null]);
    t.tell(stored(0, its("a")));
    t.tell(stored(1, its("b")));
    t.tell(stored(7, its("nobody's")));
    assert_eq!(again(&mut t, true, 2), [its("a"), its("b")]);
    // Without a keychain none is kept, and what there was stays.
    assert_eq!(again(&mut t, false, 3), [Value::Null, Value::Null]);
    t.tell(stored(0, its("lost")));
    assert_eq!(again(&mut t, true, 4), [its("a"), its("b")]);
    // Removed, also when its engine still says something.
    t.notice(json!({ "kind": "web", "forget": "one" }));
    let folder = t.data.path().join("browser-extension-settings");
    t.until("one is gone", |_| std::fs::read_dir(&folder).unwrap().count() == 2);
    t.tell(stored(0, its("late")));
    assert_eq!(again(&mut t, true, 5), [Value::Null, its("b")]);
    // Neither the host nor the disk tells anybody.
    assert!(!t.heard.iter().any(|h| h["said"]["said"] == "extension-stored"), "{:?}", t.heard);
    t.notice(json!({ "kind": "web", "clear": 7 }));
    t.until("cleared", |t| {
        t.heard.contains(&json!({ "kind": "web", "cleared": 7, "error": null }))
    });
    assert!(!folder.exists());
}

/// Its engine may have been taken over, and would write what websites get.
fn the_engine_of_the_users_own_pages_writes_no_cookies() {
    let mut t = Trial::new();
    t.engines
        .sealed_with(Some(Arc::new(Keychain::in_store(Store::new().unwrap(), "NeuralGTR test"))));
    let its = json!([{ "name": "a", "value": "b", "domain": "shop.test", "path": "/", "expires": 9e9 }]);
    t.tell(json!({ "has": its }));
    t.tell(json!({ "ends-with": its }));
    t.calm();
    t.engines.close();
    t.pump();
    assert_eq!(std::fs::read_dir(t.data.path()).unwrap().count(), 0);
    assert!(!t.heard.iter().any(|h| h["unkept"].is_string() || h["said"]["said"] == "cookies"));
}

fn an_engine_that_is_not_there_has_ended() {
    let mut t = Trial::new();
    t.engines = Engines::new("/nothing/here".into(), t.data.path());
    t.start();
    t.until("the end", |t| t.heard.contains(&json!({ "kind": "local", "ended": true })));
}

/// What an app was built with, and its data folder with that engine in it already, or without.
fn fetched(there: bool) -> (Engines, TempDir) {
    let name = if cfg!(windows) { "engine.exe" } else { "engine" };
    let program = std::fs::read(std::env::current_exe().unwrap()).unwrap();
    let list = format!(
        "{} {} x {name}
",
        sum(&program),
        program.len()
    );
    let part = json!({ "name": "engine", "version": "1", "file": "engine", "size": 9, "sha256": "0".repeat(64), "unpacked": program.len(), "list": sum(list.as_bytes()) });
    let pins = json!({ "trial": true, "program": name, "parts": [part] }).to_string();
    // Nobody is there to ask.
    let from = format!("http://{}", TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap());
    let config = Config::new(&from, &pins).unwrap();
    let data = tempfile::tempdir().unwrap();
    if there {
        let dir = data.path().join("browser-engine").join(config.id());
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(std::env::current_exe().unwrap(), dir.join(name)).unwrap();
        std::fs::write(dir.join("engine.txt"), list).unwrap();
    }
    (Engines::fetched(config, data.path(), || None), data)
}

fn an_engine_that_was_fetched_is_started_and_needs_nobody() {
    let mut t = Trial::new();
    let (engines, _data) = fetched(true);
    // What the usual one said doesn't count.
    t.engines.close();
    t.engines = engines;
    t.pump();
    t.heard.clear();
    t.start();
    t.until("the engine", |t| t.heard.iter().any(|h| h["said"]["said"] == "ready"));
    t.page(1, "v1");
    t.engines.close();
}

/// The one in the package, as it was packed or changed since.
fn an_engine_from_the_package_is_started_only_as_it_was_packed(made: fn(Packed, &Path) -> Engines) {
    let dir = tempfile::tempdir().unwrap();
    let path = if cfg!(target_os = "macos") {
        "ngtr-browser.app/Contents/MacOS/ngtr-browser"
    } else if cfg!(windows) {
        "ngtr-browser/ngtr-browser.exe"
    } else {
        "ngtr-browser/ngtr-browser"
    };
    let program = dir.path().join(path);
    std::fs::create_dir_all(program.parent().unwrap()).unwrap();
    std::fs::copy(std::env::current_exe().unwrap(), &program).unwrap();
    let bytes = std::fs::read(&program).unwrap();
    let list = format!("{} {} x {path}\n", sum(&bytes), bytes.len());
    std::fs::write(dir.path().join("files.txt"), &list).unwrap();
    let packed = Packed::new(dir.path().to_owned(), &sum(list.as_bytes()));

    let mut t = Trial::new();
    // What the usual one said doesn't count.
    t.engines.close();
    t.engines = made(packed, t.data.path());
    t.pump();
    t.heard.clear();
    t.start();
    t.until("the engine", |t| t.heard.iter().any(|h| h["said"]["said"] == "ready"));
    t.page(1, "v1");

    std::fs::write(program.with_file_name("another"), "").unwrap();
    t.engines.stop(&t.window);
    t.pump();
    t.heard.clear();
    t.start();
    t.until("the end", |t| t.heard.contains(&json!({ "kind": "local", "ended": true })));
    t.shows(Some("v1"));
    t.reads("Install the app again");
    assert!(t.s.click("#engine-again").is_err(), "another try finds the same files");
    t.engines.close();
}

/// For an app in a sandbox of its own: nothing is started but the starter beside the engine, and that only when the files are as packed.
#[cfg(unix)]
fn one_outside_is_started_by_the_starter_beside_it() {
    static ASKED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
    an_engine_from_the_package_is_started_only_as_it_was_packed(|packed, data| {
        let through = |starter: &Path| {
            ASKED.lock().unwrap().push(starter.to_owned());
            // The real one starts what lies beside it, too, and without its own environment (ngtr-engine's tests/process.rs).
            let mut beside = std::process::Command::new(starter.with_file_name("ngtr-browser"));
            beside.env_clear();
            beside
        };
        Engines::packed_through(packed, through, data)
    });
    let asked = ASKED.lock().unwrap();
    assert_eq!(asked.len(), 1, "never for files that were changed");
    assert!(asked[0].is_absolute() && asked[0].ends_with("ngtr-engine-starter"));
}

fn sum(bytes: &[u8]) -> String {
    digest(&SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn one_that_cannot_be_fetched_has_ended_and_the_user_is_told_why() {
    let mut t = Trial::new();
    let (engines, _data) = fetched(false);
    t.engines = engines;
    t.start();
    t.until("the end", |t| t.heard.contains(&json!({ "kind": "local", "ended": true })));
    t.shows(Some("v1"));
    t.reads("Check your internet connection");
    // The user's no holds until they take it back, whoever asks. Another reason has taken its place then.
    t.engines.asked(FetchAsk::Cancel);
    t.heard.clear();
    t.stage.say(Msg::EngineFetch(Fetched::Failed(Why::Cancelled)));
    t.start();
    t.until("the end again", |t| t.heard.contains(&json!({ "kind": "local", "ended": true })));
    t.reads("You cancelled the download");
    t.engines.asked(FetchAsk::Again);
    t.reads("Check your internet connection");
    // Nobody waits for it any more once the host is another one.
    t.heard.clear();
    t.start();
    t.engines.stop(&t.window);
    std::thread::sleep(Duration::from_millis(500));
    t.pump();
    assert_eq!(t.heard, [] as [Value; 0]);
}

fn the_user_sees_the_download_and_may_end_it() {
    let mut t = Trial::new();
    t.shows(Some("v1"));
    let mb = 1 << 20;
    t.stage.say(Msg::EngineFetch(Fetched::Downloading {
        got: 30 * mb,
        of: 120 * mb,
    }));
    t.reads("30 MB of 120 MB");
    t.s.click("#engine-cancel").unwrap();
    t.s.settle();
    assert!(t.stage.take().iter().any(|o| matches!(o, Out::Engine(FetchAsk::Cancel))));
    t.stage.say(Msg::EngineFetch(Fetched::Waiting {
        why: Wait::Metered,
        got: 30 * mb,
        of: 120 * mb,
    }));
    t.reads("metered");
    t.s.click("#engine-anyway").unwrap();
    t.s.settle();
    assert!(t.stage.take().iter().any(|o| matches!(o, Out::Engine(FetchAsk::Anyway))));
    t.stage.say(Msg::EngineFetch(Fetched::Failed(Why::Full(600 * mb))));
    t.reads("600 MB have to be free");
    t.s.click("#engine-again").unwrap();
    t.s.settle();
    let all = t.stage.take();
    assert!(all.iter().any(|o| matches!(o, Out::Engine(FetchAsk::Again))));
    assert!(
        all.iter()
            .any(|o| matches!(o, Out::Call(_, _, Some(arg)) if arg.to_string().contains("http://localhost:3000/")))
    );
    t.stage.say(Msg::EngineFetch(Fetched::Ready));
    t.s.settle();
    assert!(t.s.click("#engine-again").is_err());
}

/// The host's part and the window's for the app's own pages.
struct OwnTrial {
    s: Session,
    stage: Stage,
    engines: Engines,
    said: Receiver<Value>,
    msgs: Receiver<Msg>,
    host: ToHost,
    window: ToWindow,
    _data: TempDir,
}

const PYTHON: &str = "<!doctype html><p>python</p>";

impl OwnTrial {
    fn new(program: PathBuf) -> OwnTrial {
        OwnTrial::with(program, ngtr_app::chats_sample::start())
    }

    fn with(program: PathBuf, chats: Value) -> OwnTrial {
        let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
        let mut s = everglass::test(Windows::new("en", desk, Saved::default(), Box::new(|_| {})));
        s.settle();
        let data = tempfile::tempdir().unwrap();
        let engines = Engines::new(program, data.path());
        let ((said, heard), (msg, msgs)) = (channel(), channel());
        let (said, msg) = (Mutex::new(said), Mutex::new(msg));
        let host: ToHost = Arc::new(move |v| drop(said.lock().unwrap().send(v)));
        let window: ToWindow = Arc::new(move |m| drop(msg.lock().unwrap().send(m)));
        assert!(engines.own_pages(&host, &window).is_none(), "it is off until the app says so");
        engines.draw_own();
        stage.say(Msg::OwnPages(engines.own_pages(&host, &window).unwrap()));
        stage.say(Msg::Reply(Tag::Python, Ok(json!({ "page": PYTHON }))));
        s.settle();
        stage.take();
        OwnTrial {
            s,
            stage,
            engines,
            said: heard,
            msgs,
            host,
            window,
            _data: data,
        }
    }

    /// Until this is there. Gives all that the window told the host.
    fn until(&mut self, what: &str, there: impl Fn(&mut OwnTrial, &[(String, Value)]) -> bool) -> Vec<(String, Value)> {
        let since = Instant::now();
        let mut calls = Vec::new();
        loop {
            while let Ok(said) = self.said.try_recv() {
                assert_eq!(
                    said,
                    json!({ "kind": "own", "wanted": true }),
                    "the host hears nothing of these pages"
                );
                let proxy = json!({ "address": "127.0.0.1:9", "user": "u", "password": "p" });
                let start = json!({ "kind": "own", "start": { "pages": "own", "proxy": proxy } });
                self.engines.told(start, &self.host, &self.window);
            }
            while let Ok(msg) = self.msgs.try_recv() {
                self.stage.say(msg);
            }
            self.s.wait(0.01);
            calls.extend(self.stage.take().into_iter().filter_map(|o| match o {
                Out::Call(_, channel, arg) => Some((channel.to_owned(), arg.unwrap_or_default())),
                _ => None,
            }));
            if there(self, &calls) {
                return calls;
            }
            assert!(
                since.elapsed() < Duration::from_secs(20),
                "it never came: {what}\n{calls:?}\n{}",
                self.s.look()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn python(&mut self, order: Value) {
        self.stage.say(Msg::Notice("app:python".into(), order));
        self.s.settle();
    }

    /// Beside a page in the canvas, which is shown when it is run.
    fn beside(html: &str) -> OwnTrial {
        let mut chats = ngtr_app::chats_sample::talk();
        chats["canvas"] = ngtr_app::chats_sample::canvas(true);
        chats["canvas"]["language"] = json!("html");
        chats["canvas"]["content"] = json!(html);
        OwnTrial::with(std::env::current_exe().unwrap(), chats)
    }

    /// What this run gave.
    fn ran(&mut self, id: i32) -> Value {
        let is = |(c, a): &(String, Value)| c == "app:python-done" && a["id"] == id;
        let calls = self.until(&format!("the end of run {id}"), |_, calls| calls.iter().any(is));
        calls.into_iter().find(is).unwrap().1["output"].take()
    }
}

fn able(calls: &[(String, Value)]) -> Option<bool> {
    let its = calls.iter().find(|(c, _)| c == "app:python")?;
    its.1["able"].as_bool()
}

fn the_apps_own_pages_are_the_engines_and_hear_what_they_are_told() {
    let mut t = OwnTrial::new(std::env::current_exe().unwrap());
    // Told before there is an engine. The page gets it once it is there.
    t.python(json!({ "id": 7, "code": "1" }));
    assert!(t.s.find("#python-0").is_ok() || t.s.find("#python-1").is_ok());
    assert!(t.s.pages().is_empty(), "the system's web view has no part in it");
    let calls = t.until("the answer", |_, calls| calls.iter().any(|(c, _)| c == "app:python-done"));
    let done = calls.iter().find(|(c, _)| c == "app:python-done").unwrap();
    assert_eq!((&done.1["id"], &done.1["output"]), (&json!(7), &json!("1")));
    // Another run goes to the page that is there.
    t.python(json!({ "id": 8, "code": "2" }));
    t.until("the second", |_, calls| {
        calls.iter().any(|(c, a)| c == "app:python-done" && a["id"] == 8)
    });
    t.engines.close();
}

fn one_of_the_apps_own_pages_is_closed_once_it_is_not_on_screen() {
    let mut t = OwnTrial::beside("<h1>Tides</h1>");
    t.python(json!({ "id": 1, "code": "WAITS" }));
    t.s.click("#canvas-run").unwrap();
    // Its place is there before the engine is. Only its picture says that the engine has it.
    t.until("the preview", |t, _| painted(&mut t.s, "#peek-page-1"));
    // Drawn again and again, it stays the same page.
    for _ in 0..20 {
        let calls = t.until("a moment", |_, _| true);
        assert!(
            !calls.iter().any(|(c, _)| c == "app:python-done"),
            "it was closed while it was seen"
        );
    }
    t.s.click("#peek-close").unwrap();
    t.ran(1);
    t.engines.close();
}

fn one_of_the_apps_own_pages_that_is_closed_before_the_engine_began_never_opens() {
    let mut t = OwnTrial::beside("<h1>Tides</h1>");
    t.python(json!({ "id": 1, "code": "PAGES" }));
    t.s.click("#canvas-run").unwrap();
    t.s.find("#peek-page-1").unwrap();
    t.s.click("#peek-close").unwrap();
    t.s.settle();
    // The engine starts only now, as nobody passed on before that it is wanted.
    assert_eq!(t.ran(1), "1", "only the page for Python");
    t.engines.close();
}

fn a_link_in_a_preview_of_the_engine_is_asked_about_too() {
    let mut t = OwnTrial::beside("<h1>LINKED</h1>");
    t.s.click("#canvas-run").unwrap();
    t.until("the question", |t, _| t.s.find("#peek-yes").is_ok());
    assert!(t.s.look().contains("https://example.test/tides"), "{}", t.s.look());
    t.s.click("#peek-yes").unwrap();
    assert_eq!(t.s.opened(), ["https://example.test/tides"]);
    t.engines.close();
}

fn one_of_the_apps_own_pages_that_is_closed_while_it_opens_is_closed_once_it_is_there() {
    let mut t = OwnTrial::beside("<h1>HELD</h1>");
    t.python(json!({ "id": 1, "code": "1" }));
    t.ran(1);
    t.s.click("#canvas-run").unwrap();
    t.s.find("#peek-page-1").unwrap();
    t.s.click("#peek-close").unwrap();
    t.s.settle();
    // The page comes with this run, which is done once that page is closed.
    t.python(json!({ "id": 2, "code": "WAITS" }));
    t.ran(2);
    t.engines.close();
}

fn one_of_the_apps_own_pages_that_ends_is_followed_by_a_new_one(how: &str) {
    let mut t = OwnTrial::new(std::env::current_exe().unwrap());
    let page = json!({ "page": format!("<!doctype html><p>{how}</p>") });
    t.stage.say(Msg::Reply(Tag::Python, Ok(page)));
    t.s.settle();
    t.python(json!({ "id": 1, "code": "1" }));
    // The host ends what ran, and gives the page once more.
    let calls = t.until("its end", |_, calls| able(calls).is_some());
    assert_eq!(able(&calls), Some(true));
    t.stage.say(Msg::Reply(Tag::Python, Ok(json!({ "page": PYTHON }))));
    t.s.settle();
    t.python(json!({ "id": 2, "code": "2" }));
    t.until("the next run", |_, calls| {
        calls.iter().any(|(c, a)| c == "app:python-done" && a["id"] == 2)
    });
    t.engines.close();
}

fn without_an_engine_the_app_says_that_it_has_no_pages() {
    let mut t = OwnTrial::new("/nowhere/ngtr-browser".into());
    t.python(json!({ "id": 1, "code": "1" }));
    let calls = t.until("the end", |_, calls| able(calls).is_some());
    assert_eq!(able(&calls), Some(false));
    t.engines.close();
}

/// A copy of this program by one of the engine's names is always the engine that is played. With the user's environment it was started wrongly, and ends:
/// it must never run the tests, which would copy and start it again without end.
fn is_engine() -> bool {
    let bare = std::env::var_os("PATH").is_none();
    if std::env::current_exe()
        .unwrap()
        .file_stem()
        .is_some_and(|name| name == "ngtr-browser" || name == "engine")
        && !bare
    {
        eprintln!("The engine got the whole environment.");
        std::process::exit(1);
    }
    bare
}

fn main() {
    if is_engine() {
        return played();
    }
    std::thread::scope(|s| {
        s.spawn(a_page_is_drawn_where_it_is_seen_and_hidden_where_not);
        s.spawn(a_page_is_in_one_window_only);
        s.spawn(what_a_person_does_reaches_the_page);
        s.spawn(the_keys_for_tabs_are_the_browsers_while_its_page_has_the_keyboard);
        s.spawn(a_page_or_an_engine_that_is_gone_is_gone_from_the_window);
        s.spawn(what_a_page_plays_is_played_here_until_it_is_over);
        s.spawn(the_app_waits_for_an_engine_that_was_told_to_end_before);
        s.spawn(what_websites_keep_is_there_after_a_restart_until_it_is_cleared);
        s.spawn(what_websites_store_is_there_when_they_are_opened_again);
        s.spawn(what_an_extension_stores_is_there_with_the_next_engine_until_it_is_removed);
        s.spawn(the_engine_of_the_users_own_pages_writes_no_cookies);
        s.spawn(an_engine_that_is_not_there_has_ended);
        s.spawn(an_engine_that_was_fetched_is_started_and_needs_nobody);
        s.spawn(|| an_engine_from_the_package_is_started_only_as_it_was_packed(Engines::packed));
        #[cfg(unix)]
        s.spawn(one_outside_is_started_by_the_starter_beside_it);
        s.spawn(one_that_cannot_be_fetched_has_ended_and_the_user_is_told_why);
        s.spawn(the_user_sees_the_download_and_may_end_it);
        s.spawn(the_apps_own_pages_are_the_engines_and_hear_what_they_are_told);
        s.spawn(one_of_the_apps_own_pages_is_closed_once_it_is_not_on_screen);
        s.spawn(one_of_the_apps_own_pages_that_is_closed_before_the_engine_began_never_opens);
        s.spawn(a_link_in_a_preview_of_the_engine_is_asked_about_too);
        s.spawn(one_of_the_apps_own_pages_that_is_closed_while_it_opens_is_closed_once_it_is_there);
        s.spawn(|| one_of_the_apps_own_pages_that_ends_is_followed_by_a_new_one("CRASHES"));
        s.spawn(|| one_of_the_apps_own_pages_that_ends_is_followed_by_a_new_one("REFUSED"));
        s.spawn(without_an_engine_the_app_says_that_it_has_no_pages);
    });
    println!("The browser engine's pages in the window: 23 tests passed");
}
