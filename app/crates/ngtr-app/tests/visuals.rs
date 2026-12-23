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
    let all: String = (0..8).chain(9..13).map(fence).collect();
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

#[test]
fn a_quiz_is_answered_question_by_question_and_scored() {
    let (mut s, _stage) = open(view(&fence(9), false));
    assert!(s.look().contains("1 / 2") && !s.look().contains("Three fours"), "{}", s.look());
    assert!(s.find("#quiz-next").unwrap().disabled, "nothing is picked");
    s.click("#option-0").unwrap();
    // One answer: another takes its place.
    s.click("#option-2").unwrap();
    assert_eq!(s.find("#option-0").unwrap().checked, Some(false));
    s.click("#quiz-next").unwrap();
    assert!(s.look().contains("Not quite. Three fours."), "{}", s.look());
    assert!(s.look().contains("0 correct so far"));
    s.click("#quiz-next").unwrap();
    assert!(s.look().contains("Select all that apply."));
    // Several answers: only all of them, and no other, are right.
    s.click("#option-0").unwrap();
    s.click("#option-2").unwrap();
    s.click("#quiz-next").unwrap();
    assert!(s.look().contains("Correct."), "{}", s.look());
    s.click("#quiz-next").unwrap();
    let look = s.look();
    assert!(
        look.contains("1 of 2 correct (50%)") && look.contains("Your answer: 34 · Correct: 12"),
        "{look}"
    );
    s.click("button \"Try again\"").unwrap();
    assert!(s.look().contains("1 / 2") && s.find("#quiz-next").unwrap().disabled);
}

#[test]
fn cards_are_turned_and_the_ones_not_known_come_again() {
    let (mut s, _stage) = open(view(&fence(10), false));
    assert!(s.look().contains("France") && !s.look().contains("Paris"));
    assert!(s.find("#card-back").unwrap().disabled);
    for known in [true, false, true] {
        s.click("#card").unwrap();
        s.click(if known { "button \"Got it\"" } else { "button \"Still learning\"" })
            .unwrap();
    }
    assert!(s.look().contains("2 of 3 known"), "{}", s.look());
    s.click("#cards-rest").unwrap();
    let look = s.look();
    assert!(look.contains("Peru") && look.contains("1 / 1"), "{look}");
    s.click("#card-show").unwrap();
    s.click("button \"Got it\"").unwrap();
    assert!(s.look().contains("3 of 3 known") && s.find("#cards-rest").is_err());
    s.click("button \"Start over\"").unwrap();
    assert!(s.look().contains("1 / 3") && s.look().contains("France"));
    // Shuffled, each card is still there once.
    s.click("button \"Shuffle\"").unwrap();
    let mut seen = Vec::new();
    for _ in 0..3 {
        seen.push(["France", "Peru", "Kenya"].into_iter().find(|c| s.look().contains(c)).unwrap());
        s.click("#card").unwrap();
        s.click("button \"Got it\"").unwrap();
    }
    seen.sort_unstable();
    assert_eq!(seen, ["France", "Kenya", "Peru"]);
}

#[test]
fn a_question_written_as_a_quiz_of_one_is_a_question() {
    let (mut s, _stage) = open(view(&fence(11), false));
    let look = s.look();
    assert!(
        look.contains("group \"Which way?\"") && look.contains("Left") && s.find("#quiz-next").is_err(),
        "{look}"
    );
    let (mut s, _stage) = open(view(&fence(12), false));
    assert!(s.look().contains("The quiz is not valid JSON."));
}

#[test]
fn a_quiz_in_lettered_text_hides_its_answers_until_it_is_one() {
    let written = |at: usize| recorded()[at]["ask"]["source"].as_str().unwrap().to_owned();
    let quiz = written(13);
    let half = &quiz[..quiz.find("**2.").unwrap()];
    let (mut s, stage) = open(view(half, true));
    let look = s.look();
    assert!(
        look.contains("Here you go.") && look.contains("Writing quiz…") && !look.contains("Answer: B"),
        "{look}"
    );
    assert_eq!(asked(&stage), 0);
    let (mut s, _stage) = open(view(&quiz, false));
    let look = s.look();
    assert!(
        look.contains("Here you go.") && look.contains("What is 3 x 4?") && look.contains("Tell me how it went."),
        "{look}"
    );
    assert!(look.contains("1 / 2") && !look.contains("Answer: B"), "{look}");
    let (mut s, _stage) = open(view(&written(14), false));
    assert!(s.look().contains("1 / 3") && !s.look().contains("Paris"), "{}", s.look());
    // Two lists with letters are only that.
    let (mut s, _stage) = open(view(&written(18), false));
    assert!(s.look().contains("cheap") && s.look().contains("dear"), "{}", s.look());
    // One question alone is an example, which the host isn't asked about.
    let (mut s, stage) = open(view("Which?\nA) 1\nB) 2\nAnswer: A", false));
    assert!(s.look().contains("Answer: A"));
    assert_eq!(asked(&stage), 0);
}

fn svg(body: &str) -> String {
    format!("Here:\n\n```svg\n{body}\n```\n")
}

#[test]
fn an_illustration_is_drawn_once_it_is_whole_and_can_be_saved() {
    let drawing = "<svg viewBox=\"0 0 40 20\"><circle cx=\"20\" cy=\"10\" r=\"8\" fill=\"currentColor\"/></svg>";
    let (mut s, stage) = open(view(&svg(drawing).replace("</svg>\n```\n", ""), true));
    assert!(s.look().contains("Drawing illustration…"), "{}", s.look());
    assert!(!s.look().contains("viewBox"), "half a drawing isn't shown as code");
    let (mut s, stage2) = open(view(&svg(drawing), false));
    s.settle();
    let shown = s.find("image \"Illustration\"").unwrap().rect;
    assert!(
        shown.width() > 200.0 && (shown.width() / shown.height() - 2.0).abs() < 0.05,
        "it takes the room: {shown:?}"
    );
    assert_eq!(asked(&stage) + asked(&stage2), 0, "the host has no part in it");
    assert!(!s.look().contains("viewBox"));
    s.click("button \"Code\"").unwrap();
    assert!(s.look().contains("viewBox"));
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    // The same without the name of its language.
    let (mut s, _stage) = open(view(&svg(drawing).replace("```svg", "```xml"), false));
    s.settle();
    s.find("image \"Illustration\"").unwrap();
}

#[test]
fn an_illustration_keeps_its_own_size_and_a_broken_one_says_why_with_its_code() {
    let (mut s, _stage) = open(view(
        &svg("<svg width='48' height='24'><rect width='48' height='24'/></svg>"),
        false,
    ));
    s.settle();
    let shown = s.find("image \"Illustration\"").unwrap().rect;
    assert!((shown.width() - 48.0).abs() < 34.0, "{shown:?}");
    let (mut s, _stage) = open(view(&svg("<svg viewBox='0 0 4 4'><rect</svg>"), false));
    s.settle();
    let look = s.look();
    assert!(look.contains("Diagram error: ") && look.contains("<rect"), "{look}");
}

#[test]
fn a_formula_on_its_own_line_is_drawn_at_the_size_of_the_text() {
    let tex = |at: usize| recorded()[at]["ask"]["source"].as_str().unwrap().to_owned();
    let reply = format!("So:\n\n$$\n{}\n$$\n\n\\({}\\)\n", tex(15), tex(16));
    let (mut s, stage) = open(view(&reply, false));
    s.settle();
    assert_eq!(asked(&stage), 2);
    let size = |s: &mut Session, at: usize| s.find(&format!("image \"{}\"", tex(at))).unwrap().rect;
    let of = |at: usize, what: &str| recorded()[at]["value"]["formula"][what].as_f64().unwrap();
    let block = size(&mut s, 15);
    let line = size(&mut s, 16);
    let em = block.width() / of(15, "width");
    assert!(em > 17.0 && em < 21.0, "letters a little larger than the text's: {em}");
    assert!((line.height() - of(16, "height") * em).abs() < 1.5, "{line:?}");
    assert!(block.x0 > line.x0 + 20.0, "one is in the middle, the other where a line starts");
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.set("text 1.5").unwrap();
    assert!(
        (size(&mut s, 15).width() / block.width() - 1.5).abs() < 0.02,
        "it grows with the text"
    );
    // One that is wrong stays as it was written, and says why.
    let (mut s, _stage) = open(view(&format!("$$\n{}\n$$\n", tex(17)), false));
    s.settle();
    s.step(&format!("hover label \"{}\"", tex(17))).unwrap();
    s.wait(1.0);
    assert!(s.look().contains("Missing close brace"), "{}", s.look());
}

#[test]
fn half_a_formula_isnt_read_yet() {
    let (mut s, stage) = open(view("So:\n\n$$\n\\frac{a", true));
    s.settle();
    assert_eq!(asked(&stage), 0);
}
