//! Sharing a chat or a project with other accounts (docs/product/sharing.md): the dialog while it is open.
//! `share_view.rs` draws it.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, People};
use serde_json::{Value, json};

use crate::chats::{Asked, Chats};
use crate::desk::{Msg, Out, Tag};

/// What is shared, by its id here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum What {
    Chat(String),
    Project(String),
}

#[derive(Debug, Clone)]
pub enum Share {
    Open(What),
    Close,
    Email(String),
    Invite,
    Uninvite(String),
    /// The chat goes to everyone in its shared project.
    WithProject,
    /// The read-only link on (a new one when it is on) or off.
    Link(bool),
    Notes(bool),
    /// The question before it ends, and the end: stopped by its owner, left by anyone else.
    Sure(bool),
    End,
    Report,
    /// One message of the open chat.
    ReportMessage(String),
    Reason(&'static str),
    Details(String),
    SendReport,
}

/// Which question an answer is to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ask {
    People,
    /// Someone was invited: their address goes from the box.
    Invited,
    Changed,
    Ended,
    Reported,
}

/// A report being written about a shared chat.
#[derive(Clone, Default)]
pub(crate) struct Report {
    /// The message it is about, or the whole chat.
    pub message: Option<String>,
    pub reason: Option<&'static str>,
    pub details: String,
    pub sent: bool,
}

#[derive(Clone)]
pub(crate) struct Sharing {
    pub what: What,
    /// Which opening of the dialog this is: an answer to one before is not for it.
    at: u32,
    pub email: String,
    pub busy: bool,
    pub error: Option<String>,
    pub people: Option<People>,
    /// The notes opened or folded by hand.
    pub notes: Option<bool>,
    pub sure: bool,
    pub report: Option<Report>,
}

impl Sharing {
    fn new(what: What, at: u32) -> Self {
        Self {
            what,
            at,
            email: String::new(),
            busy: false,
            error: None,
            people: None,
            notes: None,
            sure: false,
            report: None,
        }
    }

    fn ask(&self, ask: Ask, command: &ChatCommand, out: &dyn Fn(Out)) {
        out(Out::Call(Tag::Chat(Asked::Share(self.at, ask)), COMMAND, Some(json!(command))));
    }

    fn who(&self, out: &dyn Fn(Out)) {
        let command = match self.what.clone() {
            What::Chat(id) => ChatCommand::SharePeople { id },
            What::Project(id) => ChatCommand::ProjectPeople { id },
        };
        self.ask(Ask::People, &command, out);
    }

    /// Asks for a change; until the answer nothing else can be pressed.
    fn change(&mut self, ask: Ask, command: &ChatCommand, out: &dyn Fn(Out)) {
        self.busy = true;
        self.error = None;
        self.ask(ask, command, out);
    }
}

impl Chats {
    pub(crate) fn share(&mut self, what: Share, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let Some(state) = &self.state else { return };
        if let Share::ReportMessage(message) = what {
            let Some(id) = state.open.clone() else { return };
            self.shared += 1;
            let report = Report {
                message: Some(message),
                ..Report::default()
            };
            self.sharing = Some(Sharing {
                report: Some(report),
                ..Sharing::new(What::Chat(id), self.shared)
            });
            return;
        }
        if let Share::Open(what) = what {
            self.shared += 1;
            let new = Sharing::new(what, self.shared);
            if state.account.user.is_some() {
                new.who(out);
                cx.focus("invite-email");
            }
            self.projects.form = None;
            self.sharing = Some(new);
            return;
        }
        let Some(mine) = &mut self.sharing else { return };
        let owner = match &mine.what {
            What::Chat(id) => state
                .chats
                .get(id)
                .and_then(|c| c.shared.as_ref())
                .is_none_or(|s| s.role == "owner"),
            What::Project(id) => {
                let p = state.projects.iter().find(|p| p.id == *id);
                p.and_then(|p| p.shared.as_ref()).is_none_or(|s| s.role == "owner")
            }
        };
        match what {
            Share::Open(_) | Share::ReportMessage(_) => {}
            Share::Close => self.sharing = None,
            Share::Email(email) => mine.email = email,
            Share::Notes(open) => mine.notes = Some(open),
            Share::Sure(on) => mine.sure = on,
            Share::Report => mine.report = Some(Report::default()),
            Share::Reason(reason) => {
                if let Some(r) = &mut mine.report {
                    r.reason = Some(reason);
                }
            }
            Share::Details(details) => {
                if let Some(r) = &mut mine.report {
                    r.details = details.chars().take(2000).collect();
                }
            }
            _ if mine.busy => {}
            Share::Invite => {
                let email = mine.email.trim().to_owned();
                if !email.is_empty() {
                    let command = match mine.what.clone() {
                        What::Chat(id) => ChatCommand::ShareInvite { id, email },
                        What::Project(id) => ChatCommand::ProjectInvite { id, email },
                    };
                    mine.change(Ask::Invited, &command, out);
                }
            }
            Share::Uninvite(user) => {
                let command = match mine.what.clone() {
                    What::Chat(id) => ChatCommand::ShareUninvite { id, user },
                    What::Project(id) => ChatCommand::ProjectUninvite { id, user },
                };
                mine.change(Ask::Changed, &command, out);
            }
            Share::WithProject | Share::Link(_) | Share::SendReport => {
                let What::Chat(id) = mine.what.clone() else { return };
                match (what, &mine.report) {
                    (Share::Link(on), _) => mine.change(Ask::Changed, &ChatCommand::ShareLink { id, on }, out),
                    (Share::WithProject, _) => mine.change(Ask::Changed, &ChatCommand::Share { id, project: true }, out),
                    (
                        _,
                        Some(Report {
                            message,
                            reason: Some(reason),
                            details,
                            ..
                        }),
                    ) => {
                        let command = ChatCommand::ShareReport {
                            id,
                            message: message.clone(),
                            reason: (*reason).to_owned(),
                            details: details.trim().to_owned(),
                        };
                        mine.change(Ask::Reported, &command, out);
                    }
                    _ => {}
                }
            }
            Share::End => {
                let command = match mine.what.clone() {
                    What::Chat(id) if owner => ChatCommand::ShareStop { id },
                    What::Chat(id) => ChatCommand::ShareLeave { id },
                    What::Project(id) => ChatCommand::ProjectUnshare { id },
                };
                mine.change(Ask::Ended, &command, out);
            }
        }
    }

    pub(crate) fn share_answered(&mut self, at: u32, ask: &Ask, reply: Result<Value, String>, out: &dyn Fn(Out)) {
        let Some(mine) = self.sharing.as_mut().filter(|s| s.at == at) else {
            return;
        };
        if *ask != Ask::People {
            mine.busy = false;
        }
        let value = match reply {
            Ok(value) => value,
            Err(error) => {
                mine.error = Some(error);
                return;
            }
        };
        match ask {
            Ask::People => mine.people = serde_json::from_value(value).ok(),
            Ask::Invited => {
                mine.email.clear();
                mine.who(out);
            }
            Ask::Changed => mine.who(out),
            Ask::Ended => self.sharing = None,
            Ask::Reported => {
                if let Some(r) = &mut mine.report {
                    r.sent = true;
                }
            }
        }
    }
}
