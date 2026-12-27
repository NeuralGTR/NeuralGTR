//! The window before its host has answered (docs/product/desktop-core.md#the-first-moments).

use std::sync::{Arc, Mutex};

use everglass::Proxy;
use everglass::agent::Session;
use ngtr_app::{ChatAsked, Desk, Msg, Tag, Unlocking, chats_sample, sample};
use ngtr_client::State;
use serde_json::Value;

const LANGUAGES: [&str; 7] = ["en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans"];

/// A window whose host says only what the test says.
fn open(language: &str) -> (Session, Proxy<Msg>) {
    let kept: Arc<Mutex<Option<Proxy<Msg>>>> = Arc::default();
    let to = kept.clone();
    let desk = Desk::new(
        language,
        Box::new(move |proxy| {
            *to.lock().unwrap() = Some(proxy);
            Box::new(|_| {})
        }),
    );
    let mut s = everglass::test(desk);
    s.settle();
    let to = kept.lock().unwrap().take().unwrap();
    (s, to)
}

fn live(s: &mut Session, to: &Proxy<Msg>) {
    to.send(Msg::View(Arc::new(serde_json::from_value(sample::view()).unwrap())));
    to.send(Msg::State(State::Live { attempt: 0 }));
    s.settle();
}

fn chats(s: &mut Session, to: &Proxy<Msg>, state: Result<Value, String>) {
    to.send(Msg::Reply(Tag::Chat(ChatAsked::State), state));
    s.settle();
}

/// Nothing of Code's, and nothing to press.
fn starts(s: &mut Session) {
    let look = s.look();
    assert!(look.contains("Starting…"), "{look}");
    assert!(!look.contains("button"), "{look}");
    for of_code in ["#open-folder", "#to-chats", "heading"] {
        assert!(s.find(of_code).is_err(), "{of_code}: {look}");
    }
}

#[test]
fn it_opens_on_the_chats_and_never_shows_code_on_the_way() {
    let (mut s, to) = open("en");
    starts(&mut s);
    // Code's part has come, the chats haven't. Keys for Code do nothing yet.
    live(&mut s, &to);
    starts(&mut s);
    s.key("primary+n").unwrap();
    starts(&mut s);
    chats(&mut s, &to, Ok(chats_sample::start()));
    assert!(s.find("list \"Chat history\"").is_ok(), "{}", s.look());

    // The chats start again: the same, not Code.
    to.send(Msg::Notice("chat:reset".into(), Value::Null));
    s.settle();
    starts(&mut s);
}

#[test]
fn a_host_without_chats_shows_code() {
    let (mut s, to) = open("en");
    live(&mut s, &to);
    // An answer that the lost connection cut off says nothing about the host.
    to.send(Msg::State(State::Connecting { attempt: 1 }));
    chats(&mut s, &to, Err("The connection was lost.".into()));
    live(&mut s, &to);
    starts(&mut s);

    chats(&mut s, &to, Err("There are none.".into()));
    assert!(s.find("#open-folder").is_ok(), "{}", s.look());
    // It is still a host without chats while its connection is away.
    to.send(Msg::State(State::Connecting { attempt: 1 }));
    s.settle();
    assert!(s.find("#open-folder").is_ok(), "{}", s.look());
}

#[test]
fn a_link_to_a_session_goes_to_code_without_waiting_for_the_chats() {
    let (mut s, to) = open("en");
    let id = sample::view()["sessions"].as_object().unwrap().keys().next().unwrap().clone();
    let address = ngtr_app::address::Address::Session(id);
    to.send(Msg::Address(address));
    s.settle();
    starts(&mut s);
    live(&mut s, &to);
    assert!(s.find("#message").is_ok(), "{}", s.look());
}

#[test]
fn a_keychain_that_takes_long_is_explained_and_a_quick_one_is_not() {
    let (mut s, to) = open("en");
    to.send(Msg::Keychain(Unlocking::Asked));
    s.wait(1.0);
    starts(&mut s);
    to.send(Msg::Keychain(Unlocking::No));
    s.wait(3.0);
    starts(&mut s);

    to.send(Msg::Keychain(Unlocking::Asked));
    s.wait(2.0);
    let look = s.look();
    assert!(look.contains("Your computer is asking about its keychain"), "{look}");
    assert!(look.contains("If you say no, it starts anyway"), "{look}");
    to.send(Msg::Keychain(Unlocking::No));
    s.settle();
    starts(&mut s);
    live(&mut s, &to);
    chats(&mut s, &to, Ok(chats_sample::start()));
    assert!(s.find("list \"Chat history\"").is_ok(), "{}", s.look());
}

#[test]
fn a_start_that_fails_can_be_tried_again() {
    let (mut s, to) = open("en");
    to.send(Msg::State(State::Failed {
        error: ngtr_client::LinkError::Silent,
    }));
    s.settle();
    assert!(s.find("button \"Retry\"").is_ok(), "{}", s.look());
}

#[test]
fn it_reads_well_in_every_language_size_and_theme_and_text() {
    for language in LANGUAGES {
        for waits in [false, true] {
            let (mut s, to) = open(language);
            if waits {
                to.send(Msg::Keychain(Unlocking::Asked));
                s.wait(2.0);
            }
            for situation in ["size 1100x720", "size 800x600", "size 375x740, touch"] {
                for how in ["", ", dark", ", text 1.5"] {
                    let set = format!("{situation}{how}");
                    s.set(&set).unwrap();
                    assert!(s.audit().is_empty(), "{language} {set}: {:#?}", s.audit());
                }
            }
        }
    }
}
