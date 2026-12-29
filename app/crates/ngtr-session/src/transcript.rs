//! A session's transcript as rows (`transcriptEntries` in `web/src/lib/agent/transcript.ts`, docs/product/code.md#a-quieter-transcript).

use std::sync::Arc;

use ngtr_protocol::{Item, ToolItem, ToolStatus};

/// Calls that fold: a run of them becomes one quiet line. Edits stay out: what changed should show on its own. The same
/// list as `QUIET` in transcript.ts; the recorded transcripts have a call of each, so the two can't differ unnoticed.
const QUIET: [&str; 21] = [
    "run_command",
    "read_file",
    "read_files",
    "outline",
    "list_dir",
    "glob",
    "grep",
    "git_status",
    "git_diff",
    "git_log",
    "git_blame",
    "search_sessions",
    "read_output",
    "read_background",
    "read_terminal",
    "read_computer_file",
    "list_computer_dir",
    "web_search",
    "fetch_url",
    "update_todos",
    "skill",
];

#[derive(Debug, Clone, PartialEq)]
pub enum Row {
    /// An item as itself; `index` is its place in the session.
    Item { index: usize, item: Arc<Item> },
    /// Lookups and commands in a row, as one line that opens to its calls ([`quiet_run`] says how it is going).
    Quiet { calls: Vec<Arc<Item>> },
}

impl Row {
    /// Stays the same while the row grows, so an open row stays open.
    pub fn id(&self) -> &str {
        match self {
            Row::Item { item, .. } => item.id(),
            Row::Quiet { calls } => calls.first().map_or("", |c| c.id()),
        }
    }
}

/// A call that folds. One that waits for the user's OK always shows on its own.
fn is_quiet(item: &Item) -> bool {
    matches!(item, Item::Tool(t) if QUIET.contains(&t.name.as_str()) && matches!(t.status, ToolStatus::Done | ToolStatus::Running | ToolStatus::Error))
}

/// An assistant message that shows nothing: only tool calls, no words, and no longer streaming.
fn is_empty(item: &Item) -> bool {
    matches!(item, Item::Assistant(a) if !a.is_streaming() && a.text.trim().is_empty() && a.reasoning.as_deref().is_none_or(|r| r.trim().is_empty()))
}

/// The rows of a transcript. A run of quiet calls goes on over what the user wouldn't see between them.
pub fn transcript(items: &[Arc<Item>]) -> Vec<Row> {
    let mut rows = Vec::new();
    let mut run = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if is_quiet(item) {
            run.push(item.clone());
        } else if run.is_empty() || !(is_empty(item) || matches!(**item, Item::Checkpoint(_))) {
            if !run.is_empty() {
                rows.push(Row::Quiet {
                    calls: std::mem::take(&mut run),
                });
            }
            rows.push(Row::Item { index, item: item.clone() });
        }
    }
    if !run.is_empty() {
        rows.push(Row::Quiet { calls: run });
    }
    rows
}

/// How a quiet row is going (`lookupsState`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Working<'a> {
    pub failed: usize,
    /// The call that runs now, shown instead of the summary.
    pub running: Option<&'a ToolItem>,
}

pub fn quiet_run(calls: &[Arc<Item>]) -> Working<'_> {
    let failed = calls
        .iter()
        .filter(|c| matches!(&***c, Item::Tool(t) if t.status == ToolStatus::Error))
        .count();
    Working {
        failed,
        running: crate::activity::running(calls),
    }
}
