//! **Try it** for a model that speaks or listens, in Settings, Models, On this computer (`TrySpeak` and `TryListen` in
//! `web/src/components/chat/local-model-try.tsx`): a sentence to hear, a recording to read, and the switch that gives the
//! model to the app's own voice features. The host has the model do it; the window records and plays.

use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{FileAsk, FileKind, Heard, Sound};
use ngtr_chat::{ChatCommand, LocalModel, LocalSettings};
use serde_json::{Value, json};

use crate::chats_settings::{Section, Typed};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::dictation::{LONGEST, Recording, SHORTEST};
use crate::local_models::{Ask, Here, ask, here};
use crate::local_models_view::small;
use crate::models_settings::Part;
use crate::style::{self, Pic, pic};

/// What the sound has in the window; every window has its own.
const KEY: &str = "try-model";
/// What the engine reads.
const KINDS: [&str; 3] = ["wav", "mp3", "flac"];
/// Of a file, what one message to the host can hold (`MAX_AUDIO` in fields.ts).
const MOST: u64 = 20_000_000;

#[derive(Debug, Clone)]
pub enum Speech {
    /// Tries this model, or stops trying one.
    Try(Option<Box<SpeechTrial>>),
    Text(Typed),
    /// The model's own voice, or one by its name; and whether the app's own voice features use it from now on.
    Voice(Option<String>, bool),
    Say,
    /// Hears it again, or stops it.
    Hear,
    Played(u32, Result<(), String>),
    /// Starts to record, or ends it and has it read.
    Record,
    Heard(u32, Heard),
    Pick,
    Picked(u32, Vec<PathBuf>),
    /// The recording as the host takes it; none when it isn't one.
    Packed(u32, Option<String>),
    /// The switch and the voice were changed in the settings.
    Set(ChatCommand),
}

impl crate::desk::Desk {
    /// Nothing listens or speaks for a trial that is out of sight.
    pub(crate) fn quiet_unseen_trial(&mut self, cx: &mut Cx<Msg>) {
        let setup = &mut self.chats.setup;
        let seen = setup.open == Some(Section::Models) && setup.models.part == Part::Local;
        if !seen && setup.models.local.speech.sounds() {
            setup.models.local.speech.quiet(cx);
        }
    }
}

/// What was asked of the host, for this turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Spoken {
    Sound(u32),
    Voices(u32),
    Text(u32),
    Set(u32),
}

#[derive(Debug, Clone)]
enum Trouble {
    /// As the host says it.
    Said(String),
    Refused,
    Microphone(String),
    Unread,
    /// What the engine gave is no sound.
    Unheard,
}

/// A model that speaks or listens, being tried.
#[derive(Debug, Clone)]
pub struct SpeechTrial {
    id: String,
    /// It listens, or it speaks.
    listens: bool,
    text: String,
    voice: Option<String>,
    voices: Vec<String>,
    sound: Option<Sound>,
    playing: bool,
    heard: Option<String>,
    busy: bool,
    trouble: Option<Trouble>,
}

/// The one that is open, if one is.
#[derive(Default)]
pub(crate) struct Trying {
    pub trial: Option<SpeechTrial>,
    recording: Option<Recording>,
    /// The system may be asking the user.
    opening: bool,
    /// What comes for an earlier one is late.
    turn: u32,
}

/// The file as the host takes it, unless it is too large or of another kind.
fn packed(path: &Path) -> Option<String> {
    let kind = path.extension()?.to_str()?.to_lowercase();
    let large = std::fs::metadata(path).ok()?.len() > MOST;
    if large || !KINDS.contains(&kind.as_str()) {
        return None;
    }
    Some(STANDARD.encode(std::fs::read(path).ok()?))
}

fn go(what: Speech) -> Msg {
    here(Here::Speech(what))
}

impl Trying {
    /// The microphone is on or a sound is heard: both end when the trial can't be seen.
    pub fn sounds(&self) -> bool {
        self.opening || self.recording.is_some() || self.trial.as_ref().is_some_and(|t| t.playing)
    }

    pub fn trying(&self, id: &str) -> bool {
        self.trial.as_ref().is_some_and(|t| t.id == id)
    }

    pub fn quiet(&mut self, cx: &mut Cx<Msg>) {
        if self.sounds() {
            cx.stop(KEY);
        }
        (self.opening, self.recording) = (false, None);
        if let Some(trial) = &mut self.trial {
            trial.playing = false;
        }
        self.turn += 1;
    }

    pub fn act(&mut self, what: Speech, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        if let Speech::Try(trial) = what {
            self.quiet(cx);
            self.trial = trial.map(|t| *t);
            return;
        }
        let Some(trial) = &mut self.trial else { return };
        match what {
            Speech::Try(_) => {}
            Speech::Text(Typed(text)) => trial.text = text.chars().take(5000).collect(),
            Speech::Voice(voice, keep) => {
                trial.voice = voice.clone();
                if keep && let Speech::Set(change) = change(json!({ "speakVoice": voice })) {
                    ask(Ask::Speech(Spoken::Set(self.turn)), change, out);
                }
            }
            Speech::Say if !trial.busy && !trial.text.trim().is_empty() => {
                self.quiet(cx);
                let Some(trial) = &mut self.trial else { return };
                (trial.busy, trial.trouble) = (true, None);
                let command = ChatCommand::LocalSpeak {
                    id: trial.id.clone(),
                    text: trial.text.clone(),
                    voice: trial.voice.clone(),
                };
                ask(Ask::Speech(Spoken::Sound(self.turn)), command, out);
            }
            Speech::Hear if trial.playing => self.quiet(cx),
            Speech::Hear => self.play(cx),
            Speech::Played(turn, how) if turn == self.turn => {
                trial.playing = false;
                trial.trouble = how.err().map(Trouble::Said);
            }
            Speech::Record if trial.busy => {}
            Speech::Record => match self.recording.take() {
                Some(said) => {
                    // The recording is taken, so `quiet` doesn't know the microphone is on.
                    cx.stop(KEY);
                    self.quiet(cx);
                    self.send(said, cx);
                }
                None if self.opening => self.quiet(cx),
                None => {
                    self.quiet(cx);
                    self.opening = true;
                    if let Some(trial) = &mut self.trial {
                        trial.trouble = None;
                    }
                    let turn = self.turn;
                    cx.listen(KEY, move |heard| go(Speech::Heard(turn, heard)));
                }
            },
            Speech::Heard(turn, heard) if turn == self.turn => match heard {
                Heard::Started => (self.opening, self.recording) = (false, Some(Recording::default())),
                Heard::Sound(piece) => {
                    let Some(said) = &mut self.recording else { return };
                    said.add(piece);
                    if said.seconds >= LONGEST {
                        self.act(Speech::Record, out, cx);
                    }
                }
                Heard::Refused | Heard::Failed(_) => {
                    trial.trouble = Some(match heard {
                        Heard::Failed(why) => Trouble::Microphone(why),
                        _ => Trouble::Refused,
                    });
                    (self.opening, self.recording) = (false, None);
                }
            },
            Speech::Pick if !trial.busy && self.recording.is_none() => {
                let turn = self.turn;
                let ask = FileAsk {
                    title: String::new(),
                    what: FileKind::One,
                    endings: KINDS.map(str::to_owned).to_vec(),
                    folder: None,
                };
                cx.ask_files(ask, move |paths| go(Speech::Picked(turn, paths)));
            }
            Speech::Picked(turn, paths) if turn == self.turn && !trial.busy => {
                let Some(path) = paths.into_iter().next() else { return };
                (trial.busy, trial.trouble) = (true, None);
                cx.spawn(move || go(Speech::Packed(turn, packed(&path))));
            }
            Speech::Packed(turn, audio) if turn == self.turn => match audio {
                Some(audio) => {
                    let id = trial.id.clone();
                    ask(Ask::Speech(Spoken::Text(turn)), ChatCommand::LocalTranscribe { id, audio }, out);
                }
                None => (trial.busy, trial.trouble) = (false, Some(Trouble::Unread)),
            },
            Speech::Set(change) => {
                trial.trouble = None;
                ask(Ask::Speech(Spoken::Set(self.turn)), change, out);
            }
            _ => {}
        }
    }

    fn send(&mut self, said: Recording, cx: &mut Cx<Msg>) {
        let Some(trial) = self.trial.as_mut().filter(|_| said.seconds >= SHORTEST) else {
            return;
        };
        trial.busy = true;
        let turn = self.turn;
        cx.spawn(move || go(Speech::Packed(turn, Some(STANDARD.encode(said.end().to_wav())))));
    }

    fn play(&mut self, cx: &mut Cx<Msg>) {
        let turn = self.turn;
        let Some(trial) = &mut self.trial else { return };
        let Some(sound) = trial.sound.clone() else { return };
        trial.playing = true;
        cx.play(KEY, sound, move |how| go(Speech::Played(turn, how)));
    }

    pub fn replied(&mut self, asked: Spoken, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let turn = self.turn;
        let Some(trial) = &mut self.trial else { return };
        match (asked, reply) {
            (Spoken::Set(_), reply) => {
                if let Err(why) = reply {
                    trial.trouble = Some(Trouble::Said(why));
                }
            }
            (Spoken::Voices(_), Ok(names)) => trial.voices = serde_json::from_value(names).unwrap_or_default(),
            // It spoke, so the list alone is missing.
            (Spoken::Voices(_), Err(_)) => {}
            // Another trial, or closed since; its answer is late.
            (Spoken::Sound(of) | Spoken::Text(of), _) if of != turn => {}
            (Spoken::Sound(_) | Spoken::Text(_), Err(why)) => (trial.busy, trial.trouble) = (false, Some(Trouble::Said(why))),
            (Spoken::Text(_), Ok(words)) => {
                trial.busy = false;
                trial.heard = Some(words.as_str().unwrap_or_default().to_owned());
            }
            (Spoken::Sound(_), Ok(wav)) => {
                trial.busy = false;
                let bytes = wav["$bytes"].as_str().and_then(|b| STANDARD.decode(b).ok());
                trial.sound = bytes.and_then(|b| Sound::wav(&b));
                if trial.sound.is_none() {
                    trial.trouble = Some(Trouble::Unheard);
                    return;
                }
                // The voices are the engine's to name, once it runs.
                let id = trial.id.clone();
                ask(Ask::Speech(Spoken::Voices(turn)), ChatCommand::LocalVoices { id }, out);
                self.play(cx);
            }
        }
    }
}

fn change(what: Value) -> Speech {
    let change = what.as_object().cloned().unwrap_or_default().into_iter().collect();
    Speech::Set(ChatCommand::LocalSettings { change })
}

impl Page<'_> {
    /// What **Try it** opens for this model: none when it does neither.
    pub(crate) fn speech_trial(&self, m: &LocalModel, settings: &LocalSettings) -> Option<Msg> {
        let has = |job: &str| m.jobs.iter().any(|j| j == job);
        let listens = has("listen");
        if has("chat") || !listens && !has("speak") {
            return None;
        }
        if self.on().speech.trying(&m.id) {
            return Some(go(Speech::Try(None)));
        }
        let mine = settings.speak_with.as_ref() == Some(&m.id);
        let voice = settings.extra.get("speakVoice").filter(|_| mine);
        Some(go(Speech::Try(Some(Box::new(SpeechTrial {
            id: m.id.clone(),
            listens,
            text: self.word("localModels.try.speakSample"),
            voice: voice.and_then(Value::as_str).map(str::to_owned),
            voices: Vec::new(),
            sound: None,
            playing: false,
            heard: None,
            busy: false,
            trouble: None,
        })))))
    }

    pub(crate) fn tries_speech(&self, m: &LocalModel, settings: &LocalSettings) -> Option<El<Msg>> {
        let trial = self.on().speech.trial.as_ref().filter(|t| t.id == m.id)?;
        let inside = if trial.listens {
            self.listens(trial)
        } else {
            self.speaks(trial, settings)
        };
        let (t, w) = (self.t, self.w);
        let trouble = trial.trouble.as_ref().map(|why| match why {
            Trouble::Said(why) => why.clone(),
            Trouble::Refused => self.word("localModels.try.micBlocked"),
            Trouble::Microphone(why) => w.say("composer.errors.voiceInputError", &[("error", why.into())]),
            Trouble::Unheard => w.say("chat.messageBubble.readAloudFailed", &[("error", "WAV".into())]),
            Trouble::Unread => self.word("localModels.try.listenKinds"),
        });
        let use_it = if trial.listens {
            let on = settings.listen_with.as_ref() == Some(&trial.id);
            let to = json!({ "listenWith": (!on).then_some(&trial.id) });
            self.use_for_voice(
                on,
                self.word("localModels.try.listenUse"),
                self.word("localModels.try.listenUseHint"),
                change(to),
            )
        } else {
            let on = settings.speak_with.as_ref() == Some(&trial.id);
            let to = if on {
                json!({ "speakWith": null })
            } else {
                json!({ "speakWith": trial.id, "speakVoice": trial.voice })
            };
            self.use_for_voice(
                on,
                self.word("localModels.try.speakUse"),
                self.word("localModels.try.speakUseHint"),
                change(to),
            )
        };
        Some(
            col()
                .key("try-speech")
                .align(Align::Stretch)
                .gap(12.0)
                .child(ui::divider(t))
                .children(inside)
                .maybe(trouble.map(|why| say(why).color(t.danger).role(Role::Alert)))
                .child(use_it),
        )
    }

    fn speaks(&self, trial: &SpeechTrial, settings: &LocalSettings) -> Vec<El<Msg>> {
        let name = self.word("localModels.try.speakText");
        let field = self
            .blank(&trial.text, name, String::new())
            .key("try-text")
            .px(12.0)
            .py(8.0)
            .radius(12.0)
            .multiline()
            .spelled()
            .min_h(78.0)
            .max_h(320.0)
            .on_input(|s| go(Speech::Text(Typed(s))));
        let words = self.word(if trial.busy {
            "localModels.try.speaking"
        } else {
            "localModels.try.speak"
        });
        let off = trial.busy || trial.text.trim().is_empty();
        let speak = self
            .get_button(Some(Pic::Speaker), words, go(Speech::Say), off)
            .min_h(40.0)
            .gap(8.0)
            .key("try-speak");
        let again = trial.sound.is_some().then(|| {
            let (mark, words) = if trial.playing {
                (Pic::Close, self.word("chat.messageBubble.stopReading"))
            } else {
                (Pic::Speaker, self.word("chat.messageBubble.readAloud"))
            };
            self.quiet(Some(mark), words, go(Speech::Hear), trial.busy)
                .min_h(40.0)
                .gap(8.0)
                .key("try-hear")
        });
        let mine = settings.speak_with.as_ref() == Some(&trial.id);
        let voice = (trial.voices.len() > 1 || trial.voice.is_some()).then(|| {
            let mut names = trial.voices.clone();
            names.extend(trial.voice.clone().filter(|v| !trial.voices.contains(v)));
            let on = names.iter().position(|v| Some(v) == trial.voice.as_ref()).map_or(0, |i| i + 1);
            let own = (self.word("localModels.try.voiceDefault"), go(Speech::Voice(None, mine)));
            let named = names.into_iter().map(|v| (v.clone(), go(Speech::Voice(Some(v), mine))));
            self.select(self.word("localModels.try.voice"), std::iter::once(own).chain(named).collect(), on)
                .key("try-voice")
                .radius(style::ROUND)
                .px(12.0)
                .min_h(40.0)
        });
        let row = row().wrap().gap(8.0).child(speak).maybe(again).maybe(voice);
        vec![field, row]
    }

    fn listens(&self, trial: &SpeechTrial) -> Vec<El<Msg>> {
        let mine = &self.on().speech;
        let on = mine.recording.is_some();
        let (mark, words) = if on {
            (Pic::Check, self.word("localModels.try.listenStop"))
        } else if trial.busy {
            (Pic::Mic, self.word("localModels.try.listening"))
        } else if mine.opening {
            (Pic::Mic, self.word("composer.voice.turningOn"))
        } else {
            (Pic::Mic, self.word("localModels.try.listen"))
        };
        let record = self
            .get_button(Some(mark), words, go(Speech::Record), trial.busy)
            .min_h(40.0)
            .gap(8.0)
            .key("try-record");
        let pick = self
            .quiet(
                Some(Pic::Upload),
                self.word("localModels.try.listenFile"),
                go(Speech::Pick),
                trial.busy || on || mine.opening,
            )
            .min_h(40.0)
            .gap(8.0)
            .key("try-file");
        let heard = trial.heard.as_ref().map(|words| {
            let words = if words.is_empty() {
                self.word("localModels.try.listenNothing")
            } else {
                words.clone()
            };
            let words = say(words)
                .line_height(24.0 / 14.0)
                .selectable(true)
                .role(Role::Status)
                .grow()
                .min_w(0.0);
            row().px(12.0).py(8.0).radius(12.0).fill(self.t.surface).child(words)
        });
        let buttons = row().wrap().gap(8.0).child(record).child(pick);
        std::iter::once(buttons).chain(heard).collect()
    }

    /// `UseForVoice`
    fn use_for_voice(&self, on: bool, words: String, hint: String, press: Speech) -> El<Msg> {
        let t = self.t;
        let tick = row()
            .fixed()
            .center()
            .size(16.0, 16.0)
            .radius(3.0)
            .border(1.0, if on { t.accent } else { t.muted })
            .when(on, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0)));
        let about = col()
            .grow()
            .min_w(0.0)
            .align(Align::Stretch)
            .child(say(words.clone()))
            .child(small(t, hint.clone()));
        row()
            .key("try-use")
            .align(Align::Start)
            .gap(10.0)
            .target()
            .role(Role::CheckBox)
            .label(format!("{words} {hint}"))
            .checked(on)
            .on_press(go(press))
            .child(col().fixed().pt(2.0).child(tick))
            .child(about)
    }
}

#[cfg(test)]
mod tests {
    use super::packed;

    #[test]
    fn a_file_goes_to_the_host_when_the_engine_reads_its_kind() {
        let folder = std::env::temp_dir().join(format!("ngtr-speech-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = |name: &str, size: u64| {
            let path = folder.join(name);
            std::fs::File::create(&path).unwrap().set_len(size).unwrap();
            packed(&path)
        };
        assert_eq!(file("said.FLAC", 3).as_deref(), Some("AAAA"));
        assert_eq!(file("said.m4a", 3), None);
        assert_eq!(file("long.wav", super::MOST + 1), None);
        assert_eq!(packed(&folder.join("gone.wav")), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
