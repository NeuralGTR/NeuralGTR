//! The lines above the message field: the goal, the subagents at work, and what another model has to read first
//! (`goal-bar.tsx`, `subagent-tree.tsx`, `model-switch-note.tsx`).

use std::collections::HashMap;

use everglass::prelude::*;
use ngtr_protocol::{Goal, GoalStatus, HostCommand, Item};
use ngtr_session::{SubagentNode, SubagentState, subagents, working};

use crate::desk::{Desk, Model, Msg, Out, Tag};
use crate::style::{self, Pic, hover, pic};
use crate::talk::call_named;

/// The most turns a goal gets (`GOAL_ROUNDS` in `web/src/lib/agent/goal.ts`).
const ROUNDS: usize = 10;

/// What only the open session's lines know.
#[derive(Default)]
pub(crate) struct Bars {
    pub open: bool,
    /// Asked to stop: whether that failed.
    stops: HashMap<String, bool>,
}

impl Bars {
    pub(crate) fn not_stopped(&mut self, call: String) {
        // Not for one of a session that was closed since.
        self.stops.entry(call).and_modify(|failed| *failed = true);
    }
}

fn small(s: String) -> El<Msg> {
    text(s).font_size(12.0).line_height(4.0 / 3.0)
}

fn body(s: String) -> El<Msg> {
    text(s).font_size(14.0).line_height(10.0 / 7.0)
}

fn dot(size: f32) -> El<Msg> {
    row().fixed().size(size, size).radius(f64::from(size) / 2.0)
}

impl Desk {
    pub(crate) fn stop_subagent(&mut self, call: String) {
        let Some(id) = self.open.clone() else { return };
        self.bars.stops.insert(call.clone(), false);
        let cmd = HostCommand::StopSubagent { id, tool_id: call.clone() };
        self.out(Out::Order(Tag::SubagentStopped(call), cmd));
    }

    /// Goal mode's objective and where it stands.
    pub(crate) fn goal_bar(&self, t: &Theme) -> Option<El<Msg>> {
        let goal = self.session()?.goal.as_ref()?;
        let active = matches!(goal.status, GoalStatus::Working | GoalStatus::Checking);
        let mark = match goal.status {
            _ if active => dot(8.0).fill(t.accent).pulse(2.0, 0.0),
            GoalStatus::Done => dot(8.0).fill(style::change(t).0),
            _ => dot(8.0).fill(t.muted),
        };
        let line = row()
            .gap(8.0)
            .child(mark)
            .child(body(self.words.t("code.goalBar.goal")).weight(500.0).fixed())
            .child(body(goal.objective.clone()).truncate().tooltip(goal.objective.clone()).grow());
        Some(
            col()
                .key("goal")
                .align(Align::Stretch)
                .gap(2.0)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, if active { t.accent } else { t.border })
                .role(Role::Status)
                .child(line)
                .child(small(self.goal_stands(goal)).color(t.muted).margin(0.0, 0.0, 0.0, 16.0)),
        )
    }

    /// `goalLine` in `web/src/lib/agent/goal.ts`.
    fn goal_stands(&self, goal: &Goal) -> String {
        let round = goal.round as usize;
        let reason = goal.reason.clone().unwrap_or_default();
        let say = |key: &str, args: &[_]| self.words.say(&format!("code.goal.line.{key}"), args);
        match goal.status {
            GoalStatus::Working => say("turn", &[("round", round.into()), ("total", ROUNDS.into())]),
            GoalStatus::Checking => say("checking", &[("round", round.into())]),
            GoalStatus::Done => say("done", &[("count", round.into()), ("reason", (&reason).into())]),
            _ => say("ended", &[("count", round.into()), ("reason", (&reason).into())]),
        }
    }

    /// While subagents work: how many, opening to the tree.
    pub(crate) fn subagents_bar(&self, t: &Theme) -> Option<El<Msg>> {
        let nodes = subagents(&self.session()?.items);
        let count = working(&nodes);
        if count == 0 {
            return None;
        }
        let open = self.bars.open;
        let said = self.words.say("code.subagentTree.working", &[("count", count.into())]);
        let head = row()
            .key("subagents")
            .gap(8.0)
            .min_h(40.0)
            .px(12.0)
            .py(8.0)
            .target()
            .role(Role::Button)
            .label(said.clone())
            .expanded(open)
            .on_press(Msg::Subagents(!open))
            .child(pic(Pic::Users, 14.0).color(style::soft(t).1))
            .child(style::shimmer(t, body(said).truncate()).grow())
            .child(pic(if open { Pic::Fold } else { Pic::Down }, 14.0).color(t.muted));
        let tree = open.then(|| {
            let tree = self.tree(t, &nodes, 0);
            col().align(Align::Stretch).child(ui::divider(t)).child(
                col()
                    .key("subagent-tree")
                    .align(Align::Stretch)
                    .max_h(256.0)
                    .scroll()
                    .px(12.0)
                    .py(10.0)
                    .child(tree),
            )
        });
        Some(
            col()
                .align(Align::Stretch)
                .radius(12.0)
                .border(1.0, t.border)
                .child(head)
                .maybe(tree),
        )
    }

    /// The session's subagents, for the overview.
    pub(crate) fn subagent_tree(&self, t: &Theme) -> Option<El<Msg>> {
        let nodes = subagents(&self.session()?.items);
        (!nodes.is_empty()).then(|| self.tree(t, &nodes, 0))
    }

    fn tree(&self, t: &Theme, nodes: &[SubagentNode], level: usize) -> El<Msg> {
        let all = nodes.iter().map(|n| {
            let below = (!n.children.is_empty()).then(|| {
                let line = row().fixed().w(1.0).fill(t.border).align_self(Align::Stretch);
                let inside = self.tree(t, &n.children, level + 1).grow();
                row()
                    .align(Align::Stretch)
                    .margin(6.0, 0.0, 0.0, 7.0)
                    .gap(12.0)
                    .child(line)
                    .child(inside)
            });
            col()
                .key(n.id.clone())
                .align(Align::Stretch)
                .role(Role::ListItem)
                .child(self.subagent(t, n))
                .maybe(below)
        });
        let gap = if level == 0 { 10.0 } else { 8.0 };
        col().align(Align::Stretch).gap(gap).role(Role::List).children(all)
    }

    fn subagent(&self, t: &Theme, n: &SubagentNode) -> El<Msg> {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.subagentTree.{key}"));
        let works = n.state == SubagentState::Working;
        let failed = self.bars.stops.get(&n.id).copied();
        let stopping = works && failed == Some(false);
        let mark = match n.state {
            SubagentState::Working => dot(10.0).fill(t.accent).pulse(2.0, 0.0),
            SubagentState::Waiting => pic(Pic::Clock, 14.0).color(style::WAITS),
            SubagentState::Done => pic(Pic::Check, 14.0).color(style::change(t).0),
            SubagentState::Failed => pic(Pic::Alert, 14.0).color(t.danger),
            SubagentState::Stopped | SubagentState::Declined => pic(Pic::Close, 14.0).color(t.muted),
        };
        let doing = match (&n.doing, n.state) {
            _ if stopping => say("state.stopping"),
            (Some((name, args)), _) => call_named(w, name, args),
            (None, SubagentState::Working) => say("state.thinking"),
            (None, state) => say(&format!("state.{}", state.name())),
        };
        let doing = small(doing).truncate();
        let doing = match n.state {
            SubagentState::Working => style::shimmer(t, doing),
            SubagentState::Failed => doing.color(t.danger),
            _ => doing.color(t.muted),
        };
        let title = if n.title.is_empty() { say("subagent") } else { n.title.clone() };
        let agent = n.agent.clone().filter(|a| !a.is_empty()).map(|a| {
            row()
                .fixed()
                .px(6.0)
                .radius(9.0)
                .border(1.0, t.border)
                .child(text(a).font_size(11.0).line_height(16.0 / 11.0).color(t.muted))
        });
        let tokens = usize::try_from(n.tokens).unwrap_or(usize::MAX);
        let behind = if n.background { "true" } else { "false" };
        let note = w.say(
            "code.subagentTree.note",
            &[("steps", n.steps.into()), ("tokens", tokens.into()), ("background", behind.into())],
        );
        let lines = col()
            .grow()
            .align(Align::Stretch)
            .child(
                row()
                    .gap(8.0)
                    .child(body(title.clone()).truncate().tooltip(title.clone()))
                    .maybe(agent),
            )
            .child(doing)
            .child(small(note).truncate().color(t.muted))
            .maybe((works && failed == Some(true)).then(|| small(say("stopFailed")).color(t.danger).role(Role::Alert)));
        let stop = works.then(|| {
            row()
                .key("stop-subagent")
                .fixed()
                .center()
                .gap(4.0)
                .min_h(28.0)
                .px(10.0)
                .radius(14.0)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(w.say("code.subagentTree.stopNamed", &[("title", (&title).into())]))
                .disabled(stopping)
                .on_press(Msg::StopSubagent(n.id.clone()))
                .child(row().fixed().center().size(10.0, 10.0).child(style::stop(4.2).fill(t.text)))
                .child(small(say("stop")))
        });
        let mark = row().fixed().center().size(14.0, 20.0).child(mark);
        row().align(Align::Start).gap(10.0).child(mark).child(lines).maybe(stop)
    }

    /// A cap on what the agent may use is close, before a turn is stopped by it.
    pub(crate) fn limit_line(&self, t: &Theme) -> Option<El<Msg>> {
        let caps = &self.code_now()?.settings.limits;
        let near = crate::limits::near(&self.words, &self.session()?.items, caps)?;
        let said = self.words.say("code.codeWorkspace.atTheCapThe", &[("near", (&near).into())]);
        let line = row()
            .key("limit-near")
            .role(Role::Status)
            .px(12.0)
            .py(8.0)
            .radius(12.0)
            .border(1.0, t.accent.with_alpha(0.4))
            .fill(style::soft(t).0);
        Some(line.child(body(said).grow()))
    }

    /// Another model than the one that wrote the last reply reads all of the session first; said until it answers.
    pub(crate) fn switch_note(&self, t: &Theme) -> Option<El<Msg>> {
        if self.running() {
            return None;
        }
        let model = self.model()?;
        let last = self.session()?.items.iter().rev().find_map(|i| match &**i {
            Item::Assistant(a) => Some(a.model.as_deref()),
            _ => None,
        });
        let tokens = self.session_stats().tokens();
        if tokens == 0 || last.flatten().is_none_or(|last| last == model.id) {
            return None;
        }
        let price = model.listing["pricing"]["input"].as_f64().map(|p| tokens as f64 * p / 1e6);
        let (key, cost) = match place(model) {
            "provider" => price
                .filter(|c| *c > 0.0)
                .map_or(("provider", String::new()), |c| ("priced", dollars(c))),
            place => (place, String::new()),
        };
        let args = [("name", (&model.title).into()), ("tokens", tokens.into()), ("cost", (&cost).into())];
        let said = self.words.say(&format!("chat.modelSwitch.{key}"), &args);
        let line = text(said).font_size(12.0).line_height(20.0 / 12.0).color(t.muted);
        Some(row().key("switched").px(8.0).role(Role::Status).child(line.grow()))
    }
}

/// Where a model runs: on a computer of the user's, on their key, or on our servers.
fn place(model: &Model) -> &'static str {
    let connection = model.id.strip_prefix("ext:").and_then(|id| id.split_once(':')).map(|(c, _)| c);
    if connection.is_some_and(|c| c.starts_with("local") || c.starts_with("anywhere")) {
        "local"
    } else if model.listing["provider"].is_object() {
        "provider"
    } else {
        "ours"
    }
}

/// `formatCost` in `web/src/lib/chat/chat-usage.ts`: enough digits that a cheap reply isn't $0.00.
fn dollars(usd: f64) -> String {
    match usd {
        n if n < 0.0001 => "<$0.0001".to_owned(),
        n if n < 0.01 => format!("${n:.4}"),
        n if n < 1.0 => format!("${n:.3}"),
        n => format!("${n:.2}"),
    }
}
