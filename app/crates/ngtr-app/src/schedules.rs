//! Scheduled chats (docs/product/web.md#scheduled-chats, `web/src/components/chat/schedules-dialog.tsx`): the account's own, a form
//! for a new one, and signing in first where there is no account.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, ChatState, Schedule};
use serde_json::{Value, json};

use crate::chats::{Act, Asked, Chats};
use crate::chats_account::SignIn;
use crate::chats_view::{Look, act, run, say};
use crate::desk::{Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::Frame;
use crate::projects_view::quiet;
use crate::style::{self, Pic, hover, pic};

/// The longest there may be (`MAX_PROMPT_CHARS` in `web/src/lib/schedules/schedules.ts`).
const LONGEST: usize = 4000;
/// How often, by the host's names for it.
const KINDS: [(&str, &str); 4] = [
    ("daily", "chat.schedulesDialog.everyDay"),
    ("weekdays", "chat.schedulesDialog.weekdays"),
    ("weekly", "chat.schedulesDialog.onceAWeek"),
    ("hours", "chat.schedulesDialog.everyFewHours"),
];
/// The hours between runs there are: the ones a day divides into.
const EVERY: [u8; 8] = [1, 2, 3, 4, 6, 8, 12, 24];

#[derive(Debug, Clone)]
pub enum Plan {
    Open,
    Close,
    /// The form of a new one, open or not.
    Adding(bool),
    Ask(String),
    Name(String),
    Kind(&'static str),
    Hour(u8),
    Weekday(usize),
    Every(u8),
    Model(String),
    Search(bool),
    Save,
    Run(String),
    Pause(String, bool),
    /// Whether to delete this one, and that it is.
    Sure(Option<String>),
    Delete(String),
}

/// A new one being written.
#[derive(Clone)]
pub(crate) struct Form {
    ask: String,
    name: String,
    kind: &'static str,
    hour: u8,
    weekday: usize,
    every: u8,
    model: String,
    search: bool,
}

#[derive(Clone, Default)]
pub(crate) struct Planning {
    /// Which opening of the dialog this is: an answer to one before is not for it.
    at: u32,
    busy: bool,
    error: Option<String>,
    form: Option<Form>,
    sure: Option<String>,
}

/// Whether the sidebar has the row: where the service runs them, and signed out too, with a way to sign in.
pub(crate) fn offered(s: &ChatState) -> bool {
    s.schedules.offered() || s.account.user.is_none()
}

impl Chats {
    pub(crate) fn plan(&mut self, what: Plan, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let Some(state) = &self.state else { return };
        let call = |asked, command: ChatCommand| out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
        if let Plan::Open = what {
            self.planned += 1;
            self.planning = Some(Planning {
                at: self.planned,
                ..Planning::default()
            });
            if state.account.user.is_some() {
                call(Asked::Done, ChatCommand::SchedulesRefresh);
            }
            return;
        }
        let Some(mine) = &mut self.planning else { return };
        let change = |mine: &mut Planning, command| {
            if !mine.busy {
                (mine.busy, mine.error, mine.sure) = (true, None, None);
                let saves = matches!(command, ChatCommand::ScheduleAdd { .. });
                call(Asked::Planned(mine.at, saves), command);
            }
        };
        match what {
            Plan::Open => {}
            Plan::Close => self.planning = None,
            Plan::Adding(false) => mine.form = None,
            Plan::Adding(true) => {
                let of = &state.schedules.models;
                let model = of.iter().find(|m| **m == state.settings.model).or(of.first());
                mine.form = Some(Form {
                    ask: String::new(),
                    name: String::new(),
                    kind: KINDS[0].0,
                    hour: 8,
                    weekday: 1,
                    every: 6,
                    model: model.cloned().unwrap_or_default(),
                    search: true,
                });
                cx.focus("schedule-ask");
            }
            Plan::Sure(id) => mine.sure = id,
            Plan::Run(id) => change(mine, ChatCommand::ScheduleRun { id }),
            Plan::Pause(id, on) => change(mine, ChatCommand::SchedulePause { id, on }),
            Plan::Delete(id) => change(mine, ChatCommand::ScheduleDelete { id }),
            what => {
                let Some(form) = &mut mine.form else { return };
                match what {
                    Plan::Ask(words) => form.ask = words.chars().take(LONGEST).collect(),
                    Plan::Name(name) => form.name = name,
                    Plan::Kind(kind) => form.kind = kind,
                    Plan::Hour(hour) => form.hour = hour,
                    Plan::Weekday(day) => form.weekday = day,
                    Plan::Every(hours) => form.every = hours,
                    Plan::Model(model) => form.model = model,
                    Plan::Search(on) => form.search = on,
                    Plan::Save if form.ready() => {
                        let schedule = form.input();
                        change(mine, ChatCommand::ScheduleAdd { schedule });
                    }
                    _ => {}
                }
            }
        }
    }

    pub(crate) fn plan_answered(&mut self, at: u32, saved: bool, reply: Result<Value, String>) {
        let Some(mine) = self.planning.as_mut().filter(|p| p.at == at) else {
            return;
        };
        mine.busy = false;
        match reply {
            Ok(_) if saved => mine.form = None,
            Ok(_) => {}
            Err(error) => mine.error = Some(error),
        }
    }
}

impl Form {
    fn ready(&self) -> bool {
        !self.ask.trim().is_empty() && !self.model.is_empty()
    }

    /// `ScheduleInput`, without the chat and the time zone, which the host has.
    fn input(&self) -> Value {
        let cadence = match self.kind {
            "hours" => json!({ "kind": "hours", "every": self.every }),
            "weekly" => json!({ "kind": "weekly", "hour": self.hour, "weekday": self.weekday }),
            kind => json!({ "kind": kind, "hour": self.hour }),
        };
        json!({ "title": self.name.trim(), "prompt": self.ask.trim(), "model": self.model, "search": self.search, "cadence": cadence })
    }
}

fn go(what: Plan) -> Msg {
    act(Act::Plan(what))
}

impl Look<'_> {
    pub(crate) fn schedules_dialog(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let mine = self.c.planning.as_ref()?;
        let frame = Frame {
            key: "schedules",
            title: w.t("chat.schedulesDialog.scheduledChats"),
            wide: 576.0,
            close: go(Plan::Close),
            size,
            t,
            w,
        };
        let page = || col().align(Align::Stretch).gap(16.0).px(24.0).pt(8.0);
        let muted = |words: String| say(words).color(t.muted);
        let account = &self.s.account;
        if account.user.is_none() {
            let inside = if account.unanswered.is_some() {
                // Another sign-in wouldn't help.
                let words = w.say("chat.schedulesDialog.serviceUnavailable", &[("host", account.host.as_str().into())]);
                page().child(muted(words).line_height(24.0 / 14.0).role(Role::Status))
            } else {
                let sign_in = style::main_button(t, w.t("chat.schedulesDialog.signIn"), act(Act::SignIn(SignIn::Start)));
                page()
                    .child(muted(w.t("chat.schedulesDialog.askTheSameThing")).line_height(24.0 / 14.0))
                    .child(row().justify(Justify::End).child(sign_in.key("schedules-sign-in")))
            };
            return Some(frame.around(inside.pb(24.0), None));
        }
        let all = &self.s.schedules;
        let wrong = |words: String| say(words).color(t.danger).role(Role::Alert);
        let failed = all.error.as_ref().filter(|_| all.status == "failed");
        let failed = failed.map(|e| wrong(w.say("chat.schedulesDialog.couldnTLoadYour", &[("error", e.as_str().into())])));
        let list = (!all.schedules.is_empty()).then(|| {
            let rows = all.schedules.iter().map(|s| self.schedule(mine, s));
            col().align(Align::Stretch).gap(8.0).role(Role::List).children(rows)
        });
        let wait = (all.status == "loading").then(|| muted(w.t("chat.schedulesDialog.loading")).role(Role::Status));
        let end = if let Some(form) = &mine.form {
            self.schedule_form(mine, form, size.0 < 640.0)
        } else {
            let most = all.limits.as_ref();
            let words = most.map(|l| {
                w.say(
                    "chat.schedulesDialog.upToSchedulesAnd",
                    &[("schedules", l.schedules.into()), ("runsPerDay", l.runs_per_day.into())],
                )
            });
            let new = style::main_button(t, w.t("chat.schedulesDialog.newSchedule"), go(Plan::Adding(true)))
                .key("new-schedule")
                .fixed()
                .when(most.is_some_and(|l| all.schedules.len() >= l.schedules), style::pale(0.4));
            let words = small(t, words.unwrap_or_default());
            row().wrap().justify(Justify::Between).gap(8.0).child(words).child(new)
        };
        let inside = page()
            .pb(20.0)
            .child(muted(w.t("chat.schedulesDialog.aPromptThatRuns")))
            .maybe(failed)
            .maybe(mine.error.clone().map(wrong))
            .maybe(list)
            .maybe(wait)
            .child(end);
        Some(frame.around(inside, None))
    }

    fn schedule(&self, mine: &Planning, s: &Schedule) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let model = self.s.model_names.get(&s.model).map_or(&s.model, |n| &n.title);
        let search = if s.search {
            w.t("chat.schedulesDialog.searchesTheWeb")
        } else {
            String::new()
        };
        let when = match &s.next {
            _ if s.paused => Some(w.t("chat.schedulesDialog.paused")),
            Some(next) => Some(w.say("chat.schedulesDialog.next", &[("next", next.as_str().into())])),
            None => None,
        };
        let press = |words: &str, name: &str, plan: Plan| {
            row()
                .key(format!("{name}-{}", s.id))
                .fixed()
                .center()
                .min_h(28.0)
                .px(12.0)
                .radius(style::ROUND)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .on_press(go(plan))
                .child(text(w.t(words)).font_size(12.0).line_height(16.0 / 12.0).weight(500.0))
        };
        let id = || s.id.clone();
        let acts = row().wrap().gap(4.0).margin(8.0, 0.0, 0.0, -12.0);
        let acts = if mine.sure.as_ref() == Some(&s.id) {
            // Electron asks this in a dialog of the system.
            acts.child(press("chat.schedulesDialog.delete", "delete-yes", Plan::Delete(id())).color(t.danger))
                .child(press("chat.schedulesDialog.cancel", "keep", Plan::Sure(None)))
        } else {
            let chat = self.s.chats.contains_key(&s.chat_id).then(|| {
                press("chat.schedulesDialog.openChat", "open", Plan::Close).on_press(run(ChatCommand::Open { id: s.chat_id.clone() }))
            });
            let pause = if s.paused {
                "chat.schedulesDialog.resume"
            } else {
                "chat.schedulesDialog.pause"
            };
            acts.maybe(chat)
                .child(press("chat.schedulesDialog.runNow", "run", Plan::Run(id())).when(mine.busy || s.paused, style::pale(0.4)))
                .child(press(pause, "pause", Plan::Pause(id(), !s.paused)).when(mine.busy, style::pale(0.4)))
                .child(
                    press("chat.schedulesDialog.delete", "delete", Plan::Sure(Some(id())))
                        .when(mine.busy, style::pale(0.4))
                        .color(t.danger),
                )
        };
        let sure = (mine.sure.as_ref() == Some(&s.id)).then(|| {
            small(
                t,
                w.say("chat.schedulesDialog.confirmDelete", &[("title", s.title.as_str().into())]),
            )
        });
        let wrong = (!s.last_error.is_empty()).then(|| small(t, s.last_error.clone()).color(t.danger).margin(4.0, 0.0, 0.0, 0.0));
        col()
            .align(Align::Stretch)
            .px(16.0)
            .py(12.0)
            .radius(12.0)
            .border(1.0, t.border)
            .role(Role::ListItem)
            .label(s.title.clone())
            .child(say(s.title.clone()).weight(500.0).truncate())
            .child(small(t, format!("{} ({}) · {model}{search}", s.often, s.tz)))
            .maybe(when.map(|x| small(t, x)))
            .maybe(wrong)
            .maybe(sure.map(|x| x.margin(8.0, 0.0, 0.0, 0.0)))
            .child(acts)
    }

    fn schedule_form(&self, mine: &Planning, form: &Form, phone: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let all = &self.s.schedules;
        let named = |name: String, field: El<Msg>| col().align(Align::Stretch).gap(6.0).child(say(name).weight(500.0)).child(field);
        let pick =
            |name: &str, choices: Vec<(String, Msg)>, on: usize| named(w.t(name), style::pick(t, w.t(name), choices, on).min_h(42.0));
        let ask = w.t("chat.schedulesDialog.whatToAsk");
        let asked = style::blank(t, &form.ask, ask.clone(), w.t("chat.schedulesDialog.eGTheMain"))
            .key("schedule-ask")
            .multiline()
            .spelled()
            .min_h(82.0)
            .max_h(200.0)
            .on_input(|s| go(Plan::Ask(s)));
        // "Name (optional)": the second word is only for screen readers.
        let whole = w.t("chat.schedulesDialog.nameOptional");
        let name = whole.split('<').next().unwrap_or_default().trim().to_owned();
        let title = style::blank(
            t,
            &form.name,
            whole.replace("<span>", "").replace("</span>", ""),
            w.t("chat.schedulesDialog.optionalTheChatS"),
        )
        .key("schedule-name")
        .on_input(|s| go(Plan::Name(s)));
        let often = pick(
            "chat.schedulesDialog.howOften",
            KINDS.iter().map(|(id, name)| (w.t(name), go(Plan::Kind(id)))).collect(),
            KINDS.iter().position(|k| k.0 == form.kind).unwrap_or(0),
        );
        let when = if form.kind == "hours" {
            pick(
                "chat.schedulesDialog.every",
                EVERY
                    .iter()
                    .map(|n| {
                        (
                            w.say("chat.schedulesDialog.hours", &[("n", usize::from(*n).into())]),
                            go(Plan::Every(*n)),
                        )
                    })
                    .collect(),
                EVERY.iter().position(|n| *n == form.every).unwrap_or(0),
            )
        } else {
            pick(
                "chat.schedulesDialog.at",
                (0..24).map(|h| (format!("{h:02}:00"), go(Plan::Hour(h)))).collect(),
                usize::from(form.hour),
            )
        };
        let day = (form.kind == "weekly").then(|| {
            let days = all.days.iter().enumerate().map(|(d, name)| (name.clone(), go(Plan::Weekday(d))));
            pick("chat.schedulesDialog.on", days.collect(), form.weekday)
        });
        let models = all.models.iter().map(|id| {
            let name = self.s.model_names.get(id);
            let from = name
                .and_then(|n| n.provider.as_ref())
                .map(|p| format!(" ({p})"))
                .unwrap_or_default();
            (name.map_or(id, |n| &n.title).to_owned() + &from, go(Plan::Model(id.clone())))
        });
        let on = all.models.iter().position(|m| *m == form.model).unwrap_or(0);
        let model = pick("chat.schedulesDialog.model", models.collect(), on);
        let choices = grid(if phone { 1 } else { 2 })
            .align(Align::Stretch)
            .gap(12.0)
            .child(often)
            .child(when)
            .maybe(day)
            .child(model);
        let name_of_search = w.t("chat.schedulesDialog.searchTheWebBefore");
        let search = row()
            .key("schedule-search")
            .gap(8.0)
            .min_h(24.0)
            .target()
            .role(Role::CheckBox)
            .label(name_of_search.clone())
            .checked(form.search)
            .on_press(go(Plan::Search(!form.search)))
            .child(
                row()
                    .fixed()
                    .center()
                    .size(13.0, 13.0)
                    .radius(3.0)
                    .border(1.0, if form.search { t.accent } else { t.muted })
                    .when(form.search, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 10.0))),
            )
            .child(say(name_of_search));
        let foot = row()
            .wrap()
            .justify(Justify::End)
            .gap(8.0)
            .child(
                quiet(t, w.t("chat.schedulesDialog.cancel"), go(Plan::Adding(false)))
                    .key("schedule-cancel")
                    .px(16.0)
                    .color(t.text),
            )
            .child(
                style::main_button(t, w.t("chat.schedulesDialog.saveSchedule"), go(Plan::Save))
                    .key("schedule-save")
                    .when(mine.busy || !form.ready(), style::pale(0.4)),
            );
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .radius(12.0)
            .border(1.0, t.border)
            .child(named(ask, asked))
            .child(named(name, title))
            .child(choices)
            .child(search)
            .child(small(
                t,
                w.say("chat.schedulesDialog.timesAreInYour", &[("tz", all.tz.as_str().into())]),
            ))
            .child(foot)
    }
}
