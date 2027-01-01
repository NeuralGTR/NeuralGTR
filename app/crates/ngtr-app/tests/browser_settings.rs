//! Settings, Browser (docs/product/code.md#the-browser-profile).

use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Out, Tag, WebAsk, chats_sample};
use serde_json::{Value, json};

fn asks(stage: &Stage) -> Vec<(WebAsk, Value)> {
    let of = |o| match o {
        Out::Call(Tag::Chat(ChatAsked::Web(ask)), "code:browser-view", arg) => Some((ask, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

fn reply(s: &mut Session, stage: &Stage, ask: WebAsk, answer: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::Web(ask)), answer));
    s.settle();
}

fn info(sites: Value, permissions: Value) -> Value {
    let engines = json!([{ "id": "duckduckgo", "name": "DuckDuckGo" }, { "id": "google", "name": "Google" }]);
    json!({ "engine": "duckduckgo", "engines": engines, "sites": sites, "permissions": permissions })
}

/// Settings, with what the host says of the browser.
fn settings(info: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    s.click("#to-settings").unwrap();
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "settings" }))]);
    reply(&mut s, &stage, WebAsk::Settings, Ok(info));
    (s, stage)
}

fn full() -> Value {
    let sites = json!([
        { "site": "https://example.com", "always": true, "project": "p1", "name": "shop" },
        { "site": "https://docs.example.org", "always": false, "project": "p2", "name": "notes" },
    ]);
    info(
        sites,
        json!([{ "site": "https://example.com", "permission": "microphone", "allowed": false }]),
    )
}

#[test]
fn there_is_no_section_where_no_website_opens() {
    let (mut s, stage) = settings(Value::Null);
    assert!(s.find("tab \"Browser\"").is_err());
    // Nor where the host couldn't say.
    reply(&mut s, &stage, WebAsk::Settings, Err("gone".into()));
    assert!(s.find("tab \"Browser\"").is_err());
}

#[test]
fn the_agents_browser_speaks_of_websites_only_where_they_open() {
    for (info, opens) in [(Value::Null, false), (full(), true)] {
        let (mut s, _stage) = settings(info);
        s.click("tab \"Code\"").unwrap();
        s.settle();
        assert!(s.find("#code-browser").is_ok());
        let look = s.look();
        assert_eq!(look.contains("asks before it uses a website"), opens);
        assert_eq!(look.contains("Websites open in your own browser."), !opens);
    }
}

#[test]
fn what_was_allowed_can_be_taken_back() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    // Read again as it opens: a site may have been allowed since. Other browsers are looked for only now.
    let asked = asks(&stage);
    assert_eq!(asked[0], (WebAsk::Settings, json!({ "op": "settings" })));
    assert_eq!(asked[1], (WebAsk::Sources, json!({ "op": "import-sources" })));
    assert_eq!(asked.len(), if cfg!(target_os = "macos") { 3 } else { 2 });
    let look = s.look();
    for words in [
        "example.com",
        "shop · Always",
        "notes · Until you quit",
        "May not use the microphone",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
    s.click("button \"Remove docs.example.org\"").unwrap();
    s.settle();
    let gone = json!({ "op": "forget-site", "site": "https://docs.example.org", "of": "p2" });
    assert_eq!(asks(&stage), [(WebAsk::Settings, gone)]);
    s.click("button \"Ask again for example.com\"").unwrap();
    s.settle();
    let again = json!({ "op": "forget-permission", "site": "https://example.com", "permission": "microphone" });
    assert_eq!(asks(&stage), [(WebAsk::Settings, again)]);
    reply(&mut s, &stage, WebAsk::Settings, Ok(info(json!([]), json!([]))));
    let look = s.look();
    assert!(look.contains("None yet."), "{look}");
    assert!(look.contains("No website has asked for anything."), "{look}");
}

#[test]
fn another_search_engine_is_kept_by_the_host() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    stage.take();
    s.click("#browser-engine").unwrap();
    s.click("list-box-option \"Google\"").unwrap();
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "engine", "engine": "google" }))]);
    reply(&mut s, &stage, WebAsk::Settings, Err("The disk is full.".into()));
    // Why it wasn't kept is said, and what there was stays.
    let look = s.look();
    assert!(look.contains("The disk is full."), "{look}");
    s.find("combo-box \"Search engine: DuckDuckGo\"").unwrap();
}

/// The setup of the first start, at what is switched on.
fn setup(language: &str, size: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with(language, sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    let welcome = json!({ "pick": null, "missing": null, "working": false, "error": null });
    let part = json!({ "seq": 1, "type": "part", "name": "welcome", "value": welcome });
    stage.say(Msg::Notice("chat:event".to_owned(), part));
    s.settle();
    s.click("#setup-on").unwrap();
    stage.take();
    s.click("#setup-without").unwrap();
    s.settle();
    (s, stage)
}

#[test]
fn the_first_start_asks_which_search_engine() {
    let (mut s, stage) = setup("en", "size 1280x860");
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "settings" }))]);
    assert!(s.find("#browser-engine").is_err(), "not before the host says which there are");
    let mut told = info(json!([]), json!([]));
    told["engine"] = json!("google");
    reply(&mut s, &stage, WebAsk::Settings, Ok(told));
    s.find("combo-box \"Search engine: Google\"").unwrap();

    s.click("#browser-engine").unwrap();
    s.click("list-box-option \"DuckDuckGo\"").unwrap();
    s.settle();
    assert_eq!(
        asks(&stage),
        [(WebAsk::Settings, json!({ "op": "engine", "engine": "duckduckgo" }))]
    );
    reply(&mut s, &stage, WebAsk::Settings, Ok(info(json!([]), json!([]))));
    s.find("combo-box \"Search engine: DuckDuckGo\"").unwrap();

    // Where no website opens there is nothing to choose.
    reply(&mut s, &stage, WebAsk::Settings, Ok(Value::Null));
    assert!(s.find("#browser-engine").is_err());
}

#[test]
fn the_setups_search_engine_can_be_read_everywhere() {
    let mut bad = Vec::new();
    for language in ["en", "de", "ja"] {
        for size in ["size 1280x860", "size 375x812, dark"] {
            let (mut s, stage) = setup(language, size);
            reply(&mut s, &stage, WebAsk::Settings, Ok(info(json!([]), json!([]))));
            bad.extend(s.audit().into_iter().map(|f| format!("{language} {size}: {f:?}")));
            s.click("#browser-engine").unwrap();
            s.settle();
            bad.extend(s.audit().into_iter().map(|f| format!("{language} {size}, open: {f:?}")));
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn clearing_is_asked_for_once_and_says_so_only_when_it_was_done() {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    stage.take();
    s.click("#browser-clear").unwrap();
    let _ = s.click("#browser-clear");
    s.settle();
    assert_eq!(asks(&stage), [(WebAsk::Clear, json!({ "op": "clear" }))]);
    // The user said no in the host's own question.
    reply(&mut s, &stage, WebAsk::Clear, Ok(json!({ "cleared": false })));
    assert!(s.find("label \"Cleared.\"").is_err());
    assert!(asks(&stage).is_empty());
    s.click("#browser-clear").unwrap();
    s.settle();
    stage.take();
    reply(&mut s, &stage, WebAsk::Clear, Ok(json!({ "cleared": true })));
    assert!(s.look().contains("Cleared."));
    // What is left is read again.
    assert_eq!(asks(&stage), [(WebAsk::Settings, json!({ "op": "settings" }))]);
}

/// The section, where Chrome can be brought over from and Edge can't.
fn importing() -> (Session, Stage) {
    let (mut s, stage) = settings(full());
    s.click("tab \"Browser\"").unwrap();
    s.settle();
    stage.take();
    let sources = json!([{ "id": "chrome", "name": "Chrome", "blocked": null }, { "id": "edge", "name": "Edge", "blocked": "appBound" }]);
    reply(&mut s, &stage, WebAsk::Sources, Ok(sources));
    (s, stage)
}

fn step(s: &mut Session, what: &str) {
    s.click(what).unwrap_or_else(|e| panic!("{what}: {e}\n{}", s.look()));
    s.settle();
}

fn sites() -> Value {
    let many: Vec<Value> = (0..30).map(|i| json!({ "site": format!("s{i}.example"), "cookies": 1 })).collect();
    json!({ "status": "sites", "browser": "chrome", "profiles": [
        { "id": "Default", "name": "Me", "sites": [{ "site": "bank.example", "cookies": 3 }, { "site": "news.example", "cookies": 1 }] },
        { "id": "Profile 1", "name": "Work", "sites": many },
    ] })
}

#[test]
fn sign_ins_are_brought_over_for_the_sites_that_were_ticked() {
    let (mut s, stage) = importing();
    let look = s.look();
    assert!(look.contains("Edge protects its cookies on Windows"), "{look}");
    assert!(s.find("#import-edge").is_err());
    step(&mut s, "#import-chrome");
    assert_eq!(
        asks(&stage),
        [(WebAsk::Look(1), json!({ "op": "import-look", "browser": "chrome" }))]
    );
    assert!(s.click("#import-chrome").is_err() || asks(&stage).is_empty(), "one at a time");
    reply(&mut s, &stage, WebAsk::Look(9), Ok(sites()));
    assert!(s.find("#import-filter").is_err(), "an answer to something else");
    reply(&mut s, &stage, WebAsk::Look(1), Ok(sites()));
    for size in ["size 1200x800", "size 375x812, dark", "size 375x700, text 1.5"] {
        s.set(size).unwrap();
        s.settle();
        let found = s.audit_everywhere();
        assert!(found.is_empty(), "{size}: {found:#?}");
    }
    s.set("size 1200x800, no dark, text 1").unwrap();
    s.settle();
    step(&mut s, "check-box \"news.example, 1 cookie\"");
    // Another profile has other sites, and nothing is ticked there.
    step(&mut s, "#import-profile");
    step(&mut s, "list-box-option \"Work\"");
    assert!(s.look().contains("button \"Import\""), "{}", s.look());
    step(&mut s, "#import-profile");
    step(&mut s, "list-box-option \"Me\"");
    s.fill("#import-filter", "BANK").unwrap();
    s.settle();
    assert!(s.find("#import-site-news.example").is_err());
    step(&mut s, "check-box \"bank.example, 3 cookies\"");
    step(&mut s, "button \"Import 1 site\"");
    let op = json!({ "op": "import", "browser": "chrome", "profile": "Default", "sites": ["bank.example"] });
    assert_eq!(asks(&stage), [(WebAsk::Import(2), op)]);
    reply(
        &mut s,
        &stage,
        WebAsk::Import(2),
        Ok(json!({ "status": "done", "imported": 2, "skipped": 1 })),
    );
    let look = s.look();
    assert!(look.contains("Imported 2 cookies from Chrome. 1 couldn’t be copied"), "{look}");
}

#[test]
fn a_no_or_a_reason_ends_the_import() {
    let (mut s, stage) = importing();
    step(&mut s, "#import-chrome");
    reply(&mut s, &stage, WebAsk::Look(1), Ok(json!({ "status": "refused" })));
    s.find("button \"Choose sites from Chrome\"").unwrap();
    step(&mut s, "#import-chrome");
    reply(
        &mut s,
        &stage,
        WebAsk::Look(2),
        Ok(json!({ "status": "blocked", "reason": "keychain" })),
    );
    assert!(s.look().contains("didn’t give NeuralGTR Chrome’s key"), "{}", s.look());
    step(&mut s, "#import-chrome");
    reply(&mut s, &stage, WebAsk::Look(3), Err("It broke.".into()));
    assert!(s.look().contains("It broke."));
    step(&mut s, "#import-chrome");
    reply(&mut s, &stage, WebAsk::Look(4), Ok(sites()));
    step(&mut s, "#import-cancel");
    assert!(s.find("#import-filter").is_err());
}

#[test]
fn no_more_sites_are_ticked_than_the_host_takes() {
    let (mut s, stage) = importing();
    step(&mut s, "#import-chrome");
    reply(&mut s, &stage, WebAsk::Look(1), Ok(sites()));
    step(&mut s, "#import-profile");
    step(&mut s, "list-box-option \"Work\"");
    for i in 0..25 {
        step(&mut s, &format!("#import-site-s{i}.example"));
    }
    let _ = s.click("#import-site-s26.example");
    s.settle();
    s.find("button \"Import 25 sites\"").unwrap();
}

#[test]
#[cfg(target_os = "macos")]
fn extensions_are_added_and_removed_by_the_host() {
    let (mut s, stage) = importing();
    let one = |failed: bool| json!([{ "id": "x1", "name": "Reader", "version": "1.2", "on": true, "failed": failed, "changed": false, "everySite": false, "sites": ["https://a.test/*"], "more": 2 }]);
    // The host takes none as long as they get past the proxy.
    reply(&mut s, &stage, WebAsk::Extensions, Ok(Value::Null));
    assert!(s.find("#add-extension").is_err());
    reply(&mut s, &stage, WebAsk::Extensions, Ok(json!([])));
    step(&mut s, "#add-extension");
    let _ = s.click("#add-extension");
    assert_eq!(asks(&stage), [(WebAsk::Extensions, json!({ "op": "extension-add" }))]);
    reply(&mut s, &stage, WebAsk::Extensions, Ok(one(false)));
    let may = "Version 1.2 · Reads and changes https://a.test/* and 2 more";
    assert!(s.look().contains(may), "{}", s.look());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:#?}");
    step(&mut s, "#extension-on-x1");
    assert_eq!(
        asks(&stage),
        [(WebAsk::Extensions, json!({ "op": "extension-switch", "id": "x1", "on": false }))]
    );
    // One at a time, as each loads the open websites again.
    let _ = s.click("button \"Remove Reader\"");
    assert_eq!(asks(&stage), []);
    let mut off = one(false);
    off[0]["on"] = false.into();
    off[0]["everySite"] = true.into();
    reply(&mut s, &stage, WebAsk::Extensions, Ok(off));
    assert!(s.look().contains("every website you open"), "{}", s.look());
    step(&mut s, "button \"Remove Reader\"");
    assert_eq!(
        asks(&stage),
        [(WebAsk::Extensions, json!({ "op": "extension-remove", "id": "x1" }))]
    );
    reply(&mut s, &stage, WebAsk::Extensions, Err("In use.".into()));
    assert!(s.look().contains("In use.") && s.look().contains("Reader"), "{}", s.look());
    reply(&mut s, &stage, WebAsk::Extensions, Ok(one(true)));
    assert!(s.look().contains("Couldn’t be loaded."), "{}", s.look());
}
