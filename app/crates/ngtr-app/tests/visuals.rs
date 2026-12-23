//! Charts, questions and tables in a reply, with what the host really gives for them (`fixtures/visuals.json`, recorded by
//! `desktop/src/app-host/visuals.test.ts`).

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag};
use ngtr_protocol::HostView;
use serde_json::{Value, json};

fn recorded() -> Vec<Value> {
    serde_json::from_str(include_str!("../../../fixtures/visuals.json")).unwrap()
}

/// The fence a model wrote for the recorded ask at this place.
fn fence(at: usize) -> String {
    let ask = &recorded()[at]["ask"];
    format!("```{}\n{}\n```\n\n", ask["kind"].as_str().unwrap(), ask["source"].as_str().unwrap())
}

fn view(text: &str, streaming: bool) -> Value {
    let mut view = sample::view();
    let mut item = json!({ "kind": "assistant", "id": "a1", "text": text, "calls": [], "at": 1 });
    if streaming {
        item["streaming"] = json!(true);
    }
    view["sessions"]["s2"]["items"] = json!([item]);
    view["running"] = json!({});
    view
}

fn open(view: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", view, None);
    *stage.visuals.lock().unwrap() = recorded();
    let mut s = everglass::test(desk);
    s.set("size 1100x2400").unwrap();
    s.settle();
    s.click("list-item \"Update the packages\"").unwrap();
    s.wait(0.5);
    (s, stage)
}

fn asked(stage: &Stage) -> usize {
    let said = |o: &Out| matches!(o, Out::Call(Tag::Visual(_), "app:visual", _));
    stage.take().iter().filter(|o| said(o)).count()
}

#[test]
fn a_chart_is_asked_for_once_it_is_whole_and_only_once() {
    let whole = fence(0);
    let half = whole.trim_end().trim_end_matches('`');
    let (mut s, stage) = open(view(half, true));
    assert_eq!(asked(&stage), 0);
    assert!(s.look().contains("Drawing chart"), "{}", s.look());
    for text in [whole.clone(), format!("{whole} And more words.")] {
        let v = serde_json::from_value::<HostView>(view(&text, true)).unwrap();
        stage.say(Msg::View(std::sync::Arc::new(v)));
        s.settle();
    }
    assert_eq!(asked(&stage), 1);
    let seen = s.look();
    assert!(seen.contains("Revenue") && !seen.contains("Drawing chart"), "{seen}");
}

#[test]
fn a_chart_says_its_numbers_and_turns_into_a_table() {
    let (mut s, _stage) = open(view(&fence(0), false));
    let seen = s.look();
    assert!(seen.contains("2024, EU 5.3 $B, US 4.9 $B"), "{seen}");
    s.click("button \"Table\"").unwrap();
    let seen = s.look();
    assert!(seen.contains("7.7 $B") && !seen.contains("2024, EU"), "{seen}");
    assert!(s.find("button \"Download SVG\"").is_err(), "a table is no picture");
    s.click("button \"Table\"").unwrap();
    s.find("button \"Download SVG\"").unwrap();
}

#[test]
fn a_chart_that_cant_be_drawn_says_why_and_shows_what_was_written() {
    let (mut s, _stage) = open(view(&fence(5), false));
    let seen = s.look();
    assert!(seen.contains("not valid JSON") && seen.contains("type"), "{seen}");
}

#[test]
fn every_kind_is_drawn_without_a_flaw() {
    let all: String = (0..8).map(fence).collect();
    let (mut s, _stage) = open(view(&all, false));
    for set in ["dark on", "text 1.5", "size 375x2400"] {
        s.set(set).unwrap();
        s.wait(0.4);
        let flaws = s.audit();
        assert!(flaws.is_empty(), "{set}: {flaws:?}");
    }
}

#[test]
fn a_long_table_is_filtered_and_drawn_by_a_column_of_numbers() {
    let ask = &recorded()[8]["ask"];
    let line = |r: &Value| {
        let cells: Vec<_> = r.as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
        format!("| {} |\n", cells.join(" | "))
    };
    let rows: String = ask["rows"].as_array().unwrap().iter().map(line).collect();
    let table = format!("{}| --- | --- | --- |\n{rows}", line(&ask["head"]));
    let (mut s, stage) = open(view(&table, false));
    s.fill("#filter-rows", "day 1").unwrap();
    s.settle();
    let seen = s.look();
    assert!(
        seen.contains("2 of 10 rows") && seen.contains("Day 10") && !seen.contains("Day 2"),
        "{seen}"
    );
    stage.take();
    s.click("button \"Chart\"").unwrap();
    assert_eq!(asked(&stage), 1);
    let seen = s.look();
    assert!(
        seen.contains("Day 1, Sold 7") && seen.contains("Day 9, Sold"),
        "the whole table is drawn: {seen}"
    );
    s.find("tab \"Price\"").unwrap();
    s.click("button \"Chart\"").unwrap();
    assert!(!s.look().contains("Day 1, Sold 7"));
}

#[test]
fn a_question_in_a_session_is_only_a_record() {
    let (mut s, stage) = open(view(&fence(6), false));
    let seen = s.look();
    assert!(
        seen.contains("Which one next?") && seen.contains("The guide and the README"),
        "{seen}"
    );
    assert!(!seen.contains("Something else"));
    stage.take();
    let _ = s.click("button \"Tests\"");
    assert!(stage.take().is_empty());
}
