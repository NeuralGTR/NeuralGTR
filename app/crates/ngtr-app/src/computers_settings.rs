//! Settings, Models, Your computers (`web/src/components/chat/anywhere-computers.tsx`;
//! docs/product/local-anywhere.md#on-the-other-device): the computers whose local models are used here, the account's others
//! that offer theirs, and how to connect one. The host reaches them and keeps their keys.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, ChatState, Computer, Joining, OtherComputer, Reached};
use serde_json::Value;

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::{Join, JoinAsk, go as join, read, tell};
use crate::local_models_view::{small, title};
use crate::style::{GREEN, Pic, pic};
use crate::view::round;

#[derive(Debug, Clone)]
pub enum Computing {
    Link(String),
    /// Connect by the link that was typed.
    Connect,
    /// Ask one of the account's to let this app in.
    Ask(String),
    Check(String),
    /// Forgetting one is asked about first.
    Sure(Option<(String, String)>),
    Forget,
}

#[derive(Default)]
pub(crate) struct Computed {
    others: Vec<OtherComputer>,
    link: String,
    error: Option<String>,
    sure: Option<(String, String)>,
}

fn go(what: Computing) -> Msg {
    join(Join::Computer(what))
}

impl Computed {
    pub fn load(out: &dyn Fn(Out)) {
        tell(JoinAsk::Computers, ChatCommand::Computers, out);
    }

    fn change(&mut self, command: ChatCommand, out: &dyn Fn(Out)) {
        self.error = None;
        tell(JoinAsk::Computer, command, out);
    }

    pub fn act(&mut self, what: Computing, state: &ChatState, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let asking = matches!(state.computers.join, Joining::Asking { .. });
        match what {
            Computing::Link(text) => self.link = text,
            Computing::Connect if !asking && !self.link.trim().is_empty() => {
                let link = Some(self.link.trim().to_owned());
                self.change(ChatCommand::JoinComputer { link, account: None }, out);
            }
            Computing::Ask(id) if !asking => {
                let account = Some(id);
                self.change(ChatCommand::JoinComputer { link: None, account }, out);
            }
            Computing::Connect | Computing::Ask(_) => {}
            Computing::Check(id) => self.change(ChatCommand::CheckComputer { id }, out),
            Computing::Sure(what) => {
                self.sure = what;
                if self.sure.is_some() {
                    cx.focus("sure");
                }
            }
            Computing::Forget => {
                if let Some((id, _)) = self.sure.take() {
                    self.change(ChatCommand::ForgetComputer { id }, out);
                }
            }
        }
    }

    pub fn replied(&mut self, asked: &JoinAsk, reply: Result<Value, String>) {
        if *asked == JoinAsk::Computers {
            match read(reply) {
                Ok(others) => self.others = others,
                Err(error) => self.error = Some(error),
            }
        } else if let Err(error) = reply {
            self.error = Some(error);
        }
    }
}

impl Page<'_> {
    fn computer_word(&self, key: &str) -> String {
        self.word(&format!("anywhere.computers.{key}"))
    }
    fn about_computer(&self, key: &str, name: &str) -> String {
        self.w.say(&format!("anywhere.computers.{key}"), &[("name", name.into())])
    }

    pub(crate) fn computer_question(&self) -> Option<El<Msg>> {
        let (_, name) = self.joins().computers.sure.as_ref()?;
        let (words, yes) = (self.about_computer("confirmRemove", name), self.about_computer("remove", name));
        Some(self.question(words, yes, go(Computing::Forget), go(Computing::Sure(None))))
    }

    pub(crate) fn computers(&self) -> El<Msg> {
        let (t, now, here) = (self.t, &self.joins().computers, &self.s.computers);
        let list = |key: &str, rows: Vec<El<Msg>>| {
            let rows = rows.into_iter().enumerate().map(|(i, one)| {
                let rule = (i > 0).then(|| ui::divider(t));
                col().align(Align::Stretch).role(Role::ListItem).maybe(rule).child(one)
            });
            let rows = col()
                .align(Align::Stretch)
                .role(Role::List)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .children(rows);
            let head = row().px(4.0).child(title(self.computer_word(key)));
            col().align(Align::Stretch).gap(8.0).child(head).child(rows)
        };
        let connected: Vec<_> = here.list.iter().map(|c| self.computer(c)).collect();
        let used = |c: &&OtherComputer| !here.list.iter().any(|h| h.account.as_ref() == Some(&c.id));
        let others: Vec<_> = now.others.iter().filter(used).map(|c| self.other_computer(c)).collect();
        let ended = match &here.join {
            Joining::Connected { line } => Some(say(line.clone()).color(t.muted).role(Role::Status)),
            Joining::Failed { error } => Some(say(error.clone()).color(t.danger).role(Role::Alert)),
            _ => None,
        };
        let error = now.error.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        col()
            .align(Align::Stretch)
            .gap(24.0)
            .child(say(self.computer_word("intro")).color(t.muted))
            .maybe((!connected.is_empty()).then(|| list("connected", connected)))
            .maybe((!others.is_empty()).then(|| list("account", others)))
            .child(self.computer_link())
            .maybe(ended)
            .maybe(error)
            .child(self.how_to_connect())
    }

    fn computer(&self, c: &Computer) -> El<Msg> {
        let t = self.t;
        let dot = match c.reach {
            Reached::Live => GREEN,
            Reached::Connecting => t.muted,
            _ => t.border,
        };
        let dot = row().fixed().size(6.0, 6.0).radius(3.0).fill(dot);
        let how = row().gap(6.0).child(dot).child(small(t, c.line.clone()));
        let about = c.about.iter().map(|a| {
            let words = small(t, a.words.clone());
            match a.note.as_ref().filter(|n| !n.is_empty()) {
                Some(note) => words.tooltip(note.clone()),
                None => words,
            }
        });
        let about = row().wrap().gap(8.0).role(Role::Status).child(how).children(about);
        let words = col()
            .align(Align::Stretch)
            .share(1.0)
            .min_w(160.0)
            .child(say(c.name.clone()).weight(500.0).truncate())
            .child(about);
        let bin = if self.narrow { 44.0 } else { 36.0 };
        let sure = go(Computing::Sure(Some((c.id.clone(), c.name.clone()))));
        row()
            .wrap()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(pic(Pic::Monitor, 18.0).color(t.muted).fixed())
            .child(words)
            .child(
                self.press(self.computer_word("check"), go(Computing::Check(c.id.clone())))
                    .key(format!("check-{}", c.id))
                    .label(self.about_computer("checkName", &c.name))
                    .disabled(c.reach == Reached::Connecting),
            )
            .child(
                round(t, Pic::Trash, 15.0, self.about_computer("remove", &c.name), sure)
                    .hover_color(t.danger)
                    .key(format!("forget-{}", c.id))
                    .size(bin, bin)
                    .fixed(),
            )
    }

    fn other_computer(&self, c: &OtherComputer) -> El<Msg> {
        let t = self.t;
        let (busy, code) = match &self.s.computers.join {
            Joining::Asking { account, code } => (true, (account.as_ref() == Some(&c.id)).then_some(code)),
            _ => (false, None),
        };
        let allow = code.and_then(Option::as_ref).map(|code| {
            let words = self.w.say("anywhere.computers.allow", &[("code", code.into())]);
            small(t, words).line_height(20.0 / 12.0).role(Role::Status)
        });
        let words = col()
            .align(Align::Stretch)
            .share(1.0)
            .min_w(0.0)
            .child(say(c.name.clone()).weight(500.0).truncate())
            .maybe(allow);
        let ask = self.computer_word(if code.is_some() { "asking" } else { "ask" });
        row()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(pic(Pic::Monitor, 18.0).color(t.muted).fixed())
            .child(words)
            .child(
                self.press(ask, go(Computing::Ask(c.id.clone())))
                    .key(format!("ask-{}", c.id))
                    .disabled(busy),
            )
    }

    fn computer_link(&self) -> El<Msg> {
        let (t, now) = (self.t, &self.joins().computers);
        let (busy, by_link) = match &self.s.computers.join {
            Joining::Asking { account, .. } => (true, account.is_none()),
            _ => (false, false),
        };
        let label = self.computer_word("linkLabel");
        let link = self
            .blank(&now.link, label.clone(), label)
            .key("computer-link")
            .share(1.0)
            .min_w(0.0)
            .on_input(|v| go(Computing::Link(v)))
            .on_submit(go(Computing::Connect));
        let connect = self
            .press(
                self.computer_word(if by_link { "asking" } else { "linkConnect" }),
                go(Computing::Connect),
            )
            .key("connect-computer")
            .disabled(busy || now.link.trim().is_empty());
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(row().px(4.0).child(title(self.computer_word("linkTitle"))))
            .child(row().px(4.0).child(say(self.computer_word("linkHint")).color(t.muted)))
            .child(row().gap(8.0).child(link).child(connect))
    }

    fn how_to_connect(&self) -> El<Msg> {
        let t = self.t;
        let step = |(i, key): (usize, &str)| {
            let words = self.computer_word(key).replace("<b>", "").replace("</b>", "");
            let at = row().fixed().w(20.0).child(say(format!("{}.", i + 1)).color(t.muted));
            row()
                .align(Align::Start)
                .role(Role::ListItem)
                .child(at)
                .child(say(words).color(t.muted).share(1.0).min_w(0.0))
        };
        let steps = ["stepOpen", "stepOn", "stepScan"].into_iter().enumerate().map(step);
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .radius(16.0)
            .fill(t.surface)
            .child(title(self.computer_word("howTitle")))
            .child(col().align(Align::Stretch).gap(6.0).role(Role::List).children(steps))
    }
}
