//! The branch of a session that works in its own worktree, in its header (`worktree-menu.tsx`): how far it is, merging
//! it back and removing it.

use std::collections::HashMap;

use everglass::prelude::*;
use ngtr_protocol::Project;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::sidebar::{Question, Sure};
use crate::style::{self, Pic, hover, pic};
use crate::words::Words;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Branch {
    Status,
    Merge,
    /// Asked about first.
    Remove,
}

/// What is known of one worktree (`worktreeTransition` in `web/src/lib/agent/worktree-machine.ts`).
#[derive(Default, Clone)]
struct Tree {
    /// One call at a time, so an answer is always that call's.
    busy: Option<Branch>,
    info: Option<Info>,
    /// What a merge said.
    note: Option<String>,
    error: Option<String>,
}

#[derive(Clone)]
struct Info {
    base: String,
    ahead: usize,
    changed: usize,
}

/// By the worktree's id, so a merge goes on when the user looks at another session.
#[derive(Default)]
pub(crate) struct Trees(HashMap<String, Tree>);

fn summary(w: &Words, i: &Info) -> String {
    let say = |key: &str, args: &[_]| w.say(&format!("code.worktreeMenu.{key}"), args);
    let base = ("base", (&i.base).into());
    let mut line = match i.ahead {
        0 => say("noCommits", &[base]),
        n => say("ahead", &[("count", n.into()), base]),
    };
    if i.changed > 0 {
        line += " · ";
        line += &say("uncommitted", &[("count", i.changed.into())]);
    }
    line
}

impl Desk {
    /// What the menu's buttons do, in the worktree of the open session.
    pub(crate) fn branch(&mut self, act: Branch) {
        let Some(id) = self.session().and_then(|s| s.work_project_id.clone()) else {
            return;
        };
        if act != Branch::Status && self.running() {
            return;
        }
        if act == Branch::Remove {
            return self.ask_to_remove(id, "confirmRemove", false);
        }
        self.branch_call(id, act, false);
    }

    fn ask_to_remove(&mut self, id: String, key: &str, force: bool) {
        let Some(p) = self.projects.iter().find(|p| p.id == id) else {
            return;
        };
        let words = self.words.say(&format!("code.worktreeMenu.{key}"), &[("branch", name(p).into())]);
        let yes = self.words.t("code.worktreeMenu.removeWorktree");
        self.question = Some(Question {
            words,
            yes,
            sure: Sure::Worktree(id, force),
        });
    }

    pub(crate) fn branch_call(&mut self, id: String, act: Branch, force: bool) {
        let tree = self.trees.0.entry(id.clone()).or_default();
        if tree.busy.is_some() {
            return;
        }
        tree.busy = Some(act);
        tree.error = None;
        tree.note = None;
        let (channel, args) = match act {
            Branch::Status => ("code:worktree-status", json!({ "project": id })),
            Branch::Merge => ("code:worktree-merge", json!({ "project": id })),
            Branch::Remove => ("code:worktree-remove", json!({ "project": id, "force": force })),
        };
        self.out(Out::Call(Tag::Branch(id, act), channel, Some(args)));
    }

    pub(crate) fn branch_answered(&mut self, id: String, act: Branch, answer: Result<Value, String>, cx: &mut Cx<Msg>) {
        let Some(tree) = self.trees.0.get_mut(&id) else { return };
        tree.busy = None;
        match (act, answer) {
            (Branch::Status, Ok(v)) => {
                let count = |key: &str| usize::try_from(v[key].as_u64().unwrap_or_default()).unwrap_or_default();
                let base = v["baseBranch"].as_str().unwrap_or_default().to_owned();
                tree.info = Some(Info {
                    base,
                    ahead: count("ahead"),
                    changed: count("changed"),
                });
            }
            // How far it is now, with what the merge said kept beside it.
            (Branch::Merge, Ok(v)) => {
                self.branch_call(id.clone(), Branch::Status, false);
                if let Some(tree) = self.trees.0.get_mut(&id) {
                    tree.note = v["output"].as_str().map(str::to_owned);
                }
            }
            (Branch::Remove, Ok(_)) => {
                self.trees.0.remove(&id);
                self.projects.retain(|p| p.id != id);
            }
            (Branch::Remove, Err(error)) if error.contains("uncommitted") => {
                self.ask_to_remove(id, "confirmRemoveUncommitted", true);
            }
            // Its menu closed when the user was asked, so the reason is said below the transcript too.
            (Branch::Remove, Err(error)) => {
                tree.error = Some(error.clone());
                self.tell(error, cx);
            }
            (_, Err(error)) => tree.error = Some(error),
        }
    }

    /// The pill with the branch, which opens the menu.
    pub(crate) fn branch_menu(&self, env: &Env, p: &Project) -> El<Msg> {
        let t = env.theme;
        let words = self.words.clone();
        let tree = self.trees.0.get(&p.id).cloned().unwrap_or_default();
        let running = self.running();
        let branch = name(p).to_owned();
        let base = p.extra.get("baseBranch").and_then(Value::as_str).unwrap_or("its branch").to_owned();
        // As wide as a phone, less its margins.
        let wide = if env.size.width < 640.0 {
            env.size.width as f32 - 32.0
        } else {
            320.0
        };
        let said = self
            .words
            .say("code.worktreeMenu.thisSessionWorksIn", &[("branch", (&branch).into())]);
        row()
            .key("branch")
            .px(8.0)
            .min_h(28.0)
            .gap(4.0)
            .radius(14.0)
            .fill(hover(&t))
            .color(t.muted)
            .target()
            .role(Role::Button)
            .label(branch.clone())
            .tooltip(said)
            .on_press(Msg::Branch(Branch::Status))
            .child(pic(Pic::Branch, 12.0))
            .child(text(branch.clone()).mono().font_size(12.0).line_height(4.0 / 3.0).truncate())
            .popup(Side::Below, move || menu(&t, &words, &tree, running, &branch, &base).w(wide))
    }
}

fn name(p: &Project) -> &str {
    p.extra.get("branch").and_then(Value::as_str).unwrap_or_default()
}

fn menu(t: &Theme, w: &Words, tree: &Tree, running: bool, branch: &str, base: &str) -> El<Msg> {
    let say = |key: &str| w.t(&format!("code.worktreeMenu.{key}"));
    let body = |s: String| text(s).font_size(14.0).line_height(10.0 / 7.0);
    let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
    let about = rich(vec![
        Span::new(say("itsOwnCheckoutOn") + " ").color(t.muted),
        Span::new(branch).mono().color(t.text),
        Span::new(say("from") + " ").color(t.muted),
        Span::new(base).mono().color(t.text),
        Span::new(".").color(t.muted),
    ])
    .font_size(14.0)
    .line_height(10.0 / 7.0);
    let again = crate::view::round(t, Pic::Refresh, 14.0, say("refresh"), Msg::Branch(Branch::Status))
        .key("branch-refresh")
        .size(32.0, 32.0)
        .disabled(tree.busy.is_some())
        .stays_open();
    let stands = match &tree.info {
        Some(info) => body(summary(w, info)).color(t.text),
        None if tree.busy.is_some() => style::shimmer(t, body(say("checking"))),
        None => body(String::new()),
    };
    let button = |key: &str, words: String, act: Branch, ink: Color| {
        row()
            .key(key)
            .center()
            .min_h(40.0)
            .px(16.0)
            .radius(20.0)
            .target()
            .role(Role::Button)
            .label(words.clone())
            .disabled(tree.busy.is_some() || running)
            .on_press(Msg::Branch(act))
            .child(body(words).weight(500.0).color(ink))
    };
    let merging = tree.busy == Some(Branch::Merge);
    let merge = if merging {
        say("merging")
    } else {
        w.say("code.worktreeMenu.mergeInto", &[("base", base.into())])
    };
    let remove = say(if tree.busy == Some(Branch::Remove) {
        "removing"
    } else {
        "removeWorktree"
    });
    let buttons = col()
        .align(Align::Stretch)
        .gap(8.0)
        .pt(4.0)
        .child(button("merge", merge, Branch::Merge, t.background).fill(t.text).stays_open())
        .child(
            button("remove-worktree", remove, Branch::Remove, t.danger)
                .border(1.0, t.border)
                .hover_fill(hover(t)),
        );
    col()
        .fill(t.background)
        .color(t.text)
        .border(1.0, t.border)
        .radius(12.0)
        .shadow(8.0, 24.0, Color::BLACK.with_alpha(if t.dark { 0.4 } else { 0.08 }))
        .key("branch-menu")
        .role(Role::Dialog)
        .label(say("worktree"))
        .align(Align::Stretch)
        .gap(8.0)
        .p(12.0)
        .child(row().align(Align::Start).gap(8.0).child(about.grow()).child(again))
        .child(row().min_h(20.0).role(Role::Status).child(stands.grow()))
        .maybe(tree.note.clone().map(small))
        .maybe(tree.error.clone().map(|e| small(e).color(t.danger).role(Role::Alert)))
        .maybe(running.then(|| small(say("mergingAndRemovingWait"))))
        .child(buttons)
}
