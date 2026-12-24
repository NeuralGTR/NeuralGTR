//! Voice mode (docs/product/desktop-core.md#voice-mode): talking with the chat's model without hands. The host runs the
//! conversation with the web app's own code (`web/src/lib/workspace/voice-sound.ts`); the window is its microphone and its
//! loudspeaker, and shows how it goes (`web/src/components/chat/voice-mode.tsx`).

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Heard, Sound};
use ngtr_chat::{COMMAND, ChatCommand, Voice, VoiceStatus};
use serde_json::{Value, json};

use crate::chats_view::{Look, tiny};
use crate::desk::{Desk, Msg, Out, Tag};
use crate::style::{self, Pic, pic};

/// What the sound has in the window; every window has its own.
const MIC: &str = "voice-mic";
const REPLY: &str = "voice-reply";
/// Moments a second, as models that transcribe want it.
const RATE: u32 = 16_000;
/// Seconds of sound that go to the host at a time.
const PIECE: f64 = 0.1;

#[derive(Clone)]
pub enum Do {
    Start,
    End,
    /// The circle: stops the reply, and it listens again.
    Interrupt,
    /// From the microphone, for this conversation.
    Heard(u32, Heard),
    /// A piece of the reply was heard to its end, or couldn't be played.
    Played(u32, u64, Result<(), String>),
}

#[derive(Default)]
pub(crate) struct Talk {
    /// The user started it and hasn't ended it. Nothing else turns the microphone on.
    wanted: bool,
    /// Which conversation this is: what comes for an earlier one is late.
    tries: u32,
    /// The microphone has said that it is on.
    on: bool,
    /// What was heard and hasn't gone to the host yet.
    waiting: Vec<Sound>,
    loud: f32,
    /// How many pieces of the reply are still to be heard.
    playing: usize,
}

/// 16 bits a moment, the lower byte first.
fn plain(sound: &Sound) -> String {
    let all = sound.samples().iter();
    let bytes: Vec<u8> = all
        .flat_map(|s| ((s * 32768.0).round().clamp(-32768.0, 32767.0) as i16).to_le_bytes())
        .collect();
    STANDARD.encode(bytes)
}

/// About three lines of it: a minute of talk would push **End voice mode** off the screen.
fn short(words: &str) -> String {
    match words.char_indices().nth(200) {
        Some((at, _)) => format!("{}…", words[..at].trim_end()),
        None => words.to_owned(),
    }
}

impl Desk {
    fn tell_voice(&self, command: &ChatCommand) {
        self.out(Out::Call(Tag::Voice, COMMAND, Some(json!(command))));
    }

    /// Sound stops here at once, whatever the host is doing.
    pub(crate) fn silence(&mut self, cx: &mut Cx<Msg>) {
        let mine = &mut self.chats.talk;
        if mine.wanted {
            *mine = Talk {
                tries: mine.tries,
                ..Talk::default()
            };
            cx.stop(MIC);
            cx.stop(REPLY);
        }
    }

    fn end_voice(&mut self, cx: &mut Cx<Msg>) {
        self.silence(cx);
        self.tell_voice(&ChatCommand::VoiceEnd);
    }

    pub(crate) fn voice(&mut self, what: Do, cx: &mut Cx<Msg>) {
        match what {
            Do::Start => {
                if self.chats.talk.wanted {
                    return;
                }
                // One microphone and one voice at a time.
                self.hush(cx);
                self.dictate(crate::dictation::Do::Cancel, cx);
                let mine = &mut self.chats.talk;
                (mine.wanted, mine.tries) = (true, mine.tries + 1);
                self.tell_voice(&ChatCommand::VoiceStart);
            }
            Do::End => self.end_voice(cx),
            Do::Interrupt => self.tell_voice(&ChatCommand::VoiceInterrupt),
            Do::Heard(of, heard) if self.chats.talk.wanted && of == self.chats.talk.tries => self.voice_heard(heard, cx),
            Do::Played(of, n, how) if self.chats.talk.wanted && of == self.chats.talk.tries => {
                let mine = &mut self.chats.talk;
                mine.playing = mine.playing.saturating_sub(1);
                self.tell_voice(&ChatCommand::VoicePlayed { n, error: how.err() });
            }
            Do::Heard(..) | Do::Played(..) => {}
        }
    }

    fn voice_heard(&mut self, heard: Heard, cx: &mut Cx<Msg>) {
        // Nobody sees that it listens.
        if self.life.away() || !self.chats.shown() {
            return self.end_voice(cx);
        }
        let mine = &mut self.chats.talk;
        let wrong = |refused, error| ChatCommand::VoiceMic {
            refused: Some(refused),
            error: Some(error),
        };
        match heard {
            Heard::Started => {
                mine.on = true;
                self.tell_voice(&ChatCommand::VoiceMic {
                    refused: None,
                    error: None,
                });
            }
            Heard::Sound(piece) => {
                mine.loud = piece.loudness();
                // The microphone hears the reply too: that isn't the user.
                if mine.playing > 0 {
                    return mine.waiting.clear();
                }
                mine.waiting.push(piece);
                if mine.waiting.iter().map(Sound::seconds).sum::<f64>() >= PIECE - 0.001 {
                    let audio = plain(&Sound::join(&std::mem::take(&mut mine.waiting)).mono(RATE));
                    self.tell_voice(&ChatCommand::VoiceSound { audio });
                }
            }
            Heard::Refused => self.tell_voice(&wrong(true, "Refused".into())),
            Heard::Failed(why) if !mine.on => self.tell_voice(&wrong(false, why)),
            // It went away in the middle.
            Heard::Failed(why) => {
                self.end_voice(cx);
                self.chats.trouble = Some(self.words.say("composer.errors.voiceInputError", &[("error", (&why).into())]));
            }
        }
    }

    /// The host wants something of the microphone or the loudspeaker.
    pub(crate) fn voice_told(&mut self, data: &Value, cx: &mut Cx<Msg>) {
        let mine = &mut self.chats.talk;
        if !mine.wanted {
            return;
        }
        let of = mine.tries;
        match data["do"].as_str() {
            Some("listen") => cx.listen(MIC, move |heard| Msg::Voice(Do::Heard(of, heard))),
            Some("close") => {
                cx.stop(MIC);
                (mine.on, mine.loud) = (false, 0.0);
                mine.waiting.clear();
            }
            Some("play") => {
                let Some(n) = data["n"].as_u64() else { return };
                let wav = data["wav"]["$bytes"].as_str().and_then(|b| STANDARD.decode(b).ok());
                match wav.and_then(|b| Sound::wav(&b)) {
                    Some(sound) => {
                        mine.playing += 1;
                        cx.play(REPLY, sound, move |how| Msg::Voice(Do::Played(of, n, how)));
                    }
                    None => {
                        let error = Some(self.words.say("chat.messageBubble.readAloudFailed", &[("error", "WAV".into())]));
                        self.tell_voice(&ChatCommand::VoicePlayed { n, error });
                    }
                }
            }
            Some("quiet") => {
                mine.playing = 0;
                cx.stop(REPLY);
            }
            _ => {}
        }
    }

    /// The host refused to start, so nothing of it is on the screen.
    pub(crate) fn voice_replied(&mut self, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        if let Err(why) = reply
            && self.chats.talk.wanted
        {
            self.end_voice(cx);
            self.chats.trouble = Some(why);
        }
    }
}

impl Look<'_> {
    /// The screen of it, over the chats.
    pub(crate) fn voice_mode(&self) -> Option<El<Msg>> {
        let (t, w, mine) = (self.t, self.w, &self.c.talk);
        let voice: &Voice = self.s.voice.as_deref().filter(|_| mine.wanted)?;
        let replies = matches!(voice.status, VoiceStatus::Thinking | VoiceStatus::Speaking);
        let waits = matches!(
            voice.status,
            VoiceStatus::Starting | VoiceStatus::Transcribing | VoiceStatus::Thinking
        );
        let hears = matches!(voice.status, VoiceStatus::Listening | VoiceStatus::Hearing);
        // As the web app's circle follows the loudness.
        let grown = if hears { 1.0 + (mine.loud * 12.0).min(1.0) * 0.35 } else { 1.0 };
        let side = 152.0 * grown;
        let circle = row()
            .key("voice-circle")
            .fixed()
            .center()
            .size(side, side)
            .radius(f64::from(side) / 2.0)
            .fill(t.accent)
            .color(t.on_accent)
            .child(pic(Pic::Wave, 56.0))
            .when(waits, |c| c.pulse(1.6, 0.0));
        let circle = if replies {
            circle
                .role(Role::Button)
                .label(w.t("chat.voiceMode.stopTheReply"))
                .on_press(Msg::Voice(Do::Interrupt))
        } else {
            circle
        };
        let middle = |words: String| tiny(t, words).text_center();
        let title = text(voice.title.clone())
            .font_size(18.0)
            .line_height(28.0 / 18.0)
            .weight(500.0)
            .text_center()
            .role(if voice.failed { Role::Alert } else { Role::Status });
        let tap = (voice.status == VoiceStatus::Speaking).then(|| middle(w.t("chat.voiceMode.tapTheCircleTo")));
        let heard = Some(&voice.heard).filter(|h| !h.is_empty());
        let words = col()
            .gap(8.0)
            .align(Align::Center)
            .min_h(112.0)
            .max_w(560.0)
            .child(title)
            .maybe(tap)
            .maybe(voice.note.clone().map(middle))
            .maybe(heard.map(|h| middle(format!("“{}”", short(h)))));
        let end = style::outline(t, w.t("chat.voiceMode.endVoiceMode"), Msg::Voice(Do::End))
            .key("voice-end")
            .min_h(44.0);
        let place = (!voice.failed).then(|| middle(voice.place.clone()).key("voice-place"));
        Some(
            col()
                .key("voice-mode")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .role(Role::Dialog)
                .label(w.t("chat.voiceMode.voiceMode"))
                .center()
                .gap(24.0)
                .p(24.0)
                .fill(t.background.with_alpha(0.95))
                .glass(8.0)
                .on_dismiss(Msg::Voice(Do::End))
                // The circle's own room, so nothing moves as it grows.
                .child(row().fixed().center().size(208.0, 208.0).child(circle))
                .child(words)
                .child(end)
                .maybe(place),
        )
    }
}
