//! Python in chats: the page is there only while it is needed, and answers only for what it was given.

use everglass::agent::Session;
use everglass::{WebDo, WebEvent};
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const PAGE: &str = "<!doctype html><p>made up</p>";

struct Play {
    s: Session,
    stage: Stage,
    /// How much of what pages were told was looked at.
    seen: usize,
}

impl Play {
    /// The host gave the page, as it does when the window can show one.
    fn new() -> Self {
        let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
        let mut s = everglass::test(desk);
        s.settle();
        stage.say(Msg::Reply(Tag::Python, Ok(json!({ "page": PAGE }))));
        s.settle();
        stage.take();
        Play { s, stage, seen: 0 }
    }
    fn order(&mut self, order: Value) {
        self.stage.say(Msg::Notice("app:python".into(), order));
        self.s.settle();
    }
    fn hear(&mut self, from: &str, text: Value) {
        let page = self.key().expect("the page is there");
        let (from, text) = (from.to_owned(), text.to_string());
        self.s.page(&page, WebEvent::Message { from, text }).unwrap();
        self.s.settle();
    }
    /// The page, when there is one.
    fn key(&mut self) -> Option<String> {
        (0..9).map(|n| format!("#python-{n}")).find(|key| self.s.find(key).is_ok())
    }
    fn begins(&mut self) {
        self.hear("about:blank", json!({ "ready": true }));
    }
    /// What the page was told since the last look.
    fn told(&mut self) -> Vec<Value> {
        let all = self.s.pages();
        let new = all.iter().skip(self.seen);
        self.seen = self.s.pages().len();
        new.filter_map(|what| match what {
            WebDo::Say(text) => serde_json::from_str(text).ok(),
            _ => None,
        })
        .collect()
    }
    /// What the host was told.
    fn calls(&self) -> Vec<(&'static str, Value)> {
        let all = self.stage.take().into_iter();
        all.filter_map(|o| match o {
            Out::Call(_, channel, arg) if channel.starts_with("app:python") => Some((channel, arg.unwrap())),
            _ => None,
        })
        .collect()
    }
}

#[test]
fn the_host_is_told_once_connected_whether_python_can_run() {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.settle();
    let able = stage.take().into_iter().find_map(|o| match o {
        Out::Call(Tag::Python, "app:python", arg) => arg,
        _ => None,
    });
    assert!(able.unwrap()["able"].is_boolean());
}

#[test]
fn code_waits_for_the_page_and_its_output_goes_to_the_host() {
    let mut p = Play::new();
    assert_eq!(p.key(), None, "nothing runs yet");
    p.order(json!({ "id": 1, "code": "print(1)" }));
    assert!(p.told().is_empty(), "it hasn't begun");
    p.begins();
    assert_eq!(p.told(), [json!({ "id": 1, "code": "print(1)" })]);
    p.order(json!({ "id": 2, "code": "print(2)" }));
    assert_eq!(p.told(), [json!({ "id": 2, "code": "print(2)" })]);
    p.hear("about:blank", json!({ "id": 1, "ok": true, "unavailable": false, "output": "1" }));
    let ran = json!({ "id": 1, "ok": true, "unavailable": false, "output": "1" });
    assert_eq!(p.calls(), [("app:python-done", ran)]);
}

#[test]
fn only_the_page_itself_answers_and_only_for_what_runs() {
    let mut p = Play::new();
    p.order(json!({ "id": 1, "code": "x" }));
    p.begins();
    let ran = |id: u64| json!({ "id": id, "ok": true, "output": "made up" });
    p.hear("about:srcdoc", ran(1));
    p.hear("https://example.test/", ran(1));
    p.hear("about:blank", ran(9));
    p.hear("about:blank", json!({ "id": 1, "ok": "yes" }));
    assert!(p.calls().is_empty());
    p.hear("about:blank", ran(1));
    p.hear("about:blank", ran(1));
    assert_eq!(p.calls().len(), 1);
}

#[test]
fn what_is_stopped_is_stopped_in_the_page_or_never_reaches_it() {
    let mut p = Play::new();
    p.order(json!({ "id": 1, "code": "x" }));
    p.order(json!({ "id": 2, "code": "y" }));
    p.order(json!({ "id": 1, "stop": true }));
    p.begins();
    assert_eq!(p.told(), [json!({ "id": 2, "code": "y" })]);
    p.order(json!({ "id": 2, "stop": true }));
    assert_eq!(p.told(), [json!({ "id": 2, "stop": true })]);
    p.hear("about:blank", json!({ "id": 2, "ok": false, "output": "Stopped." }));
    assert!(p.calls().is_empty(), "the host ended it already");
}

#[test]
fn the_page_stays_a_while_for_the_next_run_and_then_goes() {
    let mut p = Play::new();
    p.order(json!({ "id": 1, "code": "x" }));
    p.begins();
    p.hear("about:blank", json!({ "id": 1, "ok": true, "output": "" }));
    p.s.wait(300.0);
    p.order(json!({ "id": 2, "code": "y" }));
    p.hear("about:blank", json!({ "id": 2, "ok": true, "output": "" }));
    p.s.wait(400.0);
    assert!(p.key().is_some(), "the last run is not that long ago");
    p.s.wait(250.0);
    assert_eq!(p.key(), None);
    p.order(json!({ "id": 3, "code": "z" }));
    assert!(p.key().is_some(), "and is there again when needed");
}

#[test]
fn where_no_page_can_be_shown_the_host_hears_it_and_settings_dont_offer_it() {
    for silent in [false, true] {
        let mut p = Play::new();
        p.order(json!({ "id": 1, "code": "x" }));
        if silent {
            p.s.wait(21.0);
        } else {
            let page = p.key().unwrap();
            p.s.page(&page, WebEvent::Failed("There are none.".into())).unwrap();
            p.s.settle();
        }
        assert_eq!(p.calls(), [("app:python", json!({ "able": false, "engine": false }))]);
        assert_eq!(p.key(), None);
        p.s.click("#to-settings").unwrap();
        p.s.click("tab \"Tools\"").unwrap();
        assert!(!p.s.look().contains("Let the model run Python") && p.s.find("#codeTool").is_err());
    }
}
