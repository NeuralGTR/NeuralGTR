//! What's new after an update (docs/product/desktop.md#whats-new-after-an-update): when it shows, what it says, and that it
//! shows once.

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const DIALOG: &str = "dialog \"What's new\"";
const NEWS: Tag = Tag::Chat(ChatAsked::News);

fn release(version: &str, date: &str, notes: &str) -> Value {
    json!({ "version": version, "name": format!("NeuralGTR {version}"), "date": date, "url": "https://github.com/o/r", "notes": notes })
}

fn two() -> Value {
    json!({ "version": "0.8.0", "releases": [
        release("0.8.0", "2027-01-20", "## Chats\n\n- **Faster** search over [all chats](https://neuralgtr.com/docs)\n- Fewer clicks"),
        release("0.7.1", "2027-01-08", ""),
    ] })
}

fn calls(stage: &Stage) -> Vec<&'static str> {
    let of = |o| match o {
        Out::Call(_, channel, _) => Some(channel),
        _ => None,
    };
    stage
        .take()
        .into_iter()
        .filter_map(of)
        .filter(|c| c.starts_with("updates:"))
        .collect()
}

fn open(lang: &str, chats: Option<Value>) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with(lang, sample::view(), chats);
    let mut s = everglass::test(desk);
    s.settle();
    (s, stage)
}

fn say(s: &mut Session, stage: &Stage, notes: Result<Value, String>) {
    stage.say(Msg::Reply(NEWS, notes));
    s.settle();
}

#[test]
fn it_says_what_changed_since_the_version_before_and_that_it_was_read() {
    let (mut s, stage) = open("en", Some(chats_sample::start()));
    assert_eq!(calls(&stage), ["updates:whats-new"], "asked once at the start");
    say(&mut s, &stage, Ok(two()));
    s.find(DIALOG).unwrap();
    let look = s.look();
    for words in [
        "NeuralGTR 0.8.0",
        "in the 2 versions since",
        "Faster",
        "Jan 20, 2027",
        "This version",
        "NeuralGTR 0.7.1",
        "No notes were written",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());

    s.click("#news-done").unwrap();
    s.settle();
    assert!(s.find(DIALOG).is_err());
    assert_eq!(calls(&stage), ["updates:whats-new-seen"]);

    // The key that closes any dialog has read it too.
    say(&mut s, &stage, Ok(two()));
    s.key("escape").unwrap();
    s.settle();
    assert!(s.find(DIALOG).is_err());
    assert_eq!(calls(&stage), ["updates:whats-new-seen"]);
}

#[test]
fn it_waits_for_what_has_to_be_answered_first() {
    let mut first = chats_sample::start();
    first["welcome"] = json!({ "pick": { "kind": "get", "name": "Made-up 9B", "size": 5.7e9 }, "working": false, "error": null });
    let (mut s, stage) = open("en", Some(first));
    say(&mut s, &stage, Ok(two()));
    assert!(s.find(DIALOG).is_err(), "{}", s.look());

    let (mut s, stage) = open("en", Some(chats_sample::start()));
    stage.say(Msg::Notice(
        "handover:state".into(),
        json!({ "status": "ready", "offer": true, "before": false }),
    ));
    say(&mut s, &stage, Ok(two()));
    assert!(s.find(DIALOG).is_err(), "{}", s.look());
    s.click("button \"Not now\"").unwrap();
    s.settle();
    s.find(DIALOG).unwrap();
}

#[test]
fn nothing_shows_without_notes() {
    for notes in [
        Ok(Value::Null),
        Ok(json!({ "version": "0.8.0", "releases": [] })),
        Ok(json!("?")),
        Err("No.".to_owned()),
    ] {
        let (mut s, stage) = open("en", Some(chats_sample::start()));
        say(&mut s, &stage, notes);
        assert!(s.find(DIALOG).is_err(), "{}", s.look());
    }
}

#[test]
fn it_fits_a_small_window_in_every_language() {
    for lang in ["en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans"] {
        let (mut s, stage) = open(lang, Some(chats_sample::start()));
        s.set("size 375x700").unwrap();
        say(&mut s, &stage, Ok(two()));
        s.find("#news-done").unwrap();
        assert!(s.audit().is_empty(), "{lang}: {:?}", s.audit());
    }
}

/// The color of the longest line in a part of the window, as it is painted.
fn line_in(s: &mut Session, what: &str) -> [u8; 3] {
    let r = s.find(what).unwrap().rect;
    let p = s.picture();
    let (wide, scale) = (p.width as usize, f64::from(p.width) / 1280.0);
    let at = |x: usize, y: usize| <[u8; 3]>::try_from(&p.rgba[(y * wide + x) * 4..][..3]).unwrap();
    let edge = |v: f64| (v * scale) as usize;
    let ground = at(edge(r.x0), edge(r.y0));
    let mut longest = (0, ground);
    for y in edge(r.y0)..edge(r.y1) {
        let mut run = (0, ground);
        for x in edge(r.x0)..edge(r.x1) {
            let here = at(x, y);
            run = if here == run.1 { (run.0 + 1, here) } else { (1, here) };
            if here != ground && run.0 > longest.0 {
                longest = run;
            }
        }
    }
    longest.1
}

#[test]
fn the_line_under_a_link_is_paler_than_its_words_until_the_pointer_is_there() {
    const LINK: &str = "link \"all chats\"";
    let (mut s, stage) = open("en", Some(chats_sample::start()));
    s.set("size 1280x860").unwrap();
    say(&mut s, &stage, Ok(two()));
    // A thin line that lies between two rows of pixels is paler than its color, in both by the same part.
    let ink = |[r, g, b]: [u8; 3]| {
        assert!(r == g && g == b, "grey");
        f64::from(255 - r)
    };
    let rest = ink(line_in(&mut s, LINK));
    s.step(&format!("hover {LINK}")).unwrap();
    let lit = ink(line_in(&mut s, LINK));
    // `--muted` and `--foreground` in the web app's globals.css.
    let should = f64::from(255 - 0x5d) / f64::from(255 - 0x0d);
    assert!((rest / lit - should).abs() < 0.02, "{rest} and {lit}");
}
