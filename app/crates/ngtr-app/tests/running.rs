//! The models running on this computer, in the headers of chats and Code: what the button says, and stopping them.

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

/// A window with these models here, and Code in it or the chats.
fn open(local: Value, code: bool, size: &str) -> (Session, Stage) {
    let mut chats = chats_sample::start();
    chats["local"] = local;
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.set("size 1280x860").unwrap();
    s.settle();
    if code {
        s.click("#to-code").unwrap();
        s.wait(0.5);
    }
    s.set(size).unwrap();
    s.settle();
    // On a phone the Inspector covers the session.
    if code && size.contains("375") {
        press(&mut s, "#close-panel");
    }
    stage.take();
    (s, stage)
}

fn press(s: &mut Session, what: &str) {
    s.click(what).unwrap();
    s.settle();
}

/// What was asked of the host, by the model that is to stop.
fn stopped(stage: &Stage) -> Vec<String> {
    let id = |out: &Out| match out {
        Out::Call(Tag::Chat(ChatAsked::Stopped(id)), "chat:command", Some(command)) => {
            assert_eq!(*command, json!({ "type": "local.stop", "id": id }));
            id.clone()
        }
        other => panic!("{other:?}"),
    };
    stage.take().iter().map(id).collect()
}

fn answer(s: &mut Session, stage: &Stage, id: &str, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::Stopped(id.into())), reply));
    s.settle();
}

/// The sample's models, two of them running.
fn two() -> Value {
    let mut local = chats_sample::local();
    local["models"][1]["running"] = json!({ "ready": true });
    local
}

fn says(s: &mut Session) -> String {
    s.find("#running-models").unwrap().name.clone()
}

#[test]
fn the_button_is_there_only_while_something_runs_or_downloads() {
    for code in [false, true] {
        let mut none = chats_sample::local();
        none["models"][0]["running"] = Value::Null;
        let (mut s, _) = open(none, code, "size 1280x860");
        assert!(s.find("#running-models").is_err(), "code {code}: {}", s.look());
        let (mut s, _) = open(chats_sample::local(), code, "size 1280x860");
        assert_eq!(says(&mut s), "1 model running", "code {code}");
        let (mut s, _) = open(two(), code, "size 1280x860");
        assert_eq!(says(&mut s), "2 models running", "code {code}");
        // It isn't said to run before it can answer.
        let mut early = two();
        early["models"][1]["running"]["ready"] = json!(false);
        let (mut s, _) = open(early, code, "size 1280x860");
        assert_eq!(says(&mut s), "Getting ready…", "code {code}");
    }
}

#[test]
fn a_model_is_stopped_once_and_a_failure_is_said() {
    let (mut s, stage) = open(two(), true, "size 1280x860");
    press(&mut s, "#running-models");
    press(&mut s, "button \"Stop Qwen3.8 9B\"");
    assert_eq!(stopped(&stage), ["qwen3.8-9b"]);
    // While that one stops it can't be pressed again, and **Stop all** is for the rest.
    s.click("button \"Stop Qwen3.8 9B\"").ok();
    s.settle();
    assert!(stopped(&stage).is_empty());
    press(&mut s, "#stop-all");
    assert_eq!(stopped(&stage), ["gpt-oss-20b-local"]);
    answer(&mut s, &stage, "gpt-oss-20b-local", Err("It didn't stop.".into()));
    assert!(s.look().contains("It didn't stop."), "{}", s.look());
    press(&mut s, "button \"Stop gpt-oss 20B\"");
    assert_eq!(stopped(&stage), ["gpt-oss-20b-local"], "it can be tried again");
    assert!(!s.look().contains("It didn't stop."));
}

#[test]
fn it_leads_to_the_settings_of_local_models() {
    let (mut s, _) = open(chats_sample::local(), true, "size 1280x860");
    press(&mut s, "#running-models");
    assert!(s.find("#stop-all").is_err(), "one model has its own button");
    press(&mut s, "#manage-local");
    assert!(s.look().contains("Your models"), "{}", s.look());
    assert!(s.find("#manage-local").is_err(), "the menu is closed");
}

#[test]
fn it_fits_every_window() {
    for code in [false, true] {
        for size in ["size 1280x860", "size 1100x720, dark", "size 375x812", "size 375x812, dark"] {
            let (mut s, _) = open(two(), code, size);
            assert_eq!(s.audit(), [], "code {code}, {size}");
            press(&mut s, "#running-models");
            assert_eq!(s.audit(), [], "code {code}, {size}");
            let wide = if size.contains("375") { 375.0 } else { 1100.0_f64.max(1280.0) };
            let menu = s.find("dialog \"Running on this computer\"").unwrap().rect;
            assert!(menu.x0 >= 0.0 && menu.x1 <= wide, "code {code}, {size}: {menu:?}");
            s.step("key Escape").unwrap();
            s.settle();
            assert!(s.find("#manage-local").is_err(), "code {code}, {size}");
        }
    }
}

#[test]
fn a_click_on_the_notice_about_a_better_model_opens_the_models_on_this_computer() {
    for code in [false, true] {
        let (mut s, stage) = open(chats_sample::local(), code, "size 1280x860");
        assert!(s.find("#settings-section").is_err(), "code {code}: {}", s.look());
        stage.say(Msg::Notice("command".to_owned(), json!("something-newer")));
        s.settle();
        assert!(!s.look().contains("On this computer"), "code {code}: {}", s.look());
        stage.say(Msg::Notice("command".to_owned(), json!("local-models")));
        s.settle();
        assert!(s.look().contains("On this computer"), "code {code}: {}", s.look());
        stage.take();
    }
}
