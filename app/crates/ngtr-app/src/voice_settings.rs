//! Settings, Voice (`web/src/components/chat/settings-page.tsx`). The voices, the languages and the models used when none is
//! named come from the host; every setting here is one of `ChatSettings`.

use everglass::prelude::*;
use ngtr_chat::Choice;
use serde_json::json;

use crate::chats_settings::{Field, Setting, Typed};
use crate::chats_settings_view::{Page, set};
use crate::desk::Msg;
use crate::local_offer::Speech;

/// The voice used when none was chosen (`realtimeVoiceName`).
const VOICE: &str = "marin";
/// The longest name of a model.
const NAME: usize = 100;

/// What a model's name can be made of.
pub(crate) fn model_name(text: &str) -> String {
    let fine = |c: &char| c.is_ascii_alphanumeric() || "._:-".contains(*c);
    text.chars().filter(fine).take(NAME).collect()
}

impl Page<'_> {
    pub(crate) fn voice(&self) -> Vec<El<Msg>> {
        let natural = self.toggle(
            "settings.page.naturalVoice",
            "settings.page.theNaturalVoiceHere",
            "settings.page.naturalVoice",
            "naturalVoice",
        );
        let speaker = self.c.gets.speech(self.t, self.w, self.s, Speech::Speak);
        let speaker = speaker.filter(|_| self.setup().on(self.s, "naturalVoice"));
        let natural = col().align(Align::Stretch).gap(12.0).child(natural).maybe(speaker);
        let realtime = self.toggle(
            "settings.page.realtimeVoice",
            "settings.page.withAModelFrom",
            "settings.page.realtimeVoice",
            "realtimeVoice",
        );
        let mut rows = vec![natural, realtime];
        if let Some(all) = &self.setup().voice {
            if self.setup().on(self.s, "realtimeVoice") {
                rows.push(self.one_of("realtimeVoiceSVoice", "theVoiceOpenaiS", "realtimeVoiceName", VOICE, &all.voices));
                rows.push(self.model_named("realtimeModel", Field::Realtime, &all.model));
                rows.push(self.model_named("realtimeTranscribeModel", Field::Transcribe, &all.transcribe));
            }
            rows.push(self.one_of("speechLanguage", "whatYouSpeakIn", "voiceLanguage", "auto", &all.languages));
        }
        vec![self.group(None, false, rows)]
    }

    fn one_of(&self, title: &str, hint: &str, name: &'static str, first: &str, all: &[Choice]) -> El<Msg> {
        let title = self.word(&format!("settings.page.{title}"));
        let now = self.setup().value(self.s, name);
        let now = now.as_str().filter(|v| !v.is_empty()).unwrap_or(first);
        let on = all.iter().position(|c| c.id == now).unwrap_or(0);
        let choices = all.iter().map(|c| (c.name.clone(), set(Setting::Set(name, json!(c.id)))));
        let pick = self.select(title.clone(), choices.collect(), on).key(name).px(10.0);
        self.line(title, Some(self.word(&format!("settings.page.{hint}"))), row().child(pick))
    }

    fn model_named(&self, name: &'static str, field: Field, first: &str) -> El<Msg> {
        let title = self.word(&format!("settings.page.{name}"));
        let saved = self.setup().value(self.s, name);
        let value = self.setup().typed(field).or(saved.as_str()).unwrap_or_default();
        let blank = self
            .blank(value, title.clone(), first.to_owned())
            .key(name)
            .on_input(move |s| set(Setting::Type(field, Typed(s))))
            .when(!self.narrow, |f| f.w(224.0));
        let hint = self.w.say(&format!("settings.page.{name}Hint"), &[("model", first.into())]);
        self.line(title, Some(hint), blank)
    }
}
