//! Reading a reply aloud (docs/product/desktop-core.md#reading-aloud). The host cuts it into sentences and gives each as a
//! sound, in the voice of a model picked to speak or the computer's own; the window plays them, one ahead of what is heard.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::Sound;
use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand};
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};

/// What the sound has in the window; every window has its own.
const KEY: &str = "aloud";

#[derive(Debug, Clone)]
pub enum Do {
    /// The button under a reply, by its message and with its words: reads it, or stops.
    Toggle(String, String),
    /// A piece was heard to its end, or couldn't be played.
    Played(u32, Result<(), String>),
}

/// What the host was asked, for this reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asked {
    Pieces(u32),
    Sound(u32),
}

#[derive(Default)]
pub(crate) struct Aloud {
    /// Which reading this is: what comes for an earlier one is late.
    tries: u32,
    now: Option<Reading>,
}

struct Reading {
    chat: String,
    message: String,
    /// Those still to be made into sound.
    left: std::collections::VecDeque<String>,
    asked: bool,
    /// Those given to the loudspeaker and not over yet.
    playing: usize,
}

impl Aloud {
    /// The message being read.
    pub fn of(&self) -> Option<&str> {
        self.now.as_ref().map(|r| r.message.as_str())
    }
}

impl Desk {
    fn ask_aloud(&self, asked: Asked, command: &ChatCommand) {
        self.out(Out::Call(Tag::Aloud(asked), COMMAND, Some(json!(command))));
    }

    pub(crate) fn hush(&mut self, cx: &mut Cx<Msg>) {
        if self.chats.aloud.now.take().is_some() {
            cx.stop(KEY);
        }
    }

    /// Its button went out of reach with its chat.
    pub(crate) fn hush_unseen(&mut self, cx: &mut Cx<Msg>) {
        let seen = |r: &Reading| self.chats.shown() && self.chats.here() == r.chat;
        if !self.chats.aloud.now.as_ref().is_none_or(seen) {
            self.hush(cx);
        }
    }

    pub(crate) fn aloud(&mut self, what: Do, cx: &mut Cx<Msg>) {
        match what {
            Do::Toggle(message, text) => {
                let same = self.chats.aloud.of() == Some(&message);
                self.hush(cx);
                // The microphone would hear it.
                if same || self.chats.dictation.on() {
                    return;
                }
                let chat = self.chats.here();
                let mine = &mut self.chats.aloud;
                mine.tries += 1;
                mine.now = Some(Reading {
                    chat,
                    message,
                    left: std::collections::VecDeque::new(),
                    asked: true,
                    playing: 0,
                });
                let asked = Asked::Pieces(mine.tries);
                self.ask_aloud(asked, &ChatCommand::VoiceSentences { text });
            }
            Do::Played(of, how) if of == self.chats.aloud.tries => match how {
                Ok(()) => {
                    if let Some(r) = &mut self.chats.aloud.now {
                        r.playing = r.playing.saturating_sub(1);
                    }
                    self.read_on();
                }
                Err(why) => self.unheard(&why, cx),
            },
            Do::Played(..) => {}
        }
    }

    fn aloud_failed(&mut self, why: String, cx: &mut Cx<Msg>) {
        self.hush(cx);
        self.chats.trouble = Some(why);
    }

    fn unheard(&mut self, why: &str, cx: &mut Cx<Msg>) {
        let why = self.words.say("chat.messageBubble.readAloudFailed", &[("error", why.into())]);
        self.aloud_failed(why, cx);
    }

    /// Has the next piece made while the one before it is heard, so there is no gap.
    fn read_on(&mut self) {
        let mine = &mut self.chats.aloud;
        let Some(r) = &mut mine.now else { return };
        if r.asked || r.playing > 1 {
            return;
        }
        if let Some(text) = r.left.pop_front() {
            r.asked = true;
            let asked = Asked::Sound(mine.tries);
            self.ask_aloud(asked, &ChatCommand::VoiceSpeak { text, language: None });
        } else if r.playing == 0 {
            mine.now = None;
        }
    }

    pub(crate) fn aloud_replied(&mut self, asked: Asked, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let (Asked::Pieces(of) | Asked::Sound(of)) = asked;
        let mine = &mut self.chats.aloud;
        let Some(r) = mine.now.as_mut().filter(|_| of == mine.tries) else {
            return;
        };
        r.asked = false;
        match (asked, reply) {
            (_, Err(why)) => return self.aloud_failed(why, cx),
            (Asked::Pieces(_), Ok(pieces)) => r.left = serde_json::from_value(pieces).unwrap_or_default(),
            (Asked::Sound(_), Ok(wav)) => {
                let bytes = wav["$bytes"].as_str().and_then(|b| STANDARD.decode(b).ok());
                let Some(sound) = bytes.and_then(|b| Sound::wav(&b)) else {
                    return self.unheard("WAV", cx);
                };
                r.playing += 1;
                cx.play(KEY, sound, move |how| Msg::Aloud(Do::Played(of, how)));
            }
        }
        self.read_on();
    }
}
