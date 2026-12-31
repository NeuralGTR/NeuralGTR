//! The chats' screen, used without a screen and without a host (`sample.rs` and `chats_sample.rs` play it).

use everglass::agent::Session;
use everglass::{Env, Fonts, Located, Runtime, Size};
use ngtr_app::sample::{self, Stage};
use ngtr_app::words::Words;
use ngtr_app::{ChatAsked, Msg, Out, Tag, chats_sample};
use ngtr_chat::ChatCommand;
use serde::Deserialize;
use serde_json::{Value, json};

fn open(chats: Value) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats));
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    (s, stage)
}

/// What the window told the host's chats to do, with the question each answer is to.
fn commands(stage: &Stage) -> Vec<(ChatAsked, Value)> {
    let command = |o| match o {
        Out::Call(Tag::Chat(asked), "chat:command", arg) => Some((asked, arg.unwrap_or_default())),
        _ => None,
    };
    // The window asks for a tip whenever it is quiet; only the tests about tips look at that.
    let asks = |(asked, _): &(ChatAsked, Value)| *asked != ChatAsked::Tip;
    stage.take().into_iter().filter_map(command).filter(asks).collect()
}

/// The one thing it told them. Opening Settings also asks for the organization's policy, which only its own test looks at.
fn one(stage: &Stage) -> Value {
    let mut all = commands(stage);
    all.retain(|(_, command)| command["type"] != "policy");
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0).1
}

fn answer(s: &mut Session, stage: &Stage, asked: ChatAsked, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Chat(asked), reply));
    s.settle();
}

fn event(s: &mut Session, stage: &Stage, event: Value) {
    stage.say(Msg::Notice("chat:event".to_owned(), event));
    s.settle();
}

fn typed(s: &mut Session) -> String {
    s.find("#message").unwrap().value.unwrap_or_default()
}

/// Code has its own list, which the host gives when asked.
#[test]
fn a_provider_that_is_added_is_offered_in_code_too() {
    let start = chats_sample::start();
    let mut names = start["modelNames"].clone();
    let (mut s, stage) = open(start);
    let asked = |stage: &Stage| stage.take().iter().filter(|o| matches!(o, Out::Call(Tag::Models, ..))).count();
    asked(&stage);
    let told = |s: &mut Session, seq: u64, names: &Value| {
        event(
            s,
            &stage,
            json!({ "seq": seq, "type": "part", "name": "modelNames", "value": names }),
        )
    };
    told(&mut s, 1, &names);
    assert_eq!(asked(&stage), 0, "the same models as before");
    names["made-up"] = names["gpt-oss-20b"].clone();
    told(&mut s, 2, &names);
    assert_eq!(asked(&stage), 1);
}

#[test]
fn a_host_without_chats_shows_code_alone() {
    let (desk, _) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.settle();
    assert!(s.find("#to-chats").is_err());
    assert!(s.find("list-item \"Fix the cart total\"").is_ok());
}

#[test]
fn chats_and_code_are_a_press_apart() {
    let (mut s, _) = open(chats_sample::start());
    assert!(s.look().contains("on your mind?"), "{}", s.look());
    s.click("#to-code").unwrap();
    assert!(s.find("list-item \"Fix the cart total\"").is_ok());
    s.click("#to-chats").unwrap();
    assert!(s.find("list-item \"Trip to Lisbon\"").is_ok());
}

#[test]
fn a_message_is_kept_until_the_host_has_it() {
    let (mut s, stage) = open(chats_sample::talk());
    s.fill("#message", "And on Mars?").unwrap();
    s.key("enter").unwrap();
    let mut sent = commands(&stage);
    let (asked, command) = sent.pop().unwrap();
    assert!(sent.is_empty());
    assert_eq!(command["type"], "send");
    assert_eq!((&command["chat"], &command["text"]), (&json!("c3"), &json!("And on Mars?")));
    assert_eq!(typed(&mut s), "");
    // What is typed meanwhile stays, after the message that comes back.
    s.fill("#message", "Never mind").unwrap();
    answer(&mut s, &stage, asked, Err("The app's chats stopped.".to_owned()));
    assert_eq!(typed(&mut s), "And on Mars?\nNever mind");
    assert!(s.find("alert \"The app's chats stopped.\"").is_ok(), "{}", s.look());
}

#[test]
fn a_message_that_needs_a_place_waits_for_the_users_word() {
    let (mut s, stage) = open(chats_sample::start());
    s.fill("#message", "Will it rain today?").unwrap();
    s.key("enter").unwrap();
    let (asked, _) = commands(&stage).remove(0);
    answer(&mut s, &stage, asked, Ok(json!({ "sent": false, "ask": "place" })));
    assert!(commands(&stage).is_empty());
    s.click("#without-place").unwrap();
    let again = one(&stage);
    assert_eq!(
        (&again["text"], &again["place"]),
        (&json!("Will it rain today?"), &json!({ "skip": "once" }))
    );
}

#[test]
fn the_system_is_asked_where_the_user_is_only_once_they_press_it() {
    let (mut s, stage) = open(chats_sample::start());
    s.fill("#message", "Will it rain today?").unwrap();
    s.key("enter").unwrap();
    let (asked, _) = commands(&stage).remove(0);
    answer(&mut s, &stage, asked, Ok(json!({ "sent": false, "ask": "place" })));
    assert!(s.locate(Located::Refused).is_err(), "nothing was asked yet");
    assert!(s.find("#place").is_err());
    s.click("#share-place").unwrap();
    assert!(s.look().contains("Finding you…"), "{}", s.look());
    s.locate(Located::Refused).unwrap();
    assert!(
        s.look()
            .contains("Location access was declined. Allow it in this computer's privacy settings"),
        "{}",
        s.look()
    );
    assert!(s.find("#place").is_ok(), "{}", s.look());
    // Allowed the second time, the message goes with the town's name.
    s.click("#share-place").unwrap();
    let here = Located::Found {
        latitude: 52.52,
        longitude: 13.39,
    };
    s.locate(here).unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "place.name", "latitude": 52.52, "longitude": 13.39 }));
    answer(&mut s, &stage, asked, Ok(json!("Berlin, Germany")));
    let again = one(&stage);
    assert_eq!(again["place"], json!({ "location": "Berlin, Germany" }));
}

#[test]
fn settings_find_the_place_or_say_why_not() {
    let (mut s, stage) = open(chats_sample::start());
    go_to(&mut s, &stage, "General");
    s.click("#detect").unwrap();
    s.locate(Located::Found {
        latitude: 0.0,
        longitude: 0.0,
    })
    .unwrap();
    let (asked, _) = commands(&stage).remove(0);
    answer(&mut s, &stage, asked, Err("Couldn't name that place.".to_owned()));
    assert!(s.look().contains("Couldn't name that place."), "{}", s.look());
    s.click("#detect").unwrap();
    s.locate(Located::Found {
        latitude: 1.0,
        longitude: 1.0,
    })
    .unwrap();
    let (asked, _) = commands(&stage).remove(0);
    answer(&mut s, &stage, asked, Ok(json!("Berlin, Germany")));
    assert_eq!(one(&stage)["change"], json!({ "location": "Berlin, Germany" }));
}

#[test]
fn a_reply_is_read_as_it_is_written_and_stopped() {
    let (mut s, stage) = open(chats_sample::talk());
    event(
        &mut s,
        &stage,
        json!({ "seq": 1, "type": "message", "at": 7, "message": { "id": "m8", "role": "user", "content": "Thanks" } }),
    );
    event(
        &mut s,
        &stage,
        json!({ "seq": 2, "type": "message", "at": 8, "message": { "id": "m9", "role": "assistant", "content": "" } }),
    );
    let mut rows = chats_sample::talk()["rows"].clone();
    for (id, at) in [("m8", 7), ("m9", 8)] {
        rows.as_array_mut()
            .unwrap()
            .push(json!({ "id": id, "at": [at], "joined": false, "goesOn": false }));
    }
    event(&mut s, &stage, json!({ "seq": 3, "type": "part", "name": "rows", "value": rows }));
    event(
        &mut s,
        &stage,
        json!({ "seq": 4, "type": "part", "name": "streaming", "value": ["c3"] }),
    );
    event(
        &mut s,
        &stage,
        json!({ "seq": 5, "type": "text", "at": 8, "field": "content", "add": "You are **wel" }),
    );
    event(
        &mut s,
        &stage,
        json!({ "seq": 6, "type": "text", "at": 8, "field": "content", "add": "come**." }),
    );
    assert!(s.look().contains("You are welcome."), "{}", s.look());
    s.click("#stop").unwrap();
    assert_eq!(one(&stage)["type"], "stop");
}

#[test]
fn a_reply_that_broke_off_says_why_and_can_go_on() {
    let mut chats = chats_sample::talk();
    let last = chats["messages"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .rfind(|m| m["role"] == "assistant")
        .unwrap();
    last["cut"] = json!("The connection dropped mid-reply.");
    let (mut s, stage) = open(chats);
    assert!(s.look().contains("The connection dropped mid-reply."), "{}", s.look());
    s.click("#continue").unwrap();
    assert_eq!(one(&stage)["type"], "continue");
}

#[test]
fn without_a_chosen_model_one_is_asked_for_and_nothing_is_sent() {
    let mut chats = chats_sample::start();
    chats["settings"]["model"] = json!("");
    let (mut s, stage) = open(chats);
    assert!(s.find("combo-box \"Model: Choose a model\"").is_ok(), "{}", s.look());
    s.fill("#message", "Hello").unwrap();
    s.key("enter").unwrap();
    assert!(commands(&stage).iter().all(|(_, c)| c["type"] != "send"));
    assert_eq!(typed(&mut s), "Hello");
}

/// The steps are the host's, as `chats.json` has them recorded: when each begins is kept to on the window's clock.
#[test]
fn a_reply_that_has_not_started_says_why_as_time_passes() {
    let recorded: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap();
    let steps = |did: &str| {
        let row = recorded.as_array().unwrap().iter().find(|r| r["did"] == did);
        row.unwrap()["state"]["wait"]["steps"].clone()
    };
    let ours = steps("waiting");
    let mut chats = chats_sample::talk();
    let at = chats["messages"].as_array().unwrap().len();
    let wait = |key: &str, more: Value| {
        let mut wait = json!({ "key": key, "steps": ours });
        wait.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        wait
    };
    chats["messages"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "id": "m9", "role": "assistant", "content": "" }));
    chats["rows"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "id": "m9", "at": [at], "joined": false, "goesOn": false }));
    chats["streaming"] = json!([chats["open"]]);
    chats["wait"] = wait("m9 model", json!({}));
    let (mut s, stage) = open(chats);
    let said = |s: &mut Session, title: &str, detail: Option<&str>| {
        let look = s.look();
        assert!(s.find(&format!("status \"{title}\"")).is_ok(), "{title}: {look}");
        assert!(detail.is_none_or(|d| look.contains(d)), "{look}");
    };
    said(&mut s, "Writing", None);
    s.wait(2.0);
    said(&mut s, "Writing", None);
    s.wait(0.6);
    said(&mut s, "Connecting to the model…", None);
    s.wait(4.5);
    said(&mut s, "Starting the GPU…", Some("it takes up to a minute"));
    s.wait(23.0);
    said(&mut s, "Loading the model…", Some("Almost ready."));
    // Nothing else that changes starts the clock again.
    part(&mut s, &stage, 1, "zone", json!(60));
    s.wait(45.0);
    said(&mut s, "Still starting…", Some("You can stop and try again."));
    // Other steps of the same wait go on from where the clock is.
    let slow = json!([{ "after": 2500, "title": "Working on it…" }, { "after": 90_000, "title": "Taking longer than usual…" }]);
    part(&mut s, &stage, 2, "wait", wait("m9 model", json!({ "steps": slow })));
    said(&mut s, "Working on it…", None);
    s.wait(15.5);
    said(&mut s, "Taking longer than usual…", None);
    // Another wait starts anew, and says nothing at first.
    part(&mut s, &stage, 3, "wait", wait("m9 search", json!({ "steps": [] })));
    said(&mut s, "Writing", None);
    // What is said while it waits to try again comes with the message, at once.
    let retry = "Hit a rate limit. Trying again in 30 s…";
    event(
        &mut s,
        &stage,
        json!({ "seq": 4, "type": "message", "at": at, "message": { "id": "m9", "role": "assistant", "content": "", "retry": retry } }),
    );
    said(&mut s, retry, None);
    event(
        &mut s,
        &stage,
        json!({ "seq": 5, "type": "text", "at": at, "field": "content", "add": "Here it is." }),
    );
    part(&mut s, &stage, 6, "wait", Value::Null);
    assert!(s.find(&format!("status \"{retry}\"")).is_err());
}

/// As the host shows it with **Citation numbers** off and on (`chats.json`).
#[test]
fn a_reply_that_searched_lists_its_sources_under_it() {
    let recorded: Value = serde_json::from_str(include_str!("../../../fixtures/chats.json")).unwrap();
    let state = |did: &str| recorded.as_array().unwrap().iter().find(|r| r["did"] == did).unwrap()["state"].clone();
    let (mut s, _) = open(state("sources"));
    let look = s.look();
    assert!(look.contains("High tide comes every 12.4 hours. The Moon"), "{look}");
    assert!(look.contains("example.com, moon.example.org"), "{look}");
    assert!(s.find("link \"Tides\"").is_err());
    s.click("button \"Sources · example.com, moon.example.org\"").unwrap();
    let look = s.look();
    assert!(look.contains("example.com · 2025-11-02"), "{look}");
    s.click("link \"Tides\"").unwrap();
    assert_eq!(s.opened(), ["https://www.example.com/tides"]);
    // With the numbers it also says what isn't in the sources.
    let (mut s, _) = open(state("citations"));
    let look = s.look();
    assert!(look.contains("12.4 hours [1]"), "{look}");
    assert!(look.contains("Not found in the cited sources: 999.9 [2]"), "{look}");
}

#[test]
fn an_event_nobody_can_read_asks_for_the_whole_again() {
    let (mut s, stage) = open(chats_sample::talk());
    event(&mut s, &stage, json!({ "seq": 1, "type": "message", "at": "seven" }));
    let asked = stage.take();
    assert!(
        asked
            .iter()
            .any(|o| matches!(o, Out::Call(Tag::Chat(ChatAsked::State), "chat:state", None))),
        "{asked:?}"
    );
}

/// The window reads the system's setting for less motion into `Env::reduced_motion`; the app adds nothing of its own to it.
#[test]
fn things_stand_in_their_place_at_once_for_who_asked_for_less_motion() {
    for (asked, moves) in [("no still", true), ("still", false)] {
        let (mut s, stage) = open(chats_sample::start());
        s.set("size 375x812").unwrap();
        s.set(asked).unwrap();
        stage.say(Msg::Sidebar(true));
        s.wait(0.05);
        let first = s.png();
        s.wait(2.0);
        s.find("list-item \"Trip to Lisbon\"").expect("the drawer is open");
        assert_eq!(first != s.png(), moves, "{asked}");
    }
}

#[test]
fn chats_are_found_by_what_was_said() {
    let (mut s, stage) = open(chats_sample::start());
    s.click("#find-chats").unwrap();
    s.fill("#find", "flour").unwrap();
    let asked = commands(&stage);
    let (last, command) = asked.last().unwrap();
    assert_eq!(command, &json!({ "type": "search", "query": "flour" }));
    let hit = |id: &str, title: &str| json!({ "id": id, "title": title, "snippet": { "before": "500 g of ", "match": "flour", "after": " and water" } });
    // A late answer to other words is not for these.
    answer(
        &mut s,
        &stage,
        ChatAsked::Found("fl".to_owned()),
        Ok(json!([hit("c5", "Words for a birthday card")])),
    );
    assert!(s.find("list-box-option").is_err());
    let hits = json!([hit("c1", "Sourdough schedule"), hit("c2", "Kitchen measurements")]);
    answer(&mut s, &stage, last.clone(), Ok(hits));
    s.key("down").unwrap();
    s.key("enter").unwrap();
    assert_eq!(one(&stage), json!({ "type": "open", "id": "c2" }));
    assert!(s.find("#find").is_err(), "it closes with the choice");
}

#[test]
fn a_model_is_picked_for_the_chat_or_for_one_reply() {
    let (mut s, stage) = open(chats_sample::talk());
    s.click("#model").unwrap();
    s.click("#rank-vision").unwrap();
    assert!(s.find("#pick-gpt-oss-20b").is_err(), "it has no eyes");
    s.click("#pick-qwen3.8-27b").unwrap();
    assert_eq!(one(&stage), json!({ "type": "model", "id": "qwen3.8-27b" }));
    s.click("#other-model").unwrap();
    s.click("#pick-qwen3.8-27b").unwrap();
    assert_eq!(one(&stage), json!({ "type": "regenerate", "model": "qwen3.8-27b" }));
}

#[test]
fn a_chat_is_deleted_only_with_a_second_press() {
    let (mut s, stage) = open(chats_sample::start());
    s.click("#options-c5").unwrap();
    s.click("menu-item \"Delete\"").unwrap();
    assert!(commands(&stage).is_empty());
    let look = s.look();
    let sure = Words::new("en").say("sidebar.chat.confirmDelete", &[("role", "none".into())]);
    s.click(&format!("menu-item \"{sure}\"")).unwrap_or_else(|e| panic!("{e}\n{look}"));
    assert_eq!(one(&stage), json!({ "type": "delete", "id": "c5" }));
}

#[test]
fn a_chat_is_renamed_by_a_double_click_unless_it_is_someone_elses() {
    let (mut s, stage) = open(chats_sample::start());
    s.step("double-click #chat-c5").unwrap();
    s.settle();
    commands(&stage);
    s.fill("#chat-name", "Leaves").unwrap();
    s.key("enter").unwrap();
    s.settle();
    assert_eq!(one(&stage), json!({ "type": "rename", "id": "c5", "title": "Leaves" }));
    let mut all = chats_sample::start();
    all["chats"]["c4"]["shared"]["role"] = json!("member");
    let (mut s, _) = open(all);
    s.step("double-click #chat-c4").unwrap();
    s.settle();
    assert!(s.find("#chat-c4").is_ok() && s.find("#chat-name").is_err(), "{}", s.look());
}

#[test]
fn a_chats_menu_ends_where_its_button_ends() {
    let (mut s, _stage) = open(chats_sample::start());
    let button = s.find("#options-c5").unwrap().rect;
    s.click("#options-c5").unwrap();
    s.settle();
    let menu = s.find("menu").unwrap().rect;
    assert!((menu.x1 - button.x1).abs() < 1.0, "{menu:?} {button:?}");
}

#[test]
fn a_private_chat_has_a_line_around_it_that_takes_no_press() {
    let mut chats = chats_sample::talk();
    let (mut s, _stage) = open(chats.clone());
    assert!(s.nodes().iter().all(|n| n.key.as_deref() != Some("private-frame")));
    let id = chats["open"].as_str().unwrap().to_owned();
    chats["chats"][&id]["private"] = json!(true);
    let (mut s, stage) = open(chats);
    assert!(s.nodes().iter().any(|n| n.key.as_deref() == Some("private-frame")));
    s.click("#private").unwrap();
    assert_eq!(one(&stage), json!({ "type": "private", "on": false }));
}

#[test]
fn the_sidebar_closes_and_leaves_its_buttons_in_the_header() {
    let (mut s, stage) = open(chats_sample::talk());
    s.click("#close-sidebar").unwrap();
    assert!(s.find("#new-chat").is_err());
    s.click("#new-here").unwrap();
    assert_eq!(one(&stage)["type"], "new");
    s.click("#open-sidebar").unwrap();
    assert!(s.find("#new-chat").is_ok());
}

#[test]
fn it_passes_the_audit_everywhere() {
    for chats in [
        chats_sample::start(),
        chats_sample::talk(),
        chats_sample::quotes(),
        chats_sample::handoff(),
    ] {
        let found = open(chats).0.audit_everywhere();
        assert!(found.is_empty(), "{found:#?}");
    }
    for press in ["#model", "#meter", "#find-chats", "#options-c5", "#tools"] {
        let (mut s, _) = open(chats_sample::talk());
        s.click(press).unwrap();
        let found = s.audit();
        assert!(found.is_empty(), "{press}: {found:#?}");
    }
}

#[test]
fn a_quote_and_a_long_message_are_drawn_as_such() {
    let (mut s, stage) = open(chats_sample::quotes());
    s.step("scroll #talk -4000").unwrap();
    s.find("blockquote").unwrap();
    s.click("#long-m3").unwrap();
    assert!(s.look().contains("Show less"));
    assert!(s.look().contains("Qwen3.8 27B is new to this chat"), "{}", s.look());
    assert!(commands(&stage).is_empty());
}

#[test]
fn knowledge_is_picked_in_the_message_field() {
    let (mut s, stage) = open(chats_sample::quotes());
    s.click("#tool-knowledge").unwrap();
    let locked = s.find("#choose-b1").unwrap();
    assert!(locked.disabled && locked.name.contains("From the project"), "{locked:?}");
    s.click("#choose-b2").unwrap();
    assert_eq!(one(&stage), json!({ "type": "knowledge.use", "id": "c3", "bases": [] }));
    let found = s.audit();
    assert!(found.is_empty(), "{found:#?}");
    s.click("#knowledge-done").unwrap();
    assert!(s.find("#choose-b2").is_err());
}

#[test]
fn a_chats_task_goes_on_in_code() {
    let (mut s, stage) = open(chats_sample::handoff());
    s.click("#handoff-in-p2").unwrap();
    assert_eq!(one(&stage), json!({ "type": "handoff.project", "id": "p2" }));
    s.click("#handoff-include").unwrap();
    assert_eq!(one(&stage), json!({ "type": "handoff.include", "on": false }));
    s.fill("#handoff-goal", "  ").unwrap();
    assert!(s.find("#handoff-start").unwrap().disabled);
    s.fill("#handoff-goal", "Write it down").unwrap();
    // What the host tells meanwhile leaves the typed goal alone.
    let mut dialog = chats_sample::handoff()["handoff"].take();
    dialog["include"] = json!(false);
    event(
        &mut s,
        &stage,
        json!({ "seq": 1, "type": "part", "name": "handoff", "value": dialog }),
    );
    assert_eq!(s.find("#handoff-goal").unwrap().value.as_deref(), Some("Write it down"));
    s.click("#handoff-start").unwrap();
    assert_eq!(one(&stage), json!({ "type": "handoff.start", "goal": "Write it down" }));
    event(
        &mut s,
        &stage,
        json!({ "seq": 2, "type": "part", "name": "handoff", "value": null }),
    );
    let go = json!({ "project": "p1", "text": "Write it down\n\nContext", "attachments": [] });
    answer(&mut s, &stage, ChatAsked::HandedOff, Ok(go));
    let sent: Vec<_> = stage
        .take()
        .into_iter()
        .filter_map(|o| if let Out::Command(c) = o { Some(json!(c)) } else { None })
        .collect();
    assert_eq!(
        (&sent[0]["type"], &sent[0]["session"]["projectId"]),
        (&json!("session.create"), &json!("p1")),
        "{sent:?}"
    );
    assert_eq!(
        (&sent[1]["type"], &sent[1]["text"]),
        (&json!("session.send"), &json!("Write it down\n\nContext")),
        "{sent:?}"
    );
    assert!(s.find("#handoff").is_err(), "{}", s.look());
}

#[test]
fn a_task_for_a_project_that_is_gone_starts_nothing() {
    let (mut s, stage) = open(chats_sample::talk());
    let go = json!({ "project": "gone", "text": "Write it down", "attachments": [] });
    answer(&mut s, &stage, ChatAsked::HandedOff, Ok(go));
    assert!(s.look().contains("open in Code any more"), "{}", s.look());
    assert!(!stage.take().iter().any(|o| matches!(o, Out::Command(_))));
}

#[test]
fn a_slash_offers_the_chats_skills() {
    let (mut s, stage) = open(chats_sample::talk());
    s.fill("#message", "/").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "skills" }));
    let skill = |name: &str| json!({ "name": name, "description": "Does it", "hint": "the task", "kind": "skill", "source": "built-in" });
    answer(&mut s, &stage, asked, Ok(json!([skill("explain"), skill("research")])));
    assert!(s.audit().is_empty(), "{:#?}", s.audit());
    s.key("down").unwrap();
    s.key("enter").unwrap();
    assert_eq!(typed(&mut s), "/research ");
    assert!(s.find("#slash-menu").is_err());
    assert!(commands(&stage).is_empty(), "nothing is sent yet");
    s.fill("#message", "/ex").unwrap();
    s.key("escape").unwrap();
    assert!(s.find("#slash-menu").is_err());
    assert_eq!(typed(&mut s), "/ex", "Escape only closes the menu");
}

#[test]
fn a_long_chat_goes_to_its_end_with_a_press() {
    let (mut s, _) = open(chats_sample::quotes());
    s.click("#long-m3").unwrap();
    s.set("size 900x600").unwrap();
    s.step("scroll #talk -4000").unwrap();
    s.settle();
    s.click("#to-end").unwrap();
    s.settle();
    assert!(s.find("#to-end").is_err(), "{}", s.look());
}

#[test]
fn chats_are_dragged_into_projects_pinned_and_out_again() {
    let (mut s, stage) = open(chats_sample::start());
    s.step("carry #chat-c3 to #onto-p1").unwrap();
    assert_eq!(one(&stage), json!({ "type": "move", "id": "c3", "project": "p1" }));
    s.find("#chat-c2").expect("the project opens");
    s.step("carry #chat-c5 to #chats-0").unwrap();
    assert_eq!(one(&stage), json!({ "type": "pin", "id": "c5", "on": true }));
    s.step("carry #chat-c2 to #chats-0").unwrap();
    let both: Vec<Value> = commands(&stage).into_iter().map(|c| c.1).collect();
    assert_eq!(both[0]["type"], "move");
    assert_eq!(both[0]["project"], Value::Null);
    assert_eq!(both[1], json!({ "type": "pin", "id": "c2", "on": true }));
    // Where it is already, nothing is asked.
    s.step("carry #chat-c1 to #chats-0").unwrap();
    assert!(commands(&stage).is_empty());
}

#[test]
fn files_and_pictures_are_pasted_into_a_chat() {
    let (_, stage) = {
        let (mut s, stage) = open(chats_sample::talk());
        s.click("#message").unwrap();
        s.step("paste-files /tmp/notes.txt").unwrap();
        (s, stage)
    };
    let asked = stage.take();
    assert!(
        asked
            .iter()
            .any(|o| matches!(o, Out::Read { files, to: Tag::Chat(ChatAsked::Read(chat)), .. } if files.len() == 1 && chat == "c3")),
        "{asked:?}"
    );
}

/// A chat, or the page of a new one, whose model sees.
fn seeing(mut chats: Value) -> (Session, Stage) {
    let eyes = json!({ "id": "eyes", "context_length": 65_536, "vision": true });
    chats["models"].as_array_mut().unwrap().push(eyes);
    chats["settings"]["model"] = json!("eyes");
    open(chats)
}

/// A picture as the host gives it back, in the answer to the lot it was in.
fn read(names: &[&str]) -> Result<Value, String> {
    let picture = |n: &&str| json!({ "id": n, "name": n, "size": 70, "kind": "image", "text": "", "truncated": false, "dataUrl": DOT });
    Ok(json!({ "attachments": names.iter().map(picture).collect::<Vec<_>>(), "mention": names, "error": null }))
}

#[test]
fn a_picture_is_named_in_a_chats_message_whichever_way_it_came() {
    for chats in [chats_sample::talk(), chats_sample::start()] {
        let (mut s, stage) = seeing(chats);
        // The file button.
        s.click("button \"Attach and tools\"").unwrap();
        s.click("menu-item \"Attach files\"").unwrap();
        s.step("files /work/notes.md, /work/shot.png").unwrap();
        s.settle();
        assert_eq!(typed(&mut s), "@shot.png ");
        // Dropped, and the keyboard is in the text without a press on it.
        s.type_text("beside").unwrap();
        s.step("drop #chat-main = /work/plan.png").unwrap();
        s.settle();
        assert_eq!(typed(&mut s), "@shot.png beside @plan.png ");
        // A copied picture, such as a screenshot: where the caret is.
        let file = std::env::temp_dir().join(format!("ngtr-chat-paste-{}.png", std::process::id()));
        std::fs::write(&file, s.png()).unwrap();
        s.key("home").unwrap();
        let pasted = s.step(&format!("paste-picture {}", file.display()));
        std::fs::remove_file(&file).unwrap();
        pasted.unwrap();
        s.settle();
        let words = "@pasted-image-4.png @shot.png beside @plan.png";
        assert_eq!(typed(&mut s).trim_end(), words);
        s.key("enter").unwrap();
        let sent = commands(&stage).into_iter().map(|c| c.1).find(|c| c["type"] == "send").unwrap();
        assert_eq!(sent["text"], words);
        let files: Vec<&Value> = sent["attachments"].as_array().unwrap().iter().map(|a| &a["name"]).collect();
        assert_eq!(files, ["notes.md", "shot.png", "plan.png", "pasted-image-4.png"]);
    }
}

#[test]
fn a_picture_in_a_chats_message_and_its_name_go_together() {
    let (mut s, stage) = seeing(chats_sample::talk());
    s.step("drop #chat-main = /work/a.png, /work/b.png").unwrap();
    s.settle();
    assert_eq!(typed(&mut s), "@a.png @b.png ");
    // Backspace after a name takes both.
    s.key("backspace").unwrap();
    assert_eq!(typed(&mut s), "@a.png ");
    assert!(s.find("button \"Remove b.png\"").is_err() && s.find("button \"Remove a.png\"").is_ok());
    // Pressing the picture names it where the caret is.
    s.type_text("too").unwrap();
    s.key("home").unwrap();
    s.click("button \"Write @a.png in the message\"").unwrap();
    assert_eq!(typed(&mut s), "@a.png @a.png too");
    // Named twice, it stays for the other name.
    s.key("backspace").unwrap();
    assert!(s.find("button \"Remove a.png\"").is_ok(), "{}", s.look());
    s.click("button \"Remove a.png\"").unwrap();
    assert_eq!(typed(&mut s).trim(), "too");
    // Deleted with other words, a name takes its picture too, and undoing that brings both back.
    s.fill("#message", "").unwrap();
    s.step("drop #chat-main = /work/c.png").unwrap();
    s.settle();
    s.type_text("is it").unwrap();
    s.key("primary+a").unwrap();
    s.key("backspace").unwrap();
    assert_eq!(typed(&mut s), "");
    assert!(s.find("button \"Remove c.png\"").is_err(), "{}", s.look());
    s.key("primary+z").unwrap();
    assert_eq!(typed(&mut s), "@c.png is it");
    assert!(s.find("button \"Remove c.png\"").is_ok(), "{}", s.look());
    stage.take();
}

#[test]
fn a_picture_read_late_is_named_in_its_own_chat() {
    let (mut s, stage) = seeing(chats_sample::talk());
    s.fill("#message", "Look at").unwrap();
    s.step("drop #chat-main = /slow/late.png").unwrap();
    // The next one waits for it: its name depends on the one before.
    s.step("drop #chat-main = /slow/late.png").unwrap();
    let asked = |stage: &Stage| {
        let read = |o| match o {
            Out::Read {
                to: Tag::Chat(to), taken, ..
            } => Some((to, taken)),
            _ => None,
        };
        stage.take().into_iter().filter_map(read).collect::<Vec<_>>()
    };
    let mut first = asked(&stage);
    assert_eq!(first.len(), 1, "{first:?}");
    s.key("enter").unwrap();
    assert!(
        commands(&stage).iter().all(|c| c.1["type"] != "send"),
        "nothing goes out while one is read"
    );

    let show = |s: &mut Session, seq: u64, id: &str| {
        event(s, &stage, json!({ "seq": seq, "type": "messages", "open": id, "messages": [] }));
        assert!(s.find("#message").is_ok());
    };
    show(&mut s, 1, "c1");
    s.fill("#message", "Something else").unwrap();
    answer(&mut s, &stage, first.remove(0).0, read(&["late.png"]));
    let (to, taken) = asked(&stage).remove(0);
    assert!(taken.contains(&"late.png".to_owned()), "{taken:?}");
    answer(&mut s, &stage, to, read(&["late-2.png"]));
    assert_eq!(typed(&mut s), "Something else");
    assert!(!s.look().contains("late.png"), "{}", s.look());

    show(&mut s, 2, "c3");
    assert_eq!(typed(&mut s), "Look at @late.png @late-2.png ");
    assert!(s.find("button \"Remove late.png\"").is_ok() && s.find("button \"Remove late-2.png\"").is_ok());
    // The next one goes to the end, wherever the caret was in the other chat's message.
    s.step("drop #chat-main = /work/z.png").unwrap();
    s.settle();
    assert_eq!(typed(&mut s), "Look at @late.png @late-2.png @z.png ");
}

#[test]
fn a_picture_read_late_doesnt_take_the_keyboard_or_write_in_codes_message() {
    let (mut s, stage) = seeing(chats_sample::talk());
    let late = |s: &mut Session| {
        s.step("drop #chat-main = /slow/late.png").unwrap();
        stage.take().into_iter().find_map(|o| match o {
            Out::Read { to: Tag::Chat(to), .. } => Some(to),
            _ => None,
        })
    };
    let to = late(&mut s).unwrap();
    s.click("#to-settings").unwrap();
    s.settle();
    answer(&mut s, &stage, to, read(&["late.png"]));
    let on_message = |s: &mut Session| s.nodes().into_iter().any(|n| n.focused && n.key.as_deref() == Some("message"));
    assert!(!on_message(&mut s), "Settings is in front");
    s.key("escape").unwrap();
    s.settle();
    assert_eq!(typed(&mut s), "@late.png ");

    let to = late(&mut s).unwrap();
    s.click("#to-code").unwrap();
    s.click("list-item \"New session\"").unwrap();
    answer(&mut s, &stage, to, read(&["late-2.png"]));
    assert_eq!(typed(&mut s), "");
    // The same in Code.
    s.step("drop #main = /slow/code.png").unwrap();
    s.click("#to-settings").unwrap();
    s.settle();
    stage.say(Msg::Reply(Tag::Read, read(&["code.png"])));
    s.settle();
    assert!(!on_message(&mut s), "Settings is in front");
    s.key("escape").unwrap();
    s.settle();
    assert_eq!(typed(&mut s), "@code.png ");
    s.click("#to-chats").unwrap();
    s.settle();
    assert_eq!(typed(&mut s), "@late.png @late-2.png ");
}

#[test]
fn a_video_is_read_for_a_model_that_watches_them() {
    for watches in [false, true] {
        let mut chats = chats_sample::talk();
        let chosen = chats["settings"]["model"].clone();
        for m in chats["models"].as_array_mut().unwrap() {
            m["video"] = json!(watches && m["id"] == chosen);
        }
        let (mut s, stage) = open(chats);
        s.click("#message").unwrap();
        s.step("paste-files /slow/waves.mp4").unwrap();
        let read = stage.take().into_iter().find_map(|o| match o {
            Out::Read {
                to: Tag::Chat(to), videos, ..
            } => Some((to, videos)),
            _ => None,
        });
        let (to, videos) = read.unwrap();
        assert_eq!(videos, watches);
        let clip =
            json!({ "id": "v1", "name": "waves.mp4", "size": 2_400_000, "kind": "video", "text": "", "truncated": false, "duration": 75 });
        answer(
            &mut s,
            &stage,
            to,
            Ok(json!({ "attachments": [clip], "mention": [], "error": null })),
        );
        let look = s.look();
        assert!(look.contains("waves.mp4") && look.contains("Video · 1:15 · "), "{look}");
    }
}

/// A single pixel.
const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

#[test]
fn a_tool_that_runs_says_if_it_waits_for_the_user() {
    let run = |tool: &str, code: &str| {
        let run = json!({ "id": "t9", "role": "user", "content": "", "codeRun": { "tool": tool, "code": code, "output": "", "ok": true, "running": true } });
        let mut chats = chats_sample::talk();
        chats["messages"] = json!([{ "id": "t1", "role": "user", "content": "Go on" }, run]);
        chats
    };
    for (tool, words) in [
        ("run_terminal", "Asking you…"),
        ("fetch_url", "Working…"),
        ("remember", "Working…"),
        ("notify", "Working…"),
    ] {
        let (mut s, _) = open(run(tool, "what it does"));
        let look = s.look();
        assert!(look.contains(words), "{tool}: {look}");
    }
    let mut chats = run("take_screenshot", "Take a screenshot");
    let done = &mut chats["messages"][1]["codeRun"];
    done["running"] = json!(false);
    done["output"] = json!("The screen, 1 display.");
    done["image"] = json!(DOT);
    let (mut s, _) = open(chats);
    assert!(!s.look().contains("Asking you…"));
    s.click("button \"Take a screenshot\"").unwrap();
    s.settle();
    s.find("image \"Screenshot\"").unwrap();
    assert!(s.look().contains("The screen, 1 display."));
}

#[test]
fn files_longer_than_the_model_reads_say_so() {
    let mut chats = chats_sample::talk();
    chats["meter"]["contextLength"] = json!(1000);
    let (mut s, stage) = open(chats);
    s.click("#message").unwrap();
    for (long, said) in [(3000, false), (2000, true)] {
        s.step("paste-files /slow/notes.txt").unwrap();
        let read = stage.take().into_iter().find_map(|o| match o {
            Out::Read { to: Tag::Chat(to), .. } => Some(to),
            _ => None,
        });
        let file = json!({ "id": format!("f{long}"), "name": "notes.txt", "size": long, "kind": "text", "text": "a".repeat(long), "truncated": false });
        answer(
            &mut s,
            &stage,
            read.unwrap(),
            Ok(json!({ "attachments": [file], "mention": [], "error": null })),
        );
        assert_eq!(
            s.look().contains("more than this model reads at once (1,000)"),
            said,
            "{}",
            s.look()
        );
    }
}

#[test]
fn every_language_fits_a_phone() {
    for locale in Words::locales() {
        for chats in [
            chats_sample::start(),
            chats_sample::talk(),
            chats_sample::quotes(),
            chats_sample::handoff(),
            chats_sample::project(),
        ] {
            let mut s = everglass::test(sample::desk_with(locale, sample::view(), Some(chats)).0);
            s.settle();
            s.set("size 375x740, touch").unwrap();
            let found = s.audit();
            assert!(found.is_empty(), "{locale}: {found:#?}");
        }
    }
}

fn settings(section: &str) -> (Session, Stage) {
    let (mut s, stage) = open(chats_sample::start());
    s.click("#to-settings").unwrap();
    if section != "General" {
        s.click(&format!("tab \"{section}\"")).unwrap();
    }
    stage.take();
    (s, stage)
}

#[test]
fn a_setting_shows_at_once_and_goes_back_when_the_host_refuses() {
    let (mut s, stage) = settings("Tools");
    s.click("#citations").unwrap();
    let mut said = commands(&stage);
    let (asked, command) = said.remove(0);
    assert_eq!(command, json!({ "type": "settings", "change": { "citations": true } }));
    assert_eq!(s.find("#citations").unwrap().checked, Some(true));
    answer(&mut s, &stage, asked, Err("The settings can't be saved.".to_owned()));
    assert_eq!(s.find("#citations").unwrap().checked, Some(false));
    assert!(s.look().contains("The settings can't be saved."));
}

#[test]
fn what_is_typed_in_settings_is_saved_by_enter_and_by_leaving() {
    let (mut s, stage) = settings("General");
    s.fill("#place", " Lisbon ").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("tab \"Responses\"").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "location": "Lisbon" }));
    s.fill("#length", "90000").unwrap();
    s.key("enter").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "maxTokens": 8192 }));
    s.fill("#length", "many").unwrap();
    s.key("enter").unwrap();
    assert!(commands(&stage).is_empty());
    // The keyboard going to something else on the same page is leaving too.
    s.fill("#length", "2048").unwrap();
    s.key("tab").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "maxTokens": 2048 }));
    s.key("tab").unwrap();
    assert!(commands(&stage).is_empty(), "once");
}

/// The color of a button beside its words, as it is painted.
fn painted(s: &mut Session, button: &str) -> [u8; 3] {
    s.set("size 1280x860").unwrap();
    s.settle();
    let at = s.find(button).unwrap().rect;
    let p = s.picture();
    let scale = f64::from(p.width) / 1280.0;
    let (x, y) = ((at.x0 + 8.0) * scale, (at.y0 + at.y1) / 2.0 * scale);
    let i = (y as usize * usize::from(p.width) + x as usize) * 4;
    [p.rgba[i], p.rgba[i + 1], p.rgba[i + 2]]
}

#[test]
fn a_button_has_the_themes_color_or_the_texts_as_in_the_web_app_and_is_as_pale_when_off() {
    let mut chats = chats_sample::project();
    chats["open"] = json!("c4");
    chats["look"] = json!({ "theme": "system", "look": "forest", "language": "auto" });
    let (mut s, _) = open(chats);
    s.click("#share-chat").unwrap();
    assert_eq!(painted(&mut s, "#share-done"), [0xe1, 0xe8, 0xe4], "the text's");
    // Four parts in ten of the accent over the dialog.
    let mixed = |over: u8, under: u8| (f64::from(over) * 0.4 + f64::from(under) * 0.6).round();
    let [r, g, b] = painted(&mut s, "#invite");
    for (is, should) in [(r, mixed(0x77, 0x15)), (g, mixed(0xd1, 0x20)), (b, mixed(0x99, 0x1a))] {
        assert!((f64::from(is) - should).abs() <= 2.0, "{:?}", [r, g, b]);
    }
    s.fill("#invite-email", "alex@example.test").unwrap();
    assert_eq!(painted(&mut s, "#invite"), [0x77, 0xd1, 0x99], "the accent");
}

#[test]
fn a_theme_is_picked_and_worn() {
    // A bare spot of the settings, as it is painted.
    let paint = |s: &mut Session| {
        s.set("size 1280x860").unwrap();
        s.settle();
        let p = s.picture();
        let scale = usize::from(p.width) / 1280;
        let at = (70 * scale * usize::from(p.width) + 700 * scale) * 4;
        p.rgba[at..at + 3].to_vec()
    };
    let (mut s, stage) = settings("Appearance");
    assert_eq!(paint(&mut s), [255, 255, 255]);
    s.click("#theme-forest").unwrap();
    assert_eq!(one(&stage), json!({ "type": "look", "look": "forest" }));
    event(
        &mut s,
        &stage,
        json!({ "seq": 1, "type": "part", "name": "look", "value": { "theme": "system", "look": "forest", "language": "auto" } }),
    );
    assert_eq!(paint(&mut s), [0x15, 0x20, 0x1a], "the window wears it at once");
    assert_eq!(s.find("#theme-forest").unwrap().checked, Some(true));
    assert_eq!(s.find("#theme-system").unwrap().checked, Some(false));
    let found = s.audit();
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn a_plugins_theme_is_offered_under_ours_and_worn() {
    let mut start = chats_sample::start();
    let colors = json!({ "background": "#112233", "foreground": "#eeeeee", "accent": "#ffaa00", "hover": "#ffffff1a" });
    let theme = json!({ "id": "dusk/deep", "name": "Deep dusk", "base": "dark", "colors": colors });
    start["themes"].as_array_mut().unwrap().push(theme);
    let (mut s, stage) = open(start);
    s.set("size 1280x860").unwrap();
    s.click("#to-settings").unwrap();
    commands(&stage);
    s.click("tab \"Appearance\"").unwrap();
    // What the plugins are now is read again, since a theme goes with its plugin.
    assert_eq!(one(&stage), json!({ "type": "code.plugins", "ask": false }));
    let group = s.find("radio-group \"Plugin themes\"");
    assert!(group.is_ok(), "{}", s.look());
    assert_eq!(s.look().matches("Deep dusk").count(), 1, "only there, not with ours");
    s.click("#theme-dusk/deep").unwrap();
    assert_eq!(one(&stage), json!({ "type": "look", "look": "dusk/deep" }));
    let worn = json!({ "theme": "system", "look": "dusk/deep", "language": "auto" });
    event(&mut s, &stage, json!({ "seq": 1, "type": "part", "name": "look", "value": worn }));
    assert_eq!(s.find("#theme-dusk/deep").unwrap().checked, Some(true));
    let p = s.picture();
    assert!(
        p.rgba.chunks(4).filter(|c| c[..3] == [0x11, 0x22, 0x33]).count() > p.rgba.len() / 16,
        "the window wears it"
    );
    assert!(s.audit().is_empty(), "{:?}", s.audit());
    if let Ok(to) = std::env::var("THEMES_PNG") {
        std::fs::write(to, s.png()).unwrap();
    }
}

#[test]
fn everything_is_deleted_only_after_a_second_press() {
    let (mut s, stage) = settings("Your data");
    s.click("#delete-all").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("#delete-sure").unwrap();
    assert_eq!(one(&stage), json!({ "type": "delete.all" }));
    assert!(s.find("#settings").is_err());
}

#[test]
fn a_search_key_goes_to_the_host_and_is_forgotten_here() {
    let (mut s, stage) = settings("Tools");
    s.click("#engine").unwrap();
    s.click("list-box-option \"Brave\"").unwrap();
    s.fill("#engine-key", "a-made-up-key").unwrap();
    s.click("#save-engine").unwrap();
    let mut said = commands(&stage);
    let (asked, command) = said.remove(0);
    assert_eq!((&command["kind"], &command["key"]), (&json!("brave"), &json!("a-made-up-key")));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(!s.look().contains("a-made-up-key"));
    assert_eq!(s.find("#engine-key").ok().and_then(|n| n.value).unwrap_or_default(), "");
}

#[test]
fn memories_are_added_changed_and_forgotten() {
    let (mut s, stage) = settings("Memory");
    s.fill("#new-memory", "Lives  in Lisbon").unwrap();
    s.click("#remember").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "memory.add", "text": "Lives in Lisbon", "category": "other" })
    );
    s.click("button \"Edit: Drinks tea, not coffee.\"").unwrap();
    s.fill("#change-memory", "Drinks green tea.").unwrap();
    s.click("#save-memory").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "memory.change", "id": "k2", "text": "Drinks green tea." })
    );
    s.click("#forget-all").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("#forget-sure").unwrap();
    assert_eq!(one(&stage), json!({ "type": "memory.clear" }));
}

fn knowledge(change: impl FnOnce(&mut Value)) -> Value {
    let mut value = chats_sample::knowledge();
    change(&mut value);
    json!({ "seq": 1, "type": "part", "name": "knowledge", "value": value })
}

#[test]
fn a_knowledge_base_is_made_and_filled() {
    let (mut s, stage) = settings("Knowledge");
    s.fill("#new-base", "Recipes").unwrap();
    s.key("enter").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "knowledge.create", "name": "Recipes" }));
    answer(&mut s, &stage, asked, Ok(json!({ "id": "b3" })));
    event(
        &mut s,
        &stage,
        knowledge(|k| {
            let one = json!({ "id": "b3", "name": "Recipes", "createdAt": 0, "sources": [] });
            k["bases"].as_array_mut().unwrap().push(one);
        }),
    );
    // The new one is unfolded, with nothing in it to give away.
    assert_eq!(s.find("#base-name").unwrap().value.as_deref(), Some("Recipes"));
    assert!(s.click("#export-base").is_err());
    s.fill("#add-link", " example.test/soup ").unwrap();
    s.click("#add-link-now").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "knowledge.link", "id": "b3", "url": " example.test/soup " })
    );
    // Files and folders are read by the host, by their paths.
    stage.say(Msg::Chat(ngtr_app::ChatAct::Setting(ngtr_app::Setting::Knowledge(
        ngtr_app::Shelf::Add("b3".to_owned(), vec!["/made/up/soups".into()]),
    ))));
    s.settle();
    let sent = stage.take().into_iter().find_map(|o| match o {
        Out::Call(_, "app:add-documents", arg) => arg,
        _ => None,
    });
    assert_eq!(sent, Some(json!({ "base": "b3", "paths": ["/made/up/soups"] })));
}

#[test]
fn a_knowledge_base_says_what_is_in_it_and_is_deleted_after_a_second_press() {
    let (mut s, stage) = settings("Knowledge");
    s.click("#base-b1").unwrap();
    let look = s.look();
    for words in [
        "3 documents · 668,383 words · only on this device",
        "Manuals/kettle.pdf",
        "help.example.test · read Nov 30, 2026",
        "666,667 words · only its first part",
        "Sign in to have it on your other devices too.",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    s.click("button \"Read How to descale a kettle again\"").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "knowledge.link", "id": "b1", "url": "https://help.example.test/descale" })
    );
    s.click("button \"Remove kettle.pdf\"").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "knowledge.source.remove", "id": "b1", "source": "s1" })
    );
    // A new name is kept on leaving, too.
    s.fill("#base-name", "Manuals").unwrap();
    s.click("#base-b2").unwrap();
    assert_eq!(one(&stage), json!({ "type": "knowledge.rename", "id": "b1", "name": "Manuals" }));
    s.click("#delete-base").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("#delete-base").unwrap();
    assert_eq!(one(&stage), json!({ "type": "knowledge.remove", "id": "b2" }));
}

#[test]
fn a_knowledge_base_says_what_is_read_what_failed_and_what_is_on_its_way() {
    let mut chats = chats_sample::start();
    chats["account"] = chats_sample::account("signed-in");
    let (mut s, stage) = open(chats);
    s.click("#to-settings").unwrap();
    s.click("tab \"Knowledge\"").unwrap();
    s.click("#base-b1").unwrap();
    stage.take();
    event(
        &mut s,
        &stage,
        knowledge(|k| {
            k["reading"] = json!({ "b1": 4 });
            (k["error"], k["syncError"], k["missing"]) = (json!("notes.bin: unsupported file type."), json!("Too slow."), json!(2));
            // More than are listed at first.
            let some: Vec<Value> = (0..60)
                .map(|i| json!({ "id": format!("n{i}"), "name": format!("note {i}.md"), "kind": "file", "chars": 60, "addedAt": 0 }))
                .collect();
            k["bases"][0]["sources"] = json!(some);
        }),
    );
    let look = s.look();
    for words in [
        "Reading 4 documents…",
        "notes.bin: unsupported file type.",
        "Too slow.",
        "2 documents are still on the way",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(s.find("#document-n59").is_err());
    s.click("#show-all").unwrap();
    assert!(s.find("#document-n59").is_ok());
    s.click("#keep-base").unwrap();
    assert_eq!(one(&stage), json!({ "type": "knowledge.sync", "id": "b1", "on": true }));
    event(
        &mut s,
        &stage,
        json!({ "seq": 2, "type": "part", "name": "knowledge", "value": { "bases": [], "reading": {}, "error": null, "missing": 0, "syncError": null } }),
    );
    assert!(s.look().contains("No collections yet."));
}

/// Every section, small and large, light and dark, in the languages with the longest words and other scripts.
#[test]
fn settings_can_be_read_and_used_everywhere() {
    for language in ["en", "de", "ja"] {
        let words = Words::new(language);
        for (size, narrow) in [("size 1280x860", false), ("size 375x812, dark", true)] {
            let (desk, _) = sample::desk_with(language, sample::view(), Some(chats_sample::start()));
            let mut s = everglass::test(desk);
            s.set(size).unwrap();
            s.settle();
            if narrow {
                s.click("#open-sidebar").unwrap();
            }
            s.click("#to-settings").unwrap();
            for id in [
                "general",
                "models",
                "appearance",
                "responses",
                "tools",
                "memory",
                "knowledge",
                "code",
                "shortcuts",
                "data",
                "about",
            ] {
                let name = words.t(&format!("settings.page.sections.{id}"));
                s.click(&format!("tab \"{name}\"")).unwrap();
                if id == "knowledge" {
                    s.click("#base-b1").unwrap();
                }
                let found = s.audit();
                assert!(found.is_empty(), "{language} {size} {id}: {found:?}");
                if id == "models" {
                    s.click("#more-ways").unwrap();
                    let here = s.audit();
                    assert!(here.is_empty(), "{language} {size} {id}: {here:?}");
                    s.click(&format!("tab \"{}\"", words.t("settings.models.tabs.providers"))).unwrap();
                    s.click("#add-custom").unwrap();
                    s.click("#provider-advanced").unwrap();
                    let form = s.audit();
                    s.click(&format!("tab \"{}\"", words.t("settings.models.tabs.presets"))).unwrap();
                    s.click("#new-preset").unwrap();
                    let form = [form, s.audit()].concat();
                    s.click(&format!("tab \"{}\"", words.t("settings.models.tabs.preferences")))
                        .unwrap();
                    s.click("#model-to-set-up").unwrap();
                    s.click("list-box-option \"gpt-oss 20B\"").unwrap();
                    let found = [form, s.audit()].concat();
                    assert!(found.is_empty(), "{language} {size} {id}: {found:?}");
                }
            }
        }
    }
}

fn go_to(s: &mut Session, stage: &Stage, section: &str) {
    s.click("#to-settings").unwrap();
    s.click(&format!("tab \"{section}\"")).unwrap();
    stage.take();
}

#[test]
fn a_preset_is_made_changed_picked_and_deleted() {
    let (mut s, stage) = open(chats_sample::start());
    go_to(&mut s, &stage, "Models");
    s.click("tab \"Presets\"").unwrap();
    assert!(s.look().contains("No presets yet."), "{}", s.look());
    s.click("#new-preset").unwrap();
    s.click("#preset-save").unwrap_err();
    s.fill("#preset-name", "Coach").unwrap();
    s.fill("#preset-instructions", "Be kind.").unwrap();
    s.fill("#preset-temperature", "0.5").unwrap();
    s.fill("#preset-maxTokens", "2000").unwrap();
    s.click("#preset-think").unwrap();
    s.click("list-box-option \"On\"").unwrap();
    s.click("#choose-b2").unwrap();
    s.click("#preset-save").unwrap();
    let made = json!({ "name": "Coach", "model": "gpt-oss-20b", "instructions": "Be kind.", "temperature": 0.5, "maxTokens": 2000,
        "think": true, "knowledge": ["b2"] });
    assert_eq!(one(&stage), json!({ "type": "preset.save", "preset": made }));
    assert!(s.find("#preset-name").is_err());

    let mut chats = chats_sample::start();
    chats["settings"]["presets"] = chats_sample::presets();
    let (mut s, stage) = open(chats);
    go_to(&mut s, &stage, "Models");
    s.click("tab \"Presets\"").unwrap();
    assert!(s.look().contains("old-model (not available now)"), "{}", s.look());
    s.click("button \"Edit Recipe helper\"").unwrap();
    s.fill("#preset-temperature", "").unwrap();
    s.click("#preset-save").unwrap();
    let kept = json!({ "id": "r1", "name": "Recipe helper", "model": "gpt-oss-20b", "instructions": "Give amounts in grams.", "think": true, "knowledge": ["b1"] });
    assert_eq!(one(&stage), json!({ "type": "preset.save", "preset": kept }));
    s.click("button \"Delete Contract reader\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "preset.remove", "id": "r2" }));
    s.key("escape").unwrap();

    // In the model menu, only the one whose model is there.
    s.click("#model").unwrap();
    assert!(!s.look().contains("Contract reader"), "{}", s.look());
    s.click("#pick-preset-r1").unwrap();
    assert_eq!(one(&stage), json!({ "type": "preset", "id": "r1" }));
}

#[test]
fn a_shortcut_gets_the_keys_that_are_pressed() {
    let (mut s, stage) = open(chats_sample::start());
    go_to(&mut s, &stage, "Keyboard shortcuts");
    let asked = || ChatAsked::Keys("searchChats".to_owned());
    s.click("#keys-searchChats").unwrap();
    let waits = |s: &mut Session, id: &str| s.look().lines().any(|l| l.contains(&format!("#keys-{id} ")) && l.ends_with("on]"));
    assert!(waits(&mut s, "searchChats"), "{}", s.look());
    s.key("primary+t").unwrap();
    assert_eq!(one(&stage), json!({ "type": "shortcut.set", "id": "searchChats", "keys": "mod+t" }));
    answer(
        &mut s,
        &stage,
        asked(),
        Ok(json!({ "refused": "reserved", "shown": ["Ctrl", "T"] })),
    );
    assert!(s.look().contains("Ctrl T is used by"), "{}", s.look());

    // Another action's, which is asked about first.
    s.key("primary+shift+p").unwrap();
    assert_eq!(one(&stage)["keys"], "mod+shift+p");
    answer(
        &mut s,
        &stage,
        asked(),
        Ok(json!({ "other": "privateChat", "shown": ["Ctrl", "Shift", "P"] })),
    );
    s.click("#keys-take").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "shortcut.set", "id": "searchChats", "keys": "mod+shift+p", "take": true })
    );
    answer(&mut s, &stage, asked(), Ok(Value::Null));

    // Esc ends the waiting and leaves Settings open.
    s.click("#keys-newChat").unwrap();
    s.key("escape").unwrap();
    assert!(commands(&stage).is_empty());
    assert!(!waits(&mut s, "newChat") && s.find("#keys-newChat").is_ok());

    s.click("#clear-newChat").unwrap();
    assert_eq!(one(&stage), json!({ "type": "shortcut.set", "id": "newChat" }));
    s.click("#reset-sidebar").unwrap();
    assert_eq!(one(&stage), json!({ "type": "shortcut.reset", "id": "sidebar" }));
    answer(
        &mut s,
        &stage,
        ChatAsked::Keys("sidebar".to_owned()),
        Ok(json!({ "other": "newChat" })),
    );
    assert!(s.look().contains("has the default keys now"), "{}", s.look());
    s.click("#keys-reset").unwrap();
    assert_eq!(one(&stage), json!({ "type": "shortcut.reset" }));
}

#[test]
fn the_users_own_keys_do_what_they_say() {
    let (mut s, stage) = open(chats_sample::start());
    let shown = |s: &mut Session| s.find("#find-chats").is_ok();
    // Its default keys were given up for others.
    s.key("primary+b").unwrap();
    assert!(shown(&mut s));
    s.key("primary+j").unwrap();
    assert!(!shown(&mut s));
    s.key("primary+shift+p").unwrap();
    assert_eq!(one(&stage), json!({ "type": "private", "on": true }));
    s.key("primary+shift+/").unwrap();
    assert!(s.find("#keys-searchChats").is_ok());
}

/// Settings on one of the account's sections, signed in.
fn account_settings(section: &str) -> (Session, Stage) {
    let (mut s, stage) = open(with_account(chats_sample::account("signed-in")));
    go_to(&mut s, &stage, section);
    s.settle();
    (s, stage)
}

fn changed(over: Value) -> Result<Value, String> {
    let mut all = json!({ "said": null, "error": null, "confirm": false, "account": null });
    for (name, value) in over.as_object().unwrap() {
        all[name] = value.clone();
    }
    Ok(all)
}

#[test]
fn a_password_is_changed_and_then_forgotten() {
    let (mut s, stage) = account_settings("Security");
    s.click("#current-password").unwrap();
    s.type_text("made-up").unwrap();
    s.click("#new-password").unwrap();
    s.type_text("made-up-too").unwrap();
    s.click("#again-password").unwrap();
    s.type_text("made-up-too").unwrap();
    assert!(!s.look().contains("made-up"), "never shown: {}", s.look());
    s.click("#change-password").unwrap();
    let asked = stage.take();
    let Some(Out::Call(Tag::Chat(tag), _, Some(command))) = asked.into_iter().next() else {
        panic!()
    };
    let sent = json!({ "type": "account.password", "password": "made-up", "next": "made-up-too", "again": "made-up-too" });
    assert_eq!(command, sent);

    // A refusal keeps what was typed, so that it can be put right.
    answer(
        &mut s,
        &stage,
        tag.clone(),
        changed(json!({ "error": "That password isn't right." })),
    );
    assert!(s.look().contains("That password isn't right."));
    s.click("#change-password").unwrap();
    assert_eq!(one(&stage), sent);
    answer(&mut s, &stage, tag, changed(json!({ "said": "Password changed." })));
    assert!(s.look().contains("Password changed."));
    assert_eq!(s.find("#current-password").unwrap().value.unwrap_or_default(), "");
    assert!(s.click("#change-password").is_err(), "there is nothing to change it to");
}

#[test]
fn two_step_sign_in_shows_its_key_and_codes_once() {
    let (mut s, stage) = account_settings("Security");
    s.click("#step-password").unwrap();
    s.type_text("made-up").unwrap();
    s.click("#step-setup").unwrap();
    let (tag, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "account.2fa", "step": "setup", "password": "made-up" }));
    let key = json!({ "setup": { "key": "MADEUPKEYMADEUPK", "link": "otpauth://made-up" } });
    answer(&mut s, &stage, tag.clone(), changed(key));
    assert!(s.look().contains("MADE UPKE YMAD EUPK"), "{}", s.look());
    s.click("#step-code").unwrap();
    s.type_text("123 456").unwrap();
    s.click("#step-on").unwrap();
    assert_eq!(one(&stage), json!({ "type": "account.2fa", "step": "enable", "code": "123 456" }));
    answer(
        &mut s,
        &stage,
        tag,
        changed(json!({ "codes": ["one-code", "two-code", "three-code"] })),
    );
    let look = s.look();
    assert!(look.contains("three-code") && !look.contains("MADE UPKE"), "{look}");
    s.click("#codes-saved").unwrap();
    assert!(!s.look().contains("one-code"));
}

#[test]
fn devices_are_signed_out_and_the_account_is_only_deleted_when_its_email_is_typed() {
    let (mut s, stage) = account_settings("Devices");
    assert!(s.look().contains("with a password"), "{}", s.look());
    s.click("#sign-out-d2").unwrap();
    let (tag, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "account.signOutDevice", "id": "d2" }));
    assert!(s.click("#sign-out-others").is_err(), "one at a time");
    answer(&mut s, &stage, tag, changed(json!({})));
    s.click("#sign-out-everywhere").unwrap();
    assert!(commands(&stage).is_empty(), "it asks first");
    s.click("#sure").unwrap();
    let (tag, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "account.signOutEverywhere" }));
    answer(&mut s, &stage, tag, Ok(Value::Null));
    assert!(s.find("#settings-section").is_err(), "the account is gone from here");

    let (mut s, stage) = account_settings("Your data");
    s.click("#delete-password").unwrap();
    s.type_text("made-up").unwrap();
    s.click("#delete-email").unwrap();
    s.type_text("kim@example.test").unwrap();
    assert!(s.click("#delete-account").is_err());
    s.key("primary+a").unwrap();
    s.type_text("Sam@example.test").unwrap();
    s.click("#delete-account").unwrap();
    let (tag, command) = commands(&stage).remove(0);
    assert_eq!(command["type"], "account.delete");
    let refused = json!({ "error": "Confirm it's you first.", "confirm": true });
    answer(&mut s, &stage, tag, changed(refused));
    assert!(s.look().contains("Confirm it's you first."));
    s.find("#confirm-in-browser").expect("the way to do it on the service's site");
}

#[test]
fn the_accounts_sections_are_there_once_signed_in() {
    let (mut s, _) = settings("General");
    for name in ["Profile", "Security", "Devices", "Usage"] {
        assert!(s.find(&format!("tab \"{name}\"")).is_err(), "{name}");
    }
    assert!(s.find("heading \"Account\"").is_err());
    let (mut s, _) = account_settings("Profile");
    let above = s.find("heading \"Account\"").unwrap().rect;
    assert!(
        above.y1 <= s.find("tab \"Profile\"").unwrap().rect.y0,
        "the account's own are under its name"
    );
    // On a phone the page's name is in the middle of the row.
    s.set("size 375x812").unwrap();
    s.click("tab \"Security\"").unwrap();
    s.settle();
    let tab = s.find("tab \"Security\"").unwrap().rect;
    assert!(((tab.x0 + tab.x1) / 2.0 - 187.5).abs() < 2.0, "{tab:?}");
    let mut bad = Vec::new();
    for language in ["en", "de", "ja"] {
        let words = Words::new(language);
        for size in ["size 1280x860", "size 375x812, dark"] {
            let chats = with_account(chats_sample::account("signed-in"));
            let mut s = everglass::test(sample::desk_with(language, sample::view(), Some(chats)).0);
            s.set(size).unwrap();
            s.settle();
            if size.contains("375") {
                s.click("#open-sidebar").unwrap();
            }
            s.click("#to-settings").unwrap();
            for id in ["profile", "security", "devices", "usage", "data"] {
                s.click(&format!("tab \"{}\"", words.t(&format!("settings.page.sections.{id}"))))
                    .unwrap();
                let found = s.audit();
                bad.extend(found.into_iter().map(|f| format!("{language} {size} {id}: {f:?}")));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

#[test]
fn keeping_awake_what_the_system_has_and_counting_go_back_when_they_cant_be_saved() {
    let (mut s, stage) = settings("General");
    s.click("#keep-awake").unwrap();
    s.click("list-box-option \"Off\"").unwrap();
    let call = |stage: &Stage| {
        let set = |o| match o {
            Out::Call(Tag::Chat(tag), channel, Some(arg)) if channel.ends_with(":set") => Some((tag, channel, arg)),
            _ => None,
        };
        stage.take().into_iter().find_map(set).expect("the change is sent")
    };
    let (tag, channel, arg) = call(&stage);
    assert_eq!((channel, arg), ("keep-awake:set", json!({ "mode": "off" })));
    answer(&mut s, &stage, tag, Ok(json!({ "ok": false, "error": "read-only" })));
    let look = s.look();
    assert!(
        look.contains("Couldn't save the setting.") && look.contains("While NeuralGTR works"),
        "{look}"
    );
    for (n, (switch, sent)) in [
        ("#at-login", "login:set"),
        ("#in-menu", "menu:set"),
        ("#engine-lock", "engine-lock:set"),
        ("#engine-outside", "engine-outside:set"),
    ]
    .into_iter()
    .enumerate()
    {
        s.click(switch).unwrap();
        let (tag, channel, arg) = call(&stage);
        assert_eq!((channel, arg), (sent, json!({ "on": false })));
        answer(&mut s, &stage, tag, Ok(json!({ "ok": false, "error": "read-only" })));
        assert_eq!(s.find(switch).unwrap().checked, Some(true));
        assert_eq!(s.look().matches("Couldn't save the setting.").count(), n + 2);
    }
    s.click("tab \"Your data\"").unwrap();
    stage.take();
    s.click("#counting").unwrap();
    let (tag, channel, arg) = call(&stage);
    assert_eq!((channel, arg), ("counting:set", json!({ "on": false })));
    answer(&mut s, &stage, tag, Err("gone".to_owned()));
    assert_eq!(s.find("#counting").unwrap().checked, Some(true));
}

#[test]
fn settings_name_what_to_install_only_where_it_is_missing() {
    let (mut s, stage) = settings("Tools");
    let mut says = |lacks: Value| {
        s.click("tab \"Tools\"").unwrap();
        stage.take();
        s.click("tab \"General\"").unwrap();
        let asks = |o: &Out| matches!(o, Out::Call(Tag::Chat(ChatAsked::Missing), "missing:get", None));
        assert!(stage.take().iter().any(asks), "it is asked anew each time");
        answer(&mut s, &stage, ChatAsked::Missing, Ok(json!({ "ok": true, "value": lacks })));
        s.look()
    };
    const SOUND: &str = "libwebkit2gtk-4.1-0 and libasound2t64 on Debian and Ubuntu";
    assert!(!says(json!([])).contains(SOUND));
    let look = says(json!(["sound"]));
    assert!(look.contains("No sound or microphone") && look.contains(SOUND), "{look}");
    let look = says(json!(["spelling"]));
    assert!(look.contains("neither hunspell nor aspell") && !look.contains(SOUND), "{look}");
    assert_eq!(says(json!(["sound", "spelling"])).matches("on Debian and Ubuntu").count(), 2);
    assert!(!says(json!([])).contains("on Debian and Ubuntu"), "all was installed");
}

#[test]
fn about_says_how_the_updates_are_and_what_can_be_done() {
    let (mut s, stage) = open(with_account(chats_sample::account("signed-in")));
    s.click("#to-settings").unwrap();
    stage.take();
    s.click("tab \"About\"").unwrap();
    let mut asked = commands(&stage);
    assert_eq!(asked.remove(0), (ChatAsked::Devices, json!({ "type": "account.devices" })));
    answer(&mut s, &stage, ChatAsked::Devices, Ok(chats_sample::devices()));
    let look = s.look();
    assert!(look.contains("Signed in on 3 devices") && look.contains("This device"), "{look}");

    let calls = |stage: &Stage| -> Vec<&'static str> {
        let call = |o| if let Out::Call(_, channel, _) = o { Some(channel) } else { None };
        stage.take().into_iter().filter_map(call).collect()
    };
    let tell = |s: &mut Session, change: Value| {
        stage.say(Msg::Notice("chat:updates".to_owned(), chats_sample::update(change)));
        s.settle();
        s.look()
    };
    let look = tell(&mut s, json!({}));
    assert!(look.contains("Version 0.3.0") && look.contains("Checked 5 min ago"), "{look}");
    s.click("#update").unwrap();
    assert_eq!(calls(&stage), ["updates:check"]);
    let look = tell(
        &mut s,
        json!({ "status": "downloading", "newer": { "version": "0.4.0", "url": null } }),
    );
    assert!(look.contains("Downloading version 0.4.0") && s.find("#update").is_err(), "{look}");
    let look = tell(
        &mut s,
        json!({ "status": "error", "error": "The update server couldn't be reached." }),
    );
    assert!(look.contains("couldn't be reached"), "{look}");
    let look = tell(
        &mut s,
        json!({ "newer": { "version": "0.4.0", "url": "https://example.test/0.4.0" } }),
    );
    assert!(look.contains("Version 0.4.0 is available"), "{look}");
    s.click("#update").unwrap();
    assert_eq!(s.opened(), ["https://example.test/0.4.0"]);
    // One that a store or a Linux repository brings: there is nothing to download.
    for (by, words) in [("store", "from the store you got"), ("repository", "software updates")] {
        let look = tell(&mut s, json!({ "newer": { "version": "0.4.0", "url": null, "brought": by } }));
        assert!(look.contains("Version 0.4.0 is available") && look.contains(words), "{look}");
        assert_eq!(s.audit(), [], "{by}");
        stage.take();
        s.click("#update").unwrap();
        assert_eq!(calls(&stage), ["updates:check"]);
    }
    tell(&mut s, json!({ "status": "ready", "newer": { "version": "0.4.0", "url": null } }));
    s.click("#update").unwrap();
    assert_eq!(calls(&stage), ["updates:restart"]);
    assert!(s.audit().is_empty(), "{:?}", s.audit());
}

/// Calls about the account the window made.
fn account_calls(stage: &Stage) -> Vec<(&'static str, Option<Value>)> {
    let call = |o| match o {
        Out::Call(Tag::Chat(ChatAsked::SignIn), channel, arg) => Some((channel, arg)),
        _ => None,
    };
    stage.take().into_iter().filter_map(call).collect()
}

fn with_account(account: Value) -> Value {
    let mut chats = chats_sample::start();
    chats["account"] = account;
    chats
}

#[test]
fn signing_in_opens_the_browser_at_once_and_says_to_finish_there() {
    let (mut s, stage) = open(with_account(chats_sample::account("signed-out")));
    s.click("#sign-in").unwrap();
    assert_eq!(account_calls(&stage), [("account:sign-in", Some(json!({})))]);
    let (mut s, stage) = open(with_account(chats_sample::account("waiting")));
    s.click("#sign-in").unwrap();
    assert!(account_calls(&stage).is_empty(), "the browser is open already");
    let look = s.look();
    assert!(look.contains("neuralgtr.example") && !look.contains("<strong>"), "{look}");
    s.click("#reopen").unwrap();
    s.click("#cancel-sign-in").unwrap();
    assert_eq!(account_calls(&stage), [("account:reopen", None), ("account:cancel", None)]);
    assert!(s.find("#sign-in-dialog").is_err());
}

#[test]
fn a_sign_in_that_fails_says_why_and_another_server_can_be_typed() {
    let mut account = chats_sample::account("signed-out");
    account["host"] = json!("");
    let (mut s, stage) = open(with_account(account));
    s.click("#sign-in").unwrap();
    assert!(account_calls(&stage).is_empty(), "there is no address yet");
    s.fill("#server", "nowhere").unwrap();
    s.click("#sign-in-go").unwrap();
    assert_eq!(account_calls(&stage), [("account:sign-in", Some(json!({ "server": "nowhere" })))]);
    answer(
        &mut s,
        &stage,
        ChatAsked::SignIn,
        Err("Give the service's https address.".to_owned()),
    );
    assert!(s.look().contains("Give the service's https address."), "{}", s.look());
}

#[test]
fn whoever_is_signed_in_is_named_and_can_sign_out() {
    let (mut s, stage) = open(with_account(chats_sample::account("signed-in")));
    s.click("#account").unwrap();
    assert!(s.look().contains("sam@example.test"), "{}", s.look());
    s.click("menu-item \"Sign out\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "account.signOut" }));
    let mut account = chats_sample::account("signed-out");
    account["unanswered"] = json!("sam@example.test");
    let (mut s, stage) = open(with_account(account));
    assert!(s.look().contains("isn't answering"), "{}", s.look());
    s.click("#ask-again").unwrap();
    assert_eq!(one(&stage), json!({ "type": "account.refresh" }));
}

#[test]
fn a_provider_is_connected_with_a_key_that_is_then_forgotten() {
    let (mut s, stage) = settings("Models");
    s.click("tab \"API keys\"").unwrap();
    let look = s.look();
    assert!(look.contains("Garage server") || s.find("#connection-m2").is_ok(), "{look}");
    s.fill("#provider-query", "mistr").unwrap();
    assert!(s.find("#add-openai").is_err());
    s.click("#add-mistral").unwrap();
    s.fill("#provider-key", "sk-made-up-1234").unwrap();
    assert!(!s.look().contains("sk-made-up"), "a key is never shown");
    s.click("#provider-test").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        (&command["type"], &command["key"]),
        (&json!("provider.test"), &json!("sk-made-up-1234"))
    );
    answer(
        &mut s,
        &stage,
        asked,
        Ok(json!({ "ok": false, "error": "Mistral refused the key." })),
    );
    assert!(s.look().contains("Mistral refused the key."), "{}", s.look());
    s.click("#provider-save").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        (&command["type"], &command["kind"], &command["where"]),
        (&json!("provider.save"), &json!("mistral"), &json!("device"))
    );
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert_eq!(one(&stage), json!({ "type": "providers" }));
    assert!(s.find("#provider-form").is_err());
    s.click("#add-mistral").unwrap();
    assert_eq!(s.find("#provider-key").unwrap().value.unwrap_or_default(), "");
}

#[test]
fn a_key_that_no_keychain_seals_says_at_its_provider_how_long_it_lasts() {
    let (mut s, stage) = settings("Models");
    s.click("tab \"API keys\"").unwrap();
    const WARNS: &str = "is forgotten when you quit";
    assert!(!s.look().contains(WARNS), "{}", s.look());
    s.click("#add-mistral").unwrap();
    s.fill("#provider-key", "sk-made-up-1234").unwrap();
    s.click("#provider-save").unwrap();
    let asked = commands(&stage).remove(0).0;
    answer(&mut s, &stage, asked, Ok(Value::Null));
    let asked = commands(&stage).remove(0).0;
    let mut list = chats_sample::providers();
    list["connections"][0]["untilQuit"] = json!(true);
    answer(&mut s, &stage, asked, Ok(list));
    assert_eq!(s.look().matches(WARNS).count(), 1, "{}", s.look());
    assert_eq!(s.look().contains("gnome-keyring or KWallet"), cfg!(target_os = "linux"));
}

#[test]
fn a_connection_is_changed_or_removed() {
    let (mut s, stage) = settings("Models");
    s.click("tab \"API keys\"").unwrap();
    stage.take();
    s.click("button \"Edit Garage server\"").unwrap();
    assert_eq!(
        s.find("#provider-address").unwrap().value.unwrap_or_default(),
        "https://models.example.test/v1"
    );
    s.click("#provider-save").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    // An empty key keeps the one saved.
    assert_eq!(
        (&command["id"], &command["was"], &command["key"]),
        (&json!("m2"), &json!("device"), &json!(""))
    );
    answer(&mut s, &stage, asked, Err("The keychain is locked.".to_owned()));
    assert!(s.look().contains("The keychain is locked."), "{}", s.look());
    s.click("#provider-cancel").unwrap();
    s.click("button \"Remove OpenAI\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "provider.remove", "id": "m1", "where": "device" }));
}

#[test]
fn how_models_are_used_is_saved_piece_by_piece() {
    let (mut s, stage) = settings("Models");
    s.click("tab \"Preferences\"").unwrap();
    stage.take();
    s.fill("#limit-day", "$2.5").unwrap();
    s.key("enter").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "spendLimits": { "day": 2.5 } }));
    s.fill("#limit-day", "none").unwrap();
    s.key("enter").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "spendLimits": null }));
    s.click("#model-to-set-up").unwrap();
    s.click("list-box-option \"gpt-oss 20B\"").unwrap();
    s.fill("#option-alias", "Quick").unwrap();
    s.fill("#option-topP", "0.9").unwrap();
    stage.take();
    // Leaving the page saves what a field still holds, beside what was saved before.
    s.click("tab \"API keys\"").unwrap();
    assert_eq!(
        one(&stage)["change"],
        json!({ "modelOptions": { "gpt-oss-20b": { "alias": "Quick", "topP": 0.9 } } })
    );
}

#[test]
fn a_providers_model_takes_raw_fields_and_the_setup_goes_to_a_file() {
    let (mut s, stage) = settings("Models");
    let models = json!([{ "id": "gpt-oss-20b" }, { "id": "ext:c1:made-up" }]);
    part(&mut s, &stage, 1, "models", models);
    s.click("tab \"Preferences\"").unwrap();
    s.click("#model-to-set-up").unwrap();
    s.click("list-box-option \"gpt-oss 20B\"").unwrap();
    assert!(s.find("#option-extra").is_err(), "only a provider's model");
    s.click("#model-to-set-up").unwrap();
    s.click("list-box-option \"made-up\"").unwrap();
    stage.take();
    s.fill("#option-extra", "[7]").unwrap();
    let mut asked = commands(&stage);
    asked.retain(|(_, c)| c["type"] == "models.extra.check");
    let (tag, command) = asked.pop().unwrap();
    assert_eq!(command["text"], "[7]");
    answer(&mut s, &stage, tag.clone(), Ok(json!("Write a JSON object.")));
    assert!(s.look().contains("Write a JSON object."), "{}", s.look());
    // An answer about words that are no longer there is passed over.
    s.fill("#option-extra", "{}").unwrap();
    stage.take();
    answer(&mut s, &stage, tag, Ok(json!("Write a JSON object.")));
    assert!(!s.look().contains("Write a JSON object."));

    s.click("#file-keys").unwrap();
    s.click("#export-setup").unwrap();
    s.step("files /made-up/setup.json").unwrap();
    let (tag, command) = commands(&stage).pop().unwrap();
    assert_eq!(
        command,
        json!({ "type": "models.setup.export", "keys": true, "path": "/made-up/setup.json" })
    );
    answer(&mut s, &stage, tag, Err("There is no room left on the disk.".to_owned()));
    assert!(s.look().contains("no room left"));
    s.click("#import-setup").unwrap();
    s.step("files /made-up/setup.json").unwrap();
    let (tag, command) = commands(&stage).pop().unwrap();
    assert_eq!(command, json!({ "type": "models.setup.import", "path": "/made-up/setup.json" }));
    answer(&mut s, &stage, tag, Ok(json!("Imported 1 provider and 0 model settings.")));
    assert!(s.look().contains("Imported 1 provider") && !s.look().contains("no room left"));
}

/// The setup's last step, without an account.
fn to_models(s: &mut Session) {
    s.click("#setup-on").unwrap();
    s.click("#setup-without").unwrap();
    s.click("#setup-on").unwrap();
}

#[test]
fn the_first_start_sets_up_the_look_and_the_account() {
    let (mut s, stage) = open(chats_sample::start());
    let ask = json!({ "pick": null, "working": false, "error": null });
    part(&mut s, &stage, 1, "welcome", ask);
    stage.take();
    // How it looks is worn at once, as in Settings.
    s.click("#theme-dark").unwrap();
    assert_eq!(one(&stage), json!({ "type": "look", "theme": "dark", "look": null }));
    s.click("#swatch-midnight").unwrap();
    assert_eq!(one(&stage), json!({ "type": "look", "look": "midnight" }));
    s.click("#setup-on").unwrap();

    // What may be saved is chosen before anybody signs in, and what is missed without an account is said.
    assert!(s.look().contains("What you'll miss"), "{}", s.look());
    assert!(s.find("#setup-on").is_err(), "the cards have the two ways on");
    s.click("#saves-sync").unwrap();
    assert_eq!(one(&stage), json!({ "type": "account.feature", "feature": "sync", "on": false }));
    let mut account = chats_sample::account("signed-out");
    account["off"] = json!(["sync"]);
    part(&mut s, &stage, 2, "account", account);
    assert_eq!(s.find("#saves-sync").unwrap().checked, Some(false));
    // Signing in is asked over the setup, and Escape closes only that.
    s.click("#setup-sign-in").unwrap();
    assert!(s.look().contains("Sign in with browser"), "{}", s.look());
    s.key("escape").unwrap();
    assert!(
        s.find("#welcome").is_ok() && !s.look().contains("Sign in with browser"),
        "{}",
        s.look()
    );
    s.click("#setup-back").unwrap();
    s.click("#setup-on").unwrap();

    // Signed in, the same switches stay, with the way on.
    let mut account = chats_sample::account("signed-in");
    account["off"] = json!(["sync"]);
    part(&mut s, &stage, 3, "account", account);
    assert!(s.look().contains("sam@example.test"), "{}", s.look());
    assert_eq!(s.find("#saves-sync").unwrap().checked, Some(false));
    s.click("#setup-on").unwrap();
    s.find("#starts-memory").unwrap();
    s.click("#setup-on").unwrap();
    s.find("#route-local").unwrap();
}

#[test]
fn the_first_start_shows_what_is_on_and_turns_it_off() {
    let (mut s, stage) = open(chats_sample::start());
    let mut api = chats_sample::start()["localApi"].clone();
    api["on"] = json!(true);
    part(&mut s, &stage, 1, "localApi", api.clone());
    part(
        &mut s,
        &stage,
        2,
        "welcome",
        json!({ "pick": null, "missing": null, "working": false, "error": null }),
    );
    s.click("#setup-on").unwrap();
    stage.take();
    s.click("#setup-without").unwrap();
    // The host is asked for what the window doesn't know yet.
    let asked =
        |o: &Out| matches!(o, Out::Call(_, "counting:get", _)) || matches!(o, Out::Call(_, _, Some(arg)) if arg["type"] == "anywhere");
    assert_eq!(stage.take().iter().filter(|o| asked(o)).count(), 2);

    for (id, call) in [
        ("api", json!({ "type": "local.api", "change": { "on": false } })),
        ("memory", json!({ "type": "settings", "change": { "memory": false } })),
        ("autoSearch", json!({ "type": "settings", "change": { "autoSearch": false } })),
        (
            "computerAccess",
            json!({ "type": "settings", "change": { "computerAccess": false } }),
        ),
        ("counting", json!({ "on": false })),
    ] {
        let id = format!("#starts-{id}");
        assert_eq!(s.find(&id).unwrap().checked, Some(true), "{id}");
        stage.take();
        s.click(&id).unwrap();
        let said: Vec<Value> = stage
            .take()
            .into_iter()
            .filter_map(|o| if let Out::Call(_, _, arg) = o { arg } else { None })
            .collect();
        assert!(said.contains(&call), "{id}: {said:?}");
    }
    s.find("#starts-anywhere").unwrap();

    // Without a keychain there is no key, so there is nothing to switch.
    api["keychain"] = json!(false);
    part(&mut s, &stage, 3, "localApi", api);
    assert!(s.find("#starts-api").is_err());
}

#[test]
fn a_computer_that_no_recommended_model_fits_is_told_why() {
    for (missing, words) in [("memory", "with this computer's memory"), ("disk", "enough free disk space")] {
        let (mut s, stage) = open(chats_sample::start());
        part(
            &mut s,
            &stage,
            1,
            "welcome",
            json!({ "pick": null, "missing": missing, "working": false, "error": null }),
        );
        to_models(&mut s);
        assert!(s.find("#route-local").unwrap().name.contains(words), "{}", s.look());
    }
}

#[test]
fn the_first_start_asks_where_chats_run() {
    let ask = |pick: Value, working: bool, error: Value| json!({ "pick": pick, "working": working, "error": error });
    let pick = json!({ "kind": "get", "name": "Made-up 9B", "size": 5.7e9 });
    let (mut s, stage) = open(chats_sample::start());
    part(&mut s, &stage, 1, "welcome", ask(pick.clone(), false, Value::Null));
    to_models(&mut s);
    assert!(s.look().contains("Gets Made-up 9B (5.7 GB)"), "{}", s.look());
    stage.take();
    s.click("#route-local").unwrap();
    assert_eq!(one(&stage), json!({ "type": "welcome.local" }));
    part(&mut s, &stage, 2, "welcome", ask(pick.clone(), true, Value::Null));
    assert!(s.look().contains("Starting Made-up 9B"), "{}", s.look());
    let load = json!({ "status": "downloading", "id": 1, "label": "Made-up", "quant": null, "done": 1.0e9, "total": 5.7e9 });
    part(&mut s, &stage, 3, "localDownload", load);
    assert!(s.look().contains("Downloading Made-up 9B"), "{}", s.look());
    // Pressed again while it works, nothing more is asked.
    stage.take();
    s.click("#route-local").unwrap();
    assert!(commands(&stage).is_empty());
    part(&mut s, &stage, 4, "welcome", ask(pick, false, json!("The disk is full.")));
    assert!(s.look().contains("The disk is full. Click to try again"), "{}", s.look());

    s.click("#route-key").unwrap();
    assert_eq!(commands(&stage)[0].1, json!({ "type": "welcome.close" }));
    part(&mut s, &stage, 5, "welcome", Value::Null);
    assert!(s.find("tab \"API keys\"").unwrap().checked == Some(true), "a key is added there");
    s.key("escape").unwrap();
    // Closing it is the third way: nothing to set up.
    part(&mut s, &stage, 6, "welcome", ask(Value::Null, false, Value::Null));
    stage.take();
    s.key("escape").unwrap();
    assert_eq!(one(&stage), json!({ "type": "welcome.close" }));
}

#[test]
fn an_answered_first_start_is_gone_before_the_host_says_so() {
    let ask = json!({ "pick": null, "working": false, "error": null });
    let gone = |s: &mut Session| s.find("#welcome").is_err() && s.find("#welcome-behind").is_err();
    let close = json!({ "type": "welcome.close" });
    for (route, tab) in [
        ("#route-key", Some("API keys")),
        ("#route-local", Some("On this computer")),
        ("#route-hosted", None),
        ("escape", None),
    ] {
        let (mut s, stage) = open(chats_sample::start());
        part(&mut s, &stage, 1, "welcome", ask.clone());
        stage.take();
        let answered = |s: &mut Session| {
            if route == "escape" {
                s.key(route).unwrap();
            } else {
                to_models(s);
                stage.take();
                s.click(route).unwrap();
            }
            let (asked, command) = commands(&stage).remove(0);
            assert_eq!(command, close, "{route}");
            assert!(gone(s), "{route}: {}", s.look());
            asked
        };
        // The host hasn't said a word yet, and what is under it can be pressed.
        let asked = answered(&mut s);
        if let Some(tab) = tab {
            s.click(&format!("tab \"{tab}\"")).unwrap();
        }
        // Other news of it on the way changes nothing.
        part(&mut s, &stage, 2, "welcome", ask.clone());
        assert!(gone(&mut s), "{route}");
        // It couldn't be kept: that is said, and it is asked again.
        answer(&mut s, &stage, asked, Err("The app's service didn't answer.".to_owned()));
        assert!(
            s.find("#welcome").is_ok() && s.look().contains("service didn't answer"),
            "{route}: {}",
            s.look()
        );
        // Kept this time: the answer comes first, the state after it.
        let asked = answered(&mut s);
        answer(&mut s, &stage, asked, Ok(Value::Null));
        assert!(gone(&mut s), "{route}");
        part(&mut s, &stage, 3, "welcome", Value::Null);
        assert!(gone(&mut s), "{route}");
        // A question that comes after it is a new one.
        part(&mut s, &stage, 4, "welcome", ask.clone());
        assert!(s.find("#welcome").is_ok(), "{route}");
    }
}

#[test]
fn a_chosen_model_that_cant_be_reached_is_said_so_and_never_called_hosted() {
    let mut chats = chats_sample::start();
    let away = "ext:work0001:claude-x";
    chats["settings"]["model"] = json!(away);
    let mut name = chats["modelNames"]["gpt-oss-20b"].clone();
    name["title"] = json!("Claude X");
    name["place"] = json!("missing");
    chats["modelNames"][away] = name;
    let (mut s, _) = open(chats);
    s.find("combo-box \"Model: Claude X. Can't be reached\"").unwrap();
    for size in ["size 1100x720", "size 375x812, dark"] {
        s.set(size).unwrap();
        assert!(s.audit().is_empty(), "{:?}", s.audit());
    }
}

/// The tip the window asks for, given this one.
fn tip(s: &mut Session, stage: &Stage, id: &str) -> Value {
    s.wait(31.0);
    let asked = stage.take().into_iter().rev().find_map(|o| match o {
        Out::Call(Tag::Chat(ChatAsked::Tip), _, asked) => asked,
        _ => None,
    });
    let asked = asked.expect("asks for a tip");
    answer(s, stage, ChatAsked::Tip, Ok(json!({ "id": id, "text": "A made-up hint." })));
    asked
}

#[test]
fn a_tip_is_beside_its_control_until_it_is_read_or_used() {
    let (mut s, stage) = open(chats_sample::start());
    let asked = tip(&mut s, &stage, "attach");
    let there = asked["available"].as_array().unwrap();
    assert!(there.contains(&json!("attach")) && there.contains(&json!("settings")), "{asked}");
    assert!(s.look().contains("A made-up hint."), "{}", s.look());
    s.click("#tip-seen").unwrap();
    assert_eq!(one(&stage), json!({ "type": "tip.seen", "id": "attach" }));
    assert!(!s.look().contains("A made-up hint."));
    // Escape closes one, and so does using what it is about.
    tip(&mut s, &stage, "projects");
    s.key("escape").unwrap();
    assert_eq!(one(&stage), json!({ "type": "tip.seen", "id": "projects" }));
    tip(&mut s, &stage, "settings");
    s.click("#to-settings").unwrap();
    assert_eq!(commands(&stage)[0].1, json!({ "type": "tip.seen", "id": "settings" }));
    s.key("escape").unwrap();
    tip(&mut s, &stage, "model");
    s.click("#model").unwrap();
    assert_eq!(one(&stage), json!({ "type": "tip.seen", "id": "model" }));
    assert!(s.find("list-box-option \"gpt-oss 20B\"").is_ok(), "its menu is open: {}", s.look());
    s.key("escape").unwrap();
    tip(&mut s, &stage, "attach");
    s.click("#skip-tips").unwrap();
    assert_eq!(one(&stage), json!({ "type": "tip.skip" }));
}

#[test]
fn the_first_start_and_tips_can_be_read_everywhere() {
    let mut bad = Vec::new();
    for language in ["en", "de", "ja"] {
        for size in ["size 1280x860", "size 375x812, dark"] {
            let mut start = chats_sample::start();
            start["welcome"] = json!({ "pick": { "kind": "get", "name": "Made-up 9B", "size": 5.7e9 }, "working": true, "error": null });
            let (desk, stage) = sample::desk_with(language, sample::view(), Some(start));
            let mut s = everglass::test(desk);
            s.set(size).unwrap();
            s.settle();
            for step in ["#setup-on", "#setup-without", "#setup-on", ""] {
                bad.extend(s.audit().into_iter().map(|f| format!("{language} {size} before {step:?}: {f:?}")));
                if !step.is_empty() {
                    s.click(step).unwrap();
                }
            }
            part(&mut s, &stage, 1, "welcome", Value::Null);
            let hints = ["attach", "model"]
                .into_iter()
                .chain(size.contains("1280").then_some(["projects", "settings"]).into_iter().flatten());
            for id in hints {
                tip(&mut s, &stage, id);
                bad.extend(s.audit().into_iter().map(|f| format!("{language} {size} {id}: {f:?}")));
                s.click("#tip-seen").unwrap();
            }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// The host says a part of its state anew.
fn part(s: &mut Session, stage: &Stage, seq: u64, name: &str, value: Value) {
    event(s, stage, json!({ "seq": seq, "type": "part", "name": name, "value": value }));
}

#[test]
fn a_model_is_found_and_its_size_picked() {
    let (mut s, stage) = settings("Models");
    s.fill("#find-model", "qwen").unwrap();
    s.settle();
    s.wait(1.0);
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        command,
        json!({ "type": "local.search", "query": "qwen", "engine": "llama", "job": "chat" })
    );
    // An answer to words that are no longer there is passed over.
    s.fill("#find-model", "qwen coder").unwrap();
    s.wait(1.0);
    let (newer, _) = commands(&stage).remove(0);
    let found = |repo: &str| json!([{ "repo": repo, "downloads": 48_210, "gated": false, "params": 9.0e9, "size": 5.7e9, "fit": null }]);
    answer(&mut s, &stage, newer, Ok(found("unsloth/Coder-9B-GGUF")));
    answer(&mut s, &stage, asked, Ok(found("old/Old-GGUF")));
    let look = s.look();
    assert!(
        look.contains("Coder-9B-GGUF") && look.contains("48K downloads") && !look.contains("Old-GGUF"),
        "{look}"
    );
    s.click("#sizes-unsloth/Coder-9B-GGUF").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command["type"], "local.files");
    let fit = json!({ "level": "too-big", "need": 40e9, "memory": 25e9, "gpu": true, "diskShort": true });
    let files = json!({ "repo": "unsloth/Coder-9B-GGUF", "gated": false, "pick": "q4.gguf",
        "quants": [{ "quant": "Q4_K_M", "file": "q4.gguf", "parts": 2, "size": 5.7e9, "fit": fit }] });
    answer(&mut s, &stage, asked, Ok(files));
    let look = s.look();
    for words in ["Best here", "2 files", "May not fit", "Not enough free disk space for it."] {
        assert!(look.contains(words), "{words}: {look}");
    }
    s.click("#get-q4.gguf").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "local.get", "repo": "unsloth/Coder-9B-GGUF", "file": "q4.gguf", "engine": "llama" })
    );
}

#[test]
fn a_search_that_fails_or_finds_nothing_says_so() {
    let (mut s, stage) = settings("Models");
    s.fill("#find-model", "zzz").unwrap();
    s.wait(1.0);
    let (asked, _) = commands(&stage).remove(0);
    assert!(s.look().contains("Searching…"));
    answer(&mut s, &stage, asked, Err("Hugging Face didn't answer in time.".to_owned()));
    assert!(
        s.look().contains("Couldn't search: Hugging Face didn't answer in time."),
        "{}",
        s.look()
    );
    s.click("#job-speak").unwrap();
    s.wait(1.0);
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command["job"], "speak");
    answer(&mut s, &stage, asked, Ok(json!([])));
    assert!(s.look().contains("No models found for “zzz”."), "{}", s.look());
}

#[test]
fn a_model_is_started_changed_and_removed_after_a_question() {
    let (mut s, stage) = settings("Models");
    s.click("#run-gpt-oss-20b-local").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "local.start", "id": "gpt-oss-20b-local" }));
    // One thing at a time.
    assert!(s.find("#run-qwen3.8-9b").unwrap().disabled);
    answer(&mut s, &stage, asked, Err("There isn't enough memory for it.".to_owned()));
    assert!(s.look().contains("There isn't enough memory for it."), "{}", s.look());
    s.click("#fast-qwen3.8-9b").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "local.fast", "id": "qwen3.8-9b", "on": false }));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    s.click("#idle").unwrap();
    s.click("list-box-option \"Never\"").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "local.settings", "change": { "idleMinutes": 0 } }));
    answer(&mut s, &stage, asked, Ok(Value::Null));

    s.click("#remove-qwen3.8-9b").unwrap();
    assert!(commands(&stage).is_empty(), "nothing is deleted before a yes");
    assert!(
        s.look().contains("Delete Qwen3.8 9B? The downloaded file is removed."),
        "{}",
        s.look()
    );
    s.key("escape").unwrap();
    assert!(s.find("#sure").is_err() && s.find("#find-model").is_ok(), "only the question goes");
    s.click("#remove-gpt-oss-20b-local").unwrap();
    assert!(s.look().contains("The file stays where it is."), "{}", s.look());
    s.click("#sure").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.remove", "id": "gpt-oss-20b-local" }));
}

#[test]
fn deleting_a_model_that_the_other_app_has_too_promises_no_space() {
    let mut chats = chats_sample::start();
    let models = chats["local"]["models"].as_array_mut().unwrap();
    models.iter_mut().find(|m| m["id"] == "qwen3.8-9b").unwrap()["shared"] = json!(true);
    let (mut s, _) = open(chats);
    s.click("#to-settings").unwrap();
    s.click("tab \"Models\"").unwrap();
    s.click("#remove-qwen3.8-9b").unwrap();
    let look = s.look();
    assert!(
        look.contains("The other NeuralGTR app still has it, so this frees no space."),
        "{look}"
    );
    assert!(!look.contains("The downloaded file is removed."), "{look}");
}

#[test]
fn a_download_says_how_far_it_is_and_why_it_failed() {
    let (mut s, stage) = settings("Models");
    let down = json!({ "status": "downloading", "id": 1, "label": "Qwen3.8 14B", "quant": "Q4_K_M", "done": 2.31e9, "total": 9.0e9 });
    part(&mut s, &stage, 1, "localDownload", down);
    assert!(s.look().contains("Qwen3.8 14B Q4_K_M: 2.3 of 9 GB"), "{}", s.look());
    assert!(s.find("#get-ggml-org/Qwen3.8-4B-GGUF").unwrap().disabled);
    assert!(s.audit().is_empty(), "{:?}", s.audit());
    s.click("#download-cancel").unwrap();
    assert_eq!(one(&stage)["type"], "local.cancel");
    let failed = json!({ "status": "failed", "id": 1, "label": "Qwen3.8 14B", "error": "The disk is full." });
    part(&mut s, &stage, 2, "localDownload", failed);
    let look = s.look();
    assert!(
        look.contains("Couldn't download Qwen3.8 14B") && look.contains("The disk is full."),
        "{look}"
    );
    s.click("#download-dismiss").unwrap();
    assert_eq!(one(&stage)["type"], "local.dismiss");
}

#[test]
fn the_best_setup_is_offered_and_followed_to_its_end() {
    let (mut s, stage) = settings("Models");
    let model = chats_sample::local()["suggestions"][0].clone();
    let plan = json!({ "kind": "better", "model": model, "engine": null });
    let at = |state: Value| json!({ "plan": plan, "state": state });
    part(&mut s, &stage, 1, "localSetup", at(json!({ "status": "idle" })));
    assert!(s.look().contains("Qwen3.8 14B at Q4_K_M, a 9 GB download"), "{}", s.look());
    s.click("#set-up").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.setup", "do": "start" }));
    let working = json!({ "status": "working", "attempt": 1, "model": model, "engine": null, "step": "download" });
    part(&mut s, &stage, 2, "localSetup", at(working));
    assert!(
        s.look().contains("Downloading Qwen3.8 14B…") && s.find("#set-up").is_err(),
        "{}",
        s.look()
    );
    let failed = json!({ "status": "failed", "attempt": 1, "model": model, "step": "download", "error": "No connection." });
    part(&mut s, &stage, 3, "localSetup", at(failed));
    assert!(s.look().contains("Setting it up stopped: No connection.") && s.look().contains("Try again"));
    let done = json!({ "status": "done", "attempt": 2, "model": model, "speed": { "read": 512.0, "write": 33.4 } });
    part(&mut s, &stage, 4, "localSetup", json!({ "plan": null, "state": done }));
    assert!(
        s.look().contains("It reads 512 and writes 33.4 tokens a second here."),
        "{}",
        s.look()
    );
    s.click("#setup-close").unwrap();
    assert_eq!(one(&stage)["do"], "close");
}

#[test]
fn a_computer_without_an_engine_or_models_says_what_to_do() {
    let (mut s, stage) = settings("Models");
    let mut local = chats_sample::local();
    local["server"] = Value::Null;
    local["models"] = json!([]);
    local["hardware"] = json!({ "platform": "linux", "memory": 17_179_869_184_u64, "gpu": { "name": "RTX 4070", "vram": 12_884_901_888_u64, "unified": false }, "freeDisk": null });
    local["engines"] = json!({ "offer": { "engine": "CUDA", "gpu": "RTX 4070" }, "using": null, "failed": { "name": "CUDA", "log": "one\ntwo\nthree" },
        "engines": [{ "name": "CUDA", "size": 1.2e9, "installed": false, "outdated": false }] });
    part(&mut s, &stage, 1, "local", local);
    let look = s.look();
    for words in [
        "This computer: 16 GB of memory, RTX 4070 with 12 GB",
        "Install llama.cpp so llama-server is on your PATH",
        "Get CUDA for RTX 4070 (1.2 GB)",
        "CUDA stopped while loading a model, so models run on the built-in engine again: two three",
        "No models downloaded yet.",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(s.audit().is_empty(), "{:?}", s.audit());
    s.click("#engine-get").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.engine", "do": "install", "name": "CUDA" }));
    // A link that is refused is kept, to be put right.
    s.click("#more-ways").unwrap();
    s.fill("#model-link", "https://huggingface.co/x").unwrap();
    s.key("enter").unwrap();
    let (asked, command) = commands(&stage).pop().unwrap();
    assert_eq!(command, json!({ "type": "local.link", "url": "https://huggingface.co/x" }));
    answer(&mut s, &stage, asked, Err("That link isn't a GGUF file.".to_owned()));
    assert!(s.look().contains("That link isn't a GGUF file."), "{}", s.look());
    assert_eq!(s.find("#model-link").unwrap().value.unwrap_or_default(), "https://huggingface.co/x");
}

/// The `type`s of what the window told the chats.
fn kinds(stage: &Stage) -> Vec<String> {
    let kind = |c: (ChatAsked, Value)| c.1["type"].as_str().unwrap_or_default().to_owned();
    commands(stage).into_iter().map(kind).collect()
}

#[test]
fn a_project_is_renamed_and_told_what_to_do_on_its_page() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("#rename-project-in-place").unwrap();
    s.fill("#rename-project", "  Kitchen, at last ").unwrap();
    s.key("Enter").unwrap();
    let said = one(&stage);
    assert_eq!(
        (&said["type"], &said["id"], &said["name"]),
        (&json!("project.save"), &json!("p1"), &json!("Kitchen, at last"))
    );
    assert!(said.get("instructions").is_none(), "only what changed: {said}");

    // Escape puts the old words back.
    s.click("#describe-project-in-place").unwrap();
    s.fill("#describe-project", "Something else").unwrap();
    s.key("Escape").unwrap();
    assert!(commands(&stage).is_empty());

    s.click("tab \"Instructions\"").unwrap();
    s.fill("#project-instructions", "Use inches.").unwrap();
    s.click("#save-instructions").unwrap();
    assert_eq!(one(&stage)["instructions"], "Use inches.");
    s.fill("#project-instructions", "Use feet.").unwrap();
    s.click("#discard-instructions").unwrap();
    assert!(commands(&stage).is_empty());
}

#[test]
fn a_projects_files_and_facts_are_kept_with_it() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("tab \"Files\"").unwrap();
    let ask = ChatAsked::Project(ngtr_app::ProjectAsk::Files("p1".to_owned()));
    let read = json!({ "attachments": [{ "id": "f9", "name": "Sockets.txt" }], "error": "Photo.raw could not be read." });
    answer(&mut s, &stage, ask, Ok(read));
    let said = one(&stage);
    assert_eq!(
        (&said["type"], &said["id"], &said["files"][0]["id"]),
        (&json!("project.files.add"), &json!("p1"), &json!("f9"))
    );
    s.find("\"Photo.raw could not be read.\"").unwrap();

    s.click("tab \"Memory\"").unwrap();
    s.fill("#project-memory", "The floor is oak.").unwrap();
    s.key("Enter").unwrap();
    let said = one(&stage);
    assert_eq!(
        (&said["type"], &said["project"], &said["category"]),
        (&json!("memory.add"), &json!("p1"), &json!("project"))
    );
}

#[test]
fn a_projects_chats_are_found_by_title_and_by_what_was_said() {
    let (mut s, stage) = open(chats_sample::project());
    s.fill("#find-in-project", "pendants").unwrap();
    assert!(s.find("#in-project-c2").is_err());
    s.click("#in-project-k1").unwrap();
    assert_eq!(one(&stage), json!({ "type": "open", "id": "k1" }));
}

#[test]
fn a_project_is_made_for_a_chat_that_then_moves_into_it() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("#new-project").unwrap();
    s.key("Enter").unwrap();
    assert!(commands(&stage).is_empty(), "it needs a name");
    s.fill("#project-name", "Garden").unwrap();
    s.click("#icon-heart").unwrap();
    s.click("#color-green").unwrap();
    s.click("#project-save").unwrap();
    let (asked, said) = commands(&stage).remove(0);
    assert_eq!(
        (&said["name"], &said["icon"], &said["color"]),
        (&json!("Garden"), &json!("heart"), &json!("green"))
    );
    assert_eq!(asked, ChatAsked::Project(ngtr_app::ProjectAsk::Made(None)));
    let made = ChatAsked::Project(ngtr_app::ProjectAsk::Made(Some("c5".to_owned())));
    answer(&mut s, &stage, made, Ok(json!({ "id": "p9" })));
    assert_eq!(one(&stage), json!({ "type": "move", "id": "c5", "project": "p9" }));
}

#[test]
fn a_project_is_deleted_only_after_a_second_press_and_by_its_owner() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("#project-settings").unwrap();
    s.click("#project-delete").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("#project-delete-yes").unwrap();
    assert_eq!(one(&stage), json!({ "type": "project.delete", "id": "p1" }));

    let mut others = chats_sample::project();
    others["open"] = json!("h2");
    let (mut s, _) = open(others);
    s.click("#project-settings").unwrap();
    assert!(s.find("#project-delete").is_err());
}

#[test]
fn someone_is_invited_and_a_refusal_is_said_where_it_was_asked() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("#share-project").unwrap();
    assert_eq!(kinds(&stage), ["project.people"]);
    s.fill("#invite-email", "alex@example.test").unwrap();
    s.key("Enter").unwrap();
    s.key("Enter").unwrap();
    let mut all = commands(&stage);
    assert_eq!(all.len(), 1, "a second Enter asks nothing while the first is on its way: {all:?}");
    let (asked, said) = all.remove(0);
    assert_eq!(said, json!({ "type": "project.invite", "id": "p1", "email": "alex@example.test" }));
    answer(&mut s, &stage, asked.clone(), Err("No account has this address.".to_owned()));
    s.find("\"No account has this address.\"").unwrap();
    s.key("Enter").unwrap();
    let asked = commands(&stage).remove(0).0;
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert_eq!(s.find("#invite-email").unwrap().value.unwrap_or_default(), "");
    assert_eq!(kinds(&stage), ["project.people"]);
}

#[test]
fn an_answer_to_a_dialog_that_was_closed_is_not_the_next_ones() {
    let (mut s, stage) = open(chats_sample::project());
    s.click("#share-project").unwrap();
    stage.take();
    s.fill("#invite-email", "alex@example.test").unwrap();
    s.key("Enter").unwrap();
    let late = commands(&stage).remove(0).0;
    s.click("#share-done").unwrap();
    s.click("#share-project").unwrap();
    answer(&mut s, &stage, late, Err("Too late.".to_owned()));
    assert!(s.find("\"Too late.\"").is_err());
}

#[test]
fn a_shared_chat_is_reported_with_a_reason_and_ends_after_a_second_press() {
    let mut chats = chats_sample::project();
    chats["open"] = json!("c4");
    let (mut s, stage) = open(chats);
    s.click("#share-chat").unwrap();
    stage.take();
    s.click("#end-sharing").unwrap();
    assert!(commands(&stage).is_empty());
    s.click("#end-sharing-yes").unwrap();
    let (asked, said) = commands(&stage).remove(0);
    assert_eq!(said, json!({ "type": "share.stop", "id": "c4" }));
    answer(&mut s, &stage, asked, Err("The server is off.".to_owned()));

    s.click("#report").unwrap();
    s.click("#reason-spam").unwrap();
    s.fill("#report-details", " Ads. ").unwrap();
    s.click("#send-report").unwrap();
    let (asked, said) = commands(&stage).remove(0);
    assert_eq!(
        said,
        json!({ "type": "share.report", "id": "c4", "reason": "spam", "details": "Ads." })
    );
    answer(&mut s, &stage, asked, Ok(Value::Null));
    s.click("#report-done").unwrap();
    assert!(s.find("#report-dialog").is_err());
}

#[test]
fn sharing_is_not_offered_where_the_server_has_none() {
    let mut chats = chats_sample::project();
    (chats["account"]["sharing"], chats["account"]["sharedProjects"]) = (json!(false), json!(false));
    let (mut s, stage) = open(chats.clone());
    assert!(s.find("#share-project").is_err());
    assert!(s.find("#share-chat").is_err());
    assert!(!kinds(&stage).contains(&"project.people".to_owned()));
    // Signed out where it has: the button signs in.
    chats["account"] = chats_sample::account("signed-out");
    chats["account"]["sharedProjects"] = json!(true);
    let (mut s, _) = open(chats);
    s.click("#share-project").unwrap();
    s.find("#sign-in-dialog").unwrap();
}

/// A shared chat somebody else wrote in, open for this role in it.
fn shared_talk(role: &str) -> Value {
    let mut chats = with_account(chats_sample::account("signed-in"));
    chats["chats"]["c4"]["shared"]["role"] = json!(role);
    chats["open"] = json!("c4");
    let me = chats["account"]["user"]["id"].clone();
    chats["messages"] = json!([
        { "id": "m1", "role": "user", "content": "Shall we go in May?", "author": { "id": "u-kim", "name": "Kim" } },
        { "id": "m2", "role": "user", "content": "May is fine.", "author": { "id": me, "name": "Sam" } },
        { "id": "m3", "role": "assistant", "content": "May is warm and dry.", "finish": "stop", "author": { "id": "u-kim", "name": "Kim" } },
    ]);
    let row = |i: usize| json!({ "id": format!("m{}", i + 1), "at": [i], "joined": false, "goesOn": false });
    chats["rows"] = json!([row(0), row(1), row(2)]);
    chats
}

#[test]
fn a_message_in_a_shared_chat_is_reported_or_removed_for_everyone() {
    // A member reports what others wrote and removes only their own.
    let (mut s, stage) = open(shared_talk("member"));
    // Whose message each is, and whose a reply answers.
    assert_eq!(s.look().matches("\"Kim\"").count(), 1, "{}", s.look());
    assert_eq!(s.look().matches("\"Answering Kim\"").count(), 1);
    assert!(s.find("#remove-m1").is_err() && s.find("#remove-m3").is_err());
    assert!(s.find("#report-m2").is_err());
    s.click("#remove-m2").unwrap();
    assert!(commands(&stage).is_empty(), "asked first");
    s.click("menu-item \"Remove this message for everyone in the chat?\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "message.remove", "id": "m2" }));
    s.click("#report-m3").unwrap();
    assert!(s.look().contains("What is wrong with this message"), "{}", s.look());
    s.click("#reason-spam").unwrap();
    s.click("#send-report").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "share.report", "id": "c4", "message": "m3", "reason": "spam" })
    );
    // Its owner removes anyone's.
    let (mut s, _) = open(shared_talk("owner"));
    for id in ["#remove-m1", "#remove-m2", "#remove-m3", "#report-m1"] {
        assert!(s.find(id).is_ok(), "{id}");
    }
    let mut bad = Vec::new();
    for size in ["size 1100x720", "size 375x812, dark"] {
        let (mut s, _) = open(shared_talk("owner"));
        s.set(size).unwrap();
        s.click("#remove-m1").unwrap();
        bad.extend(s.audit());
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// The project page's tabs and the dialogs, each opened by these presses.
fn project_screens() -> Vec<(&'static str, Vec<&'static str>)> {
    vec![
        ("h1", vec![]),
        ("h1", vec!["tab \"Instructions\""]),
        ("h1", vec!["tab \"Files\""]),
        ("h1", vec!["tab \"Memory\""]),
        ("h1", vec!["tab \"Code\""]),
        ("h2", vec![]),
        ("h1", vec!["#project-settings"]),
        ("h2", vec!["#share-project"]),
        ("c4", vec!["#share-chat"]),
        ("c4", vec!["#share-chat", "#report"]),
    ]
}

#[test]
fn a_projects_page_and_dialogs_can_be_read_and_used_everywhere() {
    let mut wrong = Vec::new();
    for (chat, presses) in project_screens() {
        let mut chats = chats_sample::project();
        chats["open"] = json!(chat);
        let (mut s, _) = open(chats);
        for press in &presses {
            s.click(press).unwrap();
        }
        let of = |f| format!("{chat} {presses:?}: {f:?}");
        wrong.extend(s.audit_everywhere().into_iter().map(of));
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_projects_dialogs_fit_a_phone_in_every_language() {
    for locale in Words::locales() {
        for press in ["#project-settings", "#share-project"] {
            let mut s = everglass::test(sample::desk_with(locale, sample::view(), Some(chats_sample::project())).0);
            s.settle();
            s.set("size 375x740, touch").unwrap();
            s.click(press).unwrap();
            let found = s.audit();
            assert!(found.is_empty(), "{locale} {press}: {found:#?}");
        }
    }
}

/// The chats of someone signed in, who has scheduled chats.
fn scheduled() -> Value {
    let mut chats = with_account(chats_sample::account("signed-in"));
    chats["schedules"] = chats_sample::schedules();
    chats
}

#[test]
fn a_scheduled_chat_is_made_with_what_was_chosen() {
    let (mut s, stage) = open(scheduled());
    s.click("#to-schedules").unwrap();
    assert_eq!(kinds(&stage), ["schedules.refresh"]);
    s.click("#new-schedule").unwrap();
    // Nothing to ask yet.
    assert!(s.click("#schedule-save").is_err());
    s.fill("#schedule-ask", " The tides ").unwrap();
    s.click("combo-box \"How often: Every day\"").unwrap();
    s.click("list-box-option \"Once a week\"").unwrap();
    s.click("combo-box \"On: Monday\"").unwrap();
    s.click("list-box-option \"Friday\"").unwrap();
    s.click("#schedule-search").unwrap();
    stage.take();
    s.click("#schedule-save").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        command,
        json!({ "type": "schedule.add", "schedule": { "title": "", "prompt": "The tides", "model": "gpt-oss-20b", "search": false,
            "cadence": { "kind": "weekly", "hour": 8, "weekday": 5 } } })
    );
    // One at a time, and a refusal keeps what was typed.
    assert!(s.click("#schedule-save").is_err());
    answer(&mut s, &stage, asked, Err("That's as many as there can be.".to_owned()));
    assert!(s.look().contains("That's as many as there can be."));
    assert_eq!(s.find("#schedule-ask").unwrap().value.as_deref(), Some(" The tides "));
    s.click("#schedule-save").unwrap();
    let (asked, _) = commands(&stage).remove(0);
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(s.find("#schedule-ask").is_err() && s.find("#new-schedule").is_ok());
}

#[test]
fn a_scheduled_chat_is_run_paused_opened_and_deleted_after_a_question() {
    let (mut s, stage) = open(scheduled());
    s.click("#to-schedules").unwrap();
    s.click("#new-schedule").unwrap();
    s.fill("#schedule-ask", "The tides").unwrap();
    stage.take();
    s.click("#run-s1").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "schedule.run", "id": "s1" }));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    // The new one being written is not what was done.
    assert!(s.find("#schedule-ask").is_ok());
    // The paused one doesn't run, and its chat is not there.
    assert!(s.click("#run-s2").is_err() && s.find("#open-s2").is_err());
    s.click("#pause-s2").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "schedule.pause", "id": "s2", "on": false }));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    s.click("#delete-s2").unwrap();
    assert!(commands(&stage).is_empty() && s.look().contains("Its chat stays."));
    s.click("#delete-yes-s2").unwrap();
    assert_eq!(one(&stage), json!({ "type": "schedule.delete", "id": "s2" }));
    s.click("#open-s1").unwrap();
    assert_eq!(one(&stage), json!({ "type": "open", "id": "c3" }));
    assert!(s.find("#schedules").is_err());
}

#[test]
fn scheduled_chats_ask_for_an_account_and_say_when_the_service_is_silent() {
    let (mut s, stage) = open(chats_sample::start());
    s.click("#to-schedules").unwrap();
    assert!(s.look().contains("Sign in to use them.") && s.audit().is_empty());
    s.click("#schedules-sign-in").unwrap();
    assert_eq!(account_calls(&stage)[0].0, "account:sign-in");
    let mut silent = chats_sample::start();
    silent["account"]["unanswered"] = json!("sam@example.test");
    let (mut s, _) = open(silent);
    s.click("#to-schedules").unwrap();
    assert!(s.look().contains("neuralgtr.example isn't answering"), "{}", s.look());
    // Signed in to a service that runs none: there is no row.
    let (mut s, _) = open(with_account(chats_sample::account("signed-in")));
    assert!(s.find("#to-schedules").is_err());
}

fn with_canvas(code: bool) -> Value {
    let mut chats = chats_sample::talk();
    chats["canvas"] = chats_sample::canvas(code);
    chats
}

#[test]
fn the_canvas_is_written_in_and_edited_where_it_is_selected() {
    let mut chats = with_canvas(false);
    chats["canvas"]["content"] = json!("\u{1f30a} Tides");
    let (mut s, stage) = open(chats);
    s.fill("#canvas-title", "Tides").unwrap();
    assert_eq!(
        commands(&stage).pop().unwrap().1,
        json!({ "type": "canvas.write", "chat": "c3", "title": "Tides" })
    );
    // The host hasn't answered: what was typed stays, and an older text of its own doesn't replace it.
    s.click("#canvas-text").unwrap();
    s.key("end").unwrap();
    s.key("!").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "canvas.write", "chat": "c3", "content": "\u{1f30a} Tides!" })
    );
    let mut late = chats_sample::canvas(false);
    late["content"] = json!("\u{1f30a} Tides");
    part(&mut s, &stage, 1, "canvas", late.clone());
    assert_eq!(s.find("#canvas-text").unwrap().value.as_deref(), Some("\u{1f30a} Tides!"));
    // A wave is two of JavaScript's characters: the host is told where it starts there.
    s.key("shift+left").unwrap();
    s.key("shift+left").unwrap();
    assert!(s.look().contains("Selection: 2 characters"), "{}", s.look());
    s.fill("#canvas-ask", "Louder").unwrap();
    stage.take();
    s.key("enter").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        command,
        json!({ "type": "canvas.edit", "chat": "c3", "instruction": "Louder", "range": { "start": 7, "end": 9 } })
    );
    answer(&mut s, &stage, asked.clone(), Err("The model returned no edit.".to_owned()));
    assert!(s.look().contains("The model returned no edit."));
    assert_eq!(s.find("#canvas-ask").unwrap().value.as_deref(), Some("Louder"));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert_eq!(s.find("#canvas-ask").unwrap().value.as_deref(), Some(""));
    assert!(s.find("#canvas-whole").is_err());
    // While the model writes, its text is there and nothing can be typed.
    late["content"] = json!("# Tides");
    part(&mut s, &stage, 2, "canvas", late);
    part(&mut s, &stage, 3, "streaming", json!(["c3"]));
    assert_eq!(s.find("#canvas-text").unwrap().value.as_deref(), Some("# Tides"));
    stage.take();
    let _ = s.fill("#canvas-text", "No");
    assert!(commands(&stage).is_empty());
    s.click("#canvas-stop").unwrap();
    assert_eq!(one(&stage)["type"], "stop");
}

#[test]
fn the_canvas_is_opened_read_undone_and_closed() {
    let (mut s, stage) = open(chats_sample::talk());
    s.click("#tools").unwrap();
    s.click("menu-item \"Canvas\"").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "canvas", "chat": "c3", "doc": { "content": "", "title": "Untitled" } })
    );
    s.click("#to-canvas-m7").unwrap();
    let put = one(&stage);
    assert!(put["doc"]["content"].as_str().unwrap().starts_with("About **9.4 times**"), "{put}");
    part(&mut s, &stage, 1, "canvas", chats_sample::canvas(false));
    s.click("#canvas-read").unwrap();
    assert!(s.find("#canvas-text").is_err() && s.find("heading \"Why the sky is blue\"").is_ok());
    s.click("#quick-shorter").unwrap();
    assert_eq!(one(&stage), json!({ "type": "canvas.edit", "chat": "c3", "quick": "shorter" }));
    s.click("#canvas-undo").unwrap();
    s.click("#canvas-close").unwrap();
    assert_eq!(kinds(&stage), ["canvas.undo", "canvas.show"]);
    // In a window with no room for both, it is in the chat's place, and the sidebar stays.
    s.set("size 1280x860").unwrap();
    assert!(s.find("#canvas").is_ok() && s.find("#message").is_ok());
    s.set("size 900x860").unwrap();
    assert!(s.find("#canvas").is_ok() && s.find("#message").is_err() && s.find("#new-chat").is_ok());
    // Code has no reading view, and nothing to undo yet.
    let (mut s, _) = open(with_canvas(true));
    assert!(s.find("#canvas-read").is_err() && s.click("#canvas-undo").is_err());
}

#[test]
fn scheduled_chats_and_the_canvas_can_be_read_and_used_everywhere() {
    let mut wrong = Vec::new();
    for (chats, to) in [
        (scheduled(), &["#to-schedules", "#new-schedule"][..]),
        (scheduled(), &["#to-schedules", "#delete-s1"]),
        (with_canvas(false), &[]),
        (with_canvas(false), &["#canvas-read"]),
        (with_canvas(true), &["#tools"]),
    ] {
        let (mut s, _) = open(chats);
        s.set("size 1280x860").unwrap();
        for press in to {
            s.click(press).unwrap();
        }
        wrong.extend(s.audit_everywhere().into_iter().map(|f| format!("{to:?}: {f:?}")));
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn scheduled_chats_and_the_canvas_fit_a_phone_in_every_language() {
    for language in Words::locales() {
        for (chats, to) in [
            (scheduled(), &["#open-sidebar", "#to-schedules", "#new-schedule"][..]),
            (with_canvas(false), &[]),
        ] {
            let mut s = everglass::test(sample::desk_with(language, sample::view(), Some(chats)).0);
            s.set("size 375x812").unwrap();
            for press in to {
                s.click(press).unwrap();
            }
            let found = s.audit();
            assert!(found.is_empty(), "{language} {to:?}: {found:?}");
        }
    }
}

fn asked_for(stage: &Stage) -> (ChatAsked, Value) {
    let mut all = commands(stage);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

#[test]
fn a_model_of_ones_own_is_made_changed_and_shared() {
    let (mut s, stage) = settings("Models");
    s.click("#own-create").unwrap();
    s.fill("#own-name", "Poet").unwrap();
    // Without a base there is nothing to make it on.
    assert!(s.click("#own-save").is_err() || commands(&stage).is_empty());
    s.click("#own-base").unwrap();
    s.click("list-box-option \"Qwen3.8 9B (Q4_K_M)\"").unwrap();
    s.fill("#own-system", "Answer in verse.").unwrap();
    s.click("#own-settings").unwrap();
    s.fill("#own-topK", "2.5").unwrap();
    s.click("#own-save").ok();
    assert!(commands(&stage).is_empty(), "half a token can't be saved");
    s.fill("#own-topK", "").unwrap();
    s.fill("#own-temperature", "1,2").unwrap();
    s.click("#own-adapter").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.custom.adapter" }));
    answer(
        &mut s,
        &stage,
        asked,
        Ok(json!({ "name": "verse.gguf", "size": 1e8, "token": "t1" })),
    );
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#own-save").unwrap();
    let (asked, command) = asked_for(&stage);
    let model = json!({ "name": "Poet", "base": "qwen3.8-9b", "system": "Answer in verse.", "options": { "temperature": 1.2 }, "scale": 1.0, "adapter": "t1" });
    assert_eq!(command, json!({ "type": "local.custom.save", "model": model }));
    answer(&mut s, &stage, asked, Err("There is a model of that name.".into()));
    assert!(s.look().contains("There is a model of that name."));
    s.click("#own-save").unwrap();
    let (asked, _) = asked_for(&stage);
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(!s.look().contains("There is a model of that name."));

    // An adapter that was saved with the model is left alone, or taken away.
    s.click("#edit-support-writer").unwrap();
    assert!(s.look().contains("Edit Support writer"));
    s.click("#own-save").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["model"]["id"], "support-writer");
    assert!(command["model"].get("adapter").is_none(), "{command}");
    answer(&mut s, &stage, asked, Ok(Value::Null));
    s.click("#edit-support-writer").unwrap();
    s.click("#own-adapter-remove").unwrap();
    s.click("#own-save").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["model"].get("adapter"), Some(&Value::Null), "{command}");
    answer(&mut s, &stage, asked, Ok(Value::Null));
    s.click("#share-support-writer").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.custom.share", "id": "support-writer" }));
}

#[test]
fn a_shared_model_asks_for_the_base_it_was_made_on() {
    let (mut s, stage) = settings("Models");
    s.click("#own-open").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.custom.open" }));
    let wants = json!({ "name": "Tiny 1B", "repo": "acme/Tiny-1B-GGUF", "quant": null });
    let draft = json!({ "name": "Pirate", "base": null, "wants": wants, "system": "Arr.", "options": {}, "adapter": null, "scale": 1.0 });
    answer(&mut s, &stage, asked, Ok(draft));
    assert!(s.look().contains("Tiny 1B, which isn't on this computer."), "{}", s.look());
    s.click("#own-base-get").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["repo"], "acme/Tiny-1B-GGUF");
    answer(&mut s, &stage, asked, Err("The download failed.".into()));
    assert!(s.look().contains("The download failed."));
    // Once it is here it is the base.
    let mut local = chats_sample::local();
    let mut tiny = local["models"][0].clone();
    (tiny["id"], tiny["name"], tiny["repo"]) = (json!("tiny"), json!("Tiny 1B"), json!("acme/Tiny-1B-GGUF"));
    local["models"].as_array_mut().unwrap().push(tiny);
    part(&mut s, &stage, 1, "local", local);
    s.click("#own-save").unwrap();
    assert_eq!(one(&stage)["model"]["base"], "tiny");
}

#[test]
fn a_model_that_decides_can_be_tried() {
    let (mut s, stage) = settings("Models");
    s.click("#try-noul-1b").unwrap();
    s.click("#try-add").unwrap();
    s.click("#try-decide").ok();
    assert!(commands(&stage).is_empty(), "a question without words can't be asked");
    s.click("#try-remove-3").unwrap();
    s.fill("#try-options-2", "Billing\n\n Shipping ").unwrap();
    s.click("#try-decide").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!((&command["type"], &command["id"]), (&json!("local.decide"), &json!("noul-1b")));
    assert_eq!(
        command["questions"][1],
        json!({ "type": "choice", "ask": "Which team should handle this?", "options": ["Billing", "Shipping"] })
    );
    let score = json!({ "type": "score", "score": 1.4, "legend": { "0": "Calm", "1": "Cross" }, "probabilities": { "0": 0.3, "1": 0.7 }, "confidence": 0.7 });
    answer(&mut s, &stage, asked, Ok(json!([{ "type": "noul", "noul": 0.91 }, score])));
    let look = s.look();
    for words in ["91%", "9%", "Cross", "Score: 1.4 on a scale of 0 to 1"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn weights_are_checked_before_they_are_imported() {
    let (mut s, stage) = settings("Models");
    s.fill("#import-repo", " acme/Tiny-1B ").unwrap();
    s.click("#import-check").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "local.import", "do": "check", "repo": "acme/Tiny-1B" })
    );
    let fit = json!({ "level": "fits", "need": 9e9, "memory": 25e9, "gpu": true, "diskShort": false });
    let mut checked = json!({ "status": "checked", "source": "acme/Tiny-1B", "remote": true, "quant": "Q4_K_M", "quants": ["Q4_K_M", "F16"], "uv": false,
        "params": 1.2e9, "download": 2.4e9, "converted": 2.4e9, "result": 0.8e9, "disk": 5.6e9, "fit": fit, "diskShort": false });
    part(&mut s, &stage, 1, "localImport", checked.clone());
    let look = s.look();
    for words in ["1.2 billion weights, 2.4 GB to download.", "Install uv", "needs 5.6 GB"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    s.click("#import-start").ok();
    assert!(commands(&stage).is_empty(), "nothing converts them without uv");
    checked["uv"] = json!(true);
    part(&mut s, &stage, 2, "localImport", checked);
    s.click("#import-size").unwrap();
    s.click("list-box-option \"F16 (not made smaller)\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.import", "do": "quant", "quant": "F16" }));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#import-start").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.import", "do": "start" }));

    let working = json!({ "status": "working", "source": "acme/Tiny-1B", "quant": "Q4_K_M", "step": "download", "progress": 0.4 });
    part(&mut s, &stage, 3, "localImport", working);
    assert!(s.look().contains("Downloading the weights"));
    s.click("#import-stop").unwrap();
    assert!(commands(&stage).is_empty(), "it asks first");
    s.click("#sure").unwrap();
    assert_eq!(one(&stage), json!({ "type": "local.import", "do": "cancel" }));
    assert!(!s.look().contains("Stop the import?"));

    let failed = json!({ "status": "failed", "error": "converter-download", "detail": "fetch failed" });
    part(&mut s, &stage, 4, "localImport", failed);
    assert!(
        s.look()
            .contains("Couldn't download llama.cpp's converter. Check the connection and try again.")
    );
    s.click("#import-details").unwrap();
    assert!(s.look().contains("fetch failed"));
    let source = json!({ "status": "failed", "error": "source", "detail": "no-config" });
    part(&mut s, &stage, 5, "localImport", source);
    assert!(s.look().contains("There's no config.json beside the weights."));
    let done = json!({ "status": "done", "name": "Tiny 1B", "size": 0.8e9 });
    part(&mut s, &stage, 6, "localImport", done);
    assert!(s.look().contains("Imported Tiny 1B (0.8 GB)."));
}

#[test]
fn the_local_apis_key_is_asked_for_only_to_show_or_copy_it() {
    let (mut s, stage) = settings("Models");
    assert!(s.look().contains("••••") && s.look().contains("Answering at http://127.0.0.1:11435/v1."));
    let keys =
        |key: &str| json!({ "key": key, "openai": format!("OPENAI_API_KEY={key}"), "anthropic": format!("ANTHROPIC_API_KEY={key}") });
    s.click("#copy-openai").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.api.key" }));
    answer(&mut s, &stage, asked, Ok(keys("made-up-one")));
    assert_eq!(s.copied(), "OPENAI_API_KEY=made-up-one");
    assert!(!s.look().contains("made-up-one"), "copying it doesn't show it");
    s.click("#api-show").unwrap();
    let (asked, _) = asked_for(&stage);
    answer(&mut s, &stage, asked, Ok(keys("made-up-one")));
    assert!(s.look().contains("ANTHROPIC_API_KEY=made-up-one"));

    // Another key: the old one doesn't stay on the screen.
    s.click("#api-new-key").unwrap();
    assert!(commands(&stage).is_empty(), "it asks first");
    s.click("#sure").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.api.newKey" }));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.api.key" }));
    answer(&mut s, &stage, asked, Ok(keys("made-up-two")));
    assert!(s.look().contains("made-up-two") && !s.look().contains("made-up-one"));
    s.click("#api-show").unwrap();
    assert!(!s.look().contains("made-up-two"));
}

#[test]
fn the_local_api_is_set_up_and_says_what_is_wrong() {
    let (mut s, stage) = settings("Models");
    s.fill("#api-port", "12x000").unwrap();
    s.click("#api-port-save").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "local.api", "change": { "port": 12000 } }));
    answer(&mut s, &stage, asked, Err("Pick a port from 1024 to 65535.".into()));
    assert!(s.look().contains("Pick a port from 1024 to 65535."));
    s.fill("#api-pages", "https://a.example\nhttps://b.example").unwrap();
    s.click("#api-pages-save").unwrap();
    assert_eq!(
        one(&stage)["change"],
        json!({ "origins": ["https://a.example", "https://b.example"] })
    );
    s.click("#all-tools").unwrap();
    assert!(s.look().contains("ngtr launch vscode") && s.look().contains("Show fewer"));

    let mut api = chats_sample::api();
    api["state"] = json!({ "status": "failed", "port": 11435, "error": "in-use", "detail": "" });
    part(&mut s, &stage, 1, "localApi", api.clone());
    let look = s.look();
    assert!(
        look.contains("Port 11435 is in use by another program.") && look.contains("Turn on Local API for other apps first."),
        "{look}"
    );
    (api["on"], api["state"], api["keychain"]) = (json!(false), json!({ "status": "off" }), json!(false));
    part(&mut s, &stage, 2, "localApi", api);
    let look = s.look();
    assert!(
        look.contains("needs the system keychain") && !look.contains("Point a tool at it"),
        "{look}"
    );
    s.click("#api-on").unwrap();
    assert_eq!(one(&stage)["change"], json!({ "on": true }));
}

/// Settings, Connectors, with what the host has read.
fn connectors(now: Value) -> (Session, Stage) {
    let (mut s, stage) = open(chats_sample::start());
    part(&mut s, &stage, 1, "connectors", now);
    s.click("#to-settings").unwrap();
    s.click("tab \"Connectors\"").unwrap();
    assert_eq!(one(&stage), json!({ "type": "connectors.load" }));
    (s, stage)
}

#[test]
fn a_connector_is_added_by_a_press_or_with_a_token() {
    let mut none = chats_sample::connectors();
    none["servers"] = json!([]);
    let (mut s, stage) = connectors(none);
    s.click("#connect-notion").unwrap();
    assert_eq!(one(&stage), json!({ "type": "connectors.connect", "id": "notion" }));
    // One that needs a token asks for it first, and never prints it.
    s.click("#connect-github").unwrap();
    assert!(commands(&stage).is_empty());
    s.fill("#connector-token", "made-up").unwrap();
    assert!(!s.look().contains("made-up"));
    s.click("#send-token").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "connectors.connect", "id": "github", "token": "made-up" })
    );
    assert!(s.find("#connector-token").is_err(), "it is dropped here");
    s.fill("#find-connector", "context").unwrap();
    assert!(s.find("#connect-context7").is_ok() && s.find("#connect-notion").is_err());
    s.fill("#find-connector", "nobody").unwrap();
    assert!(s.look().contains("No connector matches."));
    // While one is being connected, no other can be.
    s.fill("#find-connector", "").unwrap();
    let mut busy = chats_sample::connectors();
    busy["servers"] = json!([]);
    busy["state"] = json!({ "status": "working", "attempt": 1, "name": "notion", "step": "signingIn" });
    part(&mut s, &stage, 2, "connectors", busy);
    assert!(s.look().contains("Finish signing in in your browser"));
    let _ = s.click("#connect-context7");
    assert!(commands(&stage).is_empty());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn a_server_of_ones_own_is_added_with_its_headers() {
    let (mut s, stage) = connectors(chats_sample::connectors());
    s.fill("#own-server-name", "my tracker!").unwrap();
    s.fill("#own-server-address", " https://tracker.example/mcp ").unwrap();
    s.fill("#own-server-headers", "X-Key: made-up").unwrap();
    s.click("#own-server-add").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "connectors.connect", "name": "mytracker", "url": "https://tracker.example/mcp", "headers": "X-Key: made-up" })
    );
    assert_eq!(s.find("#own-server-headers").unwrap().value.unwrap_or_default(), "");
}

#[test]
fn a_connector_signs_in_moves_to_the_account_and_goes() {
    let (mut s, stage) = connectors(chats_sample::connectors());
    assert!(s.find("#place-notion").is_err(), "only where an account keeps it");
    s.click("#sign-tracker").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "connectors.signIn", "name": "tracker", "out": false }));
    assert!(s.look().contains("Finish signing in in your browser"));
    answer(&mut s, &stage, asked, Err("The server didn't answer.".to_owned()));
    assert!(s.look().contains("The server didn't answer."));
    s.click("#sign-notion").unwrap();
    assert_eq!(one(&stage)["out"], true, "it is signed in");
    s.click("#remove-github").unwrap();
    assert_eq!(one(&stage), json!({ "type": "connectors.remove", "name": "github" }));
    part(&mut s, &stage, 2, "account", chats_sample::account("signed-in"));
    s.click("#place-notion").unwrap();
    s.click("list-box-option \"In your account, with its sign-in\"").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "connectors.place", "name": "notion", "place": "account-signin" })
    );
    s.click("#mcp-apps").unwrap();
    assert_eq!(one(&stage), json!({ "type": "connectors.apps", "on": false }));
    let mut failed = chats_sample::connectors();
    failed["state"] = json!({ "status": "failed", "attempt": 1, "name": "github", "error": "No such token." });
    part(&mut s, &stage, 3, "connectors", failed);
    assert!(s.look().contains("Couldn't finish with GitHub: No such token."));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#dismiss-failed").unwrap();
    assert_eq!(one(&stage), json!({ "type": "connectors.dismiss" }));
}

#[test]
fn how_code_works_is_set_a_switch_or_a_number_at_a_time() {
    let (mut s, stage) = settings("Code");
    let change = |stage: &Stage| {
        let one = one(stage);
        assert_eq!(one["type"], "code.set");
        one["change"].clone()
    };
    s.click("#code-mode").unwrap();
    s.click("list-box-option \"Full auto\"").unwrap();
    assert_eq!(change(&stage), json!({ "defaultMode": "full-auto" }));
    s.click("#code-checkpoints").unwrap();
    assert_eq!(change(&stage), json!({ "checkpoints": false }));
    s.click("#code-sound").unwrap();
    assert_eq!(change(&stage), json!({ "attention": { "sound": false, "notify": true } }));
    s.fill("#code-Instructions", "Be brief").unwrap();
    let said = commands(&stage);
    assert_eq!(said.last().unwrap().1["change"], json!({ "instructions": "Be brief" }));
    // A number is saved by Enter, or by going on to something else.
    s.fill("#code-Steps", "1x20").unwrap();
    assert!(commands(&stage).is_empty());
    s.key("Enter").unwrap();
    assert_eq!(change(&stage), json!({ "maxSteps": 120.0 }));
    assert_eq!(
        s.find("#code-Steps").unwrap().value.as_deref(),
        Some("120"),
        "until the host says it"
    );
    s.fill("#code-Dollars", "2.5.0").unwrap();
    s.click("#code-web").unwrap();
    let both: Vec<_> = commands(&stage).into_iter().map(|c| c.1["change"].clone()).collect();
    let limits = json!({ "turnTokens": 0.0, "sessionTokens": 0.0, "sessionCost": 2.5 });
    assert_eq!(both, [json!({ "limits": limits }), json!({ "web": false })]);
    s.fill("#code-Levels", "3").unwrap();
    s.fill("#code-Direct", "github,  docs ,").unwrap();
    assert_eq!(change(&stage)["subagentTree"]["depth"], 3.0);
    s.click("tab \"General\"").unwrap();
    assert_eq!(change(&stage), json!({ "mcpDirect": ["github", "docs"] }), "leaving saves it");
    s.click("tab \"Code\"").unwrap();
    s.click("#reset-code").unwrap();
    assert_eq!(commands(&stage).last().unwrap().1, json!({ "type": "code.reset" }));

    // What depends on a switch goes with it, and a team's policy leaves some modes out.
    let mut off = chats_sample::code();
    for name in ["subagents", "codeMode", "hooks", "mcp"] {
        off["settings"][name] = json!(false);
    }
    off["modes"] = json!(["ask", "plan"]);
    part(&mut s, &stage, 1, "code", off);
    for id in [
        "code-SubagentSteps",
        "code-Levels",
        "code-Direct",
        "add-hook",
        "add-server",
        "mcp-apps",
    ] {
        assert!(s.find(&format!("#{id}")).is_err(), "{id}");
    }
    s.click("#code-mode").unwrap();
    assert!(s.find("list-box-option \"Full auto\"").is_err());
}

#[test]
fn a_permission_rule_is_added_refused_and_removed() {
    let (mut s, stage) = settings("Code");
    s.fill("#rule-to-add", "rm; ls").unwrap();
    s.click("#rule-effect").unwrap();
    s.click("list-box-option \"Deny\"").unwrap();
    s.click("#add-rule").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "code.rule", "effect": "deny", "target": "rm; ls" }));
    answer(&mut s, &stage, asked, Err("A rule is a command.".to_owned()));
    s.find("alert \"A rule is a command.\"").unwrap();
    s.fill("#rule-to-add", "rm *").unwrap();
    assert!(s.find("alert \"A rule is a command.\"").is_err());
    s.key("Enter").unwrap();
    let (asked, _) = asked_for(&stage);
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert_eq!(s.find("#rule-to-add").unwrap().value.unwrap_or_default(), "");
    s.click("button \"Remove allow command(npm test)\"").unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "code.rule.remove", "rule": "allow command(npm test)" })
    );
    let mut none = chats_sample::code();
    none["rules"] = json!([]);
    part(&mut s, &stage, 1, "code", none);
    assert!(s.look().contains("None. Add one, e.g. Deny git push *."));
}

#[test]
fn hooks_are_written_and_saved_together() {
    let (mut s, stage) = settings("Code");
    assert!(s.find("#save-hooks").is_err(), "nothing has changed");
    s.click("#example-hook-1").unwrap();
    assert!(s.find("#hook-1-tools").is_err(), "the end of a turn is no tool's");
    s.fill("#hook-1-timeout", "90 s").unwrap();
    s.click("#hook-0-when").unwrap();
    s.click("list-box-option \"Before a tool\"").unwrap();
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#save-hooks").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["type"], "code.hooks.save");
    assert_eq!(
        (&command["rows"][0]["event"], &command["rows"][1]),
        (
            &json!("before_tool"),
            &json!({ "event": "turn_end", "tools": "", "command": "npm test --silent", "timeout": "90" })
        )
    );
    answer(&mut s, &stage, asked.clone(), Err("Hook 1 has no command.".to_owned()));
    s.find("alert \"Hook 1 has no command.\"").unwrap();
    s.click("#hook-1-remove").unwrap();
    s.click("#save-hooks").unwrap();
    let (asked, command) = asked_for(&stage);
    answer(
        &mut s,
        &stage,
        asked,
        Ok(json!({ "rows": command["rows"], "error": null, "examples": [] })),
    );
    assert!(s.look().contains("Saved. Hooks apply from the next tool call."));
    assert!(s.find("#save-hooks").is_err());
}

#[test]
fn an_mcp_server_is_added_and_signed_in_to_and_its_secrets_are_not_printed() {
    let (mut s, stage) = settings("Code");
    s.click("#add-server").unwrap();
    s.fill("#server-3-name", "my docs!").unwrap();
    s.fill("#server-3-secrets", "KEY=for-a-program").unwrap();
    s.click("#server-3-kind").unwrap();
    s.click("list-box-option \"Remote URL\"").unwrap();
    assert_eq!(
        s.find("#server-3-secrets").unwrap().value.unwrap_or_default(),
        "",
        "it was for a program"
    );
    s.fill("#server-3-url", "https://docs.example/mcp?key=made-up").unwrap();
    s.fill("#server-3-secrets", "X-Key: made-up").unwrap();
    s.click("#save-mcp").unwrap();
    let command = one(&stage);
    assert!(!format!("{:?}", ChatCommand::deserialize(&command).unwrap()).contains("made-up"));
    assert_eq!(
        command["rows"][3],
        json!({ "name": "mydocs", "type": "http", "command": "", "args": "", "url": "https://docs.example/mcp?key=made-up", "secrets": "X-Key: made-up" })
    );
    // Only one that is saved can sign in; what is being edited stays when it has.
    assert!(s.find("#sign-mydocs").is_err());
    s.click("#sign-tracker").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "connectors.signIn", "name": "tracker", "out": false }));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    let (asked, command) = asked_for(&stage);
    assert_eq!(command, json!({ "type": "code.mcp" }));
    let mut now = chats_sample::coded("code.mcp");
    now["remote"][1]["signedIn"] = json!(true);
    now["remote"][1]["needsSignIn"] = json!(false);
    answer(&mut s, &stage, asked, Ok(now));
    s.find("button \"Sign out\"").unwrap();
    s.find("#server-3-url").unwrap();
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
}

/// The host's own calls from Settings, Skills, with the question each answer is to.
fn skill_calls(stage: &Stage) -> Vec<(ChatAsked, &'static str, Value)> {
    let call = |o| match o {
        Out::Call(Tag::Chat(asked @ ChatAsked::Skills(_)), channel, arg) => Some((asked, channel, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(call).collect()
}

fn skill_call(stage: &Stage) -> (ChatAsked, &'static str, Value) {
    let mut all = skill_calls(stage);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

#[test]
fn a_skill_for_chats_is_written_by_the_model_and_saved_as_ones_own() {
    let (mut s, stage) = settings("Skills");
    s.click("#new-skill").unwrap();
    assert!(s.find("#skill-scope").is_err(), "there is no project to save it to");
    s.fill("#skill-ask", "Plan my meals").unwrap();
    s.click("#skill-write").unwrap();
    let (asked, _, command) = skill_call(&stage);
    assert_eq!(
        (&command["type"], &command["request"], &command["where"]),
        (&json!("skill.draft"), &json!("Plan my meals"), &json!("chat"))
    );
    answer(&mut s, &stage, asked, Err("The model is away.".to_owned()));
    s.find("alert \"The model is away.\"").unwrap();
    s.click("#skill-write").unwrap();
    let (asked, ..) = skill_call(&stage);
    let written = json!({ "name": "meals", "description": "Plan meals", "body": "1. Ask about diet." });
    answer(&mut s, &stage, asked, Ok(written));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#skill-save").unwrap();
    let (asked, channel, arg) = skill_call(&stage);
    let is = json!({ "name": "meals", "description": "Plan meals", "body": "1. Ask about diet.", "scope": "user" });
    assert_eq!((channel, arg), ("code:skill-save", is));
    answer(&mut s, &stage, asked.clone(), Err("A skill's name has no spaces.".to_owned()));
    s.find("alert \"A skill's name has no spaces.\"").unwrap();
    s.find("#skill-save").expect("what was typed stays");
    answer(&mut s, &stage, asked, Ok(json!({ "name": "meals" })));
    s.find("#new-skill").expect("back at the list");
    assert!(s.look().contains("Saved /meals."));
}

#[test]
fn skills_are_turned_off_customized_and_deleted_after_a_yes() {
    let (mut s, stage) = settings("Skills");
    let look = s.look();
    assert!(
        look.contains("/summarize") && look.contains("/review"),
        "for chats and for Code: {look}"
    );
    assert!(look.contains("Replaced by your own skill of this name."));
    assert_eq!(s.find("switch \"translate on\"").unwrap().checked, Some(false));
    s.click("switch \"proofread on\"").unwrap();
    let (asked, _, command) = skill_call(&stage);
    assert_eq!(command, json!({ "type": "skills.on", "name": "proofread", "on": false }));
    assert_eq!(s.find("switch \"proofread on\"").unwrap().checked, Some(false));
    // What the host refuses goes back to what is so.
    answer(&mut s, &stage, asked, Err("It can't be saved.".to_owned()));
    assert_eq!(s.find("switch \"proofread on\"").unwrap().checked, Some(true));
    s.find("alert \"It can't be saved.\"").unwrap();
    stage.take();
    s.click("button \"Customize proofread\"").unwrap();
    s.settle();
    assert_eq!(
        skill_call(&stage).2,
        json!({ "type": "skills.text", "name": "proofread", "from": "chat" })
    );
    s.click("#skill-save").unwrap();
    let (_, _, saved) = skill_call(&stage);
    assert_eq!((&saved["name"], saved.get("previous")), (&json!("proofread"), None), "a copy");
    s.click("#skill-back").unwrap();
    s.click("button \"Delete deck\"").unwrap();
    assert!(skill_calls(&stage).is_empty(), "asked about first");
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#sure").unwrap();
    let (asked, channel, arg) = skill_call(&stage);
    assert_eq!((channel, arg), ("code:skill-delete", json!({ "name": "deck", "scope": "user" })));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(s.look().contains("Deleted deck."));
    // A closed file window is no news.
    s.click("#import-zip").unwrap();
    let (asked, ..) = skill_calls(&stage).pop().unwrap();
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(!s.look().contains("Imported."));
}

#[test]
fn a_catalog_of_skills_is_added_updated_and_removed_after_a_yes() {
    let (mut s, stage) = settings("Skills");
    let look = s.look();
    assert!(look.contains("Up to date. 2 skills.") && look.contains("Version 4 is waiting for your approval."));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.fill("#catalog-address", " https://new.example/index.json ").unwrap();
    s.click("#add-catalog").unwrap();
    let (asked, channel, arg) = skill_call(&stage);
    assert_eq!(
        (channel, arg),
        ("code:catalog-add", json!({ "url": "https://new.example/index.json" }))
    );
    let _ = s.click("button \"Review update\"");
    assert!(skill_calls(&stage).is_empty(), "one at a time");
    answer(&mut s, &stage, asked, Err("That address has no catalog.".to_owned()));
    s.find("alert \"That address has no catalog.\"").unwrap();
    assert!(s.find("#catalog-address").unwrap().value.is_some_and(|v| v.contains("new.example")));
    stage.take();
    s.click("button \"Review update\"").unwrap();
    let (asked, ..) = skill_call(&stage);
    let done = json!({ "url": "https://example.org/skills/index.json", "name": "", "version": "4", "skills": ["notes"] });
    answer(&mut s, &stage, asked, Ok(done));
    assert!(s.look().contains("Updated to 4."));
    stage.take();
    s.click("button \"Remove Example team\"").unwrap();
    assert!(s.look().contains("Remove this catalog and the 2 skills it installed?"));
    s.click("#sure").unwrap();
    let (asked, channel, _) = skill_call(&stage);
    assert_eq!(channel, "code:catalog-remove");
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert!(s.look().contains("Removed."));
}

/// What was asked about plugins, browsers and devices.
fn join_calls(stage: &Stage) -> Vec<(ChatAsked, &'static str, Value)> {
    let call = |o| match o {
        Out::Call(Tag::Chat(asked @ ChatAsked::Join(_)), channel, arg) => Some((asked, channel, arg.unwrap_or_default())),
        _ => None,
    };
    stage.take().into_iter().filter_map(call).collect()
}

/// The one call besides the look at the browser link, which goes on while the page is open, and the plugins read again.
fn join_call(stage: &Stage) -> (ChatAsked, &'static str, Value) {
    let mut all = join_calls(stage);
    all.retain(|c| c.2["type"] != "code.browser" && c.2["ask"] != false);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

#[test]
fn a_plugin_is_installed_updated_and_removed_with_what_came_of_it_said() {
    let (mut s, stage) = settings("Code");
    let look = s.look();
    for words in [
        "Notes",
        "1.2.0",
        "Adds: 1 hook (turnEnd)",
        "From Git: github.com/team/dusk at 0123456 (main)",
        "Can't be used: plugin.json isn't valid JSON.",
        "Not turned on yet",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(s.click("#install-plugin").is_err(), "there is nothing to install");
    s.fill("#plugin-source", "@team/tidy@1.0.0").unwrap();
    s.click("#install-plugin").unwrap();
    let (asked, channel, arg) = join_call(&stage);
    assert_eq!((channel, arg), ("code:plugin-install", json!({ "source": "@team/tidy@1.0.0" })));
    assert!(s.look().contains("Fetching…"));
    assert!(s.click("#check-notes").is_err(), "one thing at a time");
    // Closed the question: what was typed stays.
    answer(&mut s, &stage, asked, Ok(json!({ "id": null })));
    assert!(s.look().contains("Nothing was installed."));
    assert_eq!(s.find("#plugin-source").unwrap().value.as_deref(), Some("@team/tidy@1.0.0"));
    s.click("#check-dusk").unwrap();
    let (asked, channel, arg) = join_call(&stage);
    assert_eq!((channel, arg), ("code:plugin-check", json!({ "id": "dusk" })));
    answer(&mut s, &stage, asked, Ok(json!({ "newest": "fedcba9876543210" })));
    assert!(s.look().contains("Update to fedcba9…"), "a commit is told short: {}", s.look());
    s.click("#update-dusk").unwrap();
    let (asked, ..) = join_call(&stage);
    answer(&mut s, &stage, asked, Err("The repository didn't answer.".to_owned()));
    assert!(s.look().contains("The repository didn't answer."));
    s.click("#remove-dusk").unwrap();
    let (asked, channel, _) = join_call(&stage);
    assert_eq!(channel, "code:plugin-remove");
    answer(&mut s, &stage, asked, Ok(json!({ "removed": true })));
    assert!(s.look().contains("Dusk was removed."));
    s.click("#review-plugins").unwrap();
    assert!(
        join_calls(&stage)
            .iter()
            .any(|c| c.2 == json!({ "type": "code.plugins", "ask": true }))
    );
    s.click("#off-notes").unwrap();
    assert_eq!(join_call(&stage).1, "code:plugin-forget");
}

#[test]
fn a_browser_is_paired_with_a_code_and_the_link_is_looked_at_while_the_page_is_open() {
    let (mut s, stage) = settings("Code");
    assert!(s.look().contains("Connected: Chrome 150."));
    s.click("#pair-browser").unwrap();
    let (asked, _, command) = join_calls(&stage).pop().unwrap();
    assert_eq!(command, json!({ "type": "code.browser", "pair": true }));
    answer(&mut s, &stage, asked.clone(), Ok(chats_sample::answered("code.browser")));
    assert_eq!(s.find("#browser-code").unwrap().name, "123456");
    assert!(!s.look().contains("<b>"));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#cancel-browser").unwrap();
    assert_eq!(join_calls(&stage).pop().unwrap().2["pair"], false);
    s.click("tab \"Memory\"").unwrap();
    stage.take();
    answer(&mut s, &stage, asked, Ok(chats_sample::browser()));
    s.wait(4.0);
    assert!(join_calls(&stage).is_empty(), "nobody looks at it any more");
}

#[test]
fn a_phone_is_paired_with_a_link_that_ends_when_it_is_closed_used_or_too_old() {
    let (mut s, stage) = settings("Code");
    s.fill("#phone-relay", " https://relay.test ").unwrap();
    s.click("#pair-phone").unwrap();
    let (asked, _, command) = join_call(&stage);
    assert_eq!(command, json!({ "type": "pair", "relay": "https://relay.test", "access": "steer" }));
    assert!(s.look().contains("Connecting to the relay…"));
    let made = |ends: i64| {
        let mut made = chats_sample::answered("pair");
        made["expiresAt"] = json!(ends);
        made
    };
    answer(&mut s, &stage, asked, Ok(made(i64::MAX / 2)));
    assert!(s.find("image \"Pairing code\"").is_ok(), "{}", s.look());
    assert!(!s.look().contains("made-up-code"), "the link is copied, not shown");
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#copy-pair-link").unwrap();
    s.key("escape").unwrap();
    assert_eq!(join_call(&stage).1, "phone:cancel");
    assert!(s.find("#pair").is_err());

    // Used: the list is read again when the host says it changed.
    s.click("#pair-phone").unwrap();
    let (asked, ..) = join_call(&stage);
    answer(&mut s, &stage, asked, Ok(made(i64::MAX / 2)));
    stage.say(Msg::Notice("phone:paired".to_owned(), json!({ "id": "p9", "name": "Pocket" })));
    stage.say(Msg::Notice("phone:changed".to_owned(), json!([])));
    s.settle();
    assert!(s.look().contains("Paired with Pocket."));
    assert_eq!(join_call(&stage).2, json!({ "type": "code.phones" }));
    s.key("escape").unwrap();
    assert!(
        join_calls(&stage).iter().all(|c| c.1 != "phone:cancel"),
        "there is no link to take back"
    );

    // Too old already.
    s.click("#pair-phone").unwrap();
    let (asked, ..) = join_call(&stage);
    answer(&mut s, &stage, asked, Ok(made(0)));
    s.wait(0.2);
    assert!(s.look().contains("The code expired before a device used it."));
    assert_eq!(join_call(&stage).1, "phone:cancel");
}

#[test]
fn a_paired_device_may_do_what_is_chosen_for_it() {
    let (mut s, stage) = settings("Code");
    assert!(s.look().contains("Through relay.example · paired Dec 20, 2026 · notifications on"));
    s.click("#access-p1").unwrap();
    s.settle();
    s.click("list-box-option \"Watch only\"").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "id": "p1", "access": "watch" }));
    s.click("#phones-trust").unwrap();
    s.settle();
    s.click("list-box-option \"Full control, without asking\"").unwrap();
    let (asked, channel, arg) = join_call(&stage);
    assert_eq!((channel, arg), ("phone:set-trust", json!({ "trust": "full" })));
    answer(&mut s, &stage, asked, Err("Not a choice.".to_owned()));
    assert!(s.look().contains("Not a choice."));
    s.click("#phones-listed").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "on": false }));
    assert!(s.find("#phones-trust").is_err());
    s.click("#remove-p1").unwrap();
    assert_eq!(join_call(&stage).1, "phone:remove");
}

#[test]
fn local_anywhere_lets_in_the_users_devices_and_people_they_invite() {
    let (mut s, stage) = settings("Models");
    let look = s.look();
    for words in ["Tablet", "Since Dec 20, 2026", "Sam", "12 of 200 today", "0 requests today · ended"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.fill("#limit-p3", "50 a day").unwrap();
    s.key("enter").unwrap();
    let (asked, channel, arg) = join_call(&stage);
    assert_eq!((channel, arg), ("phone:set", json!({ "id": "p3", "guest": { "perDay": 50 } })));
    answer(&mut s, &stage, asked, Ok(Value::Null));
    assert_eq!(join_call(&stage).2, json!({ "type": "anywhere" }), "read again");

    s.click("#remove-p3").unwrap();
    assert!(join_calls(&stage).is_empty(), "asked about first");
    s.click("#sure").unwrap();
    assert_eq!(join_call(&stage).1, "phone:remove");

    s.fill("#guest-name", " Lee ").unwrap();
    s.click("#invite-guest").unwrap();
    let (asked, _, command) = join_call(&stage);
    let guest = json!({ "label": "Lee", "perDay": 200, "days": 7 });
    assert_eq!(command, json!({ "type": "pair", "relay": "https://example.test", "guest": guest }));
    answer(&mut s, &stage, asked, Err("You can share with up to 20 people.".to_owned()));
    assert!(s.look().contains("You can share with up to 20 people."));
    s.key("escape").unwrap();
    s.click("#anywhere-awake").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "awake": true }));
}

#[test]
fn the_voice_settings_name_a_voice_a_model_and_a_language() {
    let (mut s, stage) = settings("Voice");
    assert!(s.find("#realtimeModel").is_err(), "only with the realtime voice on");
    let changed = |stage: &Stage| commands(stage).pop().unwrap().1["change"].clone();
    s.click("#voiceLanguage").unwrap();
    s.settle();
    s.click("list-box-option \"Turkish\"").unwrap();
    assert_eq!(changed(&stage), json!({ "voiceLanguage": "tr" }));
    s.click("#realtimeVoice").unwrap();
    assert_eq!(changed(&stage), json!({ "realtimeVoice": true }));
    s.settle();
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#realtimeVoiceName").unwrap();
    s.settle();
    s.click("list-box-option \"Cedar\"").unwrap();
    assert_eq!(changed(&stage), json!({ "realtimeVoiceName": "cedar" }));
    s.fill("#realtimeModel", "gpt realtime/2.1").unwrap();
    assert_eq!(changed(&stage), json!({ "realtimeModel": "gptrealtime2.1" }));
}

#[test]
fn a_model_that_reads_aloud_is_offered_to_those_whose_language_it_reads() {
    let offer = |language: &str, natural: bool| {
        let mut chats = chats_sample::start();
        let models = chats["local"]["models"].as_array_mut().unwrap();
        models.retain(|m| m["id"] != "kokoro-82m");
        chats["local"]["specialists"] = json!([{ "repo": "ggml-org/Kokoro-82M-GGUF", "name": "Kokoro 82M", "job": "speak", "reads": "en", "size": 270e6, "license": "Apache 2.0" }]);
        chats["settings"]["naturalVoice"] = json!(natural);
        let (desk, stage) = sample::desk_with(language, sample::view(), Some(chats));
        let mut s = everglass::test(desk);
        s.settle();
        s.click("#to-settings").unwrap();
        s.click(&format!("tab \"{}\"", if language == "en" { "Voice" } else { "Stimme" }))
            .unwrap();
        stage.take();
        (s, stage)
    };
    let (mut s, stage) = offer("en", true);
    assert!(!s.look().contains("runs in this browser"), "{}", s.look());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#speech-get").unwrap();
    let wants = json!({ "type": "voice.get", "job": "speak", "repo": "ggml-org/Kokoro-82M-GGUF" });
    assert_eq!(commands(&stage).pop().unwrap().1, wants);
    assert!(offer("de", true).0.find("#speech-get").is_err());
    assert!(
        offer("en", false).0.find("#speech-get").is_err(),
        "the user wants the computer's own voice"
    );
}

fn plan(s: &mut Session, stage: &Stage, view: Value) {
    stage.say(Msg::Notice("plan:changed".to_owned(), view));
    s.settle();
}

#[test]
fn a_chatgpt_plan_is_signed_in_to_in_the_browser() {
    let (mut s, stage) = settings("Models");
    s.click("tab \"API keys\"").unwrap();
    stage.take();
    s.click("#plan-continue").unwrap();
    let (asked, channel, _) = join_call(&stage);
    assert_eq!(channel, "plan:sign-in");
    answer(&mut s, &stage, asked, Ok(json!({ "status": "waiting" })));
    assert!(s.look().contains("Finish signing in in your browser."));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    stage.take();

    let refused = json!({ "status": "signed-out", "error": "planTimedOut" });
    plan(&mut s, &stage, refused);
    assert!(s.look().contains("Signing in took too long. Try again."));
    plan(&mut s, &stage, json!({ "status": "signed-out", "error": "planSomethingNew" }));
    assert!(s.look().contains("Signing in didn't work. Try again."));
    assert!(commands(&stage).is_empty(), "no model came or went");

    let mut view = json!({ "status": "signed-in", "email": "sam@example.test", "planUsage": true, "welcomed": false,
        "error": null, "usageUrl": "https://usage.example", "keychain": false });
    plan(&mut s, &stage, view.clone());
    assert_eq!(commands(&stage).remove(0).1, json!({ "type": "models.refresh" }));
    assert!(s.look().contains("You're using your ChatGPT plan"));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#plan-gotIt").unwrap();
    let (asked, channel, _) = join_call(&stage);
    assert_eq!(channel, "plan:welcomed");
    view["welcomed"] = json!(true);
    answer(&mut s, &stage, asked, Ok(view));
    assert!(s.find("#plan-welcome").is_err());
    let look = s.look();
    for words in ["Using ChatGPT plan", "sam@example.test", "keychain isn't available"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    s.click("#plan-signOut").unwrap();
    let (asked, channel, _) = join_call(&stage);
    assert_eq!(channel, "plan:sign-out");
    answer(&mut s, &stage, asked, Err("Not now.".to_owned()));
    assert!(s.look().contains("Not now."));

    // Settings closed while the browser was open: the models are read again all the same.
    s.key("escape").unwrap();
    stage.take();
    plan(
        &mut s,
        &stage,
        json!({ "status": "signed-in", "planUsage": true, "welcomed": true }),
    );
    assert_eq!(commands(&stage).remove(0).1, json!({ "type": "models.refresh" }));
}

#[test]
fn a_connection_is_shared_with_others_and_shares_end_after_a_yes() {
    let (mut s, _) = settings("Models");
    assert!(s.find("tab \"Shared\"").is_err(), "only where the service has them");
    let mut account = chats_sample::account("signed-in");
    account["sharedModels"] = json!(true);
    let (mut s, stage) = open(with_account(account));
    s.click("#to-settings").unwrap();
    s.click("tab \"Models\"").unwrap();
    s.click("tab \"Shared\"").unwrap();
    s.settle();
    let look = s.look();
    for words in [
        "The team",
        "OpenAI · 1 model · 1 of 20 people",
        "12 of 200 today",
        "by Alex · 2 models",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    assert!(!look.contains("made-up-invite"), "the link is copied, not shown");
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    stage.take();

    s.fill("#share-limit-s1", "50 a day").unwrap();
    s.key("enter").unwrap();
    assert_eq!(
        join_call(&stage).2,
        json!({ "type": "model-shares.change", "id": "s1", "perDay": 50 })
    );
    s.click("#linkOff-s1").unwrap();
    assert_eq!(join_call(&stage).2["link"], "off");
    s.click("#newLink-s1").unwrap();
    assert!(join_calls(&stage).is_empty(), "asked about first");
    s.click("#sure").unwrap();
    assert_eq!(join_call(&stage).2["link"], "new");
    s.click("#remove-s1-u2").unwrap();
    assert!(s.look().contains("Remove Kim?"));
    s.click("#sure").unwrap();
    assert_eq!(
        join_call(&stage).2,
        json!({ "type": "model-shares.remove", "id": "s1", "user": "u2" })
    );
    s.click("#leave-s2").unwrap();
    s.key("escape").unwrap();
    assert!(join_calls(&stage).is_empty());

    assert!(s.click("#create-share").is_err(), "it has no name yet");
    s.fill("#share-name", " Friends ").unwrap();
    s.fill("#share-most", "0").unwrap();
    s.click("#create-share").unwrap();
    let (asked, _, command) = join_call(&stage);
    let connection = chats_sample::answered("model-shares")["connections"][0]["id"].clone();
    let made =
        json!({ "type": "model-shares.create", "connection": connection, "name": "Friends", "models": "", "perDay": 200, "maxMembers": 1 });
    assert_eq!(command, made);
    answer(&mut s, &stage, asked.clone(), Err("You can share 10 connections.".to_owned()));
    assert!(s.look().contains("You can share 10 connections."));
    assert_eq!(
        s.find("#share-name").unwrap().value.as_deref(),
        Some(" Friends "),
        "what was typed stays"
    );
    answer(&mut s, &stage, asked, Ok(chats_sample::answered("model-shares")));
    assert_eq!(s.find("#share-name").unwrap().value.as_deref(), Some(""));
}

#[test]
fn another_computers_models_are_connected_checked_and_forgotten() {
    let with = |join: Value| {
        let mut chats = chats_sample::start();
        chats["computers"]["join"] = join;
        let (mut s, stage) = open(chats);
        s.click("#to-settings").unwrap();
        s.click("tab \"Models\"").unwrap();
        s.click("tab \"Your computers\"").unwrap();
        s.settle();
        (s, stage)
    };
    let (mut s, stage) = with(json!({ "status": "idle" }));
    let look = s.look();
    for words in ["Studio", "On now", "12 of 50 requests left today", "Office"] {
        assert!(look.contains(words), "{words}: {look}");
    }
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    stage.take();
    s.click("#check-anywhere0000abce").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "type": "computers.check", "id": "anywhere0000abce" }));
    s.click("#ask-k2").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "type": "computers.join", "account": "k2" }));
    s.click("#connect-computer").unwrap_err();
    s.fill("#computer-link", " https://example.test/pair/models#x ").unwrap();
    s.key("enter").unwrap();
    let (asked, _, command) = join_call(&stage);
    assert_eq!(
        command,
        json!({ "type": "computers.join", "link": "https://example.test/pair/models#x" })
    );
    answer(&mut s, &stage, asked, Err("The chats started again.".to_owned()));
    s.find("alert \"The chats started again.\"").unwrap();
    s.click("#forget-anywhere0000abcd").unwrap();
    assert!(join_calls(&stage).is_empty(), "asked about first");
    s.click("#sure").unwrap();
    assert_eq!(join_call(&stage).2, json!({ "type": "computers.remove", "id": "anywhere0000abcd" }));

    // One at a time, with the digits its question shows.
    let (mut s, stage) = with(json!({ "status": "asking", "account": "k2", "code": "123 456" }));
    assert!(s.look().contains("It shows the code 123 456."));
    stage.take();
    s.click("#ask-k2").unwrap_err();
    s.fill("#computer-link", "x").unwrap();
    s.key("enter").unwrap();
    assert!(join_calls(&stage).is_empty());
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    let (mut s, _) = with(json!({ "status": "failed", "error": "This code isn’t valid any more." }));
    s.find("alert \"This code isn’t valid any more.\"").unwrap();
}

#[test]
fn a_picture_the_model_made_is_shown_and_can_be_saved() {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::media()));
    let mut s = everglass::test(desk);
    s.settle();
    let asked = commands(&stage);
    let ids: Vec<_> = asked.iter().map(|(_, c)| c["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["media-m2", "media-m3", "media-m4"]);
    let made = |id: &str| ChatAsked::Made(id.to_owned());
    let mut picture = Vec::new();
    {
        use std::io::Write;
        // A 24-bit bitmap, 4 by 2: the plainest picture there is.
        let (w, h) = (4u32, 2u32);
        picture.write_all(b"BM").unwrap();
        for n in [54 + w * h * 3, 0, 54, 40, w, h, 1 | 24 << 16, 0, w * h * 3, 0, 0, 0, 0] {
            picture.write_all(&n.to_le_bytes()).unwrap();
        }
        picture.resize(picture.len() + (w * h * 3) as usize, 0x90);
    }
    use base64::Engine;
    let data = format!(
        "data:image/bmp;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&picture)
    );
    answer(
        &mut s,
        &stage,
        made("media-m2"),
        Ok(json!({ "name": "a dusk sky.png", "data": data })),
    );
    answer(&mut s, &stage, made("media-m3"), Ok(json!({ "name": "a dusk sky moving.mp4" })));
    answer(&mut s, &stage, made("media-m4"), Ok(Value::Null));
    s.wait(0.5);
    let look = s.look();
    assert!(look.contains("a dusk sky moving.mp4"), "{look}");
    assert!(look.contains("The file is kept in the browser that made it."), "{look}");
    assert!(
        s.find("#download-media-m2").is_ok() && s.find("#download-media-m4").is_err(),
        "{look}"
    );
    assert!(s.audit().is_empty(), "{:#?}", s.audit());

    // The line closes it, and what is kept isn't asked for again.
    s.click("#fold-call m2").unwrap();
    assert!(s.find("#download-media-m2").is_err());
    stage.say(Msg::Chat(ngtr_app::ChatAct::DownloadTo(
        "media-m3".to_owned(),
        vec!["/tmp/sky.mp4".into()],
    )));
    s.settle();
    assert_eq!(
        one(&stage),
        json!({ "type": "media.save", "id": "media-m3", "path": "/tmp/sky.mp4" })
    );
}

#[test]
fn the_ways_to_donate_are_the_hosts_and_an_address_is_copied_whole() {
    let ways = json!({ "network": "Made-up Chain", "coins": [
        { "coin": "ONE", "token": "First token", "address": "0xaaaa0000" }, { "coin": "TWO", "token": "Second token", "address": "0xbbbb0000" }],
        "binance": { "username": "made-up", "email": "made-up@example.test" } });
    for size in ["size 1280x860", "size 390x800, dark"] {
        let (mut s, stage) = open(chats_sample::start());
        s.set(size).unwrap();
        if size.contains("390") {
            s.click("#more").unwrap();
            s.click("menu-item \"Donate\"").unwrap();
        } else {
            s.click("#donate").unwrap();
        }
        assert!(
            stage
                .take()
                .iter()
                .any(|o| matches!(o, Out::Call(Tag::Donate, "chat:command", Some(c)) if c["type"] == "donate"))
        );
        stage.say(Msg::Reply(Tag::Donate, Ok(ways.clone())));
        s.settle();
        assert!(s.look().contains("0xaaaa0000"), "{}", s.look());
        s.click("#coin-TWO").unwrap();
        assert!(s.look().contains("Second token") && !s.look().contains("0xaaaa0000"));
        assert!(s.audit().is_empty(), "{size}: {:?}", s.audit());
        if let Ok(to) = std::env::var("DONATE_PNG") {
            std::fs::write(format!("{to}-{}.png", size.len()), s.png()).unwrap();
        }
        s.click("#copy-address").unwrap();
        s.settle();
        assert!(s.look().contains("Copied"));
        s.key("escape").unwrap();
        assert!(s.find("#donate-dialog").is_err());
    }
}

#[test]
fn a_model_that_speaks_can_be_tried_and_given_to_the_apps_voice() {
    let (mut s, stage) = settings("Models");
    s.click("#try-kokoro-82m").unwrap();
    s.fill("#try-text", "Good morning.").unwrap();
    s.click("#try-speak").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(
        command,
        json!({ "type": "local.speak", "id": "kokoro-82m", "text": "Good morning." })
    );
    // A sound of a tenth of a second.
    let wav = everglass::Sound::new(16_000, 1, vec![0.1; 1600]).to_wav();
    let wav = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, wav);
    answer(&mut s, &stage, asked, Ok(json!({ "$bytes": wav })));
    assert_eq!(s.played().len(), 1);
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["type"], "local.voices");
    answer(&mut s, &stage, asked, Ok(json!(["bella", "sam"])));
    assert!(s.find("#try-voice").is_ok());
    s.click("#try-use").unwrap();
    let (asked, command) = asked_for(&stage);
    assert_eq!(command["change"]["speakWith"], "kokoro-82m");
    answer(&mut s, &stage, asked, Err("Not now.".into()));
    assert!(s.look().contains("Not now."));
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn a_model_that_listens_is_tried_with_the_microphone_and_with_a_file() {
    let mut chats = chats_sample::start();
    for model in chats["local"]["models"].as_array_mut().unwrap() {
        if model["id"] == "kokoro-82m" {
            model["jobs"] = json!(["listen"]);
        }
    }
    let (mut s, stage) = open(chats);
    s.click("#to-settings").unwrap();
    s.click("tab \"Models\"").unwrap();
    s.click("#try-kokoro-82m").unwrap();
    stage.take();
    let packed = |s: &mut Session| {
        for _ in 0..400 {
            s.settle();
            if let Some(sent) = commands(&stage).pop() {
                return sent;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        panic!("the recording doesn't reach the host");
    };
    let tone = |seconds: usize| everglass::Sound::new(16_000, 1, vec![0.1; 16_000 * seconds]);

    s.click("#try-record").unwrap();
    s.hear("try-model", &tone(1)).unwrap();
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("#try-record").unwrap();
    assert!(s.hear("try-model", &tone(1)).is_err(), "the microphone is off again");
    let (asked, command) = packed(&mut s);
    assert_eq!(
        (&command["type"], &command["id"]),
        (&json!("local.transcribe"), &json!("kokoro-82m"))
    );
    answer(&mut s, &stage, asked, Ok(json!("A short tone.")));
    assert!(s.look().contains("A short tone."));

    // Leaving the page turns the microphone off, and a no is explained.
    s.click("#try-record").unwrap();
    s.hear("try-model", &tone(1)).unwrap();
    s.click("tab \"General\"").unwrap();
    assert!(s.hear("try-model", &tone(1)).is_err());
    s.click("tab \"Models\"").unwrap();
    s.microphone(false);
    s.click("#try-record").unwrap();
    assert!(s.look().contains("microphone"), "{}", s.look());
}

#[test]
fn what_is_allowed_without_asking_is_listed_and_taken_back() {
    let (mut s, stage) = settings("Tools");
    let look = s.look();
    for words in [
        "Allowed without asking",
        "Run npm test in /made-up/app (with your keys)",
        "search on tracker",
    ] {
        assert!(look.contains(words), "{words}: {look}");
    }
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    s.click("button \"Remove: Write /made-up/app/notes.md\"").unwrap();
    let (asked, command) = asked_for(&stage);
    let value = "/made-up/app/notes.md";
    assert_eq!(command, json!({ "type": "approvals.forget", "kind": "files", "value": value }));
    assert!(s.look().contains("notes.md"), "it is there until the host took it back");
    answer(&mut s, &stage, asked, Ok(json!([])));
    assert!(s.look().contains("Nothing yet."));
}

#[test]
fn an_organizations_policy_says_what_it_fixes_or_why_it_cannot_be_read() {
    let (mut s, stage) = open(chats_sample::start());
    s.click("#to-settings").unwrap();
    let (asked, _) = commands(&stage).into_iter().find(|c| c.1["type"] == "policy").unwrap();
    assert!(!s.look().contains("Managed by your organization"));
    let policy = |lines: Value, bad: bool| json!({ "path": "/made-up/managed-policy.json", "lines": lines, "unreadable": bad });
    answer(
        &mut s,
        &stage,
        asked.clone(),
        Ok(policy(json!(["Permission modes: plan, ask", "Providers: none"]), false)),
    );
    let look = s.look();
    assert!(
        look.contains("/made-up/managed-policy.json") && look.contains("Permission modes: plan, ask"),
        "{look}"
    );
    let found = s.audit_everywhere();
    assert!(found.is_empty(), "{found:?}");
    answer(
        &mut s,
        &stage,
        asked,
        Ok(policy(json!(["managed-policy.json is not valid JSON."]), true)),
    );
    assert!(s.look().contains("not valid JSON"));
}

/// The words of what is typed in a field that a dictionary is asked about.
fn looked_up(s: &mut Session, field: &str, typed: &str) -> Vec<String> {
    let asked = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let to = asked.clone();
    s.dictionary(move |word, _| {
        to.borrow_mut().push(word.to_owned());
        (word == "teh").then(|| vec!["the".to_owned()])
    });
    s.fill(field, typed).unwrap();
    s.wait(2.0);
    asked.take()
}

#[test]
fn prose_is_looked_up_in_a_dictionary_and_keys_addresses_and_code_never() {
    let (mut s, _stage) = open(chats_sample::talk());
    assert_eq!(looked_up(&mut s, "#message", "buy teh cream"), ["buy", "teh", "cream"]);
    let (mut s, _stage) = settings("Memory");
    assert_eq!(looked_up(&mut s, "#new-memory", "has teh dog"), ["has", "teh", "dog"]);
    let (mut s, _stage) = settings("Responses");
    assert_eq!(looked_up(&mut s, "#prompt", "answer teh question"), ["answer", "teh", "question"]);
    let (mut s, _stage) = settings("Connectors");
    assert!(looked_up(&mut s, "#own-server-headers", "teh header").is_empty());
    for (code, words) in [(false, vec!["teh", "canvas"]), (true, vec![])] {
        let (mut s, _stage) = open(with_canvas(code));
        assert_eq!(looked_up(&mut s, "#canvas-text", "teh canvas"), words);
    }
}

#[test]
fn a_rows_buttons_are_pressed_without_the_pointer_near() {
    let (mut s, stage) = open(chats_sample::start());
    // Unseen until the pointer or the keyboard comes near, but a screen reader finds them in every row.
    let look = s.look();
    for name in ["Options for Trip to Lisbon", "Edit project New kitchen"] {
        assert!(look.contains(name), "{name}: {look}");
    }
    stage.take();
    s.click("button \"Edit project New kitchen\"").unwrap();
    assert!(s.look().contains("dialog"), "{}", s.look());
}

/// The menu of a message field, with a model of a provider of the user's own.
fn with_provider() -> Value {
    let mut all = chats_sample::talk();
    let id = "ext:c0ffee12:deepseek-chat";
    let model = json!({ "id": id, "provider": { "id": "c0ffee12", "kind": "custom", "label": "My lab" } });
    all["models"].as_array_mut().unwrap().push(model);
    all["modelNames"][id] = json!({ "title": "DeepSeek Chat", "place": "provider", "provider": "My lab", "prefix": "ext:c0ffee12:", "best": [], "ranks": {},
        "fast": false, "facts": [], "tags": "No content filter: nothing here turns questions away" });
    all
}

#[test]
fn a_model_a_provider_doesnt_list_is_used_by_its_name() {
    let mut chats = with_provider();
    chats["models"].as_array_mut().unwrap().push(json!({ "id": "away" }));
    chats["modelNames"]["away"] =
        json!({ "title": "Gemma 4", "place": "anywhere", "provider": "Studio", "best": [], "ranks": {}, "fast": false, "facts": [] });
    let (mut s, stage) = open(chats);
    s.click("#model").unwrap();
    let look = s.look();
    assert!(look.contains("heading \"Local Anywhere\""), "{look}");
    s.fill("#filter-models", "deepseek-chat").unwrap();
    assert!(!s.look().contains("Use “"), "it is listed: {}", s.look());
    s.fill("#filter-models", "two words").unwrap();
    assert!(!s.look().contains("Use “"), "no model is called that");
    s.fill("#filter-models", " brand-new:70b ").unwrap();
    commands(&stage);
    s.click("list-box-option \"Use “brand-new:70b” with My lab, even if it isn't listed\"")
        .unwrap();
    assert_eq!(
        one(&stage),
        json!({ "type": "model", "id": "ext:c0ffee12:brand-new:70b", "custom": true })
    );
    // Under a reply it only lists models.
    s.click("#other-model").unwrap();
    assert!(s.find("#local-offer").is_err());
}

#[test]
fn the_model_menu_starts_and_gets_models_for_this_computer() {
    let mut chats = chats_sample::talk();
    let (mut s, stage) = open(chats.clone());
    s.click("#model").unwrap();
    s.click("#start-gpt-oss-20b-local").unwrap();
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(command, json!({ "type": "local.start", "id": "gpt-oss-20b-local" }));
    assert!(s.look().contains("Starting…"));
    assert!(s.find("#start-kokoro-82m").is_err(), "it can't chat");
    assert!(s.click("#start-support-writer").is_err(), "one at a time");
    answer(&mut s, &stage, asked, Err("There isn't enough memory.".to_owned()));
    assert!(s.look().contains("There isn't enough memory."));

    // What Hugging Face has for the words typed, once typing pauses.
    s.fill("#filter-models", "gemma").unwrap();
    s.wait(0.5);
    let (asked, command) = commands(&stage).remove(0);
    assert_eq!(
        command,
        json!({ "type": "local.search", "query": "gemma", "engine": "llama", "job": "chat" })
    );
    let hit =
        |repo: &str, gated: bool| json!({ "repo": repo, "downloads": 1200, "gated": gated, "params": 4e9, "size": 2.6e9, "fit": null });
    let hits = json!([hit("ggml-org/gemma-4-4b-GGUF", false), hit("someone/gemma-secret", true)]);
    answer(&mut s, &stage, asked, Ok(hits));
    assert!(s.click("#get-someone/gemma-secret").is_err(), "its terms come first");
    s.click("#get-ggml-org/gemma-4-4b-GGUF").unwrap();
    let get = json!({ "type": "local.get", "repo": "ggml-org/gemma-4-4b-GGUF", "engine": "llama" });
    assert_eq!(one(&stage), get);

    // None here yet: what another app has comes before what is recommended.
    chats["local"]["models"] = json!([]);
    let (mut s, _) = open(chats.clone());
    s.click("#model").unwrap();
    assert!(s.find("#start-f1").is_ok());
    assert!(!s.look().contains("Get Qwen3.8 14B"));
    chats["local"]["found"] = json!([]);
    let (mut s, stage) = open(chats);
    s.click("#model").unwrap();
    s.click("button \"Get Qwen3.8 14B\"").unwrap();
    assert_eq!(one(&stage)["repo"], "ggml-org/Qwen3.8-14B-GGUF");
}

#[test]
fn an_administrator_finds_the_console() {
    let mut account = chats_sample::account("signed-in");
    let (mut s, _) = open(with_account(account.clone()));
    s.click("#account").unwrap();
    assert!(s.find("#admin-panel").is_err());
    account["user"]["admin"] = json!({ "console": "https://chat.example/admin" });
    let (mut s, _) = open(with_account(account.clone()));
    s.click("#account").unwrap();
    s.click("#admin-panel").unwrap();
    assert_eq!(s.opened(), ["https://chat.example/admin"]);
    // A service without a console of its own.
    account["user"]["admin"] = json!({ "console": null });
    let (mut s, _) = open(with_account(account));
    s.click("#account").unwrap();
    assert!(s.find("#admin-panel").is_err());
}

#[test]
fn menus_open_over_the_message_box_and_leave_it_in_sight() {
    let (mut s, _) = open(chats_sample::talk());
    s.set("size 1280x900").unwrap();
    s.settle();
    let top = s.find("#composer").unwrap().rect.y0;
    s.click("button \"Attach and tools\"").unwrap();
    assert!(s.find("menu-item \"Knowledge\"").unwrap().rect.y1 < top);
}

#[test]
fn a_task_says_whether_it_is_done_and_a_callout_keeps_its_room() {
    let mut chats = chats_sample::talk();
    chats["messages"][6]["content"] = json!("- [x] Measure\n- [ ] Cut\n\n> [!TIP]\n> Twice.");
    let (mut s, _) = open(chats);
    s.set("size 1280x900").unwrap();
    s.settle();
    let look = s.look();
    assert!(look.contains("☑ Measure") && look.contains("☐ Cut"), "{look}");
    // The title, the line and the room above and under it, as globals.css gives them.
    let tip = s.find("note \"Tip\"").unwrap().rect;
    assert!((tip.height() - 101.2).abs() < 1.0, "{tip:?}");
}

#[test]
fn a_phones_settings_give_a_slider_a_browsers_room_and_fields_the_whole_line() {
    let (mut s, _) = open(chats_sample::talk());
    s.set("size 375x4000").unwrap();
    s.settle();
    s.click("button \"Open sidebar\"").unwrap();
    s.click("#to-settings").unwrap();
    s.click("tab \"Responses\"").unwrap();
    s.settle();
    let mut at = |what: &str| s.find(what).unwrap().rect;
    let (hint, slider) = (at("label \"Lower is more focused, higher is more creative.\""), at("#temperature"));
    let next = at("label \"Max reply length\"");
    // 12 and 16 above it, 16 of it, and 16, a line and 16 below: the hand's room of 32 takes none of that.
    assert!((slider.height() - 32.0).abs() < 1.0, "{slider:?}");
    assert!((next.y0 - hint.y1 - 61.0).abs() < 2.0, "{hint:?} {next:?}");
    assert!((at("#length").width() - slider.width()).abs() < 1.0);
}

#[test]
fn a_dialog_on_a_phone_is_as_wide_as_in_a_browser() {
    let (mut s, _) = open(chats_sample::talk());
    s.set("size 375x812").unwrap();
    s.settle();
    s.click("button \"Open sidebar\"").unwrap();
    s.click("#new-project").unwrap();
    s.settle();
    let dialog = s.find("dialog \"New project\"").unwrap().rect;
    assert!((dialog.width() - 337.0).abs() < 1.5, "{dialog:?}");
}

/// On a Mac they lie over the app at the start of its top edge.
#[test]
fn settings_in_a_narrow_window_leave_room_for_the_buttons_of_a_mac() {
    let (desk, _) = sample::desk_with("en", sample::view(), Some(chats_sample::start()));
    let room = Size::new(84.0, 50.0);
    let env = Env {
        size: Size::new(700.0, 700.0),
        title_room: room,
        ..Env::default()
    };
    let mut s = Session::new(Runtime::new(desk, env, Fonts::Bundled));
    s.settle();
    s.click("#to-settings").unwrap();
    assert!(s.find("#close-settings").unwrap().rect.x0 >= room.width, "{}", s.look());
    assert_eq!(s.audit(), []);
    s.click("#close-settings").unwrap();
    assert!(s.find("#close-settings").is_err());
}

#[test]
fn escape_closes_the_welcome_over_code_too() {
    let (mut s, stage) = open(chats_sample::start());
    part(
        &mut s,
        &stage,
        1,
        "welcome",
        json!({ "pick": null, "working": false, "error": null }),
    );
    // An address opened the app there, and the message field has the keyboard.
    stage.say(Msg::Chat(ngtr_app::ChatAct::Show(false)));
    s.settle();
    assert!(s.find("#welcome").is_ok() && s.find("#message").unwrap().focused, "{}", s.look());
    s.key("escape").unwrap();
    assert!(s.find("#welcome").is_err(), "{}", s.look());
}
