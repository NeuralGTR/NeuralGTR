//! The menu over the message field while a `/` command is typed (`components/code/slash-menu.tsx`), and what a command
//! does. The host works out both from the web app's own list (`desktop/src/app-host/slash.ts`).

use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::{CommandRun, HostCommand, Mode, SessionSettings};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::style::hover;
use crate::words::Words;

/// It opens a panel this window doesn't have yet.
const NOT_YET: [&str; 1] = ["skills"];

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Command {
    pub name: String,
    description: String,
    hint: Option<String>,
    kind: String,
    source: Option<String>,
}

/// What a typed command does (`ReadyAction` in slash.ts).
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
enum Action {
    Send {
        text: String,
        mode: Option<Mode>,
        run: Option<CommandRun>,
    },
    Goal {
        objective: String,
    },
    Mode {
        mode: Mode,
    },
    New,
    Compact,
    ImportSkill,
    ExportSkill {
        name: String,
    },
    /// Asked beside the session, while the agent works too.
    Side {
        question: String,
    },
    #[serde(other)]
    NotYet,
}

/// The menu's state; its rows stay between openings, so it shows at once.
#[derive(Default)]
pub(crate) struct Slash {
    project: String,
    all: Vec<Command>,
    /// The row the arrow keys are at, of this menu or the one for `@`.
    pub(crate) at: usize,
    pub(crate) closed: bool,
    /// The session whose command the host works out now.
    asked: Option<Arc<str>>,
}

/// A key the menu takes from the message field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Move {
    By(isize),
    To(usize),
    /// Fills the field with the row the menu is at.
    Fill,
    /// The same for a command that takes words; one that doesn't runs.
    Run,
    /// The row that was pressed.
    Pick(usize),
    Close,
}

/// What is typed after the `/`, while it is still a command's name (`matchCommands` in commands.ts).
pub(crate) fn typed(draft: &str) -> Option<&str> {
    let is_name = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | ':' | '-');
    draft.strip_prefix('/').filter(|q| q.chars().all(is_name))
}

/// The commands for what is typed: those that start with it, then those that have it in their name or description.
pub(crate) fn matching<'a>(draft: &str, all: &'a [Command]) -> Vec<&'a Command> {
    let Some(q) = typed(draft).map(str::to_lowercase) else {
        return Vec::new();
    };
    let starts = |c: &&Command| c.name.to_lowercase().starts_with(&q);
    let has = |c: &&Command| c.name.to_lowercase().contains(&q) || c.description.to_lowercase().contains(&q);
    let first = all.iter().filter(starts);
    first.chain(all.iter().filter(|c| !starts(c) && has(c))).collect()
}

impl Slash {
    /// Moves within a menu of `count` rows.
    pub(crate) fn go(&mut self, by: Move, count: usize, menu: &str, cx: &mut Cx<Msg>) {
        match by {
            Move::To(i) => self.at = i,
            Move::By(n) => {
                self.at = (self.at.min(count - 1) + count).saturating_add_signed(n) % count;
                // The pointer leaving a row moves nothing, and doesn't scroll either.
                if n != 0 {
                    cx.reveal(format!("{menu}-{}", self.at));
                }
            }
            _ => {}
        }
    }
}

impl Desk {
    /// The project the open session works in: its worktree, when it has one.
    pub(crate) fn work_project(&self) -> Option<String> {
        self.session().map(|s| match self.shown_project(s) {
            Some(p) => p.id.clone(),
            // The projects aren't known yet.
            None => s.work_project_id.as_ref().unwrap_or(&s.project_id).clone(),
        })
    }

    fn offered(&self) -> Vec<&Command> {
        let here = self.work_project().is_some_and(|p| p == self.slash.project);
        if self.slash.closed || !here {
            return Vec::new();
        }
        let mut all = matching(self.draft(), &self.slash.all);
        // The host's chats answer a side question.
        all.retain(|c| c.name != "btw" || self.chats.state.is_some());
        all
    }

    pub(crate) fn slash_open(&self) -> bool {
        !self.offered().is_empty()
    }

    /// After every change of the draft: the list is read again each time the menu opens.
    pub(crate) fn slash_typed(&mut self, before: &str) {
        self.slash.closed = false;
        self.slash.at = 0;
        let draft = self.draft();
        if typed(draft).is_some()
            && typed(before).is_none()
            && let Some(project) = self.work_project()
        {
            let arg = json!({ "project": project });
            self.out(Out::Call(Tag::Commands(project), "app:commands", Some(arg)));
        }
    }

    pub(crate) fn have_commands(&mut self, project: String, value: Value) {
        let all: Vec<Command> = serde_json::from_value(value).unwrap_or_default();
        self.slash.all = all.into_iter().filter(|c| !NOT_YET.contains(&c.name.as_str())).collect();
        self.slash.project = project;
    }

    pub(crate) fn slash_moved(&mut self, by: Move, cx: &mut Cx<Msg>) {
        let count = self.offered().len();
        if count == 0 {
            return;
        }
        let at = self.slash.at.min(count - 1);
        match by {
            Move::Close => self.slash.closed = true,
            Move::To(_) | Move::By(_) => self.slash.go(by, count, "slash", cx),
            Move::Fill => self.fill(at, cx),
            Move::Pick(i) => self.fill(i, cx),
            Move::Run => {
                let picked = self.offered()[at];
                let whole = format!("/{}", picked.name);
                if picked.hint.is_some() {
                    return self.fill(at, cx);
                }
                if let Some(id) = self.open.clone() {
                    self.drafts.insert(id, whole);
                }
                self.slash.closed = true;
                self.send(false, cx);
            }
        }
    }

    fn fill(&mut self, i: usize, cx: &mut Cx<Msg>) {
        let Some(name) = self.offered().get(i).map(|c| format!("/{} ", c.name)) else {
            return;
        };
        if let Some(id) = self.open.clone() {
            self.drafts.insert(id, name);
        }
        cx.focus("message");
    }

    /// Whether the host still works out what a command of the open session does.
    pub(crate) fn slash_asked(&self) -> bool {
        self.slash.asked.is_some() && self.slash.asked == self.open
    }

    /// Asks the host what a typed command does. The words stay in the field until it has answered.
    pub(crate) fn ask_command(&mut self, id: &Arc<str>, text: String) {
        let Some(project) = self.work_project() else { return };
        self.slash.asked = Some(id.clone());
        let arg = json!({ "project": project, "text": text });
        self.out(Out::Call(Tag::Slash(id.clone(), text), "app:command", Some(arg)));
    }

    pub(crate) fn command_answered(&mut self, id: &Arc<str>, typed: String, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        self.slash.asked = None;
        // The user went on to something else, or wrote on: nothing runs that isn't in front of them.
        if self.open.as_ref() != Some(id) || self.draft().trim() != typed {
            return;
        }
        let say = |key: &str| self.words.t(&format!("code.codeWorkspace.{key}"));
        let beside = matches!(&reply, Ok(value) if value["kind"] == "side");
        if self.running() && !beside {
            self.attached.trouble = Some(say("steerLater"));
            return;
        }
        let action = match reply {
            Err(error) => {
                self.attached.trouble = Some(error);
                return;
            }
            Ok(Value::Null) => return self.go(id, typed, None, None, false, cx),
            Ok(value) => serde_json::from_value(value).unwrap_or(Action::NotYet),
        };
        let mode = |mode| SessionSettings {
            mode: Some(mode),
            ..Default::default()
        };
        match action {
            Action::Send { text, mode: to, run } => {
                if let Some(to) = to {
                    self.set(id, mode(to));
                }
                self.go(id, text, Some(typed), run, false, cx);
            }
            Action::Goal { objective } if objective.is_empty() => self.attached.trouble = Some(say("goalMissing")),
            Action::Goal { objective } => self.go(id, objective, None, None, true, cx),
            Action::Mode { mode: to } => {
                self.drafts.remove(id);
                self.set(id, mode(to));
            }
            Action::New => {
                self.drafts.remove(id);
                if let Some(project) = self.session().map(|s| s.project_id.clone()) {
                    self.start_session(project, None, cx);
                }
            }
            // The host's chats answer it.
            Action::Side { question } if self.chats.state.is_some() => self.ask_beside(question),
            Action::Compact => {
                let Some(ctx) = self.context() else {
                    self.attached.trouble = Some(self.no_turn());
                    return;
                };
                self.drafts.remove(id);
                let cmd = HostCommand::Compact { id: id.clone(), ctx };
                self.out(Out::Order(Tag::Compacted, cmd));
            }
            Action::ImportSkill | Action::ExportSkill { .. } => {
                self.drafts.remove(id);
                let project = self.session().map(|s| s.project_id.clone());
                let (channel, arg) = match action {
                    Action::ExportSkill { name } => ("code:skill-export", json!({ "project": project, "name": name })),
                    _ => (
                        "code:skill-import",
                        json!({ "project": project, "scope": "project", "kind": "zip" }),
                    ),
                };
                self.out(Out::Call(Tag::Done, channel, Some(arg)));
            }
            Action::NotYet | Action::Side { .. } => {
                let missing = [("agent", (&typed).into())];
                self.attached.trouble = Some(self.words.say("code.codeWorkspace.missing", &missing));
            }
        }
    }

    pub(crate) fn slash_menu(&self, t: &Theme, phone: bool) -> Option<El<Msg>> {
        offers(t, &self.words, &self.offered(), self.slash.at, phone, Msg::Slash)
    }
}

/// The menu of these commands, for Code and the chats, with what a move in it says.
pub(crate) fn offers(t: &Theme, w: &Words, all: &[&Command], at: usize, phone: bool, says: fn(Move) -> Msg) -> Option<El<Msg>> {
    let at = at.min(all.len().checked_sub(1)?);
    let rows = all.iter().enumerate().map(|(i, c)| {
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
        let from = tag(w, c);
        let spoken = [format!("/{}", c.name), c.description.clone(), from.clone().unwrap_or_default()].join(" ");
        option(t, "slash", i, i == at, spoken.trim_end().to_owned())
            .on_hover(move |over| says(if over { Move::To(i) } else { Move::By(0) }))
            .on_press(says(Move::Pick(i)))
            .child(text(format!("/{}", c.name)).mono().font_size(13.0).fixed())
            .maybe(c.hint.clone().filter(|_| !phone).map(|h| small(h).fixed()))
            .child(
                row()
                    .grow()
                    .when(phone, |r| r.justify(Justify::End))
                    .child(small(c.description.clone()).truncate()),
            )
            .maybe(from.map(|s| pill(t, s)))
    });
    Some(
        menu(t, "slash-menu")
            .p(4.0)
            .role(Role::ListBox)
            .label(w.t("code.slashMenu.commands"))
            .children(rows),
    )
}

/// Where a command comes from (`tag` in slash-menu.tsx).
fn tag(w: &Words, c: &Command) -> Option<String> {
    let from = c.name.split(':').next().unwrap_or_default();
    let source = c.source.as_deref();
    let tag = match (source, c.kind.as_str()) {
        (Some("plugin"), _) => format!("Plugin · {from}"),
        (Some("mcp"), _) => format!("MCP · {from}"),
        (_, "command") => "Command".to_owned(),
        (Some("project" | "user"), "skill") => "Skill".to_owned(),
        _ => return None,
    };
    let yours = if source == Some("user") {
        w.t("code.slashMenu.yours")
    } else {
        String::new()
    };
    Some(tag + &yours)
}

/// The box of a menu over the message field.
pub(crate) fn menu(t: &Theme, key: &str) -> El<Msg> {
    col()
        .key(key)
        .align(Align::Stretch)
        .max_h(288.0)
        .scroll()
        .radius(16.0)
        .border(1.0, t.border)
        .fill(t.background)
        .shadow(1.0, 3.0, everglass::Color::BLACK.with_alpha(if t.dark { 0.3 } else { 0.05 }))
}

/// A row of it. `on`: the arrow keys are at it.
pub(crate) fn option(t: &Theme, menu: &str, i: usize, on: bool, spoken: String) -> El<Msg> {
    row()
        .key(format!("{menu}-{i}"))
        .fixed()
        .min_h(44.0)
        .gap(12.0)
        .px(12.0)
        .py(6.0)
        .radius(12.0)
        .when(on, |r| r.fill(hover(t)))
        .role(Role::ListBoxOption)
        .checked(on)
        .label(spoken)
        .on_hover(move |over| Msg::Slash(if over { Move::To(i) } else { Move::By(0) }))
        .on_press(Msg::Slash(Move::Pick(i)))
}

/// What kind of thing a row is.
pub(crate) fn pill(t: &Theme, s: String) -> El<Msg> {
    row()
        .fixed()
        .max_w(160.0)
        .px(8.0)
        .radius(10.0)
        .border(1.0, t.border)
        .child(text(s).font_size(11.0).line_height(1.5).color(t.muted).truncate())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_offers_what_the_web_apps_does() {
        #[derive(Deserialize)]
        struct Menu {
            commands: Vec<Command>,
            offered: Vec<Offered>,
        }
        #[derive(Deserialize)]
        struct Offered {
            draft: String,
            names: Vec<String>,
        }
        let menu: Menu = serde_json::from_str(include_str!("../../../fixtures/slash.json")).unwrap();
        for case in menu.offered {
            let names: Vec<_> = matching(&case.draft, &menu.commands).iter().map(|c| c.name.clone()).collect();
            assert_eq!(names, case.names, "{}", case.draft);
        }
    }
}
