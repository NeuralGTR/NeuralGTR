//! The panel's Browser tab: the user's own servers, and that a page there gets nowhere else.

use everglass::agent::Session;
use everglass::prelude::*;
use ngtr_app::sample::{self, Stage};

fn open(size: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    s.settle();
    press(&mut s, "#side-browser");
    (s, stage)
}

fn press(s: &mut Session, what: &str) {
    s.click(what).unwrap();
    s.settle();
}

fn go(s: &mut Session, address: &str) {
    s.fill("#browser-address", address).unwrap();
    s.step("key Enter").unwrap();
    s.settle();
}

fn at(url: &str, loading: bool) -> WebEvent {
    WebEvent::At(everglass::WebAt {
        url: url.into(),
        loading,
        ..Default::default()
    })
}

/// The page is there.
fn arrives(s: &mut Session, page: &str, url: &str, title: &str) {
    for event in [at(url, true), at(url, false), WebEvent::Loaded, WebEvent::Title(title.into())] {
        s.page(page, event).unwrap();
    }
}

#[test]
fn a_port_opens_the_users_own_server_in_a_tab() {
    for size in ["size 1280x860", "size 1100x720, dark", "size 375x812"] {
        let (mut s, _) = open(size);
        assert!(s.look().contains("localhost:3000 or just 3000"), "{size}: {}", s.look());
        assert_eq!(s.audit(), [], "{size}");
        go(&mut s, "3000");
        arrives(&mut s, "#browser-page-1", "http://localhost:3000/", "My shop");
        let page = s.find("#browser-page-1").unwrap().rect;
        assert!(page.width() > 300.0 && page.height() > 300.0, "{size}: {page:?}");
        assert!(s.look().contains("My shop"));
        s.fill("#browser-address", "half an add").unwrap();
        s.step("key Escape").unwrap();
        s.settle();
        assert_eq!(s.find("#browser-address").unwrap().value.as_deref(), Some("http://localhost:3000"));
        assert_eq!(s.audit(), [], "{size}");
    }
}

#[test]
fn a_page_goes_nowhere_but_this_computer() {
    let (mut s, _) = open("size 1280x860");
    go(&mut s, "localhost:3000");
    let page = "#browser-page-1";
    arrives(&mut s, page, "http://localhost:3000/", "My shop");
    assert!(s.page_asks(page, WebAsk::Go("http://127.0.0.1:4000/".into())).unwrap());
    for ask in [
        WebAsk::Go("https://example.com/".into()),
        WebAsk::Go("http://192.168.1.1/".into()),
        WebAsk::Go("file:///etc/passwd".into()),
        WebAsk::Download("http://localhost:3000/x.zip".into()),
        WebAsk::Camera,
        WebAsk::Microphone,
        WebAsk::Other("Notifications".into()),
    ] {
        assert!(!s.page_asks(page, ask.clone()).unwrap(), "{ask:?}");
    }
    assert!(s.find(page).unwrap().rect.height() > 300.0, "and the page stays");
    // A window it wants: another page of this computer comes in its place, a website opens nothing.
    s.page(page, WebEvent::Window("https://example.com/".into())).unwrap();
    assert_eq!(s.pages(), []);
    s.page(page, WebEvent::Window("http://localhost:3000/more".into())).unwrap();
    assert_eq!(s.pages(), [WebDo::Go("http://localhost:3000/more".into())]);
    // Were it somewhere else all the same, it would not be shown, nor its address as one of here.
    s.page(page, at("https://example.com/", false)).unwrap();
    assert_eq!(s.find(page).unwrap().rect.height(), 0.0);
    assert!(s.look().contains("Websites open in your own browser"), "{}", s.look());
}

#[test]
fn a_website_opens_outside_and_only_when_pressed() {
    let (mut s, _) = open("size 1280x860");
    go(&mut s, "example.com/a");
    assert!(s.look().contains("example.com isn’t one of them"), "{}", s.look());
    assert!(s.find("#browser-page-1").is_err(), "no page is made for it");
    assert_eq!(s.opened(), [] as [&str; 0]);
    press(&mut s, "#browser-outside");
    assert_eq!(s.opened(), ["https://example.com/a"]);
    go(&mut s, "javascript:alert(1)");
    assert!(s.look().contains("doesn’t open that kind of address"), "{}", s.look());
    assert!(s.find("#browser-page-1").is_err());
}

#[test]
fn tabs_go_on_beside_each_other() {
    let (mut s, _) = open("size 1280x860");
    go(&mut s, "3000");
    arrives(&mut s, "#browser-page-1", "http://localhost:3000/", "One");
    press(&mut s, "#browser-new");
    go(&mut s, "4000");
    arrives(&mut s, "#browser-page-2", "http://localhost:4000/", "Two");
    let tall = |s: &mut Session, p: &str| s.find(p).unwrap().rect.height();
    assert_eq!(tall(&mut s, "#browser-page-1"), 0.0, "out of sight and still there");
    press(&mut s, "#browser-tab-1-name");
    assert!(tall(&mut s, "#browser-page-1") > 300.0);
    // Another part of the panel leaves both as they are.
    press(&mut s, "#side-files");
    assert_eq!(tall(&mut s, "#browser-page-1"), 0.0);
    press(&mut s, "#side-browser");
    press(&mut s, "#browser-tab-1-close");
    assert!(s.find("#browser-page-1").is_err());
    assert!(tall(&mut s, "#browser-page-2") > 300.0);
}

#[test]
fn a_server_that_isnt_there_can_be_tried_again() {
    let (mut s, _) = open("size 1280x860");
    go(&mut s, "3000");
    s.page("#browser-page-1", at("http://localhost:3000/", true)).unwrap();
    s.page("#browser-page-1", at("", false)).unwrap();
    assert!(s.look().contains("localhost:3000 didn’t load"), "{}", s.look());
    press(&mut s, "#browser-again");
    assert_eq!(s.pages(), [WebDo::Go("http://localhost:3000/".into())]);
    arrives(&mut s, "#browser-page-1", "http://localhost:3000/", "My shop");
    assert!(!s.look().contains("didn’t load"));
}

#[test]
fn a_system_without_web_views_says_so() {
    let (mut s, _) = open("size 1280x860");
    go(&mut s, "3000");
    s.page("#browser-page-1", WebEvent::Failed("none".into())).unwrap();
    assert!(s.look().contains("can't show pages here"), "{}", s.look());
    assert!(s.find("#browser-page-1").is_err());
}
