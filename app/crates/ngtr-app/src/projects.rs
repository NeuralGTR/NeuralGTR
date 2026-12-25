//! What belongs to a window of a project's page and of the dialog that makes one (docs/product/desktop-core.md#chats-settings-and-accounts):
//! the tab, what is being typed, who is in it. The projects themselves are the host's. `projects_view.rs` and
//! `project_dialog.rs` draw it.

use std::path::PathBuf;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, ChatInfo, ChatState, CodeLink, Memory, People, Project, ProjectDraft};
use serde_json::{Value, json};

use crate::chats::{Act, Asked, Chats};
use crate::desk::{Msg, Out, Tag};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Tab {
    #[default]
    Chats,
    Instructions,
    Files,
    Memory,
    Code,
}

/// What the user does on a project's page, and in its dialog.
#[derive(Debug, Clone)]
pub enum Do {
    Tab(Tab),
    Find(String),
    /// A new name or description being typed in place; None puts the old one back.
    Name(Option<String>),
    About(Option<String>),
    /// What is typed there is kept.
    Named,
    Instructions(Option<String>),
    Instructed,
    Memory(String),
    Remember,
    Pick(String),
    Handed(Vec<PathBuf>),
    Held(bool),
    /// A knowledge base the project's chats search, or not any more.
    Base(String),
    Link(String),
    /// A session of the linked folder in Code, or a new one there.
    Session(Option<Arc<str>>),
    /// The dialog: of this project, or for a new one, which takes a chat when it is made for it.
    Edit(String),
    New(Option<String>),
    Form(Change),
}

#[derive(Debug, Clone)]
pub enum Change {
    Name(String),
    About(String),
    Instructions(String),
    /// None is the plain folder.
    Icon(Option<&'static str>),
    Color(Option<&'static str>),
    Sure(bool),
    Delete,
    Save,
    Close,
}

/// Which question about a project an answer is to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ask {
    /// Who is in the shared project of this id.
    People(String),
    Computer,
    Folders,
    Files(String),
    /// It was made, for this chat if there is one.
    Made(Option<String>),
}

/// The dialog's form.
#[derive(Clone, Default)]
pub(crate) struct Form {
    /// None while it isn't made yet.
    pub id: Option<String>,
    /// The chat a new one is made for.
    chat: Option<String>,
    pub name: String,
    pub about: String,
    pub instructions: String,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub sure: bool,
}

/// A project of Code on this computer.
#[derive(Clone)]
pub(crate) struct Folder {
    pub id: String,
    pub name: String,
}

#[derive(Default)]
pub(crate) struct Projects {
    /// The project whose page is open.
    of: String,
    pub tab: Tab,
    pub find: String,
    pub name: Option<String>,
    pub about: Option<String>,
    pub instructions: Option<String>,
    pub memory: String,
    pub reading: usize,
    pub held: bool,
    pub trouble: Option<String>,
    /// The people of a shared project, by its shared id, and how many they were when that was asked.
    asked: Option<(String, u32)>,
    people: Option<(String, People)>,
    /// This computer's id and name, and its Code projects.
    pub computer: Option<(String, String)>,
    pub folders: Vec<Folder>,
    pub form: Option<Form>,
}

/// The project whose page the open chat is: a blank one in it, of which something is kept.
pub(crate) fn home(s: &ChatState) -> Option<&Project> {
    let chat = s.chats.get(s.open.as_ref()?)?;
    let id = chat
        .project_id
        .as_ref()
        .filter(|_| chat.empty && !chat.private && s.messages.is_empty())?;
    s.projects.iter().find(|p| p.id == *id)
}

/// Its chats, the newest first.
pub(crate) fn chats_of<'a>(s: &'a ChatState, id: &str) -> Vec<&'a ChatInfo> {
    s.listed()
        .into_iter()
        .map(|c| &**c)
        .filter(|c| c.project_id.as_deref() == Some(id))
        .collect()
}

/// `projectMemories`: what is remembered for it only, the newest first.
pub(crate) fn memories_of<'a>(s: &'a ChatState, id: &str) -> Vec<&'a Memory> {
    let mut all: Vec<&Memory> = s.memories.iter().filter(|m| m.project_id.as_deref() == Some(id)).collect();
    all.sort_by_key(|m| std::cmp::Reverse(m.extra.get("updatedAt").and_then(Value::as_i64).unwrap_or(m.created_at)));
    all
}

fn cut(text: &str, most: usize) -> String {
    text.trim().chars().take(most).collect()
}

fn run(asked: Asked, command: &ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
}

fn change(id: &str, draft: ProjectDraft, out: &dyn Fn(Out)) {
    let draft = ProjectDraft {
        id: Some(id.to_owned()),
        ..draft
    };
    run(Asked::Done, &ChatCommand::ProjectSave(draft), out);
}

impl Projects {
    /// Who is in this shared project, once the host has said.
    pub fn people(&self, shared: &str) -> Option<&People> {
        self.people.as_ref().filter(|p| p.0 == shared).map(|p| &p.1)
    }

    /// The chats changed: another page starts anew, and who is in the project is asked when that may be others.
    pub fn follow(&mut self, s: &ChatState, out: &dyn Fn(Out)) {
        let ask = |asked, channel| out(Out::Call(Tag::Chat(Asked::Project(asked)), channel, None));
        let open = home(s);
        let id = open.map(|p| p.id.as_str()).unwrap_or_default();
        if id != self.of {
            *self = Projects {
                of: id.to_owned(),
                people: self.people.take(),
                computer: self.computer.take(),
                folders: std::mem::take(&mut self.folders),
                form: self.form.take(),
                ..Projects::default()
            };
            if open.is_some() {
                ask(Ask::Computer, "code:info");
                ask(Ask::Folders, "code:projects");
            }
        }
        let on = s.account.shared_projects && s.account.user.is_some();
        let shared = open.and_then(|p| p.shared.as_ref()).filter(|_| on);
        let now = shared.map(|x| (x.id.clone(), x.members));
        if now != self.asked {
            self.asked = now;
            if let (Some(x), Some(p)) = (shared, open) {
                let command = ChatCommand::ProjectPeople { id: p.id.clone() };
                run(Asked::Project(Ask::People(x.id.clone())), &command, out);
            }
        }
    }

    pub fn replied(&mut self, ask: Ask, reply: Result<Value, String>, out: &dyn Fn(Out)) -> Option<String> {
        match (ask, reply) {
            (Ask::People(shared), Ok(value)) => {
                self.people = serde_json::from_value(value).ok().map(|p| (shared, p));
            }
            (Ask::Computer, Ok(value)) => {
                let text = |key: &str| value["computer"][key].as_str().map(str::to_owned);
                self.computer = text("id").zip(text("name"));
            }
            (Ask::Folders, Ok(value)) => {
                // Neither a session's own worktree nor the place for sessions without a folder.
                let read = |p: &Value| {
                    let own = p["worktreeOf"].is_null() && p["scratch"] != true;
                    let text = |key: &str| p[key].as_str().map(str::to_owned);
                    let (id, name) = text("id").zip(text("name")).filter(|_| own)?;
                    Some(Folder { id, name })
                };
                self.folders = value.as_array().into_iter().flatten().filter_map(read).collect();
            }
            // The page says what it can without them, as the web app's does.
            (Ask::People(_) | Ask::Computer | Ask::Folders, Err(_)) => {}
            (Ask::Files(project), reply) => {
                let here = project == self.of;
                if here {
                    self.reading = self.reading.saturating_sub(1);
                }
                let trouble = match reply {
                    Ok(value) => {
                        let files = value["attachments"].as_array().cloned().unwrap_or_default();
                        if !files.is_empty() {
                            run(Asked::Done, &ChatCommand::ProjectFilesAdd { id: project, files }, out);
                        }
                        value["error"].as_str().map(str::to_owned)
                    }
                    Err(error) => Some(error),
                };
                if here {
                    self.trouble = trouble;
                }
            }
            (Ask::Made(chat), Ok(value)) => {
                let project = value["id"].as_str().map(str::to_owned)?;
                let command = match chat {
                    Some(id) => ChatCommand::Move {
                        id,
                        project: Some(project),
                    },
                    None => ChatCommand::New { project: Some(project) },
                };
                run(Asked::Done, &command, out);
            }
            (Ask::Made(_), Err(error)) => return Some(error),
        }
        None
    }
}

impl Chats {
    pub(crate) fn project(&mut self, what: Do, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let Some(state) = &self.state else { return };
        let mine = &mut self.projects;
        let send = |command: &ChatCommand| run(Asked::Done, command, out);
        match what {
            Do::New(chat) => {
                mine.form = Some(Form { chat, ..Form::default() });
                self.picking = false;
                cx.focus("project-name");
                return;
            }
            Do::Edit(id) => {
                let Some(p) = state.projects.iter().find(|p| p.id == id).cloned() else {
                    return;
                };
                mine.form = Some(Form {
                    id: Some(p.id),
                    name: p.name,
                    about: p.description.unwrap_or_default(),
                    instructions: p.instructions,
                    icon: p.icon,
                    color: p.color,
                    ..Form::default()
                });
                cx.focus("project-name");
                return;
            }
            Do::Form(change) => return self.form(change, out),
            _ => {}
        }
        let Some(p) = home(state) else { return };
        let id = p.id.clone();
        match what {
            Do::Tab(tab) => mine.tab = tab,
            Do::Find(words) => mine.find = words,
            Do::Name(name) => {
                if mine.name.is_none() && name.is_some() {
                    cx.focus("rename-project");
                }
                mine.name = name.map(|n| n.chars().take(80).collect());
            }
            Do::About(about) => {
                if mine.about.is_none() && about.is_some() {
                    cx.focus("describe-project");
                }
                mine.about = about.map(|a| a.chars().take(200).collect());
            }
            Do::Named => {
                let name = mine.name.take().map(|n| cut(&n, 80)).filter(|n| !n.is_empty() && *n != p.name);
                let about = mine.about.take().map(|a| cut(&a, 200));
                let about = about.filter(|a| *a != p.description.clone().unwrap_or_default());
                if name.is_some() || about.is_some() {
                    let draft = ProjectDraft {
                        name,
                        description: about,
                        ..ProjectDraft::default()
                    };
                    change(&id, draft, out);
                }
            }
            Do::Instructions(text) => mine.instructions = text.filter(|t| *t != p.instructions),
            Do::Instructed => {
                if let Some(text) = mine.instructions.take() {
                    let draft = ProjectDraft {
                        instructions: Some(text),
                        ..ProjectDraft::default()
                    };
                    change(&id, draft, out);
                }
            }
            Do::Memory(text) => mine.memory = text.chars().take(300).collect(),
            Do::Remember => {
                let text = std::mem::take(&mut mine.memory).trim().to_owned();
                if !text.is_empty() {
                    send(&ChatCommand::MemoryAdd {
                        text,
                        category: Some("project".to_owned()),
                        project: Some(id),
                    });
                }
            }
            Do::Pick(title) => {
                let ask = FileAsk {
                    title,
                    what: FileKind::Many,
                    endings: Vec::new(),
                    folder: None,
                };
                cx.ask_files(ask, |paths| Msg::Chat(Act::Project(Do::Handed(paths))));
            }
            Do::Handed(paths) => {
                mine.held = false;
                if !paths.is_empty() {
                    mine.reading += 1;
                    mine.trouble = None;
                    let arg = json!({ "files": paths, "images": true, "taken": [], "keep": true });
                    out(Out::Call(Tag::Chat(Asked::Project(Ask::Files(id))), "app:read-files", Some(arg)));
                }
            }
            Do::Held(on) => mine.held = on,
            Do::Base(base) => {
                let mut all = p.knowledge.clone();
                match all.iter().position(|b| *b == base) {
                    Some(at) => {
                        all.remove(at);
                    }
                    None => all.push(base),
                }
                let draft = ProjectDraft {
                    knowledge: Some(all),
                    ..ProjectDraft::default()
                };
                change(&id, draft, out);
            }
            Do::Link(folder) => {
                let folder = mine.folders.iter().find(|f| f.id == folder);
                if let (Some(f), Some((computer, name))) = (folder, &mine.computer) {
                    send(&ChatCommand::ProjectCodeLink {
                        id,
                        computer: computer.clone(),
                        computer_name: name.clone(),
                        project: f.id.clone(),
                        name: f.name.clone(),
                    });
                }
            }
            Do::Session(session) => {
                let Some(link) = mine.linked(p) else { return };
                let next = session.map_or_else(|| Msg::New(link.project.clone()), Msg::Open);
                self.code = true;
                cx.after(0.0, next);
            }
            Do::New(_) | Do::Edit(_) | Do::Form(_) => {}
        }
    }

    fn form(&mut self, change: Change, out: &dyn Fn(Out)) {
        let Some(form) = &mut self.projects.form else { return };
        match change {
            Change::Name(name) => form.name = name.chars().take(80).collect(),
            Change::About(about) => form.about = about.chars().take(200).collect(),
            Change::Instructions(text) => form.instructions = text,
            Change::Icon(icon) => form.icon = icon.map(str::to_owned),
            Change::Color(color) => form.color = color.map(str::to_owned),
            Change::Sure(on) => form.sure = on,
            Change::Close => self.projects.form = None,
            Change::Delete => {
                if let Some(id) = self.projects.form.take().and_then(|f| f.id) {
                    run(Asked::Done, &ChatCommand::ProjectDelete { id }, out);
                }
            }
            Change::Save => {
                let Some(f) = self.projects.form.take_if(|f| !f.name.trim().is_empty()) else {
                    return;
                };
                let asked = match &f.id {
                    Some(_) => Asked::Done,
                    None => Asked::Project(Ask::Made(f.chat)),
                };
                let draft = ProjectDraft {
                    id: f.id,
                    name: Some(cut(&f.name, 80)),
                    description: Some(cut(&f.about, 200)),
                    icon: Some(f.icon),
                    color: Some(f.color),
                    instructions: Some(f.instructions),
                    knowledge: None,
                };
                run(asked, &ChatCommand::ProjectSave(draft), out);
            }
        }
    }
}

impl Projects {
    /// The project's folder on this computer.
    pub fn linked<'a>(&self, p: &'a Project) -> Option<&'a CodeLink> {
        let here = &self.computer.as_ref()?.0;
        p.code.iter().find(|l| l.computer == *here)
    }
}
