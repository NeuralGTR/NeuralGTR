//! What the window does with its edges and colours: the buttons Everglass draws at its corner on Windows and Linux, the
//! desktop behind the sidebar on a Mac, and words that stand out under the pointer.

use everglass::agent::Session;
use everglass::{App, Rect};
use ngtr_app::sample::{self, Stage};
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{Desk, Msg, chats_sample};
use serde_json::Value;

/// As the program opens it.
fn windows(language: &str, desk: Desk) -> Windows {
    Windows::new(language, desk, Saved::default(), Box::new(|_| {}))
}

fn open(chats: Option<Value>) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), chats);
    let mut s = everglass::test(windows("en", desk));
    s.wait(0.1);
    s.settle();
    (s, stage)
}

fn canvas() -> Value {
    let mut chats = chats_sample::talk();
    chats["canvas"] = chats_sample::canvas(true);
    chats
}

/// The pixels of a box, as red, green, blue and how solid.
fn pixels(s: &mut Session, r: Rect) -> Vec<[u8; 4]> {
    let p = s.picture();
    let line = |y: usize| (r.x0 as usize..r.x1 as usize).map(move |x| (y * p.width as usize + x) * 4);
    let at: Vec<usize> = (r.y0 as usize..r.y1 as usize).flat_map(line).collect();
    at.into_iter().map(|i| p.rgba[i..i + 4].try_into().unwrap()).collect()
}

/// How dark the darkest pixel of an icon is: 0 is black.
fn darkest(s: &mut Session, what: &str) -> u32 {
    let r = s.find(what).unwrap().rect;
    pixels(s, r)
        .iter()
        .map(|p| p[..3].iter().map(|c| u32::from(*c)).sum())
        .min()
        .unwrap()
}

#[test]
fn nothing_lies_under_the_buttons_of_the_window() {
    type Chats = fn() -> Option<Value>;
    let code: Chats = || None;
    let pages: [(&str, Chats, Option<Msg>); 6] = [
        ("a session", code, None),
        ("a session's panel", code, Some(Msg::Panel(true))),
        ("the sidebar", code, Some(Msg::Sidebar(true))),
        ("the start", || Some(chats_sample::start()), None),
        ("a chat", || Some(chats_sample::talk()), None),
        ("the canvas", || Some(canvas()), None),
    ];
    for (name, chats, then) in pages {
        for size in ["1280x860", "1024x720", "800x700", "375x812"] {
            let (mut s, stage) = open(chats());
            s.set(&format!("size {size}")).unwrap();
            if let Some(m) = then.clone() {
                stage.say(m);
            }
            s.settle();
            let before = s.audit();
            assert_eq!(before, [], "{name} at {size}");
            s.set("buttons").unwrap();
            s.settle();
            assert_eq!(s.audit(), [], "{name} at {size}, with the window's buttons");
            s.click("\"Maximize\"").unwrap();
            assert_eq!(s.asked(), [everglass::Does::Zoom], "{name} at {size}");
        }
    }
}

#[test]
fn a_preview_leaves_them_room() {
    for size in ["1280x860", "800x700", "375x812"] {
        let mut chats = canvas();
        chats["canvas"]["language"] = "html".into();
        chats["canvas"]["content"] = "<h1>Tides</h1>".into();
        let (mut s, _) = open(Some(chats));
        s.set(&format!("size {size}")).unwrap();
        s.click("#canvas-run").unwrap();
        s.set("buttons").unwrap();
        s.settle();
        assert_eq!(s.audit(), [], "{size}");
        s.click("#peek-close").unwrap();
    }
}

#[test]
fn settings_in_a_narrow_window_leave_room_for_the_buttons_too() {
    let (mut s, _) = open(Some(chats_sample::start()));
    s.set("size 375x812").unwrap();
    s.set("buttons").unwrap();
    s.click("#open-sidebar").unwrap();
    s.click("#to-settings").unwrap();
    assert_eq!(s.audit(), []);
    s.click("#close-settings").unwrap();
    assert!(s.find("#close-settings").is_err());
}

#[test]
fn the_sidebar_over_a_narrow_window_closes_with_the_buttons_there() {
    for (chats, close) in [(None, "a session"), (Some(chats_sample::talk()), "a chat")] {
        for size in ["375x812", "430x812", "640x812"] {
            let (mut s, stage) = open(chats.clone());
            s.set(&format!("size {size}")).unwrap();
            stage.say(Msg::Panel(false));
            stage.say(Msg::Sidebar(true));
            s.set("buttons").unwrap();
            s.wait(1.0);
            s.settle();
            let (side, smaller) = (s.find("#close-sidebar").unwrap().rect, s.find("\"Minimize\"").unwrap().rect);
            assert!(
                side.intersect(smaller).is_zero_area(),
                "{close} at {size}: {side:?} and {smaller:?}"
            );
            s.click("#close-sidebar").unwrap();
            assert_eq!(s.asked(), [], "{close} at {size}");
        }
    }
}

#[test]
fn the_three_buttons_look_the_same_and_work_in_one_press_over_an_open_sidebar() {
    for dark in [false, true] {
        for chats in [None, Some(chats_sample::talk())] {
            let (mut s, stage) = open(chats);
            s.set("size 375x812").unwrap();
            // Where a thin line fills whole pixels.
            s.set("scale 2").unwrap();
            stage.say(Msg::Panel(false));
            stage.say(Msg::Sidebar(true));
            s.set("buttons").unwrap();
            if dark {
                s.set("dark").unwrap();
            }
            s.wait(1.0);
            s.settle();
            let names = ["Minimize", "Maximize", "Close Window"].map(|n| format!("\"{n}\""));
            let signs = names.clone().map(|n| {
                let r = s
                    .find(&n)
                    .unwrap_or_else(|_| panic!("{n}: {}", s.look()))
                    .rect
                    .scale_from_origin(2.0);
                let bright = |p: &[u8; 4]| p[..3].iter().map(|c| u32::from(*c)).sum::<u32>();
                let all = pixels(&mut s, r);
                if dark {
                    all.iter().map(bright).max()
                } else {
                    all.iter().map(bright).min()
                }
                .unwrap()
            });
            assert!(signs.iter().all(|c| c.abs_diff(signs[0]) < 24), "dark {dark}: {signs:?}");
            let [smaller, larger, close] = &names;
            for name in [smaller, larger] {
                s.click(name).unwrap();
                assert!(s.find("#close-sidebar").is_ok(), "{name} leaves the sidebar open");
            }
            assert_eq!(s.asked(), [everglass::Does::Minimize, everglass::Does::Zoom]);
            assert!(!s.ended() && !s.hidden());
            s.click(close).unwrap();
            assert!(s.ended() || s.hidden(), "one press closes the window");
        }
    }
}

#[test]
fn the_buttons_of_the_window_have_names_in_the_language_of_the_app() {
    let (desk, _) = sample::desk_with("de", sample::view(), None);
    let mut s = everglass::test(windows("de", desk));
    s.set("buttons").unwrap();
    for name in ["Minimieren", "Maximieren", "Fenster schließen"] {
        assert!(s.find(&format!("\"{name}\"")).is_ok(), "{name}: {}", s.look());
    }
}

#[test]
fn a_mac_shows_the_desktop_through_the_sidebar_and_nowhere_else() {
    let (desk, _) = sample::desk_with("en", sample::view(), None);
    assert!(windows("en", desk).shows_desktop(), "the program asks for it");
    for (chats, side) in [(None, "#sidebar"), (Some(chats_sample::start()), "#chat-sidebar")] {
        let (mut s, _) = open(chats);
        s.set("size 1280x860").unwrap();
        let bottom = |r: Rect| Rect::new(r.x0 + 4.0, r.y1 - 6.0, r.x0 + 40.0, r.y1 - 2.0);
        let r = bottom(s.find(side).unwrap().rect);
        assert!(pixels(&mut s, r).iter().all(|p| p[3] == 255), "{side}: solid without it");
        s.set("desktop").unwrap();
        assert!(pixels(&mut s, r).iter().all(|p| p[3] < 255), "{side}");
        let beside = Rect::new(700.0, 400.0, 720.0, 404.0);
        assert!(pixels(&mut s, beside).iter().all(|p| p[3] == 255), "{side}");
        s.click("#close-panel").ok();
        s.set("size 375x812").unwrap();
        s.click("#open-sidebar").unwrap();
        s.wait(2.0);
        assert!(
            pixels(&mut s, r.with_origin((10.0, 780.0))).iter().all(|p| p[3] == 255),
            "over a chat it is solid"
        );
    }
}

#[test]
fn a_quiet_button_stands_out_under_the_pointer_and_one_that_deletes_turns_red() {
    let (mut s, _) = open(None);
    for button in ["#new-tab", "#tab-options"] {
        s.step("hover \"Send\"").ok();
        let before = darkest(&mut s, button);
        s.step(&format!("hover {button}")).unwrap();
        assert!(darkest(&mut s, button) + 100 < before, "{button}");
    }
    let red = |p: &[u8; 4]| p[0] > p[1].saturating_add(90) && p[0] > p[2].saturating_add(90);
    let (mut s, _) = open(Some(chats_sample::start()));
    s.set("size 1280x860").unwrap();
    s.click("#to-settings").unwrap();
    s.click("tab \"Models\"").unwrap();
    s.click("tab \"API keys\"").unwrap();
    s.settle();
    let bin = s.find("\"Remove Garage server\"").unwrap_or_else(|_| panic!("{}", s.look())).rect;
    assert!(!pixels(&mut s, bin).iter().any(red));
    s.step("hover \"Remove Garage server\"").unwrap();
    assert!(pixels(&mut s, bin).iter().any(red));
}

#[test]
fn figures_of_a_column_stand_under_each_other() {
    let mut view = sample::view().to_string();
    assert!(view.contains("109.00") && view.contains("108.90"));
    view = view.replace("109.00", "111.11").replace("108.90", "000.00");
    let (desk, _) = sample::desk("en", serde_json::from_str(&view).unwrap());
    let mut s = everglass::test(desk);
    s.wait(0.1);
    s.settle();
    let wide = |s: &mut Session, figures: &str| s.find(&format!("\"{figures}\"")).unwrap().rect.width();
    assert_eq!(wide(&mut s, "111.11"), wide(&mut s, "000.00"));
}
