//! The open session's transcript, ready to draw. What was read of an item (its Markdown, its diffs) is kept until the
//! item changes, so a long session costs nothing while a reply streams in at its end.

use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use ngtr_protocol::{Drafting, Item, Run, Session};
use ngtr_session::{Activity, ChangedFile, Row, files_by_turn, transcript};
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
    /// An item as itself. `checkpoint`: the project's files were kept just before it.
    Item { read: Read, checkpoint: bool },
    /// Lookups and commands, folded into one line.
    Quiet { id: String, calls: Vec<Read> },
    /// What the turn that ended with this item changed; earlier turns are folded.
    Files {
        end: String,
        id: String,
        files: Vec<ChangedFile>,
        folded: bool,
    },
    /// Typed while the agent works, and not taken yet. `later`: it waits for the end of the turn.
    Queued { id: String, text: String, later: bool },
    /// The agent works, and has nothing to show for it now.
    Working,
}

impl Line {
    pub fn id(&self) -> &str {
        match self {
            Line::Item { read, .. } => read.item.id(),
            Line::Quiet { id, .. } | Line::Files { id, .. } | Line::Queued { id, .. } => id,
            Line::Working => "working",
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
            Item::Compaction(c) => parse(&c.text),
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
    /// What is written in each of its items.
    pub fn blocks(&self) -> impl Iterator<Item = &[Block]> {
        self.read.values().map(|r| &r.blocks[..])
    }

    /// The same session a moment later, or another one.
    pub fn next(&self, session: &Session, run: Option<&Run>) -> Talk {
        let mut read = HashMap::new();
        let mut get = |item: &Arc<Item>| {
            let known = self.read.get(item.id()).filter(|r| Arc::ptr_eq(&r.item, item)).cloned();
            let it = known.unwrap_or_else(|| Read::new(item));
            read.insert(item.id().to_owned(), it.clone());
            it
        };
        let mut rows = Vec::new();
        let last = session.items.last().map(|i| i.id());
        let turns = files_by_turn(&session.items);
        let newest = turns.last().map(|t| t.0);
        // A turn's files show under the row it ends with, once it has ended.
        let files = |end: &str, rows: &mut Vec<Line>| {
            let here = turns.iter().find(|t| t.0 == end);
            if let Some((_, files)) = here.filter(|_| run.is_none() || last != Some(end)) {
                rows.push(Line::Files {
                    end: end.to_owned(),
                    id: format!("files-{end}"),
                    files: files.clone(),
                    folded: newest != Some(end),
                });
            }
        };
        for row in transcript(&session.items) {
            match row {
                Row::Item { item, index } => {
                    if shows(&item) {
                        let before = index.checked_sub(1).map(|i| &*session.items[i]);
                        rows.push(Line::Item {
                            read: get(&item),
                            checkpoint: matches!(before, Some(Item::Checkpoint(_))),
                        });
                    }
                    files(item.id(), &mut rows);
                }
                Row::Quiet { calls } => {
                    rows.push(Line::Quiet {
                        id: calls.first().map_or("", |c| c.id()).to_owned(),
                        calls: calls.iter().map(&mut get).collect(),
                    });
                    files(calls.last().map_or("", |c| c.id()), &mut rows);
                }
            }
        }
        if let Some(run) = run {
            rows.extend(run.queue.iter().filter_map(|i| match &**i {
                Item::User(u) => Some(Line::Queued {
                    id: u.id.clone(),
                    text: u.text.clone(),
                    later: u.queued,
                }),
                _ => None,
            }));
            let speaks = matches!(session.items.last().map(|i| &**i), Some(Item::Assistant(_) | Item::Compaction(_)));
            if run.pending.is_none() && !speaks {
                rows.push(Line::Working);
            }
        }
        Talk { rows, read }
    }
}

/// Whether an item has anything to see: checkpoints and messages that are only tool calls don't.
fn shows(item: &Item) -> bool {
    match item {
        Item::Checkpoint(_) | Item::Other(_) => false,
        Item::Assistant(a) => {
            let thinks = a.reasoning.as_deref().is_some_and(|r| !r.trim().is_empty());
            a.is_streaming() || thinks || !a.text.trim().is_empty() || !a.retries.is_empty()
        }
        // Nothing was lost, so there is nothing to tell.
        Item::Compaction(c) => c.status != "failed",
        _ => true,
    }
}

fn clip(s: &str, most: usize) -> String {
    if s.chars().count() <= most {
        s.to_owned()
    } else {
        s.chars().take(most - 1).chain(['…']).collect()
    }
}

/// The call a reply writes now, and how much of it there is.
pub fn drafting(w: &Words, d: &Drafting) -> (String, String) {
    let path = [("path", d.path.as_deref().filter(|p| !p.is_empty()).unwrap_or("none").into())];
    let say = |key: &str, args: &[_]| w.say(&format!("code.codeWorkspace.drafting.{key}"), args);
    let words = match d.name.as_str() {
        "write_file" => say("write", &path),
        "edit_file" => say("edit", &path),
        "run_command" => say("command", &[]),
        "task" => say("task", &[]),
        name => say("other", &[("name", name.into())]),
    };
    let letters = i64::try_from(d.chars).unwrap_or(i64::MAX);
    let value = w.number(letters);
    (words, w.say("code.codeWorkspace.characters", &[("value", (&value).into())]))
}

/// A tool call in a few words (`toolActivity` in `web/src/lib/agent/activity.ts`).
pub(crate) fn call_named(w: &Words, name: &str, args: &ngtr_protocol::Extra) -> String {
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
        Activity::Tool {
            name,
            args,
            subagent: true,
        } => w.say("code.activity.subagent", &[("what", (&call_named(w, name, args)).into())]),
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
