//! Against what the web app's own code answered (`web/src/lib/agent/app-fixtures.test.ts`).

use ngtr_text::paths::{Named, at, complete, offered};
use serde_json::{Value, json};

fn recorded() -> Value {
    serde_json::from_str(include_str!("../../../fixtures/paths.json")).unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}

#[test]
fn a_word_is_found_and_completed_as_the_web_app_does() {
    for case in list(&recorded()["words"]) {
        let (before, after) = (case["before"].as_str().unwrap(), case["after"].as_str().unwrap());
        let found = at(before);
        let start = found.as_ref().map(|(i, _)| &before[..*i]);
        assert_eq!(
            json!({ "until": start, "query": found.as_ref().map(|f| &f.1) }),
            case["at"],
            "{before:?}"
        );
        let Some((start, _)) = found else { continue };
        for done in list(&case["completed"]) {
            let (text, caret) = complete(before, after, start, done["name"].as_str().unwrap());
            assert_eq!(
                (text.as_str(), &text[..caret]),
                (done["text"].as_str().unwrap(), done["until"].as_str().unwrap())
            );
        }
    }
}

#[test]
fn the_menu_offers_the_same_in_the_same_order() {
    let recorded = recorded();
    let files: Vec<String> = serde_json::from_value(recorded["files"].clone()).unwrap();
    let references: Vec<(String, String)> = list(&recorded["references"])
        .iter()
        .map(|r| (r["name"].as_str().unwrap().into(), r["source"].as_str().unwrap().into()))
        .collect();
    for case in list(&recorded["offered"]) {
        let query = case["query"].as_str().unwrap();
        let rows: Vec<Value> = offered(query, &files, &references)
            .into_iter()
            .map(|n| match n {
                Named::Reference { name, source } => json!({ "kind": "reference", "name": name, "source": source }),
                Named::Folder(path) => json!({ "kind": "folder", "path": path }),
                Named::File(path) => json!({ "kind": "file", "path": path }),
            })
            .collect();
        assert_eq!(&Value::from(rows), &case["rows"], "{query:?}");
    }
}
