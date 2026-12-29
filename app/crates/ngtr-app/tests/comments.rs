//! Commenting on lines of a diff (docs/product/code.md#commenting-on-code).

use everglass::Rule;
use everglass::agent::Session;
use ngtr_app::comment::Piece;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Out, Tag};
use serde_json::Value;

const DIFF: &str = "#diff-t4-0";

fn open() -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    s.click("#close-panel").unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

/// The first lines of the diff, some of them taken away and some new.
fn select(s: &mut Session) {
    s.click(DIFF).unwrap();
    for key in ["primary+home", "shift+down", "shift+down", "shift+down", "shift+end"] {
        s.key(key).unwrap();
    }
    s.settle();
}

fn message(s: &mut Session) -> String {
    s.find("#message").unwrap().value.unwrap_or_default()
}

#[test]
fn a_reference_is_written_as_the_web_app_writes_it() {
    let rows: Vec<Value> = serde_json::from_str(include_str!("../../../fixtures/comments.json")).unwrap();
    let (of, picks) = rows.split_first().unwrap();
    let code: Vec<String> = serde_json::from_value(of["code"].clone()).unwrap();
    let numbers: Vec<Option<usize>> = serde_json::from_value(of["numbers"].clone()).unwrap();
    let piece = Piece::new(of["path"].as_str().unwrap(), code.iter().cloned().zip(numbers), false);
    assert!(picks.len() > 5);
    for pick in picks {
        let line = |k: &str| usize::try_from(pick[k].as_u64().unwrap()).unwrap();
        let start = |line: usize| code[..line].iter().map(|l| l.len() + 1).sum::<usize>();
        let range = start(line("from"))..start(line("to")) + code[line("to")].len();
        let reference = piece.reference(range);
        let block = pick["block"].as_str().unwrap();
        assert_eq!(reference, block.trim_end_matches('\n'), "{pick}");
    }
}

#[test]
fn selected_lines_go_into_the_message_under_what_is_there() {
    let (mut s, _stage) = open();
    s.fill("#message", "Look here:").unwrap();
    assert!(s.find("button \"Comment\"").is_err(), "nothing is selected yet");
    select(&mut s);
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    s.click("button \"Comment\"").unwrap();
    s.settle();
    let said = message(&mut s);
    assert!(said.starts_with("Look here:\n\n`src/cart.ts` lines 1–2:"), "{said}");
    assert!(said.ends_with("\n```\n\n"), "{said}");
    assert!(s.find("button \"Comment\"").is_err(), "the bar is gone");
    // The caret is under the code, in the field.
    s.type_text("Why?").unwrap();
    assert_eq!(message(&mut s), format!("{said}Why?"));
}

#[test]
fn the_red_of_a_diff_shows_through_selected_lines() {
    let (mut s, _stage) = open();
    select(&mut s);
    let p = s.picture();
    // The first line's own red is lighter where nothing is selected; a grey would have the three alike.
    let red = |p: &[u8]| p[0].saturating_sub(p[1].max(p[2])) > 15;
    let of = |from: u8, to: u8| {
        p.rgba
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| red(p.as_slice()) && (from..to).contains(&p[0]))
            .count()
    };
    assert!(of(220, 250) > 1000, "a line that was taken away");
    assert!(of(185, 215) > 1000, "the same, selected");
}

#[test]
fn a_side_question_quotes_the_lines_and_leaves_the_message_alone() {
    let (mut s, stage) = open();
    s.fill("#message", "Mine").unwrap();
    select(&mut s);
    s.click("button \"Side question\"").unwrap();
    s.settle();
    let sent = stage.take().into_iter().find_map(|o| match o {
        Out::Call(Tag::Chat(_), "chat:command", arg) => arg,
        _ => None,
    });
    let sent = sent.expect("the panel is opened");
    assert!(sent["quote"].as_str().unwrap().starts_with("`src/cart.ts` lines 1–2:"), "{sent}");
    assert_eq!(message(&mut s), "Mine");
}

#[test]
fn a_caret_alone_offers_nothing_and_typing_puts_the_bar_away() {
    let (mut s, _stage) = open();
    select(&mut s);
    assert!(s.find("#selection-bar").is_ok());
    s.key("left").unwrap();
    s.settle();
    assert!(s.find("#selection-bar").is_err());
    select(&mut s);
    s.fill("#message", "Something else").unwrap();
    s.settle();
    assert!(s.find("#selection-bar").is_err());
}

#[test]
fn a_press_elsewhere_puts_the_bar_away_and_does_what_it_does() {
    let (mut s, _stage) = open();
    select(&mut s);
    s.click("#message").unwrap();
    s.settle();
    assert!(s.find("#selection-bar").is_err());
    s.type_text("Here").unwrap();
    assert_eq!(message(&mut s), "Here", "the field has the keyboard");
    // A press in the diff itself only moves what is selected.
    select(&mut s);
    s.key("shift+up").unwrap();
    s.settle();
    assert!(s.find("#selection-bar").is_ok());
}

#[test]
fn lines_in_the_changes_tab_are_commented_on_too() {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    s.click("#side-changes").unwrap();
    s.settle();
    s.click("button \"src/cart.ts\"").unwrap();
    stage.take();
    s.click("#raw-src/cart.ts").unwrap();
    // Two of the new lines, the last of the file.
    for key in ["primary+end", "up", "up", "up", "home", "shift+down", "shift+end"] {
        s.key(key).unwrap();
    }
    s.settle();
    s.click("button \"Comment\"").unwrap();
    s.settle();
    let said = message(&mut s);
    assert!(said.starts_with("`src/cart.ts` line"), "{said}");
    assert!(said.contains("\n```\n+"), "{said}");
    // One selection at a time: the other diff's is let go.
    s.scroll("#transcript", -600.0).unwrap();
    s.settle();
    s.click(DIFF).unwrap();
    s.key("primary+a").unwrap();
    s.settle();
    s.click("#raw-src/cart.ts").unwrap();
    s.key("primary+a").unwrap();
    s.settle();
    assert_eq!(s.look().matches("#selection-bar").count(), 1, "{}", s.look());
    // The bar stays when the window gets another size. With the last line selected it is below the diff, over what follows.
    let mut found = s.audit_everywhere();
    found.retain(|f| f.finding.rule != Rule::Spills || f.finding.element != "toolbar \"Selected text\"");
    assert!(found.is_empty(), "{found:?}");
}
