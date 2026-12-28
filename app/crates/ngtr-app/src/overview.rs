//! The Inspector's first tab (`Overview` in `components/code/inspector.tsx`): what the session is doing, what it may
//! do, its project and its figures.

use std::collections::HashMap;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_chat::CodeRule;
use ngtr_protocol::{Item as Said, SessionSettings, ToolStatus};
use ngtr_session::{Stats, activity, display_path, stats};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::code_share::Linking;
use crate::connectors_settings::Signing;
use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::foot::MODES;
use crate::plugged::Plug;
use crate::rows::rewind_menu;
use crate::rules::{self, Change, Draft};
use crate::sidebar::Do;
use crate::style::{self, Pic, hover, pic};
use crate::talk::{call_named, doing};

/// How often the commands in the background are read again while there are any.
const EVERY: f64 = 3.0;
/// How long a new name waits for more letters before it is kept.
const TYPING: f64 = 1.0;

/// Something about the project that the host is asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fact {
    Instructions,
    Git,
    Hooks,
    Servers,
    Background,
    Rules,
}

#[derive(Debug, Clone, PartialEq)]
pub enum About {
    /// Reads the commands in the background again.
    Look,
    Title(String),
    /// Keeps the name, unless more was typed since this many changes.
    Keep(Option<u32>),
    Computer(bool),
    /// Shown on the user's other devices.
    Devices(bool),
    /// Asks again before the project's hooks run, or its servers start.
    Forget(Fact),
    Restart,
    /// Signs in to this MCP server, or out of it.
    SignIn(String, bool),
    Plugin(Plug),
    /// Fills in a plugin's prompt.
    Prompt(String),
    /// Goes to the message a checkpoint was saved for.
    Jump(String),
    /// The project's permission rules.
    Rule(Change),
    /// Saves the session as a file; with `true` without secrets, file contents and paths, fit to share.
    Save(bool),
}

/// `HookList` and `McpServerList` in sessions.ts.
#[derive(Deserialize)]
struct Extras {
    user: Vec<Extra>,
    project: Option<Theirs>,
    /// The approved hooks are others now, or gone: automations wait for the user.
    #[serde(default)]
    changed: bool,
}
#[derive(Deserialize)]
struct Theirs {
    #[serde(alias = "hooks", alias = "servers")]
    all: Vec<Extra>,
    error: Option<String>,
    trusted: bool,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct Extra {
    name: String,
    event: String,
    command: String,
    args: Vec<String>,
    url: Option<String>,
    #[serde(rename = "needsSignIn")]
    needs_sign_in: bool,
    #[serde(rename = "signedIn")]
    signed_in: bool,
}
#[derive(Deserialize)]
struct Command {
    id: String,
    command: String,
}

#[derive(Default)]
pub(crate) struct Facts {
    project: String,
    instructions: Option<bool>,
    git: Option<bool>,
    hooks: Option<Extras>,
    servers: Option<Extras>,
    /// How signing in to a server goes, by its name.
    signing: HashMap<String, Signing>,
    background: Vec<Command>,
    rules: Vec<CodeRule>,
    rule: Draft,
    /// A look at the commands in the background is on its way.
    looking: bool,
    /// What the commands in the background were last asked for.
    of: Option<(Arc<str>, usize, bool)>,
    stats: Stats,
    /// What the figures were worked out from.
    counted: Option<(Arc<str>, usize, bool)>,
    /// A name being typed for a session, and how often it changed.
    title: Option<(Arc<str>, String)>,
    typed: u32,
}

impl Desk {
    pub(crate) fn overview_shown(&self) -> bool {
        self.panel && self.tab == Panel::Overview
    }

    pub(crate) fn session_stats(&self) -> &Stats {
        &self.facts.stats
    }

    /// After every change of the session or the panel: works out again only what may be different.
    pub(crate) fn overview_changed(&mut self) {
        let Some(session) = self.session().cloned() else { return };
        let of = Some((session.id.clone(), session.items.len(), self.running()));
        // The message field shows them too.
        if self.facts.counted != of {
            self.facts.stats = stats(&session.items);
            self.facts.counted.clone_from(&of);
        }
        if !self.overview_shown() {
            self.facts.of = None;
            return;
        }
        let news = self.facts.of != of;
        // A turn may bring the project's hooks and tool servers, once the user says yes, and its files.
        let turned = self.facts.of.as_ref().map(|o| (&o.0, o.2)) != of.as_ref().map(|o| (&o.0, o.2));
        self.facts.of = of;
        let Some(project) = self.work_project() else { return };
        let new = self.facts.project != project;
        if new {
            self.facts = Facts {
                project,
                of: self.facts.of.take(),
                stats: std::mem::take(&mut self.facts.stats),
                counted: self.facts.counted.take(),
                title: self.facts.title.take(),
                typed: self.facts.typed,
                ..Facts::default()
            };
        }
        if turned || new {
            for fact in [Fact::Instructions, Fact::Git, Fact::Hooks, Fact::Servers, Fact::Rules] {
                self.ask_fact(fact);
            }
        }
        if news {
            self.ask_fact(Fact::Background);
        }
    }

    /// The host is another one now, or was away.
    pub(crate) fn forget_facts(&mut self) {
        self.facts.project.clear();
        self.facts.of = None;
        self.overview_changed();
    }

    fn ask_fact(&self, fact: Fact) {
        let project = &self.facts.project;
        let (channel, arg) = match fact {
            Fact::Instructions => ("code:instructions", json!({ "project": project })),
            Fact::Git => ("code:tool", json!({ "project": project, "name": "git_status", "args": {} })),
            Fact::Hooks => ("code:hooks", json!({ "project": project })),
            Fact::Servers => ("code:mcp-servers", json!({ "project": project })),
            Fact::Background => ("code:background-list", json!({ "project": project })),
            Fact::Rules => ("app:rules", json!({ "project": project })),
        };
        self.out(Out::Call(Tag::Fact(fact, project.clone()), channel, Some(arg)));
    }

    /// Null for what couldn't be read: it stays open, as in the web app.
    pub(crate) fn have_fact(&mut self, fact: Fact, project: &str, value: Value, cx: &mut Cx<Msg>) {
        let f = &mut self.facts;
        if f.project != project {
            return;
        }
        match fact {
            Fact::Instructions => f.instructions = Some(value.as_str().is_some_and(|s| !s.trim().is_empty())),
            Fact::Git => f.git = value["output"].as_str().map(|s| !s.contains("not a git repository")),
            Fact::Hooks => f.hooks = serde_json::from_value(value).ok(),
            Fact::Servers => f.servers = serde_json::from_value(value).ok(),
            Fact::Rules => f.rules = serde_json::from_value(value).unwrap_or_default(),
            Fact::Background => {
                f.background = serde_json::from_value(value).unwrap_or_default();
                if !f.background.is_empty() && !std::mem::replace(&mut f.looking, true) {
                    cx.after(EVERY, Msg::About(About::Look));
                }
            }
        }
    }

    pub(crate) fn about(&mut self, what: About, cx: &mut Cx<Msg>) {
        let Some(id) = self.open.clone() else { return };
        let project = self.facts.project.clone();
        let set = |set: SessionSettings| self.set(&id, set);
        match what {
            About::Look => {
                self.facts.looking = false;
                if self.overview_shown() {
                    self.ask_fact(Fact::Background);
                }
            }
            About::Title(s) => {
                self.facts.title = Some((id, s));
                self.facts.typed += 1;
                cx.after(TYPING, Msg::About(About::Keep(Some(self.facts.typed))));
            }
            About::Keep(typed) => {
                if typed.is_some_and(|n| n != self.facts.typed) {
                    return;
                }
                // The session it was typed for, even when another one is open by now.
                if let Some((id, title)) = self.facts.title.take().filter(|t| !t.1.trim().is_empty()) {
                    let title = Some(title.trim().to_owned());
                    self.set(
                        &id,
                        SessionSettings {
                            title,
                            ..Default::default()
                        },
                    );
                }
            }
            About::Computer(on) => set(SessionSettings {
                computer: Some(on),
                ..Default::default()
            }),
            About::Devices(on) => set(SessionSettings {
                local: Some(!on),
                ..Default::default()
            }),
            About::Forget(fact) => {
                let channel = if fact == Fact::Hooks {
                    "code:hooks-untrust"
                } else {
                    "code:mcp-untrust"
                };
                self.out(Out::Call(Tag::Forgot(fact), channel, Some(json!({ "project": project }))));
            }
            About::SignIn(name, sign_out) => {
                self.facts.signing.insert(name.clone(), Signing::Waiting);
                let arg = json!({ "project": project, "name": name, "signOut": sign_out });
                self.out(Out::Call(Tag::SigningIn(project, name), "code:mcp-sign-in", Some(arg)));
            }
            About::Plugin(what) => self.plug(what),
            About::Prompt(words) => {
                self.drafts.insert(id, words);
                cx.focus("message");
            }
            About::Restart => self.out(Out::Call(Tag::Done, "code:mcp-restart", Some(json!({ "project": project })))),
            About::Rule(what) => {
                let mut arg = json!({ "project": project });
                if let Change::Remove(rule) = what {
                    arg["remove"] = json!(rule);
                } else if let Some((effect, target)) = self.facts.rule.change(what) {
                    arg["add"] = json!({ "effect": effect, "target": target });
                } else {
                    return;
                }
                self.out(Out::Call(Tag::Rule(project), "app:rules", Some(arg)));
            }
            About::Save(strip) => {
                let arg = json!({ "id": id, "strip": strip });
                self.out(Out::Call(Tag::Done, "app:session-save", Some(arg)));
            }
            About::Jump(checkpoint) => {
                let items = self.session().map(|s| &s.items[..]).unwrap_or_default();
                let at = items.iter().position(|i| i.id() == checkpoint);
                let message = at.and_then(|i| items.get(i + 1)).map(|i| i.id());
                if let Some(row) = self.talk.rows.iter().position(|r| Some(r.id()) == message) {
                    cx.reveal_row("transcript", row);
                }
            }
        }
    }

    pub(crate) fn forgot(&self, fact: Fact) {
        self.ask_fact(fact);
    }

    pub(crate) fn signed_in(&mut self, project: &str, name: String, answer: Result<Value, String>) {
        if self.facts.project != project {
            return;
        }
        match answer {
            Ok(_) => {
                self.facts.signing.remove(&name);
                self.ask_fact(Fact::Servers);
            }
            Err(error) => {
                self.facts.signing.insert(name, Signing::Failed(error));
            }
        }
    }

    pub(crate) fn overview(&self, t: &Theme) -> Option<El<Msg>> {
        let session = self.session()?;
        let project = self.shown_project(session);
        let sections = [
            Some(self.status(t)),
            self.subagents_section(t),
            self.running_now(t),
            Some(self.permissions(t)),
            project.map(|p| self.about_project(t, p)),
            Some(self.figures(t)),
            self.tasks_section(t),
            Some(self.checkpoints(t)),
            (!self.away()).then(|| self.project_rules(t)),
        ];
        let inside = col()
            .align(Align::Stretch)
            .children(sections.into_iter().flatten())
            .children(self.plugin_sections(t))
            .child(self.last(t, &session.id));
        Some(col().key("overview").grow().align(Align::Stretch).scroll().child(inside))
    }

    fn say(&self, key: &str) -> String {
        self.words.t(&format!("code.inspector.{key}"))
    }

    fn status(&self, t: &Theme) -> El<Msg> {
        let waits = self
            .open
            .as_ref()
            .and_then(|id| self.view.running.get(id))
            .is_some_and(|r| r.pending.is_some());
        let running = self.running();
        let key = match (waits, running, self.facts.stats.turns) {
            (true, ..) => "waiting",
            (_, true, _) => "working",
            (.., 0) => "notStarted",
            _ => "done",
        };
        let dot = row().fixed().size(10.0, 10.0).radius(5.0);
        let dot = if waits {
            dot.fill(style::WAITS)
        } else if running {
            dot.fill(t.accent).pulse(2.0, 0.0)
        } else {
            dot.fill(t.muted)
        };
        let stop = running.then(|| {
            let words = self.say("stop");
            row()
                .key("overview-stop")
                .fixed()
                .center()
                .min_h(32.0)
                .px(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(Msg::Stop)
                .child(body(words))
        });
        let line = row()
            .gap(10.0)
            .child(dot)
            .child(body(self.say(&format!("sessionStatus.{key}"))).weight(500.0).grow())
            .maybe(stop);
        let model = self
            .model()
            .map_or_else(|| body(self.say("nonePicked")), |m| body(m.title.clone()).truncate());
        let model = fact(t, self.say("model"), model);
        let place = small(self.destination()).color(t.muted);
        let under = col().align(Align::Stretch).pt(12.0).gap(4.0).child(model).child(place);
        section(t, self.say("status"), [line, under])
    }

    fn subagents_section(&self, t: &Theme) -> Option<El<Msg>> {
        Some(section(t, self.say("subagents"), [self.subagent_tree(t)?]))
    }

    /// The calls being run, commands in the background and helper sessions. Nothing there: nothing shown.
    fn running_now(&self, t: &Theme) -> Option<El<Msg>> {
        let session = self.session()?;
        let line = |icon, inside: El<Msg>| {
            let icon = row()
                .fixed()
                .size(16.0, 18.0)
                .center()
                .color(style::soft(t).1)
                .child(pic(icon, 14.0));
            row()
                .align(Align::Start)
                .gap(10.0)
                .role(Role::ListItem)
                .child(icon)
                .child(inside.grow())
        };
        let lines = || col().align(Align::Stretch);
        let note = |key: &str| small(self.say(key)).color(t.muted).truncate();
        let calls = session.items.iter().filter_map(|i| match &**i {
            Said::Tool(c) if self.running() && c.name != "task" && c.status == ToolStatus::Running => Some(c),
            _ => None,
        });
        let calls = calls.map(|c| {
            line(
                Pic::Terminal,
                lines().child(body(call_named(&self.words, &c.name, &c.args)).truncate()),
            )
            .key(c.id.clone())
        });
        let background = self.facts.background.iter().map(|c| {
            let inside = lines().child(mono(c.command.clone()).truncate()).child(note("backgroundCommand"));
            line(Pic::Terminal, inside).key(format!("background-{}", c.id))
        });
        let sessions = self.view.sessions.values();
        let helpers = sessions.filter(|s| s.lead.as_deref() == Some(&*session.id));
        let helpers = helpers.filter_map(|s| Some((s, self.view.running.get(&s.id)?))).map(|(s, run)| {
            let title = self.title(&s.title);
            let doing = doing(&self.words, &activity(s, Some(&**run)));
            let inside = lines()
                .role(Role::Button)
                .label(title.clone())
                .allow(everglass::Rule::SmallTarget, "three lines of text, also in the sidebar")
                .on_press(Msg::Open(s.id.clone()))
                .child(body(title).truncate())
                .child(style::shimmer(t, small(doing).truncate()))
                .child(note("helperSession"));
            line(Pic::Bubble, inside).key(format!("helper-{}", s.id))
        });
        let all: Vec<_> = calls.chain(background).chain(helpers).collect();
        (!all.is_empty()).then(|| {
            let list = col().align(Align::Stretch).gap(10.0).role(Role::List).children(all);
            section(t, self.say("runningNow"), [list])
        })
    }

    fn permissions(&self, t: &Theme) -> El<Msg> {
        let mode = self.session().map(|s| &s.mode);
        let (soft, _) = style::soft(t);
        let cards = MODES.iter().map(|(m, name)| {
            let on = mode == Some(m);
            let (label, hint) = (self.words.t(name), self.words.t(&format!("{name}Hint")));
            let ring = if on { t.accent } else { t.muted };
            let dot = row()
                .fixed()
                .size(14.0, 14.0)
                .radius(7.0)
                .border(2.0, ring)
                .when(on, |d| d.fill(t.accent));
            row()
                .align(Align::Start)
                .gap(12.0)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, if on { t.accent } else { t.border })
                .when(on, |r| r.fill(soft.with_alpha(soft.components[3] * 0.4)))
                .when(!on, |r| r.hover_fill(hover(t)))
                .role(Role::RadioButton)
                .checked(on)
                .label(label.clone())
                .on_press(Msg::Mode(m.clone()))
                .child(col().fixed().pt(4.0).child(dot))
                .child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .child(body(label).weight(500.0))
                        .child(small(hint).color(t.muted)),
                )
        });
        let name = self.say("permissions");
        let list = col()
            .align(Align::Stretch)
            .gap(4.0)
            .role(Role::RadioGroup)
            .label(name.clone())
            .children(cards);
        section(t, name, [list])
    }

    fn about_project(&self, t: &Theme, p: &ngtr_protocol::Project) -> El<Msg> {
        let say = |key: &str| self.say(key);
        let to = |what: Do| Msg::Project(p.id.clone(), what);
        let switch = |words: &str, on: bool, name: &str, press: Msg, can: bool| {
            let words = body(say(words)).color(t.muted).grow();
            row()
                .gap(12.0)
                .child(words)
                .child(style::off(style::switch(t, on, say(name), press), !can, 0.4))
        };
        let folder = row()
            .key("overview-folder")
            .gap(8.0)
            .px(12.0)
            .py(8.0)
            .radius(12.0)
            .border(1.0, t.border)
            .child(pic(Pic::Folder, 16.0).color(t.muted))
            .child(mono(display_path(&p.root)).line_height(1.5).grow())
            .when(!self.away(), |r| {
                r.hover_fill(hover(t))
                    .target()
                    .role(Role::Button)
                    .label(format!("{}: {}", say("showInFinder"), display_path(&p.root)))
                    .on_press(to(Do::Reveal))
                    .color(t.muted)
                    .hover_color(t.text)
                    .child(small(say("showInFinder")).fixed())
            });
        let boxed = self.sandboxed(p);
        let sandbox = if self.sandbox {
            let words = if boxed { "onCommandsWriteOnly" } else { "offCommandsRunAs" };
            switch(words, boxed, "sandboxForCommands", to(Do::Sandbox(!boxed)), !self.away())
        } else {
            body(say("notOnThisSystem")).color(t.muted)
        };
        let words = if p.network { "commandsCanReachThe" } else { "offForCommands" };
        let network = switch(
            words,
            p.network,
            "networkForCommands",
            to(Do::Network(!p.network)),
            boxed && !self.away(),
        );
        let session = self.session();
        let computer = session.is_none_or(|s| s.computer != Some(false));
        let words = if computer { "onTerminalAndFiles" } else { "offOnlyThisFolder" };
        let computer = switch(words, computer, "computerAccess", Msg::About(About::Computer(!computer)), true);
        let shown = session.is_none_or(|s| s.local != Some(true));
        let words = if shown { "onYourOtherDevices" } else { "keptToThisComputer" };
        let devices = switch(words, shown, "showOnOtherDevices", Msg::About(About::Devices(!shown)), true);
        let known = |fact: Option<bool>, yes: &str, no: &str| body(fact.map_or_else(|| "…".to_owned(), |f| say(if f { yes } else { no })));
        let instructions = known(self.facts.instructions, "foundReadBeforeEvery", "noneAtTheRoot");
        let git = known(self.facts.git, "aGitRepository", "notAGitRepository");
        section(
            t,
            say("project"),
            [
                folder.margin(0.0, 0.0, 8.0, 0.0),
                fact(t, say("sandbox"), sandbox),
                fact(t, say("network"), network),
                fact(t, say("computer"), computer),
            ]
            .into_iter()
            // Changed only at the computer the session is on.
            .chain((!self.away()).then(|| fact(t, say("otherDevices"), devices)))
            .chain([
                fact(t, say("agentsMd"), instructions),
                fact(t, say("git"), git),
                fact(t, say("hooks"), self.hooks(t)),
                fact(t, say("mcpServers"), self.servers(t)),
            ]),
        )
    }

    fn hooks(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        let Some(all) = &self.facts.hooks else {
            return body("…".into());
        };
        let count = [("count", all.user.len().into())];
        let own = (!all.user.is_empty()).then(|| w.say("code.inspector.ofYours", &count));
        let changed = || {
            all.changed.then(|| {
                let forget = self.link(t, "forgetApproval", About::Forget(Fact::Hooks));
                col()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .child(body(self.say("hooksChanged")))
                    .child(forget)
            })
        };
        let list = || col().align(Align::Stretch).gap(4.0);
        let Some(p) = &all.project else {
            let own = own.map_or_else(
                || self.say("none"),
                |own| w.say("code.inspector.settingsCode", &[("own", own.as_str().into())]),
            );
            return list().child(body(own)).maybe(changed());
        };
        if let Some(e) = &p.error {
            let error = body(w.say("code.inspector.neuralgtrHooksJson", &[("error", e.into())])).color(t.danger);
            return list().child(error).maybe(changed());
        }
        let there = [("length", p.all.len().into()), ("trusted", trusted(p))];
        let there = [Some(w.say("code.inspector.inNeuralgtrHooksJson", &there)), own]
            .into_iter()
            .flatten();
        let lines = p.all.iter().map(|h| code(format!("{}: {}", h.event, h.command)));
        let again = p.trusted.then(|| self.link(t, "askAgainBeforeThey2", About::Forget(Fact::Hooks)));
        list()
            .child(body(there.collect::<Vec<_>>().join("; ")).color(t.muted))
            .children(lines)
            .maybe(again)
            .maybe(changed())
    }

    fn servers(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        let Some(all) = &self.facts.servers else {
            return body("…".into());
        };
        let own: Vec<&str> = all.user.iter().map(|s| s.name.as_str()).collect();
        let mut words = if own.is_empty() {
            self.say("noneOfYoursSettings")
        } else {
            w.say("code.inspector.yours", &[("join", own.join(", ").as_str().into())])
        };
        let theirs = all.project.as_ref();
        let error = theirs.and_then(|p| p.error.clone());
        if let Some(p) = theirs.filter(|_| error.is_none()) {
            words += &w.say(
                "code.inspector.inTheProjectNeuralgtr",
                &[("length", p.all.len().into()), ("trusted", trusted(p))],
            );
        }
        let lines = theirs.into_iter().flat_map(|p| &p.all).map(|s| {
            let runs = || [std::slice::from_ref(&s.command), &s.args[..]].concat().join(" ");
            code(format!("{}: {}", s.name, s.url.clone().unwrap_or_else(runs)))
        });
        let trusted_ones = theirs.into_iter().filter(|p| p.trusted).flat_map(|p| &p.all);
        let sign_ins = all.user.iter().chain(trusted_ones).filter_map(|s| self.signing_in(t, s));
        let any = !own.is_empty() || theirs.is_some_and(|p| !p.all.is_empty());
        let links = row()
            .wrap()
            .gap(12.0)
            .maybe(any.then(|| self.link(t, "restartServers", About::Restart)))
            .maybe(
                theirs
                    .filter(|p| p.trusted)
                    .map(|_| self.link(t, "askAgainBeforeThey", About::Forget(Fact::Servers))),
            );
        col()
            .align(Align::Stretch)
            .gap(4.0)
            .child(body(words).color(t.muted))
            .maybe(error.map(|e| body(e).color(t.danger)))
            .children(lines)
            .children(sign_ins)
            .when(any, |c| c.child(links))
    }

    /// A remote server that wants a sign-in, or has one (`McpSignIn` in `mcp-settings.tsx`).
    fn signing_in(&self, t: &Theme, s: &Extra) -> Option<El<Msg>> {
        if s.url.is_none() || !(s.needs_sign_in || s.signed_in) {
            return None;
        }
        let say = |key: &str| self.words.t(&format!("settings.mcp.{key}"));
        let signing = self.facts.signing.get(&s.name);
        let press =
            |key: &str, out: bool| Self::underlined(t, say(key), About::SignIn(s.name.clone(), out)).key(format!("sign-{}", s.name));
        let state = match signing {
            Some(Signing::Waiting) => vec![small(say("finishSigningInIn")).color(t.muted).role(Role::Status)],
            _ if s.signed_in => vec![small(say("signedIn")).color(t.muted), press("signOut", true)],
            _ => vec![small(say("needsYouToSign")).color(t.danger), press("signIn", false)],
        };
        let failed = match signing {
            Some(Signing::Failed(error)) => Some(small(error.clone()).color(t.danger).role(Role::Alert)),
            _ => None,
        };
        let line = row().wrap().gap(8.0).child(small(s.name.clone()).mono()).children(state);
        Some(col().align(Align::Stretch).child(line).maybe(failed))
    }

    pub(crate) fn link(&self, t: &Theme, key: &str, what: About) -> El<Msg> {
        Self::underlined(t, self.say(key), what)
    }

    fn underlined(t: &Theme, words: String, what: About) -> El<Msg> {
        row()
            .align_self(Align::Start)
            .role(Role::Button)
            .label(words.clone())
            .allow(everglass::Rule::SmallTarget, "a link in a line of facts")
            .on_press(Msg::About(what))
            .color(t.muted)
            .hover_color(t.text)
            .child(rich(vec![Span::new(words).underline()]).font_size(12.0).line_height(4.0 / 3.0))
    }

    /// The session's name and figures.
    fn figures(&self, t: &Theme) -> El<Msg> {
        let (w, s) = (&self.words, &self.facts.stats);
        let say = |key: &str| self.say(key);
        let with = |key: &str, args: &[(&str, crate::words::Arg)]| w.say(&format!("code.inspector.{key}"), args);
        let session = self.session();
        let typed = self
            .facts
            .title
            .as_ref()
            .filter(|(id, _)| self.open.as_ref() == Some(id))
            .map(|(_, s)| s.clone());
        let title = typed.unwrap_or_else(|| session.map(|s| s.title.clone()).unwrap_or_default());
        let name = input(title)
            .key("session-name")
            .label(say("sessionName"))
            .on_input(|s| Msg::About(About::Title(s)))
            .on_submit(Msg::About(About::Keep(None)))
            .font_size(14.0)
            .line_height(10.0 / 7.0)
            .min_h(36.0)
            .px(12.0)
            .py(8.0)
            .radius(8.0)
            .border(1.0, t.border)
            .focus_border(t.text.with_alpha(0.4))
            .target();
        let count = |key: &str, n: usize| fact(t, say(key), body(n.to_string()));
        let more = |n: usize, rest: Option<(String, Color)>| {
            let rest = rest.map(|(s, c)| Span::new(format!(" {s}")).color(c));
            rich(std::iter::once(Span::new(n.to_string())).chain(rest).collect())
                .font_size(14.0)
                .line_height(10.0 / 7.0)
        };
        let edits = [("reads", s.reads.into()), ("edits", s.edits.into())];
        let calls = more(s.tool_calls, (s.tool_calls > 0).then(|| (with("readsEdits", &edits), t.muted)));
        let failed = [("failedCommands", s.failed_commands.into())];
        let commands = more(s.commands, (s.failed_commands > 0).then(|| (with("failed", &failed), t.danger)));
        let n = |n: u64| crate::words::Arg::Number(i64::try_from(n).unwrap_or(i64::MAX));
        let used = (s.input + s.output > 0).then(|| {
            let mut words = vec![Span::new(with("inOut", &[("input", n(s.input)), ("output", n(s.output))]))];
            if s.cached > 0 {
                let round = (s.cached * 200 + s.input) / (s.input * 2).max(1);
                words.push(Span::new(format!(" {}", with("fromCache", &[("round", n(round))]))).color(t.muted));
            }
            fact(
                t,
                say("tokensUsed"),
                rich(words).font_size(14.0).line_height(10.0 / 7.0).even_figures(),
            )
        });
        let started = s.started_at.map_or_else(|| say("notYet"), |at| self.ago(at));
        let rows = [
            Some(name.margin(0.0, 0.0, 8.0, 0.0)),
            Some(fact(t, say("started"), body(started))),
            Some(count("messages", s.turns)),
            Some(fact(t, say("toolCalls"), calls)),
            Some(count("filesSaved", s.files_changed)),
            Some(fact(t, say("commands"), commands)),
            (s.subagents > 0).then(|| count("subagents", s.subagents)),
            (s.errors > 0).then(|| fact(t, say("errors"), body(s.errors.to_string()).color(t.danger))),
            used,
            (s.subagent_tokens > 0).then(|| {
                fact(
                    t,
                    say("bySubagents"),
                    body(with("tokenCount", &[("tokens", n(s.subagent_tokens))])).even_figures(),
                )
            }),
            Some(self.window_bar(t)),
        ];
        section(t, say("session"), rows.into_iter().flatten())
    }

    /// How full the model's window is, and of what.
    fn window_bar(&self, t: &Theme) -> El<Msg> {
        let (w, s) = (&self.words, &self.facts.stats);
        let used = s.tokens();
        let size = self.model().and_then(|m| usize::try_from(m.context).ok()).unwrap_or(0);
        let part = if size > 0 { (used as f32 / size as f32).min(1.0) } else { 0.0 };
        let value = |key: &str, n: usize| w.say(&format!("code.inspector.{key}"), &[("value", n.into())]);
        let words = value("about", used) + &if size > 0 { value("ofTokens", size) } else { self.say("tokens") };
        let name = self.say("context");
        let two = |left: El<Msg>, right: String| {
            row()
                .gap(12.0)
                .child(left.truncate().grow())
                .child(small(right).even_figures().fixed())
        };
        let full = part.max(0.02);
        let bar = row()
            .h(6.0)
            .radius(3.0)
            .clip()
            .fill(t.border)
            .role(Role::ProgressIndicator)
            .label(format!("{name}: {words}"))
            .child(
                row()
                    .h(6.0)
                    .radius(3.0)
                    .share(full)
                    .fill(if part > 0.85 { t.danger } else { t.accent }),
            )
            .child(row().share(1.0 - full));
        let parts = s.parts.iter().map(|(part, tokens)| {
            let share = (tokens * 200 + used) / (used * 2).max(1);
            let name = w.say("code.inspector.contextPart", &[("part", (*part).into())]);
            let of = w.say(
                "code.inspector.contextShare",
                &[("tokens", (*tokens).into()), ("share", share.into())],
            );
            two(small(name).color(t.muted), of).role(Role::ListItem)
        });
        col()
            .align(Align::Stretch)
            .pt(12.0)
            .child(two(small(name).color(t.muted), words).color(t.muted))
            .child(bar.margin(4.0, 0.0, 8.0, 0.0))
            .child(col().align(Align::Stretch).gap(2.0).role(Role::List).children(parts))
            .child(
                col()
                    .align(Align::Stretch)
                    .pt(8.0)
                    .child(small(self.say("whenItFillsThe")).color(t.muted)),
            )
    }

    fn tasks_section(&self, t: &Theme) -> Option<El<Msg>> {
        let tasks = self.task_lines(t)?;
        Some(section(
            t,
            self.say("taskList"),
            [col().align(Align::Stretch).role(Role::List).children(tasks)],
        ))
    }

    fn checkpoints(&self, t: &Theme) -> El<Msg> {
        let items = self.session().map(|s| &s.items[..]).unwrap_or_default();
        let saved = items
            .iter()
            .rev()
            .filter_map(|i| if let Said::Checkpoint(c) = &**i { Some(c) } else { None });
        let rows: Vec<_> = saved
            .map(|c| {
                let jump = row()
                    .grow()
                    .min_h(36.0)
                    .role(Role::Button)
                    .label(
                        self.words
                            .say("code.inspector.showInTheConversation", &[("label", (&c.label).into())]),
                    )
                    .on_press(Msg::About(About::Jump(c.id.clone())))
                    .child(body(c.label.clone()).truncate());
                row()
                    .key(format!("saved-{}", c.id))
                    .min_h(36.0)
                    .gap(8.0)
                    .role(Role::ListItem)
                    .child(jump)
                    .child(small(self.ago(c.at)).color(t.muted).fixed())
                    .maybe((!self.running()).then(|| rewind_menu(t, &self.words, &c.id, true)))
            })
            .collect();
        let list = if rows.is_empty() {
            body(self.say("eachMessageSavesOne")).color(t.muted)
        } else {
            col().align(Align::Stretch).role(Role::List).children(rows)
        };
        section(t, self.say("checkpoints"), [list])
    }

    /// The project's rules after a change, or why there was none.
    pub(crate) fn rules_changed(&mut self, project: &str, answer: Result<Value, String>) {
        if self.facts.project != project {
            return;
        }
        match answer {
            Ok(rules) => {
                let rules: Vec<CodeRule> = serde_json::from_value(rules).unwrap_or_default();
                // Taking one out leaves what is being typed.
                if rules.len() >= self.facts.rules.len() {
                    self.facts.rule.added();
                }
                self.facts.rules = rules;
            }
            Err(why) => self.facts.rule.refused(why),
        }
    }

    /// The agent wrote a rule down, after an "always allow".
    pub(crate) fn rules_told(&self) {
        if !self.facts.project.is_empty() {
            self.ask_fact(Fact::Rules);
        }
    }

    fn project_rules(&self, t: &Theme) -> El<Msg> {
        let about = small(self.say("theLastRuleThat")).color(t.muted);
        let empty = self.say("noneYetAlwaysAllow");
        let go = |what| Msg::About(About::Rule(what));
        let list = rules::editor(t, &self.words, &self.facts.rules, &self.facts.rule, empty, go);
        section(t, self.say("permissionRules"), [about, list])
    }

    fn last(&self, t: &Theme, id: &Arc<str>) -> El<Msg> {
        let button = |key: &str, p: Pic, words: &str, press: Msg| {
            let words = self.say(words);
            row()
                .key(key)
                .min_w(0.0)
                .min_h(36.0)
                .gap(8.0)
                .px(12.0)
                .radius(18.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(press)
                .child(pic(p, 14.0))
                .child(body(words).min_w(0.0))
        };
        let link = button("overview-link", Pic::Share, "shareLink", Msg::Linking(Linking::Open)).tooltip(self.say("shareLinkHint"));
        let save = |key, words, hint, strip| button(key, Pic::Download, words, Msg::About(About::Save(strip))).tooltip(self.say(hint));
        col()
            .align(Align::Stretch)
            .gap(4.0)
            .px(16.0)
            .py(16.0)
            .child(row().child(link))
            .child(row().child(save("overview-save", "exportSession", "theWholeSessionTo", false)))
            .child(row().child(save("overview-save-clean", "exportToShareNo", "secretsFileContentsAnd", true)))
            .child(row().child(button("overview-delete", Pic::Trash, "deleteSession", Msg::Delete(id.clone())).color(t.danger)))
    }

    /// `ago` in `web/src/lib/agent/stats.ts`.
    fn ago(&self, at: i64) -> String {
        let minutes = usize::try_from((crate::chats::now() - at) / 60_000).unwrap_or_default();
        let (key, count) = match minutes {
            0 => return self.words.t("common.ago.justNow"),
            1..60 => ("minutes", minutes),
            60..1440 => ("hours", (minutes + 30) / 60),
            _ => {
                let zone = self.chats.state.as_ref().map_or(0, |s| s.zone);
                return self.words.named_date(at + zone * 60_000);
            }
        };
        self.words.say(&format!("common.ago.{key}"), &[("count", count.into())])
    }
}

fn trusted(p: &Theirs) -> crate::words::Arg {
    (if p.trusted { "true" } else { "false" }).into()
}

pub(crate) fn body(s: String) -> El<Msg> {
    text(s).font_size(14.0).line_height(10.0 / 7.0)
}
pub(crate) fn small(s: String) -> El<Msg> {
    text(s).font_size(12.0).line_height(4.0 / 3.0)
}
fn mono(s: String) -> El<Msg> {
    text(s).mono().font_size(13.0).line_height(10.0 / 7.0)
}
fn code(s: String) -> El<Msg> {
    text(s.clone()).mono().font_size(12.0).line_height(10.0 / 7.0).truncate().tooltip(s)
}

/// A titled block with a line under it (`section.tsx`).
pub(crate) fn section(t: &Theme, title: String, inside: impl IntoIterator<Item = El<Msg>>) -> El<Msg> {
    let name = small(title.to_uppercase())
        .weight(500.0)
        .letter_spacing(style::WIDE)
        .color(t.muted)
        .role(Role::Heading)
        .label(title);
    let inside = col()
        .align(Align::Stretch)
        .px(16.0)
        .py(16.0)
        .child(col().align(Align::Stretch).pb(10.0).child(name))
        .children(inside);
    col().align(Align::Stretch).child(inside).child(ui::divider(t))
}

/// A name, and what is so.
fn fact(t: &Theme, name: String, value: El<Msg>) -> El<Msg> {
    row()
        .min_h(32.0)
        .gap(12.0)
        .child(body(name).color(t.muted).fixed().w(112.0))
        .child(value.grow())
}
