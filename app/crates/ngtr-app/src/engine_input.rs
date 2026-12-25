//! What a person does on a page of the browser engine, as orders for it (`app/browser/src/orders.rs`).

use everglass::prelude::*;
use everglass::{Button, Point, Vec2, WheelUnit};
use serde_json::{Value, json};

/// How far a notch of a wheel goes, for each line of text it counts.
const LINE: f64 = 40.0;

/// What is held on a page now, and what is only half told.
#[derive(Default)]
pub(crate) struct Hands {
    buttons: Vec<&'static str>,
    mods: Mods,
    /// A key that went down and may write: its letters come right after it, and the page gets both as one.
    key: Option<Value>,
    /// Less than a point of scrolling, which waits for more.
    rest: Vec2,
    /// Where a button went down last: text is most likely written there.
    pub pressed: Point,
}

fn held(m: Mods) -> Value {
    json!({ "shift": m.shift, "ctrl": m.ctrl, "alt": m.alt, "meta": m.meta })
}

/// None for the buttons that go back and on.
fn named(b: Button) -> Option<&'static str> {
    match b {
        Button::Main => Some("left"),
        Button::Other => Some("right"),
        Button::Middle => Some("middle"),
        Button::Back | Button::Forward => None,
    }
}

/// What a Mac's shortcut does to text. Elsewhere Chromium knows by itself.
fn does(key: &Key, m: Mods) -> Option<&'static str> {
    if !cfg!(target_os = "macos") || !m.meta || m.ctrl || m.alt {
        return None;
    }
    match (key, m.shift) {
        (Key::Char('z'), false) => Some("undo"),
        (Key::Char('z'), true) => Some("redo"),
        (Key::Char('x'), false) => Some("cut"),
        (Key::Char('c'), false) => Some("copy"),
        (Key::Char('v'), false) => Some("paste"),
        (Key::Char('a'), false) => Some("select-all"),
        _ => None,
    }
}

/// Counted as pages count: a letter outside the first 65,536 is two.
fn units(text: &str, bytes: usize) -> usize {
    text[..text.floor_char_boundary(bytes)].encode_utf16().count()
}

impl Hands {
    pub fn orders(&mut self, page: i32, e: &LiveEvent) -> Vec<Value> {
        let mut all = Vec::new();
        if let Some(mut key) = self.key.take() {
            if let LiveEvent::Text(letters) = e {
                key["key"]["text"] = letters.as_str().into();
                return vec![key];
            }
            all.push(key);
        }
        let mouse = |what: &str, at: Point, button: Option<&str>, clicks: u8, mods: Mods| {
            let (x, y) = (at.x.floor() as i32, at.y.floor() as i32);
            json!({ "mouse": { "page": page, "what": what, "x": x, "y": y, "button": button, "clicks": clicks, "mods": held(mods) } })
        };
        match e {
            LiveEvent::Size { width, height, scale } => {
                all.push(json!({ "size": { "page": page, "size": { "width": width, "height": height, "scale": scale } } }));
            }
            LiveEvent::Focus(on) => {
                if !on {
                    self.mods = Mods::default();
                }
                all.push(json!({ "focus": { "page": page, "on": on } }));
            }
            LiveEvent::Mods(now) => {
                let was = std::mem::replace(&mut self.mods, *now);
                for (code, was, is) in [
                    ("ShiftLeft", was.shift, now.shift),
                    ("ControlLeft", was.ctrl, now.ctrl),
                    ("AltLeft", was.alt, now.alt),
                    ("MetaLeft", was.meta, now.meta),
                ] {
                    if was != is {
                        all.push(json!({ "key": { "page": page, "code": code, "down": is, "mods": held(*now) } }));
                    }
                }
            }
            LiveEvent::Moved { at, mods } => all.push(mouse("moved", *at, self.buttons.first().copied(), 0, *mods)),
            LiveEvent::Left => all.push(mouse("left", Point::ZERO, None, 0, Mods::default())),
            LiveEvent::Pressed { at, button, clicks, mods } => match named(*button) {
                Some(name) => {
                    self.buttons.push(name);
                    self.pressed = *at;
                    all.push(mouse("down", *at, Some(name), *clicks, *mods));
                }
                None => {
                    let to = if *button == Button::Back { "back" } else { "forward" };
                    all.push(json!({ "move": { "page": page, "to": to } }));
                }
            },
            LiveEvent::Released { at, button, clicks, mods } => {
                if let Some(name) = named(*button) {
                    self.buttons.retain(|b| *b != name);
                    all.push(mouse("up", *at, Some(name), *clicks, *mods));
                }
            }
            LiveEvent::Wheel { at, by, unit, mods } => {
                let smooth = *unit == WheelUnit::Pixels;
                self.rest += if smooth { *by } else { *by * LINE };
                let whole = Vec2::new(self.rest.x.trunc(), self.rest.y.trunc());
                self.rest -= whole;
                if whole != Vec2::ZERO {
                    // Chromium counts the way the wheel turns, not the way the page goes.
                    let (x, y, across, down) = (at.x.floor() as i32, at.y.floor() as i32, -whole.x as i32, -whole.y as i32);
                    all.push(json!({ "wheel": { "page": page, "x": x, "y": y, "across": across, "down": down, "smooth": smooth, "mods": held(*mods) } }));
                }
            }
            LiveEvent::Key {
                key,
                place,
                down,
                again,
                mods,
            } => {
                let letter = if let Key::Char(c) = key { c.to_string() } else { String::new() };
                let mut one = json!({ "page": page, "code": place.code, "down": down, "again": again, "mods": held(*mods) });
                if !down {
                    all.push(json!({ "key": one }));
                } else if let Some(does) = does(key, *mods) {
                    (one["does"], one["text"]) = (does.into(), letter.into());
                    all.push(json!({ "key": one }));
                } else if *key == Key::Enter {
                    one["text"] = "\r".into();
                    all.push(json!({ "key": one }));
                } else if !letter.is_empty() && !mods.meta && (!mods.ctrl || mods.alt) {
                    self.key = Some(json!({ "key": one }));
                } else {
                    all.push(json!({ "key": one }));
                }
            }
            LiveEvent::Text(text) => all.push(json!({ "write": { "page": page, "text": text } })),
            LiveEvent::Composing { text, selected } => {
                let (from, to) = (units(text, selected.0), units(text, selected.1));
                all.push(json!({ "compose": { "page": page, "text": text, "from": from, "to": to } }));
            }
            // The host hears of it from the engine's end.
            LiveEvent::Ended(_) => {}
        }
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use everglass::KeyPlace;

    fn key(key: Key, code: &str, down: bool, mods: Mods) -> LiveEvent {
        let place = KeyPlace {
            code: code.into(),
            keypad: false,
        };
        LiveEvent::Key {
            key,
            place,
            down,
            again: false,
            mods,
        }
    }

    fn told(events: &[LiveEvent]) -> Vec<Value> {
        let mut hands = Hands::default();
        events.iter().flat_map(|e| hands.orders(7, e)).collect()
    }

    const NONE: Mods = Mods {
        shift: false,
        ctrl: false,
        alt: false,
        meta: false,
    };

    /// Each order with its page and what is held left out, where nothing is.
    fn short(mut all: Vec<Value>) -> Vec<Value> {
        for one in &mut all {
            let inside = one.as_object_mut().unwrap().values_mut().next().unwrap().as_object_mut().unwrap();
            assert_eq!(inside.remove("page"), Some(json!(7)));
            if inside.get("mods") == Some(&held(NONE)) {
                inside.remove("mods");
            }
        }
        all
    }

    #[test]
    fn a_key_and_what_it_writes_are_one() {
        let text = |t: &str| LiveEvent::Text(t.into());
        let down = |code: &str, more: Value| {
            let mut one = json!({ "code": code, "down": true, "again": false });
            one.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            json!({ "key": one })
        };
        let up = |code: &str| json!({ "key": { "code": code, "down": false, "again": false } });
        for (what, events, orders) in [
            (
                "a letter",
                vec![
                    key(Key::Char('a'), "KeyA", true, NONE),
                    text("ä"),
                    key(Key::Char('a'), "KeyA", false, NONE),
                ],
                vec![down("KeyA", json!({ "text": "ä" })), up("KeyA")],
            ),
            (
                "a key that waits for the next one, as for an accent",
                vec![key(Key::Char('´'), "Equal", true, NONE), key(Key::Char('´'), "Equal", false, NONE)],
                vec![down("Equal", json!({})), up("Equal")],
            ),
            (
                "Enter",
                vec![key(Key::Enter, "Enter", true, NONE)],
                vec![down("Enter", json!({ "text": "\r" }))],
            ),
            (
                "an arrow",
                vec![key(Key::Left, "ArrowLeft", true, NONE)],
                vec![down("ArrowLeft", json!({}))],
            ),
            (
                "what is pasted or spoken",
                vec![text("two words")],
                vec![json!({ "write": { "text": "two words" } })],
            ),
        ] {
            assert_eq!(short(told(&events)), orders, "{what}");
        }
    }

    #[test]
    fn a_macs_shortcuts_for_text_say_what_they_do() {
        let meta = Mods { meta: true, ..NONE };
        let shifted = Mods { shift: true, ..meta };
        for (letter, code, mods, what) in [
            ('z', "KeyZ", meta, "undo"),
            ('z', "KeyZ", shifted, "redo"),
            ('x', "KeyX", meta, "cut"),
            // On another keyboard it is somewhere else.
            ('c', "KeyI", meta, "copy"),
            ('v', "KeyV", meta, "paste"),
            ('a', "KeyA", meta, "select-all"),
        ] {
            let all = told(&[key(Key::Char(letter), code, true, mods)]);
            let expected = if cfg!(target_os = "macos") { json!(what) } else { Value::Null };
            assert_eq!((&all[0]["key"]["does"], &all[0]["key"]["code"]), (&expected, &json!(code)));
        }
        for (letter, mods) in [('c', Mods { alt: true, ..meta }), ('v', shifted), ('s', meta), ('c', NONE)] {
            let all = told(&[key(Key::Char(letter), "KeyC", true, mods), LiveEvent::Left]);
            assert_eq!(all[0]["key"]["does"], Value::Null, "{letter} {mods:?}");
        }
    }

    #[test]
    fn the_mouse_and_the_wheel() {
        let at = Point::new(10.9, 20.2);
        let wheel = |y: f64, unit| LiveEvent::Wheel {
            at,
            by: Vec2::new(0.0, y),
            unit,
            mods: NONE,
        };
        let press = |button| LiveEvent::Pressed {
            at,
            button,
            clicks: 2,
            mods: NONE,
        };
        let release = |button| LiveEvent::Released {
            at,
            button,
            clicks: 2,
            mods: NONE,
        };
        let moved = LiveEvent::Moved { at, mods: NONE };
        let mouse = |what: &str, button: Value, clicks: u8| json!({ "mouse": { "what": what, "x": 10, "y": 20, "button": button, "clicks": clicks } });
        let all = told(&[moved.clone(), press(Button::Other), moved.clone(), release(Button::Other), moved]);
        assert_eq!(
            short(all),
            [
                mouse("moved", Value::Null, 0),
                mouse("down", json!("right"), 2),
                mouse("moved", json!("right"), 0),
                mouse("up", json!("right"), 2),
                mouse("moved", Value::Null, 0),
            ]
        );
        assert_eq!(
            short(told(&[press(Button::Back), release(Button::Back)])),
            [json!({ "move": { "to": "back" } })]
        );
        // Down for a person is up for Chromium, and small steps add up.
        let turn = |down: i32, smooth: bool| json!({ "wheel": { "x": 10, "y": 20, "across": 0, "down": down, "smooth": smooth } });
        assert_eq!(short(told(&[wheel(3.0, WheelUnit::Lines)])), [turn(-120, false)]);
        let small = [
            wheel(0.4, WheelUnit::Pixels),
            wheel(0.4, WheelUnit::Pixels),
            wheel(0.4, WheelUnit::Pixels),
        ];
        assert_eq!(short(told(&small)), [turn(-1, true)]);
    }

    #[test]
    fn what_is_composed_is_counted_as_pages_count() {
        let all = told(&[LiveEvent::Composing {
            text: "a😀に".into(),
            selected: (5, 8),
        }]);
        assert_eq!(short(all), [json!({ "compose": { "text": "a😀に", "from": 3, "to": 4 } })]);
    }

    #[test]
    fn what_is_held_is_let_go_with_the_keyboard() {
        let shift = Mods { shift: true, ..NONE };
        let codes = |events: &[LiveEvent]| -> Vec<(String, bool)> {
            let all = told(events);
            let keys = all.iter().filter(|o| o["key"].is_object());
            keys.map(|k| (k["key"]["code"].as_str().unwrap().to_owned(), k["key"]["down"] == true))
                .collect()
        };
        assert_eq!(
            codes(&[LiveEvent::Mods(shift), LiveEvent::Mods(NONE)]),
            [("ShiftLeft".to_owned(), true), ("ShiftLeft".to_owned(), false)]
        );
        let again = codes(&[
            LiveEvent::Mods(shift),
            LiveEvent::Focus(false),
            LiveEvent::Focus(true),
            LiveEvent::Mods(shift),
        ]);
        assert_eq!(again, [("ShiftLeft".to_owned(), true), ("ShiftLeft".to_owned(), true)]);
    }
}
