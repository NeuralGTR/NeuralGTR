//! A session's subagents as a tree: who started whom, what each does, and which can be stopped
//! (`web/src/lib/agent/subagent-view.ts`).

use std::sync::Arc;

use ngtr_protocol::{Extra, Item, ToolItem, ToolStatus};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubagentState {
    Waiting,
    Working,
    Done,
    Failed,
    Stopped,
    Declined,
}

impl SubagentState {
    fn of(status: &ToolStatus) -> Self {
        match status {
            ToolStatus::Waiting => Self::Waiting,
            ToolStatus::Running => Self::Working,
            ToolStatus::Error => Self::Failed,
            ToolStatus::Denied => Self::Declined,
            ToolStatus::Stopped => Self::Stopped,
            _ => Self::Done,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Working => "working",
            Self::Done => "done",
            Self::Failed => "failed",
            Self::Stopped => "stopped",
            Self::Declined => "declined",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SubagentNode {
    /// Its `task` call's id: what stops it.
    pub id: String,
    pub title: String,
    pub agent: Option<String>,
    pub state: SubagentState,
    pub background: bool,
    /// The call it is on now; none while it thinks or once it ended.
    pub doing: Option<(String, Extra)>,
    pub steps: usize,
    pub tokens: u64,
    pub children: Vec<SubagentNode>,
}

fn tokens(items: &[Arc<Item>]) -> u64 {
    let of = |i: &Arc<Item>| match &**i {
        Item::Assistant(a) => a.usage.map_or(0, |u| u.input + u.output),
        Item::Tool(t) => tokens(&t.sub),
        _ => 0,
    };
    items.iter().map(of).sum()
}

/// On one line, and at most 120 of JavaScript's characters.
fn title(args: &Extra) -> String {
    let said = |k: &str| args.get(k).and_then(Value::as_str).filter(|s| !s.is_empty());
    let words = said("description").or_else(|| said("prompt")).unwrap_or_default();
    let line = words.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut room = 120;
    line.chars()
        .take_while(|c| {
            let fits = c.len_utf16() <= room;
            room = room.saturating_sub(c.len_utf16());
            fits
        })
        .collect()
}

fn node(it: &ToolItem) -> SubagentNode {
    let calls = || {
        it.sub.iter().filter_map(|i| match &**i {
            Item::Tool(t) => Some(&**t),
            _ => None,
        })
    };
    // One in the background: its call is done at once, and the background says how it is going.
    let state = SubagentState::of(it.background.as_ref().map_or(&it.status, |b| &b.status));
    let step = calls()
        .rev()
        .find(|c| state == SubagentState::Working && c.status == ToolStatus::Running);
    SubagentNode {
        id: it.id.clone(),
        title: title(&it.args),
        agent: it.subagent.as_ref().map(|s| s.agent.clone()),
        state,
        background: it.background.is_some(),
        doing: step.map(|s| (s.name.clone(), s.args.clone())),
        steps: calls().count(),
        tokens: tokens(&it.sub),
        children: calls().filter(|c| c.name == "task" && c.subagent.is_some()).map(node).collect(),
    }
}

/// The subagents of the last message, and any from before it still working in the background.
pub fn subagents(items: &[Arc<Item>]) -> Vec<SubagentNode> {
    let turn = items.iter().rposition(|i| matches!(&**i, Item::User(u) if u.auto.is_none()));
    let shown = items.iter().enumerate().filter_map(|(i, item)| {
        let Item::Tool(t) = &**item else { return None };
        let behind = t.background.as_ref().is_some_and(|b| b.status == ToolStatus::Running);
        let now = turn.is_none_or(|t| i > t) || behind;
        (t.name == "task" && t.subagent.is_some() && now).then(|| node(t))
    });
    shown.collect()
}

/// How many of them are at work, over every level.
pub fn working(nodes: &[SubagentNode]) -> usize {
    let of = |n: &SubagentNode| usize::from(n.state == SubagentState::Working) + working(&n.children);
    nodes.iter().map(of).sum()
}
