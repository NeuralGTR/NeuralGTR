//! The list of projects and their sessions, as `code-workspace.tsx`, `project-group.tsx` and the desktop app's
//! `sidebar.tsx` draw it.

use std::collections::HashMap;
use std::sync::Arc;

use everglass::Rule;
use everglass::prelude::*;
use ngtr_protocol::{HostCommand, Project, Session, SessionSettings};
use ngtr_session::{HitField, ListedSession, SessionHit, TabsEvent, search_sessions, session_list};
use serde_json::{Value, json};

use crate::automations::Auto;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::style::{self, Pic, ROUND, hover, pic};
use crate::talk::doing;
use crate::view::{above_side, round, top};
use crate::worktree::Branch;

pub(crate) const WIDTH: f32 = 280.0;

/// What a project's menu does.
#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    Worktree,
    /// A new session from a file someone exported.
    Import,
    Reveal,
    Editor(String),
    Find(String),
    RemoveFolder(String),
    Network(bool),
    Sandbox(bool),
    Remove,
}

/// Something that is asked about first.
#[derive(Debug, Clone, PartialEq)]
pub enum Sure {
    RemoveProject(String),
    Delete(Arc<str>),
    /// Its worktree has changes that aren't committed.
    Discard(Arc<str>),
    /// Every change of the session.
    UndoAll(Arc<str>),
    /// A worktree, by its id; with `true` its uncommitted changes too.
    Worktree(String, bool),
    Automation(String),
    /// The read-only link of the session shown.
    Link,
    /// By its name, and whose it is.
    Skill(String, crate::skills::Whose),
}

pub(crate) struct Question {
    pub words: String,
    pub yes: String,
    pub sure: Sure,
}

fn folders<'a>(p: &'a Project, name: &str) -> impl Iterator<Item = &'a str> {
    p.extra
        .get(name)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

fn is(p: &Project, name: &str) -> bool {
    p.extra.get(name) == Some(&Value::Bool(true))
}

pub(crate) fn missing(p: &Project) -> impl Iterator<Item = &str> {
    folders(p, "missing")
}

fn last(path: &str) -> String {
    path.rsplit(['/', '\\']).next().unwrap_or(path).to_owned()
}

impl Desk {
    pub(crate) fn sandboxed(&self, p: &Project) -> bool {
        self.sandbox && is(p, "sandbox")
    }

    /// A menu's choice for a project.
    pub(crate) fn with_project(&mut self, id: String, what: Do) {
        let call = |tag, channel, more: Value| {
            let mut arg = json!({ "project": id });
            arg.as_object_mut()
                .expect("an object")
                .extend(more.as_object().cloned().unwrap_or_default());
            self.out(Out::Call(tag, channel, Some(arg)));
        };
        match what {
            Do::Worktree => call(Tag::Worktree(id.clone()), "code:worktree-create", json!({})),
            Do::Import => call(Tag::Imported, "app:session-open", json!({})),
            Do::Reveal => call(Tag::Done, "code:reveal", json!({})),
            Do::Editor(editor) => call(Tag::Done, "code:open-editor", json!({ "editor": editor })),
            Do::Find(folder) => {
                let main = self.projects.iter().any(|p| p.id == id && p.root == folder);
                call(
                    Tag::Changed,
                    "code:relocate-folder",
                    if main { json!({}) } else { json!({ "folder": folder }) },
                );
            }
            Do::RemoveFolder(folder) => call(Tag::Changed, "code:remove-folder", json!({ "folder": folder })),
            Do::Network(on) => call(Tag::Changed, "code:set-network", json!({ "network": on })),
            Do::Sandbox(on) => call(Tag::Changed, "code:set-sandbox", json!({ "sandbox": on })),
            Do::Remove => {
                let Some(p) = self.projects.iter().find(|p| p.id == id) else {
                    return;
                };
                let name = ("name", (&p.name).into());
                let words = if is(p, "scratch") {
                    self.words
                        .say("code.codeWorkspace.confirmRemoveScratch", &[name, ("root", (&p.root).into())])
                } else {
                    self.words.say("code.codeWorkspace.confirmRemoveProject", &[name])
                };
                self.question = Some(Question {
                    words,
                    yes: self.words.t("code.codeWorkspace.removeProject"),
                    sure: Sure::RemoveProject(id),
                });
            }
        }
    }

    fn worktree_of(&self, session: &Session) -> Option<&Project> {
        let id = session.work_project_id.as_ref()?;
        self.projects.iter().find(|p| p.id == *id)
    }

    pub(crate) fn ask_to_delete(&mut self, id: &Arc<str>) {
        let Some(s) = self.view.sessions.get(id) else { return };
        let title = ("title", (&s.title).into());
        let words = match self.worktree_of(s) {
            Some(wt) => {
                let branch = wt.extra.get("branch").and_then(Value::as_str).unwrap_or_default();
                self.words
                    .say("code.codeWorkspace.confirmDeleteWorktree", &[title, ("branch", branch.into())])
            }
            None => self.words.say("code.codeWorkspace.confirmDeleteSession", &[title]),
        };
        self.question = Some(Question {
            words,
            yes: self.words.t("common.actions.delete"),
            sure: Sure::Delete(id.clone()),
        });
    }

    /// The user's yes to what was asked.
    pub(crate) fn sure(&mut self, sure: Sure, cx: &mut Cx<Msg>) {
        let force = matches!(sure, Sure::Discard(_));
        match sure {
            Sure::UndoAll(id) => self.undo_all(id),
            Sure::Link => self.delete_link(),
            Sure::Automation(id) => self.delete_automation(id),
            Sure::Skill(name, of) => self.delete_skill(name, of),
            Sure::Worktree(id, force) => self.branch_call(id, Branch::Remove, force),
            Sure::RemoveProject(id) => {
                let of_it: Vec<Arc<str>> = self
                    .view
                    .sessions
                    .values()
                    .filter(|s| s.project_id == id)
                    .map(|s| s.id.clone())
                    .collect();
                for s in of_it {
                    self.out(Out::Command(HostCommand::Delete { id: s }));
                }
                self.out(Out::Call(Tag::Changed, "code:remove-project", Some(json!({ "project": id }))));
                self.projects.retain(|p| p.id != id);
                if self.project.as_ref() == Some(&id) {
                    self.project = self.projects.first().map(|p| p.id.clone());
                }
            }
            Sure::Delete(id) | Sure::Discard(id) => {
                let worktree = self.view.sessions.get(&id).and_then(|s| self.worktree_of(s)).map(|p| p.id.clone());
                match worktree {
                    // The session goes once its folder is gone.
                    Some(wt) => self.out(Out::Call(
                        Tag::Removed(id),
                        "code:worktree-remove",
                        Some(json!({ "project": wt, "force": force })),
                    )),
                    None => self.delete(id, cx),
                }
            }
        }
    }

    pub(crate) fn delete(&mut self, id: Arc<str>, cx: &mut Cx<Msg>) {
        self.tab(TabsEvent::Close(id.clone()), cx);
        self.out(Out::Command(HostCommand::Delete { id }));
    }

    /// A session's worktree couldn't be removed: with changes in it, the user can say to throw them away.
    pub(crate) fn kept(&mut self, id: Arc<str>, error: String, cx: &mut Cx<Msg>) {
        let title = self.view.sessions.get(&id).map(|s| s.title.clone()).unwrap_or_default();
        if error.contains("uncommitted") {
            self.question = Some(Question {
                words: self.words.say("code.codeWorkspace.confirmDiscard", &[("title", (&title).into())]),
                yes: self.words.t("common.actions.delete"),
                sure: Sure::Discard(id),
            });
        } else {
            self.tell(error, cx);
        }
    }

    pub(crate) fn archive(&mut self, id: Arc<str>, archived: bool, cx: &mut Cx<Msg>) {
        self.set(
            &id,
            SessionSettings {
                archived: Some(archived),
                ..Default::default()
            },
        );
        if archived {
            self.tab(TabsEvent::Close(id), cx);
        }
    }

    pub(crate) fn sidebar(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let entry = |p: Pic, words: String, weight: f32, press: Msg| {
            row()
                .fixed()
                .gap(12.0)
                .px(12.0)
                .min_h(if env.touch { 44.0 } else { 40.0 })
                .radius(8.0)
                .target()
                .role(Role::Button)
                .label(words.clone())
                .hover_fill(hover(t))
                .on_press(press)
                .child(pic(p, 17.0))
                .child(text(words).font_size(14.0).line_height(10.0 / 7.0).weight(weight).truncate().grow())
        };
        let close = round(t, Pic::Sidebar, 18.0, w.t("sidebar.closeSidebar"), Msg::Sidebar(false))
            .key("close-sidebar")
            .size(36.0, 36.0);
        // Where the user is. Chats is listed beside it once its screen is here.
        let here = row()
            .gap(12.0)
            .px(12.0)
            .min_h(36.0)
            .radius(8.0)
            .fill(hover(t))
            .child(pic(Pic::Code, 17.0))
            .child(
                text(w.t("sidebar.code"))
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .weight(500.0)
                    .truncate()
                    .grow(),
            );
        let chats = if self.beside_main {
            "code.sessionTabs.mainWindow"
        } else {
            "sidebar.chats"
        };
        let group = || col().fixed().align(Align::Stretch).px(12.0).pb(8.0);
        let search = self.search.as_ref().map(|words| {
            group().child(
                input(words)
                    .key("search")
                    .placeholder(w.t("code.codeWorkspace.searchSessions"))
                    .placeholder_color(t.text.with_alpha(0.5))
                    .label(w.t("code.codeWorkspace.searchSessions"))
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .min_h(38.0)
                    .px(12.0)
                    .radius(8.0)
                    .border(1.0, t.border)
                    .focus_border(t.muted)
                    .fill(style::sidebar(t))
                    .target()
                    .on_key(|key, _| matches!(key, Key::Escape).then_some(Msg::Search(None)))
                    .on_input(|s| Msg::Search(Some(s))),
            )
        });
        let inside = col()
            .grow()
            .align(Align::Stretch)
            .maybe(above_side(env))
            .child(top(env, 64.0).pe(12.0).child(spacer()).child(close))
            .child(
                group()
                    .maybe(self.chats.state.is_some().then(|| {
                        entry(Pic::Back, w.t(chats), 400.0, Msg::Chat(crate::chats::Act::Show(true)))
                            .key("to-chats")
                            .color(t.muted)
                    }))
                    .child(here),
            )
            .child(
                group()
                    .maybe((!self.away()).then(|| {
                        entry(Pic::Folder, w.t("code.codeWorkspace.openFolder"), 500.0, Msg::OpenFolder)
                            .tooltip(w.t("code.codeWorkspace.openFoldersHint"))
                    }))
                    .maybe((!self.away()).then(|| entry(Pic::Plus, w.t("code.codeWorkspace.startWithoutAFolder"), 500.0, Msg::Scratch)))
                    .child(self.away_nav(t, entry)),
            )
            .maybe(search)
            .child(self.projects_list(env, phone))
            .maybe(self.side_foot(t).filter(|_| !self.beside_main));
        row()
            .key("sidebar")
            .fixed()
            .w(WIDTH)
            .align(Align::Stretch)
            .fill(style::sidebar(t))
            .when(!phone, |r| r.desktop_fill(style::over_desktop(t)))
            .child(inside)
            .child(row().fixed().w(1.0).fill(t.border))
    }

    fn projects_list(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let wanted = self.search.as_deref().unwrap_or_default().trim().to_lowercase();
        let all: Vec<Arc<Session>> = self.view.sessions.values().cloned().collect();
        let hits: HashMap<Arc<str>, SessionHit> = search_sessions(&all, &wanted, 500)
            .into_iter()
            .map(|h| (h.session.id.clone(), h))
            .collect();
        let mut list = col()
            .key("sessions")
            .role(Role::List)
            .label(w.t("code.codeWorkspace.projects"))
            .align(Align::Stretch)
            .grow()
            .scroll()
            .px(12.0)
            .pb(12.0);
        let mut any = false;
        for p in self.projects.iter().filter(|p| !p.extra.contains_key("worktreeOf")) {
            let named = !wanted.is_empty() && p.name.to_lowercase().contains(&wanted);
            let mut sessions = session_list(&self.view, Some(&p.id), false);
            let mut archived = session_list(&self.view, Some(&p.id), true);
            if !wanted.is_empty() {
                // Archived ones show with the others while searching.
                sessions.retain(|s| named || hits.contains_key(&s.session.id));
                archived.retain(|s| hits.contains_key(&s.session.id));
                sessions.append(&mut archived);
                if sessions.is_empty() && !named {
                    continue;
                }
            }
            any = true;
            list = list
                .child(self.project_head(env, p, phone))
                .children(sessions.iter().map(|s| self.listed(env, s, hits.get(&s.session.id), phone)));
            if !archived.is_empty() {
                let fold = format!("archived-{}", p.id);
                let open = self.unarchived.contains(&p.id);
                let words = w.say("code.codeWorkspace.archived", &[("length", archived.len().into())]);
                list = list.child(
                    row()
                        .key(fold)
                        .fixed()
                        .gap(4.0)
                        .px(12.0)
                        .min_h(if env.touch { 44.0 } else { 32.0 })
                        .color(t.muted)
                        .hover_color(t.text)
                        .target()
                        .role(Role::Button)
                        .label(words.clone())
                        .expanded(open)
                        .on_press(Msg::Archived(p.id.clone()))
                        .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0))
                        .child(text(words).font_size(12.0).line_height(4.0 / 3.0).truncate()),
                );
                if open {
                    list = list.children(archived.iter().map(|s| self.listed(env, s, None, phone)));
                }
            }
        }
        if !any && !wanted.is_empty() {
            let none = text(w.t("code.codeWorkspace.noSessionsMatch"))
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .color(t.muted);
            list = list.child(row().fixed().px(12.0).py(8.0).child(none));
        }
        list
    }

    /// A project's name, with a new session and its menu while the pointer is there.
    fn project_head(&self, env: &Env, p: &Project, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let key = format!("p-{}", p.id);
        let name = ("name", (&p.name).into());
        let more = folders(p, "folders").count();
        let title = if more > 0 {
            w.say("code.codeWorkspace.projectWithFolders", &[name.clone(), ("count", more.into())])
        } else {
            p.name.clone()
        };
        let small = if env.touch { 44.0 } else { 32.0 };
        let faint = |b: El<Msg>| b.when(!phone, El::on_approach);
        let new = round(
            t,
            Pic::Plus,
            15.0,
            w.say("code.codeWorkspace.newSessionIn", std::slice::from_ref(&name)),
            Msg::New(p.id.clone()),
        )
        .size(small, small);
        let options = w.say("code.codeWorkspace.options", &[name]);
        let menu = {
            let (theme, lines) = (*t, self.menu_of(p));
            row()
                .key(format!("options-{}", p.id))
                .fixed()
                .center()
                .size(small, small)
                .radius(ROUND)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(options)
                .popup(Side::Below, move || menu(&theme, 240.0, &lines))
                .popup_at_end()
                .child(pic(Pic::Dots, 15.0))
        };
        let gone = missing(p).next().is_some().then(|| {
            row()
                .min_w(0.0)
                .px(8.0)
                .py(2.0)
                .radius(10.0)
                .fill(style::WAITS.with_alpha(0.15))
                .child(
                    text(w.t("code.codeWorkspace.folderMissingTag"))
                        .font_size(11.0)
                        .color(style::waiting(t))
                        .truncate(),
                )
        });
        row()
            .key(key)
            .fixed()
            .margin(12.0, 0.0, 0.0, 0.0)
            .gap(4.0)
            .px(12.0)
            .py(4.0)
            .group()
            .child(
                text(title)
                    .font_size(12.0)
                    .line_height(4.0 / 3.0)
                    .weight(500.0)
                    .color(t.muted)
                    .truncate()
                    .grow()
                    .min_w(48.0)
                    .role(Role::Heading),
            )
            .maybe(gone)
            .child(faint(new))
            .child(faint(menu))
    }

    fn menu_of(&self, p: &Project) -> Vec<Entry> {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let of = |what: Do| Msg::Project(p.id.clone(), what);
        let mut all = vec![
            Entry::new(Pic::Branch, say("newSessionInA"), of(Do::Worktree)).hint(say("theSessionGetsIts")),
            Entry::new(Pic::Upload, say("importASession"), of(Do::Import)).hint(say("aSessionSomeoneExported")),
        ];
        // The rest is for a folder on this computer.
        if self.away() {
            return all;
        }
        all.push(Entry::new(Pic::Folder, say("showInFinder"), of(Do::Reveal)));
        all.extend(self.editors.iter().take(3).map(|(id, name)| {
            let words = w.say("code.codeWorkspace.openInEditor", &[("editor", name.into())]);
            Entry::new(Pic::Code, words, of(Do::Editor(id.clone())))
        }));
        all.extend(missing(p).map(|folder| {
            let words = w.say("code.codeWorkspace.findFolderNamed", &[("name", (&last(folder)).into())]);
            Entry::new(Pic::Folder, words, of(Do::Find(folder.to_owned())))
        }));
        if !is(p, "scratch") {
            let gather = Msg::Gather(crate::folders::Gather::Open(Some(p.id.clone())));
            all.push(Entry::new(Pic::Plus, say("addFolders"), gather).hint(say("addFoldersHint")));
        }
        all.extend(folders(p, "folders").map(|folder| {
            let words = w.say("code.codeWorkspace.removeFolder", &[("folder", (&last(folder)).into())]);
            Entry::new(Pic::Close, words, of(Do::RemoveFolder(folder.to_owned())))
        }));
        all.push(Entry::new(Pic::Globe, say("networkForCommands"), of(Do::Network(!p.network))).on(p.network));
        if self.sandbox {
            let on = is(p, "sandbox");
            let boxed = Entry::new(Pic::Shield, say("sandboxForCommands"), of(Do::Sandbox(!on)));
            all.push(boxed.on(on).hint(say("onCommandsRunIn")));
        }
        let automations = Msg::Auto(Auto::Open(Some(p.id.clone())));
        all.push(Entry::new(Pic::Clock, say("automations"), automations));
        let mut remove = Entry::new(Pic::Trash, say("removeProject"), of(Do::Remove));
        remove.danger = true;
        all.push(remove);
        all
    }

    fn listed(&self, env: &Env, l: &ListedSession, hit: Option<&SessionHit>, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let s = &l.session;
        let key = s.id.to_string();
        let open = self.open.as_ref() == Some(&s.id);
        let waits = l.activity.needs_user();
        let live = l.running || waits;
        let unread = s.unread == Some(true) && !open && !live;
        let under = if live {
            Some(doing(w, &l.activity))
        } else {
            hit.filter(|h| !h.snippet.is_empty()).map(|h| {
                let start = if h.field == HitField::File {
                    w.t("code.codeWorkspace.changedPrefix")
                } else {
                    String::new()
                };
                format!("{start}{}", h.snippet)
            })
        };
        // All of the row, for who hears it.
        let mut name = self.title(&s.title);
        if unread {
            name = format!("{name} {}", w.t("code.codeWorkspace.new"));
        }
        if let Some(under) = &under {
            name = format!("{name}, {under}");
        }
        let under = under.map(|words| {
            let words = text(words).font_size(12.0).line_height(16.0 / 12.0).truncate();
            if waits { waiting(words) } else { words.color(t.muted) }
        });
        let dot = style::dot(t, waits, l.running, unread);
        let archived = s.archived == Some(true);
        let archive = w.t(if archived {
            "code.codeWorkspace.backToTheList"
        } else {
            "code.codeWorkspace.archiveOutOfThe"
        });
        let delete = w.say("code.codeWorkspace.delete", &[("title", (&s.title).into())]);
        let small = if env.touch { 44.0 } else { 28.0 };
        let shown = phone || env.touch || self.over.as_ref() == Some(&key);
        let buttons = shown.then(|| {
            row()
                .fixed()
                .pe(4.0)
                .child(round(t, Pic::Archive, 14.0, archive.clone(), Msg::Archive(s.id.clone(), !archived)).size(small, small))
                .child(round(t, Pic::Trash, 14.0, delete.clone(), Msg::Delete(s.id.clone())).size(small, small))
        });
        // The same for the keyboard and screen readers, which have no pointer to rest on the row.
        let lines = vec![
            Entry::new(Pic::Archive, archive, Msg::Archive(s.id.clone(), !archived)),
            Entry::new(Pic::Trash, delete, Msg::Delete(s.id.clone())),
        ];
        let (theme, over) = (*t, key.clone());
        let start = if l.helper { 16.0 } else { 0.0 };
        row()
            .key(key)
            .fixed()
            .margin(0.0, 0.0, 0.0, start)
            .min_h(if env.touch { 44.0 } else { 36.0 })
            .radius(8.0)
            .target()
            .role(Role::ListItem)
            .label(name)
            .checked(open)
            .when(open, |r| r.fill(hover(t)))
            .hover_fill(hover(t))
            .on_press(Msg::Open(s.id.clone()))
            .on_hover(move |on| Msg::Over(over.clone(), on))
            .context_menu(move || menu(&theme, 240.0, &lines))
            .child(
                row().grow().gap(8.0).px(12.0).py(4.0).maybe(dot).child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .child(
                            text(self.title(&s.title))
                                .font_size(14.0)
                                .line_height(20.0 / 14.0)
                                .weight(if unread { 500.0 } else { 400.0 })
                                .truncate(),
                        )
                        .maybe(under),
                ),
            )
            .maybe(buttons)
    }

    /// The host's word for a session without a name, in the user's language.
    pub(crate) fn title(&self, title: &str) -> String {
        if title == "New session" {
            self.words.t("code.codeWorkspace.newSession")
        } else {
            title.to_owned()
        }
    }

    /// What was asked before something that can't be undone.
    pub(crate) fn sure_dialog(&self, t: &Theme) -> Option<El<Msg>> {
        let q = self.question.as_ref()?;
        let no = style::button(t, self.words.t("code.elsewhere.cancel"), Msg::Sure(None));
        let yes = style::main_button(t, q.yes.clone(), Msg::Sure(Some(q.sure.clone()))).key("sure");
        let buttons = row().wrap().justify(Justify::End).gap(8.0).child(no).child(yes);
        Some(ui::dialog(t, q.words.clone(), Msg::Sure(None), buttons).key("sure-dialog"))
    }
}

/// Ink for what waits, the same in both themes as in the web app.
pub(crate) fn waiting(words: El<Msg>) -> El<Msg> {
    words.color(style::WAITS).allow(
        Rule::Contrast,
        "the web app's colour for what waits, with the words of it beside a dot",
    )
}

/// A line of a menu; `None` in a list of them is a hairline.
#[derive(Clone)]
pub(crate) struct Entry {
    pic: Option<Pic>,
    words: String,
    press: Msg,
    pub on: bool,
    pub off: bool,
    pub danger: bool,
    pub keys: Option<String>,
    /// Its icon is muted and a little further from the words, as in the tabs' menu.
    pub quiet: bool,
    /// A hairline above it.
    pub line: bool,
    /// More about it, while the pointer rests on it.
    pub hint: Option<String>,
}

impl Entry {
    pub fn new(pic: impl Into<Option<Pic>>, words: String, press: Msg) -> Entry {
        Entry {
            pic: pic.into(),
            words,
            press,
            on: false,
            off: false,
            danger: false,
            keys: None,
            quiet: false,
            line: false,
            hint: None,
        }
    }

    pub fn hint(mut self, words: String) -> Entry {
        self.hint = Some(words);
        self
    }

    pub fn on(mut self, on: bool) -> Entry {
        self.on = on;
        self
    }
}

/// A menu as the web app's: a rounded box with a hairline, and an icon before each line.
pub(crate) fn menu(t: &Theme, width: f32, lines: &[Entry]) -> El<Msg> {
    let each = lines.iter().map(|e| {
        let line = e
            .line
            .then(|| col().fixed().px(8.0).py(4.0).align(Align::Stretch).child(ui::divider(t)));
        let ink = if e.danger { t.danger } else { t.text };
        let entry = row()
            .fixed()
            .gap(if e.quiet { 10.0 } else { 8.0 })
            .min_h(36.0)
            .px(12.0)
            .radius(8.0)
            .color(ink)
            .target()
            .role(Role::MenuItem)
            .label(e.words.clone())
            .hover_fill(hover(t))
            .on_press(e.press.clone())
            .child(
                row()
                    .fixed()
                    .center()
                    .w(if e.quiet { 16.0 } else { 15.0 })
                    .when(e.quiet, |r| r.color(t.muted))
                    .maybe(e.pic.map(|p| pic(p, 15.0))),
            )
            .child(text(e.words.clone()).font_size(14.0).line_height(10.0 / 7.0).truncate().grow())
            .maybe(
                e.keys
                    .clone()
                    .filter(|k| k != "none")
                    .map(|k| text(k).font_size(12.0).line_height(4.0 / 3.0).color(t.muted)),
            )
            .maybe(e.on.then(|| pic(Pic::Check, 15.0)));
        let entry = style::off(entry, e.off, 0.4);
        let entry = match &e.hint {
            Some(words) => entry.tooltip(words.clone()),
            None => entry,
        };
        col().fixed().align(Align::Stretch).maybe(line).child(entry)
    });
    style::menu(t).p(4.0).w(width).radius(12.0).fill(t.background).children(each)
}
