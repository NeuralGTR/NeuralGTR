//! Settings, Knowledge (`web/src/components/chat/knowledge-settings.tsx`): every knowledge base, what is in it and where
//! it is kept. The host keeps them; files and folders are read there too (`app:add-documents`).

use std::path::PathBuf;

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Knowledge, KnowledgeBase, KnowledgeSource};
use serde_json::{Value, json};

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out, Tag};
use crate::style::{Pic, hover, pic};
use crate::view::round;

/// Of a base's name.
const NAME: usize = 80;
/// Documents listed at first; a folder can bring hundreds.
const SHOWN: usize = 50;

#[derive(Debug, Clone)]
pub enum Shelf {
    /// The name of a new base, the address of a page, and a new name for this base.
    Name(String),
    Link(String),
    Rename(String, String),
    /// Done typing a base's name.
    Renamed,
    Create,
    /// Asks for a base someone exported, then what was picked and read, with the file's name.
    Import,
    Picked(Vec<PathBuf>),
    Read(String, Result<String, String>),
    /// Unfolds a base, or folds it.
    Open(String),
    AddLink(String),
    /// Asks for files for a base, or a folder; then what was picked.
    Files(String, bool),
    Add(String, Vec<PathBuf>),
    All,
    /// The question before a base is deleted.
    Sure,
    Remove(String),
    Export(String),
    Do(ChatCommand),
}

#[derive(Default)]
pub(crate) struct Books {
    name: String,
    link: String,
    /// The base that is unfolded; not chosen yet, it is the only one there is.
    open: Option<Option<String>>,
    renaming: Option<(String, String)>,
    all: bool,
    sure: bool,
}

fn go(what: Shelf) -> Msg {
    Msg::Chat(Act::Setting(Setting::Knowledge(what)))
}

fn cut(text: String) -> String {
    text.chars().take(NAME).collect()
}

impl Books {
    fn open<'a>(&'a self, known: &'a Knowledge) -> Option<&'a str> {
        match (&self.open, known.bases.as_slice()) {
            (Some(open), _) => open.as_deref(),
            (None, [one]) => Some(&one.id),
            _ => None,
        }
    }

    pub fn made(&mut self, said: &Value) {
        if let Some(id) = said["id"].as_str() {
            self.unfold(Some(id.to_owned()));
        }
    }

    fn unfold(&mut self, base: Option<String>) {
        self.open = Some(base);
        self.link.clear();
        (self.all, self.sure) = (false, false);
    }

    pub fn keep_typed(&mut self, out: &dyn Fn(Out)) {
        if let Some((id, name)) = self.renaming.take().filter(|r| !r.1.trim().is_empty()) {
            ask(Asked::Done, ChatCommand::KnowledgeRename { id, name }, out);
        }
    }

    pub fn act(&mut self, what: Shelf, known: &Knowledge, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let run = |command| ask(Asked::Done, command, out);
        let pick = |what, endings, then: fn(Option<String>, Vec<PathBuf>) -> Shelf, id: Option<String>, cx: &mut Cx<Msg>| {
            let ask = FileAsk {
                title: String::new(),
                what,
                endings,
                folder: None,
            };
            cx.ask_files(ask, move |paths| go(then(id, paths)));
        };
        match what {
            Shelf::Name(name) => self.name = cut(name),
            Shelf::Link(link) => self.link = link,
            Shelf::Rename(id, name) => self.renaming = Some((id, cut(name))),
            Shelf::Renamed => self.keep_typed(out),
            Shelf::Create => {
                let name = std::mem::take(&mut self.name);
                if !name.trim().is_empty() {
                    ask(Asked::BaseMade, ChatCommand::KnowledgeCreate { name }, out);
                }
            }
            Shelf::Import => pick(FileKind::One, vec!["json".to_owned()], |_, paths| Shelf::Picked(paths), None, cx),
            Shelf::Picked(paths) => {
                if let Some(path) = paths.into_iter().next() {
                    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    cx.spawn(move || go(Shelf::Read(name, std::fs::read_to_string(path).map_err(|e| e.to_string()))));
                }
            }
            // One that can't be read as text isn't a base: the host says so by its name.
            Shelf::Read(name, text) => run(ChatCommand::KnowledgeImport {
                name,
                text: text.unwrap_or_default(),
            }),
            Shelf::Open(id) => {
                self.keep_typed(out);
                let shut = self.open(known) == Some(&id);
                self.unfold((!shut).then_some(id));
            }
            Shelf::AddLink(id) => {
                let url = std::mem::take(&mut self.link);
                if !url.trim().is_empty() {
                    run(ChatCommand::KnowledgeLink { id, url });
                }
            }
            Shelf::Files(id, folder) => {
                let what = if folder { FileKind::Folder } else { FileKind::Many };
                let then = |id: Option<String>, paths| Shelf::Add(id.unwrap_or_default(), paths);
                pick(what, Vec::new(), then, Some(id), cx);
            }
            Shelf::Add(base, paths) => {
                if !paths.is_empty() {
                    let arg = json!({ "base": base, "paths": paths });
                    out(Out::Call(Tag::Chat(Asked::Done), "app:add-documents", Some(arg)));
                }
            }
            Shelf::All => self.all = true,
            Shelf::Sure => self.sure = true,
            Shelf::Remove(id) => {
                (self.renaming, self.sure) = (None, false);
                run(ChatCommand::KnowledgeRemove { id });
            }
            Shelf::Export(id) => ask(Asked::Export, ChatCommand::KnowledgeExport { id }, out),
            Shelf::Do(command) => run(command),
        }
    }
}

/// `Math.round(chars / 6)`
fn words(chars: u64) -> usize {
    ((chars + 3) / 6) as usize
}

impl Page<'_> {
    pub(crate) fn knowledge(&self) -> Vec<El<Msg>> {
        let (t, books, known) = (self.t, &self.setup().books, &self.s.knowledge);
        let field = self
            .blank(
                &books.name,
                self.word("settings.knowledge.newName"),
                self.word("settings.knowledge.namePlaceholder"),
            )
            .key("new-base")
            .on_input(|s| go(Shelf::Name(s)))
            .on_submit(go(Shelf::Create));
        let create = self
            .pictured(Pic::Plus, "settings.knowledge.create", 4.0, go(Shelf::Create))
            .key("create-base")
            .disabled(books.name.trim().is_empty());
        let import = self
            .press(self.word("settings.knowledge.import"), go(Shelf::Import))
            .key("import-base")
            .tooltip(self.word("settings.knowledge.importHint"));
        let buttons = row().gap(8.0).child(create).child(import);
        let form = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(field).child(buttons)
        } else {
            row()
                .align(Align::Stretch)
                .gap(8.0)
                .child(field.grow())
                .child(buttons.fixed().align(Align::Stretch))
        };
        let line = |words: String, bad: bool| {
            let ink = if bad { t.danger } else { t.muted };
            row()
                .px(4.0)
                .child(say(words).color(ink).role(if bad { Role::Alert } else { Role::Status }))
        };
        let mut all = vec![form];
        all.extend(known.error.clone().map(|e| line(e, true)));
        if self.signed_in() {
            let failed = |e: &String| self.w.say("settings.knowledge.syncError", &[("error", e.into())]);
            all.extend(known.sync_error.as_ref().map(|e| line(failed(e), true)));
            let arriving = |n: u32| self.w.say("settings.knowledge.arriving", &[("count", (n as usize).into())]);
            all.extend((known.missing > 0).then(|| line(arriving(known.missing), false)));
        }
        if known.bases.is_empty() {
            all.push(line(self.word("settings.knowledge.empty"), false));
        }
        let open = books.open(known);
        all.extend(known.bases.iter().map(|b| self.base(b, open == Some(b.id.as_str()))));
        all
    }

    /// `secondaryBtn` with a picture before its words.
    pub(crate) fn pictured(&self, picture: Pic, key: &str, gap: f32, press: Msg) -> El<Msg> {
        let words = self.word(key);
        row()
            .fixed()
            .center()
            .gap(gap)
            .min_h(38.0)
            .px(16.0)
            .radius(crate::style::ROUND)
            .border(1.0, self.t.border)
            .fill(self.t.background)
            .hover_fill(hover(self.t))
            .target()
            .label(words.clone())
            .on_press(press)
            .child(pic(picture, 15.0))
            .child(say(words))
    }

    fn base(&self, b: &KnowledgeBase, open: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let kept = if b.sync {
            "settings.knowledge.inAccount"
        } else {
            "settings.knowledge.onDevice"
        };
        let kept = self.word(kept);
        let summary = w.say(
            "settings.knowledge.summary",
            &[
                ("count", b.sources.len().into()),
                ("words", words(b.sources.iter().map(|s| s.chars).sum()).into()),
                ("kept", (&kept).into()),
            ],
        );
        let head = row()
            .key(format!("base-{}", b.id))
            .min_h(56.0)
            .gap(12.0)
            .py(12.0)
            .role(Role::Button)
            .label(format!("{} {summary}", b.name))
            .expanded(open)
            .on_press(go(Shelf::Open(b.id.clone())))
            .child(pic(Pic::Book, 18.0).color(t.muted))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(say(b.name.clone()).weight(500.0).truncate())
                    .child(small(t, summary)),
            )
            .child(pic(if open { Pic::Less } else { Pic::Down }, 16.0).color(t.muted));
        let inside = open.then(|| col().align(Align::Stretch).child(ui::divider(t)).child(self.opened(b).py(16.0)));
        col()
            .align(Align::Stretch)
            .px(if self.narrow { 16.0 } else { 20.0 })
            .radius(16.0)
            .border(1.0, t.border)
            .child(head)
            .maybe(inside)
    }

    fn opened(&self, b: &KnowledgeBase) -> El<Msg> {
        let (t, w, books) = (self.t, self.w, &self.setup().books);
        let id = || b.id.clone();
        let files = self
            .press(self.word("settings.knowledge.addFiles"), go(Shelf::Files(id(), false)))
            .key("add-files");
        let folder = self
            .press(self.word("settings.knowledge.addFolder"), go(Shelf::Files(id(), true)))
            .key("add-folder");
        let link = self
            .blank(
                &books.link,
                self.word("settings.knowledge.linkLabel"),
                self.word("settings.knowledge.linkPlaceholder"),
            )
            .key("add-link")
            .grow()
            .on_input(|s| go(Shelf::Link(s)))
            .on_submit(go(Shelf::AddLink(id())));
        let add = self
            .press(self.word("settings.knowledge.addLink"), go(Shelf::AddLink(id())))
            .key("add-link-now")
            .disabled(books.link.trim().is_empty());
        let picks = row().gap(8.0).child(files).child(folder);
        let link = row().align(Align::Stretch).gap(8.0).child(link).child(add);
        let adding = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(picks.wrap()).child(link)
        } else {
            let picks = picks.fixed().align(Align::Stretch);
            row().align(Align::Stretch).gap(8.0).child(picks).child(link.grow())
        };

        let reading = self.s.knowledge.reading.get(&b.id).copied().filter(|n| *n > 0).map(|n| {
            let words = w.say("settings.knowledge.reading", &[("count", (n as usize).into())]);
            row()
                .gap(8.0)
                .role(Role::Status)
                .label(words.clone())
                .child(ui::spinner(t, words.clone()))
                .child(say(words).color(t.muted))
        });

        let shown = if books.all { b.sources.len() } else { SHOWN };
        let rows = b.sources.iter().take(shown).enumerate().map(|(i, s)| {
            let line = (i > 0).then(|| ui::divider(t));
            col().align(Align::Stretch).maybe(line).child(self.document(&b.id, s))
        });
        let more = (b.sources.len() > shown).then(|| {
            let words = w.say("settings.knowledge.showAll", &[("count", b.sources.len().into())]);
            let press = row()
                .key("show-all")
                .px(12.0)
                .py(10.0)
                .role(Role::Button)
                .on_press(go(Shelf::All))
                .child(say(words).color(t.muted));
            col().align(Align::Stretch).child(ui::divider(t)).child(press)
        });
        let list = (!b.sources.is_empty()).then(|| {
            col()
                .align(Align::Stretch)
                .radius(12.0)
                .border(1.0, t.border)
                .role(Role::List)
                .label(b.name.clone())
                .children(rows)
                .maybe(more)
        });

        let typed = books.renaming.as_ref().filter(|r| r.0 == b.id).map_or(&b.name, |r| &r.1);
        let base = id();
        let name = self
            .blank(typed, self.word("settings.knowledge.name"), String::new())
            .key("base-name")
            .weight(500.0)
            .on_input(move |s| go(Shelf::Rename(base.clone(), s)))
            .on_submit(go(Shelf::Renamed));
        let name = col()
            .align(Align::Stretch)
            .gap(6.0)
            .child(say(self.word("settings.knowledge.name")).weight(500.0))
            .child(name);

        let title = self.word("settings.knowledge.keepInAccount");
        let hint = if self.signed_in() {
            "settings.knowledge.keepInAccountHint"
        } else {
            "settings.knowledge.signInToKeep"
        };
        let switch = self.signed_in().then(|| {
            let press = go(Shelf::Do(ChatCommand::KnowledgeSync { id: id(), on: !b.sync }));
            self.switch(b.sync, title.clone(), press).key("keep-base")
        });
        let keep = row()
            .gap(24.0)
            .justify(Justify::Between)
            .child(self.what(title.clone(), Some(self.word(hint))).grow().max_w(COLUMN))
            .maybe(switch);

        let export = self
            .pictured(Pic::Download, "settings.knowledge.export", 6.0, go(Shelf::Export(id())))
            .key("export-base")
            .tooltip(self.word("settings.knowledge.exportHint"))
            .disabled(b.sources.is_empty());
        let (delete, press) = if books.sure {
            ("settings.knowledge.confirmDelete", Shelf::Remove(id()))
        } else {
            ("settings.knowledge.delete", Shelf::Sure)
        };
        let delete = row()
            .key("delete-base")
            .min_h(36.0)
            .px(14.0)
            .radius(crate::style::ROUND)
            .hover_fill(hover(t))
            .target()
            .on_press(go(press))
            .child(say(self.word(delete)).color(t.danger));
        let last = row().wrap().gap(8.0).justify(Justify::Between).child(export).child(delete);
        col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(adding)
            .maybe(reading)
            .maybe(list)
            .child(name)
            .child(keep)
            .child(last)
    }

    fn document(&self, base: &str, s: &KnowledgeSource) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let url = s.url.as_ref().filter(|_| s.kind == "link");
        let named = |key: &str| w.say(key, &[("name", (&s.name).into())]);
        let icon = |p, name: String, title: &str, press| round(t, p, 15.0, name, press).size(36.0, 36.0).tooltip(self.word(title));
        let path = s.extra.get("path").and_then(Value::as_str);
        let shown = path.unwrap_or(&s.name).to_owned();
        let mut detail = match url {
            Some(url) => {
                let added = s.extra.get("addedAt").and_then(Value::as_i64).unwrap_or_default();
                let date = w.medium_date(added + self.s.zone * 60_000);
                w.say(
                    "settings.knowledge.linkDetail",
                    &[("host", host(url).into()), ("date", (&date).into())],
                )
            }
            None => w.say("settings.knowledge.fileDetail", &[("words", words(s.chars).into())]),
        };
        if s.extra.get("cut") == Some(&Value::Bool(true)) {
            detail = format!("{detail} · {}", self.word("settings.knowledge.cut"));
        }
        let again = url.map(|url| {
            let command = ChatCommand::KnowledgeLink {
                id: base.to_owned(),
                url: url.clone(),
            };
            icon(
                Pic::Refresh,
                named("settings.knowledge.readAgain"),
                "settings.knowledge.readAgainTitle",
                go(Shelf::Do(command)),
            )
        });
        let remove = ChatCommand::KnowledgeSourceRemove {
            id: base.to_owned(),
            source: s.id.clone(),
        };
        let remove = icon(
            Pic::Trash,
            named("settings.knowledge.removeSource"),
            "settings.knowledge.removeTitle",
            go(Shelf::Do(remove)),
        );
        row()
            .key(format!("document-{}", s.id))
            .gap(8.0)
            .ps(12.0)
            .pe(4.0)
            .py(4.0)
            .role(Role::ListItem)
            .child(pic(if url.is_some() { Pic::Globe } else { Pic::File }, 15.0).color(t.muted))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .py(4.0)
                    .tooltip(url.cloned().unwrap_or_else(|| shown.clone()))
                    .child(say(shown.clone()).truncate())
                    .child(small(t, detail).truncate()),
            )
            .maybe(again)
            .child(remove)
    }
}

/// `text-xs`
pub(crate) fn small(t: &Theme, words: impl Into<String>) -> El<Msg> {
    text(words).font_size(12.0).line_height(16.0 / 12.0).color(t.muted)
}

/// Wide enough for any hint.
const COLUMN: f32 = 672.0;

/// The host of an address, for a person to read.
fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |r| r.1);
    let all = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    all.rsplit('@').next().unwrap_or(all).split(':').next().unwrap_or(all)
}
