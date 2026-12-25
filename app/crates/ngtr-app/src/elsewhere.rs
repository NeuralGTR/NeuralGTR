//! Code on another computer, over SSH or in WSL (docs/product/remote.md#projects-over-ssh-and-in-wsl): `elsewhere.tsx`
//! and `elsewhere-dialog.tsx`. The host holds the connection and sends the window's calls there (`app-host/elsewhere.ts`);
//! the window shows how it is going, and keeps this computer's tabs until the user comes back.

use everglass::prelude::*;
use ngtr_session::Tabs;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::Frame;
use crate::style::{self, Pic, ROUND, hover, pic};
use crate::view::round;

/// Where Code works, as the host tells it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Place {
    /// The computer as the host names it; it is only given back.
    target: Value,
    name: String,
    link: Option<Link>,
    on: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Link {
    status: String,
    trouble: String,
    detail: String,
    plan: Option<Plan>,
    sent: f64,
}

#[derive(Debug, Clone, Deserialize)]
struct Plan {
    node: String,
    dir: String,
    size: f64,
    version: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct Choices {
    recent: Vec<Value>,
    ssh: Vec<String>,
    wsl: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
struct Listing {
    path: String,
    home: String,
    parent: Option<String>,
    folders: Vec<String>,
    more: bool,
}

/// What the host is asked, with the number of the question: only the last one's answer counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AwayAsk {
    Place,
    Choices,
    Forgot,
    Folder(u64),
    Open(u64),
    Models,
    Command,
    /// Its answer comes as news of the connection.
    Told,
}

#[derive(Debug, Clone)]
pub enum Away {
    Show,
    Close,
    Typed(String),
    /// To the address typed.
    Connect,
    To(Value),
    Forget(Value),
    /// Another computer than the one being connected to.
    Other,
    Install,
    Path(String),
    Go(String),
    Open,
    Back,
}

#[derive(Default)]
pub(crate) struct Elsewhere {
    place: Place,
    dialog: bool,
    choices: Option<Choices>,
    typed: String,
    bad: bool,
    asks: u64,
    /// The folder's path in the field.
    path: String,
    /// The folder being shown, once it is read, or why it can't be.
    folder: Option<Result<Listing, String>>,
    opening: bool,
    error: Option<String>,
    /// That computer has no models, and what adds one there.
    no_models: bool,
    command: String,
    /// This computer's tabs, whether it had any yet, and the project the user was in.
    left: Option<(Tabs, bool, Option<String>)>,
}

/// An address as `sshTarget` in `web/src/lib/elsewhere/target.ts` reads it. The host checks it again.
fn address(typed: &str) -> Option<Value> {
    let typed = typed.trim();
    let rest = typed.strip_prefix("ssh://").unwrap_or(typed);
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (host, port) = rest.split_once(':').map_or((rest, None), |(h, p)| (h, Some(p)));
    let fine = |part: &str, more: &str, most: usize| {
        let first = part.chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        first && part.len() <= most && part.chars().all(|c| c.is_ascii_alphanumeric() || more.contains(c))
    };
    let (user, name) = host.split_once('@').map_or((None, host), |(u, n)| (Some(u), n));
    if !fine(name, "_.-", 253) || user.is_some_and(|u| !fine(u, "_.+-", 64)) {
        return None;
    }
    match port {
        None => Some(json!({ "kind": "ssh", "host": host })),
        Some(p) => {
            let port = p.parse::<u16>().ok().filter(|n| *n > 0 && p.chars().all(|c| c.is_ascii_digit()))?;
            Some(json!({ "kind": "ssh", "host": host, "port": port }))
        }
    }
}

/// The computer's name for people (`targetName`), and as it is listed.
fn names(target: &Value) -> (String, String) {
    if target["kind"] == "wsl" {
        let name = target["distro"].as_str().unwrap_or_default().to_owned();
        return (name.clone(), name);
    }
    let host = target["host"].as_str().unwrap_or_default();
    let port = target["port"].as_u64().map(|p| format!(":{p}")).unwrap_or_default();
    (host.rsplit('@').next().unwrap_or(host).to_owned(), format!("{host}{port}"))
}

fn go(what: Away) -> Msg {
    Msg::Elsewhere(what)
}

fn body(words: String) -> El<Msg> {
    text(words).font_size(14.0).line_height(24.0 / 14.0)
}

impl Elsewhere {
    pub(crate) fn on(&self) -> bool {
        self.place.on
    }
}

impl Desk {
    /// Code works on another computer, where this one's folders, terminal and settings of a project aren't.
    pub(crate) fn away(&self) -> bool {
        self.elsewhere.place.on
    }

    /// This computer's tabs, to be kept for the next start. Without a project a window never starts by itself, and what the
    /// user opened in it is kept all the same.
    pub(crate) fn own_tabs(&self) -> Option<&Tabs> {
        let (tabs, started) = match &self.elsewhere.left {
            Some((tabs, started, _)) => (tabs, *started),
            None => (&self.tabs, self.started),
        };
        (started || !tabs.tabs.is_empty()).then_some(tabs)
    }

    fn ask_away(&self, ask: AwayAsk, channel: &'static str, arg: Value) {
        self.out(Out::Call(Tag::Away(ask), channel, Some(arg)));
    }

    pub(crate) fn ask_place(&self) {
        self.ask_away(AwayAsk::Place, "app:elsewhere", json!({}));
    }

    pub(crate) fn elsewhere(&mut self, what: Away, cx: &mut Cx<Msg>) {
        match what {
            Away::Show => {
                self.elsewhere.dialog = true;
                self.drawer = false;
                if self.away() { self.look_there(cx) } else { self.look_around(cx) }
            }
            // Closing it while connecting stops that; once connected, it only closes.
            Away::Close => {
                self.elsewhere.dialog = false;
                if !self.away() && !self.elsewhere.place.target.is_null() {
                    self.ask_away(AwayAsk::Told, "elsewhere:close", json!({}));
                }
            }
            Away::Typed(words) => (self.elsewhere.typed, self.elsewhere.bad) = (words, false),
            Away::Connect => match address(&self.elsewhere.typed) {
                Some(target) => self.elsewhere(Away::To(target), cx),
                None => self.elsewhere.bad = true,
            },
            Away::To(target) => self.ask_away(AwayAsk::Told, "elsewhere:connect", json!({ "target": target })),
            Away::Forget(target) => self.ask_away(AwayAsk::Forgot, "elsewhere:forget", json!({ "target": target })),
            Away::Other => {
                self.ask_away(AwayAsk::Told, "elsewhere:close", json!({}));
                self.look_around(cx);
            }
            Away::Install => self.ask_away(AwayAsk::Told, "elsewhere:install", json!({})),
            Away::Path(path) => self.elsewhere.path = path,
            Away::Go(path) => {
                let path = Some(path.trim()).filter(|p| !p.is_empty()).unwrap_or("~").to_owned();
                self.read_folder(&path);
            }
            Away::Open => {
                let e = &mut self.elsewhere;
                if let Some(Ok(at)) = e.folder.as_ref().filter(|_| !e.opening) {
                    let arg = json!({ "path": at.path });
                    e.asks += 1;
                    (e.opening, e.error) = (true, None);
                    let ask = AwayAsk::Open(e.asks);
                    self.ask_away(ask, "elsewhere:open-folder", arg);
                }
            }
            Away::Back => {
                self.elsewhere.dialog = false;
                self.ask_away(AwayAsk::Told, "elsewhere:close", json!({}));
            }
        }
    }

    /// The computers to choose from.
    fn look_around(&mut self, cx: &mut Cx<Msg>) {
        let e = &mut self.elsewhere;
        (e.choices, e.bad) = (None, false);
        e.typed.clear();
        self.ask_away(AwayAsk::Choices, "elsewhere:choices", json!({}));
        cx.focus("away-address");
    }

    /// Its folders, and whether the agent there has a model to work with.
    fn look_there(&mut self, cx: &mut Cx<Msg>) {
        let e = &mut self.elsewhere;
        (e.opening, e.error, e.no_models) = (false, None, false);
        "~".clone_into(&mut e.path);
        self.read_folder("~");
        self.ask_away(AwayAsk::Models, "code:models", json!({}));
        self.ask_away(AwayAsk::Command, "elsewhere:command", json!({ "what": "models" }));
        cx.focus("away-path");
    }

    fn read_folder(&mut self, path: &str) {
        let e = &mut self.elsewhere;
        e.asks += 1;
        (e.folder, e.error, e.opening) = (None, None, false);
        let ask = AwayAsk::Folder(e.asks);
        self.ask_away(ask, "elsewhere:look", json!({ "path": path }));
    }

    pub(crate) fn away_replied(&mut self, ask: AwayAsk, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let e = &mut self.elsewhere;
        match (ask, reply) {
            (AwayAsk::Place, Ok(place)) => self.away_told(place, cx),
            (AwayAsk::Choices, reply) => {
                e.choices = Some(reply.ok().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default());
            }
            (AwayAsk::Forgot, _) => self.ask_away(AwayAsk::Choices, "elsewhere:choices", json!({})),
            (AwayAsk::Folder(n), reply) if n == e.asks => {
                let read = reply.and_then(|v| serde_json::from_value::<Listing>(v).map_err(|e| e.to_string()));
                if let Ok(at) = &read {
                    e.path.clone_from(&at.path);
                }
                e.folder = Some(read);
            }
            (AwayAsk::Open(n), reply) if n == e.asks => {
                e.opening = false;
                match reply {
                    // The user said no in the system's question.
                    Ok(Value::Null) => {}
                    Ok(made) => {
                        e.dialog = false;
                        self.replied(Tag::Opened, made, cx);
                    }
                    Err(error) => e.error = Some(error),
                }
            }
            (AwayAsk::Models, reply) => e.no_models = reply.ok().and_then(|v| v.as_array().map(Vec::is_empty)).unwrap_or(true),
            (AwayAsk::Command, Ok(command)) => command.as_str().unwrap_or_default().clone_into(&mut e.command),
            (AwayAsk::Told, Err(error)) => self.tell(error, cx),
            _ => {}
        }
    }

    /// News of the connection. Another computer's Code has other projects, sessions and models: nothing of the old is left.
    pub(crate) fn away_told(&mut self, place: Value, cx: &mut Cx<Msg>) {
        let Ok(place) = serde_json::from_value::<Place>(place) else {
            return;
        };
        let was = std::mem::replace(&mut self.elsewhere.place, place).on;
        let on = self.away();
        if was == on {
            return;
        }
        if on {
            self.elsewhere.left = Some((std::mem::take(&mut self.tabs), self.started, self.project.take()));
            self.started = self.beside_main;
        } else if let Some((tabs, started, project)) = self.elsewhere.left.take() {
            (self.tabs, self.started, self.project) = (tabs, started, project);
        }
        self.projects.clear();
        self.models.clear();
        self.editors.clear();
        self.search = None;
        std::sync::Arc::make_mut(&mut self.view).sessions.clear();
        // The view that is on its way brings them back; until then they aren't gone.
        std::sync::Arc::make_mut(&mut self.view).loaded = false;
        self.shown(cx);
        self.forget_facts();
        self.read_again();
        if self.elsewhere.dialog && on {
            self.look_there(cx);
        }
        // It can't come back by itself: the dialog has the reason, in the window that isn't beside another.
        if !on && self.elsewhere.place.link.is_some() {
            self.elsewhere.dialog = !self.beside_main;
        }
    }

    /// In the sidebar: the way there, or which computer this is, how the connection is, and back.
    pub(crate) fn away_nav(&self, t: &Theme, entry: impl Fn(Pic, String, f32, Msg) -> El<Msg>) -> El<Msg> {
        let w = &self.words;
        let word = |key: &str| w.t(&format!("code.elsewhere.{key}"));
        let place = &self.elsewhere.place;
        if !place.on {
            return entry(Pic::Monitor, word("open"), 500.0, go(Away::Show)).key("elsewhere");
        }
        let live = place.link.as_ref().is_some_and(|l| l.status == "live");
        let kind = word(if place.target["kind"] == "wsl" { "wsl" } else { "ssh" });
        let line = |key: &str, icon: Option<Pic>, words: String, press: Msg| {
            row()
                .key(key)
                .min_h(40.0)
                .gap(8.0)
                .px(4.0)
                .radius(8.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(press)
                .maybe(icon.map(|p| pic(p, 16.0)))
                .child(text(words).font_size(14.0).line_height(10.0 / 7.0).truncate())
        };
        let head = row()
            .gap(8.0)
            .px(4.0)
            .pt(4.0)
            .child(pic(Pic::Monitor, 16.0))
            .child(
                text(place.name.clone())
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .weight(500.0)
                    .truncate()
                    .tooltip(place.name.clone())
                    .grow(),
            )
            .child(
                row()
                    .fixed()
                    .px(8.0)
                    .py(2.0)
                    .radius(ROUND)
                    .border(1.0, t.border)
                    .child(small(t, kind)),
            );
        let dot = row().fixed().size(8.0, 8.0).radius(4.0);
        let dot = if live {
            dot.fill(style::rgb(0x10_b9_81))
        } else {
            dot.fill(style::rgb(0xf5_9e_0b)).pulse(2.0, 0.0)
        };
        let state = row()
            .gap(8.0)
            .px(4.0)
            .role(Role::Status)
            .child(dot)
            .child(small(t, word(if live { "connected" } else { "reconnecting" })));
        let open = line("elsewhere-open", Some(Pic::Folder), word("openFolderThere"), go(Away::Show));
        col()
            .key("elsewhere-card")
            .role(Role::Group)
            .label(w.say("code.elsewhere.workingOn", &[("name", (&place.name).into())]))
            .align(Align::Stretch)
            .gap(4.0)
            .p(8.0)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .child(head)
            .child(state)
            .child(style::off(open, !live, 0.5))
            .child(line("elsewhere-back", None, word("back"), go(Away::Back)).color(t.muted))
    }

    /// Beside **Open folders…** where no project is open.
    pub(crate) fn away_button(&self, t: &Theme) -> El<Msg> {
        let words = self.away_words();
        row()
            .key("elsewhere-start")
            .fixed()
            .center()
            .gap(8.0)
            .px(20.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(words.clone())
            .on_press(go(Away::Show))
            .child(pic(Pic::Monitor, 16.0))
            .child(text(words).font_size(14.0).line_height(10.0 / 7.0).weight(500.0).truncate())
    }

    fn away_words(&self) -> String {
        let place = &self.elsewhere.place;
        if place.on {
            self.words.say("code.elsewhere.openFolderOn", &[("name", (&place.name).into())])
        } else {
            self.words.t("code.elsewhere.open")
        }
    }

    pub(crate) fn elsewhere_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let e = &self.elsewhere;
        if !e.dialog {
            return None;
        }
        let there = There {
            t: &env.theme,
            w: &self.words,
            e,
            name: &e.place.name,
            low: env.size.height,
        };
        let step = match (&e.place.link, e.place.on) {
            (_, true) => 2,
            (Some(_), _) => 1,
            _ => 0,
        };
        let (inside, foot) = match step {
            0 => (there.choose(env.size.width), None),
            1 => there.connecting(e.place.link.as_ref()?),
            _ => there.folders(),
        };
        let steps = ["stepComputer", "stepConnect", "stepFolder"].into_iter().enumerate();
        let steps = steps.map(|(i, key)| there.step(i, step, there.word(key)));
        let steps = row().wrap().gap(16.0).role(Role::List).label(there.word("steps")).children(steps);
        let frame = Frame {
            key: "elsewhere-dialog",
            title: self.away_words(),
            wide: 544.0,
            close: go(Away::Close),
            size: (env.size.width, env.size.height),
            t: &env.theme,
            w: &self.words,
        };
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(8.0)
            .pb(if foot.is_some() { 16.0 } else { 24.0 })
            .child(steps)
            .children(inside);
        let foot = foot.map(|buttons| {
            row()
                .fixed()
                .wrap()
                .justify(Justify::End)
                .gap(8.0)
                .px(24.0)
                .pb(24.0)
                .children(buttons)
        });
        Some(frame.around(inside, foot))
    }
}

struct There<'a> {
    t: &'a Theme,
    w: &'a crate::words::Words,
    e: &'a Elsewhere,
    name: &'a str,
    low: f64,
}

type Parts = (Vec<El<Msg>>, Option<Vec<El<Msg>>>);

impl There<'_> {
    fn word(&self, key: &str) -> String {
        self.w.t(&format!("code.elsewhere.{key}"))
    }

    fn of(&self, key: &str) -> String {
        self.w
            .say(&format!("code.elsewhere.{key}"), &[("name", (&self.name.to_owned()).into())])
    }

    fn step(&self, i: usize, now: usize, words: String) -> El<Msg> {
        let mark = row()
            .fixed()
            .size(20.0, 20.0)
            .center()
            .radius(10.0)
            .border(1.0, if i == now { self.t.text } else { self.t.muted });
        let mark = if i < now {
            mark.child(pic(Pic::Check, 11.0))
        } else {
            let weight = if i == now { 500.0 } else { 400.0 };
            mark.child(text((i + 1).to_string()).font_size(10.4).line_height(4.0 / 3.0).weight(weight))
        };
        row()
            .fixed()
            .gap(6.0)
            .role(Role::ListItem)
            .label(words.clone())
            .checked(i == now)
            .color(if i == now { self.t.text } else { self.t.muted })
            .child(mark)
            .child(
                text(words)
                    .font_size(12.0)
                    .line_height(4.0 / 3.0)
                    .weight(if i == now { 500.0 } else { 400.0 }),
            )
    }

    fn sure(&self, key: &str, words: String, press: Msg) -> El<Msg> {
        style::main_button(self.t, words, press)
            .key(key)
            .min_h(44.0)
            .px(20.0)
            .fill(self.t.text)
            .hover_fill(self.t.text)
            .color(self.t.background)
    }

    fn other(&self, key: &str, words: String, press: Msg) -> El<Msg> {
        style::outline(self.t, words, press).key(key).min_h(44.0)
    }

    fn choose(&self, wide: f64) -> Vec<El<Msg>> {
        let (t, e) = (self.t, self.e);
        let field = style::blank(t, &e.typed, self.word("address"), self.word("addressPlaceholder"))
            .key("away-address")
            .min_h(44.0)
            .grow()
            .on_input(|s| go(Away::Typed(s)))
            .on_submit(go(Away::Connect));
        let connect = self.sure("away-connect", self.word("connect"), go(Away::Connect));
        let connect = style::off(connect, e.typed.trim().is_empty(), 0.5);
        let form = if wide < 640.0 {
            col().align(Align::Stretch).gap(8.0).child(field.fixed()).child(connect)
        } else {
            row().gap(8.0).child(field).child(connect)
        };
        let mut all = vec![body(self.word("intro")).color(t.muted), form];
        if e.bad {
            all.push(
                text(self.word("badAddress"))
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .color(style::red(t))
                    .role(Role::Alert),
            );
        }
        let Some(c) = &e.choices else {
            all.push(style::shimmer(t, body(self.word("looking"))).role(Role::Status));
            return all;
        };
        let fresh = |target: &Value| !c.recent.contains(target);
        let wsl = c.wsl.iter().flatten().map(|d| json!({ "kind": "wsl", "distro": d }));
        let ssh = c.ssh.iter().map(|h| json!({ "kind": "ssh", "host": h }));
        let groups = [
            ("recent", c.recent.clone(), true),
            ("wslHeading", wsl.filter(fresh).collect(), false),
            ("sshHeading", ssh.filter(fresh).collect(), false),
        ];
        let any = groups.iter().any(|g| !g.1.is_empty());
        let groups = groups.into_iter().filter(|g| !g.1.is_empty()).map(|(title, targets, kept)| {
            col()
                .align(Align::Stretch)
                .child(small(t, self.word(title)).weight(500.0).px(12.0).pb(4.0).role(Role::Heading))
                .children(targets.into_iter().map(|target| self.computer(target, kept)))
        });
        let list = col()
            .align(Align::Stretch)
            .margin(0.0, -12.0, 0.0, -12.0)
            .gap(12.0)
            .children(groups)
            .maybe((!any).then(|| body(self.word("noneFound")).color(t.muted).px(12.0)));
        all.push(list);
        all
    }

    fn computer(&self, target: Value, kept: bool) -> El<Msg> {
        let t = self.t;
        let (name, listed) = names(&target);
        let kind = self.word(if target["kind"] == "wsl" { "wsl" } else { "ssh" });
        let forget = kept.then(|| {
            let words = self.w.say("code.elsewhere.forget", &[("name", (&name).into())]);
            round(t, Pic::Close, 14.0, words, go(Away::Forget(target.clone())))
                .key(format!("forget-{listed}"))
                .size(44.0, 44.0)
        });
        let to = row()
            .key(format!("computer-{listed}"))
            .grow()
            .min_h(44.0)
            .gap(12.0)
            .px(12.0)
            .radius(8.0)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(format!("{listed}, {kind}"))
            .on_press(go(Away::To(target)))
            .child(pic(Pic::Monitor, 16.0))
            .child(text(listed).font_size(14.0).line_height(10.0 / 7.0).weight(500.0).truncate().grow())
            .child(small(t, kind).fixed());
        row().child(to).maybe(forget)
    }

    fn connecting(&self, link: &Link) -> Parts {
        let t = self.t;
        let cancel = || self.other("away-other", self.word("cancel"), go(Away::Other));
        let title = |words: String| text(words).font_size(16.0).line_height(1.5).weight(500.0).role(Role::Heading);
        match (link.status.as_str(), &link.plan) {
            ("failed", _) => self.failed(link),
            ("asking", Some(plan)) => {
                let size = (plan.size / 1e6).round().max(1.0).to_string();
                let what = [("version", (&plan.version).into()), ("size", (&size).into())];
                let runs = [("node", (&plan.node).into())];
                let line = |key: &str, value: El<Msg>| {
                    row()
                        .align(Align::Start)
                        .gap(16.0)
                        .child(
                            text(self.word(key))
                                .font_size(14.0)
                                .line_height(10.0 / 7.0)
                                .color(t.muted)
                                .w(96.0)
                                .fixed(),
                        )
                        .child(value.grow())
                };
                let facts = col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .p(16.0)
                    .radius(12.0)
                    .border(1.0, t.border)
                    .child(line("what", text(self.w.say("code.elsewhere.whatValue", &what)).font_size(14.0)))
                    .child(line(
                        "where",
                        text(plan.dir.clone()).mono().font_size(12.0).line_height(20.0 / 12.0),
                    ))
                    .child(line(
                        "runsWith",
                        text(self.w.say("code.elsewhere.runsWithValue", &runs))
                            .font_size(14.0)
                            .line_height(10.0 / 7.0),
                    ));
                let inside = vec![title(self.of("installTitle")), body(self.of("installBody")).color(t.muted), facts];
                (
                    inside,
                    Some(vec![cancel(), self.sure("away-install", self.word("install"), go(Away::Install))]),
                )
            }
            (status, plan) => {
                let words = match status {
                    "installing" => "installing",
                    "starting" | "live" => "starting",
                    _ => "connecting",
                };
                let share = plan.as_ref().filter(|_| status == "installing");
                let share = share.map(|p| (link.sent / p.size.max(1.0)).clamp(0.0, 1.0));
                let bar = share.map(|s| ui::progress(t, self.of("installing"), s));
                let words = style::shimmer(t, title(self.of(words))).role(Role::Status);
                (std::iter::once(words).chain(bar).collect(), Some(vec![cancel()]))
            }
        }
    }

    fn failed(&self, link: &Link) -> Parts {
        let (t, target) = (self.t, &self.e.place.target);
        let wsl = target["kind"] == "wsl";
        let why = match link.trouble.as_str() {
            "host-key" => self.of("hostKey"),
            "host-key-changed" => self.of("hostKeyChanged"),
            "sign-in" => self.of("signIn"),
            "unreachable" => self.of("unreachable"),
            "no-node" => self.of("noNode"),
            "old-node" => {
                let known = [("name", (&self.name.to_owned()).into()), ("version", (&link.detail).into())];
                self.w.say("code.elsewhere.oldNode", &known)
            }
            "unsupported" => self.of("unsupported"),
            "no-program" if wsl => self.word("noWsl"),
            "no-program" => self.word("noSsh"),
            "install" => self.of("installFailed"),
            _ => self.of("other"),
        };
        // Only a person can say that a key is the right one, or type a password: with their own ssh, in a terminal.
        let person = !wsl && matches!(link.trouble.as_str(), "host-key" | "sign-in");
        let command = person.then(|| {
            let port = target["port"].as_u64().map(|p| format!("-p {p} ")).unwrap_or_default();
            self.command(format!("ssh {port}{}", target["host"].as_str().unwrap_or_default()))
        });
        let detail = (!link.detail.is_empty() && link.trouble != "old-node").then(|| {
            let words = text(link.detail.clone())
                .mono()
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .color(t.muted)
                .selectable(true);
            row().px(12.0).py(8.0).radius(8.0).fill(t.surface).child(words.grow())
        });
        let words = col()
            .align(Align::Stretch)
            .gap(8.0)
            .role(Role::Alert)
            .child(
                text(self.of("failedTitle"))
                    .font_size(16.0)
                    .line_height(1.5)
                    .weight(500.0)
                    .role(Role::Heading),
            )
            .child(body(why).color(t.muted))
            .maybe(detail);
        let again = self.sure("away-again", self.word("tryAgain"), go(Away::To(target.clone())));
        let other = self.other("away-other", self.word("another"), go(Away::Other));
        (std::iter::once(words).chain(command).collect(), Some(vec![other, again]))
    }

    /// Shown and copied, never run.
    fn command(&self, command: String) -> El<Msg> {
        let t = self.t;
        row()
            .gap(8.0)
            .ps(12.0)
            .pe(4.0)
            .py(4.0)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .child(
                text(command.clone())
                    .mono()
                    .font_size(12.0)
                    .line_height(4.0 / 3.0)
                    .selectable(true)
                    .grow(),
            )
            .child(
                round(t, Pic::Copy, 16.0, self.word("copy"), Msg::Copy(command))
                    .key("away-copy")
                    .size(36.0, 36.0),
            )
    }

    fn folders(&self) -> Parts {
        let (t, e) = (self.t, self.e);
        let path = style::blank(t, &e.path, self.word("folderPath"), String::new())
            .key("away-path")
            .mono()
            .font_size(12.0)
            .line_height(4.0 / 3.0)
            .min_h(44.0)
            .grow()
            .on_input(|s| go(Away::Path(s)))
            .on_submit(go(Away::Go(e.path.clone())));
        let form = row()
            .gap(8.0)
            .child(path)
            .child(self.other("away-go", self.word("go"), go(Away::Go(e.path.clone()))));
        let line = |key: String, p: Pic, words: String, to: String| {
            row()
                .key(key)
                .fixed()
                .min_h(44.0)
                .gap(12.0)
                .px(12.0)
                .radius(8.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(go(Away::Go(to)))
                .child(pic(p, 16.0))
                .child(text(words).font_size(14.0).line_height(10.0 / 7.0).truncate())
        };
        let quiet = |words: String| text(words).font_size(14.0).line_height(10.0 / 7.0).color(t.muted).px(12.0).py(8.0);
        let list = col()
            .key("away-folders")
            .align(Align::Stretch)
            .scroll()
            .h((self.low * 0.38).min(288.0) as f32)
            .p(4.0)
            .radius(12.0)
            .border(1.0, t.border);
        let list = match &e.folder {
            None => list.child(style::shimmer(t, quiet(self.word("loadingFolders"))).role(Role::Status)),
            Some(Err(error)) => {
                let home = style::outline(t, self.word("homeFolder"), go(Away::Go("~".into())));
                list.child(
                    col()
                        .gap(8.0)
                        .p(12.0)
                        .align(Align::Start)
                        .child(text(error.clone()).font_size(14.0).line_height(10.0 / 7.0).role(Role::Alert))
                        .child(home),
                )
            }
            Some(Ok(at)) => {
                let up = at
                    .parent
                    .as_ref()
                    .map(|p| line("away-up".into(), Pic::Up, self.word("up"), p.clone()).color(t.muted));
                let base = at.path.trim_end_matches('/');
                let folders = at
                    .folders
                    .iter()
                    .map(|f| line(format!("away-folder-{f}"), Pic::Folder, f.clone(), format!("{base}/{f}")));
                list.maybe(up)
                    .children(folders)
                    .maybe(at.folders.is_empty().then(|| quiet(self.word("noFolders"))))
                    .maybe(
                        at.more
                            .then(|| quiet(self.word("moreFolders")).font_size(12.0).line_height(4.0 / 3.0)),
                    )
            }
        };
        let models = e.no_models.then(|| {
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .p(12.0)
                .radius(12.0)
                .border(1.0, t.border)
                .child(body(self.of("noModels")).weight(500.0))
                .child(body(self.of("noModelsBody")).color(t.muted))
                .maybe((!e.command.is_empty()).then(|| self.command(e.command.clone())))
        });
        let at = e.folder.as_ref().and_then(|f| f.as_ref().ok()).filter(|f| f.path != f.home);
        let open = at.map_or_else(
            || self.word("chooseFolder"),
            |f| {
                let name = f.path.rsplit('/').next().filter(|n| !n.is_empty()).unwrap_or(&f.path).to_owned();
                self.w.say("code.elsewhere.openThis", &[("folder", (&name).into())])
            },
        );
        let open = self.sure("away-open", open, go(Away::Open));
        let later = self.other("away-later", self.word("notNow"), go(Away::Close));
        let error = e.error.as_ref().map(|e| {
            text(e.clone())
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .color(style::red(t))
                .role(Role::Alert)
        });
        let inside = [form, list].into_iter().chain(models).chain(error).collect();
        (inside, Some(vec![later, style::off(open, at.is_none() || e.opening, 0.5)]))
    }
}

/// Whether a part of the Inspector is only for projects on this computer.
pub(crate) const fn only_here(tab: Panel) -> bool {
    matches!(tab, Panel::Terminal | Panel::Browser)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_opened_without_a_project_is_kept_too() {
        let (mut desk, _stage) = crate::sample::desk("en", crate::sample::view());
        assert!(desk.own_tabs().is_none(), "a window that never showed anything");
        desk.tabs.tabs.push("s1".into());
        desk.tabs.active = Some("s1".into());
        assert_eq!(desk.own_tabs().and_then(|t| t.active.as_deref()), Some("s1"));
    }

    #[test]
    fn an_address_is_read_as_the_web_app_reads_it() {
        let to = |host: &str| Some(json!({ "kind": "ssh", "host": host }));
        assert_eq!(address(" devbox "), to("devbox"));
        assert_eq!(address("me@10.0.0.2"), to("me@10.0.0.2"));
        let with = Some(json!({ "kind": "ssh", "host": "me@box.example", "port": 2222 }));
        assert_eq!(address("ssh://me@box.example:2222/"), with);
        for bad in [
            "",
            "-oProxyCommand=x",
            "a b",
            "me@",
            "@box",
            "box:0",
            "box:99999",
            "box:+22",
            "box/x",
            "a@-b",
            "$(id)",
            "me@you@box",
        ] {
            assert_eq!(address(bad), None, "{bad}");
        }
    }
}
