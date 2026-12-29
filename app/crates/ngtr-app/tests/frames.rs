//! Pages of MCP servers and plugins: whose they are is always said, and nothing they want is done without a yes.

use everglass::agent::Session;
use everglass::prelude::*;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, chats_sample};
use serde_json::{Value, json};

const HTML: &str = "<!doctype html><p>made up</p>";

/// The calls to the host about frames since the last look, answered as the host would when a page is asked for.
struct Play {
    s: Session,
    stage: Stage,
    opened: u64,
}

impl Play {
    fn new(desk: ngtr_app::Desk, stage: Stage, size: &str) -> Self {
        let mut s = everglass::test(desk);
        s.set(size).unwrap();
        s.settle();
        Play { s, stage, opened: 0 }
    }
    fn chat(size: &str) -> Self {
        let mut chats = chats_sample::talk();
        let messages = chats["messages"].as_array_mut().unwrap();
        let call = messages.iter_mut().find(|m| m["codeRun"]["tool"] == "web_search").unwrap();
        call["codeRun"]["tool"] = json!("mcp__shop__show");
        call["codeRun"]["app"] = json!({ "server": "shop", "args": { "q": 1 }, "result": { "content": [] } });
        let at = messages.iter().position(|m| m["codeRun"]["app"].is_object()).unwrap();
        // A call with an app stands alone (`folds` in tool-runs.ts).
        chats["rows"] = json!([{ "id": "m5", "at": [at], "joined": false, "goesOn": false }]);
        let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
        Self::new(desk, stage, size)
    }
    fn session(size: &str) -> Self {
        let call = json!({ "kind": "tool", "id": "a", "callId": "a", "name": "mcp__shop__show", "args": { "q": 1 },
            "status": "done", "output": "Shown.", "app": { "server": "shop" } });
        let mut view = sample::view();
        view["sessions"]["s4"]["items"] = json!([call]);
        let (desk, stage) = sample::desk("en", view);
        let mut p = Self::new(desk, stage, "size 1400x900");
        p.s.click("list-item \"New session\"").unwrap();
        p.s.set(size).unwrap();
        p
    }
    fn calls(&self) -> Vec<(&'static str, Value)> {
        let all = self.stage.take().into_iter();
        all.filter_map(|o| match o {
            Out::Call(_, channel, arg) if channel.starts_with("app:frame") => Some((channel, arg.unwrap())),
            _ => None,
        })
        .collect()
    }
    /// Answers the one page asked for, which reaches these sites, and gives what was asked.
    fn open(&mut self, reach: &[&str]) -> Value {
        self.answer(Ok(json!({ "id": self.opened + 1, "html": HTML, "reach": reach })))
    }
    fn answer(&mut self, answer: Result<Value, String>) -> Value {
        let asked = self.stage.take().into_iter().find_map(|o| match o {
            Out::Call(tag, "app:frame-open", arg) => Some((tag, arg.unwrap())),
            _ => None,
        });
        let (tag, arg) = asked.expect("a page is asked for");
        self.opened += 1;
        self.stage.say(Msg::Reply(tag, answer));
        self.s.settle();
        arg
    }
    fn tell(&mut self, what: Value) {
        let mut told = json!({ "id": self.opened });
        told.as_object_mut().unwrap().extend(what.as_object().unwrap().clone());
        self.stage.say(Msg::Notice("app:frame".to_owned(), told));
        self.s.settle();
    }
}

const PAGE: &str = "#page 1 call m5";

fn said(from: &str, text: &str) -> WebEvent {
    WebEvent::Message {
        from: from.to_owned(),
        text: text.to_owned(),
    }
}

#[test]
fn an_app_in_a_chat_names_its_server_and_what_it_reaches() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let mut p = Play::chat(size);
        assert!(p.s.find(PAGE).is_err(), "it isn't there yet");
        assert!(p.s.look().contains("Starting the app"), "{}", p.s.look());
        let asked = p.open(&["api.example.com", "b.example.com"]);
        assert_eq!(
            asked["of"],
            json!({ "kind": "server", "name": "mcp__shop__show", "server": "shop", "args": { "q": 1 }, "result": { "content": [] } })
        );
        assert_eq!((&asked["says"], &asked["retry"]), (&json!(true), &json!(false)));
        // It was asked for in the light, before the window's size and colours were set.
        assert_eq!(asked["theme"]["dark"], json!(false));
        let theme = p.calls().into_iter().find(|c| c.0 == "app:frame-theme");
        assert_eq!(theme.is_some_and(|c| c.1["theme"]["dark"] == json!(true)), size.contains("dark"));
        assert!(p.s.find(PAGE).is_ok(), "{}", p.s.look());
        assert!(p.s.look().contains("App from shop"));
        assert!(
            p.s.look().contains("Can connect to api.example.com and others (2 in all)"),
            "{}",
            p.s.look()
        );
        assert_eq!(p.s.audit(), [], "{size}");
        p.tell(json!({ "ready": true }));
        assert!(!p.s.look().contains("Starting the app"));
        p.tell(json!({ "height": 400 }));
        let tall = p.s.find(PAGE).unwrap().rect.height();
        assert!((tall - 400.0).abs() < 1.0, "{tall}");
        assert_eq!(p.s.audit(), [], "{size}");
        assert!(!p.calls().iter().any(|c| c.0 == "app:frame-open"), "once is enough");
    }
}

#[test]
fn only_our_own_page_is_heard_and_answered() {
    let mut p = Play::chat("size 1280x860");
    p.open(&[]);
    p.calls();
    for from in ["https://example.test/", "about:srcdoc", "null", "about:blank.example.test", ""] {
        p.s.page(PAGE, said(from, "{}")).unwrap();
    }
    assert_eq!(p.calls(), [], "a frame in it, or another address");
    p.s.page(PAGE, said("about:blank", "{\"a\":1}")).unwrap();
    assert_eq!(p.calls(), [("app:frame-said", json!({ "id": 1, "text": "{\"a\":1}" }))]);
    p.tell(json!({ "post": "{\"b\":2}" }));
    assert_eq!(p.s.pages(), [WebDo::Say("{\"b\":2}".to_owned())]);
    // Another frame's news isn't for this one.
    p.stage.say(Msg::Notice("app:frame".to_owned(), json!({ "id": 7, "post": "x" })));
    p.s.settle();
    assert_eq!(p.s.pages().len(), 1);
}

#[test]
fn a_page_goes_nowhere_by_itself() {
    let mut p = Play::chat("size 1280x860");
    p.open(&[]);
    p.calls();
    let asks = [
        WebAsk::Go("https://example.test/".to_owned()),
        WebAsk::Go("file:///etc/passwd".to_owned()),
        WebAsk::Download("https://example.test/a.zip".to_owned()),
        WebAsk::Window("https://example.test/".to_owned()),
        WebAsk::Camera,
        WebAsk::Microphone,
    ];
    for ask in asks {
        assert!(!p.s.page_asks(PAGE, ask.clone()).unwrap(), "{ask:?}");
    }
    let part = WebAsk::Go("about:srcdoc#part".to_owned());
    assert!(p.s.page_asks(PAGE, part).unwrap(), "but within itself");
    p.s.page(PAGE, WebEvent::Title("NeuralGTR".to_owned())).unwrap();
    assert_eq!(p.s.opened(), Vec::<String>::new());
    assert!(!p.s.look().contains("\"NeuralGTR\""), "what it calls itself is nowhere");
    assert_eq!(p.calls(), []);
}

#[test]
fn a_link_opens_only_after_a_yes_with_all_of_it_shown() {
    let mut p = Play::chat("size 375x812");
    p.open(&[]);
    p.calls();
    let link = format!("https://example.com/{}", "a".repeat(600));
    p.tell(json!({ "ask": { "id": 4, "kind": "link", "text": link } }));
    let mail = "mailto:a@example.com?subject=Tides";
    p.tell(json!({ "ask": { "id": 5, "kind": "link", "text": mail } }));
    assert!(p.s.look().contains(&link), "{}", p.s.look());
    assert!(!p.s.look().contains(mail), "one at a time");
    assert_eq!(p.s.audit(), []);
    assert_eq!(p.s.opened(), Vec::<String>::new());
    p.s.click("#yes 4").unwrap();
    assert_eq!(p.s.opened(), [link]);
    assert_eq!(p.calls(), [("app:frame-answer", json!({ "id": 1, "ask": 4, "yes": true }))]);
    p.s.click("#yes 5").unwrap();
    assert_eq!(p.s.opened()[1..], [mail]);
    assert_eq!(p.calls(), [("app:frame-answer", json!({ "id": 1, "ask": 5, "yes": true }))]);
    // What would not open is answered with a no, and nobody is asked.
    for (ask, address) in [(6, "file:///etc/passwd"), (7, "mailto:a@example.com?attach=/etc/passwd")] {
        p.tell(json!({ "ask": { "id": ask, "kind": "link", "text": address } }));
        assert!(p.s.find(&format!("#yes {ask}")).is_err(), "{}", p.s.look());
        assert_eq!(p.calls(), [("app:frame-answer", json!({ "id": 1, "ask": ask, "yes": false }))]);
    }
    assert_eq!(p.s.opened().len(), 2);
}

/// What was sent as the user's.
fn sent(p: &Play) -> Vec<String> {
    let all = p.stage.take().into_iter().map(|o| format!("{o:?}"));
    all.filter(|o| o.contains("\"send\"") || o.starts_with("Command(Send")).collect()
}

#[test]
fn a_message_goes_out_as_the_users_only_after_a_yes() {
    for code in [false, true] {
        let mut p = if code {
            Play::session("size 1400x900")
        } else {
            Play::chat("size 1280x860")
        };
        let asked = p.open(&[]);
        if code {
            assert_eq!((&asked["of"]["session"], &asked["of"]["tool"]), (&json!("s4"), &json!("a")));
        }
        p.tell(json!({ "ask": { "id": 4, "kind": "message", "text": "Buy it" } }));
        assert!(p.s.look().contains("wants to send this message as you"));
        assert_eq!(p.s.audit(), []);
        p.stage.take();
        p.s.click("#no 4").unwrap();
        assert_eq!(sent(&p), Vec::<String>::new());
        p.tell(json!({ "ask": { "id": 5, "kind": "message", "text": "Buy it" } }));
        p.s.click("#yes 5").unwrap();
        let sent = sent(&p);
        assert!(sent.len() == 1 && sent[0].contains("Buy it"), "{sent:?}");
    }
}

#[test]
fn it_can_be_large_hidden_and_started_again() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let mut p = Play::chat(size);
        p.open(&[]);
        p.tell(json!({ "ready": true }));
        p.calls();
        let before = p.s.find(PAGE).unwrap().rect.height();
        p.s.click("#size call m5").unwrap();
        assert!(p.s.find(PAGE).unwrap().rect.height() > before);
        assert_eq!(p.s.audit(), [], "{size}");
        p.s.key("escape").unwrap();
        assert!(p.s.find("#close-large").is_err());
        assert!(p.s.find(PAGE).is_ok());
        assert_eq!(p.calls(), [], "it is still the same page");
        p.s.click("#hide call m5").unwrap();
        assert!(p.s.find(PAGE).is_err());
        assert_eq!(p.calls(), [("app:frame-close", json!({ "id": 1 }))]);
        p.s.click("#hide call m5").unwrap();
        p.open(&[]);
        assert!(p.s.find("#page 2 call m5").is_ok(), "{}", p.s.look());
    }
}

#[test]
fn what_goes_wrong_is_said_with_a_way_on() {
    let mut p = Play::chat("size 375x812");
    let asked = p.answer(Err("shop isn't connected.".to_owned()));
    assert_eq!(asked["retry"], json!(false));
    assert!(p.s.look().contains("shop isn't connected."), "{}", p.s.look());
    assert_eq!(p.s.audit(), []);
    p.s.click("#again call m5").unwrap();
    assert_eq!(p.open(&[])["retry"], json!(true));
    for (ended, words) in [("stopped", "isn't allowed to"), ("silent", "didn't start")] {
        p.tell(json!({ "ended": ended }));
        assert!(p.s.look().contains(words), "{}", p.s.look());
        assert!(!p.s.look().contains("#page "), "the page is gone");
        p.s.click("#again call m5").unwrap();
        p.open(&[]);
    }
    p.calls();
    let page = format!("#page {} call m5", p.opened);
    p.s.page(&page, WebEvent::Gone).unwrap();
    assert!(p.s.look().contains("ended unexpectedly"), "{}", p.s.look());
    assert_eq!(p.calls(), [("app:frame-close", json!({ "id": p.opened }))]);
    p.s.click("#again call m5").unwrap();
    p.open(&[]);
    p.calls();
    let page = format!("#page {} call m5", p.opened);
    p.s.page(&page, WebEvent::Failed("no web view".to_owned())).unwrap();
    assert!(p.s.look().contains("can't show the app in this window"), "{}", p.s.look());
    assert!(p.s.find("#again call m5").is_err(), "again would be the same");
    assert_eq!(p.calls(), [("app:frame-close", json!({ "id": p.opened }))]);
}

#[test]
fn it_goes_on_while_it_is_scrolled_far_away() {
    for chat in [true, false] {
        let (mut p, list, of) = if chat {
            let mut chats = chats_sample::talk();
            let (mut messages, mut rows) = (Vec::new(), Vec::new());
            for i in 0..80 {
                let id = format!("m{i}");
                messages.push(json!({ "id": id, "role": "user", "content": "Words" }));
                rows.push(json!({ "id": id, "at": [i], "joined": false, "goesOn": false }));
            }
            messages[70]["codeRun"] = json!({ "code": "Used show from shop", "output": "Shown.", "ok": true, "tool": "mcp__shop__show", "app": { "server": "shop" } });
            (chats["messages"], chats["rows"]) = (json!(messages), json!(rows));
            let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
            let p = Play::new(desk, stage, "size 1280x860");
            (p, "#talk", "call m70")
        } else {
            let mut items = vec![json!({ "kind": "user", "id": "u", "text": "Words", "at": 1 }); 80];
            for (i, item) in items.iter_mut().enumerate() {
                item["id"] = json!(format!("u{i}"));
            }
            items[70] = json!({ "kind": "tool", "id": "a", "callId": "a", "name": "mcp__shop__show", "args": {}, "status": "done",
                "output": "Shown.", "app": { "server": "shop" } });
            let mut view = sample::view();
            view["sessions"]["s4"]["items"] = json!(items);
            let (desk, stage) = sample::desk("en", view);
            let mut p = Play::new(desk, stage, "size 1280x860");
            p.s.click("list-item \"New session\"").unwrap();
            // A plugin's page is in the overview.
            p.s.click("#close-panel").unwrap();
            p.stage.take();
            (p, "#transcript", "tool s4 a")
        };
        p.s.step(&format!("row {list} 71")).unwrap();
        p.open(&[]);
        // Pages are counted, those of plugins too.
        let page = (1..9).map(|n| format!("#page {n} {of}")).find(|page| p.s.find(page).is_ok());
        let page = &*page.unwrap_or_else(|| panic!("{chat}: {}", p.s.look()));
        let hide = &*format!("#hide {of}");
        let there = p.s.find(page).unwrap();
        p.calls();
        p.s.step(&format!("row {list} 1")).unwrap();
        let away = p.s.find(page).unwrap_or_else(|e| panic!("{chat}: {e}"));
        assert!(away.id == there.id && away.visible.height() < 0.5, "{chat}: {away}");
        // It is heard and told as before.
        p.s.page(page, said("about:blank", "{}")).unwrap();
        assert_eq!(p.calls(), [("app:frame-said", json!({ "id": 1, "text": "{}" }))], "{chat}");
        p.tell(json!({ "post": "x", "height": 500 }));
        assert_eq!(p.s.pages(), [WebDo::Say("x".to_owned())], "{chat}");
        assert_eq!(p.s.audit(), [], "{chat}");
        p.s.step(&format!("row {list} 71")).unwrap();
        assert_eq!(p.s.find(page).unwrap().id, there.id, "{chat}");
        assert_eq!(p.calls(), [], "it wasn't opened again: {chat}");
        // One without a page is a row like the others.
        p.s.click(hide).unwrap();
        p.s.step(&format!("row {list} 1")).unwrap();
        assert!(p.s.find(hide).is_err(), "{chat}");
    }
}

#[test]
fn it_ends_when_the_chat_is_left_also_while_it_opens() {
    let mut p = Play::chat("size 1280x860");
    let tag = p.stage.take().into_iter().find_map(|o| match o {
        Out::Call(tag, "app:frame-open", _) => Some(tag),
        _ => None,
    });
    p.stage.say(Msg::State(ngtr_client::State::Connecting { attempt: 1 }));
    p.s.settle();
    p.stage.say(Msg::Reply(tag.unwrap(), Ok(json!({ "id": 9, "html": HTML }))));
    p.s.settle();
    assert_eq!(p.calls(), [("app:frame-close", json!({ "id": 9 }))]);
    assert!(!p.s.look().contains("#page "));
}

#[test]
fn a_plugins_panel_is_in_the_overview_and_in_settings() {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut p = Play::new(desk, stage, "size 1400x900");
    p.s.click("list-item \"Search in notes\"").unwrap();
    let asked = p.open(&[]);
    assert_eq!(
        asked["of"],
        json!({ "kind": "plugin", "plugin": "notes", "panel": "board", "project": { "id": "p2", "name": "notes" } })
    );
    assert!(p.s.look().contains("Board, from the plugin Team notes"), "{}", p.s.look());
    assert!(p.s.look().contains("Can't connect to the internet by itself"));
    assert_eq!(p.s.audit(), []);
    // Gone with the panel.
    p.calls();
    p.s.click("#close-panel").unwrap();
    assert_eq!(p.calls(), [("app:frame-close", json!({ "id": 1 }))]);

    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::talk()));
    let mut p = Play::new(desk, stage, "size 1280x860");
    p.calls();
    p.stage.say(Msg::Chat(ngtr_app::ChatAct::Setting(ngtr_app::Setting::Open(Some(
        ngtr_app::Section::Code,
    )))));
    p.s.settle();
    let asked = p.open(&[]);
    assert_eq!(asked["of"], json!({ "kind": "plugin", "plugin": "notes", "panel": "notes" }));
    assert_eq!(asked["says"], json!(false), "nobody is spoken to there");
    assert!(p.s.look().contains("Notes, from the plugin Notes"), "{}", p.s.look());
    assert_eq!(p.s.audit(), []);
}
