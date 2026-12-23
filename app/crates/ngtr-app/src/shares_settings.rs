//! Settings, Models, Shared (`web/src/components/chat/shared-models-settings.tsx`; docs/product/sharing.md#shared-models):
//! connections of the account offered to other people by an invite link, and those the user is in. The service keeps and
//! enforces everything; every change answers with how the shares are after it.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, JoinedShare, ModelShares, OwnedShare, Shareable};
use serde_json::Value;

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::{Join, JoinAsk, go as join, read, tell};
use crate::local_models_view::{small, title};
use crate::style::{self, Pic};
use crate::view::round;

/// The longest name of a share.
const NAME: usize = 60;

/// What is asked about before it is done, with the name of whom or what it is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ending {
    Share(String, String),
    Link(String),
    Person(String, String, String),
    Leave(String, String),
}

#[derive(Debug, Clone)]
pub enum Sharing {
    Connection(String),
    Name(String),
    Models(String),
    PerDay(String),
    Most(String),
    Create,
    /// A share's requests a day, as they are typed.
    Limit(String, String),
    /// Done typing.
    Keep,
    /// Its invite link: a new one, or none.
    Link(String, bool),
    Sure(Option<Ending>),
    End,
}

#[derive(Default)]
pub(crate) struct Shares {
    all: Option<ModelShares>,
    error: Option<String>,
    connection: Option<String>,
    name: String,
    models: String,
    per_day: Option<String>,
    most: Option<String>,
    limit: Option<(String, String)>,
    sure: Option<Ending>,
}

fn go(what: Sharing) -> Msg {
    join(Join::Shares(what))
}

fn digits(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).take(6).collect()
}

fn number(text: Option<&String>, first: u32) -> u32 {
    text.map_or(first, |t| t.parse().unwrap_or(0))
}

impl Shares {
    pub fn load(out: &dyn Fn(Out)) {
        tell(JoinAsk::Shares(false), ChatCommand::ModelShares, out);
    }

    fn change(&mut self, command: ChatCommand, out: &dyn Fn(Out)) {
        self.error = None;
        tell(JoinAsk::Shares(false), command, out);
    }

    /// The connection a new share would offer.
    fn chosen(&self) -> Option<&Shareable> {
        let all = &self.all.as_ref()?.connections;
        all.iter().find(|c| Some(&c.id) == self.connection.as_ref()).or(all.first())
    }

    fn can_create(&self) -> bool {
        let named = self.models.split([',', '\n']).any(|m| !m.trim().is_empty());
        let models = |c: &Shareable| {
            if self.models.trim().is_empty() {
                !c.models.is_empty()
            } else {
                named
            }
        };
        !self.name.trim().is_empty() && self.chosen().is_some_and(models)
    }

    pub fn keep_typed(&mut self, out: &dyn Fn(Out)) {
        if let Some((id, text)) = self.limit.take() {
            let per_day = text.parse().unwrap_or(0);
            let was = self.all.iter_mut().flat_map(|a| &mut a.owned).find(|s| s.id == id);
            if let Some(share) = was.filter(|s| s.per_day != per_day) {
                share.per_day = per_day;
                let change = ChatCommand::ChangeShare {
                    id,
                    per_day: Some(per_day),
                    link: None,
                };
                self.change(change, out);
            }
        }
    }

    pub fn act(&mut self, what: Sharing, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let same = matches!((&what, &self.limit), (Sharing::Limit(id, _), Some((was, _))) if id == was);
        if !same {
            self.keep_typed(out);
        }
        match what {
            Sharing::Connection(id) => self.connection = Some(id),
            Sharing::Name(text) => self.name = text.chars().take(NAME).collect(),
            Sharing::Models(text) => self.models = text,
            Sharing::PerDay(text) => self.per_day = Some(digits(&text)),
            Sharing::Most(text) => self.most = Some(digits(&text)),
            Sharing::Create => {
                let (Some(all), Some(connection), true) = (&self.all, self.chosen(), self.can_create()) else {
                    return;
                };
                let command = ChatCommand::ShareModels {
                    connection: connection.id.clone(),
                    name: self.name.trim().to_owned(),
                    models: self.models.clone(),
                    per_day: number(self.per_day.as_ref(), all.per_day),
                    max_members: number(self.most.as_ref(), all.max_members).max(1),
                };
                self.error = None;
                tell(JoinAsk::Shares(true), command, out);
            }
            Sharing::Limit(id, text) => self.limit = Some((id, digits(&text))),
            Sharing::Keep => {}
            Sharing::Link(id, on) => {
                let link = Some(if on { "new" } else { "off" }.to_owned());
                self.change(ChatCommand::ChangeShare { id, per_day: None, link }, out);
            }
            Sharing::Sure(what) => {
                self.sure = what;
                if self.sure.is_some() {
                    cx.focus("sure");
                }
            }
            Sharing::End => {
                let command = match self.sure.take() {
                    None => return,
                    Some(Ending::Share(id, _)) => ChatCommand::DeleteShare { id },
                    Some(Ending::Person(id, user, _)) => ChatCommand::RemoveFromShare { id, user },
                    Some(Ending::Leave(id, _)) => ChatCommand::LeaveShare { id },
                    Some(Ending::Link(id)) => ChatCommand::ChangeShare {
                        id,
                        per_day: None,
                        link: Some("new".to_owned()),
                    },
                };
                self.change(command, out);
            }
        }
    }

    /// `made`: a new share was asked for, whose form is empty again once it is there.
    pub fn replied(&mut self, made: bool, reply: Result<Value, String>) {
        match read(reply) {
            Ok(all) => {
                self.all = Some(all);
                if made {
                    (self.connection, self.per_day, self.most) = (None, None, None);
                    self.name.clear();
                    self.models.clear();
                }
            }
            Err(error) => self.error = Some(error),
        }
    }
}

impl Page<'_> {
    fn share_word(&self, key: &str) -> String {
        self.word(&format!("settings.sharedModels.{key}"))
    }
    fn about_share(&self, key: &str, name: &str) -> String {
        self.w.say(&format!("settings.sharedModels.{key}"), &[("name", name.into())])
    }

    pub(crate) fn share_question(&self) -> Option<El<Msg>> {
        let (words, yes) = match self.joins().shares.sure.as_ref()? {
            Ending::Share(_, name) => (self.about_share("confirmDelete", name), self.about_share("delete", name)),
            Ending::Link(_) => (self.share_word("confirmNewLink"), self.share_word("newLink")),
            Ending::Person(_, _, name) => (self.about_share("confirmRemove", name), self.about_share("remove", name)),
            Ending::Leave(_, name) => (self.about_share("confirmLeave", name), self.share_word("leave")),
        };
        Some(self.question(words, yes, go(Sharing::End), go(Sharing::Sure(None))))
    }

    pub(crate) fn shares(&self) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().shares);
        let error = now.error.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        let Some(all) = &now.all else {
            return error.unwrap_or_else(|| say(self.share_word("loading")).color(t.muted).role(Role::Status));
        };
        let part = |key: &str| {
            let head = row().px(4.0).child(title(self.share_word(key)));
            col().align(Align::Stretch).gap(8.0).child(head)
        };
        let mine = part("yours").children(all.owned.iter().map(|s| self.owned_share(s)));
        let mine = if !all.connections.is_empty() {
            mine.child(self.new_share(all))
        } else {
            let first = || row().px(4.0).child(say(self.share_word("addFirst")).color(t.muted));
            mine.maybe(all.owned.is_empty().then(first))
        };
        let theirs = (!all.joined.is_empty()).then(|| {
            let rows = all.joined.iter().enumerate().map(|(i, s)| {
                let rule = (i > 0).then(|| ui::divider(t));
                col().align(Align::Stretch).maybe(rule).child(self.joined_share(s))
            });
            let list = col()
                .align(Align::Stretch)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .children(rows);
            part("joined").child(list)
        });
        col()
            .align(Align::Stretch)
            .gap(24.0)
            .child(say(self.share_word("intro")).color(t.muted))
            .child(mine)
            .maybe(theirs)
            .maybe(error)
    }

    fn joined_share(&self, s: &JoinedShare) -> El<Msg> {
        let leave = go(Sharing::Sure(Some(Ending::Leave(s.id.clone(), s.name.clone()))));
        row()
            .wrap()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(self.named_line(s).min_w(160.0))
            .child(self.press(self.share_word("leave"), leave).key(format!("leave-{}", s.id)))
    }

    /// A name with its line under it.
    fn named_line(&self, s: &JoinedShare) -> El<Msg> {
        col()
            .align(Align::Stretch)
            .share(1.0)
            .min_w(0.0)
            .child(say(s.name.clone()).weight(500.0).truncate())
            .child(small(self.t, s.line.clone()))
    }

    fn share_card(&self) -> El<Msg> {
        let t = self.t;
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
    }

    fn owned_share(&self, s: &OwnedShare) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().shares);
        let bin = |name: String, ending: Ending, key: String| {
            round(t, Pic::Trash, 15.0, name, go(Sharing::Sure(Some(ending))))
                .key(key)
                .size(if self.narrow { 44.0 } else { 36.0 }, if self.narrow { 44.0 } else { 36.0 })
                .fixed()
        };
        let named = JoinedShare {
            id: s.id.clone(),
            name: s.name.clone(),
            line: s.line.clone(),
        };
        let ending = Ending::Share(s.id.clone(), s.name.clone());
        let head = row().align(Align::Start).gap(12.0).child(self.named_line(&named)).child(bin(
            self.about_share("delete", &s.name),
            ending,
            format!("delete-share-{}", s.id),
        ));
        let saved = s.per_day.to_string();
        let typed = now.limit.as_ref().filter(|l| l.0 == s.id).map_or(&saved, |l| &l.1);
        let id = s.id.clone();
        let limit = self
            .blank(typed, self.share_word("perDay"), String::new())
            .key(format!("share-limit-{}", s.id))
            .w(112.0)
            .color(t.muted)
            .on_input(move |v| go(Sharing::Limit(id.clone(), v)))
            .on_submit(go(Sharing::Keep));
        let limit = row().gap(8.0).child(small(t, self.share_word("perDay"))).child(limit);
        let link = |key: &str, press: Msg| self.press(self.share_word(key), press).key(format!("{key}-{}", s.id));
        let links = match &s.link {
            Some(url) => row()
                .wrap()
                .gap(8.0)
                .child(self.copy_link(&format!("share-link-{}", s.id), &url.0, self.share_word("copyLink")))
                .child(link("newLink", go(Sharing::Sure(Some(Ending::Link(s.id.clone()))))))
                .child(link("linkOff", go(Sharing::Link(s.id.clone(), false)))),
            None => row().child(link("linkOn", go(Sharing::Link(s.id.clone(), true)))),
        };
        let people = if s.members.is_empty() {
            small(t, self.share_word("nobody"))
        } else {
            let rows = s.members.iter().enumerate().map(|(i, m)| {
                let ending = Ending::Person(s.id.clone(), m.id.clone(), m.name.clone());
                let who = col()
                    .align(Align::Stretch)
                    .share(1.0)
                    .min_w(0.0)
                    .child(say(m.name.clone()).truncate())
                    .child(small(t, m.line.clone()).truncate());
                let line = row().gap(12.0).min_h(44.0).child(who).child(bin(
                    self.about_share("remove", &m.name),
                    ending,
                    format!("remove-{}-{}", s.id, m.id),
                ));
                col().align(Align::Stretch).maybe((i > 0).then(|| ui::divider(t))).child(line)
            });
            col().align(Align::Stretch).children(rows)
        };
        self.share_card()
            .key(format!("share-{}", s.id))
            .child(head)
            .child(limit)
            .child(links)
            .child(people)
    }

    fn new_share(&self, all: &ModelShares) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().shares);
        let chosen = now.chosen();
        let named = |key: &str, field: El<Msg>| {
            col()
                .align(Align::Stretch)
                .gap(4.0)
                .child(small(t, self.share_word(key)))
                .child(field)
        };
        let choices = all.connections.iter();
        let choices = choices.map(|c| (c.label.clone(), go(Sharing::Connection(c.id.clone())))).collect();
        let on = all.connections.iter().position(|c| Some(c) == chosen).unwrap_or(0);
        let connection = self
            .select(self.share_word("connection"), choices, on)
            .key("share-connection")
            .min_h(42.0);
        let name = self
            .blank(&now.name, self.share_word("name"), self.share_word("namePlaceholder"))
            .key("share-name")
            .color(t.muted)
            .on_input(|s| go(Sharing::Name(s)))
            .on_submit(go(Sharing::Create));
        let listed = chosen.map(|c| c.models.join(", ")).filter(|m| !m.is_empty());
        let models = self
            .blank(
                &now.models,
                self.share_word("models"),
                listed.unwrap_or_else(|| self.share_word("modelsPlaceholder")),
            )
            .key("share-models")
            .color(t.muted)
            .multiline()
            .min_h(62.0)
            .max_h(200.0)
            .on_input(|s| go(Sharing::Models(s)));
        let count = |key: &str, id: &'static str, typed: &Option<String>, first: u32, to: fn(String) -> Sharing| {
            let value = typed.clone().unwrap_or_else(|| first.to_string());
            let field = self.blank(&value, self.share_word(key), String::new()).key(id).color(t.muted);
            named(key, field.on_input(move |s| go(to(s)))).min_w(0.0)
        };
        let both = grid(2)
            .gap(8.0)
            .child(count("perDay", "share-per-day", &now.per_day, all.per_day, Sharing::PerDay))
            .child(count("maxMembers", "share-most", &now.most, all.max_members, Sharing::Most));
        let create = self.press(self.share_word("create"), go(Sharing::Create)).key("create-share");
        self.share_card()
            .key("new-share")
            .fill(t.surface)
            .child(title(self.share_word("newTitle")))
            .child(named("connection", connection))
            .child(named("name", name))
            .child(named("models", models).child(small(t, self.share_word("modelsHint"))))
            .child(both)
            .child(small(t, self.share_word("costNote")).line_height(20.0 / 12.0))
            .child(row().child(style::off(create, !now.can_create(), 0.5)))
    }
}
