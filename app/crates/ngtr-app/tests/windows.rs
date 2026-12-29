//! Several windows (`src/windows.rs`), with the made-up host.

use std::sync::{Arc, Mutex};

use everglass::agent::Session;
use everglass::{Place, Point, Size, WebEvent};
use ngtr_app::address::Address;
use ngtr_app::sample::Stage;
use ngtr_app::windows::{Saved, Windows};
use ngtr_app::{Msg, Out, chats_sample, sample};
use ngtr_protocol::{Ask, MessageDialog, MessageKind};
use serde_json::json;

type Kept = Arc<Mutex<Saved>>;

fn open(saved: Saved) -> (Session, Stage, Kept) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let kept = Kept::default();
    let to = kept.clone();
    let save = Box::new(move |s: &Saved| *to.lock().unwrap() = s.clone());
    let mut s = everglass::test(Windows::new("en", desk, saved, save));
    s.settle();
    stage.take();
    (s, stage, kept)
}

fn step(s: &mut Session, step: &str) {
    s.step(step).unwrap_or_else(|e| panic!("{step}: {e}\n{}", s.look()));
    s.settle();
}

fn has(s: &mut Session, what: &str) -> bool {
    s.find(what).is_ok()
}

/// The main window at Code with s1, and s2 taken to a window of its own, which is in front.
fn two() -> (Session, Stage, Kept) {
    let (mut s, stage, kept) = open(Saved::default());
    step(&mut s, "choose File > Open Code");
    for id in ["s1", "s2"] {
        stage.say(Msg::Address(Address::Session(id.to_owned())));
        s.settle();
    }
    step(&mut s, "click #tab-away");
    assert_eq!(s.windows(), ["", "code-1"]);
    step(&mut s, "window code-1");
    (s, stage, kept)
}

fn question(id: u64) -> Msg {
    let ask = MessageDialog {
        kind: MessageKind::Warning,
        title: String::new(),
        message: "Run this?".to_owned(),
        detail: String::new(),
        buttons: vec!["Run".to_owned(), "Cancel".to_owned()],
        default: 1,
        cancel: Some(1),
        checkbox: None,
    };
    Msg::Asked(id, Ask::Message(ask))
}

#[test]
fn a_yes_in_the_hosts_dialog_counts_only_once_it_could_be_read() {
    let (mut s, stage, _) = open(Saved::default());
    let answers = |stage: &Stage| {
        let answer = |o: &Out| match o {
            Out::Answer(id, a) => Some((*id, serde_json::to_value(a).unwrap()["button"].clone())),
            _ => None,
        };
        stage.take().iter().filter_map(answer).collect::<Vec<_>>()
    };
    for id in [7, 8, 9] {
        stage.say(question(id));
    }
    s.settle();
    step(&mut s, "click \"Run\"");
    assert_eq!(answers(&stage), []);
    s.wait(0.6);
    step(&mut s, "click \"Run\"");
    assert_eq!(answers(&stage), [(7, json!(0))]);
    // The second press of a double click meets the next question.
    step(&mut s, "click \"Run\"");
    assert_eq!(answers(&stage), []);
    // A no is always taken.
    step(&mut s, "click \"Cancel\"");
    step(&mut s, "key escape");
    assert_eq!(answers(&stage), [(8, json!(1)), (9, json!(1))]);
}

#[test]
fn a_session_is_a_tab_of_one_window_only() {
    let (mut s, _stage, _) = two();
    assert!(has(&mut s, "#tab-s2") && !has(&mut s, "#tab-s1"), "{}", s.look());
    step(&mut s, "window main");
    assert!(has(&mut s, "#tab-s1") && !has(&mut s, "#tab-s2"), "{}", s.look());
    // Opened here again, it is shown where it is.
    step(&mut s, "click #s2");
    step(&mut s, "window main");
    assert!(has(&mut s, "#tab-s1") && !has(&mut s, "#tab-s2"), "{}", s.look());
}

#[test]
fn a_tab_goes_to_another_window_with_what_is_typed() {
    let (mut s, _stage, _) = two();
    step(&mut s, "click #message");
    step(&mut s, "type half a thought");
    step(&mut s, "click #tab-options");
    step(&mut s, "click \"Move to the main window\"");
    // Nothing was left in it.
    assert_eq!(s.windows(), [""]);
    assert!(has(&mut s, "#tab-s2") && s.look().contains("half a thought"), "{}", s.look());
}

#[test]
fn what_is_typed_is_there_when_its_window_is_closed() {
    let (mut s, _stage, _) = two();
    step(&mut s, "click #message");
    step(&mut s, "type half a thought");
    step(&mut s, "choose File > Close Window");
    assert_eq!(s.windows(), [""]);
    step(&mut s, "window main");
    step(&mut s, "click #s2");
    assert!(s.look().contains("half a thought"), "{}", s.look());
}

#[test]
fn a_code_window_has_code_only() {
    let (mut s, _stage, _) = two();
    assert!(
        has(&mut s, "\"Chats and settings\"") && !has(&mut s, "#to-settings"),
        "{}",
        s.look()
    );
    step(&mut s, "key primary+,");
    step(&mut s, "window code-1");
    assert!(!s.look().contains("Start at login"), "{}", s.look());
    step(&mut s, "window main");
    assert!(s.look().contains("General"), "{}", s.look());
}

#[test]
fn an_answer_goes_to_the_window_that_asked() {
    let (mut s, stage, _) = two();
    stage.take();
    step(&mut s, "choose File > New Chat");
    assert!(stage.take().iter().any(|o| format!("{o:?}").contains("Create")));
    let mine = s.look();
    step(&mut s, "window main");
    assert!(has(&mut s, "#tab-s1") && s.look() != mine);
}

#[test]
fn a_question_is_asked_once_and_outlives_its_window() {
    let (mut s, stage, _) = two();
    step(&mut s, "click #message");
    stage.say(question(7));
    s.settle();
    assert!(s.look().contains("Run this?"), "{}", s.look());
    step(&mut s, "window main");
    assert!(!s.look().contains("Run this?"), "{}", s.look());
    step(&mut s, "window code-1");
    stage.take();
    step(&mut s, "close");
    step(&mut s, "window main");
    assert!(
        stage.take().iter().all(|o| !matches!(o, Out::Answer(..))),
        "closing the window is no answer"
    );
    step(&mut s, "click button \"Cancel\"");
    assert!(stage.take().iter().any(|o| matches!(o, Out::Answer(7, _))));
}

#[test]
fn there_are_ten_windows_at_most() {
    let (mut s, _stage, _) = open(Saved::default());
    for _ in 0..12 {
        step(&mut s, "key primary+shift+n");
    }
    assert_eq!(s.windows().len(), 10);
    assert!(s.look().contains("Ten windows are open"), "{}", s.look());
}

#[test]
fn the_main_window_closes_beside_others_and_comes_back() {
    let (mut s, stage, _) = two();
    step(&mut s, "window main");
    step(&mut s, "close");
    assert!(s.hidden() && !s.ended());
    stage.say(Msg::Address(Address::Session("s1".to_owned())));
    s.settle();
    assert!(!s.hidden());
}

#[test]
fn the_windows_are_there_again_at_the_next_start() {
    let (mut s, _stage, kept) = two();
    s.place(Place {
        at: Some(Point::new(200.0, 120.0)),
        size: Size::new(900.0, 640.0),
        maximized: false,
    });
    s.settle();
    s.wait(1.0);
    let saved = Saved::read(&kept.lock().unwrap().words());
    assert_eq!(saved, *kept.lock().unwrap());
    let (mut s, ..) = open(saved);
    assert_eq!(s.windows(), ["", "code-1"]);
    step(&mut s, "window code-1");
    assert!(has(&mut s, "#tab-s2") && !has(&mut s, "#tab-s1"), "{}", s.look());
    assert!(s.look().contains("900"), "{}", s.look());
}

#[test]
fn a_file_made_by_someone_else_opens_nothing_strange() {
    let many: Vec<_> = (0..40)
        .map(|_| json!({ "tabs": ["a", "a", "b"], "active": "c", "at": [1e300, 0], "size": [5, 5] }))
        .collect();
    let saved = Saved::read(&json!({ "windows": many }).to_string());
    let (s, ..) = open(saved.clone());
    assert_eq!(s.windows().len(), 10);
    assert_eq!(
        saved.words().matches("\"a\"").count(),
        2,
        "one tab, and it is the one shown: {}",
        saved.words()
    );
    assert_eq!(Saved::read("[1"), Saved::default());
}

#[test]
fn a_page_is_tried_once_and_goes_again() {
    let (mut s, stage, _) = open(Saved::default());
    let came = Arc::new(Mutex::new(Vec::new()));
    let to = came.clone();
    stage.say(Msg::TryPage(Arc::new(move |r| to.lock().unwrap().push(r))));
    s.settle();
    s.page("#trial", WebEvent::Failed("no web view".to_owned())).unwrap();
    s.settle();
    assert_eq!(*came.lock().unwrap(), [Err("no web view".to_owned())]);
    assert!(!has(&mut s, "#trial"));
}

#[test]
fn the_host_knows_whose_browser_is_in_sight() {
    let (mut s, stage, _) = two();
    step(&mut s, "window main");
    step(&mut s, "click #side-browser");
    let told = || -> Vec<(String, String)> {
        let all = stage.take().into_iter().filter_map(|o| match o {
            Out::Call(_, "code:browser-view", Some(a)) if matches!(a["op"].as_str(), Some("dock" | "undock")) => {
                Some((a["op"].as_str()?.to_owned(), a["project"].as_str()?.to_owned()))
            }
            _ => None,
        });
        all.collect()
    };
    let project = stage
        .take()
        .into_iter()
        .find_map(|o| match o {
            Out::Call(_, "code:browser-view", Some(a)) if a["op"] == "state" => a["project"].as_str().map(str::to_owned),
            _ => None,
        })
        .unwrap();
    let tab = json!({ "id": "t1", "kind": "local", "title": "", "url": "http://localhost:3000/", "loading": false, "audible": false, "muted": false });
    let state = json!({
        "project": project, "open": true, "url": "http://localhost:3000/", "title": "", "loading": false, "canGoBack": false,
        "canGoForward": false, "tabs": [tab], "active": "t1", "view": "v1", "kind": "local", "zoom": 100, "downloads": [], "held": false,
    });
    stage.say(Msg::Notice("code:browser-state".into(), state));
    s.settle();
    assert_eq!(told(), [("dock".to_owned(), project.clone())]);
    step(&mut s, "click #browser-new");
    assert_eq!(told(), [("undock".to_owned(), project.clone())], "a new tab covers it");
    step(&mut s, "click #side-files");
    assert_eq!(told(), []);
}

/// What another window's lists and pages say by themselves is nothing the user did there.
#[test]
fn a_question_comes_where_the_user_is_while_another_window_writes() {
    let (mut s, stage, _) = two();
    step(&mut s, "click #message");
    let mut view = sample::view();
    for n in 0..40 {
        let more =
            json!({ "kind": "assistant", "id": format!("more-{n}"), "text": format!("Line {n} of the reply."), "calls": [], "at": 9 });
        view["sessions"]["s1"]["items"].as_array_mut().unwrap().push(more);
        stage.say(Msg::View(Arc::new(serde_json::from_value(view.clone()).unwrap())));
        s.settle();
    }
    // Drawn here only when it is looked at; a click would be the user's.
    step(&mut s, "window main");
    stage.say(question(8));
    s.settle();
    assert!(!s.look().contains("Run this?"), "{}", s.look());
    step(&mut s, "window code-1");
    assert!(s.look().contains("Run this?"), "{}", s.look());
}

/// The list tells by itself which rows are in sight, and that is nothing the user did.
#[test]
fn a_closed_window_stays_away_while_a_reply_is_written() {
    let (mut s, stage, _) = open(Saved::default());
    step(&mut s, "choose File > Open Code");
    stage.say(Msg::Address(Address::Session("s1".to_owned())));
    s.settle();
    let work = |running: u32| {
        let work = json!({ "running": running, "automations": 0, "sharing": false });
        stage.say(Msg::Notice("app:work".to_owned(), work));
    };
    work(1);
    s.settle();
    step(&mut s, "close");
    assert!(s.hidden() && !s.ended());
    let mut view = sample::view();
    for n in 0..40 {
        let more =
            json!({ "kind": "assistant", "id": format!("more-{n}"), "text": format!("Line {n} of the reply."), "calls": [], "at": 9 });
        view["sessions"]["s1"]["items"].as_array_mut().unwrap().push(more);
        stage.say(Msg::View(Arc::new(serde_json::from_value(view.clone()).unwrap())));
        s.settle();
        assert!(s.hidden(), "it came back at line {n}");
    }
    // A menu that is there without the window does bring it back.
    step(&mut s, "choose File > New Chat");
    assert!(!s.hidden());
    step(&mut s, "close");
    work(0);
    s.settle();
    assert!(s.ended() != cfg!(target_os = "macos"), "it ends with the reply, but for macOS");
}

#[test]
fn the_user_brings_a_closed_window_back_in_every_way() {
    let (mut s, stage, _) = open(Saved::default());
    let work = json!({ "running": 1, "automations": 0, "sharing": false });
    stage.say(Msg::Notice("app:work".to_owned(), work));
    let notify = Ask::Notify {
        title: "Done".to_owned(),
        body: String::new(),
        silent: true,
    };
    stage.say(Msg::Asked(1, notify));
    s.settle();
    step(&mut s, "close");
    assert!(s.hidden());
    step(&mut s, "tray Open NeuralGTR");
    assert!(!s.hidden(), "the tray");

    step(&mut s, "close");
    stage.take();
    s.press_notice("Done").unwrap();
    assert!(!s.hidden(), "a notification");
    let told = format!("{:?}", stage.take());
    assert!(told.contains("clicked: true"), "{told}");

    // What the host says to a pressed notification, a link while the app is open, and a second start.
    let session = Some("s1".to_owned());
    for (n, (what, msg)) in [
        ("the host", Msg::Asked(2, Ask::ShowWindow { session })),
        ("a link to a session", Msg::Address(Address::Session("s2".to_owned()))),
        ("a second start", Msg::Asked(3, Ask::ShowWindow { session: None })),
    ]
    .into_iter()
    .enumerate()
    {
        step(&mut s, "close");
        assert!(s.hidden(), "before {what}");
        stage.say(msg);
        s.settle();
        assert!(!s.hidden(), "{what}");
        let shown = ["Fix the cart total", "Update the packages", "Update the packages"][n];
        assert!(has(&mut s, &format!("heading \"{shown}\"")), "{what}: {}", s.look());
    }
}

#[test]
fn everything_is_shown_larger_in_all_windows_and_at_the_next_start() {
    let (mut s, _stage, kept) = two();
    let wide = s.app().env().size.width;
    let zoom = |s: &mut Session| (s.app().env().size.width, (s.app().env().zoom * 1000.0).round());
    step(&mut s, "choose View > Zoom In");
    step(&mut s, "choose View > Zoom In");
    assert_eq!(zoom(&mut s).1, 1200.0);
    assert!((zoom(&mut s).0 - wide / 1.2).abs() < 0.01);
    step(&mut s, "window main");
    assert_eq!(zoom(&mut s).1, 1200.0, "the other window too");
    s.wait(1.0);
    let saved = Saved::read(&kept.lock().unwrap().words());
    let (mut again, ..) = open(saved);
    assert_eq!(zoom(&mut again).1, 1200.0);
    // Its keys work in a message field, and the one with Shift or without.
    for (key, now) in [
        ("primary+-", 1095.0),
        ("primary+0", 1000.0),
        ("primary+=", 1095.0),
        ("primary+shift++", 1200.0),
    ] {
        again.key(key).unwrap();
        again.settle();
        assert_eq!(zoom(&mut again).1, now, "{key}");
    }
    for _ in 0..40 {
        again.key("primary+-").unwrap();
    }
    assert_eq!(zoom(&mut again).1, 528.0);
    again.key("primary+=").unwrap();
    assert_eq!(zoom(&mut again).1, 579.0, "no step is lost at the end");
}
