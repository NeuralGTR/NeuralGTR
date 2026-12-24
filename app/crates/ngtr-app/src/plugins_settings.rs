//! Settings, Code, Plugins (`web/src/components/chat/plugins-settings.tsx`): installing one from npm or a git repository, and
//! the user's plugins with where each is from and what it adds. Turning one on, installing, updating and removing are asked
//! about in the host's own dialogs. The pages a plugin has for Settings are in frames (`frames.rs`).

use std::collections::HashMap;

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Plugin, PluginSource};
use serde_json::{Value, json};

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::frames::Who;
use crate::joins::{Join, JoinAsk, call, go as join, read, tell};
use crate::local_models_view::small;
use crate::style::{self, ROUND, hover};

/// What the box takes, by example: the same in every language.
const EXAMPLE: &str = "@team/plugin, owner/repo, https://…";

#[derive(Debug, Clone)]
pub enum Plugging {
    Type(String),
    Install,
    /// Asks about each one that isn't on yet.
    Review,
    Off(String),
    Do(Doing, String, String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Doing {
    Install,
    Check,
    Update,
    Remove,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlugAsk {
    List,
    Off,
    Done(Doing),
}

#[derive(Default)]
enum Status {
    #[default]
    Idle,
    Working(Doing),
    /// A message of the catalog, about the plugin.
    Note(&'static str),
    Error(String),
}

#[derive(Default)]
pub(crate) struct Plugged {
    all: Option<Vec<Plugin>>,
    source: String,
    status: Status,
    /// The id and name of the one something is done with; empty for the box over the list.
    about: (String, String),
    /// The newer versions found, by plugin.
    newer: HashMap<String, String>,
}

fn go(what: Plugging) -> Msg {
    join(Join::Plugin(what))
}

impl Plugged {
    /// The pages for Settings.
    pub fn panels(&self) -> impl Iterator<Item = (&Plugin, &ngtr_chat::Panel)> {
        self.all.iter().flatten().flat_map(|p| p.panels.iter().map(move |panel| (p, panel)))
    }
    pub fn load(out: &dyn Fn(Out)) {
        tell(JoinAsk::Plugin(PlugAsk::List), ChatCommand::CodePlugins { ask: false }, out);
    }
    fn busy(&self) -> bool {
        matches!(self.status, Status::Working(_))
    }
    fn doing(&self, id: &str, what: Doing) -> bool {
        self.about.0 == id && matches!(self.status, Status::Working(w) if w == what)
    }

    pub fn act(&mut self, what: Plugging, out: &dyn Fn(Out)) {
        match what {
            Plugging::Type(text) => self.source = text,
            Plugging::Review => tell(JoinAsk::Plugin(PlugAsk::List), ChatCommand::CodePlugins { ask: true }, out),
            Plugging::Off(id) => call(JoinAsk::Plugin(PlugAsk::Off), "code:plugin-forget", json!({ "id": id }), out),
            Plugging::Install if self.source.trim().is_empty() => {}
            Plugging::Install => {
                let arg = json!({ "source": self.source });
                self.start(Doing::Install, String::new(), String::new(), arg, out);
            }
            Plugging::Do(what, id, name) => {
                let arg = json!({ "id": id });
                self.start(what, id, name, arg, out);
            }
        }
    }

    /// One thing at a time.
    fn start(&mut self, what: Doing, id: String, name: String, arg: Value, out: &dyn Fn(Out)) {
        if self.busy() {
            return;
        }
        (self.status, self.about) = (Status::Working(what), (id, name));
        let channel = match what {
            Doing::Install => "code:plugin-install",
            Doing::Check => "code:plugin-check",
            Doing::Update => "code:plugin-update",
            Doing::Remove => "code:plugin-remove",
        };
        call(JoinAsk::Plugin(PlugAsk::Done(what)), channel, arg, out);
    }

    pub fn replied(&mut self, asked: &PlugAsk, reply: Result<Value, String>, out: &dyn Fn(Out)) {
        let what = match asked {
            // A host without plugins has none.
            PlugAsk::List => return self.all = Some(read(reply).unwrap_or_default()),
            PlugAsk::Off => {
                if let Err(error) = reply {
                    (self.status, self.about) = (Status::Error(error), Default::default());
                }
                return Self::load(out);
            }
            PlugAsk::Done(what) => *what,
        };
        let value = match reply {
            Ok(value) => value,
            Err(error) => return self.status = Status::Error(error),
        };
        self.status = match what {
            Doing::Install if value["id"].is_null() => Status::Note("notInstalled"),
            Doing::Install => {
                self.source.clear();
                Status::Note("installed")
            }
            Doing::Check => match value["newest"].as_str() {
                Some(newest) => {
                    self.newer.insert(self.about.0.clone(), newest.to_owned());
                    Status::Idle
                }
                None => Status::Note("newest"),
            },
            Doing::Update if value["id"].is_null() => Status::Note("notUpdated"),
            Doing::Update => {
                self.newer.remove(&self.about.0);
                Status::Note("updated")
            }
            Doing::Remove if value["removed"] == true => Status::Note("removed"),
            Doing::Remove => Status::Idle,
        };
        if what != Doing::Check {
            Self::load(out);
        }
    }
}

impl Page<'_> {
    fn plugin_word(&self, key: &str) -> String {
        self.word(&format!("settings.plugins.{key}"))
    }

    /// What is said about this one.
    fn plug_said(&self, id: &str) -> Option<El<Msg>> {
        let p = &self.joins().plugins;
        if p.about.0 != id {
            return None;
        }
        let words = |key: &str| self.w.say(&format!("settings.plugins.{key}"), &[("name", (&p.about.1).into())]);
        match &p.status {
            Status::Note(key) => Some(small(self.t, words(key)).role(Role::Status)),
            Status::Error(error) => Some(small(self.t, error.clone()).color(self.t.danger).role(Role::Alert)),
            _ => None,
        }
    }

    /// The small round buttons under a plugin.
    fn plug_button(&self, words: String, press: Msg) -> El<Msg> {
        let t = self.t;
        let button = row()
            .fixed()
            .center()
            .min_h(36.0)
            .px(12.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .on_press(press)
            .child(text(words).font_size(12.0).line_height(16.0 / 12.0));
        style::off(button, self.joins().plugins.busy(), 0.5)
    }

    fn plugin(&self, p: &Plugin) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().plugins);
        let version = p.version.clone().map(|v| say(v).color(t.muted).fixed());
        let state = match p.on {
            true => small(t, self.plugin_word("status.on")).color(t.text).weight(500.0),
            false => small(t, self.plugin_word("status.off")),
        };
        let head = row()
            .gap(6.0)
            .child(
                row()
                    .grow()
                    .min_w(0.0)
                    .gap(6.0)
                    .child(say(p.name.clone()).weight(500.0).truncate())
                    .maybe(version),
            )
            .maybe(p.error.is_none().then(|| state.fixed()));
        let about = match (&p.error, &p.description) {
            (Some(error), _) => {
                let words = self.w.say("settings.plugins.status.error", &[("error", error.into())]);
                Some(small(t, words).color(t.danger))
            }
            (_, Some(words)) => Some(text(words.clone()).font_size(13.0).line_height(20.0 / 13.0).color(t.muted)),
            _ => None,
        };
        let facts = col()
            .align(Align::Stretch)
            .gap(2.0)
            .child(head)
            .maybe(about)
            .maybe(p.adds.clone().map(|a| small(t, a)))
            .child(small(t, p.from.clone()));

        let press = |what: Doing| go(Plugging::Do(what, p.id.clone(), p.name.clone()));
        let words = |what: Doing, busy: &str, idle: String| if now.doing(&p.id, what) { self.plugin_word(busy) } else { idle };
        let newer = p.source.map(|source| match now.newer.get(&p.id) {
            Some(newest) => {
                let short = if source == PluginSource::Git { 7 } else { usize::MAX };
                let version: String = newest.chars().take(short).collect();
                let idle = self.w.say("settings.plugins.updateTo", &[("version", (&version).into())]);
                self.plug_button(words(Doing::Update, "updating", idle), press(Doing::Update))
                    .key(format!("update-{}", p.id))
                    .border(1.0, t.accent)
                    .weight(500.0)
            }
            None => self
                .plug_button(words(Doing::Check, "checking", self.plugin_word("check")), press(Doing::Check))
                .key(format!("check-{}", p.id)),
        });
        let off = p.on.then(|| {
            self.plug_button(self.plugin_word("turnOff"), go(Plugging::Off(p.id.clone())))
                .key(format!("off-{}", p.id))
        });
        let remove = p.source.map(|_| {
            self.plug_button(self.plugin_word("remove"), press(Doing::Remove))
                .key(format!("remove-{}", p.id))
                .color(t.danger)
        });
        let buttons = (p.on || p.source.is_some()).then(|| row().wrap().gap(8.0).maybe(newer).maybe(off).maybe(remove));
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .child(facts)
            .maybe(buttons)
            .maybe(self.plug_said(&p.id))
            .children(p.panels.iter().map(|panel| {
                let who = Who::of_panel("settings", &p.id, &panel.id, &panel.title, &p.name);
                crate::frames::frame(t, self.w, self.how, &who)
            }))
    }

    pub(crate) fn plugins(&self) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().plugins);
        let field = self
            .blank(&now.source, self.plugin_word("from"), EXAMPLE.to_owned())
            .key("plugin-source")
            .mono()
            .font_size(13.0)
            .min_w(0.0)
            .on_input(|s| go(Plugging::Type(s)))
            .on_submit(go(Plugging::Install));
        let key = if now.doing("", Doing::Install) { "fetching" } else { "install" };
        let install = self
            .press(self.plugin_word(key), go(Plugging::Install))
            .key("install-plugin")
            .min_h(44.0);
        let install = style::off(install, now.busy() || now.source.trim().is_empty(), 0.5);
        let form = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(field).child(install)
        } else {
            row().gap(8.0).child(field.grow()).child(install)
        };
        let said = self.plug_said("").unwrap_or_else(|| small(t, self.plugin_word("installHint")));
        let form = col().align(Align::Stretch).gap(8.0).child(form).child(said);

        let all = now.all.as_deref().unwrap_or_default();
        // What is said about one that is gone belongs over the list.
        let id = &now.about.0;
        let gone = (!id.is_empty() && all.iter().all(|p| p.id != *id))
            .then(|| self.plug_said(id))
            .flatten();
        let list = match &now.all {
            None => say(self.plugin_word("loading")).color(t.muted).role(Role::Status),
            Some(all) if all.is_empty() => say(self.plugin_word("noPluginsYet")).color(t.muted),
            Some(all) => col()
                .align(Align::Stretch)
                .radius(12.0)
                .border(1.0, t.border)
                .children(all.iter().enumerate().map(|(i, p)| {
                    col()
                        .align(Align::Stretch)
                        .maybe((i > 0).then(|| ui::divider(t)))
                        .child(self.plugin(p))
                })),
        };
        let waits = all.iter().any(|p| !p.on && p.error.is_none());
        let review = waits.then(|| {
            row().child(
                self.press(self.plugin_word("reviewAndTurnOn"), go(Plugging::Review))
                    .key("review-plugins"),
            )
        });
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(form)
            .maybe(gone)
            .child(list)
            .maybe(review);
        self.tall(
            self.plugin_word("plugins"),
            Some(self.plugin_word("foldersInNeuralgtrPlugins")),
            inside,
        )
    }
}
