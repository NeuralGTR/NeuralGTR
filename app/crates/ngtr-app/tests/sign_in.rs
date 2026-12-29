//! What a website wants of the user in the app's own window: a name and a password, where only what was typed answers, and the place.

use everglass::Located;
use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, chats_sample};
use ngtr_protocol::{Ask, SignInDialog};

fn asked(id: u64) -> Msg {
    Msg::Asked(
        id,
        Ask::SignIn(SignInDialog {
            message: "files.example asks for a name and password".to_owned(),
            detail: "They are sent to this website only.".to_owned(),
            name: "Name".to_owned(),
            password: "Password".to_owned(),
            give: "Sign In".to_owned(),
            cancel: "Cancel".to_owned(),
        }),
    )
}

fn window(ids: &[u64]) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    for id in ids {
        stage.say(asked(*id));
    }
    s.settle();
    stage.take();
    (s, stage)
}

fn step(s: &mut Session, line: &str) {
    s.step(line).unwrap_or_else(|e| panic!("{line}: {e}"));
    s.settle();
}

fn sent(stage: &Stage) -> Vec<String> {
    let answer = |o: &Out| match o {
        Out::Answer(id, answer) => Some(format!("{id} {}", serde_json::to_string(answer).unwrap())),
        _ => None,
    };
    stage.take().iter().filter_map(answer).collect()
}

#[test]
fn what_is_typed_goes_to_the_host_and_shows_nowhere() {
    let (mut s, stage) = window(&[7, 8]);
    assert!(s.look().contains("files.example asks"), "{}", s.look());
    step(&mut s, "click #sign-in-name");
    step(&mut s, "type ada");
    step(&mut s, "click #sign-in-password");
    step(&mut s, "type engine-1843");
    assert!(!s.look().contains("engine-1843"), "{}", s.look());
    step(&mut s, "key enter");
    assert_eq!(sent(&stage), [r#"7 {"given":{"name":"ada","password":"engine-1843"}}"#]);
    // The next question starts empty.
    assert!(!s.look().contains("ada"), "{}", s.look());
    step(&mut s, "click \"Sign In\"");
    assert_eq!(sent(&stage), [r#"8 {"given":{"name":"","password":""}}"#]);
}

#[test]
fn cancel_and_escape_give_nothing_of_what_was_typed() {
    for close in ["click \"Cancel\"", "key escape"] {
        let (mut s, stage) = window(&[7]);
        step(&mut s, "click #sign-in-password");
        step(&mut s, "type engine-1843");
        step(&mut s, close);
        assert_eq!(sent(&stage), [r#"7 {"given":null}"#], "{close}");
        assert!(!s.look().contains("files.example asks"));
    }
}

#[test]
fn it_fits_a_small_window_and_every_theme() {
    let (mut s, _stage) = window(&[7]);
    for size in ["size 1200x800", "size 375x700, dark"] {
        s.set(size).unwrap();
        s.settle();
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
    }
}

#[test]
fn the_place_goes_to_the_host_only_when_the_system_gives_it() {
    let (mut s, stage) = window(&[]);
    for (id, place, answer) in [
        (
            1,
            Located::Found {
                latitude: 52.5,
                longitude: 13.25,
            },
            r#"1 {"place":{"latitude":52.5,"longitude":13.25}}"#,
        ),
        (2, Located::Refused, r#"2 {"place":null}"#),
        (3, Located::Failed("off".to_owned()), r#"3 {"place":null}"#),
    ] {
        stage.say(Msg::Asked(id, Ask::FindPlace {}));
        s.settle();
        assert!(sent(&stage).is_empty());
        s.locate(place).unwrap();
        s.settle();
        assert_eq!(sent(&stage), [answer]);
    }
}
