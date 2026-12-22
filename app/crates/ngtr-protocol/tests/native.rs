//! The questions of the app's own host, as `desktop/src/app-host/native.test.ts` recorded them, with the answers it takes.

use ngtr_protocol::{Answer, Ask, Bytes, ClientMessage, Picture, Secret, ServerMessage, parse_message};
use pretty_assertions::assert_eq;
use serde_json::{Value, json};

/// What this side answers, for the example the TypeScript test accepts.
fn answer(ask: &Ask, recorded: &Value) -> Answer {
    let text = |k: &str| recorded[k].as_str().unwrap().to_owned();
    match ask {
        Ask::Facts {} => Answer::Facts {
            screens: serde_json::from_value(recorded["screens"].clone()).unwrap(),
            recording: true,
            accessibility: false,
            bundle: Some(text("bundle")),
        },
        Ask::Message(m) => {
            assert_eq!((m.default, m.cancel), (1, Some(1)));
            Answer::Message {
                button: Some(0),
                checked: true,
            }
        }
        Ask::OpenDialog(o) => {
            assert!(o.folders && !o.many);
            Answer::Paths {
                paths: vec!["/work/site".to_owned()],
            }
        }
        Ask::SaveDialog { .. } => Answer::Path { path: None },
        Ask::ReadClipboard {} | Ask::Unseal { .. } => Answer::Text {
            text: Secret(text("text")),
        },
        Ask::Notify { .. } => Answer::Clicked { clicked: true },
        Ask::KeychainAvailable {} => Answer::Available { available: true },
        Ask::Seal { text } => {
            assert_eq!(text.0, "secret");
            assert!(!format!("{ask:?}").contains("secret"));
            Answer::Sealed {
                sealed: "c2VhbGVk".to_owned(),
            }
        }
        Ask::ResolveProxy { .. } => Answer::Proxy { proxy: text("proxy") },
        Ask::Pictures { .. } => Answer::Pictures {
            pictures: vec![Picture {
                id: 42,
                name: "Notes".to_owned(),
                width: 640,
                height: 400,
                jpeg: "/9j/".to_owned(),
            }],
        },
        Ask::FitPicture { data, side } => {
            assert_eq!((data.base64.as_str(), *side), ("iVBORw==", 1024));
            Answer::Jpeg {
                jpeg: Bytes { base64: "/9g=".to_owned() },
            }
        }
        Ask::DrawPdf { data, pages, side } => {
            assert_eq!((data.base64.as_str(), *pages, *side), ("JVBERg==", 20, 1600));
            Answer::Jpegs {
                jpegs: vec![Bytes { base64: "/9g=".to_owned() }],
            }
        }
        Ask::Overlay { screen, .. } => {
            assert!(screen.is_some());
            Answer::Windows { windows: vec![77] }
        }
        Ask::ShowWindow { .. }
        | Ask::Quit { .. }
        | Ask::OpenUrl { .. }
        | Ask::OpenPath { .. }
        | Ask::Reveal { .. }
        | Ask::WriteClipboard { .. }
        | Ask::Beep {}
        | Ask::KeepAwake { .. }
        | Ask::LetSleep { .. }
        | Ask::Pointer { .. }
        | Ask::StopKey { .. }
        | Ask::AskAccessibility {} => Answer::Done,
    }
}

#[test]
fn reads_every_question_and_answers_as_the_host_takes_it() {
    let rows: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/native.json")).unwrap();
    assert_eq!(rows.len(), 26);
    for row in rows {
        let ServerMessage::Ask { id, what, arg } = parse_message(&row["ask"].to_string()).unwrap() else {
            panic!("{row}")
        };
        let ask = Ask::read(&what, arg).unwrap_or_else(|| panic!("{what} can't be read"));
        let said = ClientMessage::Answer {
            id,
            ok: true,
            value: Some(answer(&ask, &row["answer"]["value"])),
            error: None,
        };
        // Numbers are the same whether or not they are written with a point.
        assert_eq!(
            numbers(serde_json::to_value(said).unwrap()),
            numbers(row["answer"].clone()),
            "{what}"
        );
    }
}

fn numbers(v: Value) -> Value {
    match v {
        Value::Number(n) => json!(n.as_f64()),
        Value::Array(a) => a.into_iter().map(numbers).collect(),
        Value::Object(o) => o.into_iter().map(|(k, v)| (k, numbers(v))).collect(),
        other => other,
    }
}

#[test]
fn a_question_it_does_not_know_is_not_one() {
    assert_eq!(Ask::read("camera.open", json!({})), None);
    assert_eq!(Ask::read("dialog.message", json!({"message": "Run?"})), None);
}
