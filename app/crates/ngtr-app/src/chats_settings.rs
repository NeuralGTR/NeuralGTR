//! Settings: which section is open, what is being typed in it, and what each control tells the host. The host keeps every
//! setting (`chat-protocol/v1`); `chats_settings_view.rs` draws them.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use everglass::prelude::*;
use ngtr_chat::{AccountStatus, Added, COMMAND, ChatCommand, ChatState, Connecting, Engines, Extra, Kept, Key as Secret, VoiceChoices};
use serde_json::{Value, json};

use crate::account_settings::{Accounting, Accounts};
use crate::browser_settings::{WebSettings, Webbing};
use crate::chats::{Act, Asked};
use crate::code_settings::{Coding, CodingAsk, Codings, tell};
use crate::computers_settings::Computed;
use crate::connectors_settings::{Plug, Plugs};
use crate::control_settings::Controls;
use crate::desk::{Msg, Out, Tag};
use crate::joins::{Join, Joins};
use crate::knowledge_settings::{Books, Shelf};
use crate::models_settings::{Models, ModelsSetup, Part, Was, keeps};
use crate::shares_settings::Shares;
use crate::shortcuts_settings::{Keys, Recorder};
use crate::skills_settings::{Able, Skills, writer};
use crate::voice_settings::model_name;

/// The longest a reply can be set to.
const LONGEST: i64 = 8_192;
const PLACE: usize = 120;
const FACT: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Section {
    #[default]
    General,
    Appearance,
    Responses,
    Tools,
    Memory,
    Data,
    Models,
    Knowledge,
    Connectors,
    Voice,
    Skills,
    Code,
    Shortcuts,
    /// Only where the built-in browser opens websites.
    Browser,
    /// These four are the account's, and there once signed in.
    Profile,
    Security,
    Devices,
    Usage,
    About,
}

/// A text the user types, before it is saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Field {
    Place,
    Prompt,
    Length,
    /// A new memory, the one being changed, and what is looked for in them.
    Fact,
    Changed,
    Query,
    /// Of the search engine. The key is a secret: it goes to the host and is dropped here.
    Key,
    Address,
    /// The realtime model, and the one that writes down what is said.
    Realtime,
    Transcribe,
}

/// What the computer itself has of the app. The program answers these, not the host (`switches.rs` in ngtr-native), and only for a copy that
/// needs them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OnSystem {
    /// The app starts with it.
    Login,
    /// Its menu has the app, which opens its links.
    Menu,
    /// It lets the browser engine lock websites in.
    EngineLock,
    /// The same in a Flatpak, where the engine then runs outside of it.
    EngineOutside,
}

impl OnSystem {
    pub const ALL: [Self; 4] = [Self::Login, Self::Menu, Self::EngineLock, Self::EngineOutside];

    fn get(self) -> &'static str {
        ["login:get", "menu:get", "engine-lock:get", "engine-outside:get"][self as usize]
    }

    fn set(self) -> &'static str {
        ["login:set", "menu:set", "engine-lock:set", "engine-outside:set"][self as usize]
    }
}

/// What this computer lacks, so that the app can't do something, by its name in the answer to [`MISSING`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Missing {
    /// The libraries for web pages or for sound, on Linux.
    Sound,
    /// A program with a dictionary, on Linux.
    Spelling,
}

/// The program answers this too. There is nothing to say where it doesn't.
const MISSING: &str = "missing:get";

#[derive(Debug, Clone)]
pub enum Setting {
    /// None closes Settings.
    Open(Option<Section>),
    Set(&'static str, Value),
    Type(Field, Typed),
    /// Done typing: Enter, or the keyboard went on to something else.
    Keep(Field, Typed),
    ClearPlace,
    Tips(bool),
    Reset,
    Look(ChatCommand),
    /// The whole app in this theme while the pointer is on it.
    Try(Option<String>),
    /// The question before something is deleted.
    Sure(bool),
    DeleteAll,
    ForgetAll,
    Backup,
    /// Asks for a backup's file, and what was picked and read.
    Pick,
    Picked(Vec<PathBuf>),
    Read(Result<String, String>),
    Memories,
    Engine(Option<String>),
    KeepInAccount(bool),
    SaveEngine,
    Category(&'static str),
    /// The project a new memory is for.
    For(Option<String>),
    Remember,
    /// The memory being changed; None leaves it as it was.
    Change(Option<(String, String)>),
    Changed,
    Models(Models),
    Knowledge(Shelf),
    Connectors(Plug),
    Skills(Able),
    Code(Coding),
    Join(Join),
    Web(Webbing),
    Keys(Keys),
    Account(Accounting),
    /// How long the computer is kept awake: "off", "working" or "display".
    Awake(&'static str),
    System(OnSystem, bool),
    /// Whether this copy is counted.
    Counted(bool),
    /// Be asked again about what has this key.
    Forget(String),
    /// Asks the program around the window, about its updates.
    Program(&'static str),
}

/// Typed text; a key among them is never printed.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Typed(pub String);

impl std::fmt::Debug for Typed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Typed({} bytes)", self.0.len())
    }
}

#[derive(Default)]
pub(crate) struct Setup {
    pub open: Option<Section>,
    typed: HashMap<Field, Typed>,
    /// Changed here, and not yet said back by the host.
    set: HashMap<&'static str, Value>,
    pub trying: Option<String>,
    /// The system shows no page to run it in.
    pub no_python: bool,
    pub sure: bool,
    /// How the import went, or what couldn't be saved; whether it is bad news.
    pub said: Option<(bool, String)>,
    pub(crate) locating: crate::locating::Locating,
    pub added: Option<Added>,
    pub engines: Option<Engines>,
    pub engine: Option<String>,
    pub keep: bool,
    pub saving: bool,
    pub engine_trouble: Option<String>,
    pub category: Option<&'static str>,
    pub project: Option<String>,
    pub changing: Option<String>,
    pub models: ModelsSetup,
    pub books: Books,
    pub plugs: Plugs,
    pub skills: Skills,
    pub code: Codings,
    pub control: Controls,
    pub joins: Joins,
    pub web: WebSettings,
    pub voice: Option<VoiceChoices>,
    pub keys: Recorder,
    pub account: Accounts,
    /// None until the main process said so.
    pub awake: Option<String>,
    pub counted: Option<bool>,
    /// The last change to them wasn't saved.
    pub not_awake: bool,
    pub uncounted: bool,
    /// Whether the app starts with the computer; none where it can't, and whether that couldn't be changed.
    /// By [`OnSystem`]: how each is once the app said so, and whether the last change came to nothing.
    pub on_system: [(Option<bool>, bool); 4],
    pub missing: Vec<Missing>,
}

impl Setup {
    /// Whether the system still has to be told to let the browser's engine run, which opens websites.
    pub fn engine_waits(&self) -> bool {
        [OnSystem::EngineLock, OnSystem::EngineOutside]
            .iter()
            .any(|w| self.on_system[*w as usize].0 == Some(false))
    }

    /// Asks how that is. Where the system wants nothing, there is no answer.
    pub fn ask_engine(out: &dyn Fn(Out)) {
        for what in [OnSystem::EngineLock, OnSystem::EngineOutside] {
            call(Asked::System(what, None), what.get(), None, out);
        }
    }

    pub fn typed(&self, field: Field) -> Option<&str> {
        self.typed.get(&field).map(|t| t.0.as_str())
    }

    /// A setting as the user last left it, by its name in `ChatSettings`.
    pub fn value(&self, state: &ChatState, name: &str) -> Value {
        if let Some(v) = self.set.get(name) {
            return v.clone();
        }
        match name {
            "sendKey" => json!(state.settings.send_key),
            _ => state.settings.extra.get(name).cloned().unwrap_or_default(),
        }
    }

    pub fn on(&self, state: &ChatState, name: &str) -> bool {
        self.value(state, name).as_bool().unwrap_or_default()
    }

    /// The host said its settings: they count again.
    pub fn told(&mut self, state: &ChatState) {
        let same = |name: &str, v: &Value| match name {
            "sendKey" => json!(state.settings.send_key) == *v,
            _ => state.settings.extra.get(name).unwrap_or(&Value::Null) == v,
        };
        self.set.retain(|name, v| !same(name, v));
    }

    /// The engine chosen here, else the one in use; none is NeuralGTR's own search.
    pub fn choice(&self) -> Option<&str> {
        match &self.engine {
            Some(e) => Some(e.as_str()).filter(|e| !e.is_empty()),
            None => self.engines.as_ref()?.engine.as_ref().map(|e| e.kind.as_str()),
        }
    }

    /// Something about the engine would change with Save.
    pub fn engine_changed(&self, account: bool) -> bool {
        let used = self.engines.as_ref().and_then(|e| e.engine.as_ref());
        let place = if account && self.keep { Kept::Account } else { Kept::Device };
        let text = |f| self.typed(f).is_some_and(|t| !t.trim().is_empty());
        match self.choice() {
            None => used.is_some(),
            Some("searxng") => {
                let same =
                    used.is_some_and(|e| e.kind == "searxng" && e.place == place && Some(e.hint.as_str()) == self.typed(Field::Address));
                text(Field::Address) && !same
            }
            // A key kept on this computer can move to the account without being typed again.
            Some(kind) => text(Field::Key) || (place == Kept::Account && used.is_some_and(|e| e.kind == kind && e.place == Kept::Device)),
        }
    }

    pub fn replied(&mut self, asked: &Asked, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match (asked, reply) {
            (Asked::Set(name), Err(error)) => {
                self.set.remove(name);
                self.said = Some((true, error));
            }
            (Asked::Engines, reply) => {
                self.engines = reply.ok().and_then(|v| serde_json::from_value(v).ok());
                let used = self.engines.as_ref().and_then(|e| e.engine.clone());
                self.keep = used.as_ref().is_none_or(|e| e.place == Kept::Account);
                if let Some(e) = used.filter(|e| e.kind == "searxng" && e.place == Kept::Device) {
                    self.typed.insert(Field::Address, Typed(e.hint));
                }
            }
            (Asked::EngineSaved, Ok(_)) => {
                self.saving = false;
                self.engine = None;
                self.typed.remove(&Field::Key);
                ask(Asked::Engines, ChatCommand::SearchEngine, out);
            }
            (Asked::EngineSaved, Err(error)) => {
                self.saving = false;
                self.engine_trouble = Some(error);
            }
            (
                Asked::Providers
                | Asked::Tested
                | Asked::ProviderSaved
                | Asked::Extra(_)
                | Asked::SetupFile
                | Asked::Local(_)
                | Asked::LocalFound(_)
                | Asked::LocalFiles(_)
                | Asked::LocalLinked
                | Asked::LocalPart(_),
                reply,
            ) => self.models.replied(asked, reply, out, cx),
            (Asked::Keys(id), reply) => self.said = self.keys.replied(id, reply).map(|e| (true, e)),
            (Asked::Skills(ask), reply) => self.skills.replied(ask, reply, out, cx),
            (Asked::Account(asked), reply) => {
                let (gone, trouble) = self.account.replied(asked, reply, cx);
                if gone {
                    self.joins.close(out);
                    *self = Setup::default();
                }
                self.said = trouble.map(|e| (true, e));
            }
            (Asked::Awake(was), reply) => match answer(reply) {
                Ok(v) => self.awake = v["mode"].as_str().map(str::to_owned),
                Err(()) if was.is_some() => {
                    self.awake.clone_from(was);
                    self.not_awake = true;
                }
                Err(()) => {}
            },
            (Asked::Counting(was), reply) => match answer(reply) {
                Ok(v) => self.counted = v.as_bool(),
                Err(()) if was.is_some() => (self.counted, self.uncounted) = (*was, true),
                Err(()) => {}
            },
            (Asked::System(what, was), reply) => match answer(reply) {
                Ok(v) => self.on_system[*what as usize].0 = v.as_bool(),
                Err(()) if was.is_some() => self.on_system[*what as usize] = (*was, true),
                Err(()) => {}
            },
            (Asked::Missing, reply) => {
                self.missing = answer(reply).ok().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
            }
            (Asked::Coding(asked), reply) => self.said = self.code.replied(*asked, reply).map(|e| (true, e)),
            (Asked::Control(asked), reply) => self.control.replied(*asked, reply),
            (Asked::Web(asked), reply) => self.web.replied(*asked, reply, out),
            (Asked::Join(asked), reply) => self.joins.replied(asked, reply, out, cx),
            (Asked::SignedIn(name), reply) => {
                self.plugs.signed(name, reply);
                if self.open == Some(Section::Code) {
                    tell(CodingAsk::SignIns, ChatCommand::CodeMcp, out);
                }
            }
            (Asked::BaseMade, Ok(v)) => self.books.made(&v),
            (Asked::Voices, Ok(v)) => self.voice = serde_json::from_value(v).ok(),
            (Asked::Added, Ok(v)) => self.added = serde_json::from_value(v).ok(),
            (_, Err(error)) => self.said = Some((true, error)),
            _ => {}
        }
    }

    /// The memory being typed, one line of it.
    fn fact(&self, field: Field) -> Option<String> {
        let text = self.typed(field)?.split_whitespace().collect::<Vec<_>>().join(" ");
        Some(text).filter(|t| !t.is_empty())
    }

    fn set(&mut self, name: &'static str, value: Value, out: &dyn Fn(Out)) {
        self.said = None;
        self.set.insert(name, value.clone());
        let change = Extra::from_iter([(name.to_owned(), value)]);
        ask(Asked::Set(name), ChatCommand::Settings { change }, out);
    }

    /// The models' part, with the two settings it changes a piece of and a way to change one.
    fn of_models(&mut self, state: &ChatState, out: &dyn Fn(Out), f: impl FnOnce(&mut ModelsSetup, &Was, crate::models_settings::Set)) {
        let was = Was {
            options: self.value(state, "modelOptions"),
            limits: self.value(state, "spendLimits"),
            account: keeps(state),
            own: state
                .local
                .as_ref()
                .map_or((60, 32_000), |l| (l.custom_limits.name, l.custom_limits.system)),
        };
        let mut models = std::mem::take(&mut self.models);
        f(&mut models, &was, &mut |name, value| self.set(name, value, out));
        self.models = models;
    }

    /// What the first start shows of the host's own switches.
    pub fn load_switches(&self, out: &dyn Fn(Out)) {
        crate::joins::tell(crate::joins::JoinAsk::Anywhere, ChatCommand::Anywhere, out);
        call(Asked::Counting(None), "counting:get", None, out);
        WebSettings::load(out);
    }

    pub fn act(&mut self, setting: Setting, state: &ChatState, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let run = |command| ask(Asked::Done, command, out);
        match setting {
            Setting::Open(None) => {
                self.joins.close(out);
                *self = Setup::default();
            }
            Setting::Open(Some(section)) => {
                let was = self.open.replace(section);
                if was != Some(section) {
                    (self.sure, self.said, self.added, self.trying) = (false, None, None, None);
                    self.changing = None;
                    self.keys = Recorder::default();
                    self.account = Accounts::default();
                    self.plugs = Plugs::default();
                    self.skills = Skills::default();
                    self.code = Codings::default();
                    self.control = Controls::default();
                    Controls::load(section, out);
                    self.joins.close(out);
                    self.joins = Joins::default();
                    self.joins.load(section, out);
                }
                if was.is_none() || (section == Section::Browser && was != Some(section)) {
                    WebSettings::load(out);
                }
                if section == Section::Browser && was != Some(section) {
                    self.web.open(out);
                }
                if was.is_none() {
                    cx.focus("settings-section");
                }
                if was != Some(section) {
                    // On phones the pages stand in a row that scrolls.
                    cx.reveal_as("settings-section", everglass::Reveal::new().middle_across());
                }
                if state.account.status == AccountStatus::SignedIn && was != Some(section) {
                    Accounts::load(section, out);
                }
                if section == Section::General {
                    call(Asked::Awake(None), "keep-awake:get", None, out);
                    call(Asked::Missing, MISSING, None, out);
                    for what in OnSystem::ALL {
                        call(Asked::System(what, None), what.get(), None, out);
                    }
                }
                if section == Section::Data {
                    call(Asked::Counting(None), "counting:get", None, out);
                }
                if section == Section::Models {
                    self.models.load(out);
                }
                if section == Section::Connectors {
                    Plugs::load(out);
                }
                if section == Section::Voice {
                    ask(Asked::Voices, ChatCommand::VoiceChoices, out);
                }
                if section == Section::Skills {
                    Skills::load(out);
                }
                if section == Section::Code && was != Some(section) {
                    Codings::load(out);
                    // Whether servers may show pages of their own is among the connectors.
                    Plugs::load(out);
                }
                if section == Section::About && state.account.status == AccountStatus::SignedIn {
                    ask(Asked::Devices, ChatCommand::AccountDevices, out);
                }
                if section == Section::Tools {
                    ask(Asked::Engines, ChatCommand::SearchEngine, out);
                    crate::screen_setup::Screen::load(out);
                }
            }
            Setting::Set(name, value) => self.set(name, value, out),
            Setting::Type(field, Typed(mut text)) => {
                let most = match field {
                    Field::Fact | Field::Changed => FACT,
                    _ => usize::MAX,
                };
                if let Some((end, _)) = text.char_indices().nth(most) {
                    text.truncate(end);
                }
                let model = match field {
                    Field::Realtime => Some("realtimeModel"),
                    Field::Transcribe => Some("realtimeTranscribeModel"),
                    _ => None,
                };
                if let Some(name) = model {
                    text = model_name(&text);
                    self.set(name, json!(text), out);
                }
                if field == Field::Prompt {
                    self.set("systemPrompt", json!(text), out);
                }
                self.engine_trouble = None;
                self.typed.insert(field, Typed(text));
            }
            Setting::Keep(Field::Place, Typed(place)) => {
                let place: String = place.trim().chars().take(PLACE).collect();
                self.set("location", json!(place), out);
            }
            Setting::Keep(Field::Length, Typed(length)) => {
                if let Ok(n) = length.trim().parse::<f64>() {
                    self.set("maxTokens", json!((n.round() as i64).clamp(1, LONGEST)), out);
                }
            }
            Setting::Keep(..) => {}
            // Turned on, they all come again.
            Setting::Tips(on) => {
                self.set("tips", json!(on), out);
                if on {
                    self.set("tipsSeen", json!([]), out);
                }
            }
            Setting::ClearPlace => {
                self.set("location", json!(""), out);
            }
            Setting::Reset => {
                self.set.clear();
                self.typed.clear();
                run(ChatCommand::SettingsReset);
            }
            Setting::Look(command) => {
                self.trying = None;
                run(command);
            }
            Setting::Try(theme) => self.trying = theme,
            Setting::Sure(on) => self.sure = on,
            Setting::DeleteAll => {
                run(ChatCommand::DeleteAll);
                *self = Setup::default();
            }
            Setting::ForgetAll => {
                self.sure = false;
                run(ChatCommand::MemoryClear);
            }
            Setting::Backup => ask(Asked::Export, ChatCommand::Backup, out),
            Setting::Memories => {
                let text = serde_json::to_string_pretty(&*state.memories).unwrap_or_default();
                save("neuralgtr-memories.json", text, cx);
            }
            Setting::Pick => {
                let ask = FileAsk {
                    title: String::new(),
                    what: FileKind::One,
                    endings: vec!["json".to_owned()],
                    folder: None,
                };
                cx.ask_files(ask, |paths| Msg::Chat(Act::Setting(Setting::Picked(paths))));
            }
            Setting::Picked(paths) => {
                (self.said, self.added) = (None, None);
                if let Some(path) = paths.into_iter().next() {
                    let read = move || std::fs::read_to_string(path).map_err(|e| e.to_string());
                    cx.spawn(move || Msg::Chat(Act::Setting(Setting::Read(read()))));
                }
            }
            Setting::Read(Ok(text)) => ask(Asked::Added, ChatCommand::BackupAdd { text }, out),
            Setting::Read(Err(error)) => self.said = Some((true, error)),
            Setting::Engine(kind) => {
                self.engine_trouble = None;
                self.typed.remove(&Field::Key);
                self.engine = Some(kind.unwrap_or_default());
            }
            Setting::KeepInAccount(on) => self.keep = on,
            Setting::SaveEngine => {
                let kind = self.choice().map(str::to_owned);
                let text = |f: Field| self.typed(f).map(|t| t.trim().to_owned()).filter(|t| !t.is_empty());
                let command = ChatCommand::SearchEngineSet {
                    url: text(Field::Address).filter(|_| kind.as_deref() == Some("searxng")),
                    key: text(Field::Key).filter(|_| kind.as_deref() != Some("searxng")).map(Secret),
                    kind,
                    account: self.keep,
                };
                (self.saving, self.engine_trouble) = (true, None);
                ask(Asked::EngineSaved, command, out);
            }
            Setting::Models(Models::Preset(what)) => {
                let known = state.settings.presets.as_deref().unwrap_or_default();
                self.models.presets.act(what, known, out, cx);
            }
            Setting::Models(what) => {
                if let Models::Part(part) = &what {
                    if *part == Part::Shared {
                        Shares::load(out);
                    }
                    if *part == Part::Computers {
                        Computed::load(out);
                    }
                }
                self.of_models(state, out, |models, was, set| models.act(what, was, out, cx, set));
            }
            Setting::Knowledge(what) => self.books.act(what, &state.knowledge, out, cx),
            Setting::Connectors(what) => {
                let working = matches!(state.connectors.state, Connecting::Working { .. });
                self.plugs.act(what, &state.connector_directory, working, out, cx);
            }
            Setting::Skills(what) => self.skills.act(what, writer(state), out, cx),
            Setting::Code(what) => {
                self.said = None;
                self.code.act(what, &state.code.settings, out, cx);
            }
            Setting::Web(what) => self.web.act(what, out),
            Setting::Join(what) => self.joins.act(what, state, out, cx),
            Setting::Keys(what) => {
                self.said = None;
                self.keys.act(what, out, cx);
            }
            Setting::Account(what) => {
                self.said = None;
                self.account.act(what, out, cx);
            }
            Setting::Awake(mode) => {
                self.not_awake = false;
                let was = self.awake.replace(mode.to_owned());
                call(Asked::Awake(was), "keep-awake:set", Some(json!({ "mode": mode })), out);
            }
            Setting::Counted(on) => {
                self.uncounted = false;
                let was = self.counted.replace(on);
                call(Asked::Counting(was), "counting:set", Some(json!({ "on": on })), out);
            }
            Setting::System(what, on) => {
                let was = std::mem::replace(&mut self.on_system[what as usize], (Some(on), false)).0;
                call(Asked::System(what, was), what.set(), Some(json!({ "on": on })), out);
            }
            Setting::Forget(key) => self.control.forget(&key, out),
            Setting::Program(call) => crate::about_settings::program(call, out),
            Setting::Category(id) => self.category = Some(id),
            Setting::For(project) => self.project = project,
            Setting::Remember => {
                if let Some(text) = self.fact(Field::Fact) {
                    self.typed.remove(&Field::Fact);
                    let (category, project) = (self.category.unwrap_or("other").to_owned(), self.project.clone());
                    run(ChatCommand::MemoryAdd {
                        text,
                        category: Some(category),
                        project,
                    });
                }
            }
            Setting::Change(memory) => {
                self.changing = memory.as_ref().map(|m| m.0.clone());
                if let Some((_, text)) = memory {
                    self.typed.insert(Field::Changed, Typed(text));
                    cx.focus("change-memory");
                }
            }
            Setting::Changed => {
                if let (Some(text), Some(id)) = (self.fact(Field::Changed), self.changing.take()) {
                    run(ChatCommand::MemoryChange {
                        id,
                        text: Some(text),
                        category: None,
                        pinned: None,
                        project: None,
                    });
                }
            }
        }
    }
}

pub(crate) fn ask(asked: Asked, command: ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
}

/// One of the main process's own calls.
fn call(asked: Asked, channel: &'static str, arg: Option<Value>, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), channel, arg));
}

/// What such a call came to: `{ ok, value }`, or a refusal, which may be how it is said that there is none here.
fn answer(reply: Result<Value, String>) -> Result<Value, ()> {
    let reply = reply.map_err(|_| ())?;
    if reply["ok"] == true { Ok(reply["value"].clone()) } else { Err(()) }
}

/// Asks where a file goes, and writes it there.
pub(crate) fn save(name: &str, text: String, cx: &mut Cx<Msg>) {
    cx.ask_files(saving(name), move |paths| Msg::Chat(Act::Save(paths, text)));
}

/// The system's dialog for where a file of this name goes.
pub(crate) fn saving(name: &str) -> FileAsk {
    let ending = Path::new(name).extension().map(|e| e.to_string_lossy().into_owned());
    FileAsk {
        title: String::new(),
        what: FileKind::Save(name.to_owned()),
        endings: ending.into_iter().collect(),
        folder: None,
    }
}
