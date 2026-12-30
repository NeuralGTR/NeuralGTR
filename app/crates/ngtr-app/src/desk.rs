//! The window's state and what changes it.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use everglass::prelude::*;
use everglass::{Located, Notice, Proxy, TextMenu, WindowButtons, opens_outside};
use ngtr_client::State;
use ngtr_protocol::{
    Answer, Approval, Ask, CommandRun, HostCommand, HostView, Item as Said, Login, MessageDialog, Mode, Place, PlanStatus, Project,
    RewindRestore, RunContext, Session, SessionSettings, SignInDialog,
};
use ngtr_session::{Tabs, TabsEvent, session_list};
use serde_json::{Value, json};

use crate::address::Address;
use crate::attach::{Attached, Handed};
use crate::automations::{Auto, Automations, Sent};
use crate::bars::Bars;
use crate::canvas::Draw;
use crate::chats::{self, Chats};
use crate::chats_settings::{Section, Setting, Typed};
use crate::code_share::{Link, Linking};
use crate::dictation::Field;
use crate::joins::JoinAsk;
use crate::life::Life;
use crate::markdown::Reading;
use crate::mention::{Half, Mention};
use crate::overview::{About, Fact, Facts};
use crate::panes::{Pane, PaneAsk, Panes};
use crate::plugged::Plugged;
use crate::plugins_settings::PlugAsk;
use crate::secret::{Offer, Secret};
use crate::sidebar::{Do, Question, Sure};
use crate::skills::{SkillAsk, Skilled, Skills};
use crate::slash::{Move, Slash};
use crate::talk::Talk;
use crate::terminal::{Act, Does, Terminals};
use crate::visuals::Visual;
use crate::windows::{Go, Other, Report, Zoom};
use crate::words::Words;
use crate::worktree::{Branch, Trees};

/// What the window asks of the host.
#[derive(Debug)]
pub enum Out {
    Command(HostCommand),
    /// A command whose answer matters.
    Order(Tag, HostCommand),
    Call(Tag, &'static str, Option<Value>),
    /// A secret for the commands of a session.
    Offer(Tag, Offer),
    /// Files for a message; answered to `to`. `taken`: the names pictures already have.
    Read {
        files: Vec<Handed>,
        images: bool,
        videos: bool,
        taken: Vec<String>,
        to: Tag,
    },
    /// To a question of the host's, by its number here.
    Answer(u64, Answer),
    Refuse(u64, &'static str),
    /// Connect again now.
    Retry,
    /// About the browser engine's download.
    Engine(crate::engine_pages::FetchAsk),
}

impl Out {
    /// The same, with its answer for the window with this key.
    pub(crate) fn of(self, window: &Arc<str>) -> Out {
        let of = |tag| Tag::Of(window.clone(), Box::new(tag));
        match self {
            Out::Order(tag, command) => Out::Order(of(tag), command),
            Out::Call(tag, channel, arg) => Out::Call(of(tag), channel, arg),
            Out::Offer(tag, offer) => Out::Offer(of(tag), offer),
            Out::Read {
                files,
                images,
                videos,
                taken,
                to,
            } => Out::Read {
                files,
                images,
                videos,
                taken,
                to: of(to),
            },
            out => out,
        }
    }
}

/// The tabs of the panel at the right (`InspectorTab` in inspector.tsx).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Panel {
    Overview,
    Files,
    Changes,
    Terminal,
    Browser,
    Skills,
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
    Editors,
    /// Nothing to do with the answer, unless it is an error.
    Done,
    /// The projects are read again, whatever the answer.
    Changed,
    /// A worktree was made for a new session of this project.
    Worktree(String),
    Automation(Sent),
    /// About the skills of this project.
    Skill(SkillAsk, String),
    /// The words of the automations shown, by how many times they were asked for.
    AutomationWords(u64),
    /// The MCP servers of a project, for the form of an automation.
    AutomationServers(String),
    /// What was asked about this worktree.
    Branch(String, Branch),
    /// A session was made from a file: its id, or null when none was picked.
    Imported,
    /// The worktree of this session was removed, so the session can go.
    Removed(Arc<str>),
    Read,
    /// The slash commands of this project.
    Commands(String),
    /// The custom agents of this project.
    Agents(String),
    /// What this command, typed in this session, does.
    Slash(Arc<str>, String),
    Compacted,
    /// Something about this project, for the overview.
    Fact(Fact, String),
    /// For the panel's files or changes, of this project.
    Pane(PaneAsk, String),
    /// The project's hooks or servers are asked about again before they run.
    Forgot(Fact),
    /// The plugins of this project.
    Plugins(String),
    PluginOff,
    /// Signing in to, or out of, this MCP server of this project.
    SigningIn(String, String),
    /// A chart or a question of a reply, by its key.
    Visual(String),
    /// A secret for the call of this id.
    Secret(String),
    /// The read-only link of a session, for the asking of this number.
    Link(u32),
    /// A permission rule of this project was added or taken out.
    Rule(String),
    /// The answer to this form of an MCP server.
    ServerForm(String),
    /// The folders picked or saved with this attempt.
    Folders(u64),
    /// Show window, under a reply that uses an app.
    Live,
    /// About a cloud computer for a session.
    Cloud(crate::cloud::CloudAsk),
    /// About another computer to work on.
    Away(crate::elsewhere::AwayAsk),
    /// What `@` can name in this project.
    Mentionable(Half, String),
    /// This session was taken back to before a message; the answer has its words.
    Rewound(Arc<str>),
    Redone(Arc<str>),
    /// This subagent was asked to stop.
    SubagentStopped(String),
    Chat(chats::Asked),
    /// The page of this frame, opened as this one.
    Frame(String, u64),
    /// The page that runs Python.
    Python,
    /// About the built-in browser of this project.
    Browser(crate::browser::Asked, String),
    /// What happened in a page of it, which has no answer.
    Page,
    /// The ways to donate.
    Donate,
    /// About screen control.
    Screen(crate::screen_setup::Asked),
    /// About what is said into the microphone.
    Dictation(crate::dictation::Asked),
    Aloud(crate::aloud::Asked),
    Voice,
    /// Of the terminal of this project.
    Terminal(Arc<str>, Does),
    /// What another window than the main one asked, by its key.
    Of(Arc<str>, Box<Tag>),
    /// What is said while a reply hasn't started, by which question.
    Waits(u32),
}

/// Starts the connection. What comes from the host goes to the [`Proxy`]; what the window asks goes to what it returns.
pub type Connect = Box<dyn FnOnce(Proxy<Msg>) -> Box<dyn Fn(Out)>>;

/// How many notifications may wait to be pressed.
const NOTICES: usize = 50;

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
    /// The search field's words; none closes it.
    Search(Option<String>),
    Tab(TabsEvent),
    /// Shows this tab, and stays on the row of tabs.
    Walk(Arc<str>),
    /// A new session where the user is, unless the one that is open is still empty.
    NewHere,
    /// The same in one more tab, also beside an empty one.
    NewTab,
    /// The pointer came over a row or left it.
    Over(String, bool),
    /// A project's archived sessions, shown or folded away.
    Archived(String),
    Project(String, Do),
    Delete(Arc<str>),
    /// The answer to what was asked first; none is a no.
    Sure(Option<Sure>),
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
    /// The side question goes into the message field, for the agent.
    SideToAgent,
    /// Other lines of a diff are selected.
    Picked(crate::comment::Picked),
    Lines(crate::comment::WithLines),
    /// A press outside the diff with this key.
    Unpick(String),
    Scratch,
    Mode(Mode),
    /// In the menu of slash commands, or the one for `@`.
    Slash(Move),
    /// The window was drawn for the first time, with a session already open.
    Fits,
    /// A tab of the panel at the right.
    Tabbed(Panel),
    /// In its overview.
    About(About),
    /// In its files or changes.
    Pane(Pane),
    /// The worktree of the open session.
    Branch(Branch),
    Auto(Auto),
    Skill(Skilled),
    Browse(crate::browser::Browse),
    /// Something of a page of the built-in browser, with how often it was given a new view.
    Page(Arc<str>, u32, WebEvent),
    /// A page of the browser engine, by the host's name for it, or none any more.
    EnginePage(Arc<str>, Option<crate::engine_pages::EnginePage>),
    /// A page of it began to play something, which the engine can't do itself on Linux. It ends with the page.
    PageSound(u64, LiveSound),
    /// The app's own pages are the engine's.
    OwnPages(crate::own_pages::OwnPages),
    /// Something of one of them, by its number.
    OwnPage(u32, WebEvent),
    /// How far the browser engine's download is.
    EngineFetch(ngtr_fetch::State),
    /// The picture of a page, for the question with this number.
    PageShot(Arc<str>, u64, Result<Value, String>),
    Runs(crate::running::Runs),
    ServerForm(crate::server_form::Answer),
    /// The folders of a project, as they are gathered.
    Gather(crate::folders::Gather),
    /// The app a reply uses in the background, as it is seen.
    Live(crate::live::Living),
    /// A session on a cloud computer.
    Cloud(crate::cloud::Clouding),
    /// Working on another computer.
    Elsewhere(crate::elsewhere::Away),
    /// The pages of a PDF in sight, and one of them drawn.
    PdfRows(u64, std::ops::Range<usize>),
    PdfPage(u64, usize, Option<everglass::Image>),
    /// A file to preview was drawn, for this question.
    Previewed(u64, crate::preview::Drawn),
    /// A picture the host asked for, as a JPEG, or none when it can't be read.
    Fitted(u64, Option<Vec<u8>>),
    /// A picture in the Markdown file shown, for this question, by the address the file gives it.
    Pictured(u64, String, Option<crate::markdown::Drawing>),
    /// An illustration in a reply, by its key.
    /// What the page that runs Python did, or didn't in time.
    Python(crate::python::Pythoning),
    Donate(crate::donate::Donating),
    /// What the page that draws diagrams did, or didn't in time.
    Diagram(crate::diagrams::Heard),
    Illustrated(String, Result<crate::visuals::Illustration, String>),
    /// The subagents above the message field, folded or not.
    Subagents(bool),
    /// Ends the subagent this `task` call started, and those below it.
    StopSubagent(String),
    /// Where the caret is in the message field.
    Caret(usize),
    /// How hard the session's model thinks.
    Variant(&'static str),
    /// The custom agent the session runs as; empty for the default one.
    Agent(String),
    /// Sends what is typed when the turn that runs has ended.
    Later,
    Model(String),
    /// The question that was on the screen, and what was pressed.
    Answer(Option<String>, Approval),
    ApprovePlan,
    Archive(Arc<str>, bool),
    Toggle(String),
    /// What is done with a chart, a table or a question in a reply.
    Visual(Visual),
    /// Typed in the masked box of the call that waits for a secret, and given to it.
    Secret(Typed),
    GiveSecret,
    /// The dialog of the session's read-only link.
    Linking(Linking),
    /// Puts these words on the clipboard.
    Copy(String),
    /// Copied long enough ago to stop saying so.
    CopiedAWhileAgo(String),
    /// A table in the order of a column, going up or not; none is as it was written.
    Sort(String, Option<(usize, bool)>),
    /// Saves a file of this name with these words where the user says.
    Save(String, String),
    Write(Option<PathBuf>, String),
    Saved(Result<(), String>),
    /// Shows a file of the project where it is, or the project's folder.
    Reveal(Option<String>),
    OpenFile(String),
    /// Back to before this message.
    Rewind(String, RewindRestore),
    Redo,
    /// The notification the host asked for with this number was pressed.
    Noticed(u64),
    /// Where the user is, for the host's question.
    Placed(u64, Located),
    /// More is to be said of the open session's reply that hasn't started.
    Waited,
    /// An answer the agent offered.
    Choose(String),
    Sidebar(bool),
    /// The panel at the right.
    Panel(bool),
    /// The preview beside the talk.
    Peek(crate::peek::Peek),
    Frame(crate::frames::Framing),
    Shell(Act),
    Chat(chats::Act),
    /// Screen control's setup and settings.
    Screen(crate::screen_setup::Do),
    /// Saying a message instead of typing it.
    Dictate(crate::dictation::Do),
    Aloud(crate::aloud::Do),
    Voice(crate::voice_mode::Do),
    /// Something the chats do, shown there.
    InChats(Box<Msg>),
    /// An item of Help → Troubleshooting (`desktop/src/troubleshooting.ts`).
    Troubleshoot(&'static str),
    CheckUpdates,
    /// The window goes and the app stays; it comes back; the app ends with what runs; the window is closed as by its button.
    Away,
    Come,
    /// It is there again, whoever brought it.
    Back,
    Leave,
    CloseWindow,
    /// For what holds all windows.
    Windows(Go),
    Zoom(Zoom),
    /// Loads a page that nobody sees, to find out whether this computer shows any.
    TryPage(Report),
    /// The app was opened by an address.
    Address(Address),
    /// Typed for a website that wants a name and a password: the question's number, whether it is the password, and the words.
    Login(u64, bool, Typed),
    /// A button of the dialog in front; none closes it.
    Press(Option<usize>),
    Tick,
    Files(u64, Vec<PathBuf>, bool),
    Link(String),
    Retry,
    Quiet,
    /// How the system's keychain is doing with the host's first question.
    Keychain(Unlocking),
}

/// Whether the start waits for the system's keychain, which may be asking the user.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Unlocking {
    #[default]
    No,
    Asked,
    /// So long that the system is surely asking the user.
    Waits,
}

pub struct Desk {
    pub(crate) words: Rc<Words>,
    connect: Option<Connect>,
    pub(crate) link: Option<Box<dyn Fn(Out)>>,
    pub(crate) view: Arc<HostView>,
    pub(crate) state: State,
    pub(crate) unlocking: Unlocking,
    pub(crate) projects: Vec<Project>,
    pub(crate) models: Vec<Model>,
    /// Whether this computer has a sandbox, and its name for Node.
    pub(crate) sandbox: bool,
    platform: String,
    default_mode: Mode,
    computer: bool,
    /// The agents a session of this project can run as.
    pub(crate) agents: (String, Vec<AgentLine>),
    /// The project the user is in, also with none of its sessions open.
    pub(crate) project: Option<String>,
    /// The editors on this computer: id and name.
    pub(crate) editors: Vec<(String, String)>,
    pub(crate) tabs: Tabs,
    /// The session the tabs show.
    pub(crate) open: Option<Arc<str>>,
    /// Whether a session was opened at the start.
    pub(crate) started: bool,
    pub(crate) search: Option<String>,
    /// The row the pointer is over.
    pub(crate) over: Option<String>,
    /// Projects whose archived sessions are shown.
    pub(crate) unarchived: HashSet<String>,
    pub(crate) question: Option<Question>,
    /// What the app was asked to show, until it can.
    pub(crate) address: Option<Address>,
    pub(crate) drafts: HashMap<Arc<str>, String>,
    pub(crate) attached: Attached,
    pub(crate) talk: Rc<Talk>,
    /// Rows the user opened.
    pub(crate) unfolded: Rc<HashSet<String>>,
    pub(crate) reading: Rc<Reading>,
    pub(crate) diagrams: crate::diagrams::Diagrams,
    pub(crate) python: crate::python::Python,
    /// Where pages of others are shown.
    pub(crate) shower: crate::pages::Shower,
    pub(crate) slash: Slash,
    pub(crate) mention: Mention,
    /// Why the models couldn't be listed.
    pub(crate) no_models: Option<String>,
    /// The words the last rewind of a session put into its message field.
    rewound: HashMap<Arc<str>, String>,
    /// The sidebar over the window, where there is no room beside it.
    pub(crate) drawer: bool,
    /// The sidebar beside the session.
    pub(crate) beside: bool,
    /// Whether there is no room for a sidebar beside the session.
    pub(crate) phone: std::cell::Cell<bool>,
    pub(crate) panel: bool,
    /// What is looked at beside the talk, and how often something was.
    pub(crate) peeked: Option<crate::peek::Peeked>,
    pub(crate) peeks: u64,
    /// The rows of the session in sight.
    pub(crate) seen: std::ops::Range<usize>,
    /// The colours it was last drawn in.
    pub(crate) painted: std::cell::Cell<Option<Theme>>,
    pub(crate) tab: Panel,
    /// The window has room for the panel beside a session, as last drawn.
    pub(crate) wide: std::cell::Cell<Option<bool>>,
    /// A dialog is over the page, as last drawn.
    pub(crate) covered: std::cell::Cell<bool>,
    pub(crate) facts: Facts,
    pub(crate) plugged: Plugged,
    /// The dialog of a session's read-only link, and how often one was asked about.
    pub(crate) linked: Option<Link>,
    /// The Donate dialog, open.
    pub(crate) giving: Option<crate::donate::Giving>,
    pub(crate) link_asks: u32,
    pub(crate) secret: Rc<Secret>,
    /// The question on the screen, and since when.
    approval: (Option<String>, f64),
    pub(crate) panes: Panes,
    pub(crate) bars: Bars,
    pub(crate) trees: Trees,
    pub(crate) automations: Automations,
    pub(crate) skills: Skills,
    pub(crate) browser: crate::browser::Browser,
    /// Every page of the built-in browser, of all projects, also those another window has.
    pub(crate) pages: Vec<crate::web_pages::Page>,
    /// The pages of the browser engine, and the one that is seen in this window.
    pub(crate) engine_pages: HashMap<Arc<str>, crate::engine_pages::EnginePage>,
    pub(crate) engine_fetch: ngtr_fetch::State,
    pub(crate) engine_here: Option<Arc<str>>,
    /// That page has the keyboard, so the keys for tabs are its browser's.
    pub(crate) page_typed_in: bool,
    pub(crate) runs: crate::running::Running,
    pub(crate) forms: crate::server_form::Forms,
    /// The dialog that gathers folders, while it is open, and how often the host was asked for some.
    pub(crate) folders: Option<crate::folders::Folders>,
    pub(crate) live: crate::live::Live,
    pub(crate) cloud: crate::cloud::Cloud,
    pub(crate) waiting: crate::waiting::CodeWait,
    /// The host's questions behind the notifications that may still be pressed.
    notices: VecDeque<u64>,
    /// The other computer that Code works on, and the dialog to choose one.
    pub(crate) elsewhere: crate::elsewhere::Elsewhere,
    pub(crate) gathers: u64,
    pub(crate) terminals: Terminals,
    pub(crate) chats: Chats,
    pub(crate) life: Life,
    /// A window beside the main one: Code only, without chats and Settings.
    pub(crate) beside_main: bool,
    pub(crate) others: Vec<Other>,
    /// The host's dialogs, the first in front, with its box ticked or not.
    pub(crate) asked: VecDeque<(u64, Asked, bool)>,
    /// Since when the first of them is on the screen.
    pub(crate) asked_since: f64,
    pub(crate) said: Option<String>,
    /// The model last picked, for sessions without one.
    model: Option<String>,
}

/// A model the host offers.
/// A custom agent, as the host lists it.
#[derive(Debug, Clone, serde::Deserialize)]
pub(crate) struct AgentLine {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone)]
pub struct Model {
    pub id: String,
    /// What it is called.
    pub title: String,
    pub(crate) context: u64,
    pub(crate) listing: Value,
    /// The model of ours that describes pictures for it, when it can't see them itself.
    describer: Option<Value>,
}

impl Model {
    /// Whether pictures can go with a message to it.
    pub fn sees(&self) -> bool {
        self.listing["vision"] == true || self.describer.is_some()
    }

    /// The provider it runs at; none is our own servers.
    pub fn place(&self) -> Option<&str> {
        self.listing["provider"]["label"].as_str()
    }

    /// Whether it works on files, not only talks about them (`agentReady` in `web/src/lib/agent/tools.ts`).
    pub fn ready(&self) -> bool {
        self.listing["provider"].is_object() || !self.id.starts_with("gtr-")
    }
}

impl Desk {
    pub fn new(language: &str, connect: Connect) -> Desk {
        let shower = crate::pages::Shower::default();
        Desk {
            words: Rc::new(Words::new(language)),
            connect: Some(connect),
            link: None,
            view: Arc::default(),
            state: State::Connecting { attempt: 0 },
            unlocking: Unlocking::No,
            projects: Vec::new(),
            models: Vec::new(),
            sandbox: false,
            platform: String::new(),
            default_mode: Mode::Ask,
            computer: true,
            agents: Default::default(),
            project: None,
            editors: Vec::new(),
            tabs: Tabs::default(),
            open: None,
            started: false,
            search: None,
            over: None,
            unarchived: HashSet::new(),
            question: None,
            address: None,
            drafts: HashMap::new(),
            attached: Attached::default(),
            talk: Rc::default(),
            unfolded: Rc::default(),
            reading: Rc::new(crate::markdown::Reading {
                shower: shower.clone(),
                ..Default::default()
            }),
            diagrams: crate::diagrams::Diagrams::default(),
            python: crate::python::Python::default(),
            shower: shower.clone(),
            slash: Slash::default(),
            mention: Mention::default(),
            no_models: None,
            rewound: HashMap::new(),
            drawer: false,
            beside: true,
            phone: std::cell::Cell::new(false),
            panel: false,
            peeked: None,
            peeks: 0,
            seen: 0..0,
            painted: std::cell::Cell::default(),
            tab: Panel::Overview,
            wide: std::cell::Cell::new(None),
            covered: std::cell::Cell::new(false),
            facts: Facts::default(),
            plugged: Plugged::default(),
            linked: None,
            giving: None,
            link_asks: 0,
            secret: Rc::default(),
            approval: (None, 0.0),
            panes: Panes::default(),
            bars: Bars::default(),
            trees: Trees::default(),
            automations: Automations::default(),
            skills: Skills::default(),
            browser: Default::default(),
            pages: Vec::new(),
            engine_pages: HashMap::new(),
            engine_fetch: ngtr_fetch::State::default(),
            engine_here: None,
            page_typed_in: false,
            runs: Default::default(),
            forms: Default::default(),
            folders: None,
            live: Default::default(),
            cloud: Default::default(),
            waiting: Default::default(),
            notices: Default::default(),
            elsewhere: Default::default(),
            gathers: 0,
            terminals: Terminals::default(),
            chats: Chats::shown_by(shower),
            life: Life::new(),
            beside_main: false,
            others: Vec::new(),
            asked: VecDeque::new(),
            asked_since: 0.0,
            said: None,
            model: None,
        }
    }

    /// A window beside the main one. Its way to the host is given to it.
    pub(crate) fn for_code(language: &str) -> Desk {
        let mut desk = Desk::new(language, Box::new(|_| Box::new(|_| {})));
        (desk.beside_main, desk.started, desk.chats.code) = (true, true, true);
        desk
    }

    /// The sessions with something typed or attached that wasn't sent.
    pub(crate) fn unsent(&self) -> HashSet<Arc<str>> {
        self.drafts.keys().chain(self.attached.sessions()).cloned().collect()
    }

    /// Gives what is typed for this session to another window.
    pub(crate) fn give_unsent(&mut self, id: &Arc<str>, to: &mut Desk) {
        let words = self.drafts.remove(id).filter(|w| !w.is_empty());
        if let Some(words) = words.filter(|_| to.drafts.get(id).is_none_or(String::is_empty)) {
            to.drafts.insert(id.clone(), words);
        }
        if let Some(words) = self.rewound.remove(id) {
            to.rewound.insert(id.clone(), words);
        }
        self.attached.give(id, &mut to.attached);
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

    /// The project a session is shown with: its own once its worktree was removed. Nothing runs there then.
    pub(crate) fn shown_project(&self, session: &Session) -> Option<&Project> {
        self.project_of(session)
            .or_else(|| self.projects.iter().find(|p| p.id == session.project_id))
    }

    /// Why a turn can't start: its worktree was removed, or there is no model.
    pub(crate) fn no_turn(&self) -> String {
        let gone = self
            .session()
            .is_some_and(|s| s.work_project_id.is_some() && self.project_of(s).is_none());
        self.words.t(&format!(
            "code.codeWorkspace.{}",
            if gone { "worktreeRemoved" } else { "pickAModelTo" }
        ))
    }

    /// A plan the user can approve now.
    pub(crate) fn plan_waits(&self) -> bool {
        let last = self.session().and_then(|s| s.items.last());
        !self.running() && last.is_some_and(|i| matches!(&**i, Said::Plan(p) if p.status == PlanStatus::Proposed))
    }

    /// What a turn needs (`ctx` in `web/src/components/code/code-workspace.tsx`).
    pub(crate) fn context(&self) -> Option<Box<RunContext>> {
        self.context_in(self.project_of(self.session()?)?)
    }

    pub(crate) fn context_in(&self, project: &Project) -> Option<Box<RunContext>> {
        let project = project.clone();
        let model = self.model()?;
        Some(Box::new(RunContext {
            sandbox: self.sandboxed(&project),
            project,
            model: model.id.clone(),
            model_info: Some(model.listing.clone()),
            context_tokens: model.context,
            platform: self.platform.clone(),
            rest: model.describer.iter().map(|d| ("describer".to_owned(), d.clone())).collect(),
        }))
    }

    pub(crate) fn show(&mut self, id: Arc<str>, cx: &mut Cx<Msg>) {
        self.drawer = false;
        if self.search.as_deref() == Some("") {
            self.search = None;
        }
        self.tab(TabsEvent::Open(id), cx);
        cx.focus("message");
    }

    /// The session of the shown tab, ready to look at.
    pub(crate) fn shown(&mut self, cx: &mut Cx<Msg>) {
        self.open.clone_from(&self.tabs.active);
        if let Some(s) = self.session() {
            self.project = Some(s.project_id.clone());
        }
        self.ask_agents();
        self.leave_side();
        self.talk = Rc::default();
        self.unfolded = Rc::default();
        self.bars = Bars::default();
        self.forget_pictures();
        // Each session starts with its overview beside it where there is room, as in the web app.
        (self.panel, self.tab) = (self.wide.get() == Some(true), Panel::Overview);
        if self.wide.get().is_none() {
            cx.after(0.0, Msg::Fits);
        }
        self.refresh(cx);
        self.open_shell();
    }

    /// A window that never had tabs starts with the first project's latest session.
    fn begin(&mut self, cx: &mut Cx<Msg>) {
        let Some(first) = self.projects.first().map(|p| p.id.clone()) else {
            return;
        };
        if self.project.is_none() {
            self.project = Some(first.clone());
        }
        if self.view.loaded && !std::mem::replace(&mut self.started, true) && self.tabs.tabs.is_empty() {
            let latest = session_list(&self.view, Some(&first), false)
                .into_iter()
                .map(|l| l.session)
                .max_by_key(|s| s.updated_at);
            if let Some(s) = latest {
                self.show(s.id.clone(), cx);
            }
        }
    }

    /// What the panel shows may be different now.
    pub(crate) fn panel_changed(&mut self) {
        self.plugins_changed();
        self.overview_changed();
        self.panes_changed();
        self.skills_changed();
        self.browser_changed();
    }

    fn approval_changed(&mut self, now: f64) {
        let asks = self
            .session()
            .and_then(|s| self.view.running.get(&s.id)?.pending.as_ref())
            .map(|p| p.question().to_owned());
        if asks != self.approval.0 {
            self.approval = (asks, now);
        }
    }

    fn refresh(&mut self, cx: &mut Cx<Msg>) {
        self.secret_changed();
        self.approval_changed(cx.now());
        let Some(session) = self.session().cloned() else {
            self.talk = Rc::default();
            return;
        };
        self.draw_all(&session, cx);
        self.cloud_seen();
        let run = self.view.running.get(&session.id);
        self.talk = Rc::new(self.talk.next(&session, run.map(|r| &**r)));
        let talk = self.talk.clone();
        talk.blocks().for_each(|b| self.draw_visuals(b));
        self.panel_changed();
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

    pub(crate) fn set(&self, id: &Arc<str>, set: SessionSettings) {
        self.out(Out::Command(HostCommand::Set { id: id.clone(), set }));
    }

    pub(crate) fn can_send(&self) -> bool {
        let here = self.open.as_ref();
        let words = !self.draft().trim().is_empty();
        let more = !self.running() && !self.attached.of(here).is_empty();
        let said = here.is_some_and(|id| self.chats.dictation.holds(&Field::Session(id.clone())));
        self.state.is_live() && !said && !self.slash_asked() && (words || more) && (self.running() || self.attached.reading(here) == 0)
    }

    /// `later`: when the turn that runs has ended, not before its next step.
    pub(crate) fn send(&mut self, later: bool, cx: &mut Cx<Msg>) {
        let Some(id) = self.open.clone() else { return };
        let text = self.draft().trim().to_owned();
        // A draft stays where it is while it can't go out.
        let files = !self.attached.of(Some(&id)).is_empty();
        if !self.can_send() {
            return;
        }
        if text.starts_with('/') {
            self.ask_command(&id, text);
        } else if self.running() {
            if files {
                self.attached.trouble = Some(self.words.t("code.codeWorkspace.steerLater"));
                return;
            }
            self.out(Out::Command(HostCommand::Steer {
                id: id.clone(),
                text,
                queue: later,
            }));
            self.sent(&id, cx);
        } else {
            self.go(&id, text, None, None, false, cx);
        }
    }

    /// Starts a turn. `command`: what the user typed, when `text` is the prompt it became.
    pub(crate) fn go(
        &mut self,
        id: &Arc<str>,
        text: String,
        command: Option<String>,
        run: Option<CommandRun>,
        goal: bool,
        cx: &mut Cx<Msg>,
    ) {
        let Some(ctx) = self.context() else {
            return self.tell(self.no_turn(), cx);
        };
        self.out(Out::Command(HostCommand::Send {
            id: id.clone(),
            text,
            ctx,
            attachments: self.attached.of(Some(id)).to_vec(),
            command,
            goal,
            run,
        }));
        self.sent(id, cx);
    }

    fn sent(&mut self, id: &Arc<str>, cx: &mut Cx<Msg>) {
        self.drafts.remove(id);
        self.attached.sent(id);
        cx.reveal("end");
    }

    /// A command about the open session, with its project.
    fn here(&self, make: impl FnOnce(Arc<str>, Project) -> HostCommand) -> Option<HostCommand> {
        let session = self.session()?;
        Some(make(session.id.clone(), self.project_of(session)?.clone()))
    }

    fn with_file(&self, channel: &'static str, path: Option<String>) {
        let Some(project) = self.work_project() else {
            return;
        };
        let mut arg = json!({ "project": project });
        if let Some(path) = path {
            arg["path"] = path.into();
        }
        self.out(Out::Call(Tag::Done, channel, Some(arg)));
    }

    /// Puts the files, the conversation or both back to before a message. Its words come with the host's answer.
    fn rewind(&self, item_id: String, restore: RewindRestore) {
        let make = |id, project| HostCommand::Rewind {
            id,
            item_id,
            project,
            restore: Some(restore),
        };
        if let Some(id) = self.open.clone().filter(|_| !self.running())
            && let Some(cmd) = self.here(make)
        {
            self.out(Out::Order(Tag::Rewound(id), cmd));
        }
    }

    /// Answers the agent's open question with one of the answers it offered.
    pub(crate) fn choose(&mut self, text: String, cx: &mut Cx<Msg>) {
        if self.chats.shown() {
            let chat = Some(self.chats.here()).filter(|c| !c.is_empty());
            let attachments = Vec::new();
            let command = ngtr_chat::ChatCommand::Send {
                chat,
                text,
                attachments,
                place: None,
            };
            return with_chats(self, |chats, out| chats.act(chats::Act::Do(command), String::new(), out, cx));
        }
        let open = self.session().and_then(|s| s.items.last());
        let asks = open.is_some_and(|i| matches!(&**i, Said::Tool(t) if t.name == "ask_user"));
        let Some(id) = self.open.clone().filter(|_| asks && !self.running()) else {
            return;
        };
        let Some(ctx) = self.context() else {
            return self.tell(self.no_turn(), cx);
        };
        self.out(Out::Command(HostCommand::Send {
            id,
            text,
            ctx,
            attachments: Vec::new(),
            command: None,
            goal: false,
            run: None,
        }));
        cx.reveal("end");
    }

    /// Code's settings as they are now, once the host's chats have said them.
    pub(crate) fn code_now(&self) -> Option<&ngtr_chat::Code> {
        self.chats.state.as_ref().map(|s| &*s.code)
    }

    /// Read again for each session that is opened, since the files may have changed.
    fn ask_agents(&self) {
        if let Some(project) = self.session().map(|s| s.project_id.clone()) {
            let arg = json!({ "project": project });
            self.out(Out::Call(Tag::Agents(project), "app:agents", Some(arg)));
        }
    }

    pub(crate) fn start_session(&mut self, project: String, worktree: Option<&Project>, cx: &mut Cx<Msg>) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0));
        // What Settings → Code says now, not what it said when the window opened.
        let (mode, computer) = self.code_now().map_or_else(
            || (json!(self.default_mode), self.computer),
            |code| (json!(code.mode), code.settings.on("computer")),
        );
        // As `createSession` in web/src/lib/agent/sessions.ts; the title is the host's word for one without a name yet.
        let mut made = json!({
            "id": uuid::Uuid::new_v4().simple().to_string(), "projectId": project, "title": "New session",
            "createdAt": now, "updatedAt": now, "items": [], "todos": [], "mode": mode, "computer": computer,
        });
        if let Some(wt) = worktree {
            made["workProjectId"] = json!(wt.id);
            made["branch"] = wt.extra.get("branch").cloned().unwrap_or_default();
        }
        let session: Arc<Session> = serde_json::from_value(made).expect("a session as this crate's own types write it");
        let id = session.id.clone();
        self.out(Out::Command(HostCommand::Create { session: session.clone() }));
        // Shown at once; the host's own copy takes its place when it arrives.
        Arc::make_mut(&mut self.view).sessions.insert(id.clone(), session);
        self.show(id, cx);
    }

    /// What the window knows of the computer Code works on.
    pub(crate) fn read_again(&self) {
        for (tag, channel) in [
            (Tag::Info, "code:info"),
            (Tag::Projects, "code:projects"),
            (Tag::Models, "code:models"),
            (Tag::Settings, "code:settings"),
            (Tag::Editors, "code:editors"),
        ] {
            self.out(Out::Call(tag, channel, None));
        }
    }

    pub(crate) fn sidebar_shown(&self) -> bool {
        if self.phone.get() { self.drawer } else { self.beside }
    }

    fn show_sidebar(&mut self, on: bool) {
        if self.phone.get() {
            self.drawer = on;
        } else {
            self.beside = on;
        }
    }

    /// A line at the bottom for a while.
    pub(crate) fn tell(&mut self, words: String, cx: &mut Cx<Msg>) {
        self.said = Some(words);
        cx.after(6.0, Msg::Quiet);
    }

    pub(crate) fn replied(&mut self, tag: Tag, value: Value, cx: &mut Cx<Msg>) {
        match tag {
            // Goes to the chats before it comes here.
            Tag::Chat(_) | Tag::Pane(..) | Tag::Frame(..) => {}
            // Its window gets what is in it.
            Tag::Of(..) => {}
            Tag::Python => self.python_given(&value),
            Tag::Donate => self.donate_ways(value),
            // False when it had just ended, which the session shows.
            Tag::SubagentStopped(_)
            | Tag::Branch(..)
            | Tag::Link(_)
            | Tag::ServerForm(_)
            | Tag::Folders(_)
            | Tag::Away(_)
            | Tag::Cloud(_)
            | Tag::Live
            | Tag::Screen(_)
            | Tag::Dictation(_)
            | Tag::Aloud(_)
            | Tag::Voice
            | Tag::Secret(_)
            | Tag::Visual(_)
            | Tag::Rule(_)
            | Tag::Browser(..)
            | Tag::Page
            | Tag::Plugins(_)
            | Tag::SigningIn(..)
            | Tag::Automation(_)
            | Tag::AutomationWords(_)
            | Tag::AutomationServers(_)
            | Tag::Waits(_)
            | Tag::Skill(..) => {}
            Tag::Command | Tag::Done | Tag::Read | Tag::Terminal(..) => {}
            Tag::Commands(project) => self.have_commands(project, value),
            Tag::Agents(project) => self.agents = (project, serde_json::from_value(value).unwrap_or_default()),
            Tag::Slash(id, typed) => self.command_answered(&id, typed, Ok(value), cx),
            Tag::Mentionable(half, project) => self.have_mentionable(half, &project, value),
            Tag::Fact(fact, project) => self.have_fact(fact, &project, value, cx),
            Tag::Forgot(fact) => self.forgot(fact),
            Tag::PluginOff => self.read_plugins(false),
            Tag::Compacted => {
                if value == false {
                    self.attached.trouble = Some(self.words.t("code.codeWorkspace.compactNothing"));
                }
            }
            Tag::Rewound(id) => {
                if let Some(words) = value.as_str().filter(|s| !s.is_empty()) {
                    self.rewound.insert(id.clone(), words.to_owned());
                    self.drafts.insert(id, words.to_owned());
                }
                cx.focus("message");
            }
            Tag::Redone(id) => {
                // The message a rewind put in the field is back in the transcript, so it leaves the field.
                if self.rewound.remove(&id).is_some_and(|r| self.drafts.get(&id) == Some(&r)) {
                    self.drafts.remove(&id);
                }
                if value == false {
                    self.tell(self.words.t("code.codeWorkspace.redoFilesNotBack"), cx);
                }
            }
            Tag::Editors => {
                let read = |e: &Value| Some((e["id"].as_str()?.to_owned(), e["name"].as_str()?.to_owned()));
                self.editors = value.as_array().into_iter().flatten().filter_map(read).collect();
            }
            Tag::Changed => self.out(Out::Call(Tag::Projects, "code:projects", None)),
            Tag::Worktree(project) => {
                if let Ok(wt) = serde_json::from_value::<Project>(value) {
                    self.projects.push(wt.clone());
                    self.start_session(project, Some(&wt), cx);
                }
            }
            Tag::Imported => {
                // The host told of the session before it answered.
                let made = value.as_str().and_then(|id| self.view.sessions.get_key_value(id));
                if let Some(id) = made.map(|(id, _)| id.clone()) {
                    self.show(id, cx);
                }
            }
            Tag::Removed(id) => {
                self.out(Out::Call(Tag::Projects, "code:projects", None));
                self.delete(id, cx);
            }
            Tag::Info => {
                self.sandbox = value["sandbox"] == true;
                value["platform"].as_str().unwrap_or_default().clone_into(&mut self.platform);
            }
            Tag::Projects => {
                self.projects = serde_json::from_value(value).unwrap_or_default();
                self.begin(cx);
            }
            Tag::Models => {
                let read = |m: &Value| {
                    let mut listing = m.clone();
                    let mut take = |key| listing.as_object_mut().and_then(|m| m.remove(key));
                    let (describer, title) = (take("describer"), take("title"));
                    Some(Model {
                        id: m["id"].as_str()?.to_owned(),
                        title: title.as_ref().and_then(Value::as_str).or(m["id"].as_str())?.to_owned(),
                        context: m["context_length"].as_u64().unwrap_or(32_768),
                        listing,
                        describer: describer.filter(|d| !d.is_null()),
                    })
                };
                self.no_models = None;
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
                    self.start_session(id, None, cx);
                }
            }
        }
    }

    /// What the host asks of the program with the window. No clear yes is a no: what isn't here is refused.
    fn asked(&mut self, id: u64, ask: Ask, cx: &mut Cx<Msg>) {
        if self.asked.is_empty() {
            self.asked_since = cx.now();
        }
        match ask {
            Ask::Message(m) => {
                let ticked = m.checkbox.as_ref().is_some_and(|c| c.checked);
                self.asked.push_back((id, Asked::Message(m), ticked));
            }
            Ask::SignIn(s) => self
                .asked
                .push_back((id, Asked::SignIn(s, Default::default(), Default::default()), false)),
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
                    self.chats.code = true;
                    self.show(s, cx);
                }
                self.update(Msg::Come, cx);
                self.out(Out::Answer(id, Answer::Done));
            }
            Ask::Quit { .. } => {
                self.out(Out::Answer(id, Answer::Done));
                cx.quit();
            }
            Ask::OpenUrl { url } if opens_outside(&url) => {
                cx.open(url);
                self.out(Out::Answer(id, Answer::Done));
            }
            // Only one the app has no reader for comes here (`link.rs`).
            Ask::FitPicture { data, side } => {
                let job = crate::diagrams::Job::Picture(data.base64.into(), side, crate::diagrams::Whose::Host(id));
                self.diagrams.add(job);
            }
            Ask::WriteClipboard { text } => {
                cx.copy(text);
                self.out(Out::Answer(id, Answer::Done));
            }
            // The user said yes to the website. The system may still ask them whether the app may know.
            Ask::FindPlace {} => cx.locate(format!("place for the host {id}"), move |place| Msg::Placed(id, place)),
            Ask::Notify { title, body, silent } => {
                // The host waits for the press, and then says which session to show. The system doesn't tell when one is gone,
                // so the oldest counts as gone when there are many.
                let notice = Notice::new(title, body);
                cx.notify_as(if silent { notice.quiet() } else { notice }, Some(Msg::Noticed(id)));
                self.notices.push_back(id);
                if self.notices.len() > NOTICES
                    && let Some(id) = self.notices.pop_front()
                {
                    self.out(Out::Answer(id, Answer::Clicked { clicked: false }));
                }
            }
            _ => self.out(Out::Refuse(id, "The native app can't do that yet.")),
        }
    }

    fn press(&mut self, button: Option<usize>, now: f64) {
        // A press that was meant for what was there before: a page can cause a question at the moment somebody clicks.
        let yes = |m: &MessageDialog| m.buttons.len() > 1 && button.is_some() && button != m.cancel;
        if let Some((_, Asked::Message(m), _)) = self.asked.front()
            && yes(m)
            && now - self.asked_since < YES_AFTER
        {
            self.asked_since = now;
            return;
        }
        self.asked_since = now;
        if let Some((id, question, checked)) = self.asked.pop_front() {
            let dialog = match question {
                Asked::Message(dialog) => dialog,
                Asked::SignIn(_, name, password) => {
                    // Its first button gives them.
                    let given = (button == Some(0)).then_some(Login {
                        name: ngtr_protocol::Secret(name.0),
                        password: ngtr_protocol::Secret(password.0),
                    });
                    return self.out(Out::Answer(id, Answer::SignIn { given }));
                }
            };
            // Closed without a button: the one that cancels, and never with the box ticked.
            let (button, checked) = match button {
                Some(b) => (Some(b), checked),
                None => (dialog.cancel, false),
            };
            self.out(Out::Answer(id, Answer::Message { button, checked }));
        }
    }
}

/// A question of the host's that waits in a dialog.
pub(crate) enum Asked {
    Message(MessageDialog),
    /// With the name and the password typed so far, which are gone with it.
    SignIn(SignInDialog, Typed, Typed),
}

fn endings(filters: Vec<ngtr_protocol::FileFilter>) -> Vec<String> {
    let all: Vec<String> = filters.into_iter().flat_map(|f| f.extensions).collect();
    if all.iter().any(|e| e == "*") { Vec::new() } else { all }
}

/// The chats, and the way to the host, which are both the window's.
impl Desk {
    /// Something for the chats to do that needs no words of the window's.
    pub(crate) fn update_chats(&mut self, act: chats::Act, cx: &mut Cx<Msg>) {
        with_chats(self, |chats, out| chats.act(act, String::new(), out, cx));
    }
}

fn with_chats<T>(desk: &mut Desk, f: impl FnOnce(&mut Chats, &dyn Fn(Out)) -> T) -> T {
    (desk.chats.side, desk.chats.phone) = (desk.sidebar_shown(), desk.phone.get());
    let Desk { chats, link, .. } = desk;
    let link = link.as_deref();
    let before = chats.blocks.clone();
    let given = f(chats, &|out| {
        if let Some(link) = link {
            link(out);
        }
    });
    let now = desk.chats.blocks.clone();
    if !Rc::ptr_eq(&before, &now) {
        now.values().for_each(|b| desk.draw_visuals(&b.2));
    }
    given
}

/// How long the system's keychain takes, in seconds, before the user is told that it waits for them.
const KEYCHAIN_ASKS_AFTER: f64 = 1.5;

/// How long a question has to be on the screen before a yes to it counts, in seconds.
const YES_AFTER: f64 = 0.5;

impl App for Desk {
    type Msg = Msg;

    fn theme(&self, dark: bool) -> Theme {
        self.chats.theme(dark)
    }

    fn fonts(&self) -> Vec<(everglass::FontUse, Vec<u8>)> {
        crate::style::fonts()
    }

    fn merged_title_bar(&self) -> bool {
        true
    }

    /// The top row of the sidebars, which macOS has its buttons in the middle of: `trafficLightPosition` in
    /// `desktop/src/main.ts`, which is the same over a lower row too.
    fn title_bar_height(&self) -> Option<f64> {
        Some(64.0)
    }

    fn window_buttons(&self, _: &Env) -> WindowButtons {
        let w = &self.words;
        WindowButtons {
            minimize: w.t("desktop.menu.minimize"),
            maximize: w.t("desktop.menu.maximize"),
            restore: w.t("desktop.menu.restore"),
            close: w.t("desktop.menu.closeWindow"),
        }
    }

    fn prefers_x11(&self) -> bool {
        crate::life::PREFERS_X11
    }

    fn menus(&self) -> Vec<Menu<Msg>> {
        self.menu_bar(cfg!(target_os = "macos"))
    }

    fn app_menu(&self) -> AppMenu<Msg> {
        self.own_menu(cfg!(target_os = "macos"))
    }

    fn menu_bar_waits(&self) -> bool {
        true
    }

    fn text_menu(&self, _: &Env) -> TextMenu {
        let w = |key| self.words.t(key);
        TextMenu {
            cut: w("desktop.menu.cut"),
            copy: w("desktop.menu.copy"),
            paste: w("desktop.menu.paste"),
            all: w("desktop.menu.selectAll"),
            open_link: w("desktop.menu.openLink"),
            copy_link: w("desktop.menu.copyLink"),
            learn: w("desktop.menu.learnSpelling"),
            // Everglass puts what is selected there.
            look_up: self.words.say("desktop.menu.lookUp", &[("text", "{text}".into())]),
        }
    }

    fn badge(&self) -> Option<String> {
        self.life.badge()
    }

    fn tray(&self) -> Option<Tray<Msg>> {
        self.life.tray(&self.words)
    }

    fn closing(&self) -> Option<Msg> {
        (!self.life.ends_with_window()).then_some(Msg::Away)
    }

    fn came_back(&self) -> Option<Msg> {
        Some(Msg::Back)
    }

    /// macOS gives a link here; `ngtr-native` reads what the program was started with elsewhere.
    fn opened(&self, words: &[String]) -> Option<Msg> {
        words.iter().find_map(|w| Address::read(w)).map(Msg::Address)
    }

    fn leaving(&self) -> Option<Msg> {
        None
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
                self.keep_tabs(cx);
                self.begin(cx);
                self.follow_address(cx);
                self.automations_in_words();
                self.live_checked();
                if self.open.is_some() {
                    self.refresh(cx);
                }
            }
            Msg::State(state) => {
                let now_live = state.is_live() && !self.state.is_live();
                // The questions of a host that is gone are gone with it.
                if !state.is_live() {
                    self.asked.clear();
                    self.notices.clear();
                    self.silence(cx);
                }
                self.state = state;
                if now_live {
                    self.read_again();
                    self.ask_place();
                    with_chats(self, |chats, out| chats.ask(out));
                    if !self.beside_main {
                        with_chats(self, |_, out| crate::whats_new::ask(out));
                    }
                    self.offer_python(self.shower.can());
                    self.forget_shells();
                    self.browser_again();
                    self.ask_agents();
                }
            }
            // Without an answer the dots are all that is said.
            Msg::Reply(Tag::Waits(ask), reply) => self.wait_answered(ask, reply.unwrap_or_default(), cx),
            Msg::Waited => self.waited(cx),
            Msg::Placed(id, place) => {
                let place = match place {
                    Located::Found { latitude, longitude } => Some(Place { latitude, longitude }),
                    _ => None,
                };
                self.out(Out::Answer(id, Answer::Place { place }));
            }
            Msg::Noticed(id) => {
                if let Some(at) = self.notices.iter().position(|n| *n == id) {
                    self.notices.remove(at);
                    self.out(Out::Answer(id, Answer::Clicked { clicked: true }));
                }
            }
            Msg::Reply(Tag::Read, read) => self.have_read(read, cx),
            Msg::Reply(Tag::Terminal(id, does), reply) => self.shell_replied(&id, does, reply, cx),
            // The other channels belong to parts the window doesn't have yet, or to a newer host.
            Msg::Notice(channel, data) if channel == "chat:voice" => self.voice_told(&data, cx),
            Msg::Notice(channel, data) if ["chat:", "phone:", "plan:", "handover:"].iter().any(|p| channel.starts_with(p)) => {
                let names = |desk: &Self| desk.chats.state.as_ref().map(|s| s.model_names.clone());
                let before = names(self);
                with_chats(self, |chats, out| chats.told(&channel, data, out, cx));
                // Another provider, key, account or model on this computer: Code's list has it too.
                let now = names(self);
                if before.is_some() && now.is_some() && before != now {
                    self.out(Out::Call(Tag::Models, "code:models", None));
                }
                self.hush_unseen(cx);
                self.live_checked();
                // The chats started again, and nothing of the conversation is left.
                if channel == ngtr_chat::RESET {
                    self.silence(cx);
                }
                self.follow_address(cx);
                // Someone may have signed in, or out.
                self.look_up_link();
            }
            Msg::Notice(channel, data) if channel == "app:elsewhere" => self.away_told(data, cx),
            Msg::Elsewhere(what) => self.elsewhere(what, cx),
            Msg::Notice(channel, data) if channel == "code:cloud-changed" => self.cloud_told(data, cx),
            Msg::Notice(channel, _) if channel == "account:changed" => self.cloud_again(),
            Msg::Cloud(what) => self.clouding(what, cx),
            Msg::Reply(Tag::Cloud(ask), reply) => self.cloud_replied(ask, reply, cx),
            Msg::Notice(channel, data) if channel == "screen:live" => self.live_told(data, cx),
            Msg::Live(what) => self.living(what),
            Msg::Reply(Tag::Live, reply) => self.live_shown(&reply),
            Msg::Reply(Tag::Away(ask), reply) => self.away_replied(ask, reply, cx),
            Msg::Notice(channel, data) if channel == "mcp:form" => self.form_told(data, cx),
            Msg::Notice(channel, data) if channel == "app:frame" => self.frame_told(data, cx),
            Msg::Notice(channel, data) if channel == "app:python" => self.python_told(data, cx),
            Msg::Notice(channel, data) if channel == "app:web" => self.page_order(data, cx),
            Msg::Notice(channel, data) if channel == "code:browser-state" => self.browser_told(data, cx),
            Msg::Python(what) => self.python(what, cx),
            Msg::Donate(what) => self.donating(what),
            Msg::Notice(channel, _) if channel == "agent:rules" => self.rules_told(),
            // One window shows it, and the host brings the app forward itself.
            Msg::Notice(channel, data) if channel == "screen:setup" => {
                if !self.beside_main {
                    self.screen_told(data);
                }
            }
            Msg::Reply(Tag::Screen(asked), reply) => self.screen_replied(asked, reply, cx),
            Msg::Screen(what) => self.screen(what),
            Msg::Reply(Tag::Dictation(asked), reply) => self.dictation_replied(asked, reply, cx),
            Msg::Dictate(what) => self.dictate(what, cx),
            Msg::Reply(Tag::Aloud(asked), reply) => self.aloud_replied(asked, reply, cx),
            Msg::Aloud(what) => self.aloud(what, cx),
            Msg::Reply(Tag::Voice, reply) => self.voice_replied(reply, cx),
            Msg::Voice(what) => self.voice(what, cx),
            // The notification about a better local model was clicked; the host brings the app forward itself.
            Msg::Notice(channel, data) if channel == "command" => {
                if !self.beside_main && data == "local-models" {
                    self.runs(crate::running::Runs::Manage, cx);
                }
            }
            Msg::Notice(channel, data) if channel == "app:work" => {
                if serde_json::from_value(data).is_ok_and(|work| self.life.works(work)) {
                    cx.quit();
                }
            }
            Msg::Notice(channel, data) => {
                if channel == "code:terminal"
                    && let Ok(said) = serde_json::from_value(data)
                {
                    self.shell_said(said);
                }
            }
            Msg::Reply(Tag::Chat(chats::Asked::HandedOff), Ok(answer)) => self.handed_off(answer, cx),
            Msg::Reply(Tag::Chat(chats::Asked::Stopped(id)), reply) => self.run_stopped(&id, reply),
            // Cut off with the connection: whether the host has chats is asked again with the next one.
            Msg::Reply(Tag::Chat(chats::Asked::State), Err(_)) if !self.state.is_live() => {}
            Msg::Reply(Tag::Chat(asked), reply) => {
                if matches!(asked, chats::Asked::Join(JoinAsk::Plugin(PlugAsk::Off | PlugAsk::Done(_)))) {
                    self.read_plugins(false);
                }
                let trouble = with_chats(self, |chats, out| chats.replied(asked, reply, out, cx));
                self.hush_unseen(cx);
                self.follow_address(cx);
                if let Some(error) = trouble {
                    self.tell(error, cx);
                }
                self.look_up_link();
            }
            Msg::Reply(Tag::Frame(key, turn), reply) => self.frame_opened(&key, turn, reply),
            Msg::Reply(Tag::Pane(ask, project), reply) => self.pane_replied(ask, &project, reply, cx),
            Msg::Browse(what) => self.browse(what, cx),
            Msg::Reply(Tag::Browser(asked, project), reply) => self.browser_replied(asked, &project, reply, cx),
            // The host said no more about it than that there is no such page.
            Msg::Reply(Tag::Page, _) => {}
            Msg::Page(id, turn, event) => self.page_event(&id, turn, event, cx),
            Msg::EnginePage(id, page) => {
                match page {
                    Some(page) => self.engine_pages.insert(id, page),
                    None => self.engine_pages.remove(&id),
                };
            }
            Msg::PageSound(n, sound) => cx.play_live(format!("page {n}"), &sound),
            Msg::OwnPages(engine) => self.shower.through(engine),
            Msg::OwnPage(n, event) => {
                if let Some(msg) = self.shower.heard(n, event) {
                    self.update(msg, cx);
                }
            }
            Msg::EngineFetch(state) => self.engine_fetch = state,
            Msg::PageShot(id, n, picture) => self.page_shot(&id, n, picture),
            Msg::Runs(what) => self.runs(what, cx),
            Msg::ServerForm(what) => self.form_answer(what),
            Msg::Reply(Tag::ServerForm(id), reply) => self.form_sent(&id, reply),
            Msg::Gather(what) => self.gather(what, cx),
            Msg::Reply(Tag::Folders(attempt), reply) => self.gathered(attempt, reply, cx),
            Msg::PdfRows(asked, rows) => self.pdf_seen(asked, rows, cx),
            Msg::PdfPage(asked, at, image) => self.pdf_drawn(asked, at, image),
            Msg::Previewed(asked, drawn) => self.preview_drawn(asked, drawn),
            Msg::Fitted(id, jpeg) => self.fitted(id, jpeg),
            Msg::Pictured(asked, name, image) => self.pictured(asked, name, image),
            Msg::Diagram(heard) => self.diagram(heard, cx),
            Msg::Illustrated(key, drawn) => self.illustrated(key, drawn),
            Msg::Reply(Tag::Automation(sent), answer) => self.automation_answered(sent, answer, cx),
            Msg::Reply(Tag::Skill(ask, project), answer) => self.skill_answered(ask, &project, answer, cx),
            Msg::Reply(Tag::AutomationWords(ask), Ok(words)) => self.automation_words(ask, words),
            // As in the web app, one that can't be read offers nothing.
            Msg::Reply(Tag::AutomationServers(project), answer) => self.automation_servers(&project, &answer.unwrap_or_default()),
            Msg::Reply(Tag::Visual(key), answer) => self.visual_drawn(key, answer),
            Msg::Reply(Tag::Secret(of), answer) => self.secret_given(&of, answer.map(|_| ())),
            Msg::Reply(Tag::Link(at), answer) => self.link_answered(at, answer),
            Msg::Reply(Tag::Plugins(project), answer) => self.have_plugins(&project, answer.unwrap_or_default()),
            Msg::Reply(Tag::SigningIn(project, name), answer) => self.signed_in(&project, name, answer),
            Msg::Reply(Tag::Rule(project), answer) => self.rules_changed(&project, answer),
            Msg::Reply(Tag::Branch(id, act), answer) => self.branch_answered(id, act, answer, cx),
            Msg::Reply(tag, Ok(value)) => self.replied(tag, value, cx),
            Msg::Reply(Tag::SubagentStopped(id), Err(_)) => self.bars.not_stopped(id),
            Msg::Reply(Tag::Models, Err(error)) => self.no_models = Some(error),
            Msg::Reply(Tag::Removed(id), Err(error)) => self.kept(id, error, cx),
            Msg::Reply(Tag::Slash(id, typed), Err(error)) => self.command_answered(&id, typed, Err(error), cx),
            Msg::Reply(Tag::Fact(fact, project), Err(_)) => self.have_fact(fact, &project, Value::Null, cx),
            // Without the list the menu only has nothing to offer.
            Msg::Reply(Tag::Commands(_) | Tag::Agents(_), Err(_)) => {}
            Msg::Reply(Tag::Mentionable(half, project), Err(_)) => self.have_mentionable(half, &project, Value::Null),
            // Without the list the menu only has no editors to offer.
            Msg::Reply(Tag::Editors, Err(_)) => {}
            Msg::Reply(tag, Err(error)) => {
                if tag == Tag::Changed {
                    self.out(Out::Call(Tag::Projects, "code:projects", None));
                }
                self.tell(error, cx);
            }
            Msg::Asked(id, ask) => self.asked(id, ask, cx),
            Msg::Search(s) => {
                if s.is_some() && self.search.is_none() {
                    self.show_sidebar(true);
                    cx.focus("search");
                }
                self.search = s;
            }
            Msg::Tab(event) => self.tab(event, cx),
            Msg::Walk(id) => {
                cx.focus(format!("tab-{id}"));
                self.tab(TabsEvent::Open(id), cx);
            }
            // One with nothing in it yet is already a new one.
            Msg::NewHere if self.session().is_some_and(|s| s.items.is_empty()) => {}
            Msg::NewHere | Msg::NewTab => match self.project.clone() {
                Some(project) => self.start_session(project, None, cx),
                None => self.out(Out::Call(Tag::Opened, "code:new-scratch", None)),
            },
            Msg::Over(row, true) => self.over = Some(row),
            Msg::Over(row, false) => {
                if self.over.as_ref() == Some(&row) {
                    self.over = None;
                }
            }
            Msg::Archived(project) => {
                if !self.unarchived.remove(&project) {
                    self.unarchived.insert(project);
                }
            }
            Msg::Project(id, what) => self.with_project(id, what),
            Msg::Delete(id) => self.ask_to_delete(&id),
            Msg::Sure(yes) => {
                self.question = None;
                if let Some(sure) = yes {
                    self.sure(sure, cx);
                }
            }
            Msg::InChats(what) => {
                self.update(Msg::Chat(chats::Act::Show(true)), cx);
                self.update(*what, cx);
            }
            Msg::CheckUpdates => {
                for setting in [Setting::Open(Some(Section::About)), Setting::Program(crate::about_settings::CHECK)] {
                    self.update(Msg::Chat(chats::Act::Setting(setting)), cx);
                }
            }
            Msg::Away => {
                self.life.window(false);
                cx.hide();
            }
            Msg::Come => cx.show(),
            Msg::Address(address) => {
                // One that comes while a question is in front is dropped, not kept for after it.
                self.address = (!self.asks()).then_some(address);
                cx.show();
                self.follow_address(cx);
            }
            Msg::Back => self.life.window(true),
            Msg::Keychain(now) => {
                // An answer that came first stands.
                if now != Unlocking::Waits || self.unlocking == Unlocking::Asked {
                    self.unlocking = now;
                }
                if now == Unlocking::Asked {
                    cx.after(KEYCHAIN_ASKS_AFTER, Msg::Keychain(Unlocking::Waits));
                }
            }
            Msg::Leave => cx.quit(),
            Msg::CloseWindow => match self.closing() {
                Some(stays) => self.update(stays, cx),
                None => cx.quit(),
            },
            Msg::Windows(_) | Msg::Zoom(_) | Msg::TryPage(_) => {}
            Msg::Troubleshoot(what) => self.out(Out::Call(Tag::Done, "app:troubleshoot", Some(json!({ "do": what })))),
            // The canvas comes in the preview's place, and one that was open under it is seen again.
            Msg::Chat(chats::Act::Canvas(what @ (Draw::Put { .. } | Draw::Toggle(_)))) if self.peeked.is_some() => {
                self.peeked = None;
                let open = self.chats.state.as_ref().and_then(|s| s.canvas.as_ref()).is_some_and(|c| c.open);
                if !(open && matches!(what, Draw::Toggle(_))) {
                    self.update(Msg::Chat(chats::Act::Canvas(what)), cx);
                }
            }
            Msg::Chat(act) => {
                let title = self.words.t("composer.attach.label");
                with_chats(self, |chats, out| chats.act(act, title, out, cx));
                self.hush_unseen(cx);
            }
            Msg::Draft(s) => {
                let before = self.draft().to_owned();
                self.unpick(cx);
                self.typed(s);
                self.slash_typed(&before);
                self.mention_changed();
            }
            Msg::Caret(at) => self.mention_at(at),
            Msg::Slash(by) if self.slash_open() => self.slash_moved(by, cx),
            Msg::Slash(by) => self.mention_moved(by, cx),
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
            Msg::Mention(name) => crate::attach::name(vec![name], cx),
            Msg::Remove(id) => self.take_away(&id),
            Msg::Send => self.send(false, cx),
            Msg::Later => self.send(true, cx),
            Msg::Variant(variant) => {
                if let Some(id) = &self.open {
                    self.set(
                        id,
                        SessionSettings {
                            variant: Some(variant.to_owned()),
                            ..Default::default()
                        },
                    );
                }
            }
            Msg::Agent(agent) => {
                if let Some(id) = &self.open {
                    let set = SessionSettings {
                        agent: Some(agent),
                        ..Default::default()
                    };
                    self.set(id, set);
                }
            }
            Msg::Stop => {
                if let Some(id) = self.open.clone() {
                    self.out(Out::Command(HostCommand::Stop { id }));
                }
            }
            Msg::Open(id) => self.show(id, cx),
            Msg::New(project) => self.start_session(project, None, cx),
            Msg::SideToAgent => self.side_to_agent(cx),
            Msg::Picked(p) => self.picked(p, cx),
            Msg::Lines(what) => self.with_lines(what, cx),
            Msg::Unpick(key) => self.unpick_in(&key, cx),
            Msg::OpenFolder => self.gather(crate::folders::Gather::Open(None), cx),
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
            Msg::Answer(ask, approval) => {
                // A second press, meant for the question before this one (`yesGuard` in web/src/lib/agent/question.ts).
                if approval != Approval::Deny && cx.now() - self.approval.1 < YES_AFTER {
                    self.approval.1 = cx.now();
                    return;
                }
                if let Some(id) = self.open.clone() {
                    self.out(Out::Command(HostCommand::Answer {
                        id,
                        ask,
                        approval,
                        whole: None,
                    }));
                }
            }
            Msg::ApprovePlan => match (self.open.clone(), self.context()) {
                (Some(id), Some(ctx)) if self.plan_waits() => self.out(Out::Command(HostCommand::ApprovePlan { id, ctx })),
                (Some(_), None) => self.tell(self.no_turn(), cx),
                _ => {}
            },
            Msg::Archive(id, archived) => self.archive(id, archived, cx),
            Msg::Toggle(id) => {
                let all = Rc::make_mut(&mut self.unfolded);
                if !all.remove(&id) {
                    all.insert(id);
                }
                if let Some(session) = self.session().cloned() {
                    self.draw_looked_at(&session, cx);
                }
            }
            Msg::Copy(words) => {
                cx.copy(words.clone());
                Rc::make_mut(&mut self.reading).copied = Some(words.clone());
                cx.after(1.5, Msg::CopiedAWhileAgo(words));
            }
            Msg::CopiedAWhileAgo(words) => {
                let reading = Rc::make_mut(&mut self.reading);
                reading.copied.take_if(|c| *c == words);
            }
            Msg::Sort(table, by) => {
                let sorted = &mut Rc::make_mut(&mut self.reading).sorted;
                match by {
                    Some(by) => sorted.insert(table, by),
                    None => sorted.remove(&table),
                };
            }
            Msg::Save(name, words) => {
                let ask = FileAsk {
                    title: name.clone(),
                    what: FileKind::Save(name),
                    endings: Vec::new(),
                    folder: None,
                };
                cx.ask_files(ask, move |paths| Msg::Write(paths.into_iter().next(), words));
            }
            Msg::Write(None, _) => {}
            Msg::Write(Some(path), words) => cx.spawn(move || Msg::Saved(std::fs::write(path, words).map_err(|e| e.to_string()))),
            Msg::Saved(done) => {
                if let Err(e) = done {
                    self.tell(e, cx);
                }
            }
            Msg::Reveal(path) => self.with_file("code:reveal", path),
            Msg::OpenFile(path) => self.with_file("code:open", Some(path)),
            Msg::Rewind(item, restore) => self.rewind(item, restore),
            Msg::Redo => {
                if let Some(id) = self.open.clone()
                    && let Some(cmd) = self.here(|id, project| HostCommand::Redo { id, project })
                {
                    self.out(Out::Order(Tag::Redone(id), cmd));
                }
            }
            Msg::Choose(answer) => self.choose(answer, cx),
            Msg::Sidebar(on) => self.show_sidebar(on),
            Msg::Panel(on) => {
                self.panel = on;
                self.panel_changed();
                self.open_shell();
                if !on {
                    cx.focus("message");
                }
            }
            Msg::Fits => {
                self.panel |= self.wide.get() == Some(true);
                self.panel_changed();
            }
            // They are this computer's own.
            Msg::Tabbed(tab) if self.away() && crate::elsewhere::only_here(tab) => {}
            Msg::Tabbed(tab) => {
                (self.panel, self.tab) = (true, tab);
                self.panel_changed();
                self.open_shell();
            }
            Msg::About(what) => self.about(what, cx),
            Msg::Linking(what) => self.linking(what),
            Msg::Secret(typed) => self.secret_typed(typed),
            Msg::GiveSecret => self.give_secret(),
            Msg::Visual(what) => self.visual(what),
            Msg::Peek(what) => self.peek(what, cx),
            Msg::Frame(what) => self.frame(what, cx),
            Msg::Pane(what) => self.pane(what),
            Msg::Branch(act) => self.branch(act),
            Msg::Auto(what) => self.auto(what, cx),
            Msg::Skill(what) => self.skill(what, cx),
            Msg::Subagents(on) => self.bars.open = on,
            Msg::StopSubagent(call) => self.stop_subagent(call),
            Msg::Shell(act) => self.shell(act, cx),
            Msg::Press(button) => self.press(button, cx.now()),
            Msg::Login(id, password, typed) => {
                // For the question that it was typed in, which may be gone by now.
                if let Some((front, Asked::SignIn(_, name, word), _)) = self.asked.front_mut()
                    && *front == id
                {
                    *(if password { word } else { name }) = typed;
                }
            }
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
            Msg::Link(url) if opens_outside(&url) => cx.open(url),
            Msg::Link(_) => {}
            Msg::Retry => self.out(Out::Retry),
            Msg::Quiet => self.said = None,
        }
        self.frame_all();
        self.illustrate(cx);
        self.draw_diagrams(cx);
        self.quiet_unseen_trial(cx);
        self.follow_wait(cx);
    }

    fn key(&self, key: &Key, mods: Mods) -> Option<Msg> {
        // The menu has the plus by itself. On many keyboards it is the equals sign with Shift, which not everyone holds.
        if matches!(key, Key::Char('=' | '+')) && mods.primary() && !mods.alt && !self.chats.setup.keys.listening() {
            return Some(Msg::Zoom(Zoom::In));
        }
        if self.chats.shown() {
            return self.chats.key(key, mods, self.sidebar_shown());
        }
        // Settings are open over Code too, and may be waiting for a new shortcut.
        if self.chats.setup.keys.listening() || matches!(key, Key::Char(',')) && mods.primary() {
            return self.chats.key(key, mods, self.sidebar_shown());
        }
        let action = match &self.chats.state {
            Some(_) => self.chats.shortcut(key, mods),
            // The user's own aren't known yet: the ones everybody starts with.
            None => fixed(key, mods),
        };
        let terminal = self.panel && self.tab == Panel::Terminal;
        match action {
            Some("terminal") => {
                return Some(if terminal {
                    Msg::Panel(false)
                } else {
                    Msg::Tabbed(Panel::Terminal)
                });
            }
            Some(action) => return self.does(action),
            None => {}
        }
        match key {
            // The menu always has this one.
            Key::Char('n') if mods.primary() && !mods.shift => Some(Msg::NewHere),
            Key::Escape if self.running() => Some(Msg::Stop),
            _ => None,
        }
    }

    fn view(&self, env: &Env) -> El<Msg> {
        // These pages have to be on screen to work, whatever else is.
        self.window(env).maybe(self.drawing_page()).maybe(self.python_page())
    }
}

/// The keys of `web/src/lib/shortcuts.ts`.
fn fixed(key: &Key, mods: Mods) -> Option<&'static str> {
    Some(match key {
        Key::Char('o') if mods.primary() => "newChat",
        Key::Char('k') if mods.primary() => "searchChats",
        Key::Char('t') if mods.primary() && !mods.shift => "newTab",
        Key::Char('w') if mods.primary() && !mods.shift => "closeTab",
        Key::Char('t') if mods.primary() && mods.shift => "reopenTab",
        Key::Tab if mods.ctrl => {
            if mods.shift {
                "previousTab"
            } else {
                "nextTab"
            }
        }
        Key::Char('`') if mods.ctrl => "terminal",
        Key::Char('b') if mods.primary() => "sidebar",
        _ => return None,
    })
}
