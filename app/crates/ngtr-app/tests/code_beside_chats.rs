//! What Code's window has of the chats beside it: their Settings, and the account.

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Out, Tag, chats_sample};
use serde_json::json;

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
