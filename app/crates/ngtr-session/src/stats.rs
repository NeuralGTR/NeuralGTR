//! What a session has done so far, and what fills its model's window (`web/src/lib/agent/stats.ts`).

use std::collections::HashSet;
use std::sync::Arc;

use ngtr_protocol::{AssistantItem, CompactionItem, Item, ToolItem, ToolStatus};

/// A picture's share of the window, roughly.
const IMAGE_CHARS: usize = 4000;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Stats {
    pub turns: usize,
    pub tool_calls: usize,
    pub reads: usize,
    pub edits: usize,
    pub files_changed: usize,
    pub commands: usize,
    pub failed_commands: usize,
    pub subagents: usize,
    pub errors: usize,
    pub started_at: Option<i64>,
    pub subagent_tokens: u64,
    /// Counted by the providers; `cached` is inside `input`.
    pub input: u64,
    pub output: u64,
    pub cached: u64,
    /// About what the next request carries, by what takes it, largest first.
    pub parts: Vec<(&'static str, usize)>,
}

impl Stats {
    pub fn tokens(&self) -> usize {
        self.parts.iter().map(|p| p.1).sum()
    }
}

fn is_read(name: &str) -> bool {
    matches!(
        name,
        "read_file" | "read_files" | "outline" | "list_dir" | "glob" | "grep" | "git_status" | "git_diff"
    )
}

/// The part of the window a call's words and result take.
fn part_of(tool: &ToolItem) -> &'static str {
    match tool.name.as_str() {
        name if is_read(name) => "reading",
        "run_command" | "start_background" | "read_background" | "stop_background" | "run_terminal" | "read_terminal" => "commands",
        "web_search" | "fetch_url" => "web",
        "task" => "subagents",
        _ if !tool.changed_files().is_empty() => "edits",
        _ => "tools",
    }
}

/// As JavaScript counts.
fn length(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The length of a text cut in its middle to about `most`.
fn clipped(s: &str, most: usize) -> usize {
    let n = length(s);
    if n <= most {
        n
    } else {
        most * 6 / 10 + "\n[…]\n".chars().count() + most * 4 / 10
    }
}

/// The length of the message that stands in for everything a summary covers (`compactionMessage`).
fn summary(items: &[Arc<Item>], c: &CompactionItem) -> usize {
    const MOST: usize = 6000;
    let (mut said, mut count) = (0, 0);
    for item in items.iter().rev() {
        let Item::User(u) = &**item else { continue };
        if u.auto.is_some() {
            continue;
        }
        let line = 2 + clipped(u.text.trim(), 1500);
        if said + line > MOST && count > 0 {
            break;
        }
        said += line;
        count += 1;
    }
    let mut parts = vec![
        length("(Sent by NeuralGTR Code, not the user.)"),
        length("Checkpoint of this session's earlier work (the full transcript no longer fits; written by the app from it):\n")
            + length(c.text.trim()),
        length("Carry on from here: the work after this point follows."),
    ];
    if count > 0 {
        parts.push(length("The user's messages so far, latest last:\n") + said + count - 1);
    }
    parts.iter().sum::<usize>() + 2 * (parts.len() - 1)
}

/// Characters by part, in the order the parts first came.
#[derive(Default)]
struct Window {
    parts: Vec<(&'static str, usize)>,
    total: usize,
}

impl Window {
    fn add(&mut self, part: &'static str, n: usize) {
        if n == 0 {
            return;
        }
        self.total += n;
        match self.parts.iter_mut().find(|p| p.0 == part) {
            Some(p) => p.1 += n,
            None => self.parts.push((part, n)),
        }
    }
}

fn window(items: &[Arc<Item>]) -> Vec<(&'static str, usize)> {
    let mut w = Window::default();
    let covered = items.iter().enumerate().rev().find_map(|(i, item)| match &**item {
        Item::Compaction(c) if c.status == "done" => Some((i, c)),
        _ => None,
    });
    if let Some((i, c)) = covered {
        w.add("summary", summary(&items[..i], c));
    }
    // Thinking goes back to the model only within the turn it was written in.
    let turn = items.iter().rposition(|i| matches!(&**i, Item::User(u) if u.auto.is_none()));
    let mut instructions = 0;
    for (i, item) in items.iter().enumerate().skip(covered.map_or(0, |c| c.0 + 1)) {
        match &**item {
            Item::User(u) => {
                w.add("messages", length(&u.text));
                for a in &u.attachments {
                    if a.kind == "image" {
                        w.add("images", IMAGE_CHARS);
                    } else {
                        w.add("files", length(&a.text));
                    }
                }
            }
            Item::Assistant(a) => {
                // Counted before this step's own reply is added: `input` is what was sent for it.
                if let Some(input) = a.usage.map(|u| u.input).filter(|n| *n > 0) {
                    instructions = usize::try_from(input).unwrap_or_default().saturating_mul(4).saturating_sub(w.total);
                }
                w.add("replies", length(&a.text));
                if !a.calls.is_empty() && turn.is_none_or(|t| i > t) {
                    w.add("thinking", a.reasoning.as_deref().map_or(0, length));
                }
            }
            Item::Tool(tool) => {
                let args = serde_json::to_string(&tool.args).unwrap_or_default();
                w.add(part_of(tool), length(&args) + length(&tool.output));
                if tool.image.is_some() {
                    w.add("images", IMAGE_CHARS);
                }
            }
            _ => {}
        }
    }
    w.add("instructions", instructions);
    let mut parts: Vec<_> = w.parts.into_iter().map(|(part, n)| (part, (n + 2) / 4)).collect();
    parts.sort_by_key(|p| std::cmp::Reverse(p.1));
    parts
}

/// Subagents started in these steps, and by those subagents.
fn subagents(items: &[Arc<Item>]) -> usize {
    let tools = items.iter().filter_map(|i| if let Item::Tool(t) = &**i { Some(t) } else { None });
    tools.map(|t| usize::from(t.name == "task") + subagents(&t.sub)).sum()
}

fn tokens(items: &[Arc<Item>]) -> u64 {
    let of = |item: &Arc<Item>| match &**item {
        Item::Assistant(AssistantItem { usage: Some(u), .. }) => u.input + u.output,
        Item::Tool(t) => tokens(&t.sub),
        _ => 0,
    };
    items.iter().map(of).sum()
}

pub fn stats(items: &[Arc<Item>]) -> Stats {
    let mut s = Stats {
        subagents: subagents(items),
        parts: window(items),
        ..Stats::default()
    };
    let mut files = HashSet::new();
    for item in items {
        match &**item {
            Item::User(u) => {
                s.turns += usize::from(u.auto.is_none());
                s.started_at.get_or_insert(u.at);
            }
            Item::Assistant(AssistantItem { usage: Some(u), .. }) => {
                s.input += u.input;
                s.output += u.output;
                s.cached += u.cached.unwrap_or_default();
            }
            Item::Error(_) => s.errors += 1,
            Item::Tool(tool) => {
                s.tool_calls += 1;
                s.subagent_tokens += tokens(&tool.sub);
                s.reads += usize::from(is_read(&tool.name));
                if tool.name == "run_command" && tool.status != ToolStatus::Denied {
                    s.commands += 1;
                    let failed = tool.status == ToolStatus::Error || tool.exit_code.is_some_and(|c| c != 0);
                    s.failed_commands += usize::from(failed);
                }
                let changed = tool.changed_files();
                s.edits += usize::from(!changed.is_empty());
                files.extend(changed.iter().map(|e| e.path.as_str()));
            }
            _ => {}
        }
    }
    s.files_changed = files.len();
    s
}
