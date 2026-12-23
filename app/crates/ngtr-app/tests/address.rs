//! Links that open the app (`src/address.rs`), as macOS and `ngtr-native` hand them over.

use everglass::agent::Session;
use ngtr_app::address::Address;
use ngtr_app::sample::Stage;
use ngtr_app::{Msg, chats_sample, sample};
use ngtr_protocol::{Ask, MessageDialog, MessageKind};
use serde_json::{Value, json};

fn open(chats: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    (s, stage)
}

fn go(s: &mut Session, stage: &Stage, address: &str) -> String {
    stage.take();
    if let Some(address) = Address::read(address) {
        stage.say(Msg::Address(address));
    }
    s.settle();
    format!("{:?}", stage.take())
}

fn a_chat() -> String {
    let start = chats_sample::start();
    let chats = start["chats"].as_object().expect("the sample's chats");
    chats.keys().next().unwrap().clone()
}

#[test]
fn a_link_shows_a_session_or_a_chat_that_is_there() {
    let (mut s, stage) = open(chats_sample::start());
    let id = sample::view()["sessions"].as_object().unwrap().keys().next().unwrap().clone();
    go(&mut s, &stage, &format!("neuralgtr-native://session/{id}"));
    assert!(s.find("#to-chats").is_ok(), "Code is shown: {}", s.look());
    let chat = a_chat();
    let sent = go(&mut s, &stage, &format!("neuralgtr-native://chat/{chat}"));
    assert!(sent.contains("\"open\"") && sent.contains(&chat), "{sent}");
    assert!(s.find("#to-code").is_ok(), "{}", s.look());

    let before = s.look();
    for nothing in [
        "neuralgtr-native://chat/gone",
        "neuralgtr-native://session/gone",
        "neuralgtr-native://send/x",
        "notes.txt",
    ] {
        let sent = go(&mut s, &stage, nothing);
        assert!(!sent.contains("\"open\""), "{nothing}: {sent}");
        assert_eq!(s.look(), before, "{nothing}");
    }
}

#[test]
fn a_link_waits_for_the_host_and_never_changes_what_a_question_is_about() {
    let (mut s, stage) = open(chats_sample::start());
    let ask = MessageDialog {
        kind: MessageKind::Warning,
        title: String::new(),
        message: "Run this?".to_owned(),
        detail: String::new(),
        buttons: vec!["Run".to_owned(), "Cancel".to_owned()],
        default: 1,
        cancel: Some(1),
        checkbox: None,
    };
    stage.say(Msg::Asked(7, Ask::Message(ask)));
    s.settle();
    let link = format!("neuralgtr-native://chat/{}", a_chat());
    // The window asks for a tip by itself, which is a command too.
    let opened = |sent: String| sent.contains("\"open\"");
    let sent = go(&mut s, &stage, &link);
    assert!(!opened(sent.clone()), "{sent}");
    s.click("button \"Cancel\"").unwrap();
    stage.say(Msg::Notice("app:work".to_owned(), json!({})));
    s.settle();
    assert!(!opened(format!("{:?}", stage.take())), "it was dropped");

    // The program was started with it, before the host said anything.
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    stage.say(Msg::Address(Address::read(&link).unwrap()));
    s.settle();
    assert!(format!("{:?}", stage.take()).contains(&a_chat()), "{}", s.look());
}
