//! The client's protocol part against conversations recorded from the TypeScript client and the real host
//! (`web/src/lib/agent/app-fixtures.test.ts`): the same messages sent, and the same view after each one received.

use ngtr_client::{Core, LinkError, Step};
use ngtr_protocol::{ClientMessage, HostCommand, HostView, ServerMessage, parse_message};
use serde::Deserialize;
use serde_json::{Value, json};

fn rows(fixture: &str) -> Vec<Value> {
    serde_json::from_str(&fixture.replace(r#"\ud83c""#, r#"\ufffd""#)).unwrap()
}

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

fn replay(fixture: &str) -> Core {
    let mut core = Core::default();
    core.connected(false);
    // The TypeScript client subscribes without waiting for the hello, this one after it: the order of those two differs.
    let mut sent = Vec::new();
    for (at, row) in rows(fixture).into_iter().enumerate() {
        if let Some(text) = row["host"].as_str() {
            if let Step::Send(message) = core.receive(parse_message(text).unwrap()).unwrap() {
                sent.push(message);
            }
        } else if row["client"].is_object() {
            let recorded = &row["client"];
            if recorded["t"] == "command" {
                sent.push(core.command(HostCommand::deserialize(&recorded["cmd"]).unwrap()).1);
            }
            pretty_assertions::assert_eq!(&serde_json::to_value(sent.remove(0)).unwrap(), recorded, "row {at}");
        } else {
            let view = serde_json::to_value(&**core.view()).unwrap();
            pretty_assertions::assert_eq!(canonical(view), canonical(row["view"].clone()), "row {at}");
        }
        if row["dropped"] == true {
            core.disconnected();
            core.connected(false);
        }
    }
    assert!(sent.is_empty());
    core
}

#[test]
fn a_whole_session_gives_the_same_view_after_every_message() {
    replay(include_str!("../../../fixtures/session.json"));
}

#[test]
fn a_client_that_comes_back_gets_what_it_missed() {
    let core = replay(include_str!("../../../fixtures/reconnect.json"));
    assert!(core.view().seq > 3);
}

fn hello(instance: Option<&str>) -> ServerMessage {
    ServerMessage::Hello {
        protocol: "agent-protocol/v1".to_owned(),
        instance: instance.map(str::to_owned),
    }
}

fn session(id: &str, title: &str) -> Value {
    json!({"id": id, "projectId": "p", "title": title, "createdAt": 0, "updatedAt": 0, "items": [], "todos": [], "mode": "ask"})
}

fn put(seq: u64, id: &str, title: &str) -> ServerMessage {
    parse_message(&json!({"t": "event", "ev": {"type": "session.put", "seq": seq, "session": session(id, title)}}).to_string()).unwrap()
}

fn since(step: Step) -> (u64, u64) {
    match step {
        Step::Send(ClientMessage::Subscribe { id, since }) => (id, since),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_host_that_started_again_is_asked_for_everything() {
    let snapshot = |seq: u64, title: &str| {
        let view: HostView = serde_json::from_value(
            json!({"loaded": false, "seq": seq, "running": {}, "automations": [], "sessions": {"a": session("a", title)}}),
        )
        .unwrap();
        json!({"snapshot": view})
    };
    // Which host the second connection reaches, and from where it is asked to go on.
    for (fresh, instance, from) in [(false, "one", 9), (false, "two", 0), (true, "one", 0)] {
        let mut core = Core::default();
        core.connected(false);
        let (id, _) = since(core.receive(hello(Some("one"))).unwrap());
        assert_eq!(
            core.receive(ServerMessage::Reply {
                id,
                result: Ok(snapshot(9, "first"))
            }),
            Ok(Step::CaughtUp)
        );
        assert!(core.view().loaded);

        core.disconnected();
        core.connected(fresh);
        let (id, asked) = since(core.receive(hello(Some(instance))).unwrap());
        assert_eq!(asked, from);
        // Its numbers may be lower than the old one's, and what comes during the catch-up goes on top.
        assert_eq!(core.receive(put(3, "a", "newer")), Ok(Step::Nothing));
        assert_eq!(core.receive(put(2, "a", "already in it")), Ok(Step::Nothing));
        assert_eq!(
            core.receive(ServerMessage::Reply {
                id,
                result: Ok(snapshot(2, "second"))
            }),
            Ok(Step::CaughtUp)
        );
        assert_eq!((core.view().seq, core.view().sessions["a"].title.as_str()), (3, "newer"));
    }
}

#[test]
fn says_what_is_wrong_with_a_host() {
    let mut core = Core::default();
    core.connected(true);
    let other = ServerMessage::Hello {
        protocol: "agent-protocol/v2".to_owned(),
        instance: None,
    };
    assert_eq!(
        core.receive(other),
        Err(LinkError::WrongProtocol {
            host: "agent-protocol/v2".to_owned()
        })
    );

    core.connected(true);
    let (id, _) = since(core.receive(hello(None)).unwrap());
    let refused = ServerMessage::Reply {
        id,
        result: Err("disk".to_owned()),
    };
    assert_eq!(core.receive(refused), Err(LinkError::NotCaughtUp("disk".to_owned())));

    core.connected(true);
    let (id, _) = since(core.receive(hello(None)).unwrap());
    assert!(matches!(
        core.receive(ServerMessage::Reply {
            id,
            result: Ok(json!({"moon": 1}))
        }),
        Err(LinkError::Unreadable(_))
    ));
}
