//! The window's state and what changes it.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use everglass::Proxy;
use everglass::prelude::*;
use ngtr_client::State;
use ngtr_protocol::{
    Answer, Approval, Ask, HostCommand, HostView, Item as Said, MessageDialog, Mode, PlanStatus, Project, RunContext, Session,
    SessionSettings,
};
use serde_json::{Value, json};

use crate::attach::{Attached, Handed};
use crate::markdown::opens;
use crate::talk::Talk;
use crate::terminal::{Act, Does, Terminals};
use crate::words::Words;

/// What the window asks of the host.
#[derive(Debug)]
pub enum Out {
    Command(HostCommand),
    Call(Tag, &'static str, Option<Value>),
    /// Files for a message; answered with [`Tag::Read`]. `taken`: the names pictures already have.
    Read {
        files: Vec<Handed>,
        images: bool,
        taken: Vec<String>,
    },
    /// To a question of the host's, by its number here.
    Answer(u64, Answer),
    Refuse(u64, &'static str),
    /// Connect again now.
    Retry,
}

/// Which call a reply is to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tag {
    Command,
    Info,
    Projects,
    Models,
    Settings,
    /// A project was opened or made: it is chosen.
    Opened,
    Read,
    /// Of the terminal of this project.
    Terminal(Arc<str>, Does),
}

/// Starts the connection. What comes from the host goes to the [`Proxy`]; what the window asks goes to what it returns.
pub type Connect = Box<dyn FnOnce(Proxy<Msg>) -> Box<dyn Fn(Out)>>;

#[derive(Clone)]
pub enum Msg {
    // From the host.
    View(Arc<HostView>),
    State(State),
    Reply(Tag, Result<Value, String>),
    Asked(u64, Ask),
    /// What the host tells its window, on this channel.
    Notice(String, Value),
    // From the user.
    Search(String),
    Draft(String),
    Send,
    /// Pick files to attach.
    Attach,
    Handed(Vec<PathBuf>),
    Pasted(Pasted),
    Held(bool),
    /// A small picture is ready.
    Drawn(String, Option<Image>),
    Mention(String),
    Remove(String),
    Stop,
    Open(Arc<str>),
    New(String),
    OpenFolder,
    Scratch,
    Mode(Mode),
    Model(String),
    Answer(Approval),
    ApprovePlan,
    Archive(Arc<str>, bool),
    Toggle(String),
    Drawer(bool),
    /// The panel at the right.
    Panel(bool),
    Shell(Act),
    /// A button of the dialog in front; none closes it.
    Press(Option<usize>),
    Tick,
    Files(u64, Vec<PathBuf>, bool),
    Link(String),
    Retry,
    Quiet,
}

pub struct Desk {
    pub(crate) words: Rc<Words>,
    connect: Option<Connect>,
    link: Option<Box<dyn Fn(Out)>>,
    pub(crate) view: Arc<HostView>,
    pub(crate) state: State,
    pub(crate) projects: Vec<Project>,
    pub(crate) models: Vec<Model>,
    /// Whether this computer has a sandbox, and its name for Node.
    sandbox: bool,
    platform: String,
    default_mode: Mode,
    computer: bool,
    pub(crate) open: Option<Arc<str>>,
    pub(crate) search: String,
    pub(crate) drafts: HashMap<Arc<str>, String>,
    pub(crate) attached: Attached,
    pub(crate) talk: Rc<Talk>,
    /// Rows the user opened.
    pub(crate) unfolded: Rc<HashSet<String>>,
    pub(crate) drawer: bool,
    pub(crate) panel: bool,
    pub(crate) terminals: Terminals,
    /// The host's dialogs, the first in front, with its box ticked or not.
    pub(crate) asked: VecDeque<(u64, MessageDialog, bool)>,
    pub(crate) said: Option<String>,
    /// The model last picked, for sessions without one.
    model: Option<String>,
}

/// A model the host offers.
#[derive(Debug, Clone)]
pub struct Model {
    pub id: String,
    context: u64,
    listing: Value,
    /// The model of ours that describes pictures for it, when it can't see them itself.
    describer: Option<Value>,
}

impl Model {
    /// Whether pictures can go with a message to it.
    pub fn sees(&self) -> bool {
        self.listing["vision"] == true || self.describer.is_some()
    }
}

impl Desk {
    pub fn new(language: &str, connect: Connect) -> Desk {
        Desk {
            words: Rc::new(Words::new(language)),
            connect: Some(connect),
            link: None,
            view: Arc::default(),
            state: State::Connecting { attempt: 0 },
            projects: Vec::new(),
            models: Vec::new(),
            sandbox: false,
            platform: String::new(),
            default_mode: Mode::Ask,
            computer: true,
            open: None,
            search: String::new(),
            drafts: HashMap::new(),
            attached: Attached::default(),
            talk: Rc::default(),
            unfolded: Rc::default(),
            drawer: false,
            panel: false,
            terminals: Terminals::default(),
            asked: VecDeque::new(),
            said: None,
            model: None,
        }
    }

    pub(crate) fn out(&self, out: Out) {
        if let Some(link) = &self.link {
            link(out);
        }
    }

    pub(crate) fn session(&self) -> Option<&Arc<Session>> {
        self.view.sessions.get(self.open.as_ref()?)
    }

    pub(crate) fn running(&self) -> bool {
        self.open.as_ref().is_some_and(|id| self.view.running.contains_key(id))
    }

    pub(crate) fn draft(&self) -> &str {
        self.open.as_ref().and_then(|id| self.drafts.get(id)).map_or("", String::as_str)
    }

    /// The model the open session uses: its own, the last one picked, or the first there is.
    pub(crate) fn model(&self) -> Option<&Model> {
        self.model_of(self.session())
    }

    pub(crate) fn model_of(&self, session: Option<&Arc<Session>>) -> Option<&Model> {
        let named = |id: &str| self.models.iter().find(|m| m.id == id);
        match session.and_then(|s| s.model.as_deref()).filter(|m| !m.is_empty()) {
            // One that isn't offered any more isn't swapped for another without a word.
            Some(own) => named(own),
            None => self.model.as_deref().and_then(named).or(self.models.first()),
        }
    }

    pub(crate) fn project_of(&self, session: &Session) -> Option<&Project> {
        let id = session.work_project_id.as_ref().unwrap_or(&session.project_id);
        self.projects.iter().find(|p| p.id == *id)
    }

    /// A plan the user can approve now.
    pub(crate) fn plan_waits(&self) -> bool {
        let last = self.session().and_then(|s| s.items.last());
        !self.running() && last.is_some_and(|i| matches!(&**i, Said::Plan(p) if p.status == PlanStatus::Proposed))
    }

    /// What a turn needs (`ctx` in `web/src/components/code/code-workspace.tsx`).
    fn context(&self) -> Option<Box<RunContext>> {
        let project = self.project_of(self.session()?)?.clone();
        let model = self.model()?;
        Some(Box::new(RunContext {
            sandbox: self.sandbox && project.extra.get("sandbox") == Some(&Value::Bool(true)),
            project,
            model: model.id.clone(),
            model_info: Some(model.listing.clone()),
            context_tokens: model.context,
            platform: self.platform.clone(),
            rest: model.describer.iter().map(|d| ("describer".to_owned(), d.clone())).collect(),
        }))
    }

    fn show(&mut self, id: Arc<str>, cx: &mut Cx<Msg>) {
        self.open = Some(id);
        self.talk = Rc::default();
        self.unfolded = Rc::default();
        self.drawer = false;
        self.forget_pictures();
        self.refresh(cx);
        self.open_shell();
        cx.focus("message");
    }

    fn refresh(&mut self, cx: &mut Cx<Msg>) {
        let Some(session) = self.session().cloned() else {
            self.open = None;
            self.talk = Rc::default();
            return;
        };
        self.draw_all(&session, cx);
        let run = self.view.running.get(&session.id);
        self.talk = Rc::new(self.talk.next(&session, run.map(|r| &**r), &self.words));
        // It is being looked at.
        if session.unread == Some(true) {
            self.set(
                &session.id,
                SessionSettings {
                    unread: Some(false),
                    ..Default::default()
                },
            );
        }
    }

    fn set(&self, id: &Arc<str>, set: SessionSettings) {
        self.out(Out::Command(HostCommand::Set { id: id.clone(), set }));
    }

    pub(crate) fn can_send(&self) -> bool {
        let here = self.open.as_ref();
        let words = !self.draft().trim().is_empty();
        let more = !self.running() && !self.attached.of(here).is_empty();
        self.state.is_live() && (words || more) && (self.running() || self.attached.reading(here) == 0)
    }

    fn send(&mut self, cx: &mut Cx<Msg>) {
        let Some(id) = self.open.clone() else { return };
        let text = self.draft().trim().to_owned();
        // A draft stays where it is while it can't go out.
        let attachments = self.attached.of(Some(&id)).to_vec();
        if !self.can_send() {
            return;
        }
        if self.running() {
            if !attachments.is_empty() || text.starts_with('/') {
                self.attached.trouble = Some(self.words.t("code.codeWorkspace.steerLater"));
                return;
            }
            self.out(Out::Command(HostCommand::Steer {
                id: id.clone(),
                text,
                queue: false,
            }));
        } else {
            let Some(ctx) = self.context() else {
                return self.tell(self.words.t("code.codeWorkspace.pickAModelTo"), cx);
            };
            self.out(Out::Command(HostCommand::Send {
                id: id.clone(),
                text,
                ctx,
                attachments,
                command: None,
                goal: false,
                run: None,
            }));
        }
        self.drafts.remove(&id);
        self.attached.sent(&id);
        cx.reveal("end");
    }

    fn start_session(&mut self, project: String, cx: &mut Cx<Msg>) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0));
        // As `createSession` in web/src/lib/agent/sessions.ts; the title is the host's word for one without a name yet.
        let made = json!({
            "id": uuid::Uuid::new_v4().simple().to_string(), "projectId": project, "title": "New session",
            "createdAt": now, "updatedAt": now, "items": [], "todos": [], "mode": self.default_mode, "computer": self.computer,
        });
        let session: Arc<Session> = serde_json::from_value(made).expect("a session as this crate's own types write it");
        let id = session.id.clone();
        self.out(Out::Command(HostCommand::Create { session: session.clone() }));
        // Shown at once; the host's own copy takes its place when it arrives.
        Arc::make_mut(&mut self.view).sessions.insert(id.clone(), session);
        self.show(id, cx);
    }

    /// A line at the bottom for a while.
    fn tell(&mut self, words: String, cx: &mut Cx<Msg>) {
        self.said = Some(words);
        cx.after(6.0, Msg::Quiet);
    }

    fn replied(&mut self, tag: Tag, value: Value, cx: &mut Cx<Msg>) {
        match tag {
            Tag::Command | Tag::Read | Tag::Terminal(..) => {}
            Tag::Info => {
                self.sandbox = value["sandbox"] == true;
                value["platform"].as_str().unwrap_or_default().clone_into(&mut self.platform);
            }
            Tag::Projects => self.projects = serde_json::from_value(value).unwrap_or_default(),
            Tag::Models => {
                let read = |m: &Value| {
                    let mut listing = m.clone();
                    let describer = listing.as_object_mut().and_then(|m| m.remove("describer"));
                    Some(Model {
                        id: m["id"].as_str()?.to_owned(),
                        context: m["context_length"].as_u64().unwrap_or(32_768),
                        listing,
                        describer: describer.filter(|d| !d.is_null()),
                    })
                };
                self.models = value.as_array().into_iter().flatten().filter_map(read).collect();
            }
            Tag::Settings => {
                let s = &value["settings"];
                self.default_mode = serde_json::from_value(s["defaultMode"].clone()).unwrap_or(Mode::Ask);
                self.computer = s["computer"] != false;
            }
            Tag::Opened => {
                self.out(Out::Call(Tag::Projects, "code:projects", None));
                // Nothing when the user closed the file window.
                if let Ok(p) = serde_json::from_value::<Project>(value) {
                    let id = p.id.clone();
                    if !self.projects.iter().any(|known| known.id == id) {
                        self.projects.push(p);
                    }
                    self.start_session(id, cx);
                }
            }
        }
    }

    /// What the host asks of the program with the window. No clear yes is a no: what isn't here is refused.
    fn asked(&mut self, id: u64, ask: Ask, cx: &mut Cx<Msg>) {
        match ask {
            Ask::Message(m) => {
                let ticked = m.checkbox.as_ref().is_some_and(|c| c.checked);
                self.asked.push_back((id, m, ticked));
            }
            Ask::OpenDialog(o) => {
                let ask = FileAsk {
                    title: if o.message.is_empty() { o.title } else { o.message },
                    what: if o.folders {
                        FileKind::Folder
                    } else if o.many {
                        FileKind::Many
                    } else {
                        FileKind::One
                    },
                    endings: endings(o.filters),
                    folder: Some(PathBuf::from(o.folder)).filter(|f| !f.as_os_str().is_empty()),
                };
                cx.ask_files(ask, move |paths| Msg::Files(id, paths, false));
            }
            Ask::SaveDialog { title, path, filters } => {
                let path = PathBuf::from(path);
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let ask = FileAsk {
                    title,
                    what: FileKind::Save(name),
                    endings: endings(filters),
                    folder: path.parent().map(PathBuf::from).filter(|f| !f.as_os_str().is_empty()),
                };
                cx.ask_files(ask, move |paths| Msg::Files(id, paths, true));
            }
            Ask::ShowWindow { session } => {
                if let Some(s) = session.and_then(|s| self.view.sessions.get_key_value(s.as_str()).map(|(id, _)| id.clone())) {
                    self.show(s, cx);
                }
                self.out(Out::Answer(id, Answer::Done));
            }
            Ask::Quit { .. } => {
                self.out(Out::Answer(id, Answer::Done));
                cx.quit();
            }
            Ask::OpenUrl { url } if opens(&url) => {
                cx.open(url);
                self.out(Out::Answer(id, Answer::Done));
            }
            Ask::WriteClipboard { text } => {
                cx.copy(text);
                self.out(Out::Answer(id, Answer::Done));
            }
            Ask::Notify { title, body, .. } => {
                cx.notify(title, body);
                self.out(Out::Answer(id, Answer::Clicked { clicked: false }));
            }
            Ask::Facts {} => self.out(Out::Answer(
                id,
                // No screen control yet: nothing here can show its glow.
                Answer::Facts {
                    screens: Vec::new(),
                    recording: false,
                    accessibility: false,
                    bundle: None,
                },
            )),
            _ => self.out(Out::Refuse(id, "The native app can't do that yet.")),
        }
    }

    fn press(&mut self, button: Option<usize>) {
        if let Some((id, dialog, checked)) = self.asked.pop_front() {
            // Closed without a button: the one that cancels, and never with the box ticked.
            let (button, checked) = match button {
                Some(b) => (Some(b), checked),
                None => (dialog.cancel, false),
            };
            self.out(Out::Answer(id, Answer::Message { button, checked }));
        }
    }
}

fn endings(filters: Vec<ngtr_protocol::FileFilter>) -> Vec<String> {
    let all: Vec<String> = filters.into_iter().flat_map(|f| f.extensions).collect();
    if all.iter().any(|e| e == "*") { Vec::new() } else { all }
}

impl App for Desk {
    type Msg = Msg;

    fn theme(&self, dark: bool) -> Theme {
        crate::style::theme(dark)
    }

    fn fonts(&self) -> Vec<(everglass::FontUse, Vec<u8>)> {
        crate::style::fonts()
    }

    fn merged_title_bar(&self) -> bool {
        true
    }

    fn start(&mut self, cx: &mut Cx<Msg>) {
        self.link = self.connect.take().map(|connect| connect(cx.proxy()));
    }

    fn update(&mut self, msg: Msg, cx: &mut Cx<Msg>) {
        match msg {
            Msg::View(view) => {
                let mine = self.session().filter(|s| s.items.is_empty()).cloned();
                self.view = view;
                // One made here a moment ago, which this view doesn't have yet.
                if let Some(s) = mine.filter(|s| !self.view.sessions.contains_key(&s.id)) {
                    Arc::make_mut(&mut self.view).sessions.insert(s.id.clone(), s);
                }
                if self.open.is_some() {
                    self.refresh(cx);
                }
            }
            Msg::State(state) => {
                let now_live = state.is_live() && !self.state.is_live();
                // The questions of a host that is gone are gone with it.
                if !state.is_live() {
                    self.asked.clear();
                }
                self.state = state;
                if now_live {
                    for (tag, channel) in [
                        (Tag::Info, "code:info"),
                        (Tag::Projects, "code:projects"),
                        (Tag::Models, "code:models"),
                        (Tag::Settings, "code:settings"),
                    ] {
                        self.out(Out::Call(tag, channel, None));
                    }
                    self.forget_shells();
                }
            }
            Msg::Reply(Tag::Read, read) => self.have_read(read, cx),
            Msg::Reply(Tag::Terminal(id, does), reply) => self.shell_replied(&id, does, reply, cx),
            // The other channels belong to parts the window doesn't have yet, or to a newer host.
            Msg::Notice(channel, data) => {
                if channel == "code:terminal"
                    && let Ok(said) = serde_json::from_value(data)
                {
                    self.shell_said(said);
                }
            }
            Msg::Reply(tag, Ok(value)) => self.replied(tag, value, cx),
            Msg::Reply(Tag::Models, Err(error)) => {
                let words = self
                    .words
                    .say("code.codeWorkspace.modelsUnavailable", &[("modelError", (&error).into())]);
                self.tell(words, cx);
            }
            Msg::Reply(_, Err(error)) => self.tell(error, cx),
            Msg::Asked(id, ask) => self.asked(id, ask, cx),
            Msg::Search(s) => self.search = s,
            Msg::Draft(s) => self.typed(s),
            Msg::Attach => {
                let ask = FileAsk {
                    title: self.words.t("code.codeWorkspace.attachFiles"),
                    what: FileKind::Many,
                    endings: Vec::new(),
                    folder: None,
                };
                cx.ask_files(ask, Msg::Handed);
            }
            Msg::Handed(paths) | Msg::Pasted(Pasted::Files(paths)) => self.hand(paths.into_iter().map(Handed::File).collect()),
            Msg::Pasted(Pasted::Picture(p)) => self.hand(vec![Handed::Picture(p)]),
            Msg::Held(on) => self.attached.held = on,
            Msg::Drawn(id, picture) => {
                if let Some(at) = Rc::make_mut(&mut self.attached.small).get_mut(&id) {
                    *at = picture;
                }
            }
            Msg::Mention(name) => self.name(vec![name], cx),
            Msg::Remove(id) => self.take_away(&id),
            Msg::Send => self.send(cx),
            Msg::Stop => {
                if let Some(id) = self.open.clone() {
                    self.out(Out::Command(HostCommand::Stop { id }));
                }
            }
            Msg::Open(id) => self.show(id, cx),
            Msg::New(project) => self.start_session(project, cx),
            Msg::OpenFolder => self.out(Out::Call(Tag::Opened, "code:add-project", None)),
            Msg::Scratch => self.out(Out::Call(Tag::Opened, "code:new-scratch", None)),
            Msg::Mode(mode) => {
                if let Some(id) = &self.open {
                    self.set(
                        id,
                        SessionSettings {
                            mode: Some(mode),
                            ..Default::default()
                        },
                    );
                }
            }
            Msg::Model(model) => {
                if let Some(id) = &self.open {
                    self.set(
                        id,
                        SessionSettings {
                            model: Some(model.clone()),
                            ..Default::default()
                        },
                    );
                }
                self.model = Some(model);
            }
            Msg::Answer(approval) => {
                if let Some(id) = self.open.clone() {
                    self.out(Out::Command(HostCommand::Answer { id, approval }));
                }
            }
            Msg::ApprovePlan => match (self.open.clone(), self.context()) {
                (Some(id), Some(ctx)) if self.plan_waits() => self.out(Out::Command(HostCommand::ApprovePlan { id, ctx })),
                (Some(_), None) => self.tell(self.words.t("code.codeWorkspace.pickAModelTo"), cx),
                _ => {}
            },
            Msg::Archive(id, archived) => self.set(
                &id,
                SessionSettings {
                    archived: Some(archived),
                    ..Default::default()
                },
            ),
            Msg::Toggle(id) => {
                let all = Rc::make_mut(&mut self.unfolded);
                if !all.remove(&id) {
                    all.insert(id);
                }
            }
            Msg::Drawer(on) => self.drawer = on,
            Msg::Panel(on) => {
                self.panel = on;
                self.open_shell();
                if !on {
                    cx.focus("message");
                }
            }
            Msg::Shell(act) => self.shell(act, cx),
            Msg::Press(button) => self.press(button),
            Msg::Tick => {
                if let Some(front) = self.asked.front_mut() {
                    front.2 = !front.2;
                }
            }
            Msg::Files(id, paths, save) => {
                let mut paths = paths.into_iter().map(|p| p.to_string_lossy().into_owned());
                let answer = if save {
                    Answer::Path { path: paths.next() }
                } else {
                    Answer::Paths { paths: paths.collect() }
                };
                self.out(Out::Answer(id, answer));
            }
            Msg::Link(url) if opens(&url) => cx.open(url),
            Msg::Link(_) => {}
            Msg::Retry => self.out(Out::Retry),
            Msg::Quiet => self.said = None,
        }
    }

    fn key(&self, key: &Key, mods: Mods) -> Option<Msg> {
        match key {
            Key::Char('n') if mods.primary() => {
                let project = self
                    .session()
                    .map(|s| s.project_id.clone())
                    .or_else(|| self.projects.first().map(|p| p.id.clone()));
                Some(project.map_or(Msg::Scratch, Msg::New))
            }
            Key::Char('`') if mods.ctrl => Some(Msg::Panel(!self.panel)),
            Key::Char('b') if mods.primary() => Some(Msg::Drawer(!self.drawer)),
            Key::Escape if self.running() => Some(Msg::Stop),
            _ => None,
        }
    }

    fn view(&self, env: &Env) -> El<Msg> {
        self.window(env)
    }
}
