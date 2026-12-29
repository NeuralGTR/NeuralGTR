//! The messages and views recorded from the TypeScript code (`web/src/lib/agent/app-fixtures.test.ts`), read by this one.

use ngtr_protocol::{HostCommand, HostEvent, HostView, Item, ServerMessage, Unreadable, parse_message};
use serde::Deserialize;
use serde_json::{Value, json};

fn rows(fixture: &str) -> Vec<Value> {
    // A title cut through an emoji is in the recorded views too; here as this side shows it.
    serde_json::from_str(&fixture.replace(r#"\ud83c""#, r#"\ufffd""#)).unwrap()
}

/// Without nulls: a field that is there but empty and one that isn't mean the same.
fn canonical(value: Value) -> Value {
    match value {
        Value::Object(o) => o
            .into_iter()
            .filter(|(_, v)| !v.is_null())
            .map(|(k, v)| (k, canonical(v)))
            .collect(),
        Value::Array(a) => a.into_iter().map(canonical).collect(),
        other => other,
    }
}

fn assert_same(view: &HostView, recorded: &Value, at: usize) {
    pretty_assertions::assert_eq!(
        canonical(serde_json::to_value(view).unwrap()),
        canonical(recorded.clone()),
        "row {at}"
    );
}

#[test]
fn folds_events_as_the_typescript_client_does() {
    let mut view = HostView::default();
    for (at, row) in rows(include_str!("../../../fixtures/fold.json")).into_iter().enumerate() {
        let event = HostEvent::deserialize(&row["event"]).unwrap();
        assert_eq!(json!(view.apply(event)), row["changed"], "row {at}");
        assert_same(&view, &row["view"], at);
    }
}

#[test]
fn reads_every_message_of_a_real_session_without_losing_a_field() {
    let mut kinds = std::collections::BTreeSet::new();
    for row in rows(include_str!("../../../fixtures/session.json")) {
        let Some(text) = row["host"].as_str() else { continue };
        if let ServerMessage::Event(HostEvent::Changed { items: Some(change), .. }) = parse_message(text).unwrap() {
            for item in &change.items {
                assert!(!matches!(**item, Item::Other(_)), "{item:?}");
                kinds.insert(serde_json::to_value(&**item).unwrap()["kind"].as_str().unwrap().to_owned());
            }
        }
    }
    assert_eq!(
        kinds.into_iter().collect::<Vec<_>>(),
        ["assistant", "checkpoint", "error", "tool", "user"]
    );
}

#[test]
fn writes_every_command_as_the_host_expects_it() {
    for row in rows(include_str!("../../../fixtures/commands.json")) {
        let command = HostCommand::deserialize(&row["cmd"]).unwrap_or_else(|e| panic!("{e}: {row}"));
        pretty_assertions::assert_eq!(serde_json::to_value(command).unwrap(), row["cmd"]);
    }
}

#[test]
fn half_an_emoji_is_a_replacement_character() {
    let hello = |s: &str| match parse_message(&format!(r#"{{"t":"hello","protocol":"{s}"}}"#)).unwrap() {
        ServerMessage::Hello { protocol, .. } => protocol,
        other => panic!("{other:?}"),
    };
    for (json, shown) in [
        (r"a\ud83c", "a\u{fffd}"),
        (r"\udf89 b", "\u{fffd} b"),
        (r"\ud83c\ud83c\udf89", "\u{fffd}🎉"),
        (r"\ud83c\udf89", "🎉"),
        (r"\ud83cé", "\u{fffd}é"),
        // An escaped backslash and the letters after it.
        (r"\\ud83c", r"\ud83c"),
        (r"\\\ud83c\n", "\\\u{fffd}\n"),
        (r"\u0041é", "Aé"),
    ] {
        assert_eq!(hello(json), shown, "{json}");
    }
}

#[test]
fn what_is_new_in_a_newer_host_is_passed_over_but_a_broken_message_is_an_error() {
    assert_eq!(parse_message(r#"{"t":"news","x":1}"#), Ok(ServerMessage::Other));
    let unknown = parse_message(r#"{"t":"event","ev":{"type":"moon.risen","seq":7}}"#);
    assert_eq!(unknown, Ok(ServerMessage::Event(HostEvent::Other { seq: 7 })));
    let failed = parse_message(r#"{"t":"reply","id":3,"ok":false,"error":"No."}"#);
    assert_eq!(
        failed,
        Ok(ServerMessage::Reply {
            id: 3,
            result: Err("No.".to_owned())
        })
    );

    let odd = json!({"kind": "tool", "id": "x", "callId": 5});
    let item = Item::deserialize(&odd).unwrap();
    assert_eq!((&item, item.id()), (&Item::Other(odd), "x"));

    for noise in ["", "(node:1) Warning: x", "[1]", "{}", r#"{"t":1}"#] {
        assert_eq!(parse_message(noise), Err(Unreadable::NotJson), "{noise}");
    }
    for broken in [
        r#"{"t":"event"}"#,
        r#"{"t":"reply","ok":true}"#,
        r#"{"t":"event","ev":{"type":"session.changed","seq":1,"id":"a","change":{"title":5}}}"#,
    ] {
        assert!(matches!(parse_message(broken), Err(Unreadable::Shape(_))), "{broken}");
    }
}

#[test]
fn finds_the_call_that_waits_also_inside_a_subagent() {
    let view: HostView = serde_json::from_value(json!({
        "loaded": true, "seq": 1, "automations": [],
        "running": {"s": {"pending": {"toolId": "inner"}, "queue": []}},
        "sessions": {"s": {"id": "s", "projectId": "p", "title": "", "createdAt": 0, "updatedAt": 0, "todos": [], "mode": "ask", "items": [
            {"kind": "tool", "id": "outer", "callId": "1", "name": "task", "args": {}, "status": "running", "output": "", "sub": [
                {"kind": "tool", "id": "inner", "callId": "2", "name": "run_command", "args": {"command": "ls"}, "status": "waiting", "output": "", "onceOnly": true},
            ]},
        ]}},
    }))
    .unwrap();
    let question = view.question("s").unwrap();
    assert_eq!((question.name.as_str(), question.once_only), ("run_command", true));
    assert!(view.question("other").is_none());

    // The host names the script; what is asked about is the call inside it.
    let call = |id: &str, name: &str, status: &str| json!({"kind": "tool", "id": id, "callId": id, "name": name, "args": {}, "status": status, "output": ""});
    let mut script = call("outer", "run_script", "waiting");
    script["sub"] = json!([call("done", "read_file", "done"), call("inner", "delete_file", "waiting")]);
    let view: HostView = serde_json::from_value(json!({
        "loaded": true, "seq": 1, "automations": [],
        "running": {"s": {"pending": {"toolId": "outer", "ask": "q"}, "queue": []}},
        "sessions": {"s": {"id": "s", "projectId": "p", "title": "", "createdAt": 0, "updatedAt": 0, "todos": [], "mode": "ask", "items": [script]}},
    }))
    .unwrap();
    assert_eq!(view.question("s").unwrap().name, "delete_file");
}

/// One session with a part that isn't what the app writes ends the connection, or leaves the whole list out, at every start. So
/// none may get as far as the host: a copy's are checked in `desktop/src/handover/shapes.ts`, as strictly as here.
#[test]
fn one_wrong_session_makes_the_whole_list_unreadable() {
    let good = json!({
        "id": "s1", "projectId": "p1", "title": "One", "createdAt": 1, "updatedAt": 253_402_300_799_999_i64,
        "items": [], "todos": [], "mode": "ask",
    });
    let loaded = |session: &Value| {
        let event = json!({ "type": "sessions.loaded", "seq": 1, "sessions": [good, session] });
        parse_message(&json!({ "t": "event", "ev": event }).to_string())
    };
    assert!(loaded(&good).is_ok());

    let wrong = [
        ("updatedAt", json!("x")),
        ("updatedAt", json!(1.5)),
        ("updatedAt", json!(1e300)),
        ("updatedAt", Value::Null),
        ("createdAt", json!("1")),
        ("todos", json!([null])),
        ("goal", json!({ "status": "done", "objective": "x", "round": -1 })),
        ("unread", json!("yes")),
        ("cloud", json!({ "repo": "a/b" })),
    ];
    for (field, value) in wrong {
        let mut session = good.clone();
        session[field] = value;
        assert!(matches!(loaded(&session), Err(Unreadable::Shape(_))), "{field}");
    }
    let mut session = good.clone();
    session.as_object_mut().unwrap().remove("updatedAt");
    assert!(matches!(loaded(&session), Err(Unreadable::Shape(_))));

    // An item that can't be read is kept as it came, unless it is nested too deep to be read at all.
    let nested = |levels: usize| (0..levels).fold(json!({}), |inner, _| json!({ "deep": inner }));
    for (item, read) in [(Value::Null, true), (nested(64), true), (nested(200), false)] {
        session = good.clone();
        session["items"] = json!([item]);
        assert_eq!(loaded(&session).err(), (!read).then_some(Unreadable::NotJson));
    }
}
