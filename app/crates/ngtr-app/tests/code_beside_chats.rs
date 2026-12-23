//! What Code's window has of the chats beside it: their Settings, and the account.

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

fn open() -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    (s, stage)
}

#[test]
fn settings_open_over_code_and_leave_the_session_where_it_was() {
    let (mut s, stage) = open();
    s.click("#to-code").unwrap();
    assert!(
        s.find("#sign-in").is_ok(),
        "the account is at the foot of Code's sidebar too: {}",
        s.look()
    );
    s.click("#to-settings").unwrap();
    s.settle();
    assert!(s.find("tab \"About\"").is_ok(), "{}", s.look());
    s.key("escape").unwrap();
    s.settle();
    assert!(s.find("tab \"About\"").is_err(), "{}", s.look());
    assert!(
        s.find("#message").is_ok() && s.find("#to-chats").is_ok(),
        "still in Code: {}",
        s.look()
    );

    // A key pressed for a new shortcut is written down, and does nothing in Code.
    s.key("primary+shift+/").unwrap();
    s.settle();
    s.click("#keys-searchChats").unwrap();
    stage.take();
    s.key("primary+t").unwrap();
    let sent = stage.take();
    let [Out::Call(Tag::Chat(_), "chat:command", Some(command))] = &sent[..] else {
        panic!("{sent:?}")
    };
    assert_eq!(*command, json!({ "type": "shortcut.set", "id": "searchChats", "keys": "mod+t" }));
}

#[test]
fn a_model_is_picked_in_code_from_the_menu_the_chats_have() {
    let (mut s, stage) = open();
    s.click("#to-code").unwrap();
    // The Inspector opens beside the session first, which moves the button.
    s.wait(0.5);
    s.click("#model").unwrap();
    s.settle();
    assert!(s.find("heading \"On this computer\"").is_ok(), "{}", s.look());
    s.click("#rank-coding").unwrap();
    assert!(s.find("heading \"Best for coding\"").is_ok(), "{}", s.look());
    stage.take();
    s.click("list-box-option \"Qwen3.8 27B\"").unwrap();
    s.settle();
    assert_eq!(s.find("#model").unwrap().name, "Model: Qwen3.8 27B");
    let sent = stage.take();
    // Code's own choice: the chats keep theirs.
    assert!(
        !sent.iter().any(|o| matches!(o, Out::Call(Tag::Chat(_), "chat:command", _))),
        "{sent:?}"
    );
}

#[test]
fn the_model_menu_in_code_is_searched_and_leads_to_adding_models() {
    let (mut s, stage) = open();
    s.click("#to-code").unwrap();
    s.wait(0.5);
    s.click("#model").unwrap();
    s.settle();
    s.click("#filter-models").unwrap();
    s.type_text("qwen3.8").unwrap();
    s.settle();
    assert_eq!(s.look().matches("list-box-option \"").count(), 1, "{}", s.look());
    for button in ["#add-local-model", "#add-api-key"] {
        if s.find(button).is_err() {
            s.click("#model").unwrap();
            s.settle();
        }
        stage.take();
        s.click(button).unwrap();
        s.settle();
        assert!(s.find("heading \"Models\"").is_ok(), "{button}: {}", s.look());
        s.key("escape").unwrap();
        s.settle();
        assert!(s.find("#message").is_ok(), "back in Code: {}", s.look());
    }
}

/// The overview of a session, with the account so, and its Share link pressed.
fn shares(account: Value) -> (Session, Stage) {
    let mut chats = chats_sample::start();
    chats["account"] = account;
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.settle();
    s.click("#to-code").unwrap();
    s.wait(0.5);
    stage.take();
    s.click("#overview-link").unwrap();
    s.settle();
    (s, stage)
}

/// The one thing asked about a link, with the number its answer goes by.
fn asked(stage: &Stage) -> (u32, Value) {
    let sent = stage.take();
    let [Out::Call(Tag::Link(at), "chat:command", Some(command))] = &sent[..] else {
        panic!("{sent:?}")
    };
    (*at, command.clone())
}

fn link(url: &str, diffs: bool) -> Value {
    json!({ "id": "cs1", "url": url, "diffs": diffs, "sessionUpdatedAt": i64::MAX, "removed": null })
}

#[test]
fn a_session_gets_a_read_only_link_which_is_updated_replaced_and_deleted() {
    let (mut s, stage) = shares(chats_sample::account("signed-in"));
    let answer = |s: &mut Session, at: u32, answer| {
        stage.say(Msg::Reply(Tag::Link(at), answer));
        s.settle();
    };
    let (at, ask) = asked(&stage);
    let id = ask["id"].clone();
    assert_eq!(ask, json!({ "type": "session-link", "id": id }));
    assert!(
        s.find("#share-session").is_err(),
        "not before it is known whether there is one: {}",
        s.look()
    );
    answer(&mut s, at, Ok(Value::Null));
    assert!(
        s.find("button \"Create link\"").is_ok() && s.find("#new-link").is_err(),
        "{}",
        s.look()
    );

    // One press is one link, however often it is pressed.
    s.click("#link-diffs").unwrap();
    s.click("#share-session").unwrap();
    let (at, ask) = asked(&stage);
    assert_eq!(ask, json!({ "type": "session-link.share", "id": id, "diffs": true }));
    let _ = s.click("#share-session");
    let _ = s.click("#link-diffs");
    assert!(stage.take().is_empty());
    assert!(s.look().contains("Sharing…"), "{}", s.look());
    answer(&mut s, at, Ok(link("https://neuralgtr.example/share/one", true)));
    assert!(s.look().contains("https://neuralgtr.example/share/one"), "{}", s.look());
    assert!(!s.look().contains("The session changed"), "{}", s.look());

    // Another choice than what the link shows is one to send.
    s.click("#link-diffs").unwrap();
    assert!(s.look().contains("The session changed"), "{}", s.look());
    s.click("button \"Update link\"").unwrap();
    let (at, ask) = asked(&stage);
    assert_eq!(ask["diffs"], false);
    answer(&mut s, at, Err("The service is away.".into()));
    assert!(s.look().contains("The service is away."), "{}", s.look());
    assert!(s.look().contains("/share/one"), "the link is still there: {}", s.look());

    s.click("#new-link").unwrap();
    let (at, ask) = asked(&stage);
    assert_eq!(ask, json!({ "type": "session-link.new", "link": "cs1" }));
    answer(&mut s, at, Ok(link("https://neuralgtr.example/share/two", true)));
    assert!(s.look().contains("/share/two") && !s.look().contains("/share/one"), "{}", s.look());
    assert!(!s.look().contains("The service is away."));

    // Deleting is asked about first.
    s.click("#delete-link").unwrap();
    s.settle();
    assert!(stage.take().is_empty(), "nothing before the yes");
    s.click("#sure").unwrap();
    let (at, ask) = asked(&stage);
    assert_eq!(ask, json!({ "type": "session-link.delete", "link": "cs1" }));
    answer(&mut s, at, Ok(Value::Null));
    assert!(
        s.find("button \"Create link\"").is_ok() && !s.look().contains("/share/two"),
        "{}",
        s.look()
    );

    // An answer to a dialog that was closed is not for the next one.
    s.click("#share-session").unwrap();
    let (late, _) = asked(&stage);
    s.click("#link-done").unwrap();
    s.settle();
    assert!(s.find("#link-dialog").is_err());
    s.click("#overview-link").unwrap();
    let (at, _) = asked(&stage);
    answer(&mut s, late, Ok(link("https://neuralgtr.example/share/late", true)));
    assert!(!s.look().contains("/share/late"), "{}", s.look());
    answer(&mut s, at, Err("No answer.".into()));
    assert!(s.look().contains("No answer.") && s.find("#share-session").is_err(), "{}", s.look());
}

#[test]
fn a_link_an_admin_removed_says_why_and_cant_be_sent_again() {
    let (mut s, stage) = shares(chats_sample::account("signed-in"));
    let mut gone = link("", false);
    (gone["url"], gone["removed"]) = (Value::Null, json!("Spam"));
    let (at, _) = asked(&stage);
    stage.say(Msg::Reply(Tag::Link(at), Ok(gone)));
    s.settle();
    assert!(s.look().contains("An admin removed this link: Spam"), "{}", s.look());
    for key in ["#share-session", "#new-link", "#delete-link", "#copy-link"] {
        assert!(s.find(key).is_err(), "{key}");
    }
}

#[test]
fn sharing_a_session_asks_to_sign_in_and_goes_on_once_someone_has() {
    let (mut s, stage) = shares(chats_sample::account("signed-out"));
    assert!(stage.take().is_empty(), "nobody to ask about");
    assert!(s.find("#link-sign-in").is_ok(), "{}", s.look());
    let part = |seq: u64, account: Value| {
        let event = json!({ "type": "part", "name": "account", "value": account, "seq": seq });
        stage.say(Msg::Notice("chat:event".into(), event));
    };
    part(2, chats_sample::account("waiting"));
    s.settle();
    assert!(s.look().contains("Finish signing in in your browser"), "{}", s.look());
    assert!(s.find("#link-sign-in").is_err());
    part(3, chats_sample::account("signed-in"));
    s.settle();
    assert_eq!(asked(&stage).1["type"], "session-link");

    let mut off = chats_sample::account("signed-in");
    off["off"] = json!(["sharing"]);
    let (mut s, stage) = shares(off);
    assert!(stage.take().is_empty(), "kept out of the account");
    assert!(s.look().contains("Sharing is turned off"), "{}", s.look());
}
