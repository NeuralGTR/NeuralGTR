//! Mermaid diagrams (docs/product/desktop-core.md#diagrams): what the window tells the page that draws them, and what it
//! takes from it. It reads AVIF pictures too. The page itself is `desktop/src/app-host/diagrams.ts`.

use base64::Engine;
use everglass::agent::Session;
use everglass::{WebAsk, WebDo, WebEvent};
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, PaneAsk, Tag};
use ngtr_protocol::Answer;
use serde_json::{Value, json};

const CHART: &str = "flowchart LR\n  A --> B";
const OTHER: &str = "stateDiagram-v2\n  [*] --> Here";

fn open(sources: &[&str], streaming: bool) -> (Session, Stage) {
    let mut view = sample::view();
    let fences: Vec<String> = sources.iter().map(|s| format!("```mermaid\n{s}\n```")).collect();
    let mut text = fences.join("\n\n");
    let mut item = json!({ "kind": "assistant", "id": "a1", "calls": [], "at": 1 });
    if streaming {
        text.truncate(text.len() - 3);
        item["streaming"] = json!(true);
    }
    item["text"] = json!(text);
    view["sessions"]["s2"]["items"] = json!([item]);
    view["running"] = json!({});
    let (desk, stage) = sample::desk_with("en", view, None);
    let page = json!({ "kind": "drawer", "page": "<p>the page</p>", "parts": ["one", "two"] });
    *stage.visuals.lock().unwrap() = vec![json!({ "ask": { "kind": "drawer" }, "value": page })];
    let mut s = everglass::test(desk);
    s.set("size 1100x1400").unwrap();
    s.settle();
    s.click("list-item \"Update the packages\"").unwrap();
    s.wait(0.5);
    s.settle();
    (s, stage)
}

fn says_from(s: &mut Session, page: &str, from: &str, what: &Value) {
    let event = WebEvent::Message {
        from: from.into(),
        text: what.to_string(),
    };
    s.page(page, event).unwrap();
    s.settle();
}

fn says(s: &mut Session, page: &str, what: &Value) {
    says_from(s, page, "about:blank", what);
}

/// What the page was told, as it reads it.
fn told(s: &Session) -> Vec<Value> {
    let said = |d: &WebDo| match d {
        WebDo::Say(t) => serde_json::from_str(t).ok(),
        _ => None,
    };
    s.pages().iter().filter_map(said).collect()
}

fn begin(s: &mut Session, page: &str) {
    says(s, page, &json!({ "ready": true }));
    says(s, page, &json!({ "loaded": true }));
}

fn picture(s: &mut Session) -> Value {
    let png = base64::engine::general_purpose::STANDARD.encode(s.png());
    json!({ "width": 200, "svg": "<svg/>", "png": png })
}

#[test]
fn a_diagram_is_drawn_by_the_page_and_then_the_page_goes() {
    let (mut s, stage) = open(&[CHART, OTHER, CHART], false);
    begin(&mut s, "#diagrams-0");
    let all = told(&s);
    assert_eq!(
        all[..3],
        [json!({ "part": "one" }), json!({ "part": "two" }), json!({ "load": true })]
    );
    assert_eq!(all[3]["text"], CHART);
    assert_eq!(all.len(), 4, "one at a time");
    assert!(s.look().contains("Drawing diagram…"));
    let sheet = picture(&mut s);
    says(&mut s, "#diagrams-0", &json!({ "id": all[3]["id"], "light": sheet, "dark": sheet }));
    let next = told(&s).pop().unwrap();
    assert_eq!(next["text"], OTHER);
    says(&mut s, "#diagrams-0", &json!({ "id": next["id"], "light": sheet, "dark": sheet }));
    assert_eq!(told(&s).len(), 5, "the same one is drawn once");
    let look = s.look();
    assert_eq!(look.matches("image \"Diagram\"").count(), 3, "{look}");
    assert!(
        look.contains("diagram · flowchart") && look.contains("diagram · stateDiagram\""),
        "{look}"
    );
    assert!(s.find("#diagrams-0").is_err(), "nothing is left to draw");
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    let pages = stage
        .take()
        .into_iter()
        .filter(|o| matches!(o, Out::Call(Tag::Visual(k), ..) if k == "drawer"))
        .count();
    assert_eq!(pages, 1);
}

#[test]
fn the_page_may_go_nowhere_and_only_it_is_heard() {
    let (mut s, _stage) = open(&[CHART], false);
    for ask in ["https://example.com/", "http://127.0.0.1:3000/", "file:///etc/hosts"] {
        assert!(!s.page_asks("#diagrams-0", WebAsk::Go(ask.into())).unwrap(), "{ask}");
    }
    for from in ["https://example.com/", "data:text/html,x", ""] {
        says_from(&mut s, "#diagrams-0", from, &json!({ "ready": true }));
    }
    assert!(told(&s).is_empty());
    begin(&mut s, "#diagrams-0");
    let sent = told(&s).len();
    // An answer to something else, one that can't be read, and pictures that aren't.
    for odd in [
        json!({ "id": 999, "error": "no" }),
        json!("?"),
        json!({ "loaded": true }),
        json!([1]),
    ] {
        says(&mut s, "#diagrams-0", &odd);
    }
    assert_eq!(told(&s).len(), sent);
    assert!(s.look().contains("Drawing diagram…"));
    let bad = json!({ "width": 1, "svg": "", "png": "AAEC" });
    let id = told(&s).pop().unwrap()["id"].clone();
    says(&mut s, "#diagrams-0", &json!({ "id": id, "light": bad, "dark": bad }));
    assert!(s.look().contains("Diagram error:"));
}

#[test]
fn a_broken_diagram_shows_its_source_and_why() {
    let (mut s, _stage) = open(&[CHART], false);
    begin(&mut s, "#diagrams-0");
    let id = told(&s).pop().unwrap()["id"].clone();
    says(&mut s, "#diagrams-0", &json!({ "id": id, "error": "Parse error on line 2:\n--^" }));
    let look = s.look();
    assert!(look.contains("Diagram error: Parse error on line 2:\""), "{look}");
    assert!(look.contains("A --> B"), "{look}");
}

#[test]
fn without_web_pages_the_source_is_shown_with_a_note() {
    let (mut s, _stage) = open(&[CHART, OTHER], false);
    s.page("#diagrams-0", WebEvent::Failed("none here".into())).unwrap();
    s.settle();
    let look = s.look();
    assert_eq!(look.matches("Diagrams can't be drawn on this computer.").count(), 2, "{look}");
    assert!(look.contains("A --> B") && look.contains("[*] --> Here"), "{look}");
    assert!(s.find("#diagrams-0").is_err());
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
}

#[test]
fn one_whose_page_ends_is_given_up_and_the_next_gets_a_new_page() {
    let (mut s, _stage) = open(&[CHART, OTHER], false);
    begin(&mut s, "#diagrams-0");
    s.page("#diagrams-0", WebEvent::Gone).unwrap();
    s.settle();
    assert!(s.look().contains("Diagram error: The page that draws it ended."), "{}", s.look());
    assert!(s.find("#diagrams-0").is_err());
    begin(&mut s, "#diagrams-1");
    assert_eq!(told(&s).pop().unwrap()["text"], OTHER);
}

#[test]
fn one_that_hangs_is_given_up_and_the_next_gets_a_new_page() {
    let (mut s, _stage) = open(&[CHART, OTHER], false);
    begin(&mut s, "#diagrams-0");
    s.wait(21.0);
    s.settle();
    assert!(s.look().contains("It took too long to draw."), "{}", s.look());
    assert!(s.find("#diagrams-0").is_err());
    begin(&mut s, "#diagrams-1");
    assert_eq!(told(&s).pop().unwrap()["text"], OTHER);
    // A page that never begins is none.
    let (mut s, _stage) = open(&[CHART], false);
    s.wait(21.0);
    s.settle();
    assert!(s.look().contains("Diagrams can't be drawn on this computer."));
}

#[test]
fn half_a_diagram_waits() {
    let (mut s, stage) = open(&[CHART], true);
    assert!(s.look().contains("Drawing diagram…"));
    assert!(!stage.take().iter().any(|o| matches!(o, Out::Call(Tag::Visual(_), ..))));
}

/// The first bytes of an AVIF picture, and enough after them to be told in pieces.
fn avif() -> String {
    let mut bytes = b"\0\0\0\x1cftypmif1\0\0\0\0mif1avif".to_vec();
    bytes.resize(500_000, 7);
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Opens the project's README.md in the Files tab, which the host says is this.
fn preview(what: Value) -> (Session, Stage) {
    let (mut s, stage) = open(&[], false);
    s.click("#side-files").unwrap();
    s.settle();
    stage.take();
    s.click("button \"Preview README.md\"").unwrap();
    s.settle();
    let ask = |o| match o {
        Out::Call(Tag::Pane(ask @ PaneAsk::Preview(_), p), ..) => Some(Tag::Pane(ask, p)),
        _ => None,
    };
    let tag = stage.take().into_iter().find_map(ask).expect("the file is asked for");
    stage.say(Msg::Reply(tag, Ok(what)));
    s.settle();
    (s, stage)
}

fn file() -> Value {
    json!({ "state": "file", "kind": "image", "changed": 9, "data": { "$bytes": avif() } })
}

#[test]
fn an_avif_picture_is_read_by_the_page() {
    let (mut s, _stage) = preview(file());
    begin(&mut s, "#diagrams-0");
    let all = told(&s);
    let parts: String = all[3..].iter().filter_map(|m| m["part"].as_str()).collect();
    assert!(all.len() > 5 && parts == avif(), "all of it, in pieces");
    let last = all.last().unwrap();
    assert_eq!(last["side"], 1600);
    let sheet = picture(&mut s);
    says(&mut s, "#diagrams-0", &json!({ "id": last["id"], "png": sheet["png"] }));
    s.find("image \"README.md\"").unwrap();
    assert!(s.find("#diagrams-0").is_err());
}

#[test]
fn an_avif_picture_that_cant_be_read_says_so() {
    let (mut s, _stage) = preview(file());
    begin(&mut s, "#diagrams-0");
    let id = told(&s).pop().unwrap()["id"].clone();
    says(&mut s, "#diagrams-0", &json!({ "id": id, "error": "EncodingError" }));
    assert!(s.look().contains("This file can't be read."), "{}", s.look());
    let (mut s, _stage) = preview(file());
    s.page("#diagrams-0", WebEvent::Failed("none here".into())).unwrap();
    s.settle();
    assert!(s.look().contains("This file can't be previewed."), "{}", s.look());
}

/// The host asks for an attached picture that only the page can read.
fn attached() -> (Session, Stage) {
    let (mut s, stage) = open(&[], false);
    stage.take();
    let ask = json!({ "what": "picture.fit", "arg": { "data": { "$bytes": avif() }, "side": 1024 } });
    stage.say(Msg::Asked(7, serde_json::from_value(ask).unwrap()));
    s.settle();
    (s, stage)
}

fn answers(stage: &Stage) -> Vec<Out> {
    let sent = stage.take().into_iter();
    sent.filter(|o| matches!(o, Out::Answer(..) | Out::Refuse(..))).collect()
}

#[test]
fn an_attached_avif_picture_goes_to_the_host_as_a_jpeg() {
    let (mut s, stage) = attached();
    assert!(answers(&stage).is_empty(), "not before the page read it");
    begin(&mut s, "#diagrams-0");
    let last = told(&s).pop().unwrap();
    assert_eq!(last["side"], 1024);
    let sheet = picture(&mut s);
    says(&mut s, "#diagrams-0", &json!({ "id": last["id"], "png": sheet["png"] }));
    let sent = answers(&stage);
    let [Out::Answer(7, Answer::Jpeg { jpeg })] = &sent[..] else {
        panic!("{sent:?}");
    };
    let jpeg = base64::engine::general_purpose::STANDARD.decode(&jpeg.base64).unwrap();
    assert!(jpeg.starts_with(b"\xff\xd8\xff"));
}

#[test]
fn an_attached_picture_that_cant_be_read_is_refused() {
    // The page can't, what it gave back is no picture, or there is no page.
    let broken = base64::engine::general_purpose::STANDARD.encode("no picture");
    for says_what in [json!({ "error": "EncodingError" }), json!({ "png": broken })] {
        let (mut s, stage) = attached();
        begin(&mut s, "#diagrams-0");
        let mut what = says_what.clone();
        what["id"] = told(&s).pop().unwrap()["id"].clone();
        says(&mut s, "#diagrams-0", &what);
        assert!(matches!(&answers(&stage)[..], [Out::Refuse(7, _)]), "{says_what}");
    }
    let (mut s, stage) = attached();
    s.page("#diagrams-0", WebEvent::Failed("none here".into())).unwrap();
    s.settle();
    assert!(matches!(&answers(&stage)[..], [Out::Refuse(7, _)]));
}
