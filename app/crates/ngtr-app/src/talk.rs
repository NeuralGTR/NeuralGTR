//! The open session's transcript, ready to draw. What was read of an item (its Markdown, its diffs) is kept until the
//! item changes, so a long session costs nothing while a reply streams in at its end.

use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use ngtr_protocol::{Attachment, Item, Run, Session, ToolItem};
use ngtr_session::{Activity, Row, activity, transcript};
use ngtr_text::diff::{CONTEXT, Diff, diff};
use ngtr_text::markdown::{Block, parse, parse_streaming};
use serde_json::Value;

use crate::words::Words;

#[derive(Default)]
pub struct Talk {
    pub rows: Vec<Line>,
    read: HashMap<String, Read>,
}

pub enum Line {
    /// An item as itself.
    Item(Read),
    /// Lookups and commands, folded into one line.
    Quiet { id: String, calls: Vec<Read> },
    /// Typed while the agent works, and not taken yet.
    Queued(String),
    /// What it is doing now.
    Working(String),
}

impl Line {
    pub fn id(&self) -> &str {
        match self {
            Line::Item(r) => r.item.id(),
            Line::Quiet { id, .. } => id,
            Line::Queued(_) => "queued",
            Line::Working(_) => "working",
        }
    }
}

#[derive(Clone)]
pub struct Read {
    pub item: Arc<Item>,
    pub blocks: Rc<Vec<Block>>,
    pub diffs: Rc<Vec<(String, Diff)>>,
}

impl Read {
    fn new(item: &Arc<Item>) -> Read {
        let blocks = match &**item {
            Item::Assistant(a) if a.is_streaming() => parse_streaming(&a.text),
            Item::Assistant(a) => parse(&a.text),
            Item::Plan(p) => parse(&p.plan),
            _ => Vec::new(),
        };
        let diffs = match &**item {
            Item::Tool(t) => t
                .changed_files()
                .iter()
                .map(|e| (e.path.clone(), diff(&e.before, &e.after, CONTEXT)))
                .collect(),
            _ => Vec::new(),
        };
        Read {
            item: item.clone(),
            blocks: Rc::new(blocks),
            diffs: Rc::new(diffs),
        }
    }
}

impl Talk {
    /// The same session a moment later, or another one.
    pub fn next(&self, session: &Session, run: Option<&Run>, words: &Words) -> Talk {
        let mut read = HashMap::new();
        let mut get = |item: &Arc<Item>| {
            let known = self.read.get(item.id()).filter(|r| Arc::ptr_eq(&r.item, item)).cloned();
            let it = known.unwrap_or_else(|| Read::new(item));
            read.insert(item.id().to_owned(), it.clone());
            it
        };
        let mut rows = Vec::new();
        // What waits for an OK is shown with its question, below the transcript.
        let asked = run.and_then(|r| r.pending.as_ref()).map(|p| p.tool_id.as_str());
        for row in transcript(&session.items) {
            match row {
                Row::Item { item, .. } if shows(&item) && asked != Some(item.id()) => rows.push(Line::Item(get(&item))),
                Row::Item { .. } => {}
                Row::Quiet { calls } => rows.push(Line::Quiet {
                    id: calls.first().map_or("", |c| c.id()).to_owned(),
                    calls: calls.iter().map(&mut get).collect(),
                }),
            }
        }
        if let Some(run) = run {
            if asked.is_none() {
                rows.push(Line::Working(doing(words, &activity(session, Some(run)))));
            }
            rows.extend(run.queue.iter().filter_map(|i| match &**i {
                Item::User(u) => Some(Line::Queued(u.text.clone())),
                _ => None,
            }));
        }
        Talk { rows, read }
    }
}

/// Whether an item has anything to see: checkpoints and messages that are only tool calls don't.
fn shows(item: &Item) -> bool {
    match item {
        Item::Checkpoint(_) | Item::Other(_) => false,
        Item::Assistant(a) => !a.text.trim().is_empty() || a.reasoning.as_deref().is_some_and(|r| !r.trim().is_empty()),
        _ => true,
    }
}

/// What a call was about, for a line whose icon says what was done with it: a path, a command, a search.
pub fn about(w: &Words, tool: &ToolItem) -> (String, bool) {
    let arg = |k: &str| tool.args.get(k).and_then(Value::as_str).filter(|s| !s.is_empty());
    let what = match tool.name.as_str() {
        "read_file" | "outline" | "edit_file" | "multi_edit" | "write_file" | "delete_file" | "list_dir" => arg("path"),
        "run_command" | "start_background" | "run_terminal" => arg("command").and_then(|c| c.lines().next()),
        "grep" | "glob" => arg("pattern"),
        "fetch_url" => arg("url"),
        _ => None,
    };
    what.map_or_else(|| (call(w, tool), false), |s| (clip(s, 120), true))
}

pub fn names(files: &[Attachment]) -> String {
    files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>().join(", ")
}

fn clip(s: &str, most: usize) -> String {
    if s.chars().count() <= most {
        s.to_owned()
    } else {
        s.chars().take(most - 1).chain(['…']).collect()
    }
}

/// A tool call in a few words (`toolActivity` in `web/src/lib/agent/activity.ts`).
pub fn call(w: &Words, tool: &ToolItem) -> String {
    call_named(w, &tool.name, &tool.args)
}

fn call_named(w: &Words, name: &str, args: &ngtr_protocol::Extra) -> String {
    let arg = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or_default();
    let path = arg("path");
    match name {
        "read_file" | "outline" => w.say("code.activity.reading", &[("path", path.into())]),
        "read_files" => w.say(
            "code.activity.readingFiles",
            &[("count", args.get("files").and_then(Value::as_array).map_or(0, Vec::len).into())],
        ),
        "edit_file" | "multi_edit" => w.say("code.activity.editing", &[("path", path.into())]),
        "write_file" => w.say("code.activity.writing", &[("path", path.into())]),
        "apply_patch" => w.t("code.activity.patching"),
        "show_artifact" => w.say("code.activity.sharing", &[("path", path.into())]),
        "list_dir" if path.is_empty() => w.t("code.activity.lookingInProject"),
        "list_dir" => w.say("code.activity.lookingIn", &[("path", path.into())]),
        "glob" | "grep" => w.say("code.activity.searchingFor", &[("pattern", (&clip(arg("pattern"), 32)).into())]),
        "run_command" | "start_background" | "run_terminal" => {
            let command = clip(arg("command").lines().next().unwrap_or_default(), 80);
            w.say("code.activity.running", &[("command", (&command).into())])
        }
        "git_commit" => w.t("code.activity.committing"),
        "git_status" | "git_diff" | "git_log" | "git_blame" => w.t("code.activity.checkingGit"),
        "web_search" => w.say("code.activity.searchingWeb", &[("query", (&clip(arg("query"), 32)).into())]),
        "fetch_url" => w.t("code.activity.readingPage"),
        "task" => {
            let what = if arg("description").is_empty() {
                arg("prompt")
            } else {
                arg("description")
            };
            w.say("code.activity.subagent", &[("what", (&clip(what, 36)).into())])
        }
        "update_todos" => w.t("code.activity.updatingTodos"),
        "propose_plan" => w.t("code.activity.writingPlan"),
        _ => {
            let tool = name.strip_prefix("mcp__").and_then(|n| n.split("__").next()).unwrap_or(name);
            w.say("code.activity.using", &[("tool", tool.into())])
        }
    }
}

/// What a session is doing, for the list and below the transcript (`sessionActivity`).
pub fn doing(w: &Words, a: &Activity) -> String {
    match a {
        Activity::NotStarted => w.t("code.activity.notStarted"),
        Activity::WaitingForOk => w.t("code.activity.waitingOk"),
        Activity::Asked => w.t("code.activity.asked"),
        Activity::PlanReady => w.t("code.activity.planReady"),
        Activity::Failed(error) => w.say("code.activity.stopped", &[("error", (&clip(error, 60)).into())]),
        Activity::Paused { open, total } => w.say("code.activity.paused", &[("open", (*open).into()), ("total", (*total).into())]),
        Activity::Done => w.t("code.activity.done"),
        Activity::Compacting => w.t("code.activity.compacting"),
        Activity::Tool { name, args, .. } => call_named(w, name, args),
        Activity::Drafting { tool, path } => match tool.as_str() {
            "write_file" => w.say(
                "code.codeWorkspace.drafting.write",
                &[("path", path.as_deref().unwrap_or("none").into())],
            ),
            "edit_file" | "multi_edit" | "apply_patch" => w.say(
                "code.codeWorkspace.drafting.edit",
                &[("path", path.as_deref().unwrap_or("none").into())],
            ),
            "run_command" | "start_background" => w.t("code.codeWorkspace.drafting.command"),
            "task" => w.t("code.codeWorkspace.drafting.task"),
            _ => w.say("code.codeWorkspace.drafting.other", &[("name", tool.into())]),
        },
        Activity::Replying => w.t("code.activity.replying"),
        Activity::Step(step) => step.clone(),
        Activity::Thinking => w.t("code.activity.thinking"),
    }
}
