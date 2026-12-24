//! The live view of an app that a reply uses in the background (docs/product/code.md#the-live-view).

use std::sync::Arc;

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

/// A JPEG of 40 by 30, all one blue.
const PICTURE: &str = "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYzLjI0LjEwMAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAHgAoAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AjgDf0oAAAAAAAAAB/9k=";

fn told(s: &mut Session, stage: &Stage, data: Value) {
    stage.say(Msg::Notice("screen:live".into(), data));
    s.settle();
    s.wait(0.2);
    s.settle();
}

fn frame(app: &str) -> Value {
    let image = format!("data:image/jpeg;base64,{}", PICTURE);
    json!({ "app": app, "title": "Shopping list", "image": image, "width": 40, "height": 30, "point": { "x": 0.5, "y": 0.5 } })
}

fn running(on: bool) -> Value {
    let mut view = sample::view();
    view["running"] = if on {
        json!({ "s1": { "pending": null, "queue": [] } })
    } else {
        json!({})
    };
    view
}

fn code(on: bool) -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", running(on));
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    stage.take();
    (s, stage)
}

fn fits(s: &mut Session) {
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
}

#[test]
fn an_app_used_in_the_background_is_seen_while_the_turn_runs() {
    let (mut s, stage) = code(true);
    told(&mut s, &stage, frame("Notes"));
    s.find("image \"Notes, live\"").unwrap();
    fits(&mut s);
    s.click("#live-fold").unwrap();
    s.settle();
    assert!(s.find("image \"Notes, live\"").is_err());
    // The next picture doesn't open it again.
    told(&mut s, &stage, frame("Notes"));
    assert!(s.find("image \"Notes, live\"").is_err());
    s.click("button \"Show the live view\"").unwrap();
    s.settle();
    s.find("image \"Notes, live\"").unwrap();
    stage.take();
    s.click("#live-show").unwrap();
    // It names no window: the host knows which one is seen.
    assert!(matches!(&stage.take()[..], [Out::Call(Tag::Live, "screen:show-app", None)]));
    stage.say(Msg::Reply(Tag::Live, Err("gone".into())));
    s.settle();
    assert!(s.look().contains("Couldn't bring Notes forward."));
    told(&mut s, &stage, json!({ "ended": true }));
    assert!(s.find("#live-view").is_err());
    // The end of the turn takes it along as well.
    told(&mut s, &stage, frame("Notes"));
    s.find("#live-view").unwrap();
    stage.say(Msg::View(Arc::new(serde_json::from_value(running(false)).unwrap())));
    s.settle();
    assert!(s.find("#live-view").is_err());
    stage.say(Msg::View(Arc::new(serde_json::from_value(running(true)).unwrap())));
    s.settle();
    assert!(s.find("#live-view").is_err(), "a new turn starts without it");
}

#[test]
fn what_isnt_a_picture_of_a_running_reply_is_not_shown() {
    let (mut s, stage) = code(false);
    told(&mut s, &stage, frame("Notes"));
    assert!(s.find("#live-view").is_err(), "nothing runs");
    let (mut s, stage) = code(true);
    for image in ["https://example.com/a.jpg", "data:image/jpeg;base64,bm90IGEgcGljdHVyZQ==", ""] {
        let mut bad = frame("Notes");
        bad["image"] = json!(image);
        told(&mut s, &stage, bad);
        assert!(s.find("#live-view").is_err(), "{image}");
    }
}

#[test]
fn a_chat_shows_it_under_the_reply_too() {
    let mut chats = chats_sample::talk();
    chats["streaming"] = json!([chats["open"]]);
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    told(&mut s, &stage, frame("Notes"));
    s.find("image \"Notes, live\"").unwrap();
    fits(&mut s);
}
