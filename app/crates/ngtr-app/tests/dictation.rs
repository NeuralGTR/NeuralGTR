//! Dictation (docs/product/desktop-core.md#dictation), with made-up sound: no test uses a microphone.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::agent::Session;
use everglass::{Heard, Sound};
use ngtr_app::sample::{self, Stage};
use ngtr_app::{Dictate, DictationAsked as Asked, Msg, Out, Tag, chats_sample};
use serde_json::{Value, json};

const MIC: &str = "dictation";

fn chats(size: &str) -> (Session, Stage) {
    let (desk, stage) = sample::desk_with("en", sample::view(), Some(chats_sample::talk()));
    let mut s = everglass::test(desk);
    s.set(size).unwrap();
    s.settle();
    stage.take();
    (s, stage)
}

/// So many seconds of a tone, as a microphone with 48000 moments a second has it.
fn tone(seconds: f64) -> Sound {
    let count = (48_000.0 * seconds) as usize;
    Sound::new(48_000, 1, (0..count).map(|n| (n as f32 * 0.05).sin() * 0.3).collect::<Vec<_>>())
}

fn asked(stage: &Stage) -> Vec<(Asked, Value)> {
    let all = stage.take().into_iter();
    all.filter_map(|o| match o {
        Out::Call(Tag::Dictation(of), _, arg) => Some((of, arg.unwrap_or_default())),
        _ => None,
    })
    .collect()
}

fn answer(s: &mut Session, stage: &Stage, of: Asked, reply: Result<Value, String>) {
    stage.say(Msg::Reply(Tag::Dictation(of), reply));
    s.settle();
}

/// Presses the button and lets the host say that it can write.
fn start(s: &mut Session, stage: &Stage) {
    s.click("#dictate").unwrap();
    let all = asked(stage);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].1, json!({ "type": "voice.ready" }));
    answer(s, stage, all[0].0, Ok(Value::Null));
}

/// The recording on its way to the host, which another thread makes ready.
fn packed(s: &mut Session, stage: &Stage) -> (Asked, Value) {
    for _ in 0..400 {
        s.settle();
        if let Some(sent) = asked(stage).pop() {
            return sent;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    panic!("the recording doesn't reach the host");
}

/// Ends it, and gives what the host is asked to write.
fn end(s: &mut Session, stage: &Stage) -> (Asked, Sound) {
    s.click("#dictate").unwrap();
    let (of, sent) = packed(s, stage);
    assert_eq!(sent["type"], "voice.transcribe");
    let wav = STANDARD.decode(sent["audio"].as_str().unwrap()).unwrap();
    (of, Sound::wav(&wav).unwrap())
}

fn typed(s: &mut Session) -> String {
    s.find("#message").unwrap().value.unwrap_or_default()
}

#[test]
fn what_is_said_goes_after_what_is_typed_in_a_chat() {
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (mut s, stage) = chats(size);
        s.fill("#message", "For the trip:").unwrap();
        start(&mut s, &stage);
        s.hear(MIC, &tone(1.5)).unwrap();
        let look = s.look();
        assert!(look.contains("0:01") && look.contains("stays on this computer"), "{look}");
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        // The message waits for the words.
        assert!(s.find("#send").unwrap().disabled);
        let (of, sound) = end(&mut s, &stage);
        assert_eq!((sound.rate(), sound.channels()), (16_000, 1));
        assert!((sound.seconds() - 1.5).abs() < 0.01, "{sound:?}");
        assert!(
            s.hear(MIC, &tone(0.1)).is_err(),
            "the microphone is off while the words are written"
        );
        assert!(s.look().contains("Transcribing"));
        answer(&mut s, &stage, of, Ok(json!("buy sun cream.")));
        assert_eq!(typed(&mut s), "For the trip: buy sun cream.");
        assert!(!s.find("#send").unwrap().disabled);
        assert!(s.find("#dictation").is_err());
    }
}

#[test]
fn it_works_in_code_too() {
    let (desk, stage) = sample::desk("en", sample::view());
    let mut s = everglass::test(desk);
    s.settle();
    stage.take();
    s.step("hover #dictate").unwrap();
    s.wait(2.0);
    assert!(
        s.look().contains("Voice input (on this device)"),
        "it says what listens: {}",
        s.look()
    );
    start(&mut s, &stage);
    s.hear(MIC, &tone(1.0)).unwrap();
    assert!(s.audit_everywhere().is_empty(), "{:?}", s.audit_everywhere());
    let (of, _) = end(&mut s, &stage);
    answer(&mut s, &stage, of, Ok(json!("Fix the tests")));
    assert_eq!(typed(&mut s), "Fix the tests");
}

#[test]
fn the_microphone_stays_off_without_a_model_and_a_no_is_explained() {
    let (mut s, stage) = chats("size 1280x860");
    s.click("#dictate").unwrap();
    let of = asked(&stage)[0].0;
    answer(&mut s, &stage, of, Err("Voice input needs a model.".into()));
    assert!(s.hear(MIC, &tone(0.1)).is_err());
    assert!(s.look().contains("Voice input needs a model."));
    s.click("#dictate-read").unwrap();
    assert!(!s.look().contains("Voice input needs a model."));

    s.microphone(false);
    start(&mut s, &stage);
    assert!(s.look().contains("privacy settings"), "{}", s.look());
    assert!(s.hear(MIC, &tone(0.1)).is_err());
    // Allowed since: it can be tried again at once.
    s.microphone(true);
    start(&mut s, &stage);
    s.hear(MIC, &tone(0.5)).unwrap();
}

/// The host says again what runs on this computer.
fn local(s: &mut Session, stage: &Stage, seq: u64, change: impl Fn(&mut Value)) {
    let mut now = chats_sample::talk()["local"].clone();
    change(&mut now);
    let ev = json!({ "type": "part", "name": "local", "seq": seq, "value": now });
    stage.say(Msg::Notice("chat:event".into(), ev));
    s.settle();
}

#[test]
fn a_model_that_transcribes_is_one_press_away() {
    let transcriber = json!({ "repo": "ggml-org/Qwen3-ASR-0.6B-GGUF", "name": "Qwen3-ASR 0.6B", "job": "listen", "size": 1.2e9, "license": "Apache 2.0" });
    let other = json!({ "repo": "ggml-org/Kokoro-82M-GGUF", "name": "Kokoro 82M", "job": "speak", "size": 0.3e9, "license": "Apache 2.0" });
    let none = "Voice input needs a model that transcribes. Get one in Settings → Models → On this computer, and turn on “Use it for voice input” there.";
    for size in ["size 1280x860", "size 375x812, dark"] {
        let (mut s, stage) = chats(size);
        let offers = |now: &mut Value| now["specialists"] = json!([other, transcriber]);
        local(&mut s, &stage, 1, offers);
        s.click("#dictate").unwrap();
        let of = asked(&stage)[0].0;
        answer(&mut s, &stage, of, Err("Whisper answered 500.".into()));
        assert!(s.find("#speech-get").is_err(), "another reason has nothing to do with it");
        s.click("#dictate-read").unwrap();

        s.click("#dictate").unwrap();
        let of = asked(&stage)[0].0;
        answer(&mut s, &stage, of, Err(none.into()));
        let look = s.look();
        assert!(look.contains("Get Qwen3-ASR 0.6B") && look.contains("1.2 GB download"), "{look}");
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());
        s.click("#speech-get").unwrap();
        let all = stage.take().into_iter();
        let sent: Vec<Value> = all
            .filter_map(|o| match o {
                Out::Call(_, _, arg) => arg,
                _ => None,
            })
            .collect();
        assert_eq!(
            sent,
            [json!({ "type": "voice.get", "job": "listen", "repo": "ggml-org/Qwen3-ASR-0.6B-GGUF" })]
        );

        let going = json!({ "status": "downloading", "id": 1, "label": "Qwen3-ASR-0.6B", "quant": "Q8_0", "done": 3e8, "total": 12e8 });
        let ev = json!({ "type": "part", "name": "localDownload", "seq": 2, "value": going });
        stage.say(Msg::Notice("chat:event".into(), ev));
        s.settle();
        assert!(s.look().contains("Downloading Qwen3-ASR-0.6B"), "{}", s.look());
        assert!(s.find("#speech-get").is_err());
        assert!(s.audit_everywhere().is_empty(), "{size}: {:?}", s.audit_everywhere());

        // One that is here is used as it is.
        let ev = json!({ "type": "part", "name": "localDownload", "seq": 3, "value": { "status": "idle" } });
        stage.say(Msg::Notice("chat:event".into(), ev));
        local(&mut s, &stage, 4, |now| {
            for m in now["models"].as_array_mut().unwrap() {
                if m["id"] == "kokoro-82m" {
                    m["jobs"] = json!(["listen"]);
                }
            }
        });
        stage.take();
        s.click("#speech-get").unwrap();
        let used = stage.take().into_iter().find_map(|o| match o {
            Out::Call(_, _, arg) => arg,
            _ => None,
        });
        assert_eq!(
            used,
            Some(json!({ "type": "local.settings", "change": { "listenWith": "kokoro-82m" } }))
        );
        local(&mut s, &stage, 5, |now| now["settings"]["listenWith"] = json!("kokoro-82m"));
        assert!(s.look().contains("Voice input is ready"), "{}", s.look());
        start(&mut s, &stage);
        s.hear(MIC, &tone(0.5)).unwrap();
    }
}

#[test]
fn nothing_is_kept_of_one_that_was_cancelled_or_only_a_press() {
    let (mut s, stage) = chats("size 1280x860");
    start(&mut s, &stage);
    s.hear(MIC, &tone(1.0)).unwrap();
    s.click("#dictate-cancel").unwrap();
    assert!(s.hear(MIC, &tone(0.1)).is_err());
    assert!(asked(&stage).is_empty());

    start(&mut s, &stage);
    s.hear(MIC, &tone(0.1)).unwrap();
    s.click("#dictate").unwrap();
    s.settle();
    assert!(asked(&stage).is_empty());
    assert!(s.find("#dictation").is_err());

    // Words that come after it was cancelled are late.
    start(&mut s, &stage);
    s.hear(MIC, &tone(1.0)).unwrap();
    let (of, _) = end(&mut s, &stage);
    s.click("#dictate-cancel").unwrap();
    answer(&mut s, &stage, of, Ok(json!("too late")));
    assert_eq!(typed(&mut s), "");
}

#[test]
fn it_never_listens_for_a_field_that_is_out_of_sight() {
    let (mut s, stage) = chats("size 1280x860");
    start(&mut s, &stage);
    s.hear(MIC, &tone(1.0)).unwrap();
    s.click("#to-settings").unwrap();
    // The next moment of sound ends it.
    let _ = s.hear(MIC, &tone(0.05));
    assert!(s.hear(MIC, &tone(0.05)).is_err());
    assert!(asked(&stage).is_empty());

    // Left before the microphone was even on.
    let (mut s, stage) = chats("size 1280x860");
    s.click("#dictate").unwrap();
    let of = asked(&stage)[0].0;
    s.click("#to-code").unwrap();
    answer(&mut s, &stage, of, Ok(Value::Null));
    assert!(s.hear(MIC, &tone(0.05)).is_err());
}

#[test]
fn ten_minutes_end_by_themselves_and_fit_one_message_to_the_host() {
    let (mut s, stage) = chats("size 1280x860");
    start(&mut s, &stage);
    // In one piece, since a session without a screen draws after each.
    let all = Sound::new(16_000, 1, vec![0.1; 16_000 * 600]);
    stage.say(Msg::Dictate(Dictate::Heard(1, Heard::Sound(all))));
    // It ends by itself.
    let (_, sent) = packed(&mut s, &stage);
    // `MAX_AUDIO` in voice-commands.ts.
    assert!(sent["audio"].as_str().unwrap().len() <= 27_000_000);
    assert!(s.hear(MIC, &tone(0.1)).is_err());
}
