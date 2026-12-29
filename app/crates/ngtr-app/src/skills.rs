//! The panel's skills (`skills-panel.tsx`): every one the agent can use, each turned on or off, and the form to make or
//! change one. The app's host lists them with the built-in ones (`app:skills`).

use std::collections::HashSet;

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, SkillText};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::sidebar::{Question, Sure};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;
use crate::words::Words;

#[derive(Debug, Clone, PartialEq)]
pub enum Skilled {
    New,
    Edit(String, Whose),
    Import(&'static str),
    Export(String),
    Delete(String, Whose),
    On(String, bool),
    /// Where a new or imported one goes.
    Scope(Whose),
    Change(Blank, String),
    /// Has the model write it from what was asked.
    Write,
    Save,
    /// Out of the form, without saving.
    Back,
}

/// What of the form is typed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blank {
    Name,
    Description,
    Body,
    Ask,
}

/// Whose a skill is, in the order they are listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Whose {
    Project,
    User,
    Mcp,
    BuiltIn,
}

impl Whose {
    fn id(self) -> &'static str {
        match self {
            Whose::Project => "project",
            Whose::User => "user",
            Whose::Mcp => "mcp",
            Whose::BuiltIn => "built-in",
        }
    }
}

/// What the host was asked, for the project it was asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillAsk {
    List,
    Off,
    /// One for the form, and where it is saved to.
    Text(Whose),
    /// Done, and said so with these words of the catalog and this name.
    Done(&'static str, String),
    /// For the form that was open as this many had been.
    Written(u64),
}

#[derive(Debug, Clone, Deserialize)]
struct Skill {
    name: String,
    #[serde(default)]
    description: String,
    source: Whose,
}

/// One being made or changed, here or in Settings (`skills_settings.rs`).
pub(crate) struct Draft {
    scope: Whose,
    text: SkillText,
    /// The one being changed.
    previous: Option<String>,
    /// The built-in one it replaces.
    customizes: Option<String>,
    ask: String,
    writing: bool,
    not_written: Option<String>,
}

impl Draft {
    /// `previous` is the one being changed, `customizes` the built-in one it replaces.
    pub fn new(scope: Whose, text: SkillText, previous: Option<String>, customizes: Option<String>) -> Self {
        Self {
            scope,
            text,
            previous,
            customizes,
            ask: String::new(),
            writing: false,
            not_written: None,
        }
    }

    pub fn change(&mut self, part: Blank, to: String) {
        match part {
            Blank::Name => self.text.name = to,
            Blank::Description => self.text.description = to,
            Blank::Body => self.text.body = to,
            Blank::Ask => self.ask = to,
        }
    }

    /// Has this model write what was asked for; not twice at once.
    pub fn write(&mut self, model: &str, at: &str) -> Option<ChatCommand> {
        if self.writing || model.is_empty() || self.ask.trim().is_empty() {
            return None;
        }
        (self.writing, self.not_written) = (true, None);
        Some(ChatCommand::SkillDraft {
            model: model.to_owned(),
            request: self.ask.trim().to_owned(),
            at: at.to_owned(),
            current: Some(self.text.clone()),
        })
    }

    pub fn written(&mut self, answer: Result<Value, String>) {
        self.writing = false;
        match answer.and_then(|v| serde_json::from_value::<SkillText>(v).map_err(|e| e.to_string())) {
            Ok(made) => {
                // One that is changed or replaces another keeps its name.
                let keep = (self.previous.is_some() || self.customizes.is_some()) && !self.text.name.is_empty();
                let name = if keep { std::mem::take(&mut self.text.name) } else { made.name };
                self.text = SkillText { name, ..made };
                self.ask.clear();
            }
            Err(e) => self.not_written = Some(e),
        }
    }

    /// Its name, and what `code:skill-save` takes.
    pub fn save(&self) -> (String, Value) {
        let mut arg = json!(self.text);
        arg["scope"] = json!(self.scope.id());
        if let Some(previous) = &self.previous {
            arg["previous"] = json!(previous);
        }
        (self.text.name.clone(), arg)
    }
}

/// The form to make or change one (`SkillEditor`).
pub(crate) struct Form<'a> {
    pub t: &'a Theme,
    pub w: &'a Words,
    pub draft: &'a Draft,
    pub error: Option<&'a String>,
    /// There is a model that can write it.
    pub model: bool,
    /// For chats, from Settings: no place to choose, and other examples.
    pub chat: bool,
    pub act: fn(Skilled) -> Msg,
}

pub(crate) struct Skills {
    /// The project they are of.
    of: Option<String>,
    all: Vec<Skill>,
    off: HashSet<String>,
    draft: Option<Draft>,
    forms: u64,
    error: Option<String>,
    note: Option<String>,
    scope: Whose,
}

impl Default for Skills {
    fn default() -> Self {
        Self {
            of: None,
            all: Vec::new(),
            off: HashSet::new(),
            draft: None,
            forms: 0,
            error: None,
            note: None,
            scope: Whose::Project,
        }
    }
}

fn act(what: Skilled) -> Msg {
    Msg::Skill(what)
}

fn body(s: impl Into<String>) -> El<Msg> {
    text(s).font_size(14.0).line_height(10.0 / 7.0)
}

/// `text-xs leading-5`.
fn note(t: &Theme, s: impl Into<String>) -> El<Msg> {
    text(s).font_size(12.0).line_height(20.0 / 12.0).color(t.muted)
}

/// `text-xs`.
fn small(t: &Theme, s: impl Into<String>) -> El<Msg> {
    text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted)
}

impl Desk {
    /// After every change of the session or the panel.
    pub(crate) fn skills_changed(&mut self) {
        if !self.panel || self.tab != Panel::Skills {
            return;
        }
        let project = self.work_project();
        if self.skills.of == project {
            return;
        }
        self.skills = Skills {
            of: project,
            forms: self.skills.forms + 1,
            ..Skills::default()
        };
        self.read_skills();
        self.ask_skill(SkillAsk::Off, "code:settings", json!({}));
    }

    /// The host is another one now, or was away.
    pub(crate) fn forget_skills(&mut self) {
        // What is being typed stays.
        if self.skills.draft.is_none() {
            self.skills.of = None;
        }
        self.skills_changed();
    }

    fn read_skills(&self) {
        self.ask_skill(SkillAsk::List, "app:skills", json!({}));
        // The `/` menu offers them too.
        if let Some(project) = &self.skills.of {
            let arg = json!({ "project": project });
            self.out(Out::Call(Tag::Commands(project.clone()), "app:commands", Some(arg)));
        }
    }

    fn ask_skill(&self, ask: SkillAsk, channel: &'static str, mut arg: Value) {
        let Some(project) = &self.skills.of else { return };
        arg["project"] = json!(project);
        self.out(Out::Call(Tag::Skill(ask, project.clone()), channel, Some(arg)));
    }

    pub(crate) fn skill(&mut self, what: Skilled, cx: &mut Cx<Msg>) {
        if !matches!(what, Skilled::Change(..) | Skilled::Scope(_) | Skilled::On(..)) {
            self.skills.error = None;
            self.skills.note = None;
        }
        let s = &mut self.skills;
        match what {
            Skilled::New => {
                let text = SkillText::default();
                let scope = s.scope;
                self.open_skill(scope, text, None, None, cx);
            }
            Skilled::Edit(name, source) => {
                let arg = json!({ "name": name, "source": source.id() });
                self.ask_skill(SkillAsk::Text(source), "app:skill", arg);
            }
            Skilled::Import(kind) => {
                let arg = json!({ "scope": s.scope.id(), "kind": kind });
                self.ask_skill(SkillAsk::Done("imported", String::new()), "code:skill-import", arg);
            }
            Skilled::Export(name) => {
                let arg = json!({ "name": name });
                self.ask_skill(SkillAsk::Done("exported", name), "code:skill-export", arg);
            }
            Skilled::Delete(name, scope) => {
                self.question = Some(Question {
                    words: self.skill_say("confirmDelete", &name),
                    yes: self.skill_t("delete2"),
                    sure: Sure::Skill(name, scope),
                });
            }
            Skilled::On(name, on) => {
                if on {
                    s.off.remove(&name);
                } else {
                    s.off.insert(name);
                }
                let mut off: Vec<_> = s.off.iter().collect();
                off.sort();
                let arg = json!({ "skillsOff": off });
                self.ask_skill(SkillAsk::Off, "code:set-settings", arg);
            }
            Skilled::Scope(scope) => match &mut s.draft {
                Some(d) => d.scope = scope,
                None => s.scope = scope,
            },
            Skilled::Change(part, to) => {
                if let Some(d) = &mut s.draft {
                    d.change(part, to);
                }
            }
            Skilled::Write => self.write_skill(),
            Skilled::Save => {
                let Some(d) = &s.draft else { return };
                let (name, arg) = d.save();
                self.ask_skill(SkillAsk::Done("saved", name), "code:skill-save", arg);
            }
            Skilled::Back => s.draft = None,
        }
    }

    pub(crate) fn delete_skill(&self, name: String, scope: Whose) {
        let arg = json!({ "name": name, "scope": scope.id() });
        self.ask_skill(SkillAsk::Done("deleted", name), "code:skill-delete", arg);
    }

    fn open_skill(&mut self, scope: Whose, text: SkillText, previous: Option<String>, customizes: Option<String>, cx: &mut Cx<Msg>) {
        self.skills.forms += 1;
        self.skills.draft = Some(Draft::new(scope, text, previous, customizes));
        cx.reveal("skill-title");
    }

    fn write_skill(&mut self) {
        let Some(model) = self.model().map(|m| m.id.clone()) else { return };
        let form = self.skills.forms;
        let Some(command) = self.skills.draft.as_mut().and_then(|d| d.write(&model, "code")) else {
            return;
        };
        self.ask_skill(SkillAsk::Written(form), COMMAND, json!(command));
    }

    pub(crate) fn skill_answered(&mut self, ask: SkillAsk, project: &str, answer: Result<Value, String>, cx: &mut Cx<Msg>) {
        if self.skills.of.as_deref() != Some(project) {
            return;
        }
        let s = &mut self.skills;
        match (ask, answer) {
            (SkillAsk::Written(form), answer) => {
                if let Some(d) = s.draft.as_mut().filter(|_| s.forms == form) {
                    d.written(answer);
                }
            }
            (SkillAsk::List, Ok(all)) => s.all = serde_json::from_value(all).unwrap_or_default(),
            (SkillAsk::Off, Ok(settings)) => {
                s.off = serde_json::from_value(settings["skillsOff"].clone()).unwrap_or_default();
                self.read_skills();
            }
            (SkillAsk::Text(source), Ok(v)) => {
                let Ok(text) = serde_json::from_value::<SkillText>(v) else { return };
                let name = Some(text.name.clone());
                match source {
                    Whose::BuiltIn => self.open_skill(Whose::Project, text, None, name, cx),
                    _ => self.open_skill(source, text, name, None, cx),
                }
            }
            (SkillAsk::Done(words, name), Ok(done)) => {
                if words == "saved" {
                    s.draft = None;
                }
                // Nothing when the user closed the file window.
                let closed = done.is_null() && matches!(words, "imported" | "exported");
                self.skills.note = (!closed).then(|| self.skill_say(words, &name));
                self.read_skills();
            }
            (ask, Err(e)) => {
                s.error = Some(e);
                cx.reveal("skills-error");
                // A switch goes back to what is so.
                if ask == SkillAsk::Off {
                    self.ask_skill(SkillAsk::List, "app:skills", json!({}));
                }
            }
        }
    }

    fn skill_t(&self, key: &str) -> String {
        self.words.t(&format!("code.skillsPanel.{key}"))
    }

    fn skill_say(&self, key: &str, name: &str) -> String {
        self.words.say(&format!("code.skillsPanel.{key}"), &[("name", name.into())])
    }

    pub(crate) fn skills_pane(&self, env: &Env) -> El<Msg> {
        let (t, s) = (&env.theme, &self.skills);
        if let Some(d) = &s.draft {
            return Form {
                t,
                w: &self.words,
                draft: d,
                error: s.error.as_ref(),
                model: self.model().is_some(),
                chat: false,
                act,
            }
            .draw()
            .grow()
            .scroll();
        }
        let say = |key: &str| self.skill_t(key);
        let new = row()
            .key("new-skill")
            .fixed()
            .min_h(36.0)
            .gap(6.0)
            .px(12.0)
            .radius(style::ROUND)
            .fill(t.accent)
            .color(t.on_accent)
            .role(Role::Button)
            .label(say("newSkill"))
            .target()
            .on_press(act(Skilled::New))
            .child(pic(Pic::Plus, 15.0))
            .child(body(say("newSkill")).weight(500.0));
        let import = |key: &str, words: &str, kind| edged(t, say(words), act(Skilled::Import(kind))).key(key.to_owned());
        let scopes = [(Whose::Project, "thisProject2"), (Whose::User, "allMyProjects")];
        let choices = scopes.map(|(f, name)| (say(name), act(Skilled::Scope(f)))).to_vec();
        let to = style::quiet_select_of(t, say("saveTo"), choices, usize::from(s.scope == Whose::User), 12.0, 16.0)
            .key("skills-scope")
            .ps(4.0)
            .min_h(32.0)
            .color(t.text);
        let to = row().gap(4.0).child(small(t, say("saveTo"))).child(to);
        let does = row()
            .wrap()
            .gap(8.0)
            .child(new)
            .child(import("import-zip", "importZip", "zip"))
            .child(import("import-folder", "importFolder", "folder"));
        // Beside them there is no room for it at any width the panel has.
        let head = col()
            .fixed()
            .align(Align::Stretch)
            .gap(8.0)
            .px(16.0)
            .py(12.0)
            .child(does)
            .child(row().justify(Justify::End).child(to));
        let said = match (&s.error, &s.note) {
            (Some(e), _) => Some(body(e.clone()).key("skills-error").color(t.danger).role(Role::Alert)),
            (_, Some(n)) => Some(body(n.clone()).color(t.muted).role(Role::Status)),
            _ => None,
        };
        let groups = [
            (Whose::Project, "project"),
            (Whose::User, "user"),
            (Whose::Mcp, "mcp"),
            (Whose::BuiltIn, "builtIn"),
        ];
        col()
            .key("skills")
            .grow()
            .align(Align::Stretch)
            .scroll()
            .child(head)
            .child(ui::divider(t))
            .maybe(said.map(|s| col().fixed().align(Align::Stretch).px(16.0).pt(12.0).child(s)))
            .child(
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .px(16.0)
                    .pt(12.0)
                    .child(note(t, say("theAgentSeesEvery"))),
            )
            .children(groups.into_iter().flat_map(|(from, title)| self.skill_group(t, from, title)))
    }

    fn skill_group(&self, t: &Theme, from: Whose, title: &str) -> Vec<El<Msg>> {
        let say = |key: &str| self.skill_t(key);
        let all = &self.skills.all;
        let rows: Vec<_> = all.iter().filter(|s| s.source == from).map(|s| self.skill_row(t, s)).collect();
        if rows.is_empty() && from == Whose::BuiltIn {
            return Vec::new();
        }
        let none = rows.is_empty().then(|| say(&format!("groups.{title}Empty")));
        let about = (from == Whose::Mcp && none.is_none()).then(|| say("mcpNote"));
        let name = say(&format!("groups.{title}"));
        let head = small(t, name.to_uppercase())
            .weight(500.0)
            .letter_spacing(style::WIDE)
            .role(Role::Heading)
            .label(name.clone());
        let section = col()
            .key(format!("skills-{}", from.id()))
            .fixed()
            .align(Align::Stretch)
            .px(16.0)
            .py(12.0)
            .child(head.margin(0.0, 0.0, 4.0, 0.0))
            .maybe(about.map(|s| col().align(Align::Stretch).py(4.0).child(note(t, s))))
            .maybe(none.map(|s| col().align(Align::Stretch).py(4.0).child(small(t, s))))
            .child(col().align(Align::Stretch).role(Role::List).label(name).children(rows));
        vec![section, ui::divider(t)]
    }

    fn skill_row(&self, t: &Theme, s: &Skill) -> El<Msg> {
        let (own, name) = (matches!(s.source, Whose::Project | Whose::User), &s.name);
        let replaced = s.source == Whose::BuiltIn && self.skills.all.iter().any(|o| o.source != Whose::BuiltIn && o.name == *name);
        let server = (s.source == Whose::Mcp).then(|| {
            let server = name.split(':').next().unwrap_or_default();
            let words = self.words.say("code.skillsPanel.fromServer", &[("server", server.into())]);
            row()
                .fixed()
                .px(8.0)
                .radius(style::ROUND)
                .border(1.0, t.border)
                .child(text(words).font_size(11.0).line_height(1.5).color(t.muted))
        });
        let about = match () {
            () if replaced => self.skill_t("replacedByYourOwn"),
            () if s.description.is_empty() => self.skill_t("noDescription"),
            () => s.description.clone(),
        };
        let words = col()
            .grow()
            .align(Align::Stretch)
            .child(
                row()
                    .wrap()
                    .gap(8.0)
                    .child(text(format!("/{name}")).mono().font_size(13.0).line_height(1.5))
                    .maybe(server),
            )
            .child(note(t, about));
        let does = |id: &str, p: Pic, says: &str, hint: &str, what: Skilled| {
            round(t, p, 14.0, self.skill_say(says, name), act(what))
                .key(format!("{id}-skill"))
                .size(32.0, 32.0)
                .tooltip(self.skill_t(hint))
        };
        let hint = if s.source == Whose::BuiltIn {
            "customizeSavesACopy"
        } else {
            "edit2"
        };
        let edit = (s.source != Whose::Mcp).then(|| does("edit", Pic::Edit, "edit", hint, Skilled::Edit(name.clone(), s.source)));
        let export = own.then(|| does("export", Pic::Download, "export", "exportAsZip", Skilled::Export(name.clone())));
        let delete =
            own.then(|| does("delete", Pic::Trash, "delete", "delete2", Skilled::Delete(name.clone(), s.source)).hover_color(t.danger));
        let on = !self.skills.off.contains(name);
        let switch = (!replaced).then(|| style::switch(t, on, self.skill_say("on", name), act(Skilled::On(name.clone(), !on))));
        row()
            .key(format!("{}:{name}", s.source.id()))
            .role(Role::ListItem)
            .align(Align::Start)
            .gap(8.0)
            .py(8.0)
            .child(words)
            .maybe(edit)
            .maybe(export)
            .maybe(delete)
            .maybe(switch)
    }
}

impl Form<'_> {
    fn say(&self, key: &str) -> String {
        self.w.t(&format!("code.skillsPanel.{key}"))
    }

    pub fn draw(&self) -> El<Msg> {
        let (t, d, act) = (self.t, self.draft, self.act);
        let say = |key: &str| self.say(key);
        let hint = |code: &'static str, chat: &'static str| if self.chat { chat } else { code };
        let field = |key: &str, value: &str, name: &str, hint: &str, part: Blank| {
            style::blank(t, value, say(name), say(hint))
                .key(key.to_owned())
                .radius(12.0)
                .px(12.0)
                .py(8.0)
                .focus_border(t.accent)
                .on_input(move |s| act(Skilled::Change(part, s)))
        };
        let named = |name: &str, field: El<Msg>| col().fixed().align(Align::Stretch).gap(4.0).child(small(t, say(name))).child(field);
        let title = match (&d.previous, &d.customizes) {
            (Some(p), _) => self.w.say("code.skillsPanel.edit3", &[("previous", p.into())]),
            (_, Some(name)) => self.w.say("code.skillsPanel.customize", &[("name", name.into())]),
            _ => say("newSkill"),
        };
        let name = field(
            "skill-name",
            &d.text.name,
            "nameWhatYouType",
            hint("release", "mealPlan"),
            Blank::Name,
        )
        .mono();
        let about = field(
            "skill-description",
            &d.text.description,
            "descriptionTheAgentReads",
            hint("cutAReleaseBump", "planAWeekOf"),
            Blank::Description,
        );
        let text = field(
            "skill-body",
            &d.text.body,
            "instructions",
            hint("n1ReadChangelogMd", "n1AskAboutDiet"),
            Blank::Body,
        )
        .multiline()
        .mono()
        .font_size(13.0)
        .line_height(20.0 / 13.0);
        let scopes = [
            (Whose::Project, "thisProjectNeuralgtrSkills"),
            (Whose::User, "allMyProjectsNeuralgtr"),
        ];
        let choices = scopes.map(|(f, name)| (say(name), act(Skilled::Scope(f)))).to_vec();
        let to = (d.previous.is_none() && !self.chat).then(|| {
            let pick = style::pick(t, say("saveTo"), choices, usize::from(d.scope == Whose::User));
            named("saveTo", pick.key("skill-scope").radius(12.0).px(12.0).color(t.muted))
        });
        let error = self.error.cloned();
        let buttons = row()
            .fixed()
            .justify(Justify::End)
            .gap(8.0)
            .child(
                style::plain_button(t, say("cancel"), act(Skilled::Back))
                    .key("skill-back")
                    .weight(400.0)
                    .px(12.0)
                    .min_h(36.0),
            )
            .child(style::main_button(t, say("save"), act(Skilled::Save)).key("skill-save").min_h(36.0));
        col()
            .key("skill-form")
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .child(body(title).key("skill-title").weight(500.0))
            .maybe(self.model.then(|| self.writer()))
            .child(named("nameWhatYouType", name))
            .child(named("descriptionTheAgentReads", about))
            .maybe(to)
            .child(
                col()
                    .grow()
                    .min_h(if self.chat { 276.0 } else { 256.0 })
                    .align(Align::Stretch)
                    .gap(4.0)
                    .child(small(t, say("instructions")))
                    .child(text.grow()),
            )
            .maybe(error.map(|e| body(e).key("skills-error").color(t.danger).role(Role::Alert)))
            .child(buttons)
    }

    /// Where the model writes it from what the user asks for.
    fn writer(&self) -> El<Msg> {
        let (t, d, act) = (self.t, self.draft, self.act);
        let say = |key: &str| self.say(key);
        let has = !(d.text.body.trim().is_empty() && d.text.description.trim().is_empty());
        let (name, hint, go) = if has {
            ("askAiToChange", "eGAlsoAsk", "changeIt")
        } else {
            ("describeItAndLet", if self.chat { "eGPlanA" } else { "eGCutA" }, "writeIt")
        };
        let ask = style::blank(t, &d.ask, say(name), say(hint))
            .key("skill-ask")
            .multiline()
            .spelled()
            .radius(12.0)
            .px(12.0)
            .py(8.0)
            .focus_border(t.accent)
            .min_h(58.0)
            .when(d.writing, style::pale(1.0))
            .on_key(move |key, mods| (*key == Key::Enter && mods.primary()).then(|| act(Skilled::Write)))
            .on_input(move |s| act(Skilled::Change(Blank::Ask, s)));
        let state = say(if d.writing { "writing" } else { "youCanEditEverything" });
        let write = edged(t, say(if d.writing { "writing" } else { go }), act(Skilled::Write))
            .key("skill-write")
            .disabled(d.writing || d.ask.trim().is_empty());
        col()
            .fixed()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .radius(12.0)
            .border(1.0, t.border)
            .child(small(t, say(name)))
            .child(ask)
            .child(row().gap(8.0).child(small(t, state).grow()).child(write))
            .maybe(d.not_written.clone().map(|e| body(e).color(t.danger).role(Role::Alert)))
    }
}

/// A button with an edge, as high as those beside it here (`min-h-9 rounded-full border px-3 text-sm`).
fn edged(t: &Theme, words: String, press: Msg) -> El<Msg> {
    style::outline(t, words, press).min_h(36.0).px(12.0).hover_fill(hover(t))
}
