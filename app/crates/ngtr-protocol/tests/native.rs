//! The questions of the app's own host, as `desktop/src/app-host/native.test.ts` recorded them, with the answers it takes.

use ngtr_protocol::{Answer, Ask, Bytes, ClientMessage, Login, Place, Secret, ServerMessage, parse_message};
use pretty_assertions::assert_eq;
use serde_json::{Value, json};

/// What this side answers, for the example the TypeScript test accepts.
fn answer(ask: &Ask, recorded: &Value) -> Answer {
    let text = |k: &str| recorded[k].as_str().unwrap().to_owned();
    match ask {
        Ask::Message(m) => {
            assert_eq!((m.default, m.cancel), (1, Some(1)));
            Answer::Message {
                button: Some(0),
                checked: true,
            }
        }
        Ask::SignIn(s) => {
            assert_eq!((&*s.name, &*s.password), ("Name", "Password"));
            let given = Some(Login {
                name: Secret("ada".to_owned()),
                password: Secret("engine-1843".to_owned()),
            });
            let answer = Answer::SignIn { given };
            assert!(!format!("{answer:?}").contains("engine-1843"));
            answer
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
        Ask::FindPlace {} => Answer::Place {
            place: Some(Place {
                latitude: 52.5,
                longitude: 13.4,
            }),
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
        Ask::ShowWindow { .. }
        | Ask::Quit { .. }
        | Ask::OpenUrl { .. }
        | Ask::OpenPath { .. }
        | Ask::Reveal { .. }
        | Ask::WriteClipboard { .. }
        | Ask::Beep {}
        | Ask::KeepAwake { .. }
        | Ask::LetSleep { .. } => Answer::Done,
    }
}

#[test]
fn reads_every_question_and_answers_as_the_host_takes_it() {
    let rows: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/native.json")).unwrap();
    assert_eq!(rows.len(), 22);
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

#[test]
fn a_project_that_does_not_say_whether_commands_may_use_the_network_is_read_with_it_off() {
    let project: ngtr_protocol::Project =
        serde_json::from_value(json!({ "id": "p", "name": "shop", "root": "/shop", "addedAt": 1 })).unwrap();
    assert!(!project.network);
}
