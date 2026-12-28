//! A project's automations: what the agent runs on a schedule while no one watches (`automations-dialog.tsx`,
//! `automation-fields.tsx`). Schedules, time zones and dates are put in words by the app's host (`app:automations`).

use std::collections::{HashMap, HashSet};

use everglass::prelude::*;
use ngtr_protocol::{Automation, HostCommand, Mode};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::foot::MODES;
use crate::sidebar::{Question, Sure};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;
use crate::words::Arg;

/// `MAX_RUNS_PER_DAY`, `MIN_INTERVAL_MINUTES` and `EVENT_QUIET_MS` in `web/src/lib/agent/automations.ts`.
const RUNS_A_DAY: usize = 24;
const LEAST_MINUTES: usize = 15;
const QUIET_SECONDS: usize = 30;

#[derive(Debug, Clone, PartialEq)]
pub enum Auto {
    /// The dialog of this project, or none.
    Open(Option<String>),
    New,
    Edit(String),
    /// Out of the form, without saving.
    Back,
    Change(Change),
    Save,
    Run(String),
    On(String, bool),
    Delete(String),
    /// Its runs, folded or not.
    Runs(String),
    Session(String),
    /// A minute later, while the form is open.
    Minute,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Name(String),
    Prompt(String),
    First(First),
    Command(String),
    Script(String),
    Mode(Mode),
    Worktree(bool),
    Schedule(Value),
}

/// What runs before the agent.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum First {
    Nothing,
    Command,
    Script,
}

/// How many names are offered under a field.
const OFFERED: usize = 100;

/// What the host was asked to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sent {
    Saved,
    Ran,
    Else,
}

#[derive(Clone)]
struct Draft {
    id: Option<String>,
    name: String,
    prompt: String,
    first: First,
    command: String,
    script: String,
    mode: Mode,
    worktree: bool,
    enabled: bool,
    schedule: Value,
}

/// `AutomationWords` in `web/src/lib/agent/automation-words.ts`.
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct InWords {
    list: HashMap<String, Line>,
    draft: Option<Meaning>,
    days: Vec<String>,
    time_zone: String,
    zones: Vec<String>,
}

#[derive(Default, Deserialize)]
struct Line {
    schedule: String,
    next: Option<String>,
    script: Option<String>,
    runs: Vec<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Meaning {
    Runs { words: String, runs: Vec<String> },
    Wrong { error: String },
}

#[derive(Default)]
pub(crate) struct Automations {
    /// The project whose dialog is open.
    project: Option<String>,
    draft: Option<Draft>,
    error: Option<String>,
    busy: bool,
    unfolded: HashSet<String>,
    said: InWords,
    /// The names of the MCP servers the project gets, once a schedule needs one.
    servers: Option<Vec<String>>,
    /// What was asked last, and how many times: only the latest answer counts.
    asked: Value,
    asks: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ran {
    status: String,
    session_id: Option<String>,
    branch: Option<String>,
    note: Option<String>,
}

fn word<'a>(a: &'a Automation, key: &str) -> &'a str {
    a.extra.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// Its latest runs, newest first. One made before they were kept has only its last.
fn runs(a: &Automation) -> Vec<Value> {
    match a.extra.get("history").and_then(Value::as_array) {
        Some(all) => all.clone(),
        None => a.extra.get("lastRun").filter(|r| r.is_object()).cloned().into_iter().collect(),
    }
}

impl Draft {
    fn new() -> Draft {
        Draft {
            id: None,
            name: String::new(),
            prompt: String::new(),
            first: First::Nothing,
            command: String::new(),
            script: String::new(),
            mode: Mode::AutoEdit,
            worktree: false,
            enabled: true,
            schedule: daily(),
        }
    }

    fn of(a: &Automation) -> Draft {
        let (command, script) = (word(a, "command").to_owned(), word(a, "script").to_owned());
        let mode = a.extra.get("mode").cloned().and_then(|m| serde_json::from_value(m).ok());
        Draft {
            id: Some(a.id.clone()),
            name: a.name.clone(),
            prompt: word(a, "prompt").to_owned(),
            first: match (script.is_empty(), command.is_empty()) {
                (false, _) => First::Script,
                (true, false) => First::Command,
                _ => First::Nothing,
            },
            command,
            script,
            mode: mode.unwrap_or(Mode::AutoEdit),
            worktree: a.extra.get("worktree") == Some(&Value::Bool(true)),
            enabled: a.enabled,
            schedule: a.extra.get("schedule").cloned().unwrap_or_else(daily),
        }
    }

    /// `AutomationInput`, with only the chosen one of the command and the script. The host checks it.
    fn input(&self, ctx: Value) -> Value {
        let mut made = json!({
            "name": self.name, "prompt": self.prompt, "mode": self.mode, "schedule": self.schedule,
            "enabled": self.enabled, "worktree": self.worktree, "ctx": ctx,
        });
        if let Some(id) = &self.id {
            made["id"] = json!(id);
        }
        match self.first {
            First::Nothing => {}
            First::Command => made["command"] = json!(self.command),
            First::Script => made["script"] = json!(self.script),
        }
        made
    }
}

fn daily() -> Value {
    json!({ "kind": "daily", "time": "09:00", "days": [1, 2, 3, 4, 5] })
}

/// The schedule with one part of it changed.
fn with(schedule: &Value, key: &str, value: impl Into<Value>) -> Change {
    let mut s = schedule.clone();
    s[key] = value.into();
    Change::Schedule(s)
}

fn change(c: Change) -> Msg {
    Msg::Auto(Auto::Change(c))
}

fn body(s: impl Into<String>) -> El<Msg> {
    text(s).font_size(14.0).line_height(10.0 / 7.0)
}

fn small(t: &Theme, s: impl Into<String>) -> El<Msg> {
    text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted)
}

/// A field under its name, its words as strong as the name.
fn named(name: String, field: El<Msg>) -> El<Msg> {
    col()
        .align(Align::Stretch)
        .gap(4.0)
        .child(body(name).weight(500.0))
        .child(field.weight(500.0))
}

impl Desk {
    pub(crate) fn auto(&mut self, what: Auto, cx: &mut Cx<Msg>) {
        match what {
            Auto::Open(project) => {
                self.automations = Automations {
                    project,
                    asks: self.automations.asks,
                    ..Automations::default()
                };
            }
            Auto::New => self.edit(Draft::new(), cx),
            Auto::Edit(id) => {
                if let Some(draft) = self.automation(&id).map(Draft::of) {
                    self.edit(draft, cx);
                }
            }
            Auto::Back => (self.automations.draft, self.automations.error) = (None, None),
            Auto::Change(c) => {
                let Some(d) = &mut self.automations.draft else { return };
                match c {
                    Change::Name(s) => d.name = s.chars().take(80).collect(),
                    Change::Prompt(s) => d.prompt = s,
                    Change::First(f) => d.first = f,
                    Change::Command(s) => d.command = s,
                    Change::Script(s) => d.script = s,
                    Change::Mode(m) => d.mode = m,
                    Change::Worktree(on) => d.worktree = on,
                    Change::Schedule(s) => d.schedule = s,
                }
            }
            Auto::Save => self.save_automation(),
            Auto::Run(id) => self.order(Sent::Ran, HostCommand::RunAutomation { id }),
            Auto::On(id, on) => {
                let Some(a) = self.automation(&id) else { return };
                let ctx = a.extra.get("ctx").cloned().unwrap_or_default();
                let mut draft = Draft::of(a);
                draft.enabled = on;
                let automation = draft.input(ctx);
                self.order(Sent::Else, HostCommand::SaveAutomation { automation });
            }
            Auto::Delete(id) => {
                let Some(a) = self.automation(&id) else { return };
                let words = self
                    .words
                    .say("code.automationsDialog.confirmDelete", &[("name", (&a.name).into())]);
                let yes = self.words.t("code.automationsDialog.delete");
                self.question = Some(Question {
                    words,
                    yes,
                    sure: Sure::Automation(id),
                });
            }
            Auto::Runs(id) => {
                if !self.automations.unfolded.remove(&id) {
                    self.automations.unfolded.insert(id);
                }
            }
            Auto::Session(id) => self.show_run(&id, cx),
            Auto::Minute => {
                if self.automations.draft.is_none() {
                    return;
                }
                // The next runs move on with the time.
                self.automations.asked = Value::Null;
                cx.after(60.0, Msg::Auto(Auto::Minute));
            }
        }
        self.automations_in_words();
    }

    fn edit(&mut self, draft: Draft, cx: &mut Cx<Msg>) {
        self.automations.draft = Some(draft);
        cx.focus("automation-name");
        cx.after(60.0, Msg::Auto(Auto::Minute));
    }

    pub(crate) fn delete_automation(&mut self, id: String) {
        self.order(Sent::Else, HostCommand::DeleteAutomation { id });
    }

    fn order(&mut self, sent: Sent, cmd: HostCommand) {
        if std::mem::replace(&mut self.automations.busy, true) {
            return;
        }
        self.automations.error = None;
        self.out(Out::Order(Tag::Automation(sent), cmd));
    }

    fn save_automation(&mut self) {
        let Some(draft) = self.automations.draft.clone() else { return };
        // An edited one keeps the model it was made with unless it's gone; a new one takes the one picked now.
        let was = draft.id.as_ref().and_then(|id| self.automation(id)?.extra.get("ctx").cloned());
        let Some(ctx) = was.or_else(|| self.automation_context()) else {
            return;
        };
        let automation = draft.input(ctx);
        self.order(Sent::Saved, HostCommand::SaveAutomation { automation });
    }

    pub(crate) fn automation_answered(&mut self, sent: Sent, answer: Result<Value, String>, cx: &mut Cx<Msg>) {
        self.automations.busy = false;
        match (sent, answer) {
            (_, Err(error)) => {
                self.automations.error = Some(error);
                // It is above the form, which may be scrolled past it.
                cx.reveal("automation-error");
            }
            (Sent::Saved, Ok(_)) => self.automations.draft = None,
            // The session it made. None when it only ran its command.
            (Sent::Ran, Ok(Value::String(id))) if self.automations.project.is_some() => self.show_run(&id, cx),
            _ => {}
        }
        self.automations_in_words();
    }

    fn show_run(&mut self, id: &str, cx: &mut Cx<Msg>) {
        self.automations.project = None;
        self.automations.draft = None;
        self.show(id.into(), cx);
    }

    fn automation(&self, id: &str) -> Option<&Automation> {
        self.view.automations.iter().find(|a| a.id == id)
    }

    /// The open project's.
    fn listed_automations(&self) -> impl Iterator<Item = &Automation> {
        let project = self.automations.project.as_deref();
        let of = |a: &Automation| a.extra.get("ctx")?["project"]["id"].as_str().map(str::to_owned);
        self.view
            .automations
            .iter()
            .filter(move |a| project.is_some() && of(a).as_deref() == project)
    }

    fn automation_context(&self) -> Option<Value> {
        let id = self.automations.project.as_ref()?;
        let project = self.projects.iter().find(|p| p.id == *id)?;
        serde_json::to_value(self.context_in(project)?).ok()
    }

    /// Asks the host for the words of what is shown, when that changed.
    pub(crate) fn automations_in_words(&mut self) {
        if self.automations.project.is_none() {
            return;
        }
        let list: Vec<Value> = self
            .listed_automations()
            .map(|a| {
                let at: Vec<Value> = runs(a).iter().map(|r| r["at"].clone()).collect();
                let mut one = json!({ "id": a.id, "schedule": a.extra.get("schedule"), "nextAt": a.next_at, "runs": at });
                if !word(a, "script").is_empty() {
                    one["script"] = json!(word(a, "script"));
                }
                one
            })
            .collect();
        let schedule = self.automations.draft.as_ref().map(|d| d.schedule.clone());
        if schedule.as_ref().is_some_and(|s| s["kind"] == "event") && self.automations.servers.is_none() {
            self.automations.servers = Some(Vec::new());
            let project = self.automations.project.clone().unwrap_or_default();
            let ask = json!({ "project": project });
            self.out(Out::Call(Tag::AutomationServers(project), "code:mcp-servers", Some(ask)));
        }
        let ask = json!({ "list": list, "draft": schedule });
        if ask == self.automations.asked {
            return;
        }
        self.automations.asked = ask.clone();
        self.automations.asks += 1;
        self.out(Out::Call(Tag::AutomationWords(self.automations.asks), "app:automations", Some(ask)));
    }

    pub(crate) fn automation_words(&mut self, ask: u64, words: Value) {
        if ask == self.automations.asks {
            self.automations.said = serde_json::from_value(words).unwrap_or_default();
        }
    }

    pub(crate) fn automation_servers(&mut self, project: &str, answer: &Value) {
        if self.automations.project.as_deref() != Some(project) {
            return;
        }
        let mut names: Vec<String> = Vec::new();
        for list in [&answer["user"], &answer["project"]["servers"]] {
            for name in list.as_array().into_iter().flatten().filter_map(|s| s["name"].as_str()) {
                if !names.iter().any(|n| n == name) {
                    names.push(name.to_owned());
                }
            }
        }
        self.automations.servers = Some(names);
    }

    pub(crate) fn automations_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let t = &env.theme;
        let id = self.automations.project.as_ref()?;
        let project = self.projects.iter().find(|p| p.id == *id)?;
        let title = self.auto_say("automationsIn", &[("name", (&project.name).into())]);
        let shut = Msg::Auto(Auto::Open(None));
        let name = self.words.say("ui.modal.close", &[("value", (&title.to_lowercase()).into())]);
        let head = row()
            .fixed()
            .gap(8.0)
            .px(24.0)
            .pt(20.0)
            .pb(4.0)
            .child(
                text(title.clone())
                    .font_size(18.0)
                    .letter_spacing(style::tight(18.0))
                    .line_height(28.0 / 18.0)
                    .weight(600.0)
                    .truncate()
                    .grow()
                    .role(Role::Heading),
            )
            .child(
                round(t, Pic::Close, 16.0, name, shut.clone())
                    .key("close-automations")
                    .size(32.0, 32.0),
            );
        let ready = self.automation_context().is_some();
        let about = self.auto_say("theAgentRunsThese", &[("maxRunsPerDay", RUNS_A_DAY.into())]);
        let wide = style::dialog_width(env.size.width, 576.0);
        let inside = col()
            .key("automations-body")
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(8.0)
            .pb(24.0)
            .scroll()
            .child(body(about).color(t.muted))
            .maybe((!ready).then(|| body(self.auto_t("pickAModelFirst")).color(t.danger)))
            .maybe(
                self.automations
                    .error
                    .clone()
                    .map(|e| body(e).key("automation-error").color(t.danger).role(Role::Alert)),
            );
        let inside = match &self.automations.draft {
            Some(draft) => inside.child(self.automation_form(t, draft, wide >= 576.0, ready)),
            None => self.automation_list(t, inside, ready),
        };
        let card = style::over(t, col())
            .key("automations")
            .role(Role::Dialog)
            .label(title)
            .align(Align::Stretch)
            .w(wide)
            .max_h(env.size.height as f32 * 0.85)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
            .clip()
            .on_dismiss(shut)
            .child(head)
            .child(inside);
        Some(
            row()
                .key("automations-behind")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .center()
                .fill(Color::BLACK.with_alpha(0.4))
                .glass(style::BEHIND)
                .child(card),
        )
    }

    fn auto_t(&self, key: &str) -> String {
        self.words.t(&format!("code.automationsDialog.{key}"))
    }

    fn auto_say(&self, key: &str, args: &[(&str, Arg)]) -> String {
        self.words.say(&format!("code.automationsDialog.{key}"), args)
    }

    fn automation_list(&self, t: &Theme, inside: El<Msg>, ready: bool) -> El<Msg> {
        let all: Vec<&Automation> = self.listed_automations().collect();
        let first = if !self.view.loaded {
            Some(body(self.auto_t("loading")).color(t.muted).pulse(2.0, 0.0))
        } else if all.is_empty() {
            let hint = text(self.auto_t("emptyHint"))
                .font_size(12.0)
                .line_height(20.0 / 12.0)
                .text_center()
                .color(t.muted)
                .max_w(384.0);
            Some(
                style::dashes(col())
                    .align(Align::Center)
                    .gap(8.0)
                    .px(24.0)
                    .py(32.0)
                    .radius(16.0)
                    .border(1.0, t.border)
                    .child(pic(Pic::Clock, 22.0).color(t.muted))
                    .child(body(self.auto_t("noAutomationsInThis")).weight(500.0))
                    .child(hint),
            )
        } else {
            let rows = all.iter().enumerate().map(|(i, a)| {
                col()
                    .key(a.id.clone())
                    .align(Align::Stretch)
                    .role(Role::ListItem)
                    .maybe((i > 0).then(|| ui::divider(t)))
                    .child(self.one_automation(t, a))
            });
            Some(col().align(Align::Stretch).role(Role::List).children(rows))
        };
        let new = style::ink_button(t, self.auto_t("newAutomation"), Msg::Auto(Auto::New))
            .key("new-automation")
            .disabled(!ready);
        inside.maybe(first).child(row().child(new))
    }

    fn one_automation(&self, t: &Theme, a: &Automation) -> El<Msg> {
        let said = self.automations.said.list.get(&a.id);
        let act = |what: fn(String) -> Auto| Msg::Auto(what(a.id.clone()));
        let hears = a.extra.get("listening");
        let deaf = hears.and_then(|l| l["error"].as_str()).filter(|_| a.enabled);
        let mut stands = said.map(|s| s.schedule.clone()).unwrap_or_default();
        stands += &match said.and_then(|s| s.next.clone()) {
            _ if !a.enabled => self.auto_t("off"),
            Some(next) => self.auto_say("next", &[("when", (&next).into())]),
            None if hears.is_some_and(|l| l["ok"] == true) => self.auto_t("listening"),
            None => String::new(),
        };
        if a.extra.get("worktree") == Some(&Value::Bool(true)) {
            stands += &self.auto_t("ownWorktree");
        }
        let line = |s: String| small(t, format!("$ {s}")).mono().truncate().pt(2.0);
        let command = Some(word(a, "command")).filter(|c| !c.is_empty()).map(str::to_owned);
        let about = col()
            .grow()
            .align(Align::Stretch)
            .child(text(a.name.clone()).font_size(15.0).line_height(1.5).weight(500.0).truncate())
            .child(body(stands).color(t.muted))
            .maybe(deaf.map(|e| {
                small(t, self.auto_say("notListening", &[("error", e.into())]))
                    .color(t.danger)
                    .pt(2.0)
            }))
            .maybe(said.and_then(|s| s.script.clone()).map(line))
            .maybe(command.map(line));
        let name = self.auto_say("on", &[("name", (&a.name).into())]);
        let on = style::wide_switch(t, a.enabled, name, Msg::Auto(Auto::On(a.id.clone(), !a.enabled)));
        let buttons = row()
            .wrap()
            .gap(8.0)
            .child(
                style::outline(t, self.auto_t("runNow"), act(Auto::Run))
                    .key("run")
                    .when(self.automations.busy, style::pale(1.0)),
            )
            .child(style::outline(t, self.auto_t("edit"), act(Auto::Edit)).key("edit"))
            .child(
                style::outline(t, self.auto_t("delete"), act(Auto::Delete))
                    .key("delete")
                    .color(t.danger),
            );
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .py(12.0)
            .child(row().align(Align::Start).gap(12.0).child(about).child(on))
            .child(self.automation_runs(t, a, said))
            .child(buttons)
    }

    /// How its latest runs ended, newest first.
    fn automation_runs(&self, t: &Theme, a: &Automation, said: Option<&Line>) -> El<Msg> {
        let all: Vec<Ran> = runs(a).into_iter().filter_map(|r| serde_json::from_value(r).ok()).collect();
        let Some(last) = all.first() else {
            return small(t, self.auto_t("noRunsYet"));
        };
        let when = |i: usize| said.and_then(|s| s.runs.get(i)).cloned().unwrap_or_default();
        let mark = |status: &str| {
            let mark = match status {
                "started" => row().fixed().size(10.0, 10.0).radius(5.0).fill(t.accent).pulse(2.0, 0.0),
                "done" => pic(Pic::Check, 14.0).color(style::change(t).0),
                "failed" => pic(Pic::Alert, 14.0).color(t.danger),
                _ => pic(Pic::Forward, 14.0).color(t.muted),
            };
            row().fixed().center().size(14.0, 14.0).child(mark)
        };
        let open = self.automations.unfolded.contains(&a.id);
        let short = self.auto_say("lastRunShort", &[("status", (&last.status).into()), ("when", (&when(0)).into())]);
        let count = self.auto_say("history", &[("count", all.len().into())]);
        let head = row()
            .key("runs")
            .gap(8.0)
            .min_h(40.0)
            .px(12.0)
            .py(6.0)
            .target()
            .role(Role::Button)
            .label(format!("{short}, {count}"))
            .expanded(open)
            .on_press(Msg::Auto(Auto::Runs(a.id.clone())))
            .child(mark(&last.status))
            .child(small(t, short).truncate().grow())
            .child(small(t, count).color(t.text).fixed())
            .child(pic(if open { Pic::Fold } else { Pic::Down }, 12.0).color(t.muted));
        let rows = all.iter().enumerate().map(|(i, r)| {
            let status = self.auto_say("runStatus", &[("status", (&r.status).into())]);
            let line = rich(vec![
                Span::new(status + " ").color(t.text),
                Span::new(format!("· {}", when(i))).color(t.muted),
            ])
            .font_size(12.0)
            .line_height(4.0 / 3.0);
            let ink = if r.status == "failed" { t.danger } else { t.muted };
            let about = col()
                .grow()
                .align(Align::Stretch)
                .child(line)
                .maybe(r.note.clone().map(|n| small(t, n).color(ink)))
                .maybe(r.branch.clone().map(|b| small(t, b).mono().truncate()));
            let kept = r.session_id.as_ref().filter(|id| self.view.sessions.contains_key(id.as_str()));
            let show = kept.map(|id| {
                row()
                    .key("open-run")
                    .fixed()
                    .min_h(28.0)
                    .px(10.0)
                    .radius(14.0)
                    .hover_fill(hover(t))
                    .target()
                    .role(Role::Button)
                    .label(self.auto_say("openRun", &[("when", (&when(i)).into())]))
                    .on_press(Msg::Auto(Auto::Session(id.clone())))
                    .child(small(t, self.auto_t("open")).color(t.text))
            });
            col()
                .key(i.to_string())
                .align(Align::Stretch)
                .role(Role::ListItem)
                .child(ui::divider(t))
                .child(
                    row()
                        .align(Align::Start)
                        .gap(8.0)
                        .px(12.0)
                        .py(8.0)
                        .child(mark(&r.status))
                        .child(about)
                        .maybe(show),
                )
        });
        let list = open.then(|| {
            col()
                .key("all-runs")
                .align(Align::Stretch)
                .max_h(256.0)
                .scroll()
                .role(Role::List)
                .children(rows)
        });
        col()
            .align(Align::Stretch)
            .radius(12.0)
            .border(1.0, t.border)
            .child(head)
            .maybe(list)
    }

    fn automation_form(&self, t: &Theme, d: &Draft, wide: bool, ready: bool) -> El<Msg> {
        let say = |key: &str| self.auto_t(key);
        let field = |key: &str, value: &str, name: String, hint: String, to: fn(String) -> Change| {
            style::blank(t, value, name, hint)
                .key(key.to_owned())
                .on_input(move |s| change(to(s)))
        };
        let name = field("automation-name", &d.name, say("name"), say("nightlyTests"), Change::Name);
        let prompt = field(
            "automation-prompt",
            &d.prompt,
            say("whatTheAgentDoes"),
            say("runTheTestsIf"),
            Change::Prompt,
        )
        .multiline()
        .spelled()
        .min_h(112.0);
        let firsts = [
            (First::Nothing, Pic::Sparkle, "nothing", "nothing"),
            (First::Command, Pic::Terminal, "aCommand", "command"),
            (First::Script, Pic::File, "aScript", "script"),
        ]
        .map(|(f, p, title, hint)| {
            let hint = say(&format!("firstHints.{hint}"));
            card(t, p, say(title), hint, d.first == f, Change::First(f))
        });
        let code = |key: &str, value: &str, hint: &str, to: fn(String) -> Change| {
            let hint = say(&format!("{hint}Hint"));
            let example = say(&format!("{key}Example"));
            let line = field(&format!("automation-{key}"), value, say(key), example, to)
                .mono()
                .font_size(13.0)
                .line_height(1.5);
            col().align(Align::Stretch).gap(4.0).child(line).child(small(t, hint))
        };
        let first = match d.first {
            First::Nothing => None,
            First::Command => Some(code("command", &d.command, "command", Change::Command)),
            First::Script => Some(code("script", &d.script, "script", Change::Script)),
        };
        let kind = d.schedule["kind"].as_str().unwrap_or_default();
        let zone = &self.automations.said.time_zone;
        let kinds = [
            ("daily", Pic::Clock, "atATimeOf", daily()),
            (
                "every",
                Pic::Refresh,
                "everySoManyMinutes",
                json!({ "kind": "every", "minutes": 60 }),
            ),
            (
                "cron",
                Pic::Code,
                "cronSchedule",
                json!({ "kind": "cron", "expression": "0 9 * * 1-5", "timeZone": if zone.is_empty() { "UTC" } else { zone } }),
            ),
            (
                "event",
                Pic::Bolt,
                "onAnEvent",
                json!({ "kind": "event", "server": "", "on": "resource", "uri": "" }),
            ),
        ]
        .map(|(id, p, title, new)| {
            let hint = self.auto_say(&format!("whenHints.{id}"), &[("count", LEAST_MINUTES.into())]);
            // The one that is on keeps what was typed.
            let schedule = if id == kind { d.schedule.clone() } else { new };
            card(t, p, say(title), hint, id == kind, Change::Schedule(schedule))
        });
        let modes: Vec<_> = MODES.iter().filter(|(m, _)| *m != Mode::Plan).collect();
        let on = modes.iter().position(|(m, _)| *m == d.mode).unwrap_or(1);
        let choices = modes
            .iter()
            .map(|(m, name)| (self.words.t(name), change(Change::Mode(m.clone()))))
            .collect();
        let mode = named(say("mode"), style::pick(t, say("mode"), choices, on).key("automation-mode"));
        let own = row()
            .align(Align::Start)
            .gap(12.0)
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(body(say("inItsOwnWorktree")).weight(500.0))
                    .child(small(t, say("eachRunWorksIn"))),
            )
            .child(style::wide_switch(
                t,
                d.worktree,
                say("inItsOwnWorktree"),
                change(Change::Worktree(!d.worktree)),
            ));
        let with_model = self.model().filter(|_| ready).map(|m| {
            let whose = m.listing["provider"]["label"].as_str();
            let whose = whose.map(|w| format!(" ({w})")).unwrap_or_default();
            let runs = self.auto_say("runsWith", &[("model", (&m.title).into())]);
            small(t, format!("{runs}{whose}{}", say("theModelPickedNow")))
        });
        let save = say(if d.id.is_some() { "save" } else { "addAutomation" });
        let buttons = row()
            .wrap()
            .justify(Justify::End)
            .gap(8.0)
            .pt(4.0)
            .child(style::outline(t, say("cancel"), Msg::Auto(Auto::Back)).key("automation-back"))
            .child(
                style::ink_button(t, save, Msg::Auto(Auto::Save))
                    .key("automation-save")
                    .disabled(self.automations.busy || !ready),
            );
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(named(say("name"), name))
            .child(named(say("whatTheAgentDoes"), prompt))
            .child(cards(say("runFirst"), if wide { 3 } else { 2 }, firsts))
            .maybe(first)
            .child(cards(say("when"), 2, kinds))
            .maybe(self.schedule_fields(t, &d.schedule, wide))
            .maybe(self.meaning(t, kind == "event"))
            .child(mode)
            .child(own)
            .maybe(with_model)
            .child(buttons)
    }

    fn schedule_fields(&self, t: &Theme, s: &Value, wide: bool) -> Option<El<Msg>> {
        let say = |key: &str| self.auto_t(key);
        let part = |key: &'static str, name: &str| {
            let whole = s.clone();
            style::blank(t, s[key].as_str().unwrap_or_default(), say(name), String::new())
                .key(format!("schedule-{key}"))
                .on_input(move |v| change(with(&whole, key, v)))
        };
        // What can be typed there, those with what is typed in them.
        let listed = |key: &'static str, name: &str, all: &[String]| {
            let typed = s[key].as_str().unwrap_or_default().to_lowercase();
            let fit = all.iter().filter(|c| c.to_lowercase().contains(&typed)).take(OFFERED);
            let fit: Vec<String> = fit.filter(|c| c.to_lowercase() != typed).cloned().collect();
            let (t, whole, name_of) = (*t, s.clone(), say(name));
            part(key, name).role(Role::ComboBox).suggests(move || {
                let lines = fit.iter().map(|c| {
                    row()
                        .fixed()
                        .min_h(32.0)
                        .px(10.0)
                        .radius(8.0)
                        .hover_fill(hover(&t))
                        .target()
                        .role(Role::ListBoxOption)
                        .label(c.clone())
                        .on_press(change(with(&whole, key, c.clone())))
                        .child(body(c.clone()).truncate())
                });
                let menu = crate::chats_view::menu(&t, name_of.clone(), 260.0).role(Role::ListBox).max_h(240.0);
                (!fit.is_empty()).then(|| menu.children(lines))
            })
        };
        let short = |field: El<Msg>| {
            if wide {
                row().child(field.w(144.0))
            } else {
                col().align(Align::Stretch).child(field)
            }
        };
        let beside = |a: El<Msg>, b: El<Msg>| {
            if wide {
                row().align(Align::Start).gap(8.0).child(a.grow()).child(b.grow())
            } else {
                col().align(Align::Stretch).gap(8.0).child(a).child(b)
            }
        };
        match s["kind"].as_str()? {
            "every" => {
                let whole = s.clone();
                let now = s["minutes"].as_u64().filter(|n| *n > 0);
                let field = style::blank(t, &now.map(|n| n.to_string()).unwrap_or_default(), say("minutes"), String::new())
                    .key("schedule-minutes")
                    .on_input(move |v| {
                        let digits: String = v.chars().filter(char::is_ascii_digit).take(5).collect();
                        change(with(&whole, "minutes", digits.parse::<u64>().unwrap_or(0)))
                    });
                Some(short(named(say("minutes"), field)))
            }
            "daily" => {
                let on: Vec<u64> = s["days"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
                let days = self.automations.said.days.iter().enumerate().map(|(i, name)| {
                    let i = i as u64;
                    let is = on.contains(&i);
                    let mut then: Vec<u64> = on.iter().copied().filter(|d| *d != i).collect();
                    if !is {
                        then.push(i);
                        then.sort_unstable();
                    }
                    row()
                        .key(format!("day-{i}"))
                        .center()
                        .min_h(40.0)
                        .min_w(48.0)
                        .px(12.0)
                        .radius(20.0)
                        .border(1.0, if is { t.text } else { t.border })
                        .when(is, |r| r.fill(t.text).color(t.background))
                        .when(!is, |r| r.hover_fill(hover(t)))
                        .target()
                        .role(Role::Button)
                        .checked(is)
                        .label(name.clone())
                        .on_press(change(with(s, "days", then)))
                        .child(body(name.clone()))
                });
                let days = row().wrap().gap(6.0).role(Role::Group).label(say("days")).children(days);
                let whole = s.clone();
                let put = move |v: String| change(with(&whole, "time", v));
                let time = s["time"].as_str().unwrap_or_default();
                let time = crate::when::time(t, &self.words, &say("time"), part("time", "time"), time, put);
                let time = short(named(say("time"), time));
                Some(col().align(Align::Stretch).gap(12.0).child(time).child(days))
            }
            "cron" => Some(
                col()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .child(beside(
                        named(
                            say("cronExpression"),
                            part("expression", "cronExpression").mono().font_size(13.0).line_height(1.5),
                        ),
                        named(say("timeZone"), listed("timeZone", "timeZone", &self.automations.said.zones)),
                    ))
                    .child(small(t, say("cronHint"))),
            ),
            "event" => {
                let on = ["resource", "resources", "tools", "prompts"];
                let names = ["oneResource", "resourceList", "toolList", "promptList"];
                let at = on.iter().position(|o| s["on"] == *o).unwrap_or(0);
                let choices = on.iter().zip(names).map(|(o, name)| {
                    let mut new = json!({ "kind": "event", "server": s["server"], "on": o });
                    if *o == "resource" {
                        new["uri"] = json!("");
                    }
                    (say(name), change(Change::Schedule(new)))
                });
                let what = style::pick(t, say("whatChanges"), choices.collect(), at).key("schedule-on");
                let uri = (at == 0).then(|| {
                    named(
                        say("resourceAddress"),
                        part("uri", "resourceAddress").mono().font_size(13.0).line_height(1.5),
                    )
                });
                Some(
                    col()
                        .align(Align::Stretch)
                        .gap(8.0)
                        .child(beside(
                            named(
                                say("server"),
                                listed("server", "server", self.automations.servers.as_deref().unwrap_or_default()),
                            ),
                            named(say("whatChanges"), what),
                        ))
                        .maybe(uri)
                        .child(small(t, say("eventHint"))),
                )
            }
            _ => None,
        }
    }

    /// What the schedule means before it is saved, or what is wrong with it.
    fn meaning(&self, t: &Theme, event: bool) -> Option<El<Msg>> {
        let at = |s: String| text(s).font_size(12.0).line_height(20.0 / 12.0).color(t.muted);
        let card = col()
            .key("schedule-meaning")
            .align(Align::Stretch)
            .px(12.0)
            .py(10.0)
            .radius(12.0)
            .fill(t.surface)
            .role(Role::Status);
        Some(match self.automations.said.draft.as_ref()? {
            Meaning::Wrong { error } => card.child(
                row()
                    .align(Align::Start)
                    .gap(8.0)
                    .child(row().fixed().pt(2.0).child(pic(Pic::Alert, 14.0).color(style::WAITS)))
                    .child(at(error.clone()).grow()),
            ),
            Meaning::Runs { words, .. } if event => {
                let args = [("seconds", QUIET_SECONDS.into()), ("minutes", LEAST_MINUTES.into())];
                card.gap(2.0)
                    .child(body(words.clone()).weight(500.0))
                    .child(at(self.auto_say("eventPreview", &args)))
            }
            Meaning::Runs { words, runs } => {
                let runs = runs.iter().map(|r| {
                    row()
                        .gap(8.0)
                        .child(pic(Pic::Clock, 12.0).color(t.muted))
                        .child(body(r.clone()).grow())
                });
                card.gap(2.0)
                    .child(body(words.clone()).weight(500.0))
                    .child(small(t, self.auto_t("nextRuns")).margin(4.0, 0.0, 0.0, 0.0))
                    .children(runs)
            }
        })
    }
}

fn cards<const N: usize>(name: String, columns: usize, all: [El<Msg>; N]) -> El<Msg> {
    col()
        .align(Align::Stretch)
        .gap(6.0)
        .role(Role::RadioGroup)
        .label(name.clone())
        .child(body(name).weight(500.0))
        .child(grid(columns).gap(8.0).children(all))
}

/// One of a few choices, with a line on what it does (`Choices`).
fn card(t: &Theme, p: Pic, title: String, hint: String, on: bool, to: Change) -> El<Msg> {
    let (soft, _) = style::soft(t);
    col()
        .align(Align::Stretch)
        .gap(2.0)
        .p(12.0)
        .radius(12.0)
        .border(1.0, if on { t.accent } else { t.border })
        .when(on, |c| c.fill(soft.with_alpha(soft.components[3] * 0.4)))
        .when(!on, |c| c.hover_fill(hover(t)))
        .role(Role::RadioButton)
        .checked(on)
        .label(title.clone())
        .on_press(change(to))
        .child(
            row()
                .gap(8.0)
                .child(pic(p, 14.0).color(t.muted))
                .child(body(title).weight(500.0).grow()),
        )
        .child(small(t, hint))
}
