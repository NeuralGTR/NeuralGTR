//! A session on a cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer), as `cloud-session.tsx`: the
//! choice in the message box, the notice before anything is copied (`cloud-choice-machine.ts`), and the line above the
//! message box of a session that runs there. The host holds the link to it and decides whether it is offered.

use std::collections::HashMap;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::{Cloud as Copied, HostCommand, Item};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::chats::now;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::project_dialog::Frame;
use crate::style::{self, Pic, ROUND, hover, pic};

/// `cloudStatus` in `desktop/src/code/cloud.ts`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Status {
    offered: bool,
    /// Why it isn't: `off`, `signedOut` or `server`.
    reason: String,
    provider: Option<String>,
    relay: bool,
    minutes: usize,
    sessions: HashMap<String, State>,
    /// Cloud computers of the account that no session here holds.
    open: Vec<Value>,
}

/// `CloudSessionState` in `web/src/lib/cloud/session-machine.ts`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    status: String,
    run: Option<Run>,
    link: String,
    why: String,
    run_id: Option<String>,
    cleaned: bool,
    error: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Run {
    expires_at: i64,
}

impl State {
    fn can_stop(&self) -> bool {
        self.status == "live" || (self.status == "ended" && self.run_id.is_some() && !self.cleaned)
    }
}

/// The repository and commit a project's cloud computer would copy.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Source {
    repo: Option<String>,
    commit: Option<String>,
    pushed: bool,
}

/// What the host is asked, with the number of the notice it is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudAsk {
    Status,
    Source(u64),
    Start(u64),
    Stop,
}

#[derive(Debug, Clone)]
pub enum Clouding {
    /// Stays on this computer.
    Here,
    Open,
    Repo(String),
    Commit(String),
    Start,
    Close,
    Stop,
    /// The minutes left are counted again.
    Minute,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Loading,
    Ready,
    Starting,
}

#[derive(Debug)]
struct Notice {
    session: Arc<str>,
    /// The session is a cloud one already, and starts again on the same copy.
    fixed: bool,
    step: Step,
    /// The project's own commit, when no branch of its remote has it.
    unpushed: Option<String>,
    repo: String,
    commit: String,
    error: Option<String>,
}

#[derive(Default)]
pub(crate) struct Cloud {
    status: Option<Status>,
    notice: Option<Notice>,
    notices: u64,
    ticks: bool,
}

const fn go(what: Clouding) -> Msg {
    Msg::Cloud(what)
}

/// `COMMIT` in `web/src/lib/cloud/protocol.ts`. The host checks it again.
fn is_commit(s: &str) -> bool {
    s.len() == 40 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_address(s: &str) -> bool {
    s.strip_prefix("https://")
        .is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace))
}

impl Desk {
    fn ask_cloud(&self, ask: CloudAsk, call: &'static str, arg: Option<Value>) {
        self.out(Out::Call(Tag::Cloud(ask), call, arg));
    }

    /// The line above the message box needs to know how a cloud session's computer is.
    pub(crate) fn cloud_seen(&self) {
        if self.cloud.status.is_none() && self.session().is_some_and(|s| s.cloud.is_some()) {
            self.ask_cloud(CloudAsk::Status, "code:cloud-status", None);
        }
    }

    pub(crate) fn clouding(&mut self, what: Clouding, cx: &mut Cx<Msg>) {
        match what {
            Clouding::Here => {}
            Clouding::Open => self.open_notice(),
            Clouding::Close => {
                // A start that was asked for goes on.
                self.cloud.notice.take_if(|n| n.step != Step::Starting);
            }
            Clouding::Repo(s) => {
                if let Some(n) = self.cloud.notice.as_mut().filter(|n| !n.fixed) {
                    n.repo = s;
                }
            }
            Clouding::Commit(s) => {
                if let Some(n) = self.cloud.notice.as_mut().filter(|n| !n.fixed) {
                    n.commit = s.chars().take(40).collect();
                }
            }
            Clouding::Start => {
                let Some(n) = self.cloud.notice.as_mut().filter(|n| n.step == Step::Ready) else {
                    return;
                };
                let (repo, commit) = (n.repo.trim(), n.commit.trim());
                if !is_address(repo) || !is_commit(commit) {
                    return;
                }
                let arg = json!({ "session": n.session, "repo": repo, "commit": commit });
                (n.step, n.error) = (Step::Starting, None);
                self.ask_cloud(CloudAsk::Start(self.cloud.notices), "code:cloud-start", Some(arg));
            }
            Clouding::Stop => {
                if let Some(id) = &self.open {
                    self.ask_cloud(CloudAsk::Stop, "code:cloud-stop", Some(json!({ "session": id })));
                }
            }
            Clouding::Minute => {
                self.cloud.ticks = false;
                self.cloud_tick(cx);
            }
        }
    }

    fn open_notice(&mut self) {
        let Some(s) = self.session().filter(|_| self.cloud.notice.is_none()).cloned() else {
            return;
        };
        self.cloud.notices += 1;
        let copy = s.cloud.clone();
        self.cloud.notice = Some(Notice {
            session: s.id.clone(),
            fixed: copy.is_some(),
            step: if copy.is_some() { Step::Ready } else { Step::Loading },
            unpushed: None,
            repo: copy.as_ref().map(|c| c.repo.clone()).unwrap_or_default(),
            commit: copy.map(|c| c.commit).unwrap_or_default(),
            error: None,
        });
        self.ask_cloud(CloudAsk::Status, "code:cloud-status", None);
        if s.cloud.is_none() {
            let arg = json!({ "project": s.project_id });
            self.ask_cloud(CloudAsk::Source(self.cloud.notices), "code:cloud-source", Some(arg));
        }
    }

    pub(crate) fn cloud_replied(&mut self, ask: CloudAsk, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let current = self.cloud.notices;
        match ask {
            CloudAsk::Status => {
                let status = reply.ok().and_then(|v| serde_json::from_value(v).ok());
                self.cloud.status = Some(status.unwrap_or_default());
                self.cloud_tick(cx);
            }
            // How it goes comes as news.
            CloudAsk::Stop => {}
            CloudAsk::Source(n) if n == current => {
                let Some(notice) = self.cloud.notice.as_mut().filter(|n| n.step == Step::Loading) else {
                    return;
                };
                let source: Source = reply.ok().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
                notice.step = Step::Ready;
                notice.repo = source.repo.unwrap_or_default();
                notice.commit = source.commit.unwrap_or_default();
                notice.unpushed = (!source.pushed).then(|| notice.commit.clone());
            }
            CloudAsk::Start(n) if n == current => {
                let Some(notice) = self.cloud.notice.take_if(|n| n.step == Step::Starting) else {
                    return;
                };
                match reply {
                    Ok(_) if notice.fixed => {}
                    Ok(_) => {
                        let cloud = Copied {
                            repo: notice.repo.trim().to_owned(),
                            commit: notice.commit.trim().to_owned(),
                        };
                        self.out(Out::Command(HostCommand::Cloud { id: notice.session, cloud }));
                    }
                    Err(error) => {
                        self.cloud.notice = Some(Notice {
                            step: Step::Ready,
                            error: Some(error),
                            ..notice
                        });
                    }
                }
            }
            CloudAsk::Source(_) | CloudAsk::Start(_) => {}
        }
    }

    /// `code:cloud-changed`: how a session's cloud computer is now, or that it has none.
    pub(crate) fn cloud_told(&mut self, mut data: Value, cx: &mut Cx<Msg>) {
        let Some(id) = data["session"].as_str().map(str::to_owned) else {
            return;
        };
        let all = &mut self.cloud.status.get_or_insert_default().sessions;
        match serde_json::from_value::<Option<State>>(data["state"].take()) {
            Ok(Some(state)) => {
                all.insert(id, state);
            }
            _ => {
                all.remove(&id);
            }
        }
        self.cloud_tick(cx);
    }

    /// Another account may have another server.
    pub(crate) fn cloud_again(&self) {
        if self.cloud.status.is_some() {
            self.ask_cloud(CloudAsk::Status, "code:cloud-status", None);
        }
    }

    fn cloud_tick(&mut self, cx: &mut Cx<Msg>) {
        let status = self.cloud.status.iter();
        let live = status.flat_map(|s| s.sessions.values()).any(|s| s.status == "live");
        if live && !std::mem::replace(&mut self.cloud.ticks, true) {
            cx.after(15.0, go(Clouding::Minute));
        }
    }

    /// Where the session runs: a choice until its first message, and a label with the reason after that.
    pub(crate) fn where_it_runs(&self, t: &Theme, narrow: bool) -> Option<El<Msg>> {
        // Another computer has no cloud computers of its own, and nothing there runs on this one.
        if self.away() {
            return None;
        }
        let s = self.session()?;
        let say = |key: &str| self.words.t(&format!("code.cloudSession.{key}"));
        let cloud = s.cloud.is_some();
        if !cloud && !s.items.iter().any(|i| matches!(&**i, Item::User(_))) {
            let choices = vec![(say("local"), go(Clouding::Here)), (say("cloud"), go(Clouding::Open))];
            return Some(
                style::quiet_select(t, say("where"), choices, 0)
                    .key("runs-where")
                    .min_w(64.0)
                    .tooltip(say("whereHint")),
            );
        }
        let (mark, name, title) = if cloud {
            (Pic::Cloud, "cloud", "runsInCloud")
        } else {
            (Pic::Monitor, "local", "runsHere")
        };
        let (theme, title, fixed) = (*t, say(title), say("fixed"));
        let line = |s: String, size: f32, height: f32| text(s).font_size(size).line_height(height / size);
        Some(
            row()
                .key("where-it-runs")
                .fixed()
                .h(if narrow { 44.0 } else { 36.0 })
                .gap(6.0)
                .px(8.0)
                .radius(ROUND)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(say(name))
                .tooltip(say("where"))
                .popup(Side::Above, move || {
                    style::menu(&theme)
                        .role(Role::Dialog)
                        .label(title.clone())
                        .w(256.0)
                        .p(12.0)
                        .gap(4.0)
                        .radius(16.0)
                        .fill(theme.background)
                        .child(line(title.clone(), 14.0, 20.0).weight(500.0))
                        .child(line(fixed.clone(), 12.0, 19.5).color(theme.muted))
                })
                .child(pic(mark, 15.0))
                .child(line(say(name), 14.0, 20.0)),
        )
    }

    /// The line above a cloud session's message box: on which copy it runs, how long it has left, and its end.
    pub(crate) fn cloud_banner(&self, t: &Theme) -> Option<El<Msg>> {
        let s = self.session()?;
        let copy = s.cloud.as_ref()?;
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.cloudSession.{key}"));
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0);
        let status = self.cloud.status.as_ref();
        let state = status.and_then(|all| all.sessions.get(&*s.id));
        let (line, bad) = match (status, state) {
            (None, _) => (None, false),
            (_, None) => (Some(say("none")), false),
            (Some(all), Some(state)) => {
                let (line, bad) = self.cloud_line(all, state);
                (Some(line), bad)
            }
        };
        let quiet = |key: &'static str, words: String, what: Clouding| {
            row()
                .key(key)
                .fixed()
                .center()
                .min_h(36.0)
                .px(12.0)
                .radius(ROUND)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(go(what))
                .child(small(words))
        };
        let stop = state.is_some_and(State::can_stop);
        let again = status.is_some_and(|all| all.offered) && state.is_none_or(|s| s.status == "ended");
        let buttons = (stop || again).then(|| {
            row()
                .fixed()
                .gap(8.0)
                .maybe(stop.then(|| quiet("cloud-stop", say("stop"), Clouding::Stop)))
                .maybe(again.then(|| quiet("cloud-again", say("startAgain"), Clouding::Open)))
        });
        let short = [
            ("repo", copy.repo.trim_start_matches("https://").into()),
            ("commit", copy.commit.get(..7).unwrap_or(&copy.commit).into()),
        ];
        let what = small(w.say("code.cloudSession.copy", &short)).mono().color(t.muted).truncate();
        Some(
            row()
                .key("cloud-banner")
                .role(Role::Status)
                .radius(12.0)
                .border(1.0, t.border)
                .px(12.0)
                .py(8.0)
                .gap(12.0)
                .child(
                    row()
                        .grow()
                        .wrap()
                        .gap(4.0)
                        .child(small(say("runsInCloud")).weight(500.0).fixed().margin(0.0, 8.0, 0.0, 0.0))
                        .child(what.tooltip(format!("{} @ {}", copy.repo, copy.commit)))
                        .maybe(line.map(|l| small(l).color(if bad { t.danger } else { t.muted }).w_full())),
                )
                .maybe(buttons),
        )
    }

    /// How its cloud computer is, and whether that is bad news.
    fn cloud_line(&self, all: &Status, s: &State) -> (String, bool) {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.cloudSession.{key}"));
        let wrong = |key: &str, error: &String| w.say(&format!("code.cloudSession.{key}"), &[("error", error.into())]);
        match (s.status.as_str(), s.link.as_str()) {
            ("live", "connected") => {
                let ends = s.run.as_ref().map_or(0, |r| r.expires_at);
                let minutes = usize::try_from((ends - now()).max(0)).unwrap_or(0).div_ceil(60_000);
                let known = [
                    ("provider", all.provider.as_deref().unwrap_or_default().into()),
                    ("minutes", minutes.into()),
                ];
                (w.say("code.cloudSession.live", &known), false)
            }
            ("live", "away") => (say("away"), false),
            ("live", _) => (say("waiting"), false),
            ("stopping", _) => (say("stopping"), false),
            ("ended", _) => match (&s.error, s.why.as_str()) {
                (Some(e), "failed") => (wrong("startFailed", e), true),
                (Some(e), _) => (wrong("stopFailed", e), true),
                (None, why) if !s.cleaned => (say("pending"), why == "refused"),
                (None, "expired") => (say("expired"), false),
                (None, "refused") => (say("refused"), true),
                (None, _) => (say("stopped"), false),
            },
            _ => (say("starting"), false),
        }
    }

    /// What is said before anything is copied, or why there is no cloud computer here.
    pub(crate) fn cloud_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let n = self.cloud.notice.as_ref()?;
        let (t, w) = (&env.theme, &self.words);
        let say = |key: &str| w.t(&format!("code.cloudSession.{key}"));
        let body = |s: String| text(s).font_size(14.0).line_height(24.0 / 14.0).color(t.muted);
        let ready = |s: &&Status| s.offered && s.relay && s.provider.is_some();
        let inside = match &self.cloud.status {
            None => vec![body(say("reading")).role(Role::Status)],
            Some(s) if !ready(&s) => {
                let why = if s.reason.is_empty() { "server" } else { &s.reason };
                vec![body(w.say("code.cloudSession.unavailable", &[("reason", why.into())]))]
            }
            Some(_) if n.step == Step::Loading => vec![body(say("reading")).role(Role::Status)],
            Some(s) => self.cloud_form(t, n, s),
        };
        let frame = Frame {
            key: "cloud-dialog",
            title: say("title"),
            wide: 576.0,
            close: go(Clouding::Close),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let inside = col().align(Align::Stretch).gap(16.0).px(24.0).pt(8.0).pb(24.0).children(inside);
        Some(frame.around(inside, None))
    }

    fn cloud_form(&self, t: &Theme, n: &Notice, s: &Status) -> Vec<El<Msg>> {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.cloudSession.{key}"));
        let provider = s.provider.as_deref().unwrap_or_default();
        let of = |key: &str| w.say(&format!("code.cloudSession.{key}"), &[("provider", provider.into())]);
        let plain = |s: String| text(s).font_size(14.0).line_height(10.0 / 7.0);
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0);
        let alert = |s: String| plain(s).color(t.danger).role(Role::Alert);
        let blank = |key: &'static str, name: &str, value: &str, typed: fn(String) -> Clouding| {
            style::blank(t, value, say(name), String::new())
                .key(key)
                .min_h(44.0)
                .px(12.0)
                .when(n.fixed, |f| f.color(t.muted).disabled(true))
                .on_input(move |s| go(typed(s)))
                .on_submit(go(Clouding::Start))
        };
        let label = |key: &str| plain(say(key)).weight(500.0);
        let repo = col()
            .align(Align::Stretch)
            .gap(4.0)
            .child(label("repo"))
            .child(blank("cloud-repo", "repo", &n.repo, Clouding::Repo))
            .child(small(say("repoHint")).color(t.muted));
        let unpushed = n.unpushed.as_deref().is_some_and(|c| !c.is_empty() && c == n.commit.trim());
        let commit = col()
            .align(Align::Stretch)
            .gap(4.0)
            .child(label("commit"))
            .child(blank("cloud-commit", "commit", &n.commit, Clouding::Commit).mono())
            .maybe(unpushed.then(|| small(say("notPushed")).color(t.danger)));
        let facts = [
            of("seesCopy"),
            say("publicOnly"),
            w.say("code.cloudSession.limit", &[("minutes", s.minutes.into())]),
            say("stopAnytime"),
            say("changesStay"),
            say("nothingElse"),
        ];
        let fact = |s: String| {
            row()
                .align(Align::Start)
                .role(Role::ListItem)
                .child(style::bullet(t.muted, 20.0))
                .child(plain(s).grow())
        };
        let before = col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(16.0)
            .radius(12.0)
            .border(1.0, t.border)
            .child(label("before").role(Role::Heading))
            .child(
                col()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .color(t.muted)
                    .role(Role::List)
                    .children(facts.map(fact)),
            );
        let starting = n.step == Step::Starting;
        let fine = !starting && is_address(n.repo.trim()) && is_commit(n.commit.trim());
        let start = say(if starting { "starting" } else { "start" });
        let start = style::main_button(t, start, go(Clouding::Start))
            .key("cloud-start")
            .min_h(44.0)
            .px(24.0);
        let cancel = style::outline(t, say("cancel"), go(Clouding::Close))
            .key("cloud-cancel")
            .min_h(44.0)
            .px(20.0);
        let buttons = row().wrap().gap(8.0).child(style::off(start, !fine, 0.5)).child(cancel);
        let intro = text(of("intro")).font_size(14.0).line_height(24.0 / 14.0).color(t.muted);
        [
            Some(intro),
            (!s.open.is_empty()).then(|| alert(say("leftOpen"))),
            Some(repo),
            Some(commit),
            Some(before),
            n.error.clone().map(alert),
            Some(buttons),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}
