//! Videos the model made, played by the system's web view (`src/made_video.rs`): what the page is told, and what it may say.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::agent::Session;
use everglass::{WebAsk, WebDo, WebEvent};
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Tag, chats_sample};
use serde_json::{Value, json};

const PAGE: &str = "#video-media-m3";

fn open(data: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::media()));
    let mut s = everglass::test(desk);
    s.set("size 1100x1400").unwrap();
    s.settle();
    let made = Tag::Chat(ChatAsked::Made("media-m3".to_owned()));
    stage.say(Msg::Reply(made, Ok(json!({ "name": "a dusk sky.mp4", "data": data }))));
    s.settle();
    (s, stage)
}

fn video() -> (String, Vec<u8>) {
    let bytes: Vec<u8> = (0..700_001u32).map(|n| (n % 251) as u8).collect();
    (format!("data:video/mp4;base64,{}", STANDARD.encode(&bytes)), bytes)
}

fn says(s: &mut Session, from: &str, what: &Value) {
    let event = WebEvent::Message {
        from: from.to_owned(),
        text: what.to_string(),
    };
    s.page(PAGE, event).unwrap();
    s.settle();
}

fn told(s: &Session) -> Vec<Value> {
    let said = |d: &WebDo| match d {
        WebDo::Say(t) => serde_json::from_str(t).ok(),
        _ => None,
    };
    s.pages().iter().filter_map(said).collect()
}

#[test]
fn a_made_video_is_told_to_its_page_and_takes_its_shape() {
    let (url, bytes) = video();
    let (mut s, _stage) = open(&url);
    assert!(told(&s).is_empty(), "not before the page is there");
    says(&mut s, "about:blank", &json!({ "ready": true }));
    let all = told(&s);
    let (last, parts) = all.split_last().unwrap();
    assert_eq!(*last, json!({ "type": "video/mp4" }));
    // Each piece is read by itself.
    let read: Vec<u8> = parts
        .iter()
        .flat_map(|p| STANDARD.decode(p["part"].as_str().unwrap()).unwrap())
        .collect();
    assert!(parts.len() > 1 && read == bytes);
    says(&mut s, "about:blank", &json!({ "width": 1000, "height": 500 }));
    let shown = s.find(PAGE).unwrap().rect;
    assert!((shown.width() / shown.height() - 2.0).abs() < 0.02, "{shown:?}");
    // A tall one is no taller than in the web app.
    says(&mut s, "about:blank", &json!({ "width": 500, "height": 1000 }));
    assert!(s.find(PAGE).unwrap().rect.height() <= 512.5);
    assert!(s.find("#download-media-m3").is_ok());
    assert_eq!(s.audit(), []);
}

#[test]
fn what_cant_be_played_is_named_and_can_be_saved() {
    let (url, _) = video();
    for sad in [
        WebEvent::Failed("no web view".to_owned()),
        WebEvent::Gone,
        message(&json!({ "failed": true })),
        message(&json!({ "width": 0, "height": 0 })),
    ] {
        let (mut s, _stage) = open(&url);
        s.page(PAGE, sad.clone()).unwrap();
        s.settle();
        assert!(s.find(PAGE).is_err(), "{sad:?}");
        assert!(
            s.look().contains("a dusk sky.mp4") && s.find("#download-media-m3").is_ok(),
            "{sad:?}"
        );
    }
    // What isn't a video has no page at all.
    for data in [
        "data:text/html;base64,PGI+",
        "data:video/mp4\";base64,AAAA",
        "https://example.com/a.mp4",
    ] {
        let (mut s, _stage) = open(data);
        assert!(s.find(PAGE).is_err(), "{data}");
    }
}

fn message(what: &Value) -> WebEvent {
    WebEvent::Message {
        from: "about:blank".to_owned(),
        text: what.to_string(),
    }
}

#[test]
fn its_page_may_do_nothing_else() {
    let (mut s, _stage) = open(&video().0);
    for ask in [
        WebAsk::Go("https://example.com".to_owned()),
        WebAsk::Go("file:///etc/hosts".to_owned()),
        WebAsk::Download("blob:null/1".to_owned()),
        WebAsk::Camera,
        WebAsk::Microphone,
    ] {
        assert!(!s.page_asks(PAGE, ask.clone()).unwrap(), "{ask:?}");
    }
    // Another address isn't the page we made.
    says(&mut s, "https://example.com", &json!({ "ready": true }));
    assert!(told(&s).is_empty());
}
