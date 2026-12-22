//! What a session is doing right now (`sessionActivity` in `web/src/lib/agent/activity.ts`).

use std::sync::Arc;

use ngtr_protocol::{Extra, Item, PlanStatus, Run, Session, TodoStatus, ToolItem, ToolStatus};

#[derive(Debug, Clone, PartialEq)]
pub enum Activity {
    NotStarted,
    /// A tool call waits for the user's OK.
    WaitingForOk,
    /// The agent asked something and stopped.
    Asked,
    /// A plan waits to be approved.
    PlanReady,
    /// The last turn ended in this error.
    Failed(String),
    /// Nothing runs, and the task list isn't finished.
    Paused {
        open: usize,
        total: usize,
    },
    Done,
    /// Folding earlier work into a summary.
    Compacting,
    /// A tool call runs; `subagent` when it is one of a subagent's.
    Tool {
        name: String,
        args: Extra,
        subagent: bool,
    },
    /// The model is writing a tool call.
    Drafting {
        tool: String,
        path: Option<String>,
    },
    Replying,
    /// Between steps: the task list's current one.
    Step(String),
    Thinking,
}

impl Activity {
    /// Whether it is the user's turn to answer.
    pub fn needs_user(&self) -> bool {
        matches!(self, Activity::WaitingForOk | Activity::Asked | Activity::PlanReady)
    }
}

/// `run`: the session's running turn, if any.
pub fn activity(session: &Session, run: Option<&Run>) -> Activity {
    match run {
        Some(run) if run.pending.is_some() => Activity::WaitingForOk,
        Some(_) => working(session),
        None => resting(session),
    }
}

fn resting(session: &Session) -> Activity {
    match session.items.last().map(|it| &**it) {
        None => return Activity::NotStarted,
        Some(Item::Error(e)) => return Activity::Failed(e.text.clone()),
        Some(Item::Plan(p)) if p.status == PlanStatus::Proposed => return Activity::PlanReady,
        Some(Item::Tool(t)) if t.name == "ask_user" => return Activity::Asked,
        Some(_) => {}
    }
    match session.todos.iter().filter(|t| t.status != TodoStatus::Completed).count() {
        0 => Activity::Done,
        open => Activity::Paused {
            open,
            total: session.todos.len(),
        },
    }
}

fn working(session: &Session) -> Activity {
    if session
        .items
        .iter()
        .any(|it| matches!(&**it, Item::Compaction(c) if c.status == "running"))
    {
        return Activity::Compacting;
    }
    // The newest thing in flight: a running tool, else the reply being written.
    for item in session.items.iter().rev() {
        match &**item {
            Item::Tool(t) if matches!(t.status, ToolStatus::Running | ToolStatus::Waiting) => {
                let inner = innermost(t);
                return Activity::Tool {
                    name: inner.name.clone(),
                    args: inner.args.clone(),
                    subagent: inner.id != t.id,
                };
            }
            Item::Assistant(a) if a.is_streaming() => {
                if let Some(d) = &a.drafting {
                    return Activity::Drafting {
                        tool: d.name.clone(),
                        path: d.path.clone(),
                    };
                }
                if !a.text.is_empty() {
                    return Activity::Replying;
                }
                break;
            }
            Item::Assistant(_) | Item::User(_) => break,
            _ => {}
        }
    }
    let step = session.todos.iter().find(|t| t.status == TodoStatus::InProgress);
    step.map_or(Activity::Thinking, |t| Activity::Step(t.content.clone()))
}

/// The call that runs deepest inside this one.
fn innermost(tool: &ToolItem) -> &ToolItem {
    running(&tool.sub).map_or(tool, innermost)
}

pub(crate) fn running(items: &[Arc<Item>]) -> Option<&ToolItem> {
    items.iter().rev().find_map(|it| match &**it {
        Item::Tool(t) if t.status == ToolStatus::Running => Some(&**t),
        _ => None,
    })
}
