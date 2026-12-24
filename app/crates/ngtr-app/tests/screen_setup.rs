//! Screen control's setup on macOS and its settings (docs/product/code.md#screen-control).

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, ScreenAsked as Asked, Tag, chats_sample};
use serde_json::{Value, json};

fn open() -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    stage.take();
    (s, stage)
}

fn allowed(accessibility: &str, recording: &str) -> Value {
    json!({ "needed": true, "accessibility": accessibility, "screenRecording": recording })
}

/// What the host was asked about screen control since the last time.
fn asked(stage: &Stage) -> Vec<(Asked, &'static str, Option<Value>)> {
    let all = stage.take().into_iter();
    all.filter_map(|o| match o {
        Out::Call(Tag::Screen(of), channel, arg) => Some((of, channel, arg)),
        _ => None,
    })
    .collect()
}

fn answer(s: &mut Session, stage: &Stage, of: Asked, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Screen(of), reply));
    s.wait(0.01);
}

fn told(s: &mut Session, stage: &Stage, permissions: Value) -> Asked {
    stage.say(Msg::Notice("screen:setup".into(), permissions));
    s.wait(0.01);
    let all = asked(stage);
    assert_eq!(all.len(), 1, "it only looks: {all:?}");
    assert_eq!(all[0].1, "screen:permissions");
    all[0].0
}

#[test]
fn a_missing_permission_opens_the_setup_which_looks_again_until_all_is_allowed() {
    let (mut s, stage) = open();
    let of = told(&mut s, &stage, allowed("missing", "missing"));
    assert!(s.look().contains("Set up screen control"), "{}", s.look());
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    // System Settings only opens when the user presses the button.
    s.click("#allow-accessibility").unwrap();
    let all = asked(&stage);
    assert_eq!(
        (all[0].1, &all[0].2),
        ("screen:open-settings", &Some(json!({ "pane": "accessibility" })))
    );
    answer(&mut s, &stage, of, Ok(allowed("granted", "missing")));
    assert!(s.find("#allow-accessibility").is_err());
    assert!(s.find("#restart-app").is_err(), "nothing was allowed that needs one");
    s.wait(1.6);
    assert_eq!(asked(&stage), [(of, "screen:permissions", None)]);
    answer(&mut s, &stage, of, Ok(allowed("granted", "granted")));
    assert!(s.look().contains("Screen control is ready"));
    s.wait(5.0);
    assert!(asked(&stage).is_empty(), "nothing is left to look for");
    s.click("button \"Done\"").unwrap();
    s.settle();
    assert!(!s.look().contains("Screen control is ready"));
}

#[test]
fn a_restart_is_offered_after_screen_recording_and_one_that_fails_is_said() {
    let (mut s, stage) = open();
    let of = told(&mut s, &stage, allowed("granted", "missing"));
    s.click("#allow-screenRecording").unwrap();
    assert_eq!(asked(&stage)[0].2, Some(json!({ "pane": "screen-recording" })));
    s.click("#restart-app").unwrap();
    assert_eq!(asked(&stage), [(Asked::Restarted, "screen:restart", None)]);
    assert!(s.look().contains("Restarting NeuralGTR"));
    answer(&mut s, &stage, of, Ok(allowed("granted", "missing")));
    answer(&mut s, &stage, Asked::Restarted, Err("Not now.".into()));
    assert!(s.look().contains("Not now."));
    assert_eq!(asked(&stage).len(), 1, "it looks again");
    // macOS says itself that it applies later.
    let (mut s, stage) = open();
    told(&mut s, &stage, allowed("granted", "restart"));
    assert!(s.find("#restart-app").is_ok());
    assert!(s.find("#allow-screenRecording").is_err());
}

#[test]
fn a_closed_setup_stops_looking_and_an_old_answer_does_nothing() {
    let (mut s, stage) = open();
    let old = told(&mut s, &stage, allowed("missing", "missing"));
    s.click("button \"Not now\"").unwrap();
    answer(&mut s, &stage, old, Ok(allowed("missing", "missing")));
    s.wait(3.0);
    assert!(asked(&stage).is_empty());
    let new = told(&mut s, &stage, allowed("missing", "missing"));
    assert_ne!(old, new);
    answer(&mut s, &stage, old, Ok(allowed("granted", "granted")));
    assert!(s.look().contains("Set up screen control"));
    // What can't be read is said, never taken as a yes.
    answer(&mut s, &stage, new, Ok(json!({ "accessibility": "yes" })));
    assert!(s.look().contains("couldn't read the permissions"), "{}", s.look());
}

#[test]
fn settings_turn_it_off_and_on_and_put_back_what_was_not_saved() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::talk()));
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    s.click("#to-settings").unwrap();
    stage.take();
    s.click("tab \"Tools\"").unwrap();
    s.settle();
    assert!(asked(&stage).iter().any(|a| a.0 == Asked::Status));
    assert!(s.find("#screen-control").is_err(), "not before the host said that it is there");
    answer(&mut s, &stage, Asked::Status, Ok(json!({ "installed": true })));
    assert_eq!(asked(&stage).len(), 2);
    answer(&mut s, &stage, Asked::Settings, Ok(json!({ "ask": false, "access": "unset" })));
    answer(&mut s, &stage, Asked::Permissions, Ok(allowed("missing", "granted")));
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.click("#screen-control").unwrap();
    let sent = asked(&stage);
    assert_eq!(sent[0].2, Some(json!({ "ask": false, "access": "denied" })));
    assert!(s.find("#screen-ask").is_err());
    answer(&mut s, &stage, sent[0].0, Err("no".into()));
    assert!(s.look().contains("couldn't save this setting"), "{}", s.look());
    s.click("#screen-set-up").unwrap();
    s.settle();
    assert!(s.look().contains("Set up screen control"));
}
