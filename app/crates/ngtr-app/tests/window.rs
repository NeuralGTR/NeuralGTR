//! The window, used without a screen and without a host (`sample.rs` plays it).

use std::sync::Arc;

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::words::Words;
use ngtr_app::{AwayAsk, Branch, Does, Fact, Handed, Msg, Out, PaneAsk, Sent, SkillAsk, Tag};
use ngtr_client::State;
use ngtr_protocol::{Answer, Approval, Ask, HostCommand, HostView, Mode};
use serde_json::{Value, json};

fn open(view: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", view);
    let mut s = everglass::test(desk);
    // The panel beside the first session comes once the window's size is known.
    s.wait(0.1);
    s.settle();
    stage.take();
    (s, stage)
}

fn sample() -> (Session, Stage) {
    open(sample::view())
}

/// Without the panel, for what happens in a narrower window.
fn alone() -> (Session, Stage) {
    let (mut s, stage) = sample();
    s.click("#close-panel").unwrap();
    (s, stage)
}

fn orders(stage: &Stage) -> Vec<Out> {
    let sent = stage.take().into_iter();
    sent.filter(|o| matches!(o, Out::Order(..))).collect()
}

fn commands(stage: &Stage) -> Vec<HostCommand> {
    stage
        .take()
        .into_iter()
        .filter_map(|o| match o {
            Out::Command(c) | Out::Order(_, c) => Some(c),
            _ => None,
        })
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
    s.click("list-box-option \"Qwen3.8 27B\"").unwrap();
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
fn a_patch_that_waits_can_allow_all_edits() {
    let mut view = sample::view();
    let call = &mut view["sessions"]["s2"]["items"][1];
    call["name"] = json!("apply_patch");
    call["args"] = json!({ "patch": "*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** End Patch" });
    let (mut s, stage) = open(view);
    s.click("list-item \"Update the packages\"").unwrap();
    s.wait(0.6);
    s.click("button \"Allow all edits\"").unwrap();
    let sent = commands(&stage);
    assert!(
        matches!(&sent[..], [HostCommand::Answer { id, approval: Approval::Always, .. }] if &**id == "s2"),
        "{sent:?}"
    );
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
        matches!(&sent[..], [HostCommand::Answer { id, ask: Some(ask), approval: Approval::Deny, .. }] if &**id == "s2" && ask == "q1"),
        "{sent:?}"
    );
    s.wait(0.6);
    s.click("#allow").unwrap();
    // It says which question it is for, so the host never takes it for the next one.
    assert!(matches!(
        &commands(&stage)[..],
        [HostCommand::Answer {
            ask: Some(ask),
            approval: Approval::Once,
            ..
        }] if ask == "q1"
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
    assert!(look.contains("Let the agent do this?"), "{look}");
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
    s.set("size 1100x1600").unwrap();
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert!(!s.look().contains("1 failing"));
    s.click("button \"Ran 1 command, read 1 file, searched once\"").unwrap();
    s.click("button \"npm test\"").unwrap();
    assert!(s.look().contains("1 failing"), "{}", s.look());
    // A change to a file is open to begin with.
    let look = s.look();
    assert!(
        look.contains("  const net = sum - off;") && look.contains("  sum + tax(sum) - off;"),
        "{look}"
    );
    s.click("#fold-card-t4").unwrap();
    assert!(!s.look().contains("const net = sum - off;"), "{}", s.look());
}

/// The sample with other items in one of its sessions, all of it in the window.
fn with_items(id: &str, title: &str, items: Value) -> (Session, Stage) {
    let mut view = sample::view();
    view["sessions"][id]["items"] = items;
    let (mut s, stage) = open(view);
    s.set("size 1100x1600").unwrap();
    s.click(&format!("list-item \"{title}\"")).unwrap();
    stage.take();
    (s, stage)
}

fn row_of(s: &mut Session, label: &str) -> f64 {
    s.find(&format!("label \"{label}\"")).unwrap().rect.y0
}

#[test]
fn code_and_tables_are_copied_sorted_and_saved() {
    let table = "| Day | Sold |\n| --- | --- |\n| Mon | 9 |\n| Tue | 100 |\n| Wed | 20 |";
    let (mut s, _) = with_items(
        "s4",
        "New session",
        json!([{ "kind": "assistant", "id": "a", "text": table, "calls": [], "at": 1 }]),
    );
    s.click("button \"Copy\"").unwrap();
    assert_eq!(s.copied(), "Day\tSold\nMon\t9\nTue\t100\nWed\t20");
    assert!(s.look().contains("button \"Copied\""));
    s.wait(2.0);
    assert!(!s.look().contains("button \"Copied\""), "it says so for a moment only");

    let order = |s: &mut Session| {
        s.settle();
        let mut days = ["Mon", "Tue", "Wed"];
        days.sort_by(|a, b| row_of(s, a).total_cmp(&row_of(s, b)));
        days.join(" ")
    };
    assert_eq!(order(&mut s), "Mon Tue Wed");
    for days in ["Tue Wed Mon", "Mon Wed Tue", "Mon Tue Wed"] {
        s.click("column-header \"Sold\"").unwrap();
        assert_eq!(order(&mut s), days, "the largest first, then the smallest, then as it was written");
    }

    let file = std::env::temp_dir().join(format!("ngtr-table-{}.csv", std::process::id()));
    s.click("button \"Download CSV\"").unwrap();
    s.step(&format!("files {}", file.display())).unwrap();
    s.settle();
    let mut saved = std::fs::read_to_string(&file);
    for _ in 0..50 {
        if saved.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
        saved = std::fs::read_to_string(&file);
    }
    std::fs::remove_file(&file).unwrap();
    assert!(saved.unwrap().contains("Day,Sold"));
}

#[test]
fn a_turns_files_are_named_opened_and_shown_where_they_are() {
    let change = |id: &str, path: &str, before: Value| json!({ "kind": "tool", "id": id, "callId": id, "name": "write_file", "args": { "path": path }, "status": "done", "output": "", "edit": { "path": path, "before": before, "after": "new" } });
    let said = |id: &str| json!({ "kind": "assistant", "id": id, "text": "Done.", "calls": [], "at": 2 });
    let user = |id: &str| json!({ "kind": "user", "id": id, "text": "Go on", "at": 1 });
    let (mut s, stage) = with_items(
        "s4",
        "New session",
        json!([
            user("u1"),
            change("t1", "src/old.rs", json!("was")),
            said("a1"),
            user("u2"),
            change("t2", "site/page.html", json!("")),
            said("a2")
        ]),
    );
    let look = s.look();
    assert!(look.contains("1 file saved in ~/notes"), "{look}");
    s.click("button \"Open\"").unwrap();
    s.click("button \"Show in Finder\"").unwrap();
    s.click("button \"Show folder\"").unwrap();
    let page = json!({ "project": "p2", "path": "site/page.html" });
    assert_eq!(
        calls(&stage),
        [
            ("code:open", page.clone()),
            ("code:reveal", page),
            ("code:reveal", json!({ "project": "p2" }))
        ]
    );
    // The earlier turn's are one line, and code isn't opened, only shown.
    s.click("button \"1 file changed: old.rs\"").unwrap();
    assert_eq!(s.look().matches("button \"Open\"").count(), 1);
    assert_eq!(s.look().matches("button \"Show in Finder\"").count(), 2);
}

#[test]
fn an_offered_answer_is_sent_while_the_question_is_open() {
    let asks = json!({ "kind": "tool", "id": "q", "callId": "q", "name": "ask_user", "args": { "question": "Which one?", "choices": ["Red", "Blue"] }, "status": "done", "output": "" });
    let (mut s, stage) = with_items("s4", "New session", json!([asks]));
    s.click("button \"Blue\"").unwrap();
    let sent = commands(&stage);
    assert!(
        matches!(&sent[..], [HostCommand::Send { id, text, .. }] if &**id == "s4" && text == "Blue"),
        "{sent:?}"
    );
    // Once answered, it is only a record.
    let (mut s, stage) = with_items(
        "s4",
        "New session",
        json!([asks, { "kind": "user", "id": "u", "text": "Blue", "at": 2 }]),
    );
    let _ = s.click("button \"Red\"");
    assert!(commands(&stage).is_empty());
}

#[test]
fn a_command_can_be_allowed_for_good_only_when_one_rule_covers_it() {
    let call = |command: &str| json!([{ "kind": "tool", "id": "w1", "callId": "w1", "name": "run_command", "args": { "command": command }, "status": "waiting", "output": "" }]);
    let (mut s, stage) = with_items("s2", "Update the packages", call("npm test -- --watch"));
    assert!(s.look().contains("Always allow “npm test”"), "{}", s.look());
    s.wait(0.6);
    s.click("#always").unwrap();
    assert!(matches!(
        &commands(&stage)[..],
        [HostCommand::Answer {
            approval: Approval::Always,
            ..
        }]
    ));
    // What it would do can't be folded away while it is asked about: its line is no button, and has no arrow after its words.
    assert!(s.look().matches("npm test -- --watch").count() >= 2, "{}", s.look());
    let nodes = s.nodes();
    let line = nodes.iter().find(|n| n.key.as_deref() == Some("fold-card-w1"));
    assert!(line.is_none_or(|n| !n.pressable), "{}", s.look());
    let card = nodes.iter().find(|n| n.key.as_deref() == Some("approval")).unwrap().rect;
    let state = nodes
        .iter()
        .find(|n| n.name == "Waiting for you" && n.rect.y0 > card.y0)
        .unwrap()
        .rect;
    assert!((card.x1 - state.x1 - 13.0).abs() < 1.5, "{state:?} in {card:?}");
    let (mut s, _) = with_items("s2", "Update the packages", call("npm test && rm -rf /"));
    assert!(s.find("#allow").is_ok() && s.find("#always").is_err());
}

#[test]
fn a_rewind_brings_the_words_back_and_redo_takes_them_away() {
    let items = json!([
        { "kind": "checkpoint", "id": "c", "snapshot": "x", "label": "Before", "at": 1 },
        { "kind": "user", "id": "u1", "text": "Make it blue", "at": 1 },
        { "kind": "user", "id": "u2", "text": "Now red", "at": 2 },
    ]);
    let (mut s, stage) = with_items("s4", "New session", items);
    s.set("size 1280x860").unwrap();
    s.click("#rewind-u2").unwrap();
    // No files were kept before this one, so only the conversation can go back.
    assert_eq!(s.look().matches("menu-item").count(), 1, "{}", s.look());
    // Its name is in the text's colour, not in the pale one of the button it opens from.
    let at = s.find("menu-item \"Conversation only\"").unwrap().rect;
    let p = s.picture();
    let wide = usize::from(p.width);
    let scale = f64::from(p.width) / 1280.0;
    let span = |a: f64, b: f64| (a * scale) as usize..(b * scale) as usize;
    let rows = span(at.y0, at.y0 + 28.0);
    let places = rows.flat_map(|y| span(at.x0, at.x1).map(move |x| (y * wide + x) * 4));
    let darkest = places.map(|i| p.rgba[i]).min();
    assert!(darkest.unwrap() < 0x20, "{darkest:?}");
    s.key("escape").unwrap();
    s.click("#rewind-u1").unwrap();
    s.click("menu-item \"Files and conversation\"").unwrap();
    let sent = orders(&stage);
    let [Out::Order(tag, HostCommand::Rewind { id, item_id, restore, .. })] = &sent[..] else {
        panic!("one order")
    };
    assert_eq!((&**id, &**item_id, *restore), ("s4", "u1", Some(ngtr_protocol::RewindRestore::All)));
    assert_eq!(message(&mut s), "", "nothing is put in the field before the host has done it");
    stage.say(Msg::Reply(tag.clone(), Ok(json!("Make it blue"))));
    s.settle();
    assert_eq!(message(&mut s), "Make it blue");

    let mut view = sample::view();
    view["sessions"]["s4"]["redo"] = json!(1);
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    s.settle();
    s.click("button \"Redo\"").unwrap();
    let sent = orders(&stage);
    let [Out::Order(tag, HostCommand::Redo { .. })] = &sent[..] else {
        panic!("one order")
    };
    stage.say(Msg::Reply(tag.clone(), Ok(json!(true))));
    s.settle();
    assert_eq!(message(&mut s), "");
}

#[test]
fn a_message_can_wait_for_the_end_of_the_turn() {
    let (mut s, stage) = sample();
    s.click("list-item \"Update the packages\"").unwrap();
    assert!(s.find("#later").is_err() && s.find("#send").is_err(), "nothing is typed yet");
    let said = || match &commands(&stage)[..] {
        [HostCommand::Steer { text, queue, .. }] => (text.clone(), *queue),
        other => panic!("{other:?}"),
    };
    s.click("#message").unwrap();
    s.type_text("then the tests").unwrap();
    s.key("alt+enter").unwrap();
    assert_eq!(said(), ("then the tests".into(), true));
    s.type_text("and the docs").unwrap();
    s.click("#later").unwrap();
    assert_eq!(said(), ("and the docs".into(), true));
    s.click("#message").unwrap();
    s.type_text("now").unwrap();
    assert!(s.find("#stop").is_ok(), "it can still be stopped");
    s.click("#send").unwrap();
    assert_eq!(said(), ("now".into(), false));
}

#[test]
fn the_skills_commands_open_the_skills_tab() {
    for (typed, kind) in [("/skills", "skills"), ("/import-skill", "import-skill")] {
        let (mut s, stage) = command(typed, Ok(json!({ "kind": kind })));
        assert_eq!(message(&mut s), "", "{typed}");
        assert!(s.find("#import-zip").is_ok(), "{typed}: {}", s.look());
        let picks = stage.take().iter().any(|o| {
            matches!(o, Out::Call(_, "code:skill-import", Some(arg)) if arg["project"] == "p1" && arg["scope"] == "project" && arg["kind"] == "zip")
        });
        assert_eq!(picks, kind == "import-skill", "{typed}");
    }
}

#[test]
fn the_field_says_where_a_task_goes_and_how_hard_the_model_thinks() {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    let where_to = |s: &mut Session, models: Value| {
        stage.say(Msg::Reply(Tag::Models, Ok(models)));
        s.settle();
        s.look()
    };
    assert!(s.look().contains("NeuralGTR's model servers"));
    let of = |label: &str| json!([{ "id": "m", "title": "Mine", "provider": { "label": label } }]);
    assert!(where_to(&mut s, of("Local (Ollama)")).contains("nothing leaves it"));
    assert!(where_to(&mut s, of("OpenRouter")).contains("the code it reads to OpenRouter."));
    stage.say(Msg::Reply(Tag::Models, Err("no answer".into())));
    s.settle();
    assert!(s.look().contains("Models unavailable: no answer"));
    stage.take();
    s.click("#variant").unwrap();
    s.click("list-box-option \"Deep\"").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Set { set, .. }] if set.variant.as_deref() == Some("deep")));
}

/// Types a command in the first session and gives the host's answer to it.
fn command(typed: &str, answer: Result<Value, String>) -> (Session, Stage) {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.fill("#message", typed).unwrap();
    s.click("#send").unwrap();
    let asked = stage.take();
    let tag = asked
        .iter()
        .find_map(|o| match o {
            Out::Call(tag @ Tag::Slash(..), "app:command", Some(arg)) if arg["text"] == typed && arg["project"] == "p1" => {
                Some(tag.clone())
            }
            _ => None,
        })
        .expect("the host is asked");
    assert!(
        !asked.iter().any(|o| matches!(o, Out::Command(HostCommand::Send { .. }))),
        "nothing is sent before it answers"
    );
    assert_eq!(message(&mut s), typed);
    assert!(s.click("#send").is_err() || stage.take().is_empty(), "and it isn't asked twice");
    stage.say(Msg::Reply(tag, answer));
    s.settle();
    (s, stage)
}

#[test]
fn the_slash_menu_is_moved_through_and_filled_in_from_the_keyboard() {
    let (mut s, stage) = alone();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.click("#message").unwrap();
    s.type_text("/").unwrap();
    assert!(s.find("#slash-menu").is_ok());
    assert!(!s.look().contains("/btw"), "what needs a panel that isn't here isn't offered");
    s.type_text("te").unwrap();
    assert!(s.look().contains("Skill"), "{}", s.look());
    s.key("tab").unwrap();
    assert_eq!(message(&mut s), "/test ");
    assert!(s.find("#slash-menu").is_err());
    s.fill("#message", "/").unwrap();
    s.key("down").unwrap();
    s.key("down").unwrap();
    s.key("up").unwrap();
    assert!(s.find("#slash-1").unwrap().checked == Some(true), "{}", s.look());
    s.key("escape").unwrap();
    assert!(s.find("#slash-menu").is_err());
    assert_eq!(message(&mut s), "/");
    // Enter runs a command that takes no words.
    s.fill("#message", "/comp").unwrap();
    stage.take();
    s.key("enter").unwrap();
    assert!(
        stage
            .take()
            .iter()
            .any(|o| matches!(o, Out::Call(Tag::Slash(_, typed), ..) if typed == "/compact")),
        "it is asked about"
    );
    for situation in ["size 1100x720", "size 375x740, touch"] {
        s.set(situation).unwrap();
        s.fill("#message", "/").unwrap();
        assert!(s.audit().is_empty(), "{situation}: {:#?}", s.audit());
    }
}

#[test]
fn a_file_is_named_where_the_caret_is_and_a_folder_opens_the_next_menu() {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.fill("#message", "see  please").unwrap();
    s.key("home").unwrap();
    for _ in 0..4 {
        s.key("right").unwrap();
    }
    stage.take();
    s.type_text("@").unwrap();
    s.settle();
    let asked = stage.take();
    for channel in ["code:files", "code:references"] {
        let here = |o: &Out| matches!(o, Out::Call(Tag::Mentionable(..), c, Some(arg)) if *c == channel && arg["project"] == "p1");
        assert_eq!(asked.iter().filter(|o| here(o)).count(), 1, "{channel}: {asked:?}");
    }
    assert!(s.find("list-box-option \"@docs Reference\"").is_ok(), "{}", s.look());
    assert!(s.audit().is_empty(), "{:#?}", s.audit());
    s.type_text("li").unwrap();
    s.settle();
    s.key("tab").unwrap();
    s.settle();
    assert_eq!(message(&mut s), "see @src/lib/ please");
    assert!(s.find("list-box-option \"@src/lib/my notes.md\"").is_ok(), "{}", s.look());
    s.type_text("my").unwrap();
    s.settle();
    s.key("enter").unwrap();
    s.settle();
    assert_eq!(message(&mut s), "see @src/lib/my\\ notes.md please");
    assert!(s.find("#mention-menu").is_err());
    assert!(commands(&stage).is_empty(), "nothing was sent");
    // The caret is right after it.
    s.type_text("and ").unwrap();
    assert_eq!(message(&mut s), "see @src/lib/my\\ notes.md and please");
}

#[test]
fn an_at_with_nothing_to_offer_says_why_until_it_is_closed() {
    let (mut s, _stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.fill("#message", "@zzz").unwrap();
    s.settle();
    assert!(s.look().contains("No file or folder matches “zzz”"), "{}", s.look());
    assert!(s.audit().is_empty(), "{:#?}", s.audit());
    s.key("escape").unwrap();
    assert!(s.find("#mention-menu").is_err());
    s.fill("#message", "me@example.com").unwrap();
    s.settle();
    assert!(s.find("#mention-menu").is_err());
}

#[test]
fn a_command_does_what_the_host_says_it_does() {
    let (_, stage) = command(
        "/test the cart",
        Ok(json!({ "kind": "send", "text": "Use the skill", "run": { "agent": "tester" } })),
    );
    let sent = commands(&stage);
    let [
        HostCommand::Send {
            text,
            command: Some(typed),
            run: Some(run),
            goal: false,
            ..
        },
    ] = &sent[..]
    else {
        panic!("{sent:?}")
    };
    assert_eq!(
        (text.as_str(), typed.as_str(), run.agent.as_deref()),
        ("Use the skill", "/test the cart", Some("tester"))
    );

    let (_, stage) = command("/plan a search", Ok(json!({ "kind": "send", "text": "a search", "mode": "plan" })));
    let sent = commands(&stage);
    assert!(
        matches!(&sent[..], [HostCommand::Set { set, .. }, HostCommand::Send { .. }] if set.mode == Some(Mode::Plan)),
        "{sent:?}"
    );

    let (_, stage) = command("/goal it passes", Ok(json!({ "kind": "goal", "objective": "it passes" })));
    assert!(matches!(&commands(&stage)[..], [HostCommand::Send { goal: true, text, .. }] if text == "it passes"));

    let (mut s, stage) = command("/compact", Ok(json!({ "kind": "compact" })));
    assert!(matches!(&commands(&stage)[..], [HostCommand::Compact { .. }]));
    stage.say(Msg::Reply(Tag::Compacted, Ok(json!(false))));
    s.settle();
    assert!(s.look().contains("Nothing to summarize yet"));

    // What isn't a command goes out as it was typed.
    let (_, stage) = command("/usr is missing", Ok(Value::Null));
    assert!(matches!(&commands(&stage)[..], [HostCommand::Send { text, command: None, .. }] if text == "/usr is missing"));
}

#[test]
fn a_command_that_cant_run_says_why_and_keeps_what_was_typed() {
    let (mut s, stage) = command("/ship now", Err("You didn't allow it.".into()));
    assert!(s.look().contains("You didn't allow it.") && commands(&stage).is_empty());
    assert_eq!(message(&mut s), "/ship now");
    let (mut s, stage) = command("/btw why", Ok(json!({ "kind": "side", "question": "why" })));
    assert!(s.look().contains("/btw why (missing)") && commands(&stage).is_empty());
    assert!(s.audit().is_empty(), "{:#?}", s.audit());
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
    s.wait(0.6);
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
    let attaches = "mailto:a@example.com?attach=/etc/passwd";
    ask(&mut s, &stage, 3, "open.url", json!({ "url": attaches }));
    assert!(matches!(
        stage.take()[..],
        [Out::Refuse(1, _), Out::Refuse(2, _), Out::Refuse(3, _)]
    ));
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
    assert!(!s.look().contains("dialog \""), "its questions went with it");
    s.click("button \"Retry\"").unwrap();
    assert!(matches!(stage.take()[..], [Out::Retry]));
}

#[test]
fn it_passes_the_audit_everywhere() {
    for title in ["Fix the cart total", "Update the packages", "Search in notes", "New session"] {
        let (mut s, _) = sample();
        s.click(&format!("list-item \"{title}\"")).unwrap();
        s.click("#close-panel").unwrap();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{title}: {found:#?}");
    }
    let (mut s, stage) = alone();
    ask(&mut s, &stage, 1, "dialog.message", delete_dialog());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
}

#[test]
fn every_language_fits_a_phone() {
    for locale in Words::locales() {
        let mut s = everglass::test(sample::desk(locale, sample::view()).0);
        s.click("list-item \"Update the packages\"").unwrap();
        s.click("#close-panel").unwrap();
        s.set("size 375x740, touch").unwrap();
        let found = s.audit();
        assert!(found.is_empty(), "{locale}: {found:#?}");
    }
}

/// What goes out with the next message.
fn send(s: &mut Session, stage: &Stage) -> Option<(String, Vec<String>)> {
    s.click("#send").unwrap();
    commands(stage).into_iter().find_map(|c| match c {
        HostCommand::Send { text, attachments, .. } => Some((text, attachments.into_iter().map(|a| a.name).collect())),
        _ => None,
    })
}

fn message(s: &mut Session) -> String {
    s.find("#message").unwrap().value.unwrap_or_default()
}

/// The empty session, with a model that sees.
fn seeing() -> (Session, Stage) {
    let (mut s, stage) = sample();
    s.click("list-item \"New session\"").unwrap();
    s.click("#model").unwrap();
    s.click("list-box-option \"Qwen3.8 27B\"").unwrap();
    let mut view = sample::view();
    view["sessions"]["s4"]["model"] = json!("qwen3.8-27b");
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    s.settle();
    stage.take();
    (s, stage)
}

#[test]
fn files_are_picked_dropped_and_pasted_and_go_with_the_message() {
    let (mut s, stage) = seeing();
    s.click("#attach").unwrap();
    s.step("files /work/notes.md, /work/shot.png").unwrap();
    s.settle();
    // The picture is named where the caret is, and the keyboard is back in the text.
    assert_eq!(message(&mut s), "@shot.png ");
    s.type_text("is wrong").unwrap();
    s.step("drop #main = /work/plan.pdf").unwrap();
    s.step("paste-files /work/data.csv").unwrap();
    s.settle();
    let look = s.look();
    for name in ["notes.md", "shot.png", "plan.pdf", "data.csv", "CSV · 2 KB", "PDF · 2 KB"] {
        assert!(look.contains(name), "{name} in {look}");
    }
    assert_eq!(
        send(&mut s, &stage),
        Some((
            "@shot.png is wrong".into(),
            ["notes.md", "shot.png", "plan.pdf", "data.csv"].map(String::from).to_vec()
        ))
    );
    assert!(s.find("#attached").is_err(), "gone with the message");
}

#[test]
fn a_copied_picture_is_pasted_and_named() {
    let (mut s, stage) = seeing();
    let file = std::env::temp_dir().join(format!("ngtr-paste-{}.png", std::process::id()));
    std::fs::write(&file, s.png()).unwrap();
    s.click("#message").unwrap();
    let pasted = s.step(&format!("paste-picture {}", file.display()));
    std::fs::remove_file(&file).unwrap();
    pasted.unwrap();
    s.settle();
    let asked = stage.take();
    assert!(
        asked
            .iter()
            .any(|o| matches!(o, Out::Read { files, images: true, .. } if matches!(files[..], [Handed::Picture(_)])))
    );
    assert_eq!(message(&mut s), "@pasted-image-1.png ");
    // Deleting the text deletes the picture that it names.
    s.fill("#message", "").unwrap();
    assert!(s.find("button \"Remove pasted-image-1.png\"").is_err(), "{}", s.look());
    // A file that isn't named needs no text to be sent.
    s.step("drop #main = /work/notes.md").unwrap();
    s.settle();
    assert_eq!(send(&mut s, &stage), Some((String::new(), vec!["notes.md".into()])));
}

#[test]
fn a_picture_and_its_name_go_together() {
    let (mut s, stage) = seeing();
    let attach = |s: &mut Session| {
        s.step("drop #main = /work/a.png, /work/b.png").unwrap();
        s.settle();
    };
    attach(&mut s);
    assert_eq!(message(&mut s), "@a.png @b.png ");
    // Backspace after a name takes both.
    s.key("backspace").unwrap();
    assert_eq!(message(&mut s), "@a.png ");
    assert!(s.find("button \"Remove b.png\"").is_err() && s.find("button \"Remove a.png\"").is_ok());
    // Taking a picture out takes its name, and one can be named again.
    s.click("button \"Write @a.png in the message\"").unwrap();
    assert_eq!(message(&mut s), "@a.png @a.png ");
    s.click("button \"Remove a.png\"").unwrap();
    assert_eq!(message(&mut s), "");
    // Deleted with other words, names take their pictures too, and undoing that brings them back.
    attach(&mut s);
    s.type_text("differ").unwrap();
    s.key("primary+a").unwrap();
    s.key("backspace").unwrap();
    assert!(s.find("button \"Remove a.png\"").is_err() && s.find("button \"Remove b.png\"").is_err());
    s.key("primary+z").unwrap();
    assert_eq!(send(&mut s, &stage).unwrap().1, ["a.png", "b.png"]);
}

/// How many dots of the message field are neither its background nor letters, but the mark behind a name.
fn marked(s: &mut Session) -> usize {
    s.wait(0.1);
    s.settle();
    let field = s.nodes().into_iter().find(|n| n.key.as_deref() == Some("message")).unwrap().rect;
    let (w, _, dots) = ngtr_pictures::small(&s.png(), u32::MAX).unwrap();
    let scale = f64::from(w) / 1200.0;
    let dot = |x: f64, y: f64| {
        let at = ((y * scale) as usize * w as usize + (x * scale) as usize) * 4;
        [dots[at], dots[at + 1], dots[at + 2]].map(f64::from)
    };
    let around = dot(field.x1 - 2.0, field.y1 - 2.0);
    // A fifth of the accent, which is 0d0d0d in light.
    let mark = around.map(|c| c * 0.8 + 13.0 * 0.2);
    let mut found = 0;
    for y in field.y0 as usize..field.y1 as usize {
        for x in field.x0 as usize..field.x1 as usize {
            let d = dot(x as f64, y as f64);
            found += usize::from(d.iter().zip(mark).all(|(a, b)| (a - b).abs() < 3.0));
        }
    }
    found
}

#[test]
fn a_pictures_name_is_marked_in_the_message() {
    let (mut s, _stage) = seeing();
    s.set("size 1200x800").unwrap();
    s.step("drop #main = /work/a.png").unwrap();
    s.settle();
    assert_eq!(message(&mut s), "@a.png ");
    let one = marked(&mut s);
    assert!(one > 200, "{one}");
    s.type_text("and @a.png too").unwrap();
    let two = marked(&mut s);
    assert!(two > one * 3 / 2, "{one} {two}");
    // The name of something else isn't one.
    s.type_text(", not @b.png").unwrap();
    assert!(marked(&mut s) < two + 40);
}

#[test]
fn nothing_goes_out_while_a_file_is_read_and_a_late_one_reaches_its_own_session() {
    let (mut s, stage) = seeing();
    s.fill("#message", "look").unwrap();
    s.step("drop #main = /slow/big.pdf").unwrap();
    assert!(s.look().contains("Reading 1…"));
    s.key("enter").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert!(!s.look().contains("Reading 1…"));
    let big = json!({ "attachments": [{ "id": "b", "name": "big.pdf", "size": 9, "kind": "pdf", "text": "x", "truncated": false }], "mention": [], "error": null });
    stage.say(Msg::Reply(Tag::Read, Ok(big)));
    s.settle();
    assert!(!s.look().contains("big.pdf"));
    s.click("list-item \"New session\"").unwrap();
    assert_eq!(send(&mut s, &stage), Some(("look".into(), vec!["big.pdf".into()])));
}

#[test]
fn what_cant_be_attached_is_said() {
    let (mut s, stage) = sample();
    // Its model sees no pictures.
    s.click("list-item \"New session\"").unwrap();
    s.step("drop #main = /work/shot.png").unwrap();
    assert!(s.look().contains("shot.png: this model can't read images."), "{}", s.look());
    s.step("drop #main = /slow/x.txt").unwrap();
    assert!(!s.look().contains("can't read images"), "a new try clears it");
    stage.say(Msg::Reply(Tag::Read, Err("The host is gone.".into())));
    s.settle();
    assert!(s.look().contains("The host is gone."));
    // A task that runs takes words only.
    s.click("list-item \"Update the packages\"").unwrap();
    s.step("drop #main = /work/notes.md").unwrap();
    s.fill("#message", "use this").unwrap();
    stage.take();
    s.key("enter").unwrap();
    assert!(commands(&stage).is_empty());
    assert!(
        s.look().contains("Attachments and / commands go with your next message"),
        "{}",
        s.look()
    );
    assert_eq!(message(&mut s), "use this");
}

#[test]
fn a_model_without_eyes_gets_the_one_that_describes_for_it() {
    let (mut s, stage) = sample();
    let eyes = json!({ "id": "eyes", "vision": true });
    stage.say(Msg::Reply(
        Tag::Models,
        Ok(json!([{ "id": "blind", "context_length": 9, "describer": eyes }, { "id": "eyes", "vision": true, "describer": null }])),
    ));
    s.click("list-item \"New session\"").unwrap();
    s.step("drop #main = /work/shot.png").unwrap();
    s.settle();
    s.click("#send").unwrap();
    let ctx = commands(&stage)
        .into_iter()
        .find_map(|c| if let HostCommand::Send { ctx, .. } = c { Some(ctx) } else { None });
    let ctx = serde_json::to_value(ctx.unwrap()).unwrap();
    assert_eq!((&ctx["model"], &ctx["describer"]["id"]), (&json!("blind"), &json!("eyes")));
    assert!(ctx["modelInfo"].get("describer").is_none());
}

#[test]
fn files_held_over_the_session_light_up_the_message_box() {
    let (mut s, _) = seeing();
    let plain = s.png();
    s.step("over #main").unwrap();
    assert!(s.png() != plain);
    s.step("over").unwrap();
    assert!(s.png() == plain);
}

#[test]
fn a_sent_message_shows_its_files() {
    let (mut s, _) = sample();
    s.set("size 1100x1600").unwrap();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.settle();
    let look = s.look();
    assert!(
        look.contains("image \"cart.png\"") && look.contains("LOG · 145 KB · truncated"),
        "{look}"
    );
    assert!(s.find("button \"Remove checkout.log\"").is_err());
}

/// The first session with its terminal open.
fn shell() -> (Session, Stage) {
    let (mut s, stage) = sample();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.key("ctrl+`").unwrap();
    s.settle();
    (s, stage)
}

/// What the terminal was asked, without its size.
fn typed(stage: &Stage) -> Vec<(String, Value)> {
    let calls = stage.take().into_iter().filter_map(|o| match o {
        Out::Call(Tag::Terminal(project, _), channel, arg) => {
            let mut arg = arg.unwrap();
            assert_eq!(arg["project"], json!(&*project));
            arg.as_object_mut().unwrap().remove("project");
            Some((channel.trim_start_matches("code:terminal-").to_owned(), arg))
        }
        _ => None,
    });
    calls.filter(|c| c.0 != "resize").collect()
}

#[test]
fn commands_run_in_the_projects_terminal() {
    let (mut s, stage) = shell();
    assert_eq!(typed(&stage), [("open".into(), json!({}))]);
    // The keyboard is in the line already.
    s.type_text("npm test").unwrap();
    s.key("enter").unwrap();
    s.settle();
    assert_eq!(typed(&stage), [("input".into(), json!({ "line": "npm test" }))]);
    let look = s.look();
    assert!(
        look.contains("✓ cart › adds the tax") && look.contains("2 tests passed") && !look.contains("60%"),
        "{look}"
    );
    assert!(look.contains("shop/src"), "{look}");
    // What was typed before comes back with the arrows.
    s.type_text("ls").unwrap();
    s.key("enter").unwrap();
    s.key("up").unwrap();
    s.key("up").unwrap();
    assert_eq!(s.find("#shell-line").unwrap().value.as_deref(), Some("npm test"));
    s.key("down").unwrap();
    s.key("down").unwrap();
    assert_eq!(s.find("#shell-line").unwrap().value.as_deref(), Some(""));
    stage.take();
    s.key("ctrl+l").unwrap();
    s.settle();
    assert_eq!(typed(&stage), [("clear".into(), json!({}))]);
    assert!(s.look().contains("A shell in shop"), "{}", s.look());
    // Closed, it goes on, and the message field has the keyboard again.
    s.key("ctrl+`").unwrap();
    assert!(s.find("#panel").is_err());
    s.type_text("hi").unwrap();
    assert_eq!(message(&mut s), "hi");
    assert!(typed(&stage).is_empty());
}

#[test]
fn a_running_command_takes_input_and_is_stopped() {
    let (mut s, stage) = shell();
    s.type_text("sleep 9").unwrap();
    s.key("enter").unwrap();
    s.settle();
    assert!(s.find("text-input \"Input for the running command\"").is_ok(), "{}", s.look());
    stage.take();
    // Ctrl+C with something selected copies it.
    s.type_text("abc").unwrap();
    s.key("primary+a").unwrap();
    s.key("ctrl+c").unwrap();
    assert!(typed(&stage).is_empty());
    s.key("end").unwrap();
    s.key("ctrl+c").unwrap();
    s.settle();
    assert_eq!(typed(&stage), [("interrupt".into(), json!({}))]);
    assert_eq!(s.find("#shell-line").unwrap().value.as_deref(), Some(""));
    assert!(s.find("button \"Stop command\"").is_err());
    s.click("button \"Restart\"").unwrap();
    s.settle();
    assert_eq!(typed(&stage), [("close".into(), json!({})), ("open".into(), json!({}))]);
    // Its shell ended for a moment, and the line has the keyboard again.
    s.type_text("ls").unwrap();
    assert_eq!(s.find("#shell-line").unwrap().value.as_deref(), Some("ls"));
}

#[test]
fn a_full_screen_program_gets_every_key() {
    let (mut s, stage) = shell();
    s.type_text("vim").unwrap();
    s.key("enter").unwrap();
    s.settle();
    assert!(s.look().contains("const net = sum - off;"), "{}", s.look());
    stage.take();
    s.type_text("i").unwrap();
    for key in ["escape", "up", "tab", "ctrl+w", "enter", "backspace"] {
        s.key(key).unwrap();
    }
    s.settle();
    let keys: Vec<Value> = typed(&stage)
        .into_iter()
        .map(|(what, arg)| (what == "keys").then(|| arg["data"].clone()).unwrap())
        .collect();
    assert_eq!(keys, ["i", "\x1b", "\x1b[A", "\t", "\x17", "\r", "\x7f"]);
    s.key("ctrl+c").unwrap();
    s.settle();
    assert!(s.find("#shell-line").is_ok());
}

#[test]
fn escape_in_a_program_stops_no_task() {
    let (mut s, stage) = sample();
    s.click("list-item \"Update the packages\"").unwrap();
    s.key("ctrl+`").unwrap();
    s.settle();
    s.type_text("vim").unwrap();
    s.key("enter").unwrap();
    s.settle();
    stage.take();
    s.key("escape").unwrap();
    s.settle();
    let asked = stage.take();
    assert!(
        matches!(&asked[..], [Out::Call(Tag::Terminal(..), "code:terminal-keys", _)]),
        "{asked:?}"
    );
}

#[test]
fn a_notice_the_window_doesnt_know_changes_nothing() {
    let (mut s, stage) = shell();
    let before = s.look();
    stage.say(Msg::Notice("code:something-new".into(), json!({ "project": 3 })));
    stage.say(Msg::Notice("code:terminal".into(), json!({ "not": "a terminal" })));
    s.settle();
    assert_eq!(s.look(), before);
}

#[test]
fn a_terminal_is_told_its_size() {
    let (mut s, stage) = shell();
    let sizes = |stage: &Stage| -> Vec<(u64, u64)> {
        let sizes = stage.take().into_iter().filter_map(|o| match o {
            Out::Call(_, "code:terminal-resize", Some(a)) => Some((a["cols"].as_u64().unwrap(), a["rows"].as_u64().unwrap())),
            _ => None,
        });
        sizes.collect()
    };
    let first = sizes(&stage);
    let [(cols, rows)] = first[..] else { panic!("{first:?}") };
    assert!((40..=50).contains(&cols) && rows > 20, "{cols} by {rows}");
    s.set("size 1280x500").unwrap();
    s.settle();
    let smaller = sizes(&stage);
    assert!(smaller.last().is_some_and(|n| n.0 == cols && n.1 < rows), "{smaller:?}");
}

#[test]
fn a_terminal_that_cant_start_says_why_and_tries_again_when_the_host_is_back() {
    let (mut s, stage) = shell();
    let project = stage
        .take()
        .into_iter()
        .find_map(|o| {
            if let Out::Call(Tag::Terminal(p, _), ..) = o {
                Some(p)
            } else {
                None
            }
        })
        .unwrap();
    stage.say(Msg::State(State::Connecting { attempt: 1 }));
    stage.say(Msg::State(State::Live { attempt: 1 }));
    s.settle();
    assert_eq!(typed(&stage), [("open".into(), json!({}))]);
    stage.say(Msg::Reply(Tag::Terminal(project, Does::Open), Err("No shell here.".into())));
    s.settle();
    assert!(s.look().contains("alert \"No shell here.\""), "{}", s.look());
}

#[test]
fn the_terminal_passes_the_audit_everywhere() {
    let (mut s, _) = shell();
    for line in ["npm test", "sleep 1"] {
        s.fill("#shell-line", line).unwrap();
        s.key("enter").unwrap();
    }
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
    for locale in Words::locales() {
        let mut s = everglass::test(sample::desk(locale, sample::view()).0);
        s.click("list-item \"Update the packages\"").unwrap();
        s.key("ctrl+`").unwrap();
        s.set("size 375x740, touch").unwrap();
        let found = s.audit();
        assert!(found.is_empty(), "{locale}: {found:#?}");
    }
}

/// The first session in a window with room for the panel.
fn beside() -> (Session, Stage) {
    let (mut s, stage) = sample();
    s.set("size 1400x3000").unwrap();
    s.settle();
    s.click("list-item \"Update the packages, Waiting for your OK\"").unwrap();
    s.settle();
    stage.take();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.settle();
    (s, stage)
}

#[test]
fn the_overview_is_beside_a_session_only_where_there_is_room() {
    let (mut s, stage) = beside();
    assert!(s.find("tab \"Overview\"").unwrap().checked == Some(true));
    // Closed, it is there again for the next session, whose project is asked about once.
    s.click("#close-panel").unwrap();
    assert!(s.find("#panel").is_err());
    stage.take();
    s.click("list-item \"Search in notes, Plan ready for review\"").unwrap();
    s.settle();
    assert!(s.find("#panel").is_ok());
    let asked = stage.take();
    for channel in ["code:instructions", "code:hooks", "code:mcp-servers", "code:background-list"] {
        let here = |o: &Out| matches!(o, Out::Call(Tag::Fact(..), c, Some(a)) if *c == channel && a["project"] == "p2");
        assert_eq!(asked.iter().filter(|o| here(o)).count(), 1, "{channel}");
    }
    let (mut s, stage) = alone();
    s.set("size 800x700").unwrap();
    s.settle();
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert!(s.find("#panel").is_err());
    assert!(!stage.take().iter().any(|o| matches!(o, Out::Call(Tag::Fact(..), ..))));
}

/// The hooks, tool servers and plugins of a project are asked about in a turn, so they may be on after it.
#[test]
fn what_a_turn_may_turn_on_is_read_again_when_it_ends() {
    let (mut s, stage) = beside();
    let mut view = sample::view();
    view["running"]["s1"] = json!({ "pending": null, "queue": [] });
    let read = |stage: &Stage| {
        let out = stage.take();
        ["code:hooks", "code:mcp-servers", "code:plugins"]
            .map(|channel| out.iter().filter(|o| matches!(o, Out::Call(_, c, _) if *c == channel)).count())
    };
    read(&stage);
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    s.settle();
    assert_eq!(read(&stage), [1, 1, 1], "a turn started");
    stage.say(Msg::View(std::sync::Arc::new(
        serde_json::from_value::<HostView>(sample::view()).unwrap(),
    )));
    s.settle();
    assert_eq!(read(&stage), [1, 1, 1], "it ended");
}

#[test]
fn the_overview_shows_the_session_and_changes_it() {
    let (mut s, stage) = beside();
    let look = s.look();
    for words in [
        "Done",
        "label \"GPT-OSS 20B\"",
        "Found: read before every task",
        "A git repository",
        "None of yours",
        "Files saved",
        "of 131,072 tokens",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    stage.take();
    s.click("radio-button \"Plan\"").unwrap();
    s.click("switch \"Computer access\"").unwrap();
    s.click("switch \"Show on other devices\"").unwrap();
    s.fill("#session-name", " Cart ").unwrap();
    s.key("enter").unwrap();
    let set: Vec<_> = commands(&stage)
        .into_iter()
        .map(|c| {
            if let HostCommand::Set { set, .. } = c {
                set
            } else {
                panic!("{c:?}")
            }
        })
        .collect();
    let [mode, computer, local, title] = &set[..] else {
        panic!("{set:?}")
    };
    assert_eq!(mode.mode, Some(Mode::Plan));
    assert_eq!((computer.computer, local.local), (Some(false), Some(true)));
    assert_eq!(title.title.as_deref(), Some("Cart"));
    // Without Enter it is kept a moment after the last letter, once.
    s.fill("#session-name", "Total").unwrap();
    s.wait(3.0);
    let kept = commands(&stage);
    assert!(
        matches!(&kept[..], [HostCommand::Set { set, .. }] if set.title.as_deref() == Some("Total")),
        "{kept:?}"
    );
    s.click("#overview-delete").unwrap();
    assert!(commands(&stage).is_empty(), "it is asked about first");
}

#[test]
fn the_panel_is_under_the_tabs_and_leaves_the_message_row_its_room() {
    let (mut s, stage) = sample();
    s.set("size 1100x740").unwrap();
    s.settle();
    s.click("list-item \"Update the packages, Waiting for your OK\"").unwrap();
    s.settle();
    let [panel, tabs, head] = ["#panel", "tab \"Update the packages\"", "#side-overview"].map(|w| s.find(w).unwrap().rect);
    assert!(panel.y0 >= tabs.y1 && head.y0 >= tabs.y1, "{panel:?} {tabs:?}");
    s.type_text("go on").unwrap();
    s.settle();
    for button in ["#later", "#stop", "#send"] {
        assert!(s.find(button).unwrap().rect.x1 < panel.x0, "{button}");
    }
    stage.take();
}

#[test]
fn a_session_already_open_at_the_start_has_its_panel_too() {
    let (mut s, _) = sample();
    assert!(s.find("#panel").is_ok());
}

#[test]
fn the_projects_own_hooks_and_servers_can_be_asked_about_again() {
    let (mut s, stage) = beside();
    let theirs = |what: &str| json!({ "user": [], "project": { what: [{ "name": "db", "event": "after_tool", "command": "npx", "args": ["db"] }], "error": null, "trusted": true } });
    stage.say(Msg::Reply(Tag::Fact(Fact::Hooks, "p1".into()), Ok(theirs("hooks"))));
    stage.say(Msg::Reply(Tag::Fact(Fact::Servers, "p1".into()), Ok(theirs("servers"))));
    // Of another project, come too late.
    stage.say(Msg::Reply(
        Tag::Fact(Fact::Git, "p2".into()),
        Ok(json!({ "output": "not a git repository" })),
    ));
    s.settle();
    let look = s.look();
    assert!(
        look.contains("after_tool: npx") && look.contains("db: npx db") && look.contains("A git repository"),
        "{look}"
    );
    stage.take();
    s.click("button \"Ask again before they run\"").unwrap();
    s.click("button \"Restart servers\"").unwrap();
    let asked = stage.take();
    let to = |channel: &str| {
        asked
            .iter()
            .any(|o| matches!(o, Out::Call(_, c, Some(a)) if *c == channel && a["project"] == "p1"))
    };
    assert!(
        to("code:hooks-untrust") && to("code:mcp-restart") && !to("code:mcp-untrust"),
        "{asked:?}"
    );
}

#[test]
fn approved_hooks_that_changed_or_are_gone_can_be_forgotten() {
    let (mut s, stage) = beside();
    let hook = json!([{ "event": "after_tool", "command": "npx" }]);
    for project in [
        json!(null),
        json!({ "hooks": [], "error": "broken", "trusted": false }),
        json!({ "hooks": hook, "error": null, "trusted": false }),
    ] {
        let facts = |changed: bool| Ok(json!({ "user": [], "project": project, "changed": changed }));
        stage.say(Msg::Reply(Tag::Fact(Fact::Hooks, "p1".into()), facts(true)));
        s.settle();
        assert!(s.look().contains("Changed or removed since you approved them"), "{project}");
        stage.take();
        s.click("button \"Forget the approval\"").unwrap();
        let asked = stage.take();
        assert!(
            asked
                .iter()
                .any(|o| matches!(o, Out::Call(_, "code:hooks-untrust", Some(a)) if a["project"] == "p1")),
            "{asked:?}"
        );
        stage.say(Msg::Reply(Tag::Fact(Fact::Hooks, "p1".into()), facts(false)));
        s.settle();
        assert!(!s.look().contains("Forget the approval"), "{project}");
    }
}

/// Before the first checkpoint the list is what "Commit all" takes, so new files are asked for too.
#[test]
fn a_session_without_checkpoints_lists_everything_uncommitted() {
    let (mut s, stage) = beside();
    s.click("#new-tab").unwrap();
    s.settle();
    stage.take();
    s.click("#side-changes").unwrap();
    s.settle();
    let all = json!({ "name": "git_diff", "args": { "everything": true } });
    assert_eq!(pane_calls(&stage)[0], (PaneAsk::Diff, "code:tool", all));
    assert!(s.look().contains("Uncommitted changes"), "{}", s.look());
}

/// The ring in the message field counts the session and what is being typed.
#[test]
fn the_context_meter_counts_the_session_and_the_draft() {
    let (mut s, _stage) = alone();
    let full = |s: &mut Session| s.find("#meter").unwrap().name;
    assert_eq!(full(&mut s), "Context 1% full");
    s.fill("#message", &"word ".repeat(2621)).unwrap();
    s.settle();
    assert_eq!(full(&mut s), "Context 3% full");
    s.click("#meter").unwrap();
    s.settle();
    s.find("dialog \"Context and model details\"").unwrap();
    for words in [
        "about 4,428 of 131,072 tokens",
        "gpt-oss-20b",
        "NeuralGTR servers",
        "8,192 tokens",
        "Your draft",
        "about 3,276 tokens",
    ] {
        s.find(&format!("label \"{words}\"")).unwrap_or_else(|e| panic!("{words}: {e}"));
    }
    assert!(s.find("label \"Last reply\"").is_err());
    assert_eq!(s.audit(), []);
}

/// The dialog of the first project, which has one automation with two runs.
fn automations() -> (Session, Stage) {
    let mut view = sample::view();
    let project = json!({ "id": "p1", "name": "shop", "root": "/home/sam/shop", "network": true, "addedAt": 1 });
    let ran = json!({ "at": 2, "status": "failed", "note": "The server didn't answer." });
    view["automations"] = json!([
        { "id": "a1", "name": "Nightly tests", "prompt": "Run the tests", "script": "scripts/nightly.sh", "mode": "ask", "enabled": true,
            "ctx": { "project": project, "model": "gpt-oss-20b" }, "schedule": { "kind": "daily", "time": "09:00", "days": [1, 2, 3, 4, 5] },
            "createdAt": 1, "nextAt": 9, "lastRun": ran, "history": [ran, { "at": 1, "status": "done", "sessionId": "s2", "branch": "ngtr/run-1" }],
            "runs": { "day": "2026-12-21", "count": 1 } },
        { "id": "a2", "name": "Of another project", "prompt": "x", "mode": "ask", "enabled": true, "ctx": { "project": { "id": "p2" } },
            "schedule": { "kind": "every", "minutes": 60 }, "createdAt": 1, "nextAt": 9, "lastRun": null },
    ]);
    let (mut s, stage) = open(view);
    s.click("#options-p1").unwrap();
    s.click("menu-item \"Automations\"").unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

/// What was sent to be saved.
fn saved(stage: &Stage) -> Value {
    match &commands(stage)[..] {
        [HostCommand::SaveAutomation { automation }] => automation.clone(),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_projects_automations_are_listed_with_their_runs() {
    let (mut s, stage) = automations();
    let look = s.look();
    for words in [
        "Automations in shop",
        "Weekdays at 09:00 · next Wed 9:00 AM",
        "$ bash scripts/nightly.sh",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(!look.contains("Of another project"), "{look}");
    assert!(!look.contains("The server didn't answer."), "folded at first");
    s.click("#runs").unwrap();
    s.settle();
    let look = s.look();
    assert!(look.contains("The server didn't answer.") && look.contains("ngtr/run-1"), "{look}");
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
    // Turned off, all the rest of it stays.
    s.click("switch \"Nightly tests on\"").unwrap();
    let sent = saved(&stage);
    assert_eq!(
        (&sent["id"], &sent["enabled"], &sent["mode"]),
        (&json!("a1"), &json!(false), &json!("ask"))
    );
    assert_eq!(
        (&sent["script"], &sent["ctx"]["model"]),
        (&json!("scripts/nightly.sh"), &json!("gpt-oss-20b"))
    );
    stage.say(Msg::Reply(Tag::Automation(Sent::Else), Err("The host is busy.".to_owned())));
    s.settle();
    s.find("alert \"The host is busy.\"").unwrap();
    // A run's session, while it is kept.
    s.click("#open-run").unwrap();
    s.settle();
    assert!(s.find("#automations").is_err());
    s.find("tab \"Update the packages\"").unwrap();
}

#[test]
fn deleting_an_automation_is_asked_about() {
    let (mut s, stage) = automations();
    s.click("#delete").unwrap();
    s.settle();
    assert_eq!(commands(&stage), []);
    s.click("#sure").unwrap();
    assert_eq!(commands(&stage), [HostCommand::DeleteAutomation { id: "a1".to_owned() }]);
}

#[test]
fn an_automation_is_made_in_the_form() {
    let (mut s, stage) = automations();
    s.click("#new-automation").unwrap();
    s.settle();
    let look = s.look();
    assert!(
        look.contains("Thursday, December 24 at 9:00 AM") && look.contains("Runs with GPT-OSS 20B"),
        "{look}"
    );
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
    s.fill("#automation-name", "Check for updates").unwrap();
    s.fill("#automation-prompt", "Look for new versions").unwrap();
    s.click("radio-button \"A command\"").unwrap();
    s.settle();
    s.fill("#automation-command", "npm outdated").unwrap();
    s.click("#day-3").unwrap();
    s.settle();
    // The time is picked from the clock, which stays open for the minutes, or typed.
    s.click("button \"Time: Choose a time\"").unwrap();
    s.settle();
    s.click("button \"6:00 PM\"").unwrap();
    s.settle();
    s.click("button \"6:35 PM\"").unwrap();
    s.settle();
    assert_eq!(s.find("#schedule-time").unwrap().value.as_deref(), Some("18:35"));
    s.step("key Escape").unwrap();
    s.settle();
    s.fill("#schedule-time", "18:30").unwrap();
    s.click("#automation-save").unwrap();
    let sent = saved(&stage);
    assert_eq!(sent["schedule"], json!({ "kind": "daily", "time": "18:30", "days": [1, 2, 4, 5] }));
    assert_eq!(
        (&sent["name"], &sent["command"]),
        (&json!("Check for updates"), &json!("npm outdated"))
    );
    assert_eq!((&sent["ctx"]["project"]["id"], &sent["mode"]), (&json!("p1"), &json!("auto-edit")));
    assert!(sent.get("script").is_none() && sent.get("id").is_none(), "{sent}");
    // The host says what is wrong, and what was typed stays.
    stage.say(Msg::Reply(Tag::Automation(Sent::Saved), Err("You said no.".to_owned())));
    s.settle();
    let (said, dialog) = (s.find("alert \"You said no.\"").unwrap().rect, s.find("#automations").unwrap().rect);
    assert!(said.y0 > dialog.y0 && said.y1 < dialog.y1, "in sight: {said:?} in {dialog:?}");
    assert_eq!(s.find("#automation-name").unwrap().value.as_deref(), Some("Check for updates"));
    s.click("#automation-save").unwrap();
    stage.say(Msg::Reply(Tag::Automation(Sent::Saved), Ok(json!({ "id": "a3" }))));
    s.settle();
    s.find("#new-automation").unwrap();
}

#[test]
fn every_kind_of_schedule_has_its_fields() {
    let (mut s, stage) = automations();
    s.click("#edit").unwrap();
    s.settle();
    s.click("radio-button \"Every so many minutes\"").unwrap();
    s.settle();
    s.fill("#schedule-minutes", "5").unwrap();
    s.settle();
    assert!(s.look().contains("at most every 15 minutes."), "{}", s.look());
    let now = |s: &mut Session| {
        s.settle();
        stage.take();
        s.click("#automation-save").unwrap();
        let sent = saved(&stage);
        stage.say(Msg::Reply(Tag::Automation(Sent::Saved), Err("No.".to_owned())));
        s.settle();
        assert_eq!((&sent["id"], &sent["script"]), (&json!("a1"), &json!("scripts/nightly.sh")));
        sent["schedule"].clone()
    };
    assert_eq!(now(&mut s), json!({ "kind": "every", "minutes": 5 }));
    s.click("radio-button \"On a cron schedule\"").unwrap();
    s.settle();
    s.fill("#schedule-expression", "0 8 * * 1").unwrap();
    assert_eq!(
        now(&mut s),
        json!({ "kind": "cron", "expression": "0 8 * * 1", "timeZone": "Europe/Berlin" })
    );
    // The zones that fit are offered; what is there already isn't.
    s.click("#schedule-timeZone").unwrap();
    assert!(s.find("list-box-option \"Europe/Berlin\"").is_err());
    s.fill("#schedule-timeZone", "europe").unwrap();
    s.settle();
    assert!(s.find("list-box-option \"UTC\"").is_err() && s.find("list-box-option \"Europe/Berlin\"").is_ok());
    s.click("list-box-option \"Europe/Paris\"").unwrap();
    assert_eq!(now(&mut s)["timeZone"], "Europe/Paris");
    s.click("radio-button \"When an MCP server changes\"").unwrap();
    s.settle();
    let servers = json!({ "user": [{ "name": "docs" }, { "name": "wiki" }], "project": { "servers": [{ "name": "docs" }] } });
    stage.say(Msg::Reply(
        Tag::AutomationServers("p2".to_owned()),
        Ok(json!({ "user": [{ "name": "another's" }] })),
    ));
    stage.say(Msg::Reply(Tag::AutomationServers("p1".to_owned()), Ok(servers)));
    s.settle();
    s.click("#schedule-server").unwrap();
    assert_eq!(s.look().matches("list-box-option").count(), 2, "{}", s.look());
    s.click("list-box-option \"docs\"").unwrap();
    s.settle();
    s.fill("#schedule-uri", "file:///a").unwrap();
    assert_eq!(
        now(&mut s),
        json!({ "kind": "event", "server": "docs", "on": "resource", "uri": "file:///a" })
    );
}

/// The open session in a worktree of its own.
fn in_a_worktree(running: bool) -> (Session, Stage) {
    let mut view = sample::view();
    view["sessions"]["s1"]["workProjectId"] = json!("w1");
    if running {
        view["running"]["s1"] = json!({ "pending": null, "queue": [] });
    }
    let (mut s, stage) = open(view);
    stage.say(Msg::Reply(
        Tag::Projects,
        Ok(json!([
            { "id": "p1", "name": "shop", "root": "/home/sam/shop", "network": true, "addedAt": 1 },
            { "id": "w1", "name": "shop", "root": "/home/sam/shop-1", "network": true, "addedAt": 3, "worktreeOf": "p1",
                "branch": "ngtr/session-1", "baseBranch": "main" },
        ])),
    ));
    s.settle();
    stage.take();
    (s, stage)
}

#[test]
fn a_worktree_says_how_far_it_is_and_merges() {
    let (mut s, stage) = in_a_worktree(false);
    let answer = |s: &mut Session, act: Branch, value: Result<Value, String>| {
        stage.say(Msg::Reply(Tag::Branch("w1".to_owned(), act), value));
        s.settle();
    };
    s.click("#branch").unwrap();
    s.settle();
    assert_eq!(calls(&stage), [("code:worktree-status", json!({ "project": "w1" }))]);
    s.find("label \"Checking…\"").unwrap();
    assert!(s.click("#merge").is_err(), "one call at a time");
    answer(
        &mut s,
        Branch::Status,
        Ok(json!({ "baseBranch": "main", "ahead": 2, "changed": 1 })),
    );
    s.find("label \"2 commits ahead of main · 1 uncommitted change\"").unwrap();
    assert_eq!(s.audit(), []);
    s.click("#merge").unwrap();
    s.settle();
    assert_eq!(calls(&stage), [("code:worktree-merge", json!({ "project": "w1" }))]);
    s.find("button \"Merging…\"").unwrap();
    answer(&mut s, Branch::Merge, Ok(json!({ "output": "Merged into main." })));
    assert_eq!(calls(&stage), [("code:worktree-status", json!({ "project": "w1" }))]);
    answer(
        &mut s,
        Branch::Status,
        Ok(json!({ "baseBranch": "main", "ahead": 0, "changed": 0 })),
    );
    s.find("label \"Merged into main.\"").unwrap();
    s.find("label \"No commits yet that main doesn't have\"").unwrap();
    s.click("#merge").unwrap();
    s.settle();
    answer(&mut s, Branch::Merge, Err("Conflicts in cart.ts".to_owned()));
    s.find("alert \"Conflicts in cart.ts\"").unwrap();
}

#[test]
fn removing_a_worktree_is_asked_about_and_again_with_changes_in_it() {
    let (mut s, stage) = in_a_worktree(false);
    let removed = |force: bool| [("code:worktree-remove", json!({ "project": "w1", "force": force }))];
    let answer = |s: &mut Session, value: Result<Value, String>| {
        stage.say(Msg::Reply(Tag::Branch("w1".to_owned(), Branch::Remove), value));
        s.settle();
    };
    s.click("#branch").unwrap();
    s.settle();
    stage.say(Msg::Reply(
        Tag::Branch("w1".to_owned(), Branch::Status),
        Ok(json!({ "baseBranch": "main", "ahead": 1 })),
    ));
    s.settle();
    stage.take();
    s.click("#remove-worktree").unwrap();
    s.settle();
    assert_eq!(calls(&stage), [], "asked first");
    s.click("#sure").unwrap();
    assert_eq!(calls(&stage), removed(false));
    answer(&mut s, Err("It has uncommitted changes.".to_owned()));
    assert_eq!(calls(&stage), [], "never thrown away unasked");
    assert!(s.look().contains("Remove it and throw them away?"), "{}", s.look());
    s.click("#sure").unwrap();
    assert_eq!(calls(&stage), removed(true));
    answer(&mut s, Ok(json!(true)));
    assert!(s.look().contains("Worktree removed"), "{}", s.look());
    assert!(s.find("#branch").is_err());
    // It is shown with its project, but nothing runs there.
    s.find("#reveal").unwrap();
    s.fill("#message", "Go on").unwrap();
    s.click("#send").unwrap();
    s.settle();
    assert_eq!(commands(&stage), []);
    assert!(!s.look().contains("Pick a model"), "{}", s.look());
}

#[test]
fn a_worktree_waits_for_the_turn_to_end() {
    let (mut s, _stage) = in_a_worktree(true);
    s.click("#branch").unwrap();
    s.settle();
    s.find("label \"Merging and removing wait until the session's turn ends.\"")
        .unwrap();
    assert!(s.click("#merge").is_err() && s.click("#remove-worktree").is_err());
}

/// A running session with one subagent under another, and one that ended.
fn with_subagents() -> Value {
    let task = |id: &str, status: &str, title: &str, sub: Value| {
        json!({ "kind": "tool", "id": id, "callId": id, "name": "task", "status": status, "args": { "description": title },
            "subagent": { "id": id, "agent": "explore" }, "sub": sub, "output": "" })
    };
    let grep = json!({ "kind": "tool", "id": "g", "callId": "g", "name": "read_file", "status": "running",
        "args": { "path": "src/tax.ts" }, "output": "" });
    let mut view = sample::view();
    let items = view["sessions"]["s1"]["items"].as_array_mut().unwrap();
    items.push(json!({ "kind": "user", "id": "more", "text": "Look everywhere", "at": 5 }));
    let below = task("t2", "running", "Read the tax rules", json!([grep]));
    items.push(task("t1", "running", "Find where tax is used", json!([below])));
    items.push(task("t3", "done", "List the tests", json!([])));
    view["running"]["s1"] = json!({ "pending": null, "queue": [] });
    view
}

#[test]
fn subagents_are_shown_as_a_tree_and_can_be_stopped() {
    let (mut s, stage) = open(with_subagents());
    s.set("size 1000x900").unwrap();
    s.settle();
    s.find("button \"2 subagents working\"").unwrap();
    assert!(s.find("#subagent-tree").is_err(), "folded at first");
    // The overview has the same tree.
    s.find("heading \"Subagents\"").unwrap();
    s.find("button \"Stop “Read the tax rules”\"").unwrap();
    s.click("#close-panel").unwrap();
    s.settle();
    s.click("#subagents").unwrap();
    s.settle();
    let look = s.look();
    for words in [
        "Find where tax is used",
        "Read the tax rules",
        "List the tests",
        "1 step",
        "\"Reading src/tax.ts\"",
        "Subagent: Reading src/tax.ts",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    let left = |s: &mut Session, name: &str| s.find(&format!("label \"{name}\"")).unwrap().rect.x0;
    assert!(left(&mut s, "Read the tax rules") > left(&mut s, "Find where tax is used"));
    // Only one at work can be stopped.
    assert!(s.find("button \"Stop “List the tests”\"").is_err());
    stage.take();
    s.click("button \"Stop “Read the tax rules”\"").unwrap();
    s.settle();
    let stop = HostCommand::StopSubagent {
        id: "s1".into(),
        tool_id: "t2".to_owned(),
    };
    assert_eq!(commands(&stage), [stop]);
    s.find("label \"Stopping\"").unwrap();
    assert!(s.click("button \"Stop “Read the tax rules”\"").is_err(), "asked once");
    stage.say(Msg::Reply(Tag::SubagentStopped("t2".to_owned()), Err("gone".to_owned())));
    s.settle();
    assert!(s.look().contains("It couldn't be stopped."), "{}", s.look());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
}

#[test]
fn the_goal_says_where_it_stands() {
    let said = |status: &str, reason: Value| {
        let mut view = sample::view();
        view["sessions"]["s1"]["goal"] =
            json!({ "status": status, "objective": "Every test passes", "round": 3, "quiet": 0, "reason": reason });
        let (mut s, _stage) = open(view);
        let look = s.look();
        assert!(look.contains("Every test passes"), "{look}");
        assert_eq!(s.audit(), []);
        look
    };
    assert!(said("working", Value::Null).contains("Turn 3 of 10"));
    assert!(said("checking", Value::Null).contains("Checking the goal after turn 3"));
    assert!(said("done", json!("All 12 pass.")).contains("Met after 3 turns: All 12 pass."));
    assert!(said("blocked", json!("It needs a key.")).contains("Ended after 3 turns: It needs a key. Send /goal again"));
}

/// Another model has to read all of the session again, which costs time, allowance or money.
#[test]
fn changing_the_model_says_what_it_costs() {
    let mut view = sample::view();
    let items = view["sessions"]["s1"]["items"].as_array_mut().unwrap();
    for i in items.iter_mut().filter(|i| i["kind"] == "assistant") {
        i["model"] = json!("gpt-oss-20b");
    }
    let (mut s, _stage) = open(view.clone());
    assert!(!s.look().contains("is new to this chat"), "the same model goes on");
    view["sessions"]["s1"]["model"] = json!("qwen3.8-27b");
    let (mut s, _stage) = open(view.clone());
    let ours = "Qwen3.8 27B is new to this chat, so it reads all of it first (about 1.2K tokens). That uses more of your allowance.";
    assert!(s.look().contains(ours), "{}", s.look());
    view["running"]["s1"] = json!({ "pending": null, "queue": [] });
    let (mut s, _stage) = open(view);
    assert!(!s.look().contains("is new to this chat"), "it is answering already");
}

/// What the panel's files and changes asked, without the project.
fn pane_calls(stage: &Stage) -> Vec<(PaneAsk, &'static str, Value)> {
    let calls = stage.take().into_iter().filter_map(|o| match o {
        Out::Call(Tag::Pane(ask, _), channel, Some(mut a)) => {
            assert_eq!(a.as_object_mut().unwrap().remove("project"), Some(json!("p1")));
            Some((ask, channel, a))
        }
        _ => None,
    });
    calls.collect()
}

#[test]
fn the_files_tab_lists_filters_and_opens() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    assert_eq!(pane_calls(&stage), [(PaneAsk::Paths, "code:files", json!({}))]);
    assert!(s.look().contains("Project folder · 9 files"), "{}", s.look());
    let left = |s: &mut Session, name: &str| s.find(&format!("label \"{name}\"")).unwrap().rect.x0;
    assert!(left(&mut s, "money.ts") > left(&mut s, "cart.test.ts"));
    s.fill("#files-filter", "MONEY").unwrap();
    s.settle();
    let look = s.look();
    assert!(look.contains("#show-src/lib/money.ts") && !look.contains("package.json"), "{look}");
    s.click("#finder-src/lib/money.ts").unwrap();
    assert_eq!(
        calls(&stage),
        [("code:reveal", json!({ "project": "p1", "path": "src/lib/money.ts" }))]
    );
    s.fill("#files-filter", "nothing like it").unwrap();
    s.settle();
    assert!(s.look().contains("No files match."));
    s.fill("#files-filter", "").unwrap();
    let many = (0..5000)
        .map(|n| format!("src/f{n:04}.ts"))
        .chain(["src-old/x.ts".to_owned(), "[id]/page.tsx".to_owned()]);
    let many = json!(many.collect::<Vec<_>>());
    stage.say(Msg::Reply(Tag::Pane(PaneAsk::Paths, "p1".into()), Ok(many)));
    s.settle();
    let look = s.look();
    assert!(
        look.contains("Project folder · 5,002 files") && look.contains("#show-[id]/page.tsx"),
        "{look}"
    );
    s.fill("#files-filter", "f4999").unwrap();
    s.settle();
    assert!(s.look().contains("#show-src/f4999.ts"));
    stage.say(Msg::Reply(Tag::Pane(PaneAsk::Paths, "p1".into()), Err("No such folder.".into())));
    s.settle();
    assert!(s.look().contains("No such folder."));
}

#[test]
fn the_changes_tab_shows_commits_and_undoes() {
    let mut view = sample::view();
    let items = view["sessions"]["s1"]["items"].as_array_mut().unwrap();
    items.insert(
        0,
        json!({ "kind": "checkpoint", "id": "c1", "snapshot": "first", "label": "Before", "at": 1 }),
    );
    let (mut s, stage) = open(view);
    s.click("#side-changes").unwrap();
    s.settle();
    let asked = pane_calls(&stage);
    assert!(
        matches!(asked[..], [(PaneAsk::Diff, "code:diff-since", _), (PaneAsk::Repo, "code:tool", _)]),
        "{asked:?}"
    );
    assert!(s.look().contains("Every file changed in this session · 2 files"), "{}", s.look());
    let line = "+  const net = sum - off;";
    assert!(!s.look().contains(line));
    s.click("button \"src/cart.ts\"").unwrap();
    assert!(s.look().contains(line), "{}", s.look());
    s.click("button \"src/cart.ts\"").unwrap();
    assert!(!s.look().contains(line));
    // Nothing is committed without a message.
    assert!(s.click("#commit").is_err() || pane_calls(&stage).is_empty());
    assert_eq!(
        looked_up(&mut s, "#commit-message", "Discount teh cart"),
        ["Discount", "teh", "cart"]
    );
    s.fill("#commit-message", "Discount first").unwrap();
    s.click("#commit").unwrap();
    s.settle();
    let asked = pane_calls(&stage);
    assert_eq!(asked[0], (PaneAsk::Commit, "code:commit", json!({ "message": "Discount first" })));
    assert_eq!(asked[1].0, PaneAsk::Diff, "read again");
    assert!(s.look().contains("Committed."), "{}", s.look());
    assert_eq!(s.find("#commit-message").unwrap().value.as_deref(), Some(""));
    // Asked about first.
    s.click("#undo-all").unwrap();
    assert!(orders(&stage).is_empty());
    s.click("#sure").unwrap();
    let sent = orders(&stage);
    let [
        Out::Order(
            _,
            HostCommand::Rewind {
                item_id, restore: None, ..
            },
        ),
    ] = &sent[..]
    else {
        panic!("{sent:?}")
    };
    assert_eq!(item_id, "c1");
}

#[test]
fn a_worktrees_files_are_opened_in_the_worktree() {
    let mut view = sample::view();
    view["sessions"]["s1"]["workProjectId"] = json!("p2");
    let (mut s, stage) = open(view);
    s.click("#side-files").unwrap();
    s.settle();
    stage.take();
    s.click("#files-folder").unwrap();
    assert_eq!(calls(&stage), [("code:reveal", json!({ "project": "p2" }))]);
}

#[test]
fn the_files_and_changes_pass_the_audit_everywhere() {
    for tab in ["#side-files", "#side-changes"] {
        let (mut s, _) = sample();
        s.click(tab).unwrap();
        s.settle();
        if tab == "#side-changes" {
            s.click("button \"src/cart.ts\"").unwrap();
        }
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{tab}: {found:#?}");
    }
}

#[test]
fn the_overview_passes_the_audit_everywhere() {
    let (mut s, _) = beside();
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
    for locale in Words::locales() {
        let mut s = everglass::test(sample::desk(locale, sample::view()).0);
        s.wait(0.1);
        s.set("size 375x740, touch").unwrap();
        assert!(s.find("#overview").is_ok());
        let found = s.audit();
        assert!(found.is_empty(), "{locale}: {found:#?}");
    }
}

/// The tabs of sessions, the shown one in brackets, without the panel's own.
fn tabs(s: &mut Session) -> Vec<String> {
    let look = s.look();
    look.lines()
        .filter_map(|l| {
            let l = l.trim_start();
            let name = l.strip_prefix("tab \"")?.split('"').next()?.to_owned();
            if l.contains("#side-") {
                return None;
            }
            Some(if l.ends_with("on]") { format!("[{name}]") } else { name })
        })
        .collect()
}

#[test]
fn sessions_open_in_tabs() {
    let (mut s, stage) = sample();
    // The first project's latest session is open at the start.
    assert_eq!(tabs(&mut s), ["[Fix the cart total]"], "{}", s.look());
    s.click("list-item \"Search in notes\"").unwrap();
    s.click("list-item \"New session\"").unwrap();
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert_eq!(tabs(&mut s), ["[Fix the cart total]", "Search in notes", "New session"]);
    // From the row itself, with the keyboard staying on it.
    s.click("tab \"Fix the cart total\"").unwrap();
    s.key("right").unwrap();
    s.key("right").unwrap();
    assert_eq!(tabs(&mut s), ["Fix the cart total", "Search in notes", "[New session]"]);
    s.key("delete").unwrap();
    assert_eq!(tabs(&mut s), ["Fix the cart total", "[Search in notes]"]);
    s.key("primary+shift+t").unwrap();
    s.click("tab \"Fix the cart total\"").unwrap();
    assert_eq!(tabs(&mut s), ["[Fix the cart total]", "Search in notes", "New session"]);
    s.click("button \"Close “Search in notes”\"").unwrap();
    s.key("primary+w").unwrap();
    s.key("primary+w").unwrap();
    assert!(tabs(&mut s).is_empty());
    // The project stays, with a way on.
    assert!(s.find("button \"Reopen closed tab").is_ok(), "{}", s.look());
    stage.take();
    s.click("#new-session").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Create { session }] if session.project_id == "p2"));
}

#[test]
fn a_new_session_that_is_still_empty_is_used_again() {
    let (mut s, stage) = sample();
    s.key("primary+o").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Create { session }] if session.project_id == "p1"));
    s.key("primary+o").unwrap();
    assert!(commands(&stage).is_empty());
}

#[test]
fn a_new_tab_has_a_key_as_in_a_browser() {
    let (mut s, stage) = sample();
    let made = |stage: &Stage| match &commands(stage)[..] {
        [] => None,
        [HostCommand::Create { session }] => Some(session.project_id.clone()),
        more => panic!("{more:?}"),
    };
    s.click("#message").unwrap();
    s.key("primary+t").unwrap();
    assert_eq!(made(&stage).as_deref(), Some("p1"), "also while something is written");
    // One more each time, also beside one with nothing in it; the button does the same.
    let before = tabs(&mut s).len();
    s.key("primary+t").unwrap();
    assert_eq!(made(&stage).as_deref(), Some("p1"));
    s.click("#new-tab").unwrap();
    assert_eq!(made(&stage).as_deref(), Some("p1"));
    s.settle();
    assert_eq!(tabs(&mut s).len(), before + 2);
    // With no tab left, in the project the user is in.
    while !tabs(&mut s).is_empty() {
        s.key("primary+w").unwrap();
        s.settle();
    }
    stage.take();
    s.key("primary+t").unwrap();
    assert_eq!(made(&stage).as_deref(), Some("p1"));
}

#[test]
fn the_shown_tab_is_in_sight_among_many() {
    let mut view = sample::view();
    for i in 0..14 {
        let mut one = view["sessions"]["s1"].clone();
        (one["id"], one["title"]) = (json!(format!("m{i}")), json!(format!("Task {i}")));
        view["sessions"][format!("m{i}")] = one;
    }
    let (mut s, stage) = open(view);
    let in_sight = |s: &mut Session, id: &str| {
        s.settle();
        let (tab, end) = (s.find(&format!("#tab-{id}")).unwrap().rect, s.find("#new-tab").unwrap().rect.x0);
        let start = s.find("#tabs").unwrap().rect.x0;
        assert!(tab.x0 >= start - 1.0 && tab.x1 <= end + 1.0, "{id}: {tab:?} in {start} to {end}");
    };
    let open = |s: &mut Session, i: usize| {
        stage.say(Msg::Address(ngtr_app::address::Address::Session(format!("m{i}"))));
        s.settle();
    };
    for i in 0..14 {
        open(&mut s, i);
        in_sight(&mut s, &format!("m{i}"));
    }
    open(&mut s, 0);
    in_sight(&mut s, "m0");
    for i in 1..14 {
        s.key("ctrl+tab").unwrap();
        in_sight(&mut s, &format!("m{i}"));
    }
}

#[test]
fn no_tab_is_made_behind_a_dialog() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(ngtr_app::chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    s.click("#to-code").unwrap();
    s.settle();
    stage.take();
    for open in ["key primary+,", "click #donate"] {
        s.step(open).unwrap();
        s.settle();
        stage.take();
        s.key("primary+t").unwrap();
        s.settle();
        assert!(commands(&stage).is_empty(), "{open}");
        assert!(s.look().contains("File > New Tab (disabled)"), "{open}: {}", s.look());
        s.key("escape").unwrap();
        s.settle();
    }
    s.step("choose File > New Tab").unwrap();
    s.settle();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Create { .. }]));
}

#[test]
fn control_and_tab_go_through_the_tabs_from_the_message() {
    let (mut s, _stage) = sample();
    s.click("list-item \"New session\"").unwrap();
    s.click("#message").unwrap();
    let all = tabs(&mut s);
    assert_eq!(all.len(), 2, "{all:?}");
    let shown = |s: &mut Session| tabs(s).into_iter().position(|t| t.starts_with('['));
    let first = shown(&mut s);
    s.key("ctrl+tab").unwrap();
    s.settle();
    let then = shown(&mut s);
    assert!(then.is_some() && then != first, "{first:?} {then:?}");
    s.key("ctrl+shift+tab").unwrap();
    s.settle();
    assert_eq!(shown(&mut s), first);
}

#[test]
fn tabs_of_sessions_that_are_gone_go() {
    let (mut s, stage) = sample();
    s.click("list-item \"Search in notes\"").unwrap();
    let mut view = sample::view();
    view["sessions"].as_object_mut().unwrap().remove("s3");
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    s.settle();
    assert_eq!(tabs(&mut s), ["[Fix the cart total]"]);
}

#[test]
fn a_search_finds_what_was_said_and_changed_in_any_session() {
    let mut view = sample::view();
    view["sessions"]["s3"]["archived"] = json!(true);
    let (mut s, _) = open(view);
    assert!(s.find("#search").is_err());
    assert!(s.find("list-item \"Search in notes\"").is_err(), "archived");
    s.click("button \"Archived (1)\"").unwrap();
    assert!(s.find("list-item \"Search in notes\"").is_ok());
    s.key("primary+k").unwrap();
    s.type_text("cart.ts").unwrap();
    let look = s.look();
    assert!(look.contains("Changed src/cart.ts"), "{look}");
    assert!(s.find("list-item \"Update the packages\"").is_err());
    s.fill("#search", "add search").unwrap();
    assert!(s.find("list-item \"Search in notes\"").is_ok(), "archived ones too");
    s.fill("#search", "nowhere").unwrap();
    assert!(s.look().contains("No sessions match."));
    s.key("escape").unwrap();
    assert!(s.find("#search").is_err());
}

/// The calls the window made, without their tags.
fn calls(stage: &Stage) -> Vec<(&'static str, Value)> {
    let call = |o| {
        if let Out::Call(_, channel, arg) = o {
            Some((channel, arg.unwrap_or_default()))
        } else {
            None
        }
    };
    stage.take().into_iter().filter_map(call).collect()
}

#[test]
fn a_projects_menu_asks_the_host() {
    for (item, channel, arg) in [
        ("Import a session…", "app:session-open", json!({ "project": "p1" })),
        ("Show in Finder", "code:reveal", json!({ "project": "p1" })),
        ("Open in VS Code", "code:open-editor", json!({ "project": "p1", "editor": "code" })),
        (
            "Network for commands",
            "code:set-network",
            json!({ "project": "p1", "network": false }),
        ),
        (
            "Sandbox for commands",
            "code:set-sandbox",
            json!({ "project": "p1", "sandbox": false }),
        ),
    ] {
        let (mut s, stage) = sample();
        s.click("#options-p1").unwrap();
        s.click(&format!("menu-item \"{item}\"")).unwrap();
        assert_eq!(calls(&stage), [(channel, arg)], "{item}");
    }
}

#[test]
fn a_projects_menu_says_more_about_what_isnt_plain() {
    let (mut s, _) = sample();
    s.click("#options-p1").unwrap();
    for (item, more) in [
        ("New session in a worktree", "The session gets its own git worktree and branch"),
        ("Import a session…", "A session someone exported as a .json file"),
        ("Add folders…", "More folders this project works in."),
        ("Sandbox for commands", "On: commands run in a sandbox limited to this project"),
    ] {
        assert!(!s.look().contains(more), "{more} before the pointer is there");
        s.step(&format!("hover menu-item \"{item}\"")).unwrap();
        s.wait(1.0);
        assert!(s.look().contains(more), "{more}: {}", s.look());
    }
}

#[test]
fn a_call_the_host_asks_about_in_a_dialog_says_so() {
    let call = |id: &str, name: &str| {
        json!({ "kind": "tool", "id": id, "callId": id, "name": name, "status": "running",
            "args": { "command": "ls", "title": "Hi" }, "output": "" })
    };
    let (mut s, _) = with_items("s3", "Search in notes", json!([call("a", "run_terminal")]));
    let says = |s: &mut Session| s.nodes().iter().any(|n| n.name == "Asking you in a dialog…");
    assert!(says(&mut s), "{}", s.look());
    // One in the project is not: its question is in the window.
    let (mut s, _) = with_items("s3", "Search in notes", json!([call("a", "run_command")]));
    s.click("#fold-a").unwrap();
    assert!(!says(&mut s));
}

#[test]
fn an_output_that_was_left_out_of_an_export_is_named() {
    let call = |output: &str| {
        json!([{ "kind": "tool", "id": "a", "callId": "a", "name": "run_command", "status": "done", "exitCode": 0,
            "args": { "command": "ls" }, "output": output }])
    };
    for (output, left_out) in [("[removed]", true), ("notes.md", false)] {
        let (mut s, _) = with_items("s3", "Search in notes", call(output));
        s.click("#fold-a").unwrap();
        s.click("#fold-card-a").unwrap();
        let seen = s.look();
        assert_eq!(seen.contains("The output isn't shared."), left_out, "{seen}");
        assert!(!seen.contains("[removed]"), "{seen}");
    }
}

#[test]
fn a_session_in_a_worktree_works_there() {
    let (mut s, stage) = sample();
    s.click("#options-p1").unwrap();
    s.click("menu-item \"New session in a worktree\"").unwrap();
    let sent = commands(&stage);
    let [HostCommand::Create { session }] = &sent[..] else {
        panic!("{sent:?}")
    };
    assert_eq!(
        (
            session.project_id.as_str(),
            session.work_project_id.as_deref(),
            session.branch.as_deref()
        ),
        ("p1", Some("w9"), Some("ngtr/session-1"))
    );
    let look = s.look();
    assert!(
        look.contains("ngtr/session-1") && look.contains("~/NeuralGTR Code/.worktrees/shop-1"),
        "{look}"
    );
    // Deleted, its folder goes first, and one with changes is asked about again.
    s.click("#tab-options").unwrap();
    s.key("escape").unwrap();
    let id = session.id.clone();
    let mut view = sample::view();
    view["sessions"][&*id] = serde_json::to_value(session).unwrap();
    stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
    stage.say(Msg::Delete(id.clone()));
    s.settle();
    stage.take();
    s.click("#sure").unwrap();
    assert_eq!(
        calls(&stage),
        [("code:worktree-remove", json!({ "project": "w9", "force": false }))]
    );
    stage.say(Msg::Reply(Tag::Removed(id.clone()), Err("It has uncommitted changes.".into())));
    s.settle();
    s.click("#sure").unwrap();
    assert_eq!(calls(&stage), [("code:worktree-remove", json!({ "project": "w9", "force": true }))]);
    stage.say(Msg::Reply(Tag::Removed(id.clone()), Ok(json!(true))));
    s.settle();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Delete { id: gone }] if *gone == id));
}

#[test]
fn deleting_and_removing_are_asked_about_first() {
    let (mut s, stage) = sample();
    s.step("hover list-item \"Search in notes\"").unwrap();
    s.click("button \"Delete Search in notes\"").unwrap();
    assert!(commands(&stage).is_empty());
    s.key("escape").unwrap();
    assert!(commands(&stage).is_empty(), "closing it is a no");
    s.step("hover list-item \"Search in notes\"").unwrap();
    s.click("button \"Delete Search in notes\"").unwrap();
    s.click("#sure").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Delete { id }] if &**id == "s3"));

    s.click("#options-p2").unwrap();
    s.click("menu-item \"Remove project\"").unwrap();
    assert!(stage.take().is_empty());
    s.click("#sure").unwrap();
    let all = stage.take();
    let deleted = all.iter().filter(|o| matches!(o, Out::Command(HostCommand::Delete { .. }))).count();
    assert_eq!(deleted, 2);
    assert!(
        all.iter()
            .any(|o| matches!(o, Out::Call(_, "code:remove-project", Some(a)) if a["project"] == "p2"))
    );
}

#[test]
fn an_archived_session_leaves_the_list_and_its_tab() {
    let (mut s, stage) = sample();
    s.step("hover list-item \"Fix the cart total\"").unwrap();
    s.click("button \"Archive: out of the list, still found by search\"").unwrap();
    let sent = commands(&stage);
    assert!(
        matches!(&sent[..], [HostCommand::Set { id, set }] if &**id == "s1" && set.archived == Some(true)),
        "{sent:?}"
    );
    assert!(tabs(&mut s).is_empty());
}

#[test]
fn the_sidebar_closes_and_comes_back() {
    let (mut s, _) = alone();
    s.click("#close-sidebar").unwrap();
    assert!(s.find("#sidebar").is_err());
    s.click("#open-sidebar").unwrap();
    assert!(s.find("#sidebar").is_ok());
    s.key("primary+b").unwrap();
    assert!(s.find("#sidebar").is_err());
    // On a phone it is over the session, and goes when one is picked.
    s.set("size 375x740, touch").unwrap();
    assert!(s.find("#sidebar").is_err());
    s.click("#open-sidebar").unwrap();
    s.click("list-item \"Update the packages\"").unwrap();
    s.wait(1.0);
    assert!(s.find("#sidebar").is_err());
}

#[test]
fn a_folder_that_is_gone_is_said_and_found_again() {
    let (mut s, stage) = sample();
    stage.say(Msg::Reply(
        Tag::Projects,
        Ok(json!([{ "id": "p1", "name": "shop", "root": "/home/sam/shop", "network": true, "addedAt": 1, "missing": ["/home/sam/shop"] }])),
    ));
    s.settle();
    assert!(s.look().contains("~/shop isn't there any more"), "{}", s.look());
    stage.take();
    s.click("button \"Find folder…\"").unwrap();
    assert_eq!(calls(&stage), [("code:relocate-folder", json!({ "project": "p1" }))]);
    assert!(s.audit_everywhere().is_empty(), "{:#?}", s.audit_everywhere());
}

/// The skills of the open project, and what was called since, by its name.
fn skills() -> (Session, Stage) {
    let (mut s, stage) = open(sample::view());
    s.click("#side-skills").unwrap();
    s.settle();
    (s, stage)
}

fn called(stage: &Stage, name: &str) -> Vec<Value> {
    let all = stage.take().into_iter().filter_map(|o| match o {
        Out::Call(_, channel, arg) if channel == name => Some(arg.unwrap_or_default()),
        _ => None,
    });
    all.collect()
}

#[test]
fn the_skills_are_listed_by_whose_they_are_and_each_does_only_what_it_can() {
    let (mut s, _stage) = skills();
    let seen = s.look();
    let at = |words: &str| seen.find(words).unwrap_or_else(|| panic!("{words} in {seen}"));
    assert!(at("/release") < at("/tickets:triage") && at("/tickets:triage") < at("/init"));
    assert!(seen.contains("from tickets") && seen.contains("Replaced by your own skill of this name."));
    s.find("button \"Delete release\"").unwrap();
    assert!(
        s.find("button \"Edit tickets:triage\"").is_err(),
        "a server's skill can't be changed here"
    );
    assert!(s.find("button \"Delete init\"").is_err(), "nor a built-in one deleted");
    s.find("switch \"review on\"").expect("one switch: the replaced one has none");
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
}

#[test]
fn a_skill_is_turned_on_with_the_others_left_as_they_are() {
    let (mut s, stage) = skills();
    stage.take();
    s.click("switch \"release on\"").unwrap();
    s.click("switch \"init on\"").unwrap();
    let sent = called(&stage, "code:set-settings");
    let off: Vec<_> = sent.iter().map(|a| a["skillsOff"].clone()).collect();
    assert_eq!(off, [json!(["init", "release"]), json!(["release"])]);
}

#[test]
fn a_new_skill_is_written_by_the_model_then_saved_where_it_was_said() {
    let (mut s, stage) = skills();
    s.click("#new-skill").unwrap();
    stage.take();
    s.click("#skill-ask").unwrap();
    s.type_text("Plan my meals").unwrap();
    s.click("#skill-write").unwrap();
    s.settle();
    let asked = called(&stage, "chat:command");
    assert_eq!(asked.len(), 1);
    assert_eq!(
        (&asked[0]["type"], &asked[0]["request"]),
        (&json!("skill.draft"), &json!("Plan my meals"))
    );
    s.click("#skill-save").unwrap();
    s.settle();
    let saved = called(&stage, "code:skill-save");
    let is = json!({ "project": "p1", "name": "meals", "description": "Plan meals", "body": "1. Ask about diet.", "scope": "project" });
    assert_eq!(saved, [is]);
    s.find("#new-skill").expect("back at the list");
    assert!(s.look().contains("Saved meals."));
}

#[test]
fn changing_a_built_in_skill_saves_a_copy_under_its_name() {
    let (mut s, stage) = skills();
    s.click("button \"Edit init\"").unwrap();
    s.settle();
    assert!(s.look().contains("Customize init"));
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.click("#skill-ask").unwrap();
    s.type_text("Shorter").unwrap();
    s.click("#skill-write").unwrap();
    s.settle();
    stage.take();
    s.click("#skill-save").unwrap();
    let saved = called(&stage, "code:skill-save");
    assert_eq!((&saved[0]["name"], saved[0].get("previous")), (&json!("init"), None));
}

#[test]
fn a_skill_is_deleted_only_after_a_yes_and_a_refusal_is_said() {
    let (mut s, stage) = skills();
    stage.take();
    s.click("button \"Delete release\"").unwrap();
    assert!(called(&stage, "code:skill-delete").is_empty());
    s.click("#sure").unwrap();
    s.settle();
    let gone = called(&stage, "code:skill-delete");
    assert_eq!(gone, [json!({ "project": "p1", "name": "release", "scope": "project" })]);
    let tag = Tag::Skill(SkillAsk::Done("deleted", "release".into()), "p1".into());
    stage.say(Msg::Reply(tag, Err("The folder is in use.".into())));
    s.settle();
    s.find("alert \"The folder is in use.\"").unwrap();
}

#[test]
fn the_panel_is_about_the_project_itself_once_a_sessions_worktree_is_gone() {
    let mut view = sample::view();
    view["sessions"]["s1"]["workProjectId"] = json!("gone");
    let (mut s, stage) = open(view);
    stage.take();
    s.click("#side-skills").unwrap();
    s.settle();
    s.click("#side-files").unwrap();
    s.settle();
    s.find("#files-filter").unwrap();
    let of: Vec<_> = stage
        .take()
        .into_iter()
        .filter_map(|o| match o {
            Out::Call(Tag::Skill(..) | Tag::Pane(..), _, Some(arg)) => Some(arg["project"].clone()),
            _ => None,
        })
        .collect();
    assert!(of.len() >= 3 && of.iter().all(|p| p == "p1"), "{of:?}");
}

/// The answers to the file shown, by what was asked: its path and the time it had.
fn previews(stage: &Stage) -> Vec<(PaneAsk, Value)> {
    let all = stage.take().into_iter().filter_map(|o| match o {
        Out::Call(Tag::Pane(ask @ PaneAsk::Preview(_), _), "app:preview", Some(arg)) => Some((ask, arg)),
        _ => None,
    });
    all.collect()
}

#[test]
fn a_file_is_shown_in_the_files_tab_and_the_list_comes_back_as_it_was() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.fill("#files-filter", "money").unwrap();
    s.settle();
    stage.take();
    s.click("button \"Preview src/lib/money.ts\"").unwrap();
    s.settle();
    let asked = previews(&stage);
    assert_eq!(asked[0].1, json!({ "project": "p1", "path": "src/lib/money.ts", "since": null }));
    let look = s.look();
    assert!(
        look.contains("export const total") && look.contains("Showing the first 1 MB."),
        "{look}"
    );
    let code = s.find("#preview-text").unwrap().rect;
    assert!(
        (code.y1 - code.y0 - 5.0 * 20.0).abs() < 1.0,
        "long lines go on, they don't wrap: {code:?}"
    );
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.click("#preview-back").unwrap();
    s.settle();
    s.find("button \"Preview src/lib/money.ts\"").expect("the filter is still on");
    assert!(s.find("button \"Preview package.json\"").is_err());
}

#[test]
fn a_file_named_after_a_turn_opens_in_the_panel() {
    let (mut s, _stage) = sample();
    s.click("#toggle-panel").unwrap();
    s.click("button \"Preview src/cart.ts\"").unwrap();
    s.settle();
    s.find("group \"Preview of src/cart.ts\"").unwrap();
}

#[test]
fn markdown_is_a_page_and_what_cant_be_shown_says_so() {
    let (mut s, _stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    s.find("heading \"Shop\"").unwrap();
    // A picture of the project's is drawn no larger than it is, and one that isn't there is only named.
    let logo = s.find("image \"Our logo\"").unwrap().rect;
    assert!((logo.width() - 160.0).abs() < 1.0 && (logo.height() - 48.0).abs() < 1.0, "{logo:?}");
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.click("#preview-back").unwrap();
    s.click("button \"Preview package.json\"").unwrap();
    s.settle();
    assert!(s.look().contains("This file can't be previewed."));
}

#[test]
fn an_svg_file_is_a_picture_and_a_missing_one_in_a_page_is_named() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    let all = stage.take();
    let asked = all.iter().filter_map(|o| match o {
        Out::Call(Tag::Pane(PaneAsk::Picture(..), _), "app:preview", Some(arg)) => Some(arg["picture"].as_str().unwrap()),
        _ => None,
    });
    assert_eq!(asked.collect::<Vec<_>>(), ["docs/logo.svg", "https://example.com/build.svg"]);
    let now = all
        .iter()
        .find_map(|o| match o {
            Out::Call(Tag::Pane(ask @ PaneAsk::Preview(_), _), ..) => Some(*ask),
            _ => None,
        })
        .unwrap();
    let say = |v: Value| stage.say(Msg::Reply(Tag::Pane(now, "p1".into()), Ok(v)));
    let data = |of: &str| json!({ "$bytes": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, of) });
    let svg = data("<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'><rect width='40' height='20'/></svg>");
    say(json!({ "state": "file", "kind": "image", "changed": 2, "data": svg }));
    s.settle();
    let shown = s.find("image \"README.md\"").unwrap().rect;
    assert!((shown.width() - 40.0).abs() < 3.0, "{shown:?}");
    // One wider than the panel is made smaller, all of it, and not cut off.
    let wide = data("<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='600'><rect width='1200' height='600'/></svg>");
    say(json!({ "state": "file", "kind": "image", "changed": 3, "data": wide }));
    s.settle();
    let (shown, room) = (s.find("image \"README.md\"").unwrap().rect, s.find("#preview").unwrap().rect);
    assert!(shown.x0 >= room.x0 && shown.x1 <= room.x1, "{shown:?} in {room:?}");
    assert!((shown.width() / shown.height() - 2.0).abs() < 0.05, "{shown:?}");
    // Red, then blue, for half a second each, over and over.
    let gif = "R0lGODlhKAAoAJEAAP8AAAAA/wAAAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAAKAAoAAACJ4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQAh+QQAMgAAACwAAAAAKAAoAAACJ4yPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQA7";
    say(json!({ "state": "file", "kind": "image", "changed": 5, "data": { "$bytes": gif } }));
    s.settle();
    let first = s.png();
    s.wait(0.6);
    let second = s.png();
    assert!(first != second, "it moves");
    s.wait(0.5);
    assert!(s.png() == first, "and starts over");
    say(json!({ "state": "file", "kind": "markdown", "changed": 4, "text": "![A map](gone.png)" }));
    s.settle();
    assert!(s.look().contains("Picture not shown: A map"), "{}", s.look());
    assert!(s.find("image \"A map\"").is_err());
}

/// `count` pages, 200 by 100, as base64.
fn pdf(count: usize) -> String {
    let kids: Vec<String> = (0..count).map(|i| format!("{} 0 R", i + 3)).collect();
    let mut out = format!(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [{}] /Count {count} >>\nendobj\n",
        kids.join(" ")
    );
    for i in 0..count {
        out += &format!(
            "{} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << >> >>\nendobj\n",
            i + 3
        );
    }
    out += &format!("trailer\n<< /Size {} /Root 1 0 R >>\n%%EOF", count + 3);
    base64::Engine::encode(&base64::engine::general_purpose::STANDARD, out)
}

#[test]
fn a_long_pdf_shows_the_pages_in_sight_and_says_what_it_leaves_out() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    let now = previews(&stage).remove(0).0;
    let answer = json!({ "state": "file", "kind": "pdf", "changed": 2, "data": { "$bytes": pdf(501) } });
    stage.say(Msg::Reply(Tag::Pane(now, "p1".into()), Ok(answer)));
    s.settle();
    let first = s.find("image \"Page 1 of 501\"").unwrap().rect;
    assert!((first.width() / first.height() - 2.0).abs() < 0.05, "{first:?}");
    assert!(s.find("image \"Page 40 of 501\"").is_err(), "only what is near");
    for _ in 0..4 {
        s.step("scroll #preview-pages 200000").unwrap();
        s.settle();
    }
    s.find("image \"Page 500 of 501\"").unwrap();
    assert!(s.find("image \"Page 1 of 501\"").is_err());
    assert!(s.look().contains("There is more in this file than is shown here."), "{}", s.look());
}

#[test]
fn a_picture_in_a_sentence_is_shown_in_it() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    let now = previews(&stage).remove(0).0;
    let mut tall = |text: &str, changed: u64| {
        let answer = json!({ "state": "file", "kind": "markdown", "changed": changed, "text": text });
        stage.say(Msg::Reply(Tag::Pane(now, "p1".into()), Ok(answer)));
        s.settle();
        s.wait(0.3);
        s.settle();
        // Read out by its name, whether it is there or not.
        s.find("\"Press the button to go on.\"").unwrap().rect.height()
    };
    let named = tall("Press ![the button](gone.png) to go on.", 2);
    let shown = tall("Press ![the button](docs/logo.svg) to go on.", 3);
    assert!(shown > named + 4.0, "{shown} and {named}");
}

#[test]
fn only_the_file_shown_now_is_drawn_and_a_damaged_one_says_so() {
    let (mut s, stage) = sample();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    let first = previews(&stage).remove(0).0;
    s.click("#preview-back").unwrap();
    s.click("button \"Preview src/lib/money.ts\"").unwrap();
    s.settle();
    let now = previews(&stage).remove(0).0;
    let say = |ask, v: Value| stage.say(Msg::Reply(Tag::Pane(ask, "p1".into()), Ok(v)));
    say(
        first,
        json!({ "state": "file", "kind": "text", "changed": 1, "text": "of the one before" }),
    );
    say(now, json!({ "state": "unchanged" }));
    s.settle();
    let look = s.look();
    assert!(look.contains("export const total") && !look.contains("of the one before"), "{look}");
    for kind in ["image", "pdf"] {
        say(
            now,
            json!({ "state": "file", "kind": kind, "changed": 2, "data": { "$bytes": "AAEC" } }),
        );
        s.settle();
        assert!(s.look().contains("This file can't be read."), "{kind}: {}", s.look());
    }
}

#[test]
fn code_follows_the_users_own_shortcuts() {
    let (desk, _stage) = sample::desk_with("en", sample::view(), Some(ngtr_app::chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    s.click("#to-code").unwrap();
    s.settle();
    // The sidebar is on another key, and reopening a tab has none.
    s.key("primary+b").unwrap();
    s.settle();
    s.find("#close-sidebar").expect("the old key does nothing");
    s.key("primary+j").unwrap();
    s.settle();
    assert!(s.find("#close-sidebar").is_err());
    s.key("primary+w").unwrap();
    s.settle();
    s.key("primary+shift+t").unwrap();
    s.settle();
    assert!(s.find("#tab-s1").is_err(), "{}", s.look());
    s.key("primary+/").unwrap();
    s.settle();
    s.find("heading \"Keyboard shortcuts\"").expect("the chats' settings");
}

#[test]
fn the_panel_is_wider_with_a_file_in_it() {
    let (mut s, _stage) = sample();
    s.set("size 1280x800").unwrap();
    s.click("#side-files").unwrap();
    s.settle();
    let left = |s: &mut Session| s.find("#close-panel").unwrap().rect.x1 - s.find("#side-overview").unwrap().rect.x0;
    let narrow = left(&mut s);
    s.click("#show-README.md").unwrap();
    s.settle();
    assert!((left(&mut s) - narrow - 200.0).abs() < 1.0, "580 of 1280, not 380");
    // Its code stands there as it is, without a button to copy it.
    let copies = |s: &mut Session| s.look().matches("button \"Copy\"").count();
    let page = copies(&mut s);
    s.click("#preview-back").unwrap();
    s.click("#side-files").unwrap();
    s.settle();
    s.click("button \"Preview src/lib/money.ts\"").unwrap();
    s.settle();
    assert_eq!(page, copies(&mut s));
}

#[test]
fn an_empty_session_says_how_it_will_work_and_where() {
    let (mut s, stage) = sample();
    s.click("#s4").unwrap();
    let look = s.look();
    for words in [
        "Model",
        "Permissions",
        "Commands",
        "Run as you, no sandbox",
        "Attach files or images with +",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    stage.take();
    s.click("#first-folder").unwrap();
    let asked = stage.take();
    assert!(
        asked
            .iter()
            .any(|o| matches!(o, Out::Call(_, channel, _) if *channel == "code:reveal")),
        "{asked:?}"
    );
    // The project whose commands are in the sandbox says so.
    let mut view = sample::view();
    view["sessions"]["s1"]["items"] = json!([]);
    let (mut s, _) = open(view);
    s.click("#s1").unwrap();
    assert!(s.look().contains("Sandbox, network on"), "{}", s.look());
}

#[test]
fn a_started_session_says_where_it_runs_and_why_that_stays() {
    let (mut s, _) = sample();
    s.click("#s4").unwrap();
    assert!(s.find("#where-it-runs").is_err(), "nothing has started yet");
    s.click("#s1").unwrap();
    s.click("#where-it-runs").unwrap();
    s.settle();
    s.find("dialog \"Runs on this computer\"").unwrap();
    s.find("label \"Picked before a session's first message. Start a new session to change it.\"")
        .unwrap();
}

#[test]
fn a_long_message_leaves_room_beside_it_however_narrow_the_window() {
    let long = "word ".repeat(80);
    for size in ["size 1280x800", "size 1100x720", "size 375x812"] {
        let (mut s, _) = with_items("s4", "New session", json!([{ "kind": "user", "id": "u1", "text": long, "at": 1 }]));
        s.set(size).unwrap();
        s.settle();
        let field = s.find("#where").unwrap().rect;
        let said = s.find(&format!("label \"{}\"", long.trim())).unwrap().rect;
        // Its padding is 16 at each side; the line under the field is 8 narrower at each.
        let (bubble, column) = (said.width() + 32.0, field.width() + 16.0);
        assert!(bubble <= column * 0.85 + 1.0, "{size}: {bubble} of {column}");
    }
}

#[test]
fn the_cards_of_the_message_field_open_above_all_of_it() {
    let (mut s, _) = sample();
    s.wait(0.5);
    for press in ["#model", "#meter"] {
        s.click(press).unwrap();
        s.settle();
        let (field, card) = (s.find("#message").unwrap().rect, s.find("#popup").unwrap().rect);
        assert!(card.y1 < field.y0, "{press}: {card:?} over {field:?}");
        s.key("escape").unwrap();
        s.settle();
    }
    // A menu under a button at the end of its row ends where the button does.
    s.click("#tab-options").unwrap();
    s.settle();
    let (button, menu) = (s.find("#tab-options").unwrap().rect, s.find("#popup").unwrap().rect);
    assert!((button.x1 - menu.x1).abs() < 1.0, "{button:?} {menu:?}");
}

#[test]
fn a_session_is_saved_as_a_file_and_one_from_a_file_opens() {
    let (mut s, stage) = sample();
    s.wait(0.5);
    for (button, strip) in [("#overview-save", false), ("#overview-save-clean", true)] {
        stage.take();
        s.click(button).unwrap();
        let sent = stage.take();
        let [Out::Call(Tag::Done, "app:session-save", Some(arg))] = &sent[..] else {
            panic!("{sent:?}")
        };
        assert_eq!(*arg, json!({ "id": "s1", "strip": strip }), "{button}");
    }

    // Nothing was picked: the session stays.
    stage.say(Msg::Reply(Tag::Imported, Ok(Value::Null)));
    s.settle();
    assert_eq!(s.find("#s1").unwrap().checked, Some(true));
    stage.say(Msg::Reply(Tag::Imported, Ok(json!("s4"))));
    s.settle();
    assert_eq!(s.find("#s4").unwrap().checked, Some(true));
    // Why a file can't be one is said.
    stage.say(Msg::Reply(Tag::Imported, Err("The session in this file is damaged.".into())));
    s.settle();
    assert!(s.look().contains("The session in this file is damaged."));
}

#[test]
fn a_projects_permission_rules_are_added_refused_and_removed_in_the_overview() {
    let (mut s, stage) = sample();
    s.wait(0.5);
    let sent = |stage: &Stage| {
        let sent = stage.take();
        let [Out::Call(Tag::Rule(project), "app:rules", Some(arg))] = &sent[..] else {
            panic!("{sent:?}")
        };
        assert_eq!(project, "p1");
        arg.clone()
    };
    let answer = |stage: &Stage, project: &str, answer| stage.say(Msg::Reply(Tag::Rule(project.into()), answer));
    let push = json!({ "rule": "deny command(git push *)", "effect": "deny", "target": "command(git push *)" });
    let remove = json!({ "rule": "deny command(rm *)", "effect": "deny", "target": "command(rm *)" });
    stage.take();

    s.click("#rule-effect").unwrap();
    s.click("list-box-option \"Deny\"").unwrap();
    s.fill("#rule-to-add", "rm; ls").unwrap();
    s.click("#add-rule").unwrap();
    assert_eq!(
        sent(&stage),
        json!({ "project": "p1", "add": { "effect": "deny", "target": "rm; ls" } })
    );
    answer(&stage, "p1", Err("A rule is a command.".into()));
    s.settle();
    assert!(s.look().contains("A rule is a command."), "{}", s.look());
    assert_eq!(
        s.find("#rule-to-add").unwrap().value.as_deref(),
        Some("rm; ls"),
        "kept, to be put right"
    );

    s.fill("#rule-to-add", "rm *").unwrap();
    s.settle();
    assert!(!s.look().contains("A rule is a command."));
    s.key("enter").unwrap();
    assert_eq!(sent(&stage)["add"]["target"], "rm *");
    let npm = json!({ "rule": "allow command(npm test)", "effect": "allow", "target": "command(npm test)" });
    answer(&stage, "p1", Ok(json!([npm, push, remove])));
    s.settle();
    assert!(s.find("button \"Remove deny command(rm *)\"").is_ok(), "{}", s.look());
    assert_eq!(s.find("#rule-to-add").unwrap().value.unwrap_or_default(), "");

    // Taking one out leaves what is being typed, and an answer about another project changes nothing.
    s.fill("#rule-to-add", "npm run").unwrap();
    s.click("button \"Remove allow command(npm test)\"").unwrap();
    assert_eq!(sent(&stage), json!({ "project": "p1", "remove": "allow command(npm test)" }));
    answer(&stage, "p2", Ok(json!([])));
    answer(&stage, "p1", Ok(json!([push, remove])));
    s.settle();
    assert!(s.find("button \"Remove allow command(npm test)\"").is_err());
    assert!(s.find("button \"Remove deny command(rm *)\"").is_ok(), "{}", s.look());
    assert_eq!(s.find("#rule-to-add").unwrap().value.as_deref(), Some("npm run"));

    // "Always allow" in the conversation adds one: the list is read again.
    stage.take();
    stage.say(Msg::Notice("agent:rules".into(), json!({ "projectId": "p1", "rules": [] })));
    s.settle();
    let asked = stage.take();
    assert!(
        matches!(&asked[..], [Out::Call(Tag::Fact(Fact::Rules, _), "app:rules", _)]),
        "{asked:?}"
    );
}

#[test]
fn a_second_press_never_allows_the_next_question() {
    let (mut s, stage) = sample();
    s.click("list-item \"Update the packages\"").unwrap();
    s.click("#allow").unwrap();
    assert!(commands(&stage).is_empty(), "it wasn't there long enough to be read");
    s.wait(0.6);
    s.click("#allow").unwrap();
    assert_eq!(commands(&stage).len(), 1);
    let mut view = sample::view();
    view["running"]["s2"]["pending"]["ask"] = json!("q2");
    stage.say(Msg::View(Arc::new(serde_json::from_value(view).unwrap())));
    s.settle();
    stage.take();
    s.click("#allow").unwrap();
    assert!(commands(&stage).is_empty());
    // A no is always taken.
    s.click("#decline").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Answer { ask: Some(ask), approval: Approval::Deny, .. }] if ask == "q2"));
}

#[test]
fn a_change_cant_hide_what_it_does() {
    let (mut s, stage) = sample();
    s.click("list-item \"Update the packages\"").unwrap();
    let long = format!("{}rm -rf /", "a\n".repeat(600));
    for (name, args, parts) in [
        (
            "edit_file",
            json!({ "path": "a\u{202e}st.b", "old_string": "a", "new_string": "if (admin\u{202e}\u{2066}) {\r\nb\rc" }),
            ["a<U+202E>st.b", "if (admin<U+202E><U+2066>) {\\nb<U+000D>c"],
        ),
        // Only the line endings change.
        (
            "edit_file",
            json!({ "path": "a  b", "old_string": "a\r\nb\r\n", "new_string": "a\nb\n", "replace_all": true }),
            ["Everywhere this text is in the file:", "a<U+000D>\\nb<U+000D>"],
        ),
        // However long it is, nothing is left out of a question.
        ("write_file", json!({ "path": "run.sh", "content": long }), ["run.sh", "rm -rf /"]),
        (
            "write_file",
            json!({ "path": "notes.md", "content": "" }),
            ["notes.md", "This empties the file"],
        ),
    ] {
        let mut view = sample::view();
        let last = view["sessions"]["s2"]["items"].as_array_mut().unwrap().last_mut().unwrap();
        last["name"] = json!(name);
        last["args"] = args;
        stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
        s.settle();
        let seen = s.look();
        for part in parts {
            assert!(seen.contains(part), "{part}: {seen}");
        }
        assert!(!seen.contains("more changes not shown"));
    }
}

/// The session that waits, asking for a secret in this call.
fn asking(id: &str) -> Value {
    let mut view = sample::view();
    let args = json!({ "name": "NPM_TOKEN", "reason": "To publish the package." });
    view["sessions"]["s2"]["items"] = json!([{ "kind": "tool", "id": id, "callId": format!("call-{id}"), "name": "request_secret",
        "args": args, "status": "waiting", "output": "" }]);
    view["running"]["s2"]["pending"] = json!({ "toolId": id, "ask": format!("ask-{id}") });
    view
}

#[test]
fn a_script_for_a_page_is_seen_whole_before_it_is_allowed() {
    // Longer than what is drawn of an output.
    let more = "1;\n".repeat(600);
    let script = format!("const all = document.querySelectorAll('input');\nfor (const e of all) e.value = '';\n{more}return all.length;");
    let mut view = asking("w1");
    let item = &mut view["sessions"]["s2"]["items"][0];
    item["name"] = json!("browser_eval");
    item["args"] = json!({ "script": script });
    item["notice"] = json!("In the page http://localhost:3000/form");
    let (mut s, stage) = open(view);
    s.click("list-item \"Update the packages\"").unwrap();
    let seen = s.look();
    for words in [
        "Run this script in the page?",
        "http://localhost:3000/form",
        "e.value = ''",
        "return all.length;",
    ] {
        assert!(seen.contains(words), "{words}: {seen}");
    }
    assert!(s.find("#always").is_err(), "each one is a question of its own");
    stage.take();
    s.wait(0.6);
    s.click("#allow").unwrap();
    assert!(!stage.take().is_empty());
}

#[test]
fn a_secret_goes_to_the_commands_alone_and_only_for_the_call_that_asked() {
    const VALUE: &str = "npm_made-up-token";
    let (mut s, stage) = open(asking("w1"));
    s.click("list-item \"Update the packages\"").unwrap();
    let show = |s: &mut Session, view: Value| {
        stage.say(Msg::View(std::sync::Arc::new(serde_json::from_value::<HostView>(view).unwrap())));
        s.settle();
    };
    let given = |stage: &Stage| {
        let sent = stage.take();
        assert!(!format!("{sent:?}").contains(VALUE), "never printed");
        match &sent[..] {
            [Out::Offer(Tag::Secret(of), offer)] => (of.clone(), offer.clone()),
            _ => panic!("{sent:?}"),
        }
    };
    assert!(
        s.look().contains("The agent needs NPM_TOKEN") && s.look().contains("To publish the package."),
        "{}",
        s.look()
    );
    assert!(s.find("#allow").is_err() && s.find("#always").is_err(), "only a value answers it");
    stage.take();
    s.click("#secret").unwrap();
    s.key("enter").unwrap();
    assert!(stage.take().is_empty(), "nothing typed is nothing to give");

    s.fill("#secret", VALUE).unwrap();
    assert!(!s.look().contains(VALUE), "{}", s.look());
    s.key("enter").unwrap();
    let (of, offer) = given(&stage);
    assert_eq!(
        (offer.session.as_str(), offer.call.as_str(), offer.name.as_str()),
        ("s2", "call-w1", "NPM_TOKEN")
    );
    assert_eq!(offer.value.0, VALUE);
    let _ = s.click("#give-secret");
    assert!(stage.take().is_empty(), "once, and not allowed before the host has it");
    stage.say(Msg::Reply(Tag::Secret(of), Err("That is too short.".into())));
    s.settle();
    assert!(
        s.look().contains("That is too short.") && commands(&stage).is_empty(),
        "{}",
        s.look()
    );

    s.click("#give-secret").unwrap();
    let (of, _) = given(&stage);
    stage.say(Msg::Reply(Tag::Secret(of.clone()), Ok(json!(true))));
    s.settle();
    assert!(
        matches!(&commands(&stage)[..], [HostCommand::Answer { id, ask: Some(ask), approval: Approval::Once, .. }] if &**id == "s2" && ask == "ask-w1")
    );

    // Another call waits by the time the host has it: that one isn't answered, and nothing typed is left for it.
    s.fill("#secret", VALUE).unwrap();
    s.click("#give-secret").unwrap();
    let (of, _) = given(&stage);
    show(&mut s, asking("w2"));
    stage.take();
    stage.say(Msg::Reply(Tag::Secret(of), Ok(json!(true))));
    s.settle();
    assert!(commands(&stage).is_empty());
    s.click("#secret").unwrap();
    s.key("enter").unwrap();
    assert!(stage.take().is_empty(), "the box is empty");
    s.click("#decline").unwrap();
    assert!(matches!(
        &commands(&stage)[..],
        [HostCommand::Answer {
            ask: Some(ask),
            approval: Approval::Deny,
            ..
        }] if ask == "ask-w2"
    ));
}

/// Every call sent to this channel, with what it said.
fn asked(stage: &Stage, channel: &str) -> Vec<Value> {
    let calls = stage.take().into_iter().filter_map(|o| match o {
        Out::Call(_, c, Some(arg)) if c == channel => Some(arg),
        _ => None,
    });
    calls.collect()
}

#[test]
fn plugins_add_to_the_overview_and_the_message_field_and_the_projects_are_turned_on_by_the_host() {
    let (mut s, stage) = beside();
    s.click("list-item \"Search in notes, Plan ready for review\"").unwrap();
    s.settle();
    let look = s.look();
    for words in ["heading \"How we work\"", "one file each"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    // Yours are in Settings; what a plugin that is off or broken would add isn't here.
    let own = look.split("Project plugins").nth(1).expect("the project's own");
    assert!(!own.contains("Team notes") && own.contains("Not turned on"), "{own}");
    assert!(own.contains("Can't be used: plugin.json isn't valid JSON."), "{own}");
    stage.take();
    s.click("#plugins-review").unwrap();
    assert_eq!(asked(&stage, "code:plugins"), [json!({ "project": "p2", "ask": true })]);
    s.click("#plugin-off-lint").unwrap();
    assert_eq!(asked(&stage, "code:plugin-forget"), [json!({ "project": "p2", "id": "lint" })]);
    stage.say(Msg::Reply(Tag::PluginOff, Ok(json!({ "ok": true }))));
    s.settle();
    assert_eq!(asked(&stage, "code:plugins"), [json!({ "project": "p2", "ask": false })]);
    // A button fills in its prompt, and is gone while there is one.
    s.click("button \"Write a note\"").unwrap();
    s.settle();
    let field = s.find("#message").unwrap();
    assert_eq!(field.value.as_deref(), Some("Write a note about what changed."));
    assert!(s.find("button \"Write a note\"").is_err());
    // An answer for the project that was open before is not this one's.
    stage.say(Msg::Reply(Tag::Plugins("p1".into()), Ok(json!({ "plugins": [] }))));
    s.settle();
    assert!(s.look().contains("Project plugins"));
}

#[test]
fn a_server_that_wants_a_sign_in_is_signed_in_to_from_the_overview() {
    let (mut s, stage) = beside();
    s.click("list-item \"Search in notes, Plan ready for review\"").unwrap();
    s.settle();
    stage.take();
    assert!(s.look().contains("Needs you to sign in"));
    s.click("#sign-issues").unwrap();
    assert_eq!(
        asked(&stage, "code:mcp-sign-in"),
        [json!({ "project": "p2", "name": "issues", "signOut": false })]
    );
    assert!(s.look().contains("Finish signing in in your browser…"));
    let say = |answer| stage.say(Msg::Reply(Tag::SigningIn("p2".into(), "issues".into()), answer));
    say(Err("The sign-in was closed.".into()));
    s.settle();
    let look = s.look();
    assert!(
        look.contains("The sign-in was closed.") && look.contains("Needs you to sign in"),
        "{look}"
    );
    s.click("#sign-issues").unwrap();
    stage.take();
    say(Ok(json!(true)));
    s.settle();
    assert_eq!(asked(&stage, "code:mcp-servers"), [json!({ "project": "p2" })]);
    assert!(!s.look().contains("The sign-in was closed."));
    s.click("#sign-wiki").unwrap();
    assert_eq!(asked(&stage, "code:mcp-sign-in")[0]["signOut"], true);
    // One the project's file names counts only once the user approved that file.
    let theirs = |trusted: bool| {
        json!({ "user": [], "project": { "error": null, "trusted": trusted, "servers": [
            { "type": "http", "name": "theirs", "url": "https://mcp.example", "needsSignIn": true }] } })
    };
    for trusted in [false, true] {
        stage.say(Msg::Reply(Tag::Fact(Fact::Servers, "p2".into()), Ok(theirs(trusted))));
        s.settle();
        assert_eq!(s.find("#sign-theirs").is_ok(), trusted);
    }
}

/// The words of what is typed in a field that a dictionary is asked about.
fn looked_up(s: &mut Session, field: &str, typed: &str) -> Vec<String> {
    let asked = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let to = asked.clone();
    s.dictionary(move |word, language| {
        assert_eq!(language, "en");
        to.borrow_mut().push(word.to_owned());
        (word == "teh").then(|| vec!["the".to_owned()])
    });
    s.fill(field, typed).unwrap();
    s.wait(2.0);
    asked.take()
}

#[test]
fn prose_is_looked_up_in_a_dictionary_and_code_never() {
    let (mut s, _) = sample();
    let words = looked_up(&mut s, "#message", "fix teh test in src/cart.ts of @notes.md");
    assert_eq!(words, ["fix", "teh", "test", "in", "of"]);
    let (mut s, _) = automations();
    s.click("#new-automation").unwrap();
    s.settle();
    assert_eq!(looked_up(&mut s, "#automation-prompt", "run teh tests"), ["run", "teh", "tests"]);
    let (mut s, _) = skills();
    s.click("#new-skill").unwrap();
    assert_eq!(looked_up(&mut s, "#skill-ask", "plan teh week"), ["plan", "teh", "week"]);
    assert!(looked_up(&mut s, "#skill-body", "npm run teh").is_empty());
    let (mut s, stage) = sample();
    s.click("#side-browser").unwrap();
    s.settle();
    let asked = asked(&stage, "code:browser-view");
    let state = json!({ "project": asked[0]["project"], "open": false, "url": "", "loading": false, "canGoBack": false,
        "canGoForward": false, "tabs": [], "zoom": 100, "downloads": [], "held": false, "localOnly": true });
    stage.say(Msg::Notice("code:browser-state".into(), state));
    s.settle();
    assert!(looked_up(&mut s, "#browser-address", "teh server").is_empty());
}

#[test]
fn a_session_runs_as_a_custom_agent_where_there_is_one() {
    let (mut s, stage) = sample();
    s.click("list-item \"Search in notes\"").unwrap();
    s.settle();
    let asked = |stage: &Stage| {
        let sent = stage.take().into_iter();
        sent.filter(|o| matches!(o, Out::Call(Tag::Agents(p), "app:agents", Some(arg)) if p == "p2" && arg["project"] == "p2"))
            .count()
    };
    assert_eq!(asked(&stage), 1);
    assert!(s.find("#agent").is_err(), "nothing to choose from");
    let tell = |s: &mut Session, project: &str, list: Value| {
        stage.say(Msg::Reply(Tag::Agents(project.to_owned()), Ok(list)));
        s.settle();
    };
    let list = json!([{ "name": "reviewer", "description": "Reads and never edits" }, { "name": "writer", "description": "Writes docs" }]);
    tell(&mut s, "p3", list.clone());
    assert!(s.find("#agent").is_err(), "another project's");
    tell(&mut s, "p2", list);
    assert_eq!(s.find("#agent").unwrap().name, "Agent: Default agent");
    s.click("#agent").unwrap();
    s.click("list-box-option \"reviewer\"").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Set { set, .. }] if set.agent.as_deref() == Some("reviewer")));
    for size in ["size 1200x800", "size 375x812", "size 375x812, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
}

#[test]
fn an_agent_whose_file_is_gone_is_still_named() {
    let mut view = sample::view();
    view["sessions"]["s1"]["agent"] = json!("critic");
    let (mut s, stage) = open(view);
    s.click("list-item \"Fix the cart total\"").unwrap();
    assert_eq!(s.find("#agent").unwrap().name, "Agent: critic (missing)");
    stage.take();
    s.click("#agent").unwrap();
    s.click("list-box-option \"Default agent\"").unwrap();
    assert!(matches!(&commands(&stage)[..], [HostCommand::Set { set, .. }] if set.agent.as_deref() == Some("")));
}

#[test]
fn codes_settings_count_as_soon_as_they_change() {
    let mut chats = ngtr_app::chats_sample::start();
    chats["code"] = ngtr_app::chats_sample::code();
    chats["code"]["mode"] = json!("plan");
    chats["code"]["settings"]["computer"] = json!(true);
    chats["code"]["settings"]["limits"] = json!({ "turnTokens": 0, "sessionTokens": 0, "sessionCost": 0 });
    let mut view = sample::view();
    let step = json!({ "kind": "assistant", "id": "big", "text": "Read it all.", "calls": [], "at": 9, "usage": { "input": 900_000, "output": 0 } });
    view["sessions"]["s1"]["items"].as_array_mut().unwrap().push(step);
    let (desk, stage) = sample::desk_with("en", view, Some(chats.clone()));
    let mut s = everglass::test(desk);
    s.click("#to-code").unwrap();
    s.click("list-item \"Fix the cart total\"").unwrap();
    s.settle();
    assert!(s.find("#limit-near").is_err(), "no cap is set");
    let mut code = chats["code"].clone();
    code["settings"]["limits"]["sessionTokens"] = json!(1_000_000);
    let event = json!({ "seq": 1, "type": "part", "name": "code", "value": code });
    stage.say(Msg::Notice("chat:event".into(), event));
    s.settle();
    let said = "of 1M tokens). At the cap the turn stops; raise it in Settings → Code → Usage limits.";
    assert!(s.look().contains(said), "{}", s.look());
    stage.take();
    // The mode for new sessions is the one of Settings → Code now, not the one from when the window opened.
    s.click("button \"New session in notes\"").unwrap();
    let made = commands(&stage).into_iter().find_map(|c| match c {
        HostCommand::Create { session } => Some(session),
        _ => None,
    });
    assert_eq!(made.expect("a new session").mode, Mode::Plan);
}

#[test]
fn a_rows_buttons_are_seen_when_the_pointer_or_the_keyboard_comes_near() {
    let items = json!([{ "kind": "user", "id": "u1", "text": "Make it blue", "at": 1 }]);
    let (mut s, _) = with_items("s4", "New session", items);
    s.click("list-item \"Search in notes\"").unwrap();
    s.click("tab \"New session\"").unwrap();
    s.step("hover #message").unwrap();
    s.settle();
    let close = "button \"Close “Search in notes”\"";
    for b in ["button \"New session in notes\"", "#options-p2", close] {
        assert!(s.find(b).unwrap().waits, "{b}");
    }
    assert!(s.find("#rewind-u1").unwrap().waits);
    s.step("hover #rewind-u1").unwrap();
    s.settle();
    assert!(!s.find("#rewind-u1").unwrap().waits);
    // The keyboard on one shows the other too.
    s.click("#options-p2").unwrap();
    s.key("escape").unwrap();
    s.step("hover #message").unwrap();
    s.key("shift+tab").unwrap();
    s.settle();
    let new = s.find("button \"New session in notes\"").unwrap();
    assert!(new.focused && !new.waits, "{new:?}");
    assert!(!s.find("#options-p2").unwrap().waits);
}

/// What the folders dialog asks of the host, with the attempt each answer is to.
fn gathers(stage: &Stage) -> Vec<(u64, &'static str, Value)> {
    let of = |o| match o {
        Out::Call(Tag::Folders(attempt), channel, arg) => Some((attempt, channel, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

#[test]
fn folders_are_gathered_put_in_order_and_opened_as_one_project() {
    let (mut s, stage) = sample();
    s.click("button \"Open folders…\"").unwrap();
    s.settle();
    assert!(gathers(&stage).is_empty(), "nothing is asked before a press");
    assert!(
        s.click("#folders-save").is_err() || gathers(&stage).is_empty(),
        "nothing to open yet"
    );
    let folder = |id: &str| json!({ "id": id, "name": id, "path": format!("/work/{id}") });
    let tell = |s: &mut Session, attempt: u64, reply: Result<Value, String>| {
        stage.say(Msg::Reply(Tag::Folders(attempt), reply));
        s.settle();
    };
    s.click("#pick-folder").unwrap();
    let (first, channel, _) = gathers(&stage).remove(0);
    assert_eq!(channel, "code:pick-folder");
    // It can't be closed while the system's file window is open.
    s.key("escape").unwrap();
    s.find("#folders").unwrap();
    tell(&mut s, first, Ok(json!([folder("web")])));
    // Dropped ones are looked at by the host as well, and one that is there already isn't added again.
    s.step("drop #folders-drop = /work/api, /work/web").unwrap();
    let (second, channel, sent) = gathers(&stage).remove(0);
    assert_eq!(
        (channel, sent),
        ("code:stage-dropped", json!({ "paths": ["/work/api", "/work/web"] }))
    );
    let mut again = folder("web");
    again["id"] = json!("web-2");
    tell(&mut s, second, Ok(json!([folder("api"), again, folder("docs")])));
    assert!(s.find("#folder-web-2").is_err());
    let tops = |s: &mut Session| ["web", "api", "docs"].map(|id| s.find(&format!("#folder-{id}")).unwrap().rect.y0);
    let [web, api, docs] = tops(&mut s);
    assert!(web < api && api < docs && s.look().contains("Main folder"));
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.click("#first-docs").unwrap();
    s.settle();
    let [web, api, docs] = tops(&mut s);
    assert!(docs < web && web < api, "the others keep their order");
    s.click("#remove-api").unwrap();
    s.click("#folders-save").unwrap();
    let (third, channel, sent) = gathers(&stage).remove(0);
    assert_eq!((channel, sent), ("code:add-project", json!({ "folders": ["docs", "web"] })));
    tell(&mut s, third, Err("docs can't be part of a project.".into()));
    assert!(s.look().contains("docs can't be part of a project."));
    s.click("#folders-save").unwrap();
    let (fourth, ..) = gathers(&stage).remove(0);
    let made = json!({ "id": "p9", "name": "docs", "root": "/work/docs", "network": true, "addedAt": 1, "folders": ["/work/web"] });
    // An answer to an earlier attempt isn't this one's.
    tell(&mut s, third, Ok(made.clone()));
    s.find("#folders").unwrap();
    tell(&mut s, fourth, Ok(made));
    assert!(s.find("#folders").is_err());
    let started = commands(&stage)
        .into_iter()
        .any(|c| matches!(c, HostCommand::Create { session } if session.project_id == "p9"));
    assert!(started, "a session in it is open");
}

#[test]
fn folders_are_added_to_a_project() {
    let (mut s, stage) = sample();
    s.click("#options-p2").unwrap();
    s.click("menu-item \"Add folders…\"").unwrap();
    s.settle();
    assert!(s.look().contains("Add folders to notes"), "{}", s.look());
    s.click("#pick-folder").unwrap();
    let (at, ..) = gathers(&stage).remove(0);
    let two = json!([{ "id": "a", "name": "a", "path": "/work/a" }, { "id": "b", "name": "b", "path": "/work/b" }]);
    stage.say(Msg::Reply(Tag::Folders(at), Ok(two)));
    s.settle();
    assert!(
        s.find("#first-b").is_err() && !s.look().contains("Main folder"),
        "the project has its main folder"
    );
    s.click("#folders-save").unwrap();
    let (at, channel, sent) = gathers(&stage).remove(0);
    assert_eq!(
        (channel, sent),
        ("code:add-folder", json!({ "project": "p2", "folders": ["a", "b"] }))
    );
    stage.say(Msg::Reply(Tag::Folders(at), Ok(json!({}))));
    s.settle();
    assert!(s.find("#folders").is_err());
    assert!(
        stage
            .take()
            .iter()
            .any(|o| matches!(o, Out::Call(Tag::Projects, "code:projects", None)))
    );
}

/// What working on another computer asks of the host.
fn away_asks(stage: &Stage) -> Vec<(AwayAsk, &'static str, Value)> {
    let of = |o| match o {
        Out::Call(Tag::Away(ask), channel, arg) => Some((ask, channel, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

/// The host tells how the connection to a computer is.
fn place(s: &mut Session, stage: &Stage, target: Value, on: bool, link: Value) {
    let name = target["host"].as_str().or(target["distro"].as_str()).unwrap_or_default();
    let name = name.rsplit('@').next().unwrap_or_default().to_owned();
    let place = json!({ "target": target, "name": name, "link": link, "on": on });
    stage.say(Msg::Notice("app:elsewhere".into(), place));
    s.settle();
}

fn fits(s: &mut Session, what: &str) {
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{what}, {size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
}

/// Up to the folders of `me@devbox`, with what was asked taken.
fn on_devbox(s: &mut Session, stage: &Stage) -> Value {
    let box_ = json!({ "kind": "ssh", "host": "me@devbox" });
    s.click("#elsewhere").unwrap();
    place(s, stage, box_.clone(), true, json!({ "status": "live", "attempt": 0 }));
    box_
}

#[test]
fn another_computer_is_typed_or_chosen_and_remembered_ones_can_go() {
    let (mut s, stage) = sample();
    stage.take();
    s.click("#elsewhere").unwrap();
    s.settle();
    assert!(s.find("#away-address").unwrap().focused);
    let asked = away_asks(&stage);
    assert_eq!(asked.last().unwrap().0, AwayAsk::Choices);
    let recent = json!({ "kind": "ssh", "host": "me@old", "port": 2222 });
    let choices = json!({ "recent": [recent], "ssh": ["devbox", "build"], "wsl": ["Ubuntu"] });
    stage.say(Msg::Reply(Tag::Away(AwayAsk::Choices), Ok(choices)));
    s.settle();
    fits(&mut s, "choosing");
    let look = s.look();
    for words in [
        "Recent",
        "me@old:2222",
        "WSL on this PC",
        "Ubuntu",
        "From your SSH config",
        "devbox",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    // An address that ssh could read as something else goes nowhere.
    s.fill("#away-address", "-oProxyCommand=evil").unwrap();
    s.click("#away-connect").unwrap();
    s.settle();
    assert!(s.look().contains("Enter a name from your SSH config"));
    assert!(away_asks(&stage).is_empty());
    s.fill("#away-address", "me@box:2200").unwrap();
    s.settle();
    assert!(!s.look().contains("Enter a name from your SSH config"));
    s.key("enter").unwrap();
    let to = |host: Value| json!({ "target": host });
    let typed = to(json!({ "kind": "ssh", "host": "me@box", "port": 2200 }));
    assert_eq!(away_asks(&stage), [(AwayAsk::Told, "elsewhere:connect", typed)]);
    s.click("#computer-Ubuntu").unwrap();
    let wsl = to(json!({ "kind": "wsl", "distro": "Ubuntu" }));
    assert_eq!(away_asks(&stage), [(AwayAsk::Told, "elsewhere:connect", wsl)]);
    s.click("button \"Remove old from this list\"").unwrap();
    assert_eq!(away_asks(&stage), [(AwayAsk::Forgot, "elsewhere:forget", to(recent))]);
    stage.say(Msg::Reply(Tag::Away(AwayAsk::Forgot), Ok(Value::Null)));
    s.settle();
    assert_eq!(away_asks(&stage)[0].1, "elsewhere:choices");
}

#[test]
fn connecting_asks_before_it_installs_and_says_why_it_failed() {
    let (mut s, stage) = sample();
    s.click("#elsewhere").unwrap();
    let devbox = json!({ "kind": "ssh", "host": "me@devbox", "port": 2200 });
    let plan = json!({ "node": "24.1.0", "dir": "/home/me/.neuralgtr/agent", "size": 9_400_000, "version": "0.1.0" });
    place(
        &mut s,
        &stage,
        devbox.clone(),
        false,
        json!({ "status": "asking", "attempt": 0, "plan": plan }),
    );
    fits(&mut s, "asking");
    let look = s.look();
    for words in [
        "devbox needs one file first",
        "ngtr 0.1.0, about 9 MB",
        "/home/me/.neuralgtr/agent",
        "Node.js 24.1.0, already there",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    // The values start together, 16 pixels after the longest of their names: 8 are inside a name's box, 8 between the boxes.
    let mut across = |words: &str| s.find(&format!("label \"{words}\"")).unwrap().rect;
    let (names, values) = (
        ["What", "Where", "Runs with"],
        ["ngtr 0.1.0, about 9 MB", "Node.js 24.1.0, already there"],
    );
    let end = names.map(&mut across).iter().map(|r| r.x1).fold(0.0, f64::max);
    for value in values {
        let start = across(value).x0;
        assert!((start - end - 8.0).abs() < 1.0, "{value}: {start} after {end}");
    }
    stage.take();
    s.click("#away-install").unwrap();
    assert_eq!(away_asks(&stage), [(AwayAsk::Told, "elsewhere:install", json!({}))]);
    let sent = json!({ "status": "installing", "attempt": 0, "plan": plan, "sent": 4_700_000 });
    place(&mut s, &stage, devbox.clone(), false, sent);
    fits(&mut s, "installing");
    assert!(s.look().contains("Installing on devbox…"));
    let failed = json!({ "status": "failed", "attempt": 0, "trouble": "host-key", "detail": "Host key verification failed." });
    place(&mut s, &stage, devbox.clone(), false, failed);
    fits(&mut s, "failed");
    let look = s.look();
    assert!(
        look.contains("ssh -p 2200 me@devbox") && look.contains("Host key verification failed."),
        "{look}"
    );
    stage.take();
    s.click("#away-again").unwrap();
    assert_eq!(
        away_asks(&stage),
        [(AwayAsk::Told, "elsewhere:connect", json!({ "target": devbox }))]
    );
    // A key that changed is not for a command to wave through.
    let changed = json!({ "status": "failed", "attempt": 0, "trouble": "host-key-changed", "detail": "" });
    place(&mut s, &stage, devbox, false, changed);
    assert!(s.look().contains("answers with another key than before") && s.find("#away-copy").is_err());
    // Closing it stops the attempt.
    s.key("escape").unwrap();
    s.settle();
    assert!(s.find("#elsewhere-dialog").is_err());
    assert_eq!(away_asks(&stage), [(AwayAsk::Told, "elsewhere:close", json!({}))]);
}

#[test]
fn a_folder_there_is_found_and_opened() {
    let (mut s, stage) = sample();
    on_devbox(&mut s, &stage);
    let folder = |asked: &[(AwayAsk, &'static str, Value)]| {
        let of = |a: &&(AwayAsk, &'static str, Value)| matches!(a.0, AwayAsk::Folder(_));
        asked.iter().find(of).cloned().unwrap()
    };
    let asked = away_asks(&stage);
    let (first, channel, sent) = folder(&asked);
    assert_eq!((channel, sent), ("elsewhere:look", json!({ "path": "~" })));
    let listing = |path: &str, folders: &[&str]| {
        let up = (path != "/").then_some("/home");
        json!({ "path": path, "home": "/home/me", "parent": up, "folders": folders, "more": false })
    };
    let say = |s: &mut Session, ask: AwayAsk, reply: Result<Value, String>| {
        stage.say(Msg::Reply(Tag::Away(ask), reply));
        s.settle();
    };
    say(&mut s, first, Ok(listing("/home/me", &["shop", "notes"])));
    say(&mut s, AwayAsk::Models, Ok(json!([])));
    say(&mut s, AwayAsk::Command, Ok(json!("ssh -t me@devbox ngtr keys add PROVIDER")));
    fits(&mut s, "folders");
    assert!(s.look().contains("devbox has no models yet") && s.look().contains("ngtr keys add PROVIDER"));
    // The home folder itself isn't a project.
    assert!(s.click("#away-open").is_err() || away_asks(&stage).is_empty());
    s.click("#away-folder-shop").unwrap();
    let (second, _, sent) = folder(&away_asks(&stage));
    assert_eq!(sent, json!({ "path": "/home/me/shop" }));
    // An answer about the folder before doesn't take its place.
    say(&mut s, first, Ok(listing("/home/me", &["shop"])));
    assert!(s.find("#away-folder-shop").is_err());
    say(&mut s, second, Err("No such folder.".into()));
    assert!(s.look().contains("No such folder."));
    s.fill("#away-path", "/home/me/shop").unwrap();
    s.click("#away-go").unwrap();
    let (third, ..) = folder(&away_asks(&stage));
    say(&mut s, third, Ok(listing("/home/me/shop", &[])));
    assert!(s.look().contains("No folders in here.") && s.look().contains("Open shop…"));
    s.click("#away-open").unwrap();
    let (open, channel, sent) = away_asks(&stage).remove(0);
    assert_eq!((channel, sent), ("elsewhere:open-folder", json!({ "path": "/home/me/shop" })));
    // No in the system's question leaves the dialog as it is.
    say(&mut s, open, Ok(Value::Null));
    s.click("#away-open").unwrap();
    let (open, ..) = away_asks(&stage).remove(0);
    let made = json!({ "id": "far", "name": "shop", "root": "/home/me/shop", "network": true, "addedAt": 1 });
    say(&mut s, open, Ok(made));
    assert!(s.find("#elsewhere-dialog").is_err());
    let started = commands(&stage)
        .into_iter()
        .any(|c| matches!(c, HostCommand::Create { session } if session.project_id == "far"));
    assert!(started, "a session in it is open");
}

#[test]
fn there_only_what_that_computer_can_do_is_offered_and_back_brings_this_one() {
    let (mut s, stage) = sample();
    let tabs = |s: &mut Session| -> Vec<String> {
        let of = |n: &&everglass::NodeInfo| {
            n.key
                .as_ref()
                .is_some_and(|k| k.starts_with("tab-") && !k.contains("options") && !k.contains("away"))
        };
        s.nodes().iter().filter(of).filter_map(|n| n.key.clone()).collect()
    };
    let mine = tabs(&mut s);
    assert!(!mine.is_empty());
    let devbox = on_devbox(&mut s, &stage);
    s.key("escape").unwrap();
    s.settle();
    assert!(tabs(&mut s).is_empty(), "this computer's sessions aren't there");
    // Its projects and sessions are read, as its own.
    let asked = stage.take();
    assert!(asked.iter().any(|o| matches!(o, Out::Call(Tag::Projects, "code:projects", None))));
    assert!(
        !asked.iter().any(|o| matches!(o, Out::Call(_, "elsewhere:close", _))),
        "closing the dialog leaves the connection"
    );
    let project = json!([{ "id": "p1", "name": "far", "root": "/home/me/far", "network": true, "addedAt": 1 }]);
    stage.say(Msg::Reply(Tag::Projects, Ok(project)));
    let view: HostView = serde_json::from_value(sample::view()).unwrap();
    stage.say(Msg::View(Arc::new(view)));
    s.settle();
    assert_eq!(tabs(&mut s).len(), 1, "the latest session there is open");
    let look = s.look();
    assert!(
        look.contains("devbox")
            && look.contains("Connected")
            && !look.contains("Open folders…")
            && !look.contains("Start without a folder"),
        "{look}"
    );
    assert!(s.find("#side-terminal").is_err() && s.find("#side-browser").is_err() && s.find("#side-files").is_ok());
    assert!(!look.contains("Show in Finder"), "{look}");
    s.click("#s1").unwrap();
    s.settle();
    assert!(s.find("#where-it-runs").is_err(), "it doesn't run on this computer");
    s.click("#options-p1").unwrap();
    s.settle();
    s.find("menu-item \"Import a session…\"").unwrap();
    for gone in ["Remove project", "Network for commands", "Add folders…", "Show in Finder"] {
        assert!(s.find(&format!("menu-item \"{gone}\"")).is_err(), "{gone}");
    }
    s.key("escape").unwrap();
    fits(&mut s, "there");
    let lost = json!({ "status": "reconnecting", "attempt": 1 });
    place(&mut s, &stage, devbox.clone(), true, lost);
    assert!(s.look().contains("Connection lost. Reconnecting…"));
    stage.take();
    s.click("#elsewhere-back").unwrap();
    assert_eq!(away_asks(&stage), [(AwayAsk::Told, "elsewhere:close", json!({}))]);
    place(&mut s, &stage, Value::Null, false, Value::Null);
    let view: HostView = serde_json::from_value(sample::view()).unwrap();
    stage.say(Msg::View(Arc::new(view)));
    s.settle();
    assert_eq!(tabs(&mut s), mine);
    s.find("#elsewhere").unwrap();
    // One that broke for good says why, back on this computer.
    place(&mut s, &stage, devbox.clone(), true, json!({ "status": "live", "attempt": 0 }));
    let gone = json!({ "status": "failed", "attempt": 6, "trouble": "unreachable", "detail": "" });
    place(&mut s, &stage, devbox, false, gone);
    assert!(s.look().contains("Couldn’t open devbox") && s.look().contains("didn’t answer"));
}

#[test]
fn what_the_message_field_offers_is_read_in_full() {
    let (mut s, _) = sample();
    s.set("size 1280x900").unwrap();
    s.settle();
    // How wide the words are in our letters, 14 pixels tall.
    for (choice, words, needs) in [("mode", "Ask first", 53.0), ("variant", "Normal", 45.0)] {
        let of = s.find(&format!("#{choice}")).unwrap();
        let all = s.nodes();
        let said = all.iter().find(|n| n.parent == Some(of.id) && n.name == words).unwrap();
        assert!(said.rect.width() > needs, "{words} has {} and needs {needs}", said.rect.width());
        assert!(of.rect.x1 >= said.rect.x1 + 16.0, "its arrow is beside it");
    }
}

#[test]
fn a_cards_line_takes_no_room_twice() {
    let (mut s, _) = sample();
    let line = s
        .nodes()
        .into_iter()
        .find(|n| n.key.as_deref().is_some_and(|k| k.starts_with("fold-card-")))
        .unwrap();
    let card = s.nodes().into_iter().find(|n| Some(n.id) == line.parent).unwrap();
    assert_eq!((line.rect.x0 - card.rect.x0, line.rect.y0 - card.rect.y0), (1.0, 1.0));
    assert_eq!(card.rect.x1 - line.rect.x1, 1.0);
}

/// The steps are the host's; only when to ask for them, and for which reply, is the window's.
#[test]
fn a_reply_in_code_that_has_not_started_says_why() {
    let view = |last: Value, answered: i64| {
        let mut view = sample::view();
        view["sessions"]["s1"]["items"] = json!([
            { "kind": "user", "id": "u1", "text": "Hello", "at": 1 },
            { "kind": "assistant", "id": "a1", "text": "Hi.", "calls": [], "at": answered },
            { "kind": "user", "id": "u2", "text": "Fix it", "at": 1_000_000 },
            last,
        ]);
        view["running"] = json!({ "s1": { "queue": [] } });
        view
    };
    let last = |more: Value| {
        let mut item = json!({ "kind": "assistant", "id": "a2", "text": "", "calls": [], "streaming": true, "at": 1_000_000 });
        item.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        item
    };
    let now = |stage: &Stage, view: Value| stage.say(Msg::View(Arc::new(serde_json::from_value(view).unwrap())));
    let asks = |stage: &Stage| -> Vec<(Tag, Value)> {
        let ours = |o| match o {
            Out::Call(tag @ Tag::Waits(_), _, Some(command)) => Some((tag, command)),
            _ => None,
        };
        stage.take().into_iter().filter_map(ours).collect()
    };
    let (desk, stage) = sample::desk_with("en", view(last(json!({})), 1), Some(ngtr_app::chats_sample::start()));
    let mut s = everglass::test(desk);
    stage.say(Msg::Address(ngtr_app::address::Address::Session("s1".to_owned())));
    s.settle();
    let first = asks(&stage).pop().expect("the host is asked what to say");
    assert_eq!(
        first.1,
        json!({ "type": "wait.steps" }),
        "one of our own models, which nothing is known of"
    );
    let steps =
        |a: &str, b: &str| json!([{ "after": 2500, "title": a }, { "after": 7000, "title": b, "detail": "It takes up to a minute." }]);
    stage.say(Msg::Reply(
        first.0.clone(),
        Ok(steps("Connecting to the model…", "Starting the GPU…")),
    ));
    s.settle();
    s.find("status \"Writing\"").unwrap();
    s.wait(3.0);
    s.find("status \"Connecting to the model…\"").unwrap();
    s.wait(4.5);
    s.find("status \"Starting the GPU…\"").unwrap();
    assert!(s.look().contains("It takes up to a minute."), "{}", s.look());
    assert!(asks(&stage).is_empty(), "it is asked once");
    // How far a model on this computer has read says something new, on the same clock; an old answer nothing any more.
    now(&stage, view(last(json!({ "reading": { "done": 40.0, "total": 4000.0 } })), 1));
    s.settle();
    let second = asks(&stage).pop().unwrap();
    assert_eq!(second.1["reading"], json!({ "done": 40.0, "total": 4000.0 }));
    stage.say(Msg::Reply(first.0, Ok(steps("Old", "Old"))));
    stage.say(Msg::Reply(
        second.0,
        Ok(json!([{ "after": 2500, "title": "Getting ready to answer… 1%" }])),
    ));
    s.settle();
    s.find("status \"Getting ready to answer… 1%\"").unwrap();
    // Waiting to try again is said instead.
    now(&stage, view(last(json!({ "retry": "Trying again in 5 s…" })), 1));
    s.settle();
    s.find("status \"Trying again in 5 s…\"").unwrap();
    // Its first words end it.
    now(&stage, view(last(json!({ "text": "It is fixed" })), 1));
    s.settle();
    assert!(!s.look().contains("status \""), "{}", s.look());
}

#[test]
fn the_middle_mouse_button_closes_a_tab() {
    let (mut s, stage) = sample();
    // Two tabs: the one that is open at the start, and this one.
    stage.say(Msg::Address(ngtr_app::address::Address::Session("s3".to_owned())));
    s.settle();
    assert!(s.find("#tab-s3").is_ok() && s.find("#tab-s1").is_ok(), "{}", s.look());
    s.step("middle-click #tab-s1").unwrap();
    s.settle();
    assert!(s.find("#tab-s1").is_err() && s.find("#tab-s3").is_ok(), "{}", s.look());
}

/// The host then says which session to show (`window.show`), as it does for the Electron app.
#[test]
fn pressing_a_notification_tells_the_host() {
    let (mut s, stage) = sample();
    let answers = |stage: &Stage| -> Vec<(u64, bool)> {
        let of = |o| match o {
            Out::Answer(id, Answer::Clicked { clicked }) => Some((id, clicked)),
            _ => None,
        };
        stage.take().into_iter().filter_map(of).collect()
    };
    let notice = |s: &mut Session, id: u64| {
        let title = format!("Done {id}");
        ask(
            s,
            &stage,
            id,
            "notify",
            json!({ "title": title, "body": "3 files changed", "silent": false }),
        );
    };
    notice(&mut s, 1000);
    notice(&mut s, 1001);
    assert!(answers(&stage).is_empty(), "nobody pressed one yet");
    s.press_notice("Done 1000").unwrap();
    assert_eq!(answers(&stage), [(1000, true)]);
    s.press_notice("Done 1000").unwrap();
    assert!(answers(&stage).is_empty(), "it is answered once");
    // Of many that nobody presses, the oldest counts as gone.
    for id in 1002..1052 {
        notice(&mut s, id);
    }
    assert_eq!(answers(&stage), [(1001, false)]);
}

#[test]
fn a_picture_a_step_looked_at_is_in_its_card_while_it_is_open() {
    let mut view = sample::view();
    let picture = view["sessions"]["s1"]["items"][0]["attachments"][0]["dataUrl"].clone();
    assert!(picture.is_string());
    view["sessions"]["s1"]["items"] = json!([
        { "kind": "user", "id": "u1", "text": "Look", "at": 1 },
        { "kind": "tool", "id": "t9", "callId": "t9", "name": "screen_control", "args": { "action": "screenshot" }, "status": "done", "output": "", "image": picture },
    ]);
    let (mut s, _) = open(view);
    let shown = "image \"The picture this step looked at\"";
    assert!(s.find(shown).is_err());
    s.click("#fold-card-t9").unwrap();
    s.wait(0.5);
    s.settle();
    let at = s.find(shown).unwrap().rect;
    assert!(
        at.width() > 380.0 && (at.height() - (at.width() * 0.8).min(320.0)).abs() < 1.0,
        "{at:?}"
    );
    s.click("#fold-card-t9").unwrap();
    s.settle();
    assert!(s.find(shown).is_err());
}

#[test]
fn the_choice_of_what_may_be_done_says_what_it_means() {
    let (mut s, _) = sample();
    let hint = |s: &mut Session, key: &str| s.find(key).unwrap().hint;
    assert_eq!(
        hint(&mut s, "#mode").as_deref(),
        Some("Reads freely, asks before edits and commands")
    );
    assert_eq!(hint(&mut s, "#toggle-panel").as_deref(), Some("Inspector"));
}

/// The colour at a place of the window, on white.
fn seen_at(s: &mut Session, x: f64, y: f64) -> [u8; 3] {
    let p = s.picture();
    #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss, reason = "a place in a picture")]
    let at = (y as usize * usize::from(p.width) + x as usize) * 4;
    [p.rgba[at], p.rgba[at + 1], p.rgba[at + 2]]
}

#[test]
fn a_table_s_frame_is_whole_at_its_lower_corners() {
    let (mut s, _) = sample();
    s.set("size 1280x1000").unwrap();
    s.settle();
    let cell = s.find("\"108.90\"").unwrap().rect;
    // From inside the last cell towards its corner: its line is met before the page is.
    let (right, low) = (875.0, cell.y1 + 6.0);
    let line = (0..14)
        .map(|i| seen_at(&mut s, right - f64::from(i), low + 4.0 - f64::from(i)))
        .any(|c| c[0] < 0xf4);
    assert!(line, "{cell:?}");
}

#[test]
fn what_can_t_be_done_in_a_tab_s_menu_is_as_pale_as_in_the_web_app() {
    let (mut s, _) = sample();
    s.click("#tab-options").unwrap();
    s.settle();
    let at = s.find("menu-item \"Move left\"").unwrap().rect;
    let ink = |s: &mut Session| {
        let p = s.picture();
        let w = usize::from(p.width);
        #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss, reason = "a place in a picture")]
        let (x, y) = (at.x0 as usize + 38..at.x0 as usize + 100, at.y0 as usize + 6..at.y1 as usize - 6);
        y.flat_map(|y| x.clone().map(move |x| (y * w + x) * 4))
            .map(|i| p.rgba[i])
            .min()
            .unwrap()
    };
    // The first tab can't go further left: 40% of the ink, on white.
    let pale = ink(&mut s);
    assert!((150..175).contains(&pale), "{pale}");
}

#[test]
fn the_edge_of_a_field_shows_that_it_is_typed_in() {
    let (mut s, _) = sample();
    s.set("size 1280x1000").unwrap();
    s.click("tab \"Skills\"").unwrap();
    s.click("button \"New skill\"").unwrap();
    s.settle();
    let edge = |s: &mut Session, key: &str| {
        let at = s.find(key).unwrap().rect;
        seen_at(s, (at.x0 + at.x1) / 2.0, at.y0)
    };
    s.click("#skill-description").unwrap();
    s.settle();
    let (typed, other) = (edge(&mut s, "#skill-description"), edge(&mut s, "#skill-name"));
    assert!(typed[0] < 0x40, "{typed:?}");
    assert!(other[0] > 0xc0, "{other:?}");
}

#[test]
fn a_long_folder_is_cut_short_where_it_is_shown() {
    let (mut s, stage) = sample();
    let root = format!("/Users/sam/{}", "a-rather-long-folder/".repeat(12));
    let project = |id: &str| json!({ "id": id, "name": id, "root": root, "network": false, "sandbox": false, "addedAt": 1 });
    stage.say(Msg::Reply(Tag::Projects, Ok(json!([project("p1"), project("p2")]))));
    s.settle();
    for size in ["size 1100x720", "size 375x812"] {
        s.set(size).unwrap();
        s.settle();
        let (folder, button) = (s.find("#reveal").unwrap().rect, s.find("#toggle-panel").unwrap().rect);
        assert!(folder.x1 <= button.x0, "{size}: {folder:?} under {button:?}");
    }
    s.set("size 1100x720").unwrap();
    s.settle();
    s.click("#s4").unwrap();
    s.settle();
    for size in ["size 1100x720", "size 375x812"] {
        s.set(size).unwrap();
        s.settle();
        let (folder, room) = (s.find("#first-folder").unwrap().rect, s.find("#session").unwrap().rect);
        assert!(
            folder.x0 >= room.x0 + 16.0 && folder.x1 <= room.x1 - 16.0,
            "{size}: {folder:?} in {room:?}"
        );
    }
}
