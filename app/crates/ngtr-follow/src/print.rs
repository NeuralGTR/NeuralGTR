//! A session as lines for a terminal, which can only add: each look at the session gives the text to print after the last.

use std::collections::HashMap;
use std::sync::Arc;

use ngtr_protocol::{Item, PlanStatus, Run, Session, ToolItem, ToolStatus};
use ngtr_session::{Activity, TextChange, activity, first_change, text_change};
use ngtr_text::diff::{CONTEXT, LineKind, diff};
use ngtr_text::{mixed_returns, visible, visible_line};

#[derive(Default)]
pub struct Printer {
    items: Vec<Arc<Item>>,
    /// The status each call was last printed with.
    calls: HashMap<String, ToolStatus>,
    doing: Option<Activity>,
    /// The last thing printed is a reply that may go on in the same line.
    open: bool,
}

impl Printer {
    pub fn next(&mut self, session: &Session, run: Option<&Run>) -> String {
        let mut out = String::new();
        let from = first_change(&self.items, &session.items);
        if session.items.len() < self.items.len() {
            self.line(&mut out, "[rewound]");
        }
        for (i, item) in session.items.iter().enumerate().skip(from) {
            let before = self.items.get(i).filter(|b| b.id() == item.id()).cloned();
            self.item(&mut out, before.as_deref(), item);
        }
        self.items.clone_from(&session.items);

        let doing = activity(session, run);
        if self.doing.as_ref() != Some(&doing) && (doing.needs_user() || run.is_none()) {
            self.line(&mut out, &format!("[{}]", describe(&doing)));
        }
        self.doing = Some(doing);
        out
    }

    fn line(&mut self, out: &mut String, text: &str) {
        if std::mem::take(&mut self.open) {
            out.push('\n');
        }
        out.push_str(&safe(text));
        out.push('\n');
    }

    fn item(&mut self, out: &mut String, before: Option<&Item>, item: &Item) {
        match item {
            Item::Assistant(a) => {
                let shown = if let Some(Item::Assistant(b)) = before {
                    b.text.as_str()
                } else {
                    ""
                };
                let added = match text_change(shown, &a.text) {
                    TextChange::Same => "",
                    TextChange::Added(more) => more,
                    TextChange::Replaced => {
                        self.line(out, "[starts over]");
                        a.text.as_str()
                    }
                };
                if !added.is_empty() {
                    out.push_str(&safe(added));
                    self.open = true;
                }
                if !a.is_streaming() && self.open {
                    self.open = false;
                    out.push('\n');
                }
            }
            Item::Tool(t) => self.call(out, t),
            // The others are printed once, and a plan again when it was answered.
            Item::Plan(p) if before.is_none() || p.status != PlanStatus::Proposed => {
                self.line(out, &format!("[plan, {:?}]\n{}", p.status, p.plan))
            }
            _ if before.is_some() => {}
            Item::User(u) => self.line(out, &format!("> {}", u.command.as_deref().unwrap_or(&u.text))),
            Item::Error(e) => self.line(out, &format!("[error] {}", e.text)),
            Item::Compaction(_) => self.line(out, "[summarizing earlier work]"),
            Item::Checkpoint(_) | Item::Plan(_) | Item::Other(_) => {}
        }
    }

    fn call(&mut self, out: &mut String, tool: &ToolItem) {
        if self.calls.get(&tool.id) != Some(&tool.status) {
            self.calls.insert(tool.id.clone(), tool.status.clone());
            let args = serde_json::to_string(&tool.args).unwrap_or_default();
            let cut: String = args.chars().take(160).collect();
            self.line(out, &format!("[{:?}] {} {}", tool.status, tool.name, visible(&cut)));
            for edit in tool.changed_files() {
                self.line(out, &changes(&edit.path, &edit.before, &edit.after));
            }
        }
        for inner in &tool.sub {
            if let Item::Tool(t) = &**inner {
                self.call(out, t);
            }
        }
    }
}

/// An edit as `git diff` would print it, with what can't be seen written out, as in the app.
fn changes(path: &str, before: &str, after: &str) -> String {
    let d = diff(before, after, CONTEXT);
    let returns = mixed_returns(&[before, after]);
    let mut out = format!("{} +{} -{}", visible(path), d.added, d.removed);
    for hunk in d.hunks {
        out += &format!("\n@@ -{} +{} @@", hunk.old_start, hunk.new_start);
        for line in hunk.lines {
            let mark = match line.kind {
                LineKind::Same => ' ',
                LineKind::Added => '+',
                LineKind::Removed => '-',
            };
            out += &format!("\n{mark}{}", visible_line(&line.text, returns));
        }
    }
    out
}

pub fn describe(activity: &Activity) -> String {
    match activity {
        Activity::NotStarted => "not started".to_owned(),
        Activity::WaitingForOk => "waits for an OK, to be given in the app or in ngtr".to_owned(),
        Activity::Asked => "asked a question".to_owned(),
        Activity::PlanReady => "a plan waits for review".to_owned(),
        Activity::Failed(error) => format!("stopped: {error}"),
        Activity::Paused { open, total } => format!("paused, {open} of {total} steps left"),
        Activity::Done => "done".to_owned(),
        Activity::Compacting => "summarizing earlier work".to_owned(),
        Activity::Tool { name, subagent, .. } => format!("{}runs {name}", if *subagent { "a subagent " } else { "" }),
        Activity::Drafting { tool, .. } => format!("writes a {tool} call"),
        Activity::Replying => "writes a reply".to_owned(),
        Activity::Step(step) => step.clone(),
        Activity::Thinking => "thinks".to_owned(),
    }
}

/// Without control characters: what a model or a command wrote must not steer the terminal.
pub fn safe(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect()
}

#[cfg(test)]
mod tests {
    use ngtr_client::Core;
    use ngtr_protocol::parse_message;
    use serde_json::Value;

    use super::*;

    /// The session recorded from the real host, printed as it happened.
    #[test]
    fn a_followed_session_prints_everything_once() {
        let rows: Vec<Value> =
            serde_json::from_str(&include_str!("../../../fixtures/session.json").replace(r#"\ud83c""#, r#"\ufffd""#)).unwrap();
        let (mut core, mut printer, mut out) = (Core::default(), Printer::default(), String::new());
        core.connected(false);
        for row in rows {
            if let Some(text) = row["host"].as_str() {
                core.receive(parse_message(text).unwrap()).unwrap();
            } else if row["client"]["t"] == "command" {
                let _ = core.command(serde_json::from_value(row["client"]["cmd"].clone()).unwrap());
            }
            if let Some(s) = core.view().sessions.get("s1") {
                out += &printer.next(s, core.view().running.get("s1").map(|r| &**r));
            }
        }
        for item in &core.view().sessions["s1"].items {
            let said = match &**item {
                Item::User(u) => format!("> {}\n", safe(&u.text)),
                Item::Assistant(a) if !a.text.is_empty() => format!("{}\n", safe(&a.text)),
                _ => continue,
            };
            assert!(out.contains(&said), "{said:?} is missing from\n{out}");
        }
        assert_eq!(out.matches("waits for an OK").count(), 1, "{out}");
        assert!(out.contains("[Waiting] run_command") && out.contains("[Done] run_command"), "{out}");
    }

    #[test]
    fn text_cannot_steer_the_terminal() {
        assert_eq!(safe("a\u{1b}[2J\u{9b}1m\r\n\tb\u{7}"), "a[2J1m\n\tb");
    }

    #[test]
    fn a_change_that_cannot_be_seen_is_written_out() {
        assert_eq!(
            changes("a\u{202e}.ts", "let a;", "let\u{200b} a;\u{1b}[2J"),
            "a<U+202E>.ts +1 -1\n@@ -1 +1 @@\n-let a;\n+let<U+200B> a;<U+001B>[2J"
        );
        assert!(changes("a", "x\r\ny\r\n", "x\ny\n").contains("-x<U+000D>\n"));
        assert!(!changes("a", "x\r\ny\r\n", "x\r\nz\r\n").contains("U+000D"));
    }
}
