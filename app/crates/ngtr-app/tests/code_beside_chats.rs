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

    // In a narrow window what ends the link is one over the other, as in the web app.
    s.set("size 375x812").unwrap();
    s.settle();
    assert!(
        s.find("#delete-link").unwrap().rect.y1 < s.find("#new-link").unwrap().rect.y0,
        "{}",
        s.look()
    );
    s.set("size 1280x860").unwrap();
    s.settle();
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

/// What the window told the host's chats to do.
fn told(stage: &Stage) -> Vec<Value> {
    let command = |o| match o {
        Out::Call(Tag::Chat(_), "chat:command", arg) => arg,
        _ => None,
    };
    stage.take().into_iter().filter_map(command).collect()
}

fn side(s: &mut Session, stage: &Stage, seq: u64, session: &Value, change: impl FnOnce(&mut Value)) {
    let mut value = json!({ "session": session, "status": "asking", "quote": "", "question": "Why tax?", "answer": "", "stopped": false,
        "error": null, "message": "Why tax?" });
    change(&mut value);
    stage.say(Msg::Notice(
        "chat:event".to_owned(),
        json!({ "seq": seq, "type": "part", "name": "side", "value": value }),
    ));
    s.settle();
}

#[test]
fn a_question_beside_the_session_is_answered_in_a_panel() {
    let (mut s, stage) = open();
    s.click("#to-code").unwrap();
    s.fill("#message", "/btw Why tax?").unwrap();
    stage.take();
    s.key("enter").unwrap();
    let asked = stage.take().into_iter().find_map(|o| {
        if let Out::Call(tag @ Tag::Slash(..), ..) = o {
            Some(tag)
        } else {
            None
        }
    });
    let reply = json!({ "kind": "side", "question": "Why tax?" });
    stage.say(Msg::Reply(asked.expect("the host reads it"), Ok(reply)));
    s.settle();
    let mut sent = told(&stage);
    assert_eq!(sent.len(), 1, "{sent:?}");
    let mut open = sent.remove(0);
    let session = open["session"].take();
    assert!(session.is_string());
    assert_eq!((&open["type"], &open["question"]), (&json!("side.open"), &json!("Why tax?")));
    assert!(open["model"].is_string());
    assert_eq!(s.find("#message").unwrap().value.unwrap_or_default(), "");

    side(&mut s, &stage, 1, &session, |_| {});
    assert!(s.look().contains("Thinking about it"), "{}", s.look());
    s.click("#side-stop").unwrap();
    assert_eq!(told(&stage), [json!({ "type": "side.stop" })]);
    side(&mut s, &stage, 2, &session, |v| {
        (v["status"], v["answer"]) = (json!("answered"), json!("It is **added** last."));
    });
    assert!(s.look().contains("Not added to the session"), "{}", s.look());
    for situation in ["size 1100x720", "size 375x740, touch"] {
        s.set(situation).unwrap();
        assert!(s.audit().is_empty(), "{situation}: {:#?}", s.audit());
    }
    s.click("#side-again").unwrap();
    assert_eq!(told(&stage), [json!({ "type": "side.again" })]);
    side(&mut s, &stage, 3, &session, |v| v["status"] = json!("open"));
    assert!(s.find("#side-ask").unwrap().disabled);
    s.fill("#side-question", "And shipping?").unwrap();
    s.click("#side-ask").unwrap();
    assert_eq!(told(&stage), [json!({ "type": "side.ask", "question": "And shipping?" })]);
    side(&mut s, &stage, 4, &session, |v| {
        (v["status"], v["error"]) = (json!("failed"), json!("The model is away."));
    });
    assert!(s.look().contains("The model is away."), "{}", s.look());
    // Asked of the agent instead: in the field, to send.
    s.click("#side-to-agent").unwrap();
    assert_eq!(told(&stage), [json!({ "type": "side.close" })]);
    assert_eq!(s.find("#message").unwrap().value.as_deref(), Some("Why tax?"));
}
