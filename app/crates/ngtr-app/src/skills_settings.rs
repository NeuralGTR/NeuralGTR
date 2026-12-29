//! Settings, Skills (`web/src/components/chat/skills-settings.tsx`, `skill-catalogs-settings.tsx`): the user's own skills
//! and the built-in ones, for chats and for Code, and the catalogs some come from. The form is the Skills tab's
//! (`skills.rs`); files and approvals are asked about by the app's host.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, SkillFrom, SkillLine, SkillText, SkillsAll};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out, Tag};
use crate::local_models_view::small;
use crate::skills::{Draft, Form, Skilled, Whose};
use crate::style::{self, Pic};
use crate::view::round;
use crate::words::Arg;

#[derive(Debug, Clone)]
pub enum Able {
    /// From the list, or in the form.
    Skill(Skilled),
    /// The form for one of the user's own, or for a copy of a built-in one.
    Open(SkillFrom, String),
    Address(String),
    Add,
    Refresh(String),
    /// The question before one is deleted, or a catalog removed.
    Sure(Option<Sure>),
    Delete(String),
    Remove(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Sure {
    Skill(String),
    /// Its address, and how many skills it installed.
    Catalog(String, usize),
}

/// What the host was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillsAsk {
    All,
    Text(SkillFrom),
    /// Done, and said so with these words of the catalog and this name.
    Done(&'static str, String),
    Turned,
    /// For the form that was open as this many had been.
    Written(u64),
    Catalogs,
    Added,
    /// The version it had.
    Refreshed(String),
    Removed,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase")]
#[derive(Default)]
struct Catalog {
    url: String,
    name: String,
    version: String,
    skills: Vec<String>,
    pending: Option<String>,
    error: Option<String>,
}

impl Catalog {
    fn title(&self) -> &str {
        if self.name.is_empty() { host(&self.url) } else { &self.name }
    }
}

/// What was said about a catalog last.
enum Said {
    Added(Catalog),
    Kept,
    Waits,
    Updated(String),
    Removed,
    Failed(String),
}

#[derive(Default)]
pub(crate) struct Skills {
    all: Option<SkillsAll>,
    draft: Option<Draft>,
    forms: u64,
    error: Option<String>,
    note: Option<(&'static str, String)>,
    pub sure: Option<Sure>,
    catalogs: Vec<Catalog>,
    address: String,
    /// The catalog something is being done with; empty is a new one.
    busy: Option<String>,
    said: Option<Said>,
}

fn go(what: Able) -> Msg {
    Msg::Chat(Act::Setting(Setting::Skills(what)))
}

fn formed(what: Skilled) -> Msg {
    go(Able::Skill(what))
}

fn call(ask: SkillsAsk, channel: &'static str, arg: Value, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::Skills(ask)), channel, Some(arg)));
}

fn list(out: &dyn Fn(Out)) {
    ask(Asked::Skills(SkillsAsk::All), ChatCommand::SkillsAll, out);
}

/// The site of a catalog's address.
fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |u| u.1);
    rest.split(['/', '?', '#']).next().unwrap_or(rest)
}

impl Skills {
    pub fn load(out: &dyn Fn(Out)) {
        list(out);
        call(SkillsAsk::Catalogs, "code:catalogs", json!({}), out);
    }

    fn open(&mut self, text: SkillText, from: Option<SkillFrom>, cx: &mut Cx<Msg>) {
        let name = from.map(|_| text.name.clone());
        let (previous, customizes) = if from == Some(SkillFrom::Own) { (name, None) } else { (None, name) };
        self.forms += 1;
        self.draft = Some(Draft::new(Whose::User, text, previous, customizes));
        cx.reveal("skill-title");
    }

    /// `model` writes skills: the helper, else the chats' own.
    pub fn act(&mut self, what: Able, model: &str, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        if !matches!(what, Able::Address(_) | Able::Skill(Skilled::Change(..) | Skilled::On(..))) {
            (self.error, self.note) = (None, None);
        }
        match what {
            Able::Skill(what) => self.skill(what, model, out, cx),
            Able::Open(from, name) => ask(Asked::Skills(SkillsAsk::Text(from)), ChatCommand::SkillsText { name, from }, out),
            Able::Address(url) => self.address = url,
            Able::Add => {
                let url = self.address.trim().to_owned();
                if !url.is_empty() && self.starts(String::new()) {
                    call(SkillsAsk::Added, "code:catalog-add", json!({ "url": url }), out);
                }
            }
            Able::Refresh(url) => {
                if self.starts(url.clone()) {
                    let had = self.catalogs.iter().find(|c| c.url == url).map(|c| c.version.clone());
                    let ask = SkillsAsk::Refreshed(had.unwrap_or_default());
                    call(ask, "code:catalog-refresh", json!({ "url": url }), out);
                }
            }
            Able::Sure(what) => self.sure = what,
            Able::Delete(name) => {
                self.sure = None;
                let arg = json!({ "name": name, "scope": "user" });
                call(SkillsAsk::Done("settings.skills.deleted", name), "code:skill-delete", arg, out);
            }
            Able::Remove(url) => {
                self.sure = None;
                if self.starts(url.clone()) {
                    call(SkillsAsk::Removed, "code:catalog-remove", json!({ "url": url }), out);
                }
            }
        }
    }

    fn skill(&mut self, what: Skilled, model: &str, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Skilled::New => self.open(SkillText::default(), None, cx),
            Skilled::Import(kind) => {
                let done = SkillsAsk::Done("code.skillsPanel.imported", String::new());
                call(done, "code:skill-import", json!({ "scope": "user", "kind": kind }), out);
            }
            Skilled::Export(name) => {
                let arg = json!({ "name": name });
                call(SkillsAsk::Done("settings.skills.exported", name), "code:skill-export", arg, out);
            }
            Skilled::On(name, on) => {
                if let Some(all) = &mut self.all {
                    all.off.retain(|n| *n != name);
                    all.off.extend((!on).then(|| name.clone()));
                }
                ask(Asked::Skills(SkillsAsk::Turned), ChatCommand::SkillsOn { name, on }, out);
            }
            Skilled::Change(part, to) => {
                if let Some(d) = &mut self.draft {
                    d.change(part, to);
                }
            }
            Skilled::Write => {
                if let Some(command) = self.draft.as_mut().and_then(|d| d.write(model, "chat")) {
                    ask(Asked::Skills(SkillsAsk::Written(self.forms)), command, out);
                }
            }
            Skilled::Save => {
                if let Some(d) = &self.draft {
                    let (name, arg) = d.save();
                    call(SkillsAsk::Done("code.skillsPanel.saved", name), "code:skill-save", arg, out);
                }
            }
            Skilled::Back => self.draft = None,
            // Of a project's list and form.
            Skilled::Edit(..) | Skilled::Delete(..) | Skilled::Scope(_) => {}
        }
    }

    /// One catalog at a time.
    fn starts(&mut self, url: String) -> bool {
        if self.busy.is_some() {
            return false;
        }
        (self.busy, self.said) = (Some(url), None);
        true
    }

    pub fn replied(&mut self, asked: &SkillsAsk, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let catalog = |v: Value| serde_json::from_value::<Catalog>(v).unwrap_or_default();
        match (asked, reply) {
            (SkillsAsk::Catalogs, reply) => {
                self.catalogs = reply.ok().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
            }
            (SkillsAsk::Added | SkillsAsk::Refreshed(_) | SkillsAsk::Removed, reply) => {
                self.busy = None;
                self.said = Some(match (asked, reply) {
                    (_, Err(e)) => Said::Failed(e),
                    (SkillsAsk::Added, Ok(v)) => {
                        self.address.clear();
                        Said::Added(catalog(v))
                    }
                    (SkillsAsk::Refreshed(had), Ok(v)) => match catalog(v) {
                        c if c.pending.is_some() => Said::Waits,
                        c if c.version == *had => Said::Kept,
                        c => Said::Updated(c.version),
                    },
                    _ => Said::Removed,
                });
                Self::load(out);
            }
            (SkillsAsk::Written(form), reply) => {
                if let Some(d) = self.draft.as_mut().filter(|_| self.forms == *form) {
                    d.written(reply);
                }
            }
            (SkillsAsk::All, Ok(v)) => self.all = serde_json::from_value(v).ok(),
            (SkillsAsk::Text(from), Ok(v)) => {
                if let Ok(text) = serde_json::from_value(v) {
                    self.open(text, Some(*from), cx);
                }
            }
            (SkillsAsk::Done(words, name), Ok(done)) => {
                let saved = *words == "code.skillsPanel.saved";
                if saved {
                    self.draft = None;
                }
                // Nothing when the user closed the file window.
                let closed = done.is_null() && (words.ends_with("imported") || words.ends_with("exported"));
                let name = if saved { format!("/{name}") } else { name.clone() };
                (self.error, self.note) = (None, (!closed).then_some((*words, name)));
                list(out);
            }
            (SkillsAsk::Turned, Ok(_)) => {}
            (asked, Err(e)) => {
                self.error = Some(e);
                cx.reveal("skills-error");
                // A switch goes back to what is so.
                if *asked == SkillsAsk::Turned {
                    list(out);
                }
            }
        }
    }
}

impl Page<'_> {
    fn able(&self, key: &str) -> String {
        self.word(&format!("settings.skills.{key}"))
    }

    fn named(&self, key: &str, name: &str) -> String {
        self.w.say(&format!("settings.skills.{key}"), &[("name", name.into())])
    }

    fn shelf(&self, key: &str) -> String {
        self.word(&format!("settings.skillCatalogs.{key}"))
    }

    pub(crate) fn skills(&self) -> Vec<El<Msg>> {
        let now = &self.setup().skills;
        if let Some(draft) = &now.draft {
            let form = Form {
                t: self.t,
                w: self.w,
                draft,
                error: now.error.as_ref(),
                model: !self.writer().is_empty(),
                chat: true,
                act: formed,
            };
            return vec![self.group(None, false, vec![col().align(Align::Stretch).child(form.draw())])];
        }
        let on = self.toggle(
            "settings.skills.skillsInChats",
            "settings.skills.skillsAreInstructionsFor",
            "settings.skills.skillsInChats",
            "skills",
        );
        let mut rows = vec![on, self.own_skills(), self.catalogs()];
        if let Some(all) = &now.all {
            for (list, from, title, hint) in [
                (&all.chat, SkillFrom::Chat, "builtInForChats", "turnAnyOffOr"),
                (&all.code, SkillFrom::Code, "builtInForCode", "usedInEveryCode"),
            ] {
                let lines = list.iter().map(|s| self.built_in(all, s, from)).collect();
                let list = self.listed(lines).label(self.able(title));
                rows.push(self.tall(self.able(title), Some(self.able(hint)), list));
            }
        }
        vec![self.group(None, false, rows)]
    }

    /// The model that writes skills: the helper, else the chats' own.
    pub(crate) fn writer(&self) -> &str {
        writer(self.s)
    }

    fn listed(&self, lines: Vec<El<Msg>>) -> El<Msg> {
        let rows = lines.into_iter().enumerate().map(|(i, r)| {
            let line = (i > 0).then(|| ui::divider(self.t));
            col().align(Align::Stretch).role(Role::ListItem).maybe(line).child(r.py(12.0))
        });
        col().align(Align::Stretch).role(Role::List).children(rows)
    }

    fn told(&self, name: &str, about: String) -> El<Msg> {
        col()
            .grow()
            .align(Align::Stretch)
            .child(text(format!("/{name}")).mono().font_size(13.0).line_height(1.5))
            .child(say(about).color(self.t.muted))
    }

    fn does(&self, id: &str, picture: Pic, name: String, hint: &str, what: Able) -> El<Msg> {
        round(self.t, picture, 15.0, name, go(what))
            .key(format!("{id}-skill"))
            .size(36.0, 36.0)
            .tooltip(self.able(hint))
    }

    fn turned(&self, all: &SkillsAll, name: &str) -> El<Msg> {
        let on = !all.off.iter().any(|n| n == name);
        self.switch(on, self.named("on", name), formed(Skilled::On(name.to_owned(), !on)))
    }

    fn own_skills(&self) -> El<Msg> {
        let (t, now) = (self.t, &self.setup().skills);
        let new = self
            .get_button(Some(Pic::Plus), self.able("newSkill"), formed(Skilled::New), false)
            .key("new-skill")
            .min_h(38.0);
        let import = |id: &'static str, words: &str, kind| self.press(self.able(words), formed(Skilled::Import(kind))).key(id);
        let buttons = row()
            .wrap()
            .gap(8.0)
            .child(new)
            .child(import("import-zip", "importZip", "zip"))
            .child(import("import-folder", "importFolder", "folder"));
        let said = match (&now.error, &now.note) {
            (Some(e), _) => Some(say(e.clone()).key("skills-error").color(t.danger).role(Role::Alert)),
            (_, Some((words, name))) => {
                let words = self.w.say(words, &[("name", name.into())]);
                Some(say(words).color(t.muted).role(Role::Status))
            }
            _ => None,
        };
        let list = now.all.as_ref().map(|all| {
            if all.own.is_empty() {
                return say(self.able("noneYet")).color(t.muted);
            }
            let lines = all.own.iter().map(|s| self.own_skill(all, s)).collect();
            self.listed(lines).label(self.able("yourSkills"))
        });
        let inside = col().align(Align::Stretch).gap(12.0).child(buttons).maybe(said).maybe(list);
        self.tall(self.able("yourSkills"), Some(self.able("usedInChatsAnd")), inside)
    }

    fn own_skill(&self, all: &SkillsAll, s: &SkillLine) -> El<Msg> {
        let name = &s.name;
        let about = if s.description.is_empty() {
            self.able("noDescription")
        } else {
            s.description.clone()
        };
        let edit = Able::Open(SkillFrom::Own, name.clone());
        let export = Able::Skill(Skilled::Export(name.clone()));
        let delete = Able::Sure(Some(Sure::Skill(name.clone())));
        row()
            .key(format!("own:{name}"))
            .gap(4.0)
            .child(self.told(name, about))
            .child(self.does("edit", Pic::Edit, self.named("edit", name), "edit2", edit))
            .child(self.does("export", Pic::Download, self.named("export", name), "exportAsZip", export))
            .child(
                self.does("delete", Pic::Trash, self.named("delete", name), "delete2", delete)
                    .hover_color(self.t.danger),
            )
            .child(self.turned(all, name).margin(0.0, 0.0, 0.0, 4.0))
    }

    fn built_in(&self, all: &SkillsAll, s: &SkillLine, from: SkillFrom) -> El<Msg> {
        let name = &s.name;
        let replaced = all.own.iter().any(|o| o.name == *name);
        let about = if replaced {
            self.able("replacedByYourOwn")
        } else {
            s.description.clone()
        };
        let copy = Able::Open(from, name.clone());
        row()
            .key(format!("{from:?}:{name}"))
            .gap(8.0)
            .child(self.told(name, about))
            .child(self.does("edit", Pic::Edit, self.named("customize", name), "customizeSavesYourOwn", copy))
            .maybe((!replaced).then(|| self.turned(all, name)))
    }

    fn catalogs(&self) -> El<Msg> {
        let now = &self.setup().skills;
        let busy = now.busy.is_some();
        let field = self
            .blank(&now.address, self.shelf("catalogAddress"), self.shelf("httpsExampleComSkills"))
            .key("catalog-address")
            .mono()
            .font_size(13.0)
            .on_input(|s| go(Able::Address(s)))
            .on_submit(go(Able::Add));
        let adding = now.busy.as_deref() == Some("");
        let add = self
            .press(self.shelf(if adding { "checking" } else { "addCatalog" }), go(Able::Add))
            .key("add-catalog");
        let add = style::off(add, busy || now.address.trim().is_empty(), 1.0);
        let form = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(field).child(add)
        } else {
            row().align(Align::Stretch).gap(8.0).child(field.grow()).child(add)
        };
        let lines: Vec<_> = now.catalogs.iter().map(|c| self.catalog(c, now.busy.as_deref())).collect();
        let list = (!lines.is_empty()).then(|| self.listed(lines).label(self.shelf("skillCatalogs")));
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(form)
            .maybe(now.said.as_ref().map(|s| self.catalog_said(s)))
            .maybe(list);
        self.tall(self.shelf("skillCatalogs"), Some(self.shelf("aTeamOrProject")), inside)
    }

    fn catalog_said(&self, said: &Said) -> El<Msg> {
        let words = |key: &str, args: &[(&str, Arg)]| self.w.say(&format!("settings.skillCatalogs.{key}"), args);
        let words = match said {
            Said::Failed(e) => return say(e.clone()).color(self.t.danger).role(Role::Alert),
            Said::Added(Catalog { error: Some(e), .. }) => words("addedProblems", &[("error", e.into())]),
            Said::Added(c) => words("installed", &[("count", c.skills.len().into()), ("from", c.title().into())]),
            Said::Kept => self.shelf("noChanges"),
            Said::Waits => self.shelf("notUpdated"),
            Said::Updated(version) => words("updatedTo", &[("version", version.into())]),
            Said::Removed => self.shelf("removed"),
        };
        say(words).color(self.t.muted).role(Role::Status)
    }

    fn catalog(&self, c: &Catalog, busy: Option<&str>) -> El<Msg> {
        let t = self.t;
        let version = (!c.version.is_empty()).then(|| {
            let v = self.w.say("settings.skillCatalogs.v", &[("version", (&c.version).into())]);
            say(v).color(t.muted).fixed()
        });
        let state = match (&c.error, &c.pending) {
            (Some(e), _) => e.clone(),
            (_, Some(v)) => self.w.say("settings.skillCatalogs.summaryPending", &[("version", v.into())]),
            _ => self
                .w
                .say("settings.skillCatalogs.summaryUpToDate", &[("count", c.skills.len().into())]),
        };
        let words = col()
            .align(Align::Stretch)
            .child(
                row()
                    .gap(4.0)
                    .child(say(c.title().to_owned()).weight(500.0).truncate())
                    .maybe(version),
            )
            .child(small(t, c.url.clone()).truncate())
            .child(say(state).color(if c.error.is_some() { t.danger } else { t.muted }));
        let refresh = match () {
            () if busy == Some(&c.url) => "checking",
            () if c.pending.is_some() => "reviewUpdate",
            () => "refresh",
        };
        let refresh = self
            .press(self.shelf(refresh), go(Able::Refresh(c.url.clone())))
            .key("refresh-catalog");
        let refresh = style::off(refresh, busy.is_some(), 1.0);
        let name = self.w.say("settings.skillCatalogs.remove", &[("value", c.title().into())]);
        let sure = Sure::Catalog(c.url.clone(), c.skills.len());
        let remove = round(t, Pic::Trash, 15.0, name, go(Able::Sure(Some(sure))))
            .hover_color(t.danger)
            .key("remove-catalog")
            .size(36.0, 36.0)
            .when(busy.is_some(), style::pale(1.0))
            .tooltip(self.shelf("removeTheCatalogAnd"));
        let buttons = row().fixed().gap(8.0).child(refresh).child(remove);
        let line = if self.narrow {
            col().align(Align::Stretch).child(words)
        } else {
            row().child(words.grow())
        };
        line.key(c.url.clone()).gap(8.0).child(buttons)
    }

    /// The question before a skill is deleted or a catalog removed, over the page.
    pub(crate) fn skill_question(&self) -> Option<El<Msg>> {
        let (words, yes, does) = match self.setup().skills.sure.as_ref()? {
            Sure::Skill(name) => (self.named("confirmDelete", name), self.able("delete2"), Able::Delete(name.clone())),
            Sure::Catalog(url, count) => (
                self.w.say("settings.skillCatalogs.confirmRemove", &[("count", (*count).into())]),
                self.word("settings.remembered.remove"),
                Able::Remove(url.clone()),
            ),
        };
        Some(self.question(words, yes, go(does), go(Able::Sure(None))))
    }
}

/// The model that writes skills: the helper, else the chats' own.
pub(crate) fn writer(s: &ngtr_chat::ChatState) -> &str {
    let helper = s.settings.extra.get("helperModel").and_then(Value::as_str).unwrap_or_default();
    if helper.is_empty() { &s.settings.model } else { helper }
}
