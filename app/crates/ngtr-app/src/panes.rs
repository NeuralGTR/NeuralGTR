//! The Inspector's **Files** and **Changes** tabs (`files-panel.tsx` and `changes-view.tsx`).

use std::collections::BTreeSet;
use std::rc::Rc;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::{HostCommand, Item as Said};
use ngtr_session::{display_path, folders};
use ngtr_text::diff::{RawFile, RawKind, raw_files};
use ngtr_text::{mixed_returns, visible};
use serde_json::{Value, json};

use crate::comment::{Piece, bar, let_go};
use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::preview::Preview;
use crate::rows::{LETTER, can_open, counts, small_button};
use crate::sidebar::{Question, Sure};
use crate::style::{self, Pic, hover, pic};

#[derive(Debug, Clone, PartialEq)]
pub enum Pane {
    Reload,
    Filter(String),
    /// Opens a file's changes, or closes them.
    Turn(String),
    Words(String),
    Commit,
    /// Asks first.
    UndoAll,
    /// Shows a file here, wherever it was named.
    Show(String),
    /// Another sheet of the workbook shown.
    Sheet(usize),
    /// Back to the list from it.
    Files,
}

/// What the host was asked for these tabs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaneAsk {
    Paths,
    Diff,
    Repo,
    Commit,
    Undo,
    /// The file shown, by how many times one was asked for.
    Preview(u64),
    /// A picture in the Markdown file shown, by the same count and its place among them.
    Picture(u64, usize),
}

#[derive(Default)]
struct Listed {
    paths: Vec<String>,
    /// Its place in the tree, a folder or not, and all of it in small letters, for each path.
    looks: Vec<(usize, bool, String)>,
}

/// A file in the output of `git diff`.
#[derive(Clone)]
struct Changed {
    path: String,
    added: usize,
    removed: usize,
    piece: Arc<Piece>,
    kinds: Rc<Vec<RawKind>>,
}

impl From<RawFile> for Changed {
    fn from(f: RawFile) -> Self {
        let numbers = f.numbers();
        let (kinds, lines): (Vec<_>, Vec<_>) = f.lines.into_iter().unzip();
        let returns = {
            let inside = kinds.iter().zip(&lines).skip_while(|(k, _)| **k != RawKind::Hunk);
            let inside = inside.filter(|(k, l)| **k != RawKind::Hunk && !l.is_empty() && !l.starts_with('\\'));
            mixed_returns(&[&inside.map(|(_, l)| format!("{l}\n")).collect::<String>()])
        };
        Self {
            piece: Arc::new(Piece::new(&f.path, lines.into_iter().zip(numbers), returns)),
            kinds: Rc::new(kinds),
            path: f.path,
            added: f.added,
            removed: f.removed,
        }
    }
}

#[derive(Default)]
pub(crate) struct Panes {
    /// The project, the first checkpoint and how far the session was when they were read.
    of: Option<(Panel, String, Option<String>, usize, bool)>,
    files: Option<Rc<Listed>>,
    files_error: Option<String>,
    filter: String,
    changes: Option<Vec<Changed>>,
    changes_error: Option<String>,
    repo: bool,
    turned: Option<String>,
    words: String,
    busy: bool,
    note: Option<String>,
    pub(crate) preview: Option<Preview>,
    pub(crate) asks: u64,
}

impl Desk {
    /// After every change of the session or the panel: reads again only what may be different.
    pub(crate) fn panes_changed(&mut self) {
        if !self.panel || !matches!(self.tab, Panel::Files | Panel::Changes) {
            return;
        }
        let (Some(session), Some(project)) = (self.session(), self.work_project()) else {
            return;
        };
        let since = session.items.iter().find_map(|i| match &**i {
            Said::Checkpoint(c) => Some(c.snapshot.clone()),
            _ => None,
        });
        let of = (self.tab, project, since, session.items.len(), self.running());
        let p = &mut self.panes;
        if p.of.as_ref() == Some(&of) {
            return;
        }
        // Another project or session: nothing of the one before is shown, not even while it loads.
        if p.of.as_ref().is_none_or(|was| (&was.1, &was.2) != (&of.1, &of.2)) {
            *p = Panes {
                asks: p.asks,
                ..Panes::default()
            };
        }
        p.of = Some(of);
        self.read_pane();
    }

    /// The host is another one now, or was away.
    pub(crate) fn forget_panes(&mut self) {
        self.panes.of = None;
        self.panes_changed();
    }

    pub(crate) fn ask_pane(&self, ask: PaneAsk, channel: &'static str, more: Value) {
        let Some((_, project, ..)) = &self.panes.of else { return };
        let mut arg = more;
        arg["project"] = project.as_str().into();
        self.out(Out::Call(Tag::Pane(ask, project.clone()), channel, Some(arg)));
    }

    fn read_pane(&mut self) {
        if self.tab == Panel::Files {
            self.read_preview();
        }
        let tool = |ask, name: &str, args: Value| self.ask_pane(ask, "code:tool", json!({ "name": name, "args": args }));
        match &self.panes.of {
            Some((Panel::Files, ..)) => self.ask_pane(PaneAsk::Paths, "code:files", json!({})),
            Some((_, _, since, ..)) => {
                match since {
                    Some(id) => self.ask_pane(PaneAsk::Diff, "code:diff-since", json!({ "id": id })),
                    None => tool(PaneAsk::Diff, "git_diff", json!({ "everything": true })),
                }
                tool(PaneAsk::Repo, "git_status", json!({}));
            }
            None => {}
        }
    }

    pub(crate) fn pane_replied(&mut self, ask: PaneAsk, project: &str, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let p = &mut self.panes;
        if p.of.as_ref().is_none_or(|of| of.1 != project) {
            return;
        }
        let output = |v: &Value| v["output"].as_str().or(v.as_str()).unwrap_or_default().to_owned();
        match (ask, reply) {
            (PaneAsk::Preview(asked), reply) => self.preview_answered(asked, reply, cx),
            (PaneAsk::Picture(asked, at), reply) => self.picture_answered(asked, at, reply, cx),
            (PaneAsk::Paths, Ok(v)) => {
                p.files = Some(Rc::new(listed(serde_json::from_value(v).unwrap_or_default())));
                p.files_error = None;
            }
            (PaneAsk::Paths, Err(e)) => p.files_error = Some(e),
            (PaneAsk::Diff, Ok(v)) => {
                p.changes = Some(raw_files(&output(&v)).into_iter().map(Changed::from).collect());
                p.changes_error = None;
            }
            (PaneAsk::Diff, Err(e)) => p.changes_error = Some(e),
            (PaneAsk::Repo, reply) => p.repo = reply.is_ok_and(|v| !output(&v).contains("not a git repository")),
            (PaneAsk::Commit | PaneAsk::Undo, reply) => {
                p.busy = false;
                p.note = match reply {
                    Err(e) => Some(e),
                    Ok(_) if ask == PaneAsk::Undo => None,
                    Ok(v) if v["exitCode"] == 0 => {
                        p.words.clear();
                        Some(self.words.t("code.changesView.committed"))
                    }
                    Ok(v) => Some(output(&v)),
                };
                self.read_pane();
            }
        }
    }

    pub(crate) fn pane(&mut self, what: Pane) {
        let p = &mut self.panes;
        match what {
            Pane::Reload => self.read_pane(),
            Pane::Filter(s) => p.filter = s,
            // A file is read here, and that one is on another computer.
            Pane::Show(_) if self.elsewhere.on() => {}
            Pane::Show(path) => {
                (self.panel, self.tab) = (true, Panel::Files);
                self.panel_changed();
                self.show_file(path);
            }
            Pane::Sheet(i) => {
                if let Some(shown) = &mut p.preview {
                    shown.sheet = i;
                }
            }
            Pane::Files => p.preview = None,
            Pane::Turn(path) => p.turned = if p.turned.as_ref() == Some(&path) { None } else { Some(path) },
            Pane::Words(s) => p.words = s,
            Pane::Commit if p.busy || p.words.trim().is_empty() => {}
            Pane::Commit => {
                (p.busy, p.note) = (true, None);
                self.ask_pane(PaneAsk::Commit, "code:commit", json!({ "message": self.panes.words }));
            }
            Pane::UndoAll => {
                if let Some(id) = self.open.clone() {
                    self.question = Some(Question {
                        words: self.words.t("code.changesView.confirmUndoAll"),
                        yes: self.words.t("code.changesView.undoAllChangesIn"),
                        sure: Sure::UndoAll(id),
                    });
                }
            }
        }
    }

    /// The files go back to how they were before the session's first message. The user said yes.
    pub(crate) fn undo_all(&mut self, id: Arc<str>) {
        let first = self.view.sessions.get(&id).and_then(|s| {
            let project = self.project_of(s)?.clone();
            let first = s.items.iter().find(|i| matches!(&***i, Said::Checkpoint(_)))?;
            Some((first.id().to_owned(), project))
        });
        if let Some((item_id, project)) = first {
            self.panes.busy = true;
            let tag = Tag::Pane(PaneAsk::Undo, project.id.clone());
            let restore = None;
            self.out(Out::Order(
                tag,
                HostCommand::Rewind {
                    id,
                    item_id,
                    project,
                    restore,
                },
            ));
        }
    }

    pub(crate) fn files_pane(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w, p) = (&env.theme, &self.words, &self.panes);
        if let Some(shown) = &p.preview {
            return Some(self.preview_pane(t, shown));
        }
        let say = |key: &str| w.t(&format!("code.filesPanel.{key}"));
        let root = &self.shown_project(self.session()?)?.root;
        let files = p.files.clone();
        let count = files.as_ref().map_or(0, |f| f.looks.iter().filter(|l| !l.1).count());
        let known = [
            ("hasCount", if files.is_some() { "true" } else { "false" }.into()),
            ("count", count.into()),
        ];
        let folder = col()
            .grow()
            .align(Align::Stretch)
            .child(small(w.say("code.filesPanel.projectFolder", &known)).color(t.muted))
            .child(text(display_path(root)).mono().font_size(13.0).line_height(1.5));
        // Lighter words than a button's own, as in the web app.
        let show = row()
            .key("files-folder")
            .role(Role::Button)
            .label(say("showInFinder"))
            .center()
            .min_h(36.0)
            .px(12.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(style::hover(t))
            .on_press(Msg::Reveal(None))
            .target()
            .child(text(say("showInFinder")).font_size(14.0).line_height(10.0 / 7.0))
            .fixed();
        let head = row()
            .fixed()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(pic(Pic::Folder, 18.0).color(t.muted))
            .child(folder)
            .maybe((!self.away()).then_some(show));
        let filter = input(p.filter.clone())
            .key("files-filter")
            .placeholder(say("filterFiles"))
            .label(say("filterFiles"))
            .on_input(|s| Msg::Pane(Pane::Filter(s)))
            .font_size(14.0)
            .line_height(10.0 / 7.0)
            .h(32.0)
            .border(0.0, t.border)
            .px(0.0)
            .target()
            .grow();
        let filter = row()
            .fixed()
            .gap(8.0)
            .px(12.0)
            .py(8.0)
            .child(col().fixed().ps(4.0).child(pic(Pic::Search, 14.0).color(t.muted)))
            .child(filter)
            .child(self.reload(t, say("reloadFiles")));
        let query = p.filter.trim().to_lowercase();
        let shown: Vec<usize> = files.iter().flat_map(|f| 0..f.paths.len()).collect();
        let shown: Vec<usize> = match &files {
            Some(f) if !query.is_empty() => shown.into_iter().filter(|&i| f.looks[i].2.contains(&query)).collect(),
            _ => shown,
        };
        let note = match (&p.files_error, &files) {
            (Some(e), _) => Some(note(t, e.clone()).color(t.danger)),
            (_, None) => Some(note(t, say("loading"))),
            (_, Some(f)) if f.paths.is_empty() => Some(note(t, say("noFilesYetThe"))),
            _ if shown.is_empty() => Some(note(t, say("noFilesMatch"))),
            _ => None,
        };
        let list = files.map(|f| {
            let (t, open, finder, flat, away) = (*t, say("open"), say("showInFinder"), !query.is_empty(), self.away());
            let names: Vec<String> = shown
                .iter()
                .map(|&i| w.say("code.filesPanel.previewFile", &[("name", (&f.paths[i]).into())]))
                .collect();
            list(shown.len(), if env.touch { 44.0 } else { 36.0 }, move |row| {
                file(&t, &f, shown[row], flat, &open, &finder, (!away).then_some(&names[row]))
            })
            .key("files-list")
            .role(Role::List)
            .py(4.0)
            .grow()
        });
        let inside = col()
            .grow()
            .align(Align::Stretch)
            .child(head)
            .child(ui::divider(t))
            .child(filter)
            .child(ui::divider(t))
            .maybe(note)
            .maybe(list);
        Some(inside)
    }

    fn reload(&self, t: &Theme, name: String) -> El<Msg> {
        crate::view::round(t, Pic::Refresh, 14.0, name, Msg::Pane(Pane::Reload))
            .key("pane-reload")
            .tooltip(self.words.t("code.changesView.reload"))
            .size(32.0, 32.0)
    }

    pub(crate) fn changes_pane(&self, env: &Env) -> El<Msg> {
        let (t, w, p) = (&env.theme, &self.words, &self.panes);
        let say = |key: &str| w.t(&format!("code.changesView.{key}"));
        let since = p.of.as_ref().is_some_and(|of| of.2.is_some());
        let files = p.changes.as_deref().unwrap_or_default();
        let mut words = say(if since { "everyFileChangedIn" } else { "uncommittedChanges" });
        if !files.is_empty() {
            words += &format!(" · {}", w.say("code.changesView.files", &[("count", files.len().into())]));
        }
        let head = row()
            .fixed()
            .min_h(44.0)
            .gap(8.0)
            .px(16.0)
            .child(small(words).color(t.muted).grow())
            .child(self.reload(t, say("reloadChanges")));
        let note_of = match (&p.changes_error, &p.changes) {
            (Some(e), _) => Some(note(t, e.clone()).color(t.danger)),
            (_, None) => Some(note(t, say("loading"))),
            (_, Some(f)) if f.is_empty() => Some(note(t, say("noChanges"))),
            _ => None,
        };
        let each = files.iter().map(|f| {
            let open = p.turned.as_ref() == Some(&f.path);
            let line = row()
                .key(format!("change-{}", f.path))
                .min_h(44.0)
                .gap(12.0)
                .px(16.0)
                .hover_fill(hover(t))
                .role(Role::Button)
                .expanded(open)
                .label(visible(&f.path))
                .on_press(Msg::Pane(Pane::Turn(f.path.clone())))
                .child(
                    text(visible(&f.path))
                        .mono()
                        .font_size(13.0)
                        .line_height(10.0 / 7.0)
                        .truncate()
                        .grow(),
                )
                .child(counts(t, f.added, f.removed));
            let diff = open.then(|| self.raw(t, f, env));
            col().align(Align::Stretch).child(line).maybe(diff).child(ui::divider(t))
        });
        let list = col().align(Align::Stretch).maybe(note_of).children(each);
        let said = p.note.as_ref().map(|n| body(n.clone()).color(t.muted).role(Role::Status));
        let commit = p.repo.then(|| {
            let message = input(p.words.clone())
                .key("commit-message")
                .spelled()
                .placeholder(say("commitMessage"))
                .placeholder_color(t.text.with_alpha(0.5))
                .label(say("commitMessage"))
                .on_input(|s| Msg::Pane(Pane::Words(s)))
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .h(44.0)
                .px(16.0)
                .radius(22.0)
                .border(1.0, t.border)
                .focus_border(t.text.with_alpha(0.4));
            let go = style::main_button(t, say("commitAll"), Msg::Pane(Pane::Commit))
                .key("commit")
                .min_h(44.0)
                .px(20.0)
                .radius(22.0)
                .font_size(14.0)
                .line_height(10.0 / 7.0);
            let go = style::off(go, p.busy || p.words.trim().is_empty(), 0.4);
            // One under the other on a phone.
            if env.size.width < 640.0 {
                col().align(Align::Stretch).gap(8.0).child(message).child(go)
            } else {
                row().gap(8.0).child(message.grow()).child(go.fixed())
            }
        });
        let undo = (since && !files.is_empty()).then(|| {
            style::plain_button(t, say("undoAllChangesIn"), Msg::Pane(Pane::UndoAll))
                .key("undo-all")
                .align_self(Align::Start)
                .min_h(44.0)
                .px(16.0)
                .radius(22.0)
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .color(t.danger)
                .when(p.busy, style::pale(1.0))
        });
        let foot = col()
            .fixed()
            .align(Align::Stretch)
            .gap(12.0)
            .px(16.0)
            .py(16.0)
            .maybe(said)
            .maybe(commit)
            .maybe(undo);
        col()
            .grow()
            .align(Align::Stretch)
            .child(head)
            .child(ui::divider(t))
            .child(col().key("changes-list").grow().align(Align::Stretch).scroll().child(list))
            .child(ui::divider(t))
            .child(foot)
    }

    /// One file's part of the output, as git wrote it (`UnifiedDiff` in diff-view.tsx).
    fn raw(&self, t: &Theme, f: &Changed, env: &Env) -> El<Msg> {
        let (added, removed) = style::changed(t);
        let file = f.clone();
        let fill = move |i: usize| match file.kinds.get(i)? {
            RawKind::Added => Some(added),
            RawKind::Removed => Some(removed),
            RawKind::Plain | RawKind::Hunk => None,
        };
        let (kinds, muted) = (f.kinds.clone(), t.muted);
        let key = format!("raw-{}", f.path);
        let lines = f.piece.lines(&key, fill).px(12.0).highlight(move |i, words| {
            let span = Span::new(words.to_owned());
            vec![if kinds.get(i) == Some(&RawKind::Hunk) {
                span.color(muted)
            } else {
                span
            }]
        });
        let scale = env.text_scale;
        let inside = row()
            .align(Align::Stretch)
            .share(1.0)
            .fixed()
            .min_w(24.0 + (f.piece.widest + 1) as f32 * LETTER * scale)
            .child(lines);
        let picked = self.reading.picked.as_ref();
        let room = self.side_wide(env).min(env.size.width as f32);
        let diff = col()
            .align(Align::Stretch)
            .fill(t.surface)
            .child(row().scroll_x().child(inside))
            .maybe(bar(t, &self.words, picked, &key, 12.0, room, scale));
        let_go(diff, picked, &key)
    }
}

/// Files with the folders they are in, each folder right before what is in it (`withFolders` in
/// `web/src/lib/agent/files.ts`).
fn listed(files: Vec<String>) -> Listed {
    let mut all: BTreeSet<String> = BTreeSet::new();
    for f in &files {
        all.extend(
            f.match_indices('/')
                .map(|(at, _)| &f[..at])
                .chain([&f[..]])
                .map(|p| p.replace('/', "\0")),
        );
    }
    let paths: Vec<String> = all.into_iter().map(|p| p.replace('\0', "/")).collect();
    let dirs = folders(&paths);
    let look = |p: &String| (p.matches('/').count(), dirs.contains(p.as_str()), p.to_lowercase());
    let looks = paths.iter().map(look).collect();
    Listed { paths, looks }
}

fn file(t: &Theme, all: &Listed, i: usize, flat: bool, open: &str, finder: &str, preview: Option<&String>) -> El<Msg> {
    let path = &all.paths[i];
    let (depth, folder, _) = all.looks[i];
    let name = if flat { path } else { path.rsplit('/').next().unwrap_or(path) };
    let depth = if flat { 0 } else { depth };
    row()
        .key(format!("file-{path}"))
        .h_full()
        .gap(8.0)
        .pe(8.0)
        .ps(16.0 + depth as f32 * 14.0)
        .hover_fill(hover(t))
        .role(Role::ListItem)
        .label(path.clone())
        .child(pic(if folder { Pic::Folder } else { Pic::File }, 14.0).color(t.muted))
        .child(if folder {
            text(name.to_owned())
                .mono()
                .font_size(13.0)
                .line_height(1.5)
                .truncate()
                .tooltip(path.clone())
                .grow()
        } else {
            named(path, name, preview.cloned())
        })
        .when(!folder && preview.is_some() && can_open(path), |r| {
            r.child(small_button(t, open.to_owned(), Msg::OpenFile(path.clone())))
        })
        .when(!folder && preview.is_some(), |r| {
            r.child(small_button(t, finder.to_owned(), Msg::Reveal(Some(path.clone()))).key(format!("finder-{path}")))
        })
}

/// A file's name, which shows the file (`FileName` in files-panel.tsx).
pub(crate) fn named(path: &str, name: &str, preview: Option<String>) -> El<Msg> {
    let words = text(name.to_owned()).mono().font_size(13.0).line_height(1.5).truncate().grow();
    // On another computer it can't be shown.
    let Some(preview) = preview else {
        return words.tooltip(path.to_owned());
    };
    row()
        .key(format!("show-{path}"))
        .grow()
        .min_h(36.0)
        .target()
        .role(Role::Button)
        .label(preview)
        .tooltip(path.to_owned())
        .on_press(Msg::Pane(Pane::Show(path.to_owned())))
        .child(words)
}

fn body(s: String) -> El<Msg> {
    text(s).font_size(14.0).line_height(10.0 / 7.0)
}
fn small(s: String) -> El<Msg> {
    text(s).font_size(12.0).line_height(4.0 / 3.0)
}
fn note(t: &Theme, s: String) -> El<Msg> {
    body(s).color(t.muted).px(16.0).py(16.0)
}
