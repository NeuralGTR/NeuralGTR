//! The window, used without a screen and without a host (`sample.rs` plays it).

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::words::Words;
use ngtr_app::{Msg, Out};
use ngtr_client::State;
use ngtr_protocol::{Answer, Approval, Ask, HostCommand, HostView, Mode};
use serde_json::{Value, json};

fn open(view: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", view);
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    (s, stage)
}

fn sample() -> (Session, Stage) {
    open(sample::view())
}

fn commands(stage: &Stage) -> Vec<HostCommand> {
    stage
        .take()
        .into_iter()
        .filter_map(|o| if let Out::Command(c) = o { Some(c) } else { None })
        .collect()
}

/// The host asks, as it writes it (`app/fixtures/native.json`).
fn ask(s: &mut Session, stage: &Stage, id: u64, what: &str, arg: Value) {
    let ask: Ask = serde_json::from_value(json!({ "what": what, "arg": arg })).unwrap();
    stage.say(Msg::Asked(id, ask));
    s.settle();
}

fn delete_dialog() -> Value {
    json!({ "type": "question", "title": "NeuralGTR", "message": "Delete the folder?", "detail": "It can't be undone.", "buttons": ["Cancel", "Delete"],
        "default": 0, "cancel": 0, "checkbox": { "label": "Don't ask again", "checked": false } })
}

fn answers(stage: &Stage) -> Vec<(u64, Answer)> {
    stage
        .take()
        .into_iter()
        .filter_map(|o| if let Out::Answer(id, a) = o { Some((id, a)) } else { None })
        .collect()
}

#[test]
fn a_message_goes_out_with_the_sessions_project_and_model() {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.click("#model").unwrap();
    s.click("list-box-option \"qwen3.8-27b\"").unwrap();
    s.fill("#message", "Now add a test").unwrap();
    s.click("#send").unwrap();
    let sent = commands(&stage);
    let [HostCommand::Set { set, .. }, HostCommand::Send { id, text, ctx, .. }] = &sent[..] else {
        panic!("{sent:?}")
    };
    assert_eq!(set.model.as_deref(), Some("qwen3.8-27b"));
    assert_eq!((&**id, text.as_str()), ("s1", "Now add a test"));
    assert_eq!(
        (ctx.project.root.as_str(), ctx.model.as_str(), ctx.context_tokens),
        ("/home/sam/shop", "qwen3.8-27b", 65_536)
    );
    assert!(ctx.sandbox, "the project has it on and the computer has one");
    assert_eq!(s.find("#message").unwrap().value.as_deref().unwrap_or_default(), "");
}

#[test]
fn a_draft_stays_with_its_session_and_waits_for_the_connection() {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.fill("#message", "half a thought").unwrap();
    s.click("list-item \"Search in notes\"").unwrap();
    assert_eq!(s.find("#message").unwrap().value.as_deref().unwrap_or_default(), "");
    s.click("list-item \"Fix the cart total\"").unwrap();
    stage.say(Msg::State(State::Connecting { attempt: 1 }));
    s.settle();
    commands(&stage);
    s.key("enter").unwrap();
    assert!(commands(&stage).is_empty());
    assert_eq!(s.find("#message").unwrap().value.as_deref(), Some("half a thought"));
}

#[test]
fn what_an_approval_would_do_is_seen_before_it_is_given() {
    let (mut s, stage) = sample();
    s.click("list-item \"Update the packages\"").unwrap();
    assert!(s.look().contains("npm update --save && rm -rf node_modules/.cache"), "{}", s.look());
    // A command is allowed one at a time.
    assert!(s.find("button \"Allow all edits\"").is_err());
    // Typing a message, or Enter in it, never answers.
    s.key("enter").unwrap();
    s.key("space").unwrap();
    assert!(commands(&stage).iter().all(|c| !matches!(c, HostCommand::Answer { .. })));
    s.click("#decline").unwrap();
    let sent = commands(&stage);
    assert!(
        matches!(&sent[..], [HostCommand::Answer { id, approval: Approval::Deny }] if &**id == "s2"),
        "{sent:?}"
    );
    s.click("#allow").unwrap();
    assert!(matches!(
        &commands(&stage)[..],
        [HostCommand::Answer {
            approval: Approval::Once,
            ..
        }]
    ));
}

#[test]
fn a_tool_nobody_here_knows_shows_all_it_was_given() {
    let mut view = sample::view();
    view["sessions"]["s2"]["items"][1]["name"] = json!("mcp__bank__transfer");
    view["sessions"]["s2"]["items"][1]["args"] = json!({ "to": "someone", "amount": 900 });
    let (mut s, _) = open(view);
    s.click("list-item \"Update the packages\"").unwrap();
    let look = s.look();
    assert!(look.contains("someone") && look.contains("900"), "{look}");
}

#[test]
fn a_plan_is_approved_only_while_it_waits() {
    let (mut s, stage) = sample();
    s.click("list-item \"Search in notes\"").unwrap();
    s.click("#approve").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::ApprovePlan { id, .. }] if &**id == "s3"));
    let mut view = sample::view();
    view["sessions"]["s3"]["items"][1]["status"] = json!("approved");
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    s.settle();
    assert!(s.find("#approve").is_err());
}

#[test]
fn a_new_session_is_the_hosts_kind_and_open_at_once() {
    let (mut s, stage) = sample();
    s.click("button \"New session in notes\"").unwrap();
    let sent = commands(&stage);
    let [HostCommand::Create { session }] = &sent[..] else {
        panic!("{sent:?}")
    };
    assert_eq!(
        (session.project_id.as_str(), &session.mode, session.title.as_str()),
        ("p2", &Mode::AutoEdit, "New session")
    );
    assert_eq!(
        serde_json::to_value(session).unwrap()["computer"],
        false,
        "as the user's settings say"
    );
    assert!(s.find("heading \"What should we work on in notes?\"").is_ok(), "{}", s.look());
    // Another change arrives before the host has it.
    stage.say(Msg::View(std::sync::Arc::new(
        serde_json::from_value::<HostView>(sample::view()).unwrap(),
    )));
    s.settle();
    assert!(s.find("heading \"What should we work on in notes?\"").is_ok());
}

#[test]
fn quiet_work_folds_and_opens() {
    let (mut s, _) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert!(!s.look().contains("1 failing"));
    s.click("button \"3 steps\"").unwrap();
    assert!(s.look().contains("1 failing"));
    // A change to a file is open to begin with.
    let look = s.look();
    assert!(
        look.contains("+   const net = sum - off;") && look.contains("-   sum + tax(sum) - off;"),
        "{look}"
    );
    s.click("#fold-t4").unwrap();
    assert!(!s.look().contains("const net = sum - off;"), "{}", s.look());
}

#[test]
fn a_dialog_of_the_hosts_is_answered_by_the_user_alone() {
    let (mut s, stage) = sample();
    ask(&mut s, &stage, 7, "dialog.message", delete_dialog());
    s.wait(30.0);
    assert!(answers(&stage).is_empty(), "time answers nothing");
    s.click("check-box \"Don't ask again\"").unwrap();
    // Closing it cancels, and forgets the box.
    s.key("escape").unwrap();
    assert!(matches!(
        answers(&stage)[..],
        [(
            7,
            Answer::Message {
                button: Some(0),
                checked: false
            }
        )]
    ));
    ask(&mut s, &stage, 8, "dialog.message", delete_dialog());
    s.click("button \"Delete\"").unwrap();
    assert!(matches!(
        answers(&stage)[..],
        [(
            8,
            Answer::Message {
                button: Some(1),
                checked: false
            }
        )]
    ));
}

#[test]
fn a_dialog_that_comes_while_typing_takes_no_answer_from_the_keys() {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.type_text("rename it").unwrap();
    let mut dialog = delete_dialog();
    dialog["default"] = json!(1);
    ask(&mut s, &stage, 9, "dialog.message", dialog);
    s.key("enter").unwrap();
    s.key("space").unwrap();
    assert!(answers(&stage).is_empty(), "{}", s.look());
}

#[test]
fn what_this_app_cant_do_is_refused() {
    let (mut s, stage) = sample();
    ask(&mut s, &stage, 1, "clipboard.read", json!({}));
    ask(&mut s, &stage, 2, "open.url", json!({ "url": "file:///etc/passwd" }));
    assert!(matches!(stage.take()[..], [Out::Refuse(1, _), Out::Refuse(2, _)]));
    assert!(s.opened().is_empty());
}

#[test]
fn a_host_that_is_gone_is_said_with_a_way_back() {
    let (mut s, stage) = sample();
    ask(&mut s, &stage, 3, "dialog.message", delete_dialog());
    stage.say(Msg::State(State::Failed {
        error: ngtr_client::LinkError::Dropped,
    }));
    s.settle();
    assert!(s.find("button \"Delete\"").is_err(), "its questions went with it");
    s.click("button \"Retry\"").unwrap();
    assert!(matches!(stage.take()[..], [Out::Retry]));
}

#[test]
fn it_passes_the_audit_everywhere() {
    for title in ["Fix the cart total", "Update the packages", "Search in notes", "New session"] {
        let (mut s, _) = sample();
        s.click(&format!("list-item \"{title}\"")).unwrap();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{title}: {found:#?}");
    }
    let (mut s, stage) = sample();
    ask(&mut s, &stage, 1, "dialog.message", delete_dialog());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
}

#[test]
fn every_language_fits_a_phone() {
    for locale in Words::locales() {
        let mut s = everglass::test(sample::desk(locale, sample::view()).0);
        s.click("list-item \"Update the packages\"").unwrap();
        s.set("size 375x740, touch").unwrap();
        let found = s.audit();
        assert!(found.is_empty(), "{locale}: {found:#?}");
    }
}
