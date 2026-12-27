//! Voice mode in the window (docs/product/desktop-core.md#voice-mode), with made-up sound: no test uses a microphone, and
//! nothing is heard. The conversation itself is the host's (`web/src/lib/workspace/headless.test.ts`).

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Sound;
use everglass::agent::Session;
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const MIC: &str = "voice-mic";

fn chats(size: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::talk()));
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

fn tone(seconds: f64) -> Sound {
    let count = (48_000.0 * seconds) as usize;
    Sound::new(48_000, 1, (0..count).map(|n| (n as f32 * 0.05).sin() * 0.3).collect::<Vec<_>>())
}

fn asked(stage: &Stage) -> Vec<Value> {
    let all = stage.take().into_iter();
    all.filter_map(|o| match o {
        Out::Call(Tag::Voice, _, arg) => arg,
        _ => None,
    })
    .collect()
}

/// What the host says of it, as events of the chats have it.
fn shows(s: &mut Session, stage: &Stage, seq: u64, status: &str, more: Value) {
    let mut value = json!({ "status": status, "title": status, "note": null, "heard": "", "failed": false,
        "talkOver": true, "place": "The recording stays on this computer." });
    for (k, v) in more.as_object().into_iter().flatten() {
        value[k] = v.clone();
    }
    let value = if status == "over" { Value::Null } else { value };
    let ev = json!({ "type": "part", "name": "voice", "seq": seq, "value": value });
    stage.say(Msg::Notice("chat:event".into(), ev));
    s.settle();
}

fn told(s: &mut Session, stage: &Stage, what: Value) {
    stage.say(Msg::Notice("chat:voice".into(), what));
    s.settle();
}

fn wav(seconds: f64) -> Value {
    let sound = Sound::new(22_050, 1, vec![0.1; (22_050.0 * seconds) as usize]);
    json!({ "$bytes": STANDARD.encode(sound.to_wav()) })
}

fn start(s: &mut Session, stage: &Stage) {
    s.click("#voice").unwrap();
    assert_eq!(asked(stage), [json!({ "type": "voice.start" })]);
    assert!(s.hear(MIC, &tone(0.1)).is_err(), "not before the host wants it");
    shows(s, stage, 1, "starting", json!({}));
    told(s, stage, json!({ "do": "listen" }));
    assert_eq!(asked(stage), [json!({ "type": "voice.mic" })]);
    shows(s, stage, 2, "listening", json!({}));
}

#[test]
fn it_gives_what_it_hears_and_plays_the_reply() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (mut s, stage) = chats(size);
        start(&mut s, &stage);
        assert!(s.look().contains("stays on this computer"));
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        s.hear(MIC, &tone(0.5)).unwrap();
        let heard = asked(&stage);
        assert_eq!(heard.len(), 5, "a tenth of a second at a time");
        let bytes = STANDARD.decode(heard[0]["audio"].as_str().unwrap()).unwrap();
        assert_eq!((heard[0]["type"].as_str(), bytes.len()), (Some("voice.sound"), 3200));

        shows(&mut s, &stage, 3, "speaking", json!({ "heard": "When is high tide?" }));
        told(&mut s, &stage, json!({ "do": "play", "n": 4, "wav": wav(1.0) }));
        assert_eq!(s.played().len(), 1);
        assert!(s.look().contains("“When is high tide?”"));
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        // The user may talk over it: the host tells them from what is left of the reply.
        assert!(s.look().contains("Talk or tap the circle"));
        s.hear(MIC, &tone(0.5)).unwrap();
        assert_eq!(asked(&stage).len(), 5);
        s.wait(1.1);
        assert_eq!(asked(&stage), [json!({ "type": "voice.played", "n": 4 })]);
        s.hear(MIC, &tone(0.1)).unwrap();
        assert_eq!(asked(&stage).len(), 1);

        s.click("#voice-circle").unwrap();
        assert_eq!(asked(&stage), [json!({ "type": "voice.interrupt" })]);
        s.click("#voice-end").unwrap();
        assert_eq!(asked(&stage), [json!({ "type": "voice.end" })]);
        assert!(s.find("#voice-mode").is_err(), "gone at once");
        assert!(s.hear(MIC, &tone(0.1)).is_err());
    }
}

#[test]
fn only_the_user_turns_the_microphone_on() {
    let (mut s, stage) = chats("size 1280x860");
    told(&mut s, &stage, json!({ "do": "listen" }));
    told(&mut s, &stage, json!({ "do": "play", "n": 1, "wav": wav(1.0) }));
    assert!(s.hear(MIC, &tone(0.1)).is_err());
    assert!(s.played().is_empty());

    // Nor does it stay on for a host whose chats started again.
    start(&mut s, &stage);
    told(&mut s, &stage, json!({ "do": "play", "n": 1, "wav": wav(9.0) }));
    stage.say(Msg::Notice("chat:reset".into(), Value::Null));
    s.settle();
    assert!(s.hear(MIC, &tone(0.1)).is_err());
}

#[test]
fn a_no_and_a_failure_are_told() {
    let (mut s, stage) = chats("size 1280x860");
    s.microphone(false);
    s.click("#voice").unwrap();
    asked(&stage);
    told(&mut s, &stage, json!({ "do": "listen" }));
    assert_eq!(asked(&stage), [json!({ "type": "voice.mic", "refused": true, "error": "Refused" })]);
    let why = "NeuralGTR may not use the microphone.";
    shows(&mut s, &stage, 1, "off", json!({ "failed": true, "title": why }));
    let look = s.look();
    assert!(look.contains(why) && !look.contains("stays on this computer"), "{look}");
    s.key("escape").unwrap();
    assert_eq!(asked(&stage), [json!({ "type": "voice.end" })]);

    // One that can't be played is said to the host, which ends it.
    s.microphone(true);
    let (mut s, stage) = chats("size 1280x860");
    start(&mut s, &stage);
    told(&mut s, &stage, json!({ "do": "play", "n": 7, "wav": { "$bytes": "AAEC" } }));
    let said = asked(&stage);
    assert_eq!((said.len(), &said[0]["n"]), (1, &json!(7)));
    assert!(said[0]["error"].as_str().unwrap().contains("read aloud"));
}

#[test]
fn the_button_is_there_while_there_is_nothing_to_send() {
    let (mut s, _stage) = chats("size 375x812");
    assert!(s.find("#send").is_err(), "on phones voice mode has its place");
    s.fill("#message", "Hello").unwrap();
    assert!(s.find("#voice").is_err());
    assert!(!s.find("#send").unwrap().disabled);
}

#[test]
fn the_circle_follows_the_user_and_the_reply() {
    let (mut s, stage) = chats("size 1280x860");
    start(&mut s, &stage);
    let silence = Sound::new(48_000, 1, vec![0.0; 4_800]);
    let side = |s: &mut Session| s.find("#voice-circle").unwrap().rect.width().round();
    s.hear(MIC, &silence).unwrap();
    s.settle();
    assert_eq!(side(&mut s), 160.0);
    s.hear(MIC, &tone(0.1)).unwrap();
    s.settle();
    assert_eq!(side(&mut s), 216.0, "the user, as loud as it shows");

    // The reply: loud, then a second piece that is silent, while the user says nothing.
    shows(&mut s, &stage, 3, "speaking", json!({}));
    told(&mut s, &stage, json!({ "do": "play", "n": 1, "wav": wav(1.0) }));
    let still = Sound::new(22_050, 1, vec![0.0; 22_050]);
    told(
        &mut s,
        &stage,
        json!({ "do": "play", "n": 2, "wav": { "$bytes": STANDARD.encode(still.to_wav()) } }),
    );
    s.hear(MIC, &silence).unwrap();
    s.settle();
    assert_eq!(side(&mut s), 216.0, "the reply");
    s.wait(1.2);
    s.hear(MIC, &silence).unwrap();
    s.settle();
    assert_eq!(side(&mut s), 160.0, "its second piece");
    told(&mut s, &stage, json!({ "do": "play", "n": 3, "wav": wav(1.0) }));
    told(&mut s, &stage, json!({ "do": "quiet" }));
    s.hear(MIC, &silence).unwrap();
    s.settle();
    assert_eq!(side(&mut s), 160.0, "stopped");
}

#[test]
fn what_is_missing_for_it_is_offered_where_it_says_so() {
    let mut chats = chats_sample::talk();
    chats["local"]["specialists"] = json!([{ "repo": "ggml-org/Qwen3-ASR-0.6B-GGUF", "name": "Qwen3-ASR 0.6B", "job": "listen", "size": 1.2e9, "license": "Apache 2.0" }]);
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats.clone()));
        let mut s = everglass::test(desk);
        s.set(size).unwrap();
        s.settle();
        s.click("#voice").unwrap();
        shows(
            &mut s,
            &stage,
            1,
            "off",
            json!({ "failed": true, "title": "The connection was lost." }),
        );
        assert!(s.find("#speech-get").is_err());
        let none = "Voice input needs a model that transcribes. Get one in Settings → Models → On this computer, and turn on “Use it for voice input” there.";
        shows(&mut s, &stage, 2, "off", json!({ "failed": true, "title": none }));
        assert!(s.look().contains("Get Qwen3-ASR 0.6B"), "{}", s.look());
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        // The computer has no voice: the model here that speaks is used.
        let none = "There is no voice on this computer. Install eSpeak NG (the package espeak-ng), or pick a model that speaks in Settings → Models → On this computer.";
        shows(&mut s, &stage, 3, "off", json!({ "failed": true, "title": none }));
        stage.take();
        s.click("#speech-get").unwrap();
        let used = stage.take().into_iter().find_map(|o| match o {
            Out::Call(_, _, arg) => arg,
            _ => None,
        });
        assert_eq!(
            used,
            Some(json!({ "type": "local.settings", "change": { "speakWith": "kokoro-82m" } }))
        );
    }
}
