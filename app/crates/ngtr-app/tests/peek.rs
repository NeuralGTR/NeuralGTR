//! The preview beside a chat or a session, and that a page in it stays a stranger's.

use everglass::agent::Session;
use everglass::prelude::*;
use ngtr_app::address::Address;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const HTML: &str = "<h1>Tides</h1><script>fetch('https://example.test')</script>";

fn open(chats: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    (s, stage)
}

fn canvas(language: &str, content: &str) -> Value {
    let mut chats = chats_sample::talk();
    chats["canvas"] = chats_sample::canvas(true);
    chats["canvas"]["language"] = json!(language);
    chats["canvas"]["content"] = json!(content);
    chats
}

#[test]
fn a_canvas_with_a_page_is_run_in_its_place() {
    for (size, phone) in [("size 1280x860", false), ("size 1100x720", false), ("size 375x812, dark", true)] {
        let (mut s, _) = open(canvas("html", HTML));
        s.set(size).unwrap();
        assert!(s.find("#canvas-run").is_ok(), "{}", s.look());
        s.click("#canvas-run").unwrap();
        assert!(s.find("#peek-page-1").is_ok(), "{size}: {}", s.look());
        assert!(s.find("#canvas-text").is_err(), "the canvas is behind it");
        assert_eq!(s.audit(), [], "{size}");
        if !phone {
            // Clear of the sidebar and as wide as its share, or in the place of the chat.
            assert!(s.find("#peek").unwrap().rect.width() >= 360.0);
        }
        s.click("#peek-again").unwrap();
        assert!(s.find("#peek-page-1").is_err() && s.find("#peek-page-2").is_ok(), "a new page");
        s.click("#peek-close").unwrap();
        assert!(s.find("#canvas-text").is_ok());
        assert!(s.find("#peek").is_err(), "and with it the page");
    }
}

#[test]
fn only_what_can_be_shown_can_be_run() {
    for (language, runs) in [
        ("python", false),
        ("HTML", true),
        ("svg", true),
        ("mermaid", true),
        ("markdown", false),
    ] {
        let (mut s, _) = open(canvas(language, "text"));
        s.set("size 1280x860").unwrap();
        assert_eq!(s.find("#canvas-run").is_ok(), runs, "{language}");
    }
}

#[test]
fn a_page_may_do_nothing_but_be_there() {
    let (mut s, _) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    let asks = [
        WebAsk::Go("https://example.test/".to_owned()),
        WebAsk::Go("file:///etc/passwd".to_owned()),
        WebAsk::Download("https://example.test/a.zip".to_owned()),
        WebAsk::Camera,
        WebAsk::Microphone,
    ];
    for ask in asks {
        assert!(!s.page_asks("#peek-page-1", ask.clone()).unwrap(), "{ask:?}");
    }
    // What it says is heard by nobody.
    let said = WebEvent::Message {
        from: "about:blank".to_owned(),
        text: "{\"type\":\"allow\"}".to_owned(),
    };
    s.page("#peek-page-1", said).unwrap();
    assert!(s.find("#peek-page-1").is_ok());
    assert_eq!(s.pages(), [], "and nothing is sent to it");
}

#[test]
fn a_link_in_a_page_opens_in_the_browser_once_the_user_says_so() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (mut s, _) = open(canvas("html", HTML));
        s.set(size).unwrap();
        s.click("#canvas-run").unwrap();
        let page = "#peek-page-1";
        for link in ["https://example.test/a?b=c", "http://example.test/"] {
            assert!(!s.page_asks(page, WebAsk::Go(link.to_owned())).unwrap(), "never in the preview");
            assert!(s.look().contains(link), "{}", s.look());
            assert_eq!(s.audit(), [], "{size}");
            // Another one meanwhile takes no place of the one that is read.
            s.page_asks(page, WebAsk::Go("https://other.test/".to_owned())).unwrap();
            assert!(!s.look().contains("other.test"));
            assert!(!s.opened().contains(&link.to_owned()), "not before the yes");
            s.click("#peek-yes").unwrap();
            assert_eq!(s.opened().last().map(String::as_str), Some(link));
            assert!(s.find("#peek-yes").is_err() && s.find(page).is_ok());
        }
        assert_eq!(s.opened().len(), 2);
    }
}

#[test]
fn a_page_whose_link_was_refused_asks_no_more_until_it_is_loaded_again() {
    let (mut s, stage) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    let go = |to: &str| WebAsk::Go(format!("https://{to}.test/"));
    s.page_asks("#peek-page-1", go("one")).unwrap();
    s.click("#peek-no").unwrap();
    s.page_asks("#peek-page-1", go("two")).unwrap();
    assert!(s.find("#peek-yes").is_err(), "{}", s.look());
    s.click("#peek-again").unwrap();
    s.page_asks("#peek-page-2", go("three")).unwrap();
    // An answer to the page before is none to this one's question.
    stage.say(Msg::Peek(ngtr_app::Peek::Link(1, true)));
    s.settle();
    assert!(s.find("#peek-yes").is_ok());
    // The question goes with its page.
    s.page("#peek-page-2", WebEvent::Gone).unwrap();
    assert!(s.find("#peek-yes").is_err(), "{}", s.look());
    assert_eq!(s.opened(), Vec::<String>::new());
}

#[test]
fn nothing_but_a_websites_address_is_asked_about() {
    let (mut s, _) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    let web = || "https://example.test/".to_owned();
    let mut asks = vec![
        WebAsk::Window(web()),
        WebAsk::Frame(web()),
        WebAsk::Download(web()),
        WebAsk::Go(format!("{}{}", web(), "a".repeat(8192))),
    ];
    let others = [
        "file:///etc/passwd",
        "mailto:a@example.test",
        "neuralgtr://chat",
        "javascript:alert(1)",
        "data:text/html,x",
        "http://localhost:3000/",
        "http://127.0.0.1/",
        "https://example.test@evil.test/",
        "https://own-1.invalid/inside",
        "",
    ];
    asks.extend(others.map(|a| WebAsk::Go(a.to_owned())));
    for ask in asks {
        assert!(!s.page_asks("#peek-page-1", ask.clone()).unwrap(), "{ask:?}");
        assert!(s.find("#peek-yes").is_err(), "{ask:?}");
    }
    assert_eq!(s.opened(), Vec::<String>::new());
}

#[test]
fn where_there_are_no_pages_it_can_be_saved() {
    let (mut s, _) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    s.page("#peek-page-1", WebEvent::Failed("no web view".to_owned())).unwrap();
    assert!(s.find("#peek-page-1").is_err());
    assert!(s.look().contains("can't show pages here"), "{}", s.look());
    assert!(s.find("#peek-save").is_ok());
    assert_eq!(s.audit(), []);
}

#[test]
fn a_page_that_ended_says_so_and_can_be_loaded_again() {
    let (mut s, _) = open(canvas("html", HTML));
    for size in ["size 1280x860", "size 375x812, dark"] {
        s.set(size).unwrap();
        s.click("#canvas-run").unwrap();
        let page = |s: &mut Session| (1..9).map(|n| format!("#peek-page-{n}")).find(|p| s.find(p).is_ok());
        let first = page(&mut s).expect("a page");
        s.page(&first, WebEvent::Gone).unwrap();
        assert_eq!(page(&mut s), None, "nothing of it is left on the screen");
        assert!(s.look().contains("The page stopped unexpectedly."), "{}", s.look());
        assert!(s.find("#peek-save").is_err(), "this computer can show pages");
        assert_eq!(s.audit(), [], "{size}");
        s.click("#peek-reload").unwrap();
        let next = page(&mut s).expect("a new page");
        assert_ne!(next, first);
        assert!(!s.look().contains("stopped unexpectedly"));
        s.click("#peek-close").unwrap();
    }
}

#[test]
fn a_preview_hears_nothing_of_the_page_before_it() {
    let (mut s, stage) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    s.click("#peek-again").unwrap();
    for late in [WebEvent::Gone, WebEvent::Failed("late".to_owned())] {
        stage.say(Msg::Peek(ngtr_app::Peek::Page(1, late)));
        s.settle();
        assert!(s.find("#peek-page-2").is_ok(), "{}", s.look());
    }
}

#[test]
fn the_canvas_comes_back_in_the_place_of_the_preview() {
    let (mut s, stage) = open(canvas("html", HTML));
    s.set("size 1280x860").unwrap();
    s.click("#canvas-run").unwrap();
    stage.say(Msg::Chat(ngtr_app::ChatAct::Canvas(ngtr_app::Draw::Toggle("Untitled".to_owned()))));
    s.settle();
    assert!(s.find("#canvas-text").is_ok());
    assert!(
        stage.take().iter().all(|o| !format!("{o:?}").contains("canvas.show")),
        "it was open already"
    );
}

#[test]
fn html_in_a_reply_is_previewed_and_drawings_stay_in_it() {
    let mut chats = chats_sample::talk();
    let reply = format!("Here:\n\n```html\n{HTML}\n```\n\n```python\nprint(1)\n```");
    let messages = chats["messages"].as_array_mut().unwrap();
    messages.iter_mut().rfind(|m| m["role"] == "assistant").unwrap()["content"] = json!(reply);
    let (mut s, _) = open(chats);
    s.set("size 1280x860").unwrap();
    assert_eq!(s.look().matches("button \"Preview\"").count(), 1, "{}", s.look());
    s.click("button \"Preview\"").unwrap();
    assert!(s.find("#peek-page-1").is_ok());
    // The chat is still beside it.
    assert!(s.find("#message").is_ok());
    assert_eq!(s.audit(), []);
}

fn shared(artifact: Value) -> Session {
    let call = json!({ "kind": "tool", "id": "a", "callId": "a", "name": "show_artifact", "args": { "path": "r.html" },
        "status": "done", "output": "Shown.", "artifact": artifact });
    let mut view = sample::view();
    view["sessions"]["s4"]["items"] = json!([call]);
    let (desk, _) = sample::desk("en", view);
    let mut s = everglass::test(desk);
    s.set("size 1400x900").unwrap();
    s.click("list-item \"New session\"").unwrap();
    s
}

#[test]
fn a_file_the_agent_shared_opens_beside_the_session() {
    for (size, beside) in [("size 1400x900", true), ("size 1100x700", true), ("size 375x812, dark", false)] {
        let mut s = shared(json!({ "title": "Report", "path": "r.html", "lang": "html", "content": HTML }));
        s.set(size).unwrap();
        // Where there is no room beside the session, its own panel is over it.
        if s.click("#close-panel").is_err() {
            assert!(!beside);
        }
        s.click("button \"Open Report\"").unwrap();
        assert!(s.find("#peek-page-1").is_ok(), "{size}: {}", s.look());
        assert!(s.look().contains("Report"));
        // On a phone it is over everything.
        let edge = s.find("#peek").unwrap().rect.x0;
        assert_eq!(edge > 0.0, beside, "{size}: {edge}");
        assert!(s.find("#session").is_ok(), "{size}");
        assert_eq!(s.audit(), [], "{size}");
    }
}

#[test]
fn markdown_and_pictures_are_drawn_by_the_window() {
    let mut s = shared(json!({ "title": "Notes", "path": "n.md", "lang": "markdown", "content": "# Findings\n\nAll good." }));
    s.click("button \"Open Notes\"").unwrap();
    assert!(s.look().contains("heading \"Findings\""), "{}", s.look());
    let dot = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let mut s = shared(json!({ "title": "Dot", "path": "d.png", "lang": "image", "content": dot }));
    s.click("button \"Open Dot\"").unwrap();
    s.settle();
    assert!(s.look().contains("image \"Dot\""), "{}", s.look());
}

#[test]
fn code_in_a_session_opens_in_the_canvas_beside_it() {
    let mut view = sample::view();
    view["sessions"]["s4"]["items"] = json!([{ "kind": "assistant", "id": "a", "calls": [], "at": 1, "text": "```python\nprint(1)\n```" }]);
    for (size, beside) in [("size 1400x900", true), ("size 800x700", false), ("size 375x812, dark", false)] {
        let (desk, stage) = sample::desk_with("en", view.clone(), Some(chats_sample::talk()));
        let mut s = everglass::test(desk);
        s.set("size 1400x900").unwrap();
        stage.say(Msg::Address(Address::Session("s4".to_owned())));
        s.settle();
        stage.take();
        s.click("button \"Canvas\"").unwrap();
        let sent = stage.take().into_iter().find_map(|o| match o {
            Out::Call(Tag::Chat(_), "chat:command", Some(arg)) if arg["type"] == "canvas" => Some(arg),
            _ => None,
        });
        assert_eq!(
            sent.expect("the host puts it in the canvas")["doc"],
            json!({ "content": "print(1)", "language": "python" })
        );
        let doc = json!({ "seq": 1, "type": "part", "name": "canvas", "value": chats_sample::canvas(true) });
        stage.say(Msg::Notice("chat:event".to_owned(), doc));
        s.set(size).unwrap();
        s.settle();
        // Where there is no room beside the session, its own panel is over it.
        let _ = s.click("#close-panel");
        s.settle();
        stage.take();
        assert!(s.find("#canvas-text").is_ok(), "{size}: {}", s.look());
        assert_eq!(
            s.find("#message").is_ok() && s.find("#canvas").unwrap().rect.x0 > 300.0,
            beside,
            "{size}"
        );
        if beside {
            // With little room the head says less, and nothing in it runs under something else.
            s.set("size 1200x800").unwrap();
            s.settle();
            let _ = s.click("#close-panel");
            s.settle();
            stage.take();
            assert!(!s.look().contains("no sandbox"), "{}", s.look());
            let (folder, runs) = (s.find("#reveal").unwrap().rect, s.find("#running-models").unwrap().rect);
            assert!(folder.x1 <= runs.x0, "{folder:?} {runs:?}");
        }
        assert_eq!(s.audit(), [], "{size}");
        s.click("#canvas-close").unwrap();
        let shut = |o: Out| matches!(o, Out::Call(_, _, Some(arg)) if arg["type"] == "canvas.show" && arg["on"] == false);
        assert!(stage.take().into_iter().any(shut), "{size}");
    }
}

#[test]
fn a_window_beside_the_main_one_has_no_canvas() {
    let mut view = sample::view();
    view["sessions"]["s4"]["items"] = json!([{ "kind": "assistant", "id": "a", "calls": [], "at": 1, "text": "```python\nprint(1)\n```" }]);
    let (desk, _) = sample::desk("en", view);
    let mut s = everglass::test(desk);
    s.set("size 1400x900").unwrap();
    s.click("list-item \"New session\"").unwrap();
    s.settle();
    assert!(s.look().contains("print(1)"));
    assert!(s.find("button \"Canvas\"").is_err(), "nothing there could show it");
}
