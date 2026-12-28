//! Dictation (docs/product/desktop-core.md#dictation): what is said into the microphone becomes words in the message field, in
//! chats and in Code. The window only records; the host makes the words, with a model or a Whisper server on this computer.
//! The microphone is asked for when the user presses its button, and is off as soon as the field it is for is out of sight.

use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Heard, Sound};
use ngtr_chat::{COMMAND, ChatCommand, ChatState};
use serde_json::{Value, json};

use crate::chats_view::tiny;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::local_offer::{Offers, Speech};
use crate::style::{self, Pic, hover};
use crate::view::round;
use crate::words::Words;

/// What the sound has in the window; every window has its own.
const KEY: &str = "dictation";
/// Seconds after which it ends by itself: what one message to the host can hold (`MAX_AUDIO` in voice-commands.ts).
pub(crate) const LONGEST: f64 = 600.0;
/// A press by mistake, not speech.
pub(crate) const SHORTEST: f64 = 0.3;
/// Moments a second, as models that transcribe want it.
const RATE: u32 = 16_000;

/// A message field: a chat's, by where its draft is, or a session's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Field {
    Chat(String),
    Session(Arc<str>),
}

#[derive(Clone)]
pub enum Do {
    /// The microphone's button: starts, or ends what is said and has it written.
    Toggle,
    Cancel,
    /// From the microphone, for this try.
    Heard(u32, Heard),
    /// The recording as the host takes it.
    Packed(u32, String),
    /// The reason it didn't work was read.
    Read,
}

/// What the host was asked, for this try.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asked {
    Ready(u32),
    Written(u32),
}

#[derive(Default)]
enum Now {
    #[default]
    Quiet,
    /// The host looks whether there is something that writes.
    Asking,
    /// The system may be asking the user.
    Opening,
    Listening(Recording),
    Writing,
}

/// What was said so far. It is made smaller a second at a time, so ten minutes of it stay small.
#[derive(Default)]
pub(crate) struct Recording {
    whole: Vec<Sound>,
    last: Vec<Sound>,
    pub seconds: f64,
    loud: f32,
}

impl Recording {
    pub fn add(&mut self, piece: Sound) {
        self.loud = piece.loudness();
        self.seconds += piece.seconds();
        self.last.push(piece);
        if self.last.iter().map(Sound::seconds).sum::<f64>() >= 1.0 {
            self.shrink();
        }
    }

    fn shrink(&mut self) {
        if !self.last.is_empty() {
            self.whole.push(Sound::join(&self.last).mono(RATE));
            self.last.clear();
        }
    }

    pub fn end(mut self) -> Sound {
        self.shrink();
        Sound::join(&self.whole)
    }
}

#[derive(Default)]
pub(crate) struct Dictation {
    now: Now,
    /// Which try this is: what comes for an earlier one is late.
    tries: u32,
    of: Option<Field>,
    trouble: Option<String>,
}

impl Dictation {
    fn is_for(&self, field: &Field) -> bool {
        self.of.as_ref() == Some(field)
    }

    /// The microphone is on, or about to be.
    pub fn on(&self) -> bool {
        matches!(self.now, Now::Asking | Now::Opening | Now::Listening(_))
    }

    /// Words for this field are still to come, so its message can't go yet.
    pub fn holds(&self, field: &Field) -> bool {
        self.is_for(field) && !matches!(self.now, Now::Quiet)
    }

    fn fail(&mut self, why: String) {
        (self.now, self.trouble) = (Now::Quiet, Some(why));
    }

    fn end(&mut self) {
        (self.now, self.of, self.trouble) = (Now::Quiet, None, None);
    }

    /// The microphone's button, in a message field's row.
    pub fn button(&self, t: &Theme, w: &Words, field: &Field, size: f32) -> El<Msg> {
        let here = self.is_for(field);
        let on = here && matches!(self.now, Now::Listening(_));
        // Another field's words are being written, or this one's are.
        let busy = !on && !matches!(self.now, Now::Quiet);
        let name = w.t(if on { "composer.voice.stop" } else { "composer.voice.input" });
        // A model or a Whisper server, both on this computer.
        let tip = if on {
            name.clone()
        } else {
            w.say("composer.voice.inputTitle", &[("engine", "device".into())])
        };
        let mark = if on { Pic::Check } else { Pic::Mic };
        let button = round(t, mark, 18.0, name, Msg::Dictate(Do::Toggle))
            .key("dictate")
            .size(size, size)
            .tooltip(tip)
            .checked(on)
            .when(on, |b| {
                b.fill(t.accent).hover_fill(t.accent).color(t.on_accent).hover_color(t.on_accent)
            });
        style::off(button, busy, 0.4)
    }

    /// How it goes, over that row: that it listens and for how long, where the recording goes, and what went wrong.
    /// Without a model that writes it down, it offers one.
    pub fn line(&self, t: &Theme, w: &Words, field: &Field, s: Option<&ChatState>, gets: &Offers) -> Option<El<Msg>> {
        if !self.is_for(field) {
            return None;
        }
        let row = |role| row().key("dictation").role(role).gap(8.0).px(8.0).py(4.0).align(Align::Center);
        let close = |name: &str, press| round(t, Pic::Close, 14.0, w.t(name), Msg::Dictate(press)).size(36.0, 36.0);
        if let Some(why) = &self.trouble {
            let read = close("chat.chatApp.dismiss", Do::Read).key("dictate-read");
            // In the host's words for it, which are this catalog's too.
            let none = *why == w.t("composer.errors.noTranscriber");
            if none && s.and_then(|s| s.local.as_ref()).is_some_and(|l| Speech::Listen.picked(l).is_some()) {
                let words = tiny(t, w.t("composer.voice.ready")).color(t.text).grow().min_w(0.0);
                return Some(row(Role::Status).child(words).child(read));
            }
            let words = tiny(t, why.clone()).color(t.danger).grow().min_w(0.0);
            let line = row(Role::Alert).child(words).child(read);
            let offer = s.filter(|_| none).and_then(|s| gets.speech(t, w, s, Speech::Listen));
            return Some(match offer {
                Some(offer) => col().align(Align::Stretch).child(line).child(offer.px(8.0).pb(8.0)),
                None => line,
            });
        }
        let cancel = close("composer.voice.cancel", Do::Cancel).key("dictate-cancel");
        Some(match &self.now {
            Now::Quiet => return None,
            Now::Listening(r) => {
                // Speech is seldom louder than a third of what there is.
                let wide = 6.0 + 10.0 * (r.loud * 3.0).min(1.0);
                let dot = row_of(16.0).child(everglass::prelude::row().fixed().size(wide, wide).radius(8.0).fill(t.danger));
                let whole = r.seconds as u32;
                let time = tiny(t, format!("{}:{:02}", whole / 60, whole % 60)).color(t.text).fixed();
                let words = col()
                    .grow()
                    .min_w(0.0)
                    .align(Align::Stretch)
                    .child(tiny(t, w.t("composer.placeholder.listening")).color(t.text).role(Role::Status))
                    .child(tiny(t, w.t("composer.voice.staysHere")));
                row(Role::Group)
                    .radius(16.0)
                    .fill(hover(t))
                    .child(dot)
                    .child(time)
                    .child(words)
                    .child(cancel)
            }
            Now::Writing => {
                let words = w.t("composer.placeholder.transcribing");
                row(Role::Group)
                    .child(ui::spinner(t, words.clone()))
                    .child(tiny(t, words).grow().min_w(0.0).role(Role::Status))
                    .child(cancel)
            }
            Now::Asking | Now::Opening => {
                let words = w.t("composer.voice.turningOn");
                row(Role::Group)
                    .child(ui::spinner(t, words.clone()))
                    .child(tiny(t, words).grow().min_w(0.0).role(Role::Status))
                    .child(cancel)
            }
        })
    }
}

fn row_of(side: f32) -> El<Msg> {
    row().fixed().center().size(side, side)
}

/// `withSpoken` in `web/src/lib/voice/spoken-text.ts`.
fn with_spoken(text: &str, spoken: &str) -> String {
    match (text.trim().is_empty(), spoken.trim()) {
        (_, "") => text.to_owned(),
        (true, spoken) => spoken.to_owned(),
        (false, spoken) => format!("{} {spoken}", text.trim_end()),
    }
}

impl Desk {
    /// The message field on screen.
    fn field_seen(&self) -> Option<Field> {
        if self.life.away() || self.chats.setup.open.is_some() {
            return None;
        }
        if self.chats.shown() {
            return Some(self.chats.field());
        }
        self.open.clone().map(Field::Session)
    }

    fn ask_dictation(&self, asked: Asked, command: &ChatCommand) {
        self.out(Out::Call(Tag::Dictation(asked), COMMAND, Some(json!(command))));
    }

    fn quiet(&mut self, cx: &mut Cx<Msg>) {
        cx.stop(KEY);
        self.chats.dictation.end();
    }

    pub(crate) fn dictate(&mut self, what: Do, cx: &mut Cx<Msg>) {
        let seen = self.field_seen();
        let mine = &mut self.chats.dictation;
        match what {
            Do::Toggle => match std::mem::take(&mut mine.now) {
                Now::Quiet => {
                    let Some(field) = seen else { return };
                    // The microphone would hear a reply being read.
                    self.hush(cx);
                    let mine = &mut self.chats.dictation;
                    mine.tries += 1;
                    (mine.now, mine.of, mine.trouble) = (Now::Asking, Some(field), None);
                    let asked = Asked::Ready(mine.tries);
                    self.ask_dictation(asked, &ChatCommand::VoiceReady);
                }
                Now::Listening(said) => self.said(said, cx),
                now => mine.now = now,
            },
            Do::Cancel => self.quiet(cx),
            Do::Read => mine.end(),
            Do::Heard(of, heard) if of == mine.tries && matches!(mine.now, Now::Opening | Now::Listening(_)) => {
                // Nothing listens for a field that the user doesn't see.
                if mine.of != seen {
                    return self.quiet(cx);
                }
                match heard {
                    Heard::Started => mine.now = Now::Listening(Recording::default()),
                    Heard::Sound(piece) => {
                        let Now::Listening(said) = &mut mine.now else { return };
                        said.add(piece);
                        if said.seconds >= LONGEST {
                            self.dictate(Do::Toggle, cx);
                        }
                    }
                    Heard::Refused => mine.fail(self.words.t("composer.errors.micRefused")),
                    Heard::Failed(why) => {
                        let why = self.words.say("composer.errors.voiceInputError", &[("error", (&why).into())]);
                        mine.fail(why);
                    }
                }
            }
            Do::Packed(of, audio) if of == mine.tries && matches!(mine.now, Now::Writing) => {
                self.ask_dictation(Asked::Written(of), &ChatCommand::VoiceTranscribe { audio });
            }
            Do::Heard(..) | Do::Packed(..) => {}
        }
    }

    /// The user is done: the recording goes to the host, unless it is only a press.
    fn said(&mut self, said: Recording, cx: &mut Cx<Msg>) {
        cx.stop(KEY);
        if said.seconds < SHORTEST {
            return self.chats.dictation.end();
        }
        self.chats.dictation.now = Now::Writing;
        let of = self.chats.dictation.tries;
        cx.spawn(move || Msg::Dictate(Do::Packed(of, STANDARD.encode(said.end().to_wav()))));
    }

    pub(crate) fn dictation_replied(&mut self, asked: Asked, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let seen = self.field_seen();
        let mine = &mut self.chats.dictation;
        let (Asked::Ready(of) | Asked::Written(of)) = asked;
        if of != mine.tries {
            return;
        }
        match (&mine.now, asked, reply) {
            (Now::Asking | Now::Writing, _, Err(why)) => mine.fail(why),
            (Now::Asking, Asked::Ready(_), Ok(_)) if mine.of == seen => {
                mine.now = Now::Opening;
                cx.listen(KEY, move |heard| Msg::Dictate(Do::Heard(of, heard)));
            }
            (Now::Asking, Asked::Ready(_), Ok(_)) => mine.end(),
            (Now::Writing, Asked::Written(_), Ok(words)) => {
                let field = mine.of.take();
                mine.end();
                let words = words.as_str().unwrap_or_default();
                match &field {
                    Some(Field::Chat(chat)) => {
                        let draft = self.chats.drafts.entry(chat.clone()).or_default();
                        draft.text = with_spoken(&draft.text, words);
                    }
                    Some(Field::Session(id)) => {
                        let draft = self.drafts.entry(id.clone()).or_default();
                        *draft = with_spoken(draft, words);
                    }
                    None => {}
                }
                if field == seen {
                    cx.focus("message");
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::with_spoken;

    #[test]
    fn spoken_words_go_after_what_is_typed() {
        assert_eq!(with_spoken("", " Buy milk. "), "Buy milk.");
        assert_eq!(with_spoken("Today: \n", "buy milk"), "Today: buy milk");
        assert_eq!(with_spoken("Today ", " "), "Today ");
    }
}
