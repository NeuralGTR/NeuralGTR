//! Session tabs, search and shown paths, against what the web app's give (`sidebar.json`).

use std::sync::Arc;

use ngtr_protocol::Session;
use ngtr_session::{HitField, Tabs, TabsEvent, display_path, search_sessions};
use pretty_assertions::assert_eq;
use serde_json::{Value, json};

fn event(v: &Value) -> TabsEvent {
    let id = || Arc::from(v["id"].as_str().unwrap());
    match v["type"].as_str().unwrap() {
        "open" => TabsEvent::Open(id()),
        "close" => TabsEvent::Close(id()),
        "closeOthers" => TabsEvent::CloseOthers(id()),
        "move" => TabsEvent::Move(id(), v["index"].as_u64().unwrap() as usize),
        "reopen" => TabsEvent::Reopen,
        "next" => TabsEvent::Next,
        "previous" => TabsEvent::Previous,
        "sessions" => TabsEvent::Sessions(
            v["ids"]
                .as_array()
                .unwrap()
                .iter()
                .map(|i| Arc::from(i.as_str().unwrap()))
                .collect(),
        ),
        other => panic!("{other}?"),
    }
}

#[test]
fn the_sidebar_does_what_the_web_apps_does() {
    let rows: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/sidebar.json")).unwrap();
    let mut sessions: Vec<Arc<Session>> = Vec::new();
    for row in &rows {
        match row["what"].as_str().unwrap() {
            "tabs" => {
                let mut tabs = Tabs::default();
                for step in row["steps"].as_array().unwrap() {
                    tabs = tabs.next(event(&step["event"]));
                    let now = json!({ "tabs": tabs.tabs, "active": tabs.active, "closed": tabs.closed });
                    let want = json!({ "tabs": step["tabs"], "active": step["active"], "closed": step["closed"] });
                    assert_eq!(now, want, "{}", step["event"]);
                }
            }
            "sessions" => sessions = serde_json::from_value(row["sessions"].clone()).unwrap(),
            "search" => {
                let hits: Vec<Value> = search_sessions(&sessions, row["query"].as_str().unwrap(), 50)
                    .iter()
                    .map(|h| {
                        let field = match h.field {
                            HitField::Title => "title",
                            HitField::File => "file",
                            HitField::You => "you",
                            HitField::Agent => "agent",
                        };
                        json!({ "id": h.session.id, "field": field, "snippet": h.snippet })
                    })
                    .collect();
                assert_eq!(Value::from(hits), row["hits"], "{}", row["query"]);
            }
            "path" => assert_eq!(display_path(row["in"].as_str().unwrap()), row["out"].as_str().unwrap()),
            other => panic!("{other}?"),
        }
    }
    assert!(rows.len() > 20);
}
