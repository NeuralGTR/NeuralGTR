//! Opening a project with one folder or several, or adding some to one (`folders-dialog.tsx`, `folders-machine.ts`). The
//! host keeps the folders that were picked; the window gives back the ids it got for them.

use std::path::PathBuf;

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::Frame;
use crate::style::{self, Pic, ROUND, hover, pic};
use crate::view::round;

#[derive(Debug, Clone, Deserialize)]
struct Picked {
    id: String,
    name: String,
    path: String,
}

#[derive(Debug, Clone)]
pub enum Gather {
    /// For a new project, or for the one with this id.
    Open(Option<String>),
    Pick,
    Dropped(Vec<PathBuf>),
    Over(bool),
    /// The first folder is the main one.
    First(String),
    Remove(String),
    Save,
    Close,
}

#[derive(Default, PartialEq)]
enum At {
    #[default]
    Editing,
    /// A file window is open, or dropped folders are being looked at. The answer to this attempt counts.
    Adding(u64),
    Saving(u64),
}

#[derive(Default)]
pub(crate) struct Folders {
    /// None adds to no project: they become a new one.
    project: Option<String>,
    all: Vec<Picked>,
    at: At,
    error: Option<String>,
    over: bool,
}

impl Desk {
    pub(crate) fn gather(&mut self, what: Gather, cx: &mut Cx<Msg>) {
        if let Gather::Open(project) = what {
            if self.folders.is_none() {
                let empty = Folders {
                    project,
                    ..Folders::default()
                };
                self.folders = Some(empty);
                cx.focus("pick-folder");
            }
            return;
        }
        // While a file window is open or the folders are saved, nothing else changes them.
        let Some(f) = self.folders.as_mut().filter(|f| f.at == At::Editing) else {
            return;
        };
        let attempt = self.gathers + 1;
        let (channel, arg) = match what {
            Gather::Open(_) => return,
            Gather::Close => return self.folders = None,
            Gather::Over(on) => return f.over = on,
            Gather::Remove(id) => {
                f.error = None;
                return f.all.retain(|p| p.id != id);
            }
            Gather::First(id) => {
                if let Some(at) = f.all.iter().position(|p| p.id == id) {
                    f.all[..=at].rotate_right(1);
                }
                return;
            }
            Gather::Pick => ("code:pick-folder", None),
            Gather::Dropped(paths) => {
                f.over = false;
                ("code:stage-dropped", Some(json!({ "paths": paths })))
            }
            Gather::Save if f.all.is_empty() => return,
            Gather::Save => {
                let ids: Vec<_> = f.all.iter().map(|p| &p.id).collect();
                match &f.project {
                    Some(project) => ("code:add-folder", Some(json!({ "project": project, "folders": ids }))),
                    None => ("code:add-project", Some(json!({ "folders": ids }))),
                }
            }
        };
        let saves = matches!(channel, "code:add-folder" | "code:add-project");
        f.at = if saves { At::Saving(attempt) } else { At::Adding(attempt) };
        self.gathers = attempt;
        self.out(Out::Call(Tag::Folders(attempt), channel, arg));
    }

    pub(crate) fn gathered(&mut self, attempt: u64, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let now = [At::Adding(attempt), At::Saving(attempt)];
        let Some(f) = self.folders.as_mut().filter(|f| now.contains(&f.at)) else {
            return;
        };
        let saved = f.at == At::Saving(attempt);
        f.at = At::Editing;
        match reply {
            Err(error) => f.error = Some(error),
            Ok(value) if saved => {
                let adds = self.folders.take().is_some_and(|f| f.project.is_some());
                let tag = if adds { Tag::Changed } else { Tag::Opened };
                self.replied(tag, value, cx);
            }
            Ok(value) => {
                f.error = None;
                for new in serde_json::from_value::<Vec<Picked>>(value).unwrap_or_default() {
                    // The same folder may be picked twice.
                    if !f.all.iter().any(|p| p.path == new.path) {
                        f.all.push(new);
                    }
                }
            }
        }
    }

    pub(crate) fn folders_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w) = (&env.theme, &*self.words);
        let f = self.folders.as_ref()?;
        let word = |key: &str| w.t(&format!("code.foldersDialog.{key}"));
        let count = |key: &str| w.say(&format!("code.foldersDialog.{key}"), &[("count", f.all.len().into())]);
        let old = f.project.as_ref().and_then(|id| self.projects.iter().find(|p| p.id == *id));
        // A project that was removed meanwhile has nowhere to add them.
        if f.project.is_some() && old.is_none() {
            return None;
        }
        let busy = f.at != At::Editing;
        let of = Msg::Gather;
        let frame = Frame {
            key: "folders",
            title: old.map_or_else(
                || word("openTitle"),
                |p| w.say("code.foldersDialog.addTitle", &[("name", (&p.name).into())]),
            ),
            wide: 544.0,
            close: of(Gather::Close),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let body = |s: String| text(s).font_size(14.0).line_height(10.0 / 7.0);
        let rows = f.all.iter().enumerate().map(|(i, p)| {
            let main = (old.is_none() && i == 0 && f.all.len() > 1).then(|| {
                row()
                    .fixed()
                    .px(8.0)
                    .py(2.0)
                    .radius(ROUND)
                    .border(1.0, t.border)
                    .child(small(t, word("main")))
            });
            let first = (old.is_none() && i > 0).then(|| {
                row()
                    .key(format!("first-{}", p.id))
                    .fixed()
                    .center()
                    .min_h(36.0)
                    .px(8.0)
                    .radius(ROUND)
                    .hover_fill(hover(t))
                    .target()
                    .disabled(busy)
                    .on_press(of(Gather::First(p.id.clone())))
                    .label(format!("{}: {}", word("makeMain"), p.name))
                    .child(small(t, word("makeMain")))
            });
            let remove = w.say("code.foldersDialog.remove", &[("name", (&p.name).into())]);
            row()
                .key(format!("folder-{}", p.id))
                .min_h(44.0)
                .gap(8.0)
                .px(8.0)
                .radius(8.0)
                .hover_fill(hover(t))
                .child(pic(Pic::Folder, 16.0))
                .child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .child(body(p.name.clone()).weight(500.0).truncate())
                        .child(small(t, p.path.clone()).truncate().tooltip(p.path.clone())),
                )
                .maybe(main)
                .maybe(first)
                .child(
                    round(t, Pic::Close, 14.0, remove, of(Gather::Remove(p.id.clone())))
                        .key(format!("remove-{}", p.id))
                        .size(36.0, 36.0)
                        .disabled(busy),
                )
        });
        let centred = |el: El<Msg>| row().justify(Justify::Center).child(el.text_center());
        let empty = f
            .all
            .is_empty()
            .then(|| centred(body(word("empty")).color(t.muted)).px(8.0).py(16.0));
        let add = word(if f.all.is_empty() { "add" } else { "addAnother" });
        let add = row()
            .key("pick-folder")
            .margin(4.0, 4.0, 4.0, 4.0)
            .center()
            .gap(8.0)
            .min_h(40.0)
            .px(16.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(add.clone())
            .on_press(of(Gather::Pick))
            .child(pic(Pic::Plus, 15.0))
            .child(body(add));
        let list = style::dashes(col())
            .key("folders-drop")
            .align(Align::Stretch)
            .gap(4.0)
            .p(8.0)
            .radius(12.0)
            .border(1.0, if f.over { t.text } else { t.border })
            .when(f.over, |c| c.fill(hover(t)))
            .on_drop(|paths| Msg::Gather(Gather::Dropped(paths)))
            .on_files_over(|on| Msg::Gather(Gather::Over(on)))
            .maybe(empty)
            .children(rows)
            .child(style::off(add, busy, 1.0))
            .child(centred(small(t, word("dropHint"))).px(8.0).pb(4.0));
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(8.0)
            .pb(16.0)
            .child(body(word(if old.is_some() { "addIntro" } else { "openIntro" })).color(t.muted))
            .child(list)
            .maybe(f.error.as_ref().map(|e| body(e.clone()).color(style::red(t)).role(Role::Alert)));
        let save = style::main_button(t, count(if old.is_some() { "addButton" } else { "openButton" }), of(Gather::Save))
            .key("folders-save")
            .min_h(40.0)
            .fill(t.text)
            .hover_fill(t.text)
            .color(t.background);
        let cancel = style::outline(t, word("cancel"), of(Gather::Close))
            .key("folders-cancel")
            .min_h(40.0);
        let foot = row()
            .fixed()
            .wrap()
            .justify(Justify::End)
            .gap(8.0)
            .px(24.0)
            .pb(24.0)
            .child(style::off(cancel, busy, 1.0))
            .child(style::off(save, busy || f.all.is_empty(), 0.5));
        Some(frame.around(inside, Some(foot)))
    }
}
