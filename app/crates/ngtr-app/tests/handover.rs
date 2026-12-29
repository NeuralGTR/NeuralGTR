//! Bringing the Electron app's data over (docs/product/desktop-core.md#from-the-electron-app): what the window offers,
//! asks of the host and shows.

use everglass::accesskit::{Action, ActionRequest, NodeId, TreeId};
use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{ChatAsked, Msg, Out, Tag, chats_sample};
use ngtr_client::State;
use serde_json::{Value, json};

const STATE: &str = "handover:state";

fn open(lang: &str, state: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with(lang, sample::view(), Some(chats_sample::start()));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    tell(&mut s, &stage, state);
    (s, stage)
}

fn tell(s: &mut Session, stage: &Stage, state: Value) {
    stage.say(Msg::Notice(STATE.into(), state));
    s.settle();
}

fn press(s: &mut Session, what: &str) {
    s.click(what).unwrap();
    s.settle();
}

/// What was asked of the host about it.
fn asked(stage: &Stage) -> Vec<&'static str> {
    let of = |o| match o {
        Out::Call(Tag::Chat(ChatAsked::Handover), channel, None) => Some(channel),
        _ => None,
    };
    stage.take().into_iter().filter_map(of).collect()
}

fn ready(offer: bool) -> Value {
    json!({ "status": "ready", "offer": offer, "before": false })
}

fn result() -> Value {
    json!({ "status": "done", "result": {
        "added": [{ "kind": "chats", "count": 4012 }, { "kind": "projects", "count": 1 }, { "kind": "settings", "count": 1 }, { "kind": "models", "count": 2 },
            { "kind": "servers", "count": 1, "names": ["docs: https://docs.example/mcp"] }],
        "already": [{ "kind": "memories", "count": 3 }],
        "skipped": [
            { "kind": "chats", "name": "Trip to Lisbon", "why": "unreadable" },
            { "kind": "files", "count": 2, "why": "tooLarge" },
            { "kind": "memories", "name": "Likes tea", "why": "full" },
        ],
        "again": [{ "what": "account", "name": null }, { "what": "provider", "name": "Mistral" }, { "what": "server", "name": "notes" },
            { "what": "model", "name": "Tiny" }, { "what": "own", "name": "Poet" }, { "what": "mlx", "name": "" }, { "what": "engine", "name": "CUDA" }],
    } })
}

const DIALOG: &str = "dialog \"Copy your data\"";

#[test]
fn it_is_offered_once_and_stays_in_settings() {
    let (mut s, stage) = open("en", ready(true));
    s.find(DIALOG).unwrap();
    press(&mut s, "button \"Not now\"");
    assert_eq!(asked(&stage), ["handover:later"]);
    assert!(s.find(DIALOG).is_err());
    // The host says so too, and it isn't asked again.
    tell(&mut s, &stage, ready(false));
    assert!(s.find(DIALOG).is_err());

    press(&mut s, "#to-settings");
    press(&mut s, "tab \"Your data\"");
    press(&mut s, "button \"Copy…\"");
    s.find(DIALOG).unwrap();
    stage.take();
    press(&mut s, "button \"Copy\"");
    assert_eq!(asked(&stage), ["handover:start"]);
}

/// What a screen reader found on the first screen is still there to press once the chats have come.
#[test]
fn a_press_reaches_it_when_the_chats_come_after_it() {
    let (desk, stage) = sample::desk_with("en", sample::view(), None);
    let mut s = everglass::test(desk);
    s.settle();
    tell(&mut s, &stage, ready(true));
    let copy = s.find("#handover-yes").unwrap().id;
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::State), Ok(chats_sample::start())));
    s.settle();
    s.find("list \"Chat history\"").unwrap();
    stage.take();
    s.app().access(ActionRequest {
        action: Action::Click,
        target_tree: TreeId::ROOT,
        target_node: NodeId(copy),
        data: None,
    });
    s.settle();
    assert_eq!(asked(&stage), ["handover:start"]);
}

#[test]
fn code_alone_can_come_without_the_other_app() {
    let (mut s, stage) = open("en", json!({ "status": "ready", "offer": true, "before": false, "code": true }));
    let look = s.look();
    assert!(
        look.contains("Your chats, projects, memories") && look.contains("can be copied without it"),
        "{look}"
    );
    press(&mut s, "button \"Copy only Code\"");
    let asked: Vec<_> = stage
        .take()
        .into_iter()
        .filter_map(|o| match o {
            Out::Call(Tag::Chat(ChatAsked::Handover), channel, arg) => Some((channel, arg)),
            _ => None,
        })
        .collect();
    assert_eq!(asked, [("handover:start", Some(json!({ "code": true })))]);

    // Where there is nothing of it to read, it isn't offered.
    let (mut s, _) = open("en", json!({ "status": "ready", "offer": true, "before": false, "code": false }));
    assert!(s.find("#handover-code").is_err());
}

#[test]
fn nothing_shows_where_there_is_no_other_app() {
    let (mut s, stage) = open("en", json!({ "status": "off" }));
    assert!(s.find(DIALOG).is_err());
    press(&mut s, "#to-settings");
    press(&mut s, "tab \"Your data\"");
    assert!(s.find("#handover-open").is_err());
    // A state of a newer host reads as none.
    tell(&mut s, &stage, json!({ "status": "soon" }));
    assert!(s.find("#handover-open").is_err());
}

#[test]
fn it_can_be_stopped_until_things_are_added() {
    let (mut s, stage) = open("en", json!({ "status": "ready", "offer": true, "before": true }));
    assert!(s.look().contains("This time only what is new comes over."));
    tell(&mut s, &stage, json!({ "status": "waiting", "until": 1_800_000_000_000_i64 }));
    assert!(s.look().contains("Confirm it in the other app"));
    tell(
        &mut s,
        &stage,
        json!({ "status": "receiving", "kind": "chats", "items": 1200, "of": 4000, "bytes": 1, "ofBytes": 9 }),
    );
    let look = s.look();
    assert!(look.contains("Copying chats") && look.contains("1,200 of 4,000"), "{look}");
    press(&mut s, "button \"Stop\"");
    assert_eq!(asked(&stage), ["handover:stop"]);

    tell(&mut s, &stage, json!({ "status": "adding", "waits": true }));
    s.find("button \"Stop\"").unwrap();
    tell(&mut s, &stage, json!({ "status": "adding", "waits": false }));
    assert!(s.find("button \"Stop\"").is_err());
}

#[test]
fn it_is_there_while_the_chats_start_again() {
    let (mut s, stage) = open("en", json!({ "status": "ready", "offer": true }));
    tell(&mut s, &stage, json!({ "status": "adding" }));
    stage.say(Msg::Notice(ngtr_chat::RESET.into(), Value::Null));
    s.settle();
    s.find(DIALOG).unwrap();
    assert_eq!(asked(&stage), [STATE]);
    tell(&mut s, &stage, result());
    assert!(s.look().contains("Almost everything is here."));
}

#[test]
fn it_is_there_while_the_host_starts_again() {
    let (mut s, stage) = open("en", ready(true));
    tell(&mut s, &stage, json!({ "status": "adding" }));
    stage.say(Msg::State(State::Connecting { attempt: 1 }));
    s.settle();
    s.find(DIALOG).unwrap();
    stage.take();
    stage.say(Msg::State(State::Live { attempt: 1 }));
    s.settle();
    // The answer to this is how it ended.
    assert_eq!(asked(&stage), [STATE]);
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::Handover), Ok(result())));
    s.settle();
    assert!(s.look().contains("4,012 chats"));
}

#[test]
fn put_away_it_goes_on_and_says_how_it_ended() {
    let (mut s, stage) = open("en", ready(true));
    let coming = |n| json!({ "status": "receiving", "kind": "files", "items": n, "of": 9 });
    tell(&mut s, &stage, coming(1));
    press(&mut s, "button \"Close copy your data\"");
    assert_eq!(asked(&stage), Vec::<&str>::new());
    tell(&mut s, &stage, coming(2));
    assert!(s.find(DIALOG).is_err());

    tell(&mut s, &stage, result());
    let look = s.look();
    for words in [
        "4,012 chats",
        "1 project",
        "Already here and left as they were: 3 memories",
        "Trip to Lisbon: couldn't be read",
        "2 files: too large",
        "Likes tea: no room for more here",
        "Sign in to your account",
        "Mistral: enter its key again",
        "notes: check this MCP server and turn it on",
        "2 local models",
        "1 MCP server",
        "docs: https://docs.example/mcp",
        "Tiny: get it again in Settings → Models",
        "Poet: make this model again",
        "MLX engine: install it in Settings → Models",
        "CUDA engine: get it in Settings → Models",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    press(&mut s, "button \"Done\"");
    assert_eq!(asked(&stage), ["handover:seen"]);
    assert!(s.find(DIALOG).is_err());
}

#[test]
fn many_that_could_not_come_are_not_a_line_each() {
    let mut missed = vec![json!({ "kind": "files", "why": "unreadable" }); 40];
    missed.extend((0..130).map(|i| json!({ "kind": "chats", "name": format!("Chat {i}."), "why": "shared" })));
    let result = json!({ "added": [], "already": [], "missed": missed, "again": [] });
    let (mut s, _stage) = open("en", json!({ "status": "done", "result": result }));
    let look = s.look();
    for words in [
        "40 files: couldn't be read",
        "Chat 99.: shared with others",
        "30 chats: shared with others",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(!look.contains("Chat 100."), "{look}");
}

#[test]
fn every_way_it_can_fail_is_said_and_can_be_tried_again() {
    let (mut s, stage) = open("en", ready(false));
    let mut said = std::collections::BTreeSet::new();
    let whys = ["refused", "expired", "cut", "changed", "version", "full", "closed", "other"];
    for why in whys {
        tell(&mut s, &stage, json!({ "status": "failed", "why": why }));
        let look = s.look();
        assert!(look.contains("What you have here is as it was"), "{why}: {look}");
        said.insert(look);
    }
    assert_eq!(said.len(), whys.len());
    press(&mut s, "button \"Try again\"");
    assert_eq!(asked(&stage), ["handover:start"]);
    // The host couldn't even be asked.
    stage.say(Msg::Reply(Tag::Chat(ChatAsked::Handover), Err("gone".into())));
    s.settle();
    s.find("button \"Try again\"").unwrap();
}

/// On a Mac the other app writes a copy, which is offered with its day and what is in it.
#[test]
fn a_copy_in_a_file_is_offered_with_its_day_and_can_be_deleted() {
    let with = |file: Value| json!({ "status": "ready", "offer": true, "before": false, "code": false, "file": file });
    // While there is none, there is nothing to press but in the other app.
    let (mut s, stage) = open("en", with(Value::Null));
    assert!(s.look().contains("Move to the new NeuralGTR"));
    assert!(s.find("#handover-yes").is_err() && s.find("#handover-drop").is_err());

    tell(&mut s, &stage, with(json!({ "at": 1_798_329_600_000_i64, "chats": 1 })));
    assert!(s.look().contains("A copy from Dec 27, 2026 is ready, with 1 chat."), "{}", s.look());
    press(&mut s, "button \"Add\"");
    assert_eq!(asked(&stage), ["handover:start"]);
    tell(&mut s, &stage, with(json!({ "at": 1_798_329_600_000_i64, "chats": null })));
    assert!(s.look().contains("A copy from Dec 27, 2026 is ready. Add it here?"));
    press(&mut s, "button \"Delete the copy\"");
    assert_eq!(asked(&stage), ["handover:drop"]);
}

/// Whoever has the other app's data and not that app any more is told where it is and where to get the app.
#[test]
fn the_earlier_app_can_be_had_again_while_its_data_waits() {
    const EARLIER: &str = "https://neuralgtr.com/download/earlier";
    const HEADING: &str = "Your earlier chats are still on this computer";
    let with = |more: Value| {
        let mut state = json!({ "status": "ready", "offer": true, "before": false, "code": false, "earlier": EARLIER });
        state.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        state
    };
    for (more, mac) in [(json!({}), false), (json!({ "file": null }), true)] {
        let (mut s, _stage) = open("en", with(more));
        assert!(s.look().contains(HEADING));
        assert_eq!(s.look().contains("from your Downloads folder"), mac);
        press(&mut s, "button \"Get the earlier app\"");
        assert_eq!(s.opened(), [EARLIER]);
        // It is still shown: that app has to be opened first.
        s.find(DIALOG).unwrap();
    }
    // Copied from before, or with a copy at hand, the chats aren't left over there.
    let (mut s, _stage) = open("en", with(json!({ "before": true })));
    assert!(!s.look().contains(HEADING) && s.find("#handover-earlier").is_ok());
    let (mut s, _stage) = open(
        "en",
        with(json!({ "code": true, "file": { "at": 1_798_329_600_000_i64, "chats": 2 } })),
    );
    assert!(!s.look().contains(HEADING) && s.find("#handover-earlier").is_err() && s.find("#handover-code").is_err());
    // Where nothing of it was seen, nothing is claimed.
    let (mut s, _stage) = open("en", ready(true));
    assert!(!s.look().contains(HEADING) && s.find("#handover-earlier").is_err());
}

#[test]
fn it_fits_in_every_size_and_language() {
    let states = [
        json!({ "status": "ready", "offer": true, "before": false, "code": true, "file": null, "earlier": "https://neuralgtr.com/download/earlier" }),
        json!({ "status": "ready", "offer": true, "before": false, "code": true, "earlier": "https://neuralgtr.com/download/earlier" }),
        json!({ "status": "ready", "offer": true, "before": true, "code": true, "file": { "at": 1_798_329_600_000_i64, "chats": 4012 } }),
        json!({ "status": "ready", "offer": true, "before": false, "code": true, "file": null }),
        ready(true),
        json!({ "status": "ready", "offer": true, "before": true, "code": true }),
        json!({ "status": "waiting" }),
        json!({ "status": "receiving", "kind": "code", "items": 1, "of": 3 }),
        json!({ "status": "adding", "waits": true }),
        result(),
        json!({ "status": "failed", "why": "version" }),
    ];
    for lang in ["en", "de", "ja"] {
        let (mut s, stage) = open(lang, ready(true));
        for state in &states {
            tell(&mut s, &stage, state.clone());
            for size in ["size 1200x800", "size 375x812, dark", "size 375x600, text 1.5"] {
                s.set(size).unwrap();
                s.settle();
                let found = s.audit_everywhere();
                assert!(found.is_empty(), "{lang} {size} {state}: {found:#?}");
            }
            s.set("size 1200x800, no dark, text 1").unwrap();
        }
    }
}
