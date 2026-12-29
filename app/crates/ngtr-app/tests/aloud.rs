//! Reading a reply aloud (docs/product/desktop-core.md#reading-aloud): nothing is heard, only what would be is looked at.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Sound;
use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{AloudAsked as Asked, Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const FIRST: &str = "#aloud-m2";
const LAST: &str = "#aloud-m7";

fn chats(size: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::talk()));
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

fn asked(stage: &Stage) -> Vec<(Asked, Value)> {
    let all = stage.take().into_iter();
    all.filter_map(|o| match o {
        Out::Call(Tag::Aloud(of), _, arg) => Some((of, arg.unwrap_or_default())),
        _ => None,
    })
    .collect()
}

fn answer(s: &mut Session, stage: &Stage, of: Asked, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Aloud(of), reply));
    s.settle();
}

fn wav(seconds: f64) -> Value {
    let sound = Sound::new(22_050, 1, vec![0.1; (22_050.0 * seconds) as usize]);
    json!({ "$bytes": STANDARD.encode(sound.to_wav()) })
}

/// Presses the button and lets the host cut the reply into these pieces; what it is asked for first.
fn start(s: &mut Session, stage: &Stage, button: &str, pieces: &[&str]) -> Asked {
    s.click(button).unwrap();
    let all = asked(stage);
    assert_eq!(all.len(), 1, "{all:?}");
    assert_eq!(all[0].1["type"], "voice.sentences");
    answer(s, stage, all[0].0, Ok(json!(pieces)));
    let (of, first) = asked(stage).pop().expect("the first piece is asked for");
    assert_eq!(first, json!({ "type": "voice.speak", "text": pieces[0] }));
    of
}

fn button(s: &mut Session) -> String {
    s.find(LAST).unwrap().name.clone()
}

#[test]
fn a_reply_is_read_piece_by_piece_one_ahead_of_what_is_heard() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (mut s, stage) = chats(size);
        let of = start(&mut s, &stage, LAST, &["One.", "Two.", "Three."]);
        assert_eq!(button(&mut s), "Stop reading");
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        answer(&mut s, &stage, of, Ok(wav(2.0)));
        assert_eq!(asked(&stage)[0].1["text"], "Two.", "made while the first is heard");
        answer(&mut s, &stage, of, Ok(wav(2.0)));
        assert!(asked(&stage).is_empty(), "no further ahead than one");
        s.wait(2.1);
        assert_eq!(asked(&stage)[0].1["text"], "Three.");
        answer(&mut s, &stage, of, Ok(wav(1.0)));
        assert_eq!(s.played().len(), 3);
        s.wait(3.5);
        assert_eq!(button(&mut s), "Read aloud");
    }
}

#[test]
fn it_stops_when_told_and_what_comes_late_is_not_heard() {
    let (mut s, stage) = chats("size 1280x860");
    let old = start(&mut s, &stage, LAST, &["One.", "Two."]);
    s.click(LAST).unwrap();
    assert_eq!(button(&mut s), "Read aloud");
    answer(&mut s, &stage, old, Ok(wav(1.0)));
    assert!(s.played().is_empty() && asked(&stage).is_empty());

    // Another reply takes the place of the one being read.
    start(&mut s, &stage, LAST, &["One."]);
    let new = start(&mut s, &stage, FIRST, &["Sunlight."]);
    assert_eq!(button(&mut s), "Read aloud");
    answer(&mut s, &stage, old, Ok(wav(1.0)));
    assert!(s.played().is_empty());
    answer(&mut s, &stage, new, Ok(wav(1.0)));
    assert_eq!(s.played().len(), 1);
}

#[test]
fn it_stops_with_its_chat_and_for_the_microphone() {
    let (mut s, stage) = chats("size 1280x860");
    let of = start(&mut s, &stage, LAST, &["One.", "Two."]);
    answer(&mut s, &stage, of, Ok(wav(60.0)));
    s.click("#dictate").unwrap();
    assert_eq!(button(&mut s), "Read aloud");
    assert!(s.find(LAST).unwrap().disabled, "the microphone would hear it");
    s.click("#dictate-cancel").unwrap();
    stage.take();

    let of = start(&mut s, &stage, LAST, &["One.", "Two."]);
    answer(&mut s, &stage, of, Ok(wav(60.0)));
    asked(&stage);
    stage.say(Msg::Chat(ngtr_app::ChatAct::Show(false)));
    s.settle();
    answer(&mut s, &stage, of, Ok(wav(1.0)));
    assert_eq!(s.played().len(), 2, "nothing more once Code is shown");
}

#[test]
fn it_says_why_it_cant() {
    let (mut s, stage) = chats("size 1280x860");
    let of = start(&mut s, &stage, LAST, &["One."]);
    answer(&mut s, &stage, of, Err("There is no voice on this computer.".into()));
    assert!(s.look().contains("There is no voice on this computer."));
    assert_eq!(button(&mut s), "Read aloud");

    let of = start(&mut s, &stage, LAST, &["One."]);
    answer(&mut s, &stage, of, Ok(json!({ "$bytes": "AAEC" })));
    assert!(s.look().contains("read aloud: WAV"), "{}", s.look());
}
