//! Settings, Browser (docs/product/code.md#the-browser-profile).

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Out, Tag, WebAsk, chats_sample};
use serde_json::{Value, json};

fn asks(stage: &Stage) -> Vec<(WebAsk, Value)> {
    let of = |o| match o {
        Out::Call(Tag::Chat(ChatAsked::Web(ask)), "code:browser-view", arg) => Some((ask, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

fn reply(s: &mut Session, stage: &Stage, ask: WebAsk, answer: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::Web(ask)), answer));
    s.settle();
}

fn info(sites: Value, permissions: Value) -> Value {
    let engines = json!([{ "id": "duckduckgo", "name": "DuckDuckGo" }, { "id": "google", "name": "Google" }]);
    json!({ "engine": "duckduckgo", "engines": engines, "sites": sites, "permissions": permissions })
}

/// Settings, with what the host says of the browser.
fn settings(info: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    s.click("#to-settings").unwrap();
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "settings" }))]);
    reply(&mut s, &stage, WebAsk::Settings, Ok(info));
    (s, stage)
}

fn full() -> Value {
    let sites = json!([
        { "site": "https://example.com", "always": true, "project": "p1", "name": "shop" },
        { "site": "https://docs.example.org", "always": false, "project": "p2", "name": "notes" },
    ]);
    info(
        sites,
        json!([{ "site": "https://example.com", "permission": "microphone", "allowed": false }]),
    )
}

#[test]
fn there_is_no_section_where_no_website_opens() {
    let (mut s, stage) = settings(Value::Null);
    assert!(s.find("tab \"Browser\"").is_err());
    // Nor where the host couldn't say.
    reply(&mut s, &stage, WebAsk::Settings, Err("gone".into()));
    assert!(s.find("tab \"Browser\"").is_err());
}

#[test]
fn what_was_allowed_can_be_taken_back() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    // Read again as it opens: a site may have been allowed since.
    assert_eq!(asks(&stage).len(), 1);
    let look = s.look();
    for words in [
        "example.com",
        "shop · Always",
        "notes · Until you quit",
        "May not use the microphone",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
    s.click("button \"Remove docs.example.org\"").unwrap();
    s.settle();
    let gone = json!({ "op": "forget-site", "site": "https://docs.example.org", "of": "p2" });
    assert_eq!(asks(&stage), [(WebAsk::Settings, gone)]);
    s.click("button \"Ask again for example.com\"").unwrap();
    s.settle();
    let again = json!({ "op": "forget-permission", "site": "https://example.com", "permission": "microphone" });
    assert_eq!(asks(&stage), [(WebAsk::Settings, again)]);
    reply(&mut s, &stage, WebAsk::Settings, Ok(info(json!([]), json!([]))));
    let look = s.look();
    assert!(look.contains("None yet."), "{look}");
    assert!(look.contains("No website has asked for anything."), "{look}");
}

#[test]
fn another_search_engine_is_kept_by_the_host() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    stage.take();
    s.click("#browser-engine").unwrap();
    s.click("list-box-option \"Google\"").unwrap();
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "engine", "engine": "google" }))]);
    reply(&mut s, &stage, WebAsk::Settings, Err("The disk is full.".into()));
    // Why it wasn't kept is said, and what there was stays.
    let look = s.look();
    assert!(look.contains("The disk is full."), "{look}");
    s.find("combo-box \"Search engine: DuckDuckGo\"").unwrap();
}

#[test]
fn clearing_is_asked_for_once_and_says_so_only_when_it_was_done() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    stage.take();
    s.click("#browser-clear").unwrap();
    let _ = s.click("#browser-clear");
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Clear, json!({ "op": "clear" }))]);
    // The user said no in the host's own question.
    reply(&mut s, &stage, WebAsk::Clear, Ok(json!({ "cleared": false })));
    assert!(s.find("label \"Cleared.\"").is_err());
    assert!(asks(&stage).is_empty());
    s.click("#browser-clear").unwrap();
    s.settle();
    stage.take();
    reply(&mut s, &stage, WebAsk::Clear, Ok(json!({ "cleared": true })));
    assert!(s.look().contains("Cleared."));
    // What is left is read again.
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "settings" }))]);
}
