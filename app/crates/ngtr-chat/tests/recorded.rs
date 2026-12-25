//! The chats recorded from the TypeScript code (`web/src/lib/workspace/headless.test.ts`), read by this one.

use ngtr_chat::{
    AccountChanged, AccountEvent, AccountPage, Adapter, Added, Anywhere, BrowserLink, Canvas, ChatCommand, ChatEvent, ChatHit, ChatState,
    CodeHooks, CodeServers, CustomDraft, Decision, Device, Donate, Entry, Export, HandedOff, HubFiles, HubModel, KeysGiven, Made, MadeFile,
    ModelShares, OtherComputer, PairLink, Phones, Plugin, Policy, ProviderList, Remembered, Schedules, Sent, SessionLink, SkillOffer,
    SkillText, SkillsAll, Tip, VoiceChoices, WaitStep,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

fn rows(fixture: &str) -> Vec<Value> {
    serde_json::from_str(fixture).unwrap()
}

/// Without nulls, false and empty lists where one side leaves them out, and with every number as one kind.
fn canonical(value: Value) -> Value {
    match value {
        Value::Object(o) => {
            let mut fields: Vec<_> = o
                .into_iter()
                .filter(|(_, v)| !v.is_null() && *v != json!(false) && *v != json!([]))
                .map(|(k, v)| (k, canonical(v)))
                .collect();
            fields.sort_by(|a, b| a.0.cmp(&b.0));
            fields.into_iter().collect()
        }
        Value::Array(a) => a.into_iter().map(canonical).collect(),
        Value::Number(n) => json!(n.as_f64()),
        other => other,
    }
}

#[test]
fn folds_a_whole_session_of_chats_as_the_typescript_client_does() {
    let rows = rows(include_str!("../../../fixtures/chats.json"));
    let mut state = ChatState::deserialize(&rows[0]["state"]).unwrap();
    for row in rows {
        for event in row["events"].as_array().unwrap() {
            let event = ChatEvent::deserialize(event).unwrap();
            assert!(!matches!(event, ChatEvent::Other { .. }));
            assert!(state.apply(event.clone()));
            assert!(!state.apply(event), "an event counts once");
        }
        pretty_assertions::assert_eq!(
            canonical(serde_json::to_value(&state).unwrap()),
            canonical(row["state"].clone()),
            "{}",
            row["did"]
        );
        // Read whole, as a client that joins now gets it.
        let joined = ChatState::deserialize(&row["state"]).unwrap();
        assert_eq!(canonical(json!(joined)), canonical(row["state"].clone()));
    }
    let listed = state.listed();
    assert!(listed.len() > 1 && listed.is_sorted_by_key(|c| std::cmp::Reverse(c.updated_at)));
    assert!(listed.iter().all(|c| !c.empty) && !state.busy());
}

#[test]
fn has_every_command_and_writes_it_as_the_host_reads_it() {
    for row in rows(include_str!("../../../fixtures/chat-commands.json")) {
        let command = ChatCommand::deserialize(&row).unwrap_or_else(|e| panic!("{e}: {row}"));
        pretty_assertions::assert_eq!(serde_json::to_value(command).unwrap(), row);
    }
    let reset = ChatCommand::Look {
        theme: None,
        look: Some(None),
        language: None,
    };
    assert_eq!(json!(reset), json!({ "type": "look", "look": null }));
}

/// Read and written again, so a field under another name shows.
fn again<T: DeserializeOwned + Serialize>(answer: &Value) -> Value {
    json!(T::deserialize(answer).unwrap_or_else(|e| panic!("{e}: {answer}")))
}

#[test]
fn reads_what_commands_answer() {
    for row in rows(include_str!("../../../fixtures/chat-answers.json")) {
        let answer = &row["answer"];
        let read = match row["type"].as_str().unwrap() {
            "send" => again::<Sent>(answer),
            "entries" => again::<Vec<Entry>>(answer),
            "search" => again::<Vec<ChatHit>>(answer),
            "export" | "knowledge.export" => again::<Export>(answer),
            "backup.add" => again::<Added>(answer),
            "project.save" => again::<Made>(answer),
            "providers" => again::<ProviderList>(answer),
            "local.search" => again::<Vec<HubModel>>(answer),
            "shortcut.set" | "shortcut.reset" => again::<KeysGiven>(answer),
            "account.devices" => again::<Vec<Device>>(answer),
            "account.page" => again::<AccountPage>(answer),
            "account.activity" => again::<Vec<AccountEvent>>(answer),
            "account.name" | "account.email" | "account.2fa" | "account.delete" => again::<AccountChanged>(answer),
            "account.export" => again::<Export>(answer),
            "tip.next" => again::<Tip>(answer),
            "donate" => again::<Donate>(answer),
            "media" => again::<Option<MadeFile>>(answer),
            "local.files" => again::<HubFiles>(answer),
            "local.custom.open" => again::<Option<CustomDraft>>(answer),
            "local.custom.adapter" => again::<Option<Adapter>>(answer),
            "code.hooks" => again::<CodeHooks>(answer),
            "code.mcp" => again::<CodeServers>(answer),
            "code.plugins" => again::<Vec<Plugin>>(answer),
            "code.browser" => again::<BrowserLink>(answer),
            "code.phones" => again::<Phones>(answer),
            "approvals" | "approvals.forget" => again::<Vec<Remembered>>(answer),
            "policy" => again::<Option<Policy>>(answer),
            "anywhere" => again::<Anywhere>(answer),
            "computers" => again::<Vec<OtherComputer>>(answer),
            "handoff.start" => again::<Option<HandedOff>>(answer),
            "session-link.share" => again::<Option<SessionLink>>(answer),
            "model-shares" => again::<ModelShares>(answer),
            "voice.choices" => again::<VoiceChoices>(answer),
            "local.voices" => again::<Vec<String>>(answer),
            "place.name" | "voice.transcribe" | "local.transcribe" => again::<String>(answer),
            "wait.steps" => again::<Vec<WaitStep>>(answer),
            "pair" => again::<PairLink>(answer),
            "skills" => again::<Vec<SkillOffer>>(answer),
            "skills.all" => again::<SkillsAll>(answer),
            "skills.text" => again::<SkillText>(answer),
            "local.decide" => again::<Vec<Decision>>(answer),
            other => panic!("no type for the answer to {other}"),
        };
        pretty_assertions::assert_eq!(canonical(read), canonical(answer.clone()), "{}", row["type"]);
    }
}

#[test]
fn passes_over_what_a_newer_host_adds_and_refuses_what_it_should_know() {
    let mut state = ChatState::default();
    for ev in [
        json!({ "seq": 1, "type": "moon" }),
        json!({ "seq": 2, "type": "part", "name": "moon", "value": 1 }),
    ] {
        assert!(state.apply(ChatEvent::deserialize(ev).unwrap()));
    }
    assert_eq!(
        state,
        ChatState {
            seq: 2,
            ..ChatState::default()
        }
    );
    assert!(ChatEvent::deserialize(json!({ "seq": 3, "type": "text", "at": 0, "field": "content" })).is_err());
}

#[test]
fn a_key_is_never_printed() {
    let command: ChatCommand =
        serde_json::from_value(json!({ "type": "search.engine.set", "kind": "exa", "key": "made-up", "account": false })).unwrap();
    assert!(!format!("{command:?}").contains("made-up"));
}

#[test]
fn reads_scheduled_chats_and_the_canvas() {
    let rows: Value = serde_json::from_str(include_str!("../../../fixtures/beside.json")).unwrap();
    for (name, offered) in [("off", false), ("loading", false), ("ready", true), ("failed", true)] {
        assert_eq!(canonical(again::<Schedules>(&rows[name])), canonical(rows[name].clone()));
        assert_eq!(Schedules::deserialize(&rows[name]).unwrap().offered(), offered, "{name}");
    }
    assert_eq!(canonical(again::<Canvas>(&rows["canvas"])), canonical(rows["canvas"].clone()));
}
