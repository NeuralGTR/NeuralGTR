//! Settings, Models, On this computer, Local Anywhere (`web/src/components/chat/anywhere-settings.tsx`, `anywhere-guests.tsx`):
//! the user's other devices, and people they invite, chat with this computer's models. The host keeps and enforces every
//! setting here.

use everglass::prelude::*;
use ngtr_chat::{Anywhere, ChatCommand, Guest, Invite, ModelsTrust, OwnDevice};
use serde_json::{Value, json};

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::{For, Join, JoinAsk, call, go as join, read, tell};
use crate::local_models_view::small;
use crate::style::{self, Pic};
use crate::view::round;

#[derive(Debug, Clone)]
pub enum Reach {
    Set(&'static str, Value),
    Relay(String),
    Name(String),
    PerDay(String),
    Days(u32),
    /// A guest's requests a day, as they are typed.
    Limit(String, String),
    /// Done typing.
    Keep,
    Remove(String),
    /// Asks first whether to stop sharing with this one.
    Sure(Option<(String, String)>),
}

#[derive(Default)]
pub(crate) struct Sharing {
    all: Option<Anywhere>,
    relay: Option<String>,
    name: String,
    per_day: Option<String>,
    days: Option<u32>,
    limit: Option<(String, String)>,
    sure: Option<(String, String)>,
    error: Option<String>,
}

fn go(what: Reach) -> Msg {
    join(Join::Reach(what))
}

fn digits(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).take(6).collect()
}

impl Sharing {
    pub fn keep_typed(&mut self, out: &dyn Fn(Out)) {
        if let Some((id, text)) = self.limit.take() {
            let to: u32 = text.parse().unwrap_or(0);
            let was = self.all.iter().flat_map(|a| &a.guests).find(|g| g.id == id);
            if was.is_some_and(|g| g.per_day != to) {
                call(JoinAsk::Reach, "phone:set", json!({ "id": id, "guest": { "perDay": to } }), out);
            }
        }
    }

    pub fn act(&mut self, what: Reach, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let same = matches!((&what, &self.limit), (Reach::Limit(id, _), Some((was, _))) if id == was);
        if !same {
            self.keep_typed(out);
        }
        match what {
            Reach::Set(name, value) => {
                self.error = None;
                call(JoinAsk::Reach, "anywhere:set", json!({ name: value }), out);
            }
            Reach::Relay(text) => self.relay = Some(text),
            Reach::Name(text) => self.name = text.chars().take(60).collect(),
            Reach::PerDay(text) => self.per_day = Some(digits(&text)),
            Reach::Days(days) => self.days = Some(days),
            Reach::Limit(id, text) => self.limit = Some((id, digits(&text))),
            Reach::Keep => {}
            Reach::Remove(id) => {
                self.sure = None;
                call(JoinAsk::Reach, "phone:remove", json!({ "id": id }), out);
            }
            Reach::Sure(who) => {
                self.sure = who;
                if self.sure.is_some() {
                    cx.focus("sure");
                }
            }
        }
    }

    pub fn replied(&mut self, asked: &JoinAsk, reply: Result<Value, String>, out: &dyn Fn(Out)) {
        if *asked == JoinAsk::Reach {
            self.error = reply.err();
            return tell(JoinAsk::Anywhere, ChatCommand::Anywhere, out);
        }
        match read(reply) {
            Ok(all) => self.all = Some(all),
            Err(error) => self.error = Some(error),
        }
    }
}

impl Page<'_> {
    fn reach(&self, key: &str) -> String {
        self.word(&format!("anywhere.share.{key}"))
    }
    fn guest_word(&self, key: &str) -> String {
        self.word(&format!("anywhere.guests.{key}"))
    }
    fn about_guest(&self, key: &str, name: &str) -> String {
        self.w.say(&format!("anywhere.guests.{key}"), &[("name", name.into())])
    }

    pub(crate) fn guest_question(&self) -> Option<El<Msg>> {
        let (id, name) = self.joins().sharing.sure.as_ref()?;
        let (words, yes) = (self.about_guest("confirmRemove", name), self.phone_remove());
        Some(self.question(words, yes, go(Reach::Remove(id.clone())), go(Reach::Sure(None))))
    }
    fn phone_remove(&self) -> String {
        self.word("settings.phones.remove")
    }

    /// `ready`: there is a model to share.
    pub(crate) fn anywhere(&self, ready: bool) -> Option<El<Msg>> {
        let (t, now) = (self.t, &self.joins().sharing);
        let error = |e: &String| say(e.clone()).color(t.danger).role(Role::Alert);
        let Some(all) = &now.all else {
            return now.error.as_ref().map(error);
        };
        let turn = |name: &'static str, on: bool, words: &str, hint: &str| {
            let words = self.reach(words);
            let switch = self.switch(on, words.clone(), go(Reach::Set(name, json!(!on))));
            self.line(words, Some(self.reach(hint)), switch.key(format!("anywhere-{name}")))
        };
        let mut rows = vec![turn("on", all.on, "title", "hint")];
        if all.on {
            let relay = now.relay.as_deref().unwrap_or(&all.relay);
            let field = self
                .blank(relay, self.reach("relay"), String::new())
                .key("anywhere-relay")
                .on_input(|s| go(Reach::Relay(s)));
            let relay = relay.trim().to_owned();
            let can = !relay.is_empty() && all.keychain;
            let connect = self
                .press(self.reach("connect"), join(Join::Pair(For::Own(relay.clone()))))
                .key("anywhere-connect");
            let connect = style::off(connect, !can, 0.5);
            let inside = col()
                .align(Align::Stretch)
                .gap(12.0)
                .child(field)
                .child(row().child(connect))
                .maybe((!ready).then(|| small(t, self.reach("noModels"))))
                .maybe((!all.keychain).then(|| small(t, self.reach("keychain"))));
            rows.push(self.tall(self.reach("relay"), Some(self.reach("relayHint")), inside));
            if !all.devices.is_empty() {
                let list = self.divided(all.devices.iter().map(|d| self.own_device(d)).collect());
                rows.push(self.tall(self.reach("devices"), None, list));
            }
            rows.push(self.guests(all, relay, can && ready));
            let account = if all.account { "on" } else { "none" };
            let hint = self.w.say("anywhere.share.trustHint", &[("account", account.into())]);
            let pick = if all.account {
                let choices = [("trustAsk", "ask"), ("trustAllow", "allow")];
                let choices = choices.map(|(words, to)| (self.reach(words), go(Reach::Set("trust", json!(to)))));
                let on = usize::from(all.trust == ModelsTrust::Allow);
                self.select(self.reach("trust"), choices.into(), on)
                    .key("anywhere-trust")
                    .min_h(42.0)
            } else {
                row()
            };
            rows.push(self.line(self.reach("trust"), Some(hint), row().child(pick)));
            rows.push(turn("awake", all.awake, "awake", "awakeHint"));
        }
        let card = self.group(None, false, rows);
        Some(match &now.error {
            Some(e) => col().align(Align::Stretch).gap(8.0).child(card).child(error(e)),
            None => card,
        })
    }

    /// Lines with a rule between them.
    fn divided(&self, lines: Vec<El<Msg>>) -> El<Msg> {
        let rule = |i: usize| (i > 0).then(|| ui::divider(self.t));
        let lines = lines.into_iter().enumerate();
        col()
            .align(Align::Stretch)
            .children(lines.map(|(i, l)| col().align(Align::Stretch).maybe(rule(i)).child(l)))
    }

    fn take_back(&self, id: &str, name: String, press: Msg) -> El<Msg> {
        round(self.t, Pic::Trash, 15.0, name, press)
            .key(format!("remove-{id}"))
            .size(36.0, 36.0)
            .fixed()
    }

    fn own_device(&self, d: &OwnDevice) -> El<Msg> {
        let name = self.w.say("anywhere.share.remove", &[("name", (&d.name).into())]);
        row()
            .gap(12.0)
            .min_h(44.0)
            .child(row().grow().min_w(0.0).child(say(d.name.clone()).truncate()))
            .child(small(self.t, d.since.clone()).fixed())
            .child(self.take_back(&d.id, name, go(Reach::Remove(d.id.clone()))))
    }

    fn guest(&self, g: &Guest) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().sharing);
        let line = small(t, g.line.clone());
        let line = if g.ended { line.color(t.danger) } else { line };
        let who = col()
            .align(Align::Stretch)
            .grow()
            .min_w(0.0)
            .child(say(g.name.clone()).truncate())
            .child(line);
        let saved = g.per_day.to_string();
        let typed = now.limit.as_ref().filter(|l| l.0 == g.id).map_or(&saved, |l| &l.1);
        let id = g.id.clone();
        let limit = self
            .blank(typed, self.about_guest("limitLabel", &g.name), String::new())
            .key(format!("limit-{}", g.id))
            .w(96.0)
            .fixed()
            .on_input(move |s| go(Reach::Limit(id.clone(), s)))
            .on_submit(go(Reach::Keep));
        let sure = go(Reach::Sure(Some((g.id.clone(), g.name.clone()))));
        row()
            .gap(12.0)
            .min_h(44.0)
            .py(8.0)
            .child(who)
            .child(limit)
            .child(self.take_back(&g.id, self.about_guest("remove", &g.name), sure))
    }

    fn guests(&self, all: &Anywhere, relay: String, ready: bool) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().sharing);
        let list = if all.guests.is_empty() {
            small(t, self.guest_word("none"))
        } else {
            self.divided(all.guests.iter().map(|g| self.guest(g)).collect())
        };
        let first = all.per_day.to_string();
        let per_day = now.per_day.as_ref().unwrap_or(&first);
        let days = now.days.unwrap_or(7);
        let label = now.name.trim().to_owned();
        let can = ready && !label.is_empty();
        let invite = Invite {
            label,
            per_day: per_day.parse().unwrap_or(0),
            days,
        };
        let press = join(Join::Pair(For::Guest(relay, invite)));
        let named = |key: &str, field: El<Msg>| {
            col()
                .align(Align::Stretch)
                .gap(4.0)
                .child(small(t, self.guest_word(key)))
                .child(field)
        };
        let name = self
            .blank(&now.name, self.guest_word("name"), self.guest_word("namePlaceholder"))
            .key("guest-name")
            .color(t.muted)
            .on_input(|s| go(Reach::Name(s)))
            .when(can, |f| f.on_submit(press.clone()));
        let per_day = self
            .blank(per_day, self.guest_word("perDay"), String::new())
            .key("guest-per-day")
            .color(t.muted)
            .on_input(|s| go(Reach::PerDay(s)));
        let choices = all.lengths.iter().map(|&d| {
            let words = self.w.say("anywhere.guests.lengthOption", &[("days", (d as usize).into())]);
            (words, go(Reach::Days(d)))
        });
        let on = all.lengths.iter().position(|&d| d == days).unwrap_or(0);
        let length = self
            .select(self.guest_word("length"), choices.collect(), on)
            .key("guest-days")
            .min_h(42.0);
        let both = grid(2)
            .gap(8.0)
            .child(named("perDay", per_day).min_w(0.0))
            .child(named("length", length).min_w(0.0));
        let invite = self.press(self.guest_word("invite"), press).key("invite-guest").fill(t.background);
        let form = col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .radius(12.0)
            .fill(t.surface)
            .child(named("name", name))
            .child(both)
            .child(small(t, self.guest_word("perDayHint")).line_height(20.0 / 12.0))
            .child(row().child(style::off(invite, !can, 0.5)));
        let inside = col().align(Align::Stretch).gap(12.0).child(list).child(form);
        self.tall(self.guest_word("title"), Some(self.guest_word("hint")), inside)
    }
}
