//! The panel's Browser tab, with the host played: it says how the browser is (`code:browser-state`) and what its pages do
//! (`app:web`), as `desktop/src/code/browser.ts` and `desktop/src/app-host/web-view.ts` do.

use everglass::agent::Session;
use everglass::prelude::*;
use everglass::{Across, Cookie};
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, chats_sample};
use ngtr_client::State;
use serde_json::{Value, json};

struct Played {
    s: Session,
    stage: Stage,
    /// The project whose browser it is.
    project: String,
}

const SIZES: [&str; 3] = ["size 1280x860", "size 1100x720, dark", "size 375x812"];

fn tab(id: &str, kind: &str, title: &str, url: &str) -> Value {
    json!({ "id": id, "kind": kind, "title": title, "url": url, "loading": false, "audible": false, "muted": false })
}

impl Played {
    fn new(size: &str) -> Self {
        let (desk, stage) = sample::desk("en", sample::view());
        let mut s = everglass::test(desk);
        s.set(size).unwrap();
        s.settle();
        Self::on(s, stage)
    }

    /// In an app that has chats too, and so settings.
    fn beside_chats() -> Self {
        let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
        let mut s = everglass::test(desk);
        s.settle();
        s.click("#to-code").unwrap();
        s.settle();
        Self::on(s, stage)
    }

    fn on(mut s: Session, stage: Stage) -> Self {
        stage.take();
        s.click("#side-browser").unwrap();
        s.settle();
        let project = stage
            .take()
            .into_iter()
            .find_map(|o| match o {
                Out::Call(_, "code:browser-view", Some(arg)) if arg["op"] == "state" => arg["project"].as_str().map(str::to_owned),
                _ => None,
            })
            .expect("it asks how the browser is");
        Played { s, stage, project }
    }

    fn say(&mut self, channel: &str, data: Value) {
        self.stage.say(Msg::Notice(channel.into(), data));
        self.s.settle();
    }

    /// Says how the browser is: nothing open, but for what `more` has.
    fn is(&mut self, more: Value) {
        let mut state = json!({
            "project": self.project, "open": false, "url": "", "title": "", "loading": false, "canGoBack": false, "canGoForward": false,
            "tabs": [], "active": null, "kind": null, "zoom": 100, "downloads": [], "held": false,
        });
        state.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        self.say("code:browser-state", state);
    }

    /// One tab with this page in it, which there is a view for.
    fn page(&mut self, kind: &str, url: &str, more: Value) {
        let way = (kind == "web").then(|| json!({ "host": "127.0.0.1", "port": 9, "user": "u", "password": "the-ways-password" }));
        self.say(
            "app:web",
            json!({ "id": "v1", "do": "open", "kind": kind, "url": url, "root": "/tmp", "way": way }),
        );
        let mut state =
            json!({ "open": true, "url": url, "tabs": [tab("t1", kind, "My shop", url)], "active": "t1", "view": "v1", "kind": kind });
        state.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        self.is(state);
    }

    fn press(&mut self, what: &str) {
        self.s.click(what).unwrap_or_else(|e| panic!("{what}: {e:?}\n{}", self.s.look()));
        self.s.settle();
    }

    /// What the panel asked of the host since the last time, without the project.
    fn asked(&self) -> Vec<Value> {
        self.calls("code:browser-view", "project")
    }

    /// What it said about its pages.
    fn said(&self) -> Vec<Value> {
        self.calls("app:web-said", "")
    }

    fn calls(&self, named: &str, without: &str) -> Vec<Value> {
        let all = self.stage.take().into_iter().filter_map(|o| match o {
            Out::Call(_, channel, Some(mut arg)) if channel == named => {
                arg.as_object_mut().unwrap().remove(without);
                Some(arg)
            }
            _ => None,
        });
        all.collect()
    }

    fn tall(&mut self, page: &str) -> f64 {
        self.s.find(&format!("#web-page-{page}")).unwrap().rect.height()
    }
}

#[test]
fn a_new_tab_says_what_it_is_for_and_opens_what_is_typed() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.is(json!({ "localOnly": true }));
        assert!(p.s.look().contains("localhost:3000 or just 3000"), "{size}: {}", p.s.look());
        assert_eq!(p.s.audit(), [], "{size}");
        p.asked();
        p.s.fill("#browser-address", "3000").unwrap();
        p.s.step("key Enter").unwrap();
        p.s.settle();
        assert_eq!(p.asked(), [json!({ "op": "open", "url": "3000", "newTab": false })]);
    }
}

#[test]
fn a_page_is_in_the_panel_and_what_happens_in_it_is_told() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.page("local", "http://localhost:3000/", json!({ "canGoBack": true, "localOnly": true }));
        let page = p.s.find("#web-page-v1-0").unwrap().rect;
        let bar = p.s.find("#browser-address").unwrap().rect;
        let panel = p.s.find("#panel").unwrap().rect;
        assert!(page.width() > 300.0 && page.height() > 300.0, "{size}: {page:?}");
        assert!(
            page.y0 >= bar.y1 && page.x0 >= panel.x0 && page.x1 <= panel.x1 && page.y1 <= panel.y1,
            "{size}: {page:?} in {panel:?}"
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.said();
        let at = everglass::WebAt {
            url: "http://localhost:3000/a".into(),
            loading: false,
            back: true,
            forward: false,
        };
        p.s.page("#web-page-v1-0", WebEvent::Arrived("http://localhost:3000/a".into()))
            .unwrap();
        p.s.page("#web-page-v1-0", WebEvent::At(at)).unwrap();
        p.s.page("#web-page-v1-0", WebEvent::Loaded).unwrap();
        let said = p.said();
        assert_eq!(
            said,
            [
                json!({ "id": "v1", "is": "arrived", "url": "http://localhost:3000/a" }),
                json!({ "id": "v1", "is": "at", "url": "http://localhost:3000/a", "loading": false, "back": true, "forward": false }),
                json!({ "id": "v1", "is": "loaded" }),
            ],
            "{size}"
        );
        p.press("#browser-back");
        assert_eq!(p.asked(), [json!({ "op": "back" })]);
        assert_eq!(p.s.pages(), [], "the host decides, and says so");
        p.say("app:web", json!({ "id": "v1", "do": "back" }));
        p.say("app:web", json!({ "id": "v1", "do": "run", "n": 4, "script": "return 1" }));
        let run = WebDo::Run {
            id: 4,
            script: "return 1".into(),
        };
        assert_eq!(p.s.pages(), [WebDo::Back, run]);
    }
}

#[test]
fn a_page_goes_on_unseen_with_the_panel_closed() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.page("local", "http://localhost:3000/", json!({}));
        let id = |p: &mut Played| p.s.find("#web-page-v1-0").unwrap().id;
        let first = id(&mut p);
        p.press("#side-files");
        assert_eq!(p.tall("v1-0"), 0.0, "{size}");
        p.press("#side-browser");
        assert!(p.tall("v1-0") > 300.0, "{size}");
        p.press("#close-panel");
        assert_eq!(p.tall("v1-0"), 0.0, "{size}");
        assert!(!p.s.look().contains("Inspector"), "{size}: {}", p.s.look());
        assert_eq!(
            id(&mut p),
            first,
            "{size}: another element would be another page, which begins anew"
        );
        // Nor when the window is made wide or narrow.
        for other in SIZES {
            p.s.set(other).unwrap();
            p.s.settle();
            assert_eq!(id(&mut p), first, "{size} to {other}");
        }
    }
}

#[test]
fn a_page_goes_nowhere_it_may_not() {
    let mut p = Played::new(SIZES[0]);
    p.page("local", "http://localhost:3000/", json!({}));
    let page = "#web-page-v1-0";
    assert!(p.s.page_asks(page, WebAsk::Go("http://127.0.0.1:4000/".into())).unwrap());
    for ask in [
        WebAsk::Go("https://example.com/".into()),
        WebAsk::Go("file:///etc/passwd".into()),
        WebAsk::Camera,
    ] {
        assert!(!p.s.page_asks(page, ask.clone()).unwrap(), "{ask:?}");
    }
    p.said();
    p.s.page(page, WebEvent::Refused(WebAsk::Go("https://example.com/".into())))
        .unwrap();
    assert_eq!(p.said(), [json!({ "id": "v1", "is": "refused", "url": "https://example.com/" })]);
    // Not even when the host says so.
    for to in ["https://example.com/", "file:///etc/passwd"] {
        p.say("app:web", json!({ "id": "v1", "do": "go", "url": to }));
        assert_eq!(p.s.pages(), [], "{to}");
        assert_eq!(p.said(), [json!({ "id": "v1", "is": "refused", "url": to })]);
    }
    // The project's files are another kind of page, with a view of its own.
    p.say("app:web", json!({ "id": "v1", "do": "go", "url": "app://page/a.html" }));
    assert!(p.s.find("#web-page-v1-0").is_err());
    assert!(p.s.find("#web-page-v1-1").is_ok());
}

#[test]
fn a_website_goes_to_websites_and_says_nothing_of_its_way() {
    let mut p = Played::new(SIZES[0]);
    p.page("web", "https://example.com/", json!({}));
    let page = "#web-page-v1-0";
    assert!(p.s.page_asks(page, WebAsk::Go("https://other.example/".into())).unwrap());
    for ask in [
        WebAsk::Go("http://localhost:3000/".into()),
        WebAsk::Go("http://127.0.0.1/".into()),
        WebAsk::Go("app://page/a.html".into()),
        WebAsk::Download("https://example.com/a.zip".into()),
        WebAsk::Microphone,
    ] {
        assert!(!p.s.page_asks(page, ask.clone()).unwrap(), "{ask:?}");
    }
    assert!(!p.s.look().contains("the-ways-password"));
    // A window it wants after a press is for the host to judge.
    p.said();
    assert!(!p.s.page_asks(page, WebAsk::Window("http://localhost:3000/".into())).unwrap());
    assert!(p.s.page_asks(page, WebAsk::Window("https://more.example/".into())).unwrap());
    let window = WebEvent::Window {
        id: 7,
        url: "https://more.example/".into(),
    };
    p.s.page(page, window).unwrap();
    let told = json!({ "id": "v1", "is": "window", "url": "https://more.example/", "pressed": true, "window": 7 });
    assert_eq!(p.said().last(), Some(&told));
    // It gets a view of its own when the host says so, with the same rules.
    p.say(
        "app:web",
        json!({ "id": "v3", "do": "opened", "of": "v1", "window": 7, "url": "https://more.example/", "root": "/" }),
    );
    let child = "#web-page-v3-0";
    assert!(!p.s.page_asks(child, WebAsk::Go("http://localhost:3000/".into())).unwrap());
    p.said();
    p.s.page(child, WebEvent::Closed).unwrap();
    assert_eq!(p.said(), [json!({ "id": "v3", "is": "closed" })]);
    // One without its way out isn't there at all.
    p.say(
        "app:web",
        json!({ "id": "v2", "do": "open", "kind": "web", "url": "https://example.com/", "root": "/", "way": null }),
    );
    assert!(p.s.find("#web-page-v2-0").is_err());
}

#[test]
fn a_window_only_comes_from_a_website() {
    let mut p = Played::new(SIZES[0]);
    p.page("local", "http://localhost:3000/", json!({}));
    p.said();
    // Without the page that opened it there is no way out for it, and so no view.
    for of in ["v1", "nobody"] {
        p.say(
            "app:web",
            json!({ "id": "v3", "do": "opened", "of": of, "window": 7, "url": "https://more.example/", "root": "/" }),
        );
        assert!(p.s.find("#web-page-v3-0").is_err(), "{of}");
        assert_eq!(p.said(), [json!({ "id": "v3", "is": "refused", "url": "https://more.example/" })]);
    }
}

#[test]
fn the_profile_is_cleared_and_given_cookies_by_a_page_nobody_sees() {
    let mut p = Played::new(SIZES[0]);
    let way = json!({ "host": "127.0.0.1", "port": 9, "user": "u", "password": "the-ways-password", "extensions": [] });
    p.say("app:web", json!({ "id": "k", "do": "keep", "way": way }));
    let page = "#web-page-k-0";
    assert_eq!(p.tall("k-0"), 0.0);
    p.s.pages();
    let cookie = json!({ "site": "a.example", "below": true, "name": "s", "value": "a secret", "path": "/p", "secure": true, "hidden": true, "across": "links", "until": 9 });
    p.say("app:web", json!({ "id": "k", "do": "cookies", "n": 1, "cookies": [cookie] }));
    p.say("app:web", json!({ "id": "k", "do": "clear", "n": 2 }));
    let cookie = Cookie {
        below: true,
        path: "/p".into(),
        hidden: true,
        across: Some(Across::Links),
        until: Some(9),
        ..Cookie::new("a.example", "s", "a secret")
    };
    let cookies = WebDo::Cookies {
        id: 1,
        cookies: vec![cookie],
    };
    assert_eq!(p.s.pages(), [cookies, WebDo::Clear(2)]);
    assert!(!p.s.look().contains("a secret"));
    p.said();
    let done = |id, done| WebEvent::Cleared { id, done };
    for event in [
        WebEvent::Cookies { id: 1, refused: vec![0] },
        done(2, Ok(())),
        done(3, Err("Busy".into())),
        WebEvent::Extensions(vec![Ok("One".into()), Err("No".into())]),
    ] {
        p.s.page(page, event).unwrap();
    }
    assert_eq!(
        p.said(),
        [
            json!({ "id": "k", "is": "answer", "n": 1, "refused": [0] }),
            json!({ "id": "k", "is": "answer", "n": 2 }),
            json!({ "id": "k", "is": "answer", "n": 3, "error": "Busy" }),
            json!({ "id": "k", "is": "extensions", "all": [{ "name": "One" }, { "error": "No" }] }),
        ]
    );
}

#[test]
fn a_website_that_opens_nowhere_here_opens_outside_when_pressed() {
    let mut p = Played::beside_chats();
    p.is(json!({ "localOnly": true }));
    p.s.fill("#browser-address", "example.com/a").unwrap();
    p.s.step("key Enter").unwrap();
    p.s.settle();
    let state = json!({
        "project": p.project, "open": false, "url": "", "title": "", "loading": false, "canGoBack": false, "canGoForward": false, "tabs": [],
        "active": null, "kind": null, "zoom": 100, "downloads": [], "held": false, "localOnly": true, "elsewhere": "https://example.com/a",
    });
    let tag = p.stage.take().into_iter().find_map(|o| match o {
        Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "open" => Some(tag),
        _ => None,
    });
    p.stage.say(Msg::Reply(tag.unwrap(), Ok(state)));
    p.s.settle();
    assert!(p.s.look().contains("example.com isn’t one of them"), "{}", p.s.look());
    let asked_lock = p.stage.take().into_iter().find_map(|o| match o {
        Out::Call(tag, "engine-lock:get", _) => Some(tag),
        _ => None,
    });
    assert_eq!(p.s.opened(), [] as [&str; 0]);
    p.press("#browser-outside");
    assert_eq!(p.s.opened(), ["https://example.com/a"]);

    // Where the system has to let the engine run first, the page leads to the switch for it.
    assert!(p.s.find("#browser-set-up").is_err());
    let lock = asked_lock.expect("asked how the engine is");
    p.stage.say(Msg::Reply(lock, Ok(json!({ "ok": true, "value": false }))));
    p.s.settle();
    assert_eq!(p.s.audit(), []);
    p.press("#browser-set-up");
    assert!(p.s.find("#engine-lock").is_ok(), "{}", p.s.look());
}

#[test]
fn tabs_are_chosen_muted_and_closed() {
    for size in SIZES {
        let mut p = Played::new(size);
        let mut loud = tab("t2", "web", "Music", "https://music.example/");
        loud["audible"] = true.into();
        let tabs = json!([tab("t1", "local", "", "http://localhost:3000/"), loud]);
        p.page("web", "https://music.example/", json!({ "tabs": tabs, "active": "t2" }));
        assert!(
            p.s.look().contains("localhost:3000"),
            "a tab without a title has its host: {}",
            p.s.look()
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.asked();
        p.press("#browser-tab-mute");
        p.press("#browser-tab-t1-name");
        p.press("#browser-tab-t1-close");
        let ops = [
            json!({ "op": "mute" }),
            json!({ "op": "select", "tab": "t1" }),
            json!({ "op": "close-tab", "tab": "t1" }),
        ];
        assert_eq!(p.asked(), ops);
        p.press("#browser-new");
        assert!(p.s.look().contains("Browse with your agent"));
        assert_eq!(p.tall("v1-0"), 0.0);
        p.s.fill("#browser-address", "news").unwrap();
        p.s.step("key Enter").unwrap();
        p.s.settle();
        assert_eq!(
            p.asked().last(),
            Some(&json!({ "op": "open", "url": "news", "newTab": true })),
            "beside the others"
        );
    }
}

#[test]
fn the_address_offers_what_was_visited() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.is(json!({}));
        p.s.fill("#browser-address", "exa").unwrap();
        p.s.settle();
        let tag = p.stage.take().into_iter().find_map(|o| match o {
            Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "suggest" && arg["query"] == "exa" => Some(tag),
            _ => None,
        });
        let visits = json!([{ "url": "https://example.com/", "title": "Example", "at": 1 }, { "url": "https://exact.example/", "title": "", "at": 1 }]);
        let found = json!({ "does": "search", "engine": "DuckDuckGo", "visits": visits });
        p.stage.say(Msg::Reply(tag.unwrap(), Ok(found)));
        p.s.settle();
        assert!(p.s.look().contains("Search DuckDuckGo for “exa”"), "{}", p.s.look());
        assert_eq!(p.s.audit(), [], "{size}");
        p.s.step("key Down").unwrap();
        p.s.step("key Down").unwrap();
        p.s.step("key Enter").unwrap();
        p.s.settle();
        assert_eq!(
            p.asked(),
            [json!({ "op": "open", "url": "https://exact.example/", "newTab": false })]
        );
        assert!(p.s.find("#browser-suggestions").is_err());
    }
}

#[test]
fn a_suggestion_can_be_pressed() {
    let mut p = Played::new(SIZES[0]);
    p.is(json!({}));
    p.s.fill("#browser-address", "exa").unwrap();
    p.s.settle();
    let tag = p.stage.take().into_iter().find_map(|o| match o {
        Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "suggest" => Some(tag),
        _ => None,
    });
    let found = json!({ "does": "open", "engine": "x", "visits": [{ "url": "https://example.com/", "title": "Example", "at": 1 }] });
    p.stage.say(Msg::Reply(tag.unwrap(), Ok(found)));
    p.s.settle();
    p.press("#browser-suggestion-0");
    assert_eq!(p.asked(), [json!({ "op": "open", "url": "https://example.com/", "newTab": false })]);
}

#[test]
fn words_are_found_in_the_page() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.page("web", "https://example.com/", json!({}));
        p.press("#browser-menu");
        p.press("menu-item \"Find in page\"");
        p.asked();
        p.s.fill("#browser-find", "shoe").unwrap();
        p.s.settle();
        assert_eq!(
            p.asked(),
            [json!({ "op": "find", "text": "shoe", "next": false, "back": false })],
            "{size}"
        );
        p.page("web", "https://example.com/", json!({ "find": { "matches": 3, "at": 2 } }));
        assert!(p.s.look().contains("2 of 3"), "{size}: {}", p.s.look());
        assert_eq!(p.s.audit(), [], "{size}");
        p.press("#browser-find-back");
        assert_eq!(p.asked(), [json!({ "op": "find", "text": "shoe", "next": true, "back": true })]);
        p.page("web", "https://example.com/", json!({ "find": { "matches": 0, "at": 0 } }));
        assert!(p.s.look().contains("No matches"));
        // macOS only says that they are there.
        p.page("web", "https://example.com/", json!({ "find": { "matches": -1, "at": 0 } }));
        assert!(
            !p.s.look().contains("No matches") && !p.s.look().contains("of -1"),
            "{}",
            p.s.look()
        );
        p.press("#browser-find-end");
        assert_eq!(p.asked(), [json!({ "op": "find-stop" })]);
    }
}

#[test]
fn the_user_sees_the_agent_and_can_stop_it() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.page("web", "https://example.com/", json!({ "agent": { "tab": "t1", "busy": true } }));
        assert!(p.s.look().contains("The agent is using this page"), "{size}");
        assert_eq!(p.s.audit(), [], "{size}");
        p.asked();
        p.press("#browser-agent-off");
        assert_eq!(p.asked(), [json!({ "op": "agent", "on": false })]);
        p.page("web", "https://example.com/", json!({ "held": true }));
        assert!(p.s.look().contains("You stopped the agent"));
        assert_eq!(p.s.audit(), [], "{size}");
        p.press("#browser-agent-on");
        assert_eq!(p.asked(), [json!({ "op": "agent", "on": true })]);
    }
}

#[test]
fn the_agents_page_opens_the_panel_only_where_there_is_room() {
    for (size, opens) in [(SIZES[0], true), (SIZES[2], false)] {
        let mut p = Played::new(size);
        p.press("#close-panel");
        p.page("local", "http://localhost:3000/", json!({ "opened": true }));
        assert_eq!(p.tall("v1-0") > 300.0, opens, "{size}");
    }
}

#[test]
fn why_a_page_isnt_there_is_said_in_its_place() {
    for (kind, says, again) in [
        ("certificate", "The connection to bad.example isn’t private", true),
        ("blocked", "bad.example was blocked", false),
        ("notFound", "Can’t find bad.example", true),
        ("offline", "You’re offline", true),
        ("failed", "bad.example didn’t load", true),
    ] {
        let mut p = Played::new(SIZES[0]);
        let problem = json!({ "kind": kind, "url": "https://bad.example/", "code": "ERR" });
        p.page("web", "https://bad.example/", json!({ "problem": problem }));
        assert!(p.s.look().contains(says), "{kind}: {}", p.s.look());
        assert_eq!(p.tall("v1-0"), 0.0, "{kind}");
        assert_eq!(p.s.audit(), [], "{kind}");
        assert_eq!(p.s.find("#browser-again").is_ok(), again, "{kind}");
    }
}

#[test]
fn the_history_and_the_downloads_are_pages_of_the_browser() {
    for size in SIZES {
        let mut p = Played::new(size);
        let downloads = json!([
            { "id": "d1", "name": "a.zip", "site": "example.com", "state": "running", "received": 1_572_864, "total": 3_145_728 },
            { "id": "d2", "name": "b.pdf", "site": "example.com", "state": "done", "received": 2048, "total": 2048 },
            { "id": "d3", "name": "c.exe", "site": "example.com", "state": "done", "received": 2048, "total": 2048, "unmarked": true },
        ]);
        p.page("web", "https://example.com/", json!({ "downloads": downloads }));
        p.press("#browser-downloads");
        assert!(p.s.look().contains("1.5 MB of 3 MB · example.com"), "{size}: {}", p.s.look());
        assert!(
            p.s.look().contains("without the system’s warning · example.com"),
            "{size}: {}",
            p.s.look()
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.asked();
        p.press("#download-d1");
        p.press("#download-d2");
        assert_eq!(
            p.asked(),
            [
                json!({ "op": "download-cancel", "id": "d1" }),
                json!({ "op": "download-show", "id": "d2" })
            ]
        );
        p.press("#browser-menu");
        p.press("menu-item \"History\"");
        let tag = p.stage.take().into_iter().find_map(|o| match o {
            Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "history" => Some(tag),
            _ => None,
        });
        let visits = json!([{ "url": "https://example.com/", "title": "Example", "at": 1_709_197_440_000_i64 }]);
        p.stage.say(Msg::Reply(tag.unwrap(), Ok(visits)));
        p.s.settle();
        assert!(
            p.s.look().contains("Feb 29, 2024") && p.s.look().contains("9:04 AM"),
            "{size}: {}",
            p.s.look()
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.press("#browser-clear-history");
        assert_eq!(p.asked(), [] as [Value; 0], "asked once more first");
        p.press("#browser-clear-sure");
        assert_eq!(p.asked(), [json!({ "op": "history-clear" })]);
    }
}

#[test]
fn a_site_says_what_it_may() {
    for size in SIZES {
        let mut p = Played::new(size);
        p.page("web", "http://example.com/", json!({}));
        p.press("#browser-about");
        let tag = p.stage.take().into_iter().find_map(|o| match o {
            Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "settings" => Some(tag),
            _ => None,
        });
        let info = json!({
            "engine": "x", "engines": [], "sites": [{ "site": "http://example.com", "always": true, "project": "p", "name": "" }],
            "permissions": [{ "site": "http://example.com", "permission": "microphone", "allowed": false }],
        });
        p.stage.say(Msg::Reply(tag.unwrap(), Ok(info)));
        p.s.settle();
        let look = p.s.look();
        assert!(look.contains("The connection isn’t encrypted"), "{size}: {look}");
        assert!(
            look.contains("may always use this site") && look.contains("Microphone: not allowed"),
            "{size}: {look}"
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.press("#browser-forget");
        assert_eq!(p.asked(), [json!({ "op": "forget-site", "site": "http://example.com" })]);
    }
}

fn fine(p: &mut Played, what: &str) {
    let found = p.s.audit_everywhere();
    assert!(found.is_empty(), "{what}: {found:#?}");
}

#[test]
fn it_can_be_read_and_used_everywhere() {
    let mut p = Played::new(SIZES[0]);
    let state = json!({
        "agent": { "tab": "t1", "busy": true }, "notice": "https://pop.example/a", "zoom": 150, "loading": true,
        "downloads": [{ "id": "d", "name": "a.zip", "site": "example.com", "state": "running", "received": 1, "total": 0 }],
    });
    p.page("web", "http://example.com/a/long/address/that/has/no/room", state);
    fine(&mut p, "a page with all there is around it");
    p.press("#browser-about");
    fine(&mut p, "what a site may");
    p.press("#browser-downloads");
    fine(&mut p, "the downloads");
    p.press("#browser-new");
    fine(&mut p, "a new tab");
}

#[test]
fn the_keyboard_goes_from_the_address_to_the_page() {
    let mut p = Played::new(SIZES[0]);
    p.page("local", "http://localhost:3000/", json!({}));
    let on = |p: &mut Played| p.s.nodes().into_iter().find(|n| n.focused).and_then(|n| n.key);
    p.press("#browser-address");
    assert_eq!(on(&mut p).as_deref(), Some("browser-address"));
    p.s.step("key Escape").unwrap();
    p.s.settle();
    assert_eq!(on(&mut p).as_deref(), Some("web-page-v1-0"));
    // Shortcuts of the pane come from the page too, as the host says them.
    p.is(json!({ "command": "address", "open": true, "url": "http://localhost:3000/", "tabs": [tab("t1", "local", "", "")], "active": "t1", "view": "v1" }));
    assert_eq!(on(&mut p).as_deref(), Some("browser-address"));
    p.s.fill("#browser-address", "3000/b").unwrap();
    p.s.step("key Enter").unwrap();
    let tag = p.stage.take().into_iter().find_map(|o| match o {
        Out::Call(tag, "code:browser-view", Some(arg)) if arg["op"] == "open" => Some(tag),
        _ => None,
    });
    let state = json!({
        "project": p.project, "open": true, "url": "http://localhost:3000/b", "loading": false, "canGoBack": true, "canGoForward": false,
        "tabs": [tab("t1", "local", "", "")], "active": "t1", "view": "v1", "kind": "local", "zoom": 100, "downloads": [], "held": false,
    });
    p.stage.say(Msg::Reply(tag.unwrap(), Ok(state)));
    p.s.settle();
    assert_eq!(on(&mut p).as_deref(), Some("web-page-v1-0"));
}

#[test]
fn what_is_typed_outlives_the_host() {
    let mut p = Played::new(SIZES[0]);
    p.page("local", "http://localhost:3000/", json!({}));
    let field = |p: &mut Played| {
        let all = p.s.nodes();
        let its = all.into_iter().find(|n| n.key.as_deref() == Some("browser-address"));
        its.map(|n| (n.value.unwrap_or_default(), n.focused))
    };
    p.s.fill("#browser-address", "3000/car").unwrap();
    p.stage.say(Msg::State(State::Connecting { attempt: 1 }));
    p.s.settle();
    p.s.type_text("t").unwrap();
    // Nobody is there to open it.
    p.s.step("key Enter").unwrap();
    p.s.settle();
    assert_eq!(field(&mut p), Some(("3000/cart".into(), true)));
    assert!(!p.asked().iter().any(|a| a["op"] == "open"));

    p.stage.say(Msg::State(State::Live { attempt: 0 }));
    p.s.settle();
    assert_eq!(field(&mut p), Some(("3000/cart".into(), true)));
    assert!(p.s.find("#web-page-v1").is_err(), "its pages went with the host");
    assert_eq!(p.asked(), [json!({ "op": "state" })]);
    p.is(json!({}));
    assert_eq!(field(&mut p), Some(("3000/cart".into(), true)));
    p.s.step("key Enter").unwrap();
    p.s.settle();
    assert!(p.asked().contains(&json!({ "op": "open", "url": "3000/cart", "newTab": false })));
}
