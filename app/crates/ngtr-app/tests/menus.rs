//! The menu bar (`src/menus.rs`), and the app without its window (`src/life.rs`).

use everglass::agent::Session;
use ngtr_app::{Msg, Out, chats_sample, sample};
use ngtr_protocol::Ask;
use serde_json::json;

fn menus(s: &mut Session) -> String {
    let look = s.look();
    look.lines().find(|l| l.starts_with("menus ")).unwrap_or_default().to_owned()
}

#[test]
fn an_item_does_what_its_key_does_where_the_user_is() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    let sent = |s: &mut Session, step: &str| {
        s.step(step).unwrap();
        s.settle();
        format!("{:?}", stage.take())
    };
    for (item, key) in [
        ("File > New Chat", "primary+o"),
        ("File > New Chat", "primary+n"),
        ("File > New Private Chat", "primary+shift+p"),
    ] {
        let by_menu = sent(&mut s, &format!("choose {item}"));
        assert!(by_menu.contains("chat:command"), "{by_menu}");
        assert_eq!(by_menu, sent(&mut s, &format!("key {key}")), "{item}");
    }
    let bar = menus(&mut s);
    for item in ["New Tab", "Reopen Closed Tab"] {
        assert!(bar.contains(&format!("File > {item} (disabled)")), "tabs are Code's: {bar}");
    }
    for (item, key, shown) in [
        ("File > Search Chats…", "primary+k", "Search chats"),
        ("Help > Keyboard Shortcuts", "primary+/", "Keyboard shortcuts"),
    ] {
        let at_first = s.look();
        s.step(&format!("choose {item}")).unwrap();
        s.settle();
        let by_menu = s.look();
        assert!(by_menu != at_first && by_menu.contains(shown), "{by_menu}");
        s.key("escape").unwrap();
        s.settle();
        s.key(key).unwrap();
        s.settle();
        assert_eq!(by_menu, s.look(), "{item}");
        s.key("escape").unwrap();
        s.settle();
    }
    stage.take();
    s.step("choose File > Open Code").unwrap();
    s.settle();
    assert!(s.find("#to-chats").is_ok(), "{}", s.look());
    stage.take();
    let new = sent(&mut s, "choose File > New Chat");
    assert!(!new.contains("chat:command"), "{new}");
    s.step("choose File > New Private Chat").unwrap();
    s.settle();
    assert!(s.find("#to-code").is_ok(), "{}", s.look());
}

#[test]
fn it_shows_the_users_own_keys_and_none_while_new_ones_are_asked() {
    let (desk, _) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    let keys = |s: &mut Session| format!("{:?}", s.app().menus());
    let bar = keys(&mut s);
    // Control is the primary key itself, but on a Mac.
    let next = if cfg!(target_os = "macos") { "\"ctrl+tab" } else { "\"primary+tab" };
    assert!(bar.contains("primary+j") && bar.contains(next), "{bar}");
    assert!(!bar.contains("\"primary+shift+t\"") && !bar.contains("mod+"), "{bar}");
    s.step("choose Help > Keyboard Shortcuts").unwrap();
    s.settle();
    s.click("#keys-sidebar").unwrap();
    s.settle();
    // Those of the text and the window stay.
    let left = keys(&mut s);
    assert!(
        !left.contains("primary+j") && !left.contains("primary+n") && left.contains("primary+c"),
        "{left}"
    );
}

#[test]
fn troubleshooting_is_the_hosts() {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    s.step("choose Help > Troubleshooting > Save Bug Report…").unwrap();
    let out = stage.take();
    assert!(
        matches!(&out[..], [Out::Call(_, "app:troubleshoot", Some(a))] if a["do"] == "report"),
        "{out:?}"
    );
}

#[test]
fn every_language_has_the_words() {
    for language in ngtr_app::words::Words::locales() {
        let (desk, _) = sample::desk(language, sample::view());
        let mut s = everglass::test(desk);
        s.settle();
        let bar = menus(&mut s);
        assert!(!bar.is_empty() && !bar.contains("desktop."), "{language}: {bar}");
    }
}

#[test]
fn the_window_goes_and_the_app_stays_while_something_runs() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    let work = |s: &mut Session, running: u32| {
        let work = json!({ "running": running, "automations": 0, "sharing": false });
        stage.say(Msg::Notice("app:work".to_owned(), work));
        s.settle();
    };
    work(&mut s, 1);
    // There is no tab to close in the chats, so it is the window's key.
    for close in ["close", "choose File > Close Window", "choose File > Close Tab"] {
        s.step(close).unwrap();
        s.settle();
        assert!(s.hidden() && !s.ended(), "{close}");
        s.step("tray Open NeuralGTR").unwrap();
        s.settle();
        assert!(!s.hidden(), "{close}");
    }
    s.step("close").unwrap();
    s.settle();
    // As with a click in the Dock: the app knows it has its window, so the last turn's end doesn't end it.
    s.step("show").unwrap();
    s.settle();
    work(&mut s, 0);
    assert!(!s.hidden() && !s.ended());
    work(&mut s, 1);
    s.step("close").unwrap();
    s.settle();
    // As when the app is started a second time.
    stage.say(Msg::Asked(7, Ask::ShowWindow { session: None }));
    s.settle();
    assert!(!s.hidden());
    s.step("tray Quit and stop running turns").unwrap();
    assert!(s.ended());
}

#[test]
fn updates_are_looked_for_in_about() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    let own = if cfg!(target_os = "macos") { "App" } else { "File" };
    s.step(&format!("choose {own} > Check for Updates…")).unwrap();
    s.settle();
    let out = format!("{:?}", stage.take());
    assert!(out.contains("updates:check"), "{out}");
    assert!(s.look().contains("0.3.0"), "{}", s.look());
}

#[test]
fn the_edit_menu_pastes_plainly_deletes_and_reads_aloud() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    s.fill("#message", "one two").unwrap();
    s.step("choose Edit > Select All").unwrap();
    s.step("choose Edit > Copy").unwrap();
    s.step("choose Edit > Delete").unwrap();
    assert_eq!(s.find("#message").unwrap().value.as_deref(), Some(""));
    s.step("choose Edit > Paste and Match Style").unwrap();
    assert_eq!(s.find("#message").unwrap().value.as_deref(), Some("one two"));
    let mac = cfg!(target_os = "macos");
    assert_eq!(s.step("choose Edit > Speech > Start Speaking").is_ok(), mac);
    assert_eq!(s.said().len(), usize::from(mac));
    // The host says whether a notification makes a sound.
    for (id, silent) in [(1, false), (2, true)] {
        let (title, body) = (format!("Note {id}"), "Done.".to_owned());
        stage.say(Msg::Asked(id, Ask::Notify { title, body, silent }));
        s.settle();
        assert_eq!(s.notices().last().unwrap().quiet, silent);
    }
}
