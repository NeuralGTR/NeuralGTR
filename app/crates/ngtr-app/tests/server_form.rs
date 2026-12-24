//! A form of an MCP server: it is shown wherever the user is, and every way out of it is told to the host, as its tool waits.

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

fn open(chats: bool, size: &str) -> (Session, Stage) {
    let chats = chats.then(chats_sample::start);
    let (desk, stage) = sample::desk_with("en", sample::view(), chats);
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

fn told(s: &mut Session, stage: &Stage, data: Value) {
    stage.say(Msg::Notice("mcp:form".into(), data));
    s.settle();
}

fn form(id: &str) -> Value {
    json!({ "id": id, "server": "travel", "message": "Where to?", "fields": [
        { "name": "city", "type": "string", "title": "City", "description": "Any city", "required": true },
        { "name": "nights", "type": "integer", "title": "Nights", "description": "", "required": true, "min": 1, "default": 2 },
        { "name": "class", "type": "string", "title": "Class", "description": "", "required": false, "options": ["a", "b"], "labels": ["First", "Second"] },
        { "name": "pet", "type": "boolean", "title": "With a pet", "description": "", "required": false },
        { "name": "day", "type": "string", "title": "Day", "description": "", "required": false, "format": "date" },
    ] })
}

fn answers(stage: &Stage) -> Vec<Value> {
    let answer = |out: Out| match out {
        Out::Call(tag, "mcp:form-answer", Some(answer)) => {
            assert!(tag == Tag::Done || tag == Tag::ServerForm(answer["id"].as_str().unwrap().into()));
            Some(answer)
        }
        _ => None,
    };
    stage.take().into_iter().filter_map(answer).collect()
}

fn press(s: &mut Session, what: &str) {
    s.click(what).unwrap();
    s.settle();
}

fn replied(s: &mut Session, stage: &Stage, id: &str, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::ServerForm(id.into()), reply));
    s.settle();
}

#[test]
fn what_is_filled_in_goes_to_the_server_once() {
    let (mut s, stage) = open(true, "size 1280x860");
    told(&mut s, &stage, form("f1"));
    assert!(s.look().contains("travel asks") && s.look().contains("Where to?"), "{}", s.look());
    // The keyboard is in the first field.
    s.step("type Oslo").unwrap();
    s.settle();
    s.fill("#server-form-1", "3").unwrap();
    press(&mut s, "#server-form-2");
    press(&mut s, "\"Second\"");
    press(&mut s, "#server-form-3");
    press(&mut s, "#server-form-send");
    let content = json!({ "city": "Oslo", "nights": 3, "class": "b", "pet": true });
    assert_eq!(answers(&stage), [json!({ "id": "f1", "action": "accept", "content": content })]);
    s.click("#server-form-send").ok();
    s.settle();
    assert!(answers(&stage).is_empty(), "it is on its way");
    // The host finds something wrong: the form is there still, with what was typed.
    replied(&mut s, &stage, "f1", Err("Nights must be at most 2.".into()));
    assert!(s.look().contains("Nights must be at most 2."), "{}", s.look());
    assert_eq!(s.find("#server-form-0").unwrap().value.as_deref(), Some("Oslo"));
    s.fill("#server-form-1", "two").unwrap();
    assert!(!s.look().contains("Nights must be at most 2."));
    press(&mut s, "#server-form-send");
    assert_eq!(answers(&stage)[0]["content"]["nights"], "two", "the host says that it is no number");
    replied(&mut s, &stage, "f1", Ok(json!(true)));
    assert!(s.find("#server-form").is_err());
}

#[test]
fn every_way_out_is_an_answer() {
    let (mut s, stage) = open(false, "size 1280x860");
    told(&mut s, &stage, form("f1"));
    press(&mut s, "#server-form-decline");
    assert_eq!(answers(&stage), [json!({ "id": "f1", "action": "decline" })]);
    replied(&mut s, &stage, "f1", Ok(json!(true)));
    told(&mut s, &stage, form("f2"));
    s.step("key Escape").unwrap();
    s.settle();
    assert_eq!(answers(&stage), [json!({ "id": "f2", "action": "cancel" })]);
    replied(&mut s, &stage, "f2", Ok(json!(true)));
    // One that nobody can show would keep its tool waiting.
    told(&mut s, &stage, json!({ "id": "f3", "server": "travel", "fields": "none" }));
    assert_eq!(answers(&stage), [json!({ "id": "f3", "action": "decline" })]);
    assert!(s.find("#server-form").is_err());
}

#[test]
fn forms_wait_for_each_other_and_go_when_they_are_over() {
    let (mut s, stage) = open(true, "size 1280x860");
    told(&mut s, &stage, form("f1"));
    s.fill("#server-form-0", "Oslo").unwrap();
    for id in ["f2", "f3"] {
        told(&mut s, &stage, form(id));
    }
    assert_eq!(
        s.find("#server-form-0").unwrap().value.as_deref(),
        Some("Oslo"),
        "what is typed stays"
    );
    // Answered in another window, or its tool was stopped.
    told(&mut s, &stage, json!({ "id": "f2", "closed": true }));
    told(&mut s, &stage, json!({ "id": "f1", "closed": true }));
    assert_eq!(s.find("#server-form-0").unwrap().value.as_deref(), Some(""));
    press(&mut s, "#server-form-decline");
    assert_eq!(answers(&stage)[0]["id"], "f3");
    // Told that it is closed before the answer's own answer.
    told(&mut s, &stage, json!({ "id": "f3", "closed": true }));
    replied(&mut s, &stage, "f3", Ok(json!(true)));
    assert!(s.find("#server-form").is_err());
}

#[test]
fn it_can_be_read_and_used_everywhere() {
    for chats in [true, false] {
        let (mut s, stage) = open(chats, "size 1280x860");
        told(&mut s, &stage, form("f1"));
        let wrong = s.audit_everywhere();
        assert!(wrong.is_empty(), "chats {chats}: {wrong:#?}");
    }
}
