//! Voice mode (docs/product/desktop-core.md#voice-mode): talking with the chat's model without hands. The host runs the
//! conversation with the web app's own code (`web/src/lib/workspace/voice-sound.ts`); the window is its microphone and its
//! loudspeaker, and shows how it goes (`web/src/components/chat/voice-mode.tsx`).

use std::collections::VecDeque;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use everglass::{Heard, Sound};
use ngtr_chat::{COMMAND, ChatCommand, Voice, VoiceStatus};
use serde_json::{Value, json};

use crate::chats_view::{Look, say, tiny};
use crate::desk::{Desk, Msg, Out, Tag};
use crate::local_offer::Speech;
use crate::style::{self, Pic, hover, pic};

/// What the sound has in the window; every window has its own.
const MIC: &str = "voice-mic";
const REPLY: &str = "voice-reply";
/// Moments a second, as models that transcribe want it.
const RATE: u32 = 16_000;
/// Seconds of sound that go to the host at a time.
const PIECE: f64 = 0.1;
/// Seconds of the reply whose loudness the circle shows.
const MOMENT: f64 = 0.03;
/// How much larger the circle gets at its loudest.
const GROWS: f32 = 0.35;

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
    /// The pieces of the reply, in the order they are heard in.
    playing: VecDeque<Piece>,
}

/// A piece of the reply that plays, or will.
struct Piece {
    sound: Sound,
    /// When it began, or came, on the window's clock.
    since: f64,
}

impl Talk {
    /// How loud the reply is just now.
    fn speaks(&self, now: f64) -> f32 {
        let Some(piece) = self.playing.front() else { return 0.0 };
        let (sound, wide) = (&piece.sound, usize::from(piece.sound.channels()));
        let at = |seconds: f64| ((seconds.max(0.0) * f64::from(sound.rate())) as usize * wide).min(sound.samples().len());
        let past = now - piece.since;
        let part = &sound.samples()[at(past)..at(past + MOMENT)];
        Sound::new(sound.rate(), sound.channels(), part).loudness()
    }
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
                let playing = &mut self.chats.talk.playing;
                playing.pop_front();
                if let Some(next) = playing.front_mut() {
                    next.since = cx.now();
                }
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
                mine.loud = piece.loudness().max(mine.speaks(cx.now()));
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
            // Without its own replies in it, so the user can talk over them.
            Some("listen") => cx.converse(MIC, move |heard| Msg::Voice(Do::Heard(of, heard))),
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
                        mine.playing.push_back(Piece {
                            sound: sound.clone(),
                            since: cx.now(),
                        });
                        cx.play(REPLY, sound, move |how| Msg::Voice(Do::Played(of, n, how)));
                    }
                    None => {
                        let error = Some(self.words.say("chat.messageBubble.readAloudFailed", &[("error", "WAV".into())]));
                        self.tell_voice(&ChatCommand::VoicePlayed { n, error });
                    }
                }
            }
            Some("quiet") => {
                mine.playing.clear();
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
    pub(crate) fn voice_mode(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w, mine) = (self.t, self.w, &self.c.talk);
        let voice: &Voice = self.s.voice.as_deref().filter(|_| mine.wanted)?;
        let replies = matches!(voice.status, VoiceStatus::Thinking | VoiceStatus::Speaking);
        let waits = matches!(
            voice.status,
            VoiceStatus::Starting | VoiceStatus::Transcribing | VoiceStatus::Thinking
        );
        let live = matches!(voice.status, VoiceStatus::Listening | VoiceStatus::Hearing | VoiceStatus::Speaking);
        // As the web app's circle follows the loudness, of the user and of the reply.
        let grown = if live { 1.0 + (mine.loud * 12.0).min(1.0) * GROWS } else { 1.0 };
        let least = if env.class() == SizeClass::Compact { 144.0 } else { 160.0 };
        let side = least * grown;
        let circle = row()
            .key("voice-circle")
            .fixed()
            .center()
            .size(side, side)
            .radius(f64::from(side) / 2.0)
            .fill(t.accent)
            .color(t.on_accent)
            .child(pic(Pic::Wave, 56.0 * grown))
            .when(waits, |c| c.pulse(2.0, 0.0));
        let circle = if replies {
            circle
                .role(Role::Button)
                .label(w.t("chat.voiceMode.stopTheReply"))
                .on_press(Msg::Voice(Do::Interrupt))
        } else {
            circle
        };
        // A pale ring lies around it, 14 pixels wide.
        let around = side + 28.0 * grown;
        let circle = row()
            .fixed()
            .center()
            .size(around, around)
            .radius(f64::from(around) / 2.0)
            .fill(style::soft(t).0)
            .child(circle);
        // Room for it at its largest, of which only the smallest counts: nothing moves as it grows.
        let (small, large) = (least + 28.0, (least + 28.0) * (1.0 + GROWS));
        let aside = (small - large) / 2.0;
        let room = row()
            .fixed()
            .center()
            .size(large, large)
            .margin(aside, aside, aside, aside)
            .child(circle);
        let middle = |words: String| say(words).color(t.muted).text_center();
        let title = text(voice.title.clone())
            .font_size(18.0)
            .line_height(28.0 / 18.0)
            .weight(500.0)
            .text_center()
            .role(if voice.failed { Role::Alert } else { Role::Status });
        let cut_in = if voice.talk_over {
            "chat.voiceMode.talkOrTapThe"
        } else {
            "chat.voiceMode.tapTheCircleTo"
        };
        let tap = (voice.status == VoiceStatus::Speaking).then(|| middle(w.t(cut_in)));
        let heard = Some(&voice.heard).filter(|h| !h.is_empty());
        let words = col()
            .gap(8.0)
            .align(Align::Center)
            .min_h(96.0)
            .max_w(576.0)
            .child(title)
            .maybe(tap)
            .maybe(voice.note.clone().map(|n| middle(n).max_w(384.0)))
            .maybe(heard.map(|h| middle(format!("“{}”", short(h)))));
        // What was missing for it to start, or to be heard, in the host's words.
        let lacks = [
            ("composer.errors.noTranscriber", Speech::Listen),
            ("desktop.host.noVoice", Speech::Speak),
        ];
        let lacks = lacks.into_iter().find(|(why, _)| voice.failed && voice.title == w.t(why));
        let offer = lacks.and_then(|(_, job)| self.c.gets.speech(t, w, self.s, job));
        let end = row()
            .key("voice-end")
            .fixed()
            .gap(8.0)
            .px(20.0)
            .min_h(44.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(w.t("chat.voiceMode.endVoiceMode"))
            .on_press(Msg::Voice(Do::End))
            .child(pic(Pic::Close, 16.0))
            .child(say(w.t("chat.voiceMode.endVoiceMode")));
        let place = (!voice.failed).then(|| {
            row()
                .absolute(None, Some(24.0), Some(24.0), Some(24.0))
                .center()
                .child(tiny(t, voice.place.clone()).key("voice-place").text_center())
        });
        Some(
            col()
                .key("voice-mode")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .role(Role::Dialog)
                .label(w.t("chat.voiceMode.voiceMode"))
                .center()
                .gap(18.0)
                .px(24.0)
                // The ring above takes no part in what is in the middle.
                .pb(38.0)
                .fill(t.background.with_alpha(0.95))
                .glass(16.0)
                .on_dismiss(Msg::Voice(Do::End))
                .child(room)
                .child(col().align(Align::Center).gap(32.0).child(words).maybe(offer).child(end))
                .maybe(place),
        )
    }
}
