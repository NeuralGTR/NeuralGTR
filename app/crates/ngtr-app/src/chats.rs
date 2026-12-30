//! Chats (docs/product/desktop-core.md#chats-settings-and-accounts): what the window knows of them and what changes it. The host
//! keeps the chats (`chat-protocol/v1`, `ngtr-chat`); here is only what belongs to a window: drafts, what is unfolded, menus.
//! `chats_view.rs` draws it.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};

use everglass::prelude::*;
use ngtr_chat::{
    COMMAND, ChatCommand, ChatEvent, ChatHit, ChatState, EVENT, Export, Extra, MadeFile, Message, Place, RESET, STATE, Sent, Tip,
};
use ngtr_protocol::Attachment;
use ngtr_text::markdown::Block;
use serde_json::{Value, json};

use crate::about_settings::{AboutApp, UPDATES};
use crate::attach::{Come, Handed, Lots, Seen, Writing, picture, small};
use crate::canvas::{Draw, Drawing};
use crate::chats_account::{SignIn, Signing};
use crate::chats_settings::{Setting, Setup, save, saving};
use crate::desk::{Msg, Out, Tag};
use crate::first::First;
use crate::handover::{self, Hand, Handing};
use crate::local_offer::{OfferAsk, Offered, Offers};
use crate::made_video::{self, Heard, Video};
use crate::projects::{self, Projects};
use crate::schedules::{Plan, Planning};
use crate::share::{self, Share, Sharing};
use crate::shortcuts_settings::{self, Recorder};
use crate::slash::{Command, Move, matching, typed};
use crate::style;

/// What the user does here, and what came of it.
#[derive(Debug, Clone)]
pub enum Act {
    /// Between chats and Code.
    Show(bool),
    Do(ChatCommand),
    /// More is to be said of the reply that hasn't started.
    Waited,
    Draft(String),
    Send,
    /// One of the start page's.
    Suggest(String),
    Attach,
    Handed(Vec<Handed>),
    Remove(String),
    /// Names a picture in the message.
    Mention(String),
    Held(bool),
    /// Turns "webSearch", "research" or "think" on or off.
    Tool(&'static str),
    /// A waiting message back into the box.
    Unqueue(String),
    Fold(String),
    /// The pointer is on this row or message, or left it.
    Over(String, bool),
    /// The second page of a chat's menu, and the second press of Delete.
    Picking(bool),
    Sure(bool),
    /// A new name being typed for a chat, or a new text for a message. None ends it without a change.
    Naming(Option<(String, String)>),
    Named,
    Editing(Option<(String, String)>),
    Edited,
    Copy(String, String),
    Copied,
    Where(String),
    /// Asks the system where the user is, and what it said.
    Locate(crate::locating::For),
    Located(crate::locating::For, Located),
    /// The place is typed instead.
    TypePlace,
    /// The message that waits for the place goes out.
    Placed(Option<Place>),
    Drawn(String, Option<Image>),
    /// A picture the model made can be shown, or can't be read.
    Painted(String, Option<Image>),
    /// Something of the page that plays a video.
    Played(String, WebEvent),
    /// Asks where to save what the model made, and the place the user picked for it.
    Download(String, String),
    DownloadTo(String, Vec<PathBuf>),
    /// What is looked for in the chats; None closes the search.
    Find(Option<String>),
    /// In the menu of skills over the message field.
    Slash(Move),
    /// The dialog with the knowledge bases of the chat, and one of them pressed.
    Bases(bool),
    Base(String),
    /// What Code should do, in **Continue in Code**, and starting it there.
    Goal(String),
    HandOff,
    /// What is typed in the panel with a side question, and asking it.
    Beside(String),
    AskBeside,
    /// Which rows of the chat can be seen, and going to its end.
    Seen(std::ops::Range<usize>),
    ToEnd,
    /// A chat is held over this place, or no longer is; or it was let go there.
    Carry(Option<Onto>),
    Dropped(String, Onto),
    /// Up or down in what was found, or onto one.
    Along(isize),
    Point(usize),
    /// Words the model menu is narrowed to, and the use it is ranked for.
    Filter(String),
    Rank(Option<&'static str>),
    /// A model for this computer, from the model menu.
    Offer(Offered),
    Setting(Setting),
    SignIn(SignIn),
    /// On a project's page or in its dialog, and in the dialog that shares.
    Project(projects::Do),
    Share(Share),
    /// In the dialog of scheduled chats, and in the canvas.
    Plan(Plan),
    Canvas(Draw),
    /// The menu beside the message field opened.
    Attaches,
    /// The first start, and the tips.
    First(First),
    Handover(Hand),
    /// What's new was read.
    NewsSeen,
    /// The user picked where a chat's file goes.
    Save(Vec<PathBuf>, String),
}

/// Where a chat can be let go in the sidebar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Onto {
    /// Between the places: nothing happens.
    List,
    Project(String),
    NewProject,
    Pinned,
    Chats,
}

/// Which question an answer is to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asked {
    /// For the model menu's models that can be got.
    Offer(OfferAsk),
    State,
    Done,
    /// That the first start's question is answered.
    Welcomed,
    /// The message of this chat, kept until the host has it.
    Sent(String),
    Read(String),
    Export,
    /// What the model made, by its id.
    Made(String),
    /// The skills the menu over the message field offers.
    Offers,
    /// The session **Continue in Code** makes.
    HandedOff,
    /// These words.
    Found(String),
    /// A setting that was changed, by its name.
    Set(&'static str),
    /// The town where the user is.
    Town(crate::locating::For),
    /// The search engines there are.
    Engines,
    EngineSaved,
    /// The connections there are, how a test of one went, and one saved or removed.
    Providers,
    Tested,
    /// The tip that is due.
    Tip,
    ProviderSaved,
    /// What is wrong with these raw request fields.
    Extra(String),
    SetupFile,
    /// Something of this name about the models on this computer.
    Local(String),
    /// The model of this id was to stop, from the header.
    Stopped(String),
    /// Hugging Face's models, by which try; the sizes of this repository; a link's file.
    LocalFound(u32),
    LocalFiles(String),
    LocalLinked,
    LocalPart(crate::local_models::Ask),
    /// Chats from a backup.
    Added,
    /// Bringing over what the Electron app has.
    Handover,
    /// What's new since the version before.
    News,
    /// A knowledge base was made, with the id it has.
    BaseMade,
    /// The built-in browser's settings.
    Web(crate::browser_settings::WebAsk),
    /// A sign-in to this connector, or out of it.
    SignedIn(String),
    Skills(crate::skills_settings::SkillsAsk),
    Control(crate::control_settings::ControlAsk),
    Coding(crate::code_settings::CodingAsk),
    Join(crate::joins::JoinAsk),
    /// What Settings, Voice offers.
    Voices,
    /// Giving this action other keys; empty is all of them.
    Keys(String),
    /// Where the account is signed in.
    Devices,
    /// The account's sections in Settings.
    Account(crate::account_settings::AccountAsk),
    /// How long the computer is kept awake, and whether this copy is counted; with what it was, when it was changed.
    Awake(Option<String>),
    Counting(Option<bool>),
    /// Whether the computer has this of the app; with what it was, when it was changed.
    System(crate::chats_settings::OnSystem, Option<bool>),
    /// What the computer lacks.
    Missing,
    /// The start of a sign-in, its end, or the page again.
    SignIn,
    Project(projects::Ask),
    /// About what is shared, by which opening of its dialog.
    Share(u32, share::Ask),
    /// A change to a scheduled chat, by which opening of their dialog, and whether it was a new one.
    Planned(u32, bool),
    /// An edit of this chat's canvas.
    Drawn(String),
}

/// How many pixels a made picture has on its longer side: the width of the chat on a sharp screen.
const MADE: u32 = 1536;

/// The timer of the open chat's [`Waiting`](crate::waiting::Waiting).
const WAITING: &str = "waiting for a chat's reply";

/// A message on its way.
#[derive(Clone, Default)]
pub(crate) struct Written {
    pub text: String,
    pub files: Vec<Attachment>,
    /// See [`Writing::gone`].
    gone: Vec<Attachment>,
}

impl Written {
    fn writing(&mut self) -> Writing<'_> {
        Writing {
            text: &mut self.text,
            files: &mut self.files,
            gone: &mut self.gone,
        }
    }
}

/// A picture or video the model made, which the host keeps.
#[derive(Clone, Default)]
pub(crate) enum Made {
    #[default]
    Asked,
    /// It isn't on this computer.
    Elsewhere,
    /// With what to call its file, and a picture once it is read.
    Here(String, Option<Image>),
    Plays(String, Video),
}

/// The search over the chats.
#[derive(Clone, Default)]
pub(crate) struct Find {
    pub words: String,
    pub hits: Vec<ChatHit>,
    /// The host has answered for some words.
    pub said: bool,
    pub at: usize,
}

/// A reply as blocks, with the length of the text they are from and whether more of it comes.
type Parsed = (usize, bool, Rc<Vec<Block>>);

#[derive(Default)]
pub(crate) struct Chats {
    pub screen: crate::screen_setup::Screen,
    /// Of this window, in Code too.
    pub dictation: crate::dictation::Dictation,
    pub aloud: crate::aloud::Aloud,
    /// The window's.
    pub shower: crate::pages::Shower,
    pub talk: crate::voice_mode::Talk,
    /// The reply of the open chat that hasn't started.
    pub waiting: crate::waiting::Waiting,
    /// None until the host has said it.
    pub state: Option<ChatState>,
    /// The host has none: there is only Code.
    pub none: bool,
    /// What came while the state was on its way.
    early: Vec<ChatEvent>,
    /// Code is shown.
    pub code: bool,
    pub drafts: HashMap<String, Written>,
    /// Sent, and not taken by the host yet; or waiting for the user to say where they are.
    pub going: HashMap<String, Written>,
    /// The chat whose message waits for a place.
    pub asks_place: Option<String>,
    pub place: String,
    /// The card has its field, and how the search for the place goes.
    pub(crate) types_place: bool,
    pub(crate) locating: crate::locating::Locating,
    /// Files being read, for the chats they were given to.
    pub(crate) lots: Lots<String>,
    pub held: bool,
    pub trouble: Option<String>,
    /// Opened rows and projects; the ones the window opened by itself too.
    pub unfolded: Rc<HashSet<String>>,
    pub over: Option<String>,
    pub picking: bool,
    pub sure: bool,
    pub naming: Option<(String, String)>,
    pub editing: Rc<Option<(String, String)>>,
    pub copied: Option<String>,
    pub find: Option<Find>,
    pub filter: String,
    pub(crate) gets: Offers,
    pub rank: Option<&'static str>,
    pub blocks: Rc<HashMap<String, Parsed>>,
    pub small: Rc<HashMap<String, Option<Image>>>,
    pub made: Rc<HashMap<String, Made>>,
    pub setup: Setup,
    pub about: AboutApp,
    pub projects: Projects,
    pub sharing: Option<Sharing>,
    /// How many times the dialog that shares was opened.
    pub shared: u32,
    /// The dialog of scheduled chats, while it is open, and how many times it was opened.
    pub planning: Option<Planning>,
    pub planned: u32,
    pub drawing: Drawing,
    /// The menu of skills: what it offers, the row it is at, and the draft it was closed over.
    pub offers: Vec<Command>,
    pub offer: usize,
    pub closed: Option<String>,
    /// The dialog that picks the chat's knowledge.
    pub bases: bool,
    /// The goal in **Continue in Code**, and the request it is of.
    pub goal: Option<(String, String)>,
    /// The side question being typed, and the answer to the one before.
    pub beside: (String, Rc<Vec<Block>>),
    /// The end of the chat is out of sight.
    pub above: bool,
    /// The rows in sight.
    pub seen: std::ops::Range<usize>,
    /// What a chat is held over.
    pub carried: Option<Onto>,
    /// The dialog that signs in, while it is open.
    pub signing: Option<Signing>,
    pub handing: Handing,
    pub news: Option<crate::whats_new::News>,
    /// The first start's question was answered here, and the host still has it open.
    pub(crate) welcomed: bool,
    /// The tip on screen, and whether the sidebar is there and the window is a phone's, which decide what one can be about.
    pub tip: Option<Tip>,
    pub side: bool,
    pub phone: bool,
    /// The picture of whoever is signed in, and whose it is.
    pub face: Option<(String, Image)>,
}

pub(crate) fn now() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0))
}

/// A file of a message, as the window draws files.
pub(crate) fn handed(paths: Vec<PathBuf>) -> Vec<Handed> {
    paths.into_iter().map(Handed::File).collect()
}

pub(crate) fn file(a: &ngtr_chat::Attachment) -> Option<Attachment> {
    let mut v = serde_json::to_value(a).ok()?;
    v["text"] = json!("");
    serde_json::from_value(v).ok()
}

impl Chats {
    /// None yet, for a window whose pages are shown there.
    pub fn shown_by(shower: crate::pages::Shower) -> Chats {
        Chats {
            shower,
            ..Chats::default()
        }
    }

    /// Whether nothing is lost when another chat is shown: a private one ends then, and so does changing a message.
    pub fn may_leave(&self) -> bool {
        let private = |s: &ChatState| s.open.as_ref().and_then(|id| s.chats.get(id)).is_some_and(|c| c.private);
        self.editing.is_none() && !self.state.as_ref().is_some_and(private)
    }

    pub fn has(&self, id: &str) -> bool {
        self.state.as_ref().is_some_and(|s| s.chats.contains_key(id))
    }

    /// Chats are there to show, and shown.
    pub fn shown(&self) -> bool {
        self.state.is_some() && !self.code
    }

    /// The look the user chose, or the one the pointer is on in Settings.
    pub fn theme(&self, dark: bool) -> Theme {
        let Some(state) = &self.state else {
            return style::theme(dark, None);
        };
        let chosen = self.setup.trying.as_ref().or(state.look.look.as_ref());
        let own = chosen.and_then(|id| state.themes.iter().find(|p| p.id == *id));
        let dark = match (own, state.look.theme.as_str()) {
            (Some(p), _) => p.base == "dark",
            (None, "light") => false,
            (None, "dark") => true,
            _ => dark,
        };
        style::theme(dark, own)
    }

    /// The connection is there (again).
    pub fn ask(&mut self, out: &dyn Fn(Out)) {
        self.early.clear();
        out(Out::Call(Tag::Chat(Asked::State), STATE, None));
        out(Out::Call(Tag::Chat(Asked::Handover), handover::STATE, None));
    }

    /// Where the drafts of the open chat are; a chat that isn't there yet has its own place.
    pub fn here(&self) -> String {
        self.state.as_ref().and_then(|s| s.open.clone()).unwrap_or_default()
    }

    /// The message field of the open chat.
    pub fn field(&self) -> crate::dictation::Field {
        crate::dictation::Field::Chat(self.here())
    }

    pub fn draft(&self) -> Option<&Written> {
        self.drafts.get(&self.here())
    }

    pub fn can_send(&self) -> bool {
        let written = self.draft().is_some_and(|d| !d.text.trim().is_empty() || !d.files.is_empty());
        // With only the user's own providers connected no model is chosen for them: they pick one first.
        let model = self
            .state
            .as_ref()
            .is_some_and(|s| !s.models.is_empty() && !s.settings.model.is_empty());
        written && model && !self.dictation.holds(&self.field()) && self.reading() == 0 && !self.going.contains_key(&self.here())
    }

    /// Whether the chosen model can be given pictures: it sees, or one that sees describes them to it.
    pub(crate) fn sees(&self) -> bool {
        let models = self
            .state
            .iter()
            .flat_map(|s| s.models.iter().map(move |m| (m, m.id == s.settings.model)));
        models.into_iter().any(|(m, chosen)| m.vision && (chosen || m.provider.is_none()))
    }

    /// Whether the chosen model watches videos.
    pub(crate) fn watches(&self) -> bool {
        let state = self.state.as_ref();
        state.is_some_and(|s| s.models.iter().any(|m| m.video && m.id == s.settings.model))
    }

    /// The minutes of the user's day, and the start of today, both by the user's clock.
    pub fn day(&self) -> (i64, i64) {
        const DAY: i64 = 86_400_000;
        let zone = self.state.as_ref().map_or(0, |s| s.zone) * 60_000;
        let into = (now() + zone).rem_euclid(DAY);
        (into / 60_000, now() - into)
    }

    /// The year, month and day it is, by the user's clock.
    pub fn today(&self) -> (i64, i64, i64) {
        let zone = self.state.as_ref().map_or(0, |s| s.zone) * 60_000;
        crate::words::day_of(now() + zone)
    }

    /// What the user's keyboard shortcuts say these keys do, by its id in `web/src/lib/shortcuts.ts`.
    pub fn shortcut(&self, key: &Key, mods: Mods) -> Option<&str> {
        shortcuts_settings::action(&self.state.as_ref()?.shortcuts, key, mods)
    }

    /// The keys that do something here: the user's shortcuts, and the ones the desktop app's menu always has. What each does is
    /// [`Chats::does`], as in the menu.
    pub fn key(&self, key: &Key, mods: Mods, sidebar: bool) -> Option<Msg> {
        let state = self.state.as_ref()?;
        if self.setup.keys.listening() {
            return Recorder::pressed(key, mods);
        }
        if let Some(does) = self.shortcut(key, mods).and_then(|action| self.does(action, sidebar)) {
            return Some(does);
        }
        match key {
            // Before a reply is stopped with it.
            Key::Escape if self.tip().is_some() => Some(Msg::Chat(Act::First(First::Seen))),
            Key::Char('n') if mods.primary() && !mods.shift => self.does("newChat", sidebar),
            Key::Char(',') if mods.primary() => self.does("settings", sidebar),
            Key::Escape if state.busy() => Some(Msg::Chat(Act::Do(ChatCommand::Stop { chat: None }))),
            _ => None,
        }
    }

    /// Of the host's notices, the ones about chats.
    pub fn told(&mut self, channel: &str, data: Value, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match channel {
            UPDATES => self.about.told(data),
            handover::STATE => self.handing.told(data),
            _ if channel.starts_with("phone:") || channel.starts_with("plan:") => {
                self.setup.joins.told(channel, &data, self.setup.open, out)
            }
            RESET => {
                self.state = None;
                // Only the new state says whether the answer was kept.
                self.welcomed = false;
                self.ask(out);
            }
            EVENT => {
                let read = serde_json::from_value::<ChatEvent>(data);
                match (&mut self.state, read) {
                    (Some(state), Ok(event)) => {
                        state.apply(event);
                        self.setup.told(state);
                        self.changed(out, cx);
                    }
                    (None, Ok(event)) => self.early.push(event),
                    // One that can't be read would leave the state wrong without a word: the whole of it again.
                    (_, Err(_)) => self.ask(out),
                }
            }
            _ => {}
        }
    }

    pub fn replied(&mut self, asked: Asked, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) -> Option<String> {
        let of_settings = matches!(
            asked,
            Asked::Set(_)
                | Asked::Engines
                | Asked::EngineSaved
                | Asked::Providers
                | Asked::Tested
                | Asked::ProviderSaved
                | Asked::Extra(_)
                | Asked::SetupFile
                | Asked::Local(_)
                | Asked::LocalFound(_)
                | Asked::LocalFiles(_)
                | Asked::LocalLinked
                | Asked::LocalPart(_)
                | Asked::Added
                | Asked::BaseMade
                | Asked::SignedIn(_)
                | Asked::Skills(_)
                | Asked::Coding(_)
                | Asked::Control(_)
                | Asked::Join(_)
                | Asked::Web(_)
                | Asked::Voices
                | Asked::Keys(_)
                | Asked::Account(_)
                | Asked::Awake(_)
                | Asked::Counting(_)
                | Asked::System(..)
                | Asked::Missing
        );
        // What went wrong is said where the user is.
        if of_settings || (self.setup.open.is_some() && reply.is_err() && matches!(asked, Asked::Done | Asked::Export)) {
            self.setup.replied(&asked, reply, out, cx);
            return None;
        }
        if asked == Asked::Handover {
            self.handing.replied(reply);
            return None;
        }
        if asked == Asked::News {
            self.have_news(reply);
            return None;
        }
        if let Asked::Town(what) = asked {
            self.town(what, reply, out, cx);
            return None;
        }
        if asked == Asked::SignIn {
            self.signing_answered(reply.err());
            return None;
        }
        let (asked, reply) = match asked {
            Asked::Project(ask) => return self.projects.replied(ask, reply, out),
            Asked::Offer(ask) => {
                self.gets.replied(&ask, reply);
                return None;
            }
            Asked::Share(at, ask) => {
                self.share_answered(at, &ask, reply, out);
                return None;
            }
            Asked::Planned(at, saved) => {
                self.plan_answered(at, saved, reply);
                return None;
            }
            Asked::Drawn(chat) => {
                self.canvas_answered(&chat, reply);
                return None;
            }
            asked => (asked, reply),
        };
        let value = match (reply, &asked) {
            (Ok(value), _) => value,
            (Err(_), Asked::State) => {
                self.none = true;
                return None;
            }
            // About shows them when it can, as the website does.
            (Err(_), Asked::Devices) => return None,
            (Err(error), Asked::Welcomed) => {
                self.welcomed = false;
                return Some(error);
            }
            (Err(error), Asked::Sent(chat)) => {
                self.back(chat);
                self.trouble = Some(error);
                return None;
            }
            (Err(error), Asked::Read(_)) => {
                self.have_read(Err(error), out, cx);
                return None;
            }
            (Err(error), _) => return Some(error),
        };
        match asked {
            Asked::State => match serde_json::from_value::<ChatState>(value) {
                Ok(mut state) => {
                    for event in std::mem::take(&mut self.early) {
                        state.apply(event);
                    }
                    self.state = Some(state);
                    self.changed(out, cx);
                }
                Err(error) => return Some(error.to_string()),
            },
            Asked::Sent(chat) => {
                let sent = serde_json::from_value::<Sent>(value).ok();
                match sent {
                    Some(s) if s.ask.as_deref() == Some("place") => {
                        self.asks_place = Some(chat);
                        self.place.clear();
                        self.types_place = false;
                        self.locate_no_more(crate::locating::For::Message, cx);
                    }
                    Some(s) if s.sent => {
                        self.going.remove(&chat);
                        cx.reveal("end");
                    }
                    _ => self.back(&chat),
                }
            }
            Asked::Devices => self.about.devices = serde_json::from_value(value).unwrap_or_default(),
            Asked::Read(_) => self.have_read(Ok(value), out, cx),
            Asked::Export => {
                if let Ok(Some(export)) = serde_json::from_value::<Option<Export>>(value) {
                    save(&export.name, export.text, cx);
                }
            }
            Asked::Made(id) => {
                let made = match serde_json::from_value::<Option<MadeFile>>(value) {
                    Ok(Some(file)) => {
                        if let Some(video) = file.data.as_deref().and_then(|url| Video::of(url, &self.shower)) {
                            Made::Plays(file.name, video)
                        } else {
                            if let Some(data) = file.data.filter(|d| !d.starts_with("data:video/")) {
                                let id = id.clone();
                                cx.spawn(move || Msg::Chat(Act::Painted(id, picture(&data, MADE))));
                            }
                            Made::Here(file.name, None)
                        }
                    }
                    _ => Made::Elsewhere,
                };
                Rc::make_mut(&mut self.made).insert(id, made);
            }
            Asked::Tip => self.tip = serde_json::from_value(value).unwrap_or_default(),
            Asked::Offers => self.offers = serde_json::from_value(value).unwrap_or_default(),
            Asked::Found(words) => {
                // An answer to what was typed before is late.
                if let Some(find) = self.find.as_mut().filter(|f| f.words == words) {
                    find.hits = serde_json::from_value(value).unwrap_or_default();
                    find.said = true;
                    find.at = 0;
                }
            }
            _ => {}
        }
        None
    }

    /// How many files are on their way into the open chat's message.
    pub(crate) fn reading(&self) -> usize {
        self.lots.reading(&self.here())
    }

    /// How a message box on the page that is shown is seen.
    pub(crate) fn seen(&self, shown: bool) -> Seen {
        match (shown, self.beneath()) {
            (false, _) => Seen::No,
            (true, true) => Seen::Beneath,
            (true, false) => Seen::Front,
        }
    }

    fn read_next(&self, out: &dyn Fn(Out)) {
        let Some(lot) = self.lots.first() else { return };
        out(Out::Read {
            files: lot.files.clone(),
            images: self.sees(),
            videos: self.watches(),
            taken: lot.taken(self.drafts.get(&lot.to).map_or(&[], |d| &d.files)),
            to: Tag::Chat(Asked::Read(lot.to.clone())),
        });
    }

    /// The host read a lot, or couldn't.
    fn have_read(&mut self, read: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let Some(chat) = self.lots.done() else { return };
        // Code's message box is another one.
        let here = self.shown() && self.here() == chat;
        let seen = self.seen(here);
        let trouble = match read {
            Ok(value) => {
                let come = Come::of(value);
                let trouble = come.trouble.clone();
                self.draw(come.files.iter(), cx);
                self.drafts.entry(chat).or_default().writing().gets(come, seen, cx);
                trouble
            }
            Err(error) => Some(error),
        };
        if here && trouble.is_some() {
            self.trouble = trouble;
        }
        self.read_next(out);
    }

    /// A message that didn't go out is in the box again, before what was typed since.
    fn back(&mut self, chat: &str) {
        let Some(mut old) = self.going.remove(chat) else { return };
        if let Some(new) = self.drafts.remove(chat) {
            if !new.text.is_empty() {
                old.text = format!("{}\n{}", old.text, new.text);
            }
            old.files.extend(new.files);
        }
        self.drafts.insert(chat.to_owned(), old);
    }

    fn send(&self, chat: &str, written: &Written, place: Option<Place>, out: &dyn Fn(Out)) {
        let command = ChatCommand::Send {
            chat: Some(chat.to_owned()).filter(|c| !c.is_empty()),
            text: written.text.trim().to_owned(),
            attachments: written.files.iter().map(|f| json!(f)).collect(),
            place,
        };
        out(Out::Call(Tag::Chat(Asked::Sent(chat.to_owned())), COMMAND, Some(json!(command))));
    }

    pub fn act(&mut self, act: Act, attach: String, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let say = |command: ChatCommand| out(Out::Call(Tag::Chat(Asked::Done), COMMAND, Some(json!(command))));
        self.tip_used(&act, out, cx);
        match act {
            Act::Attaches => {}
            Act::First(what) => self.first(what, out, cx),
            Act::Handover(what) => self.handing.press(what, out),
            Act::NewsSeen => self.news_seen(out),
            Act::Show(chats) => {
                self.code = !chats;
                cx.focus("message");
            }
            Act::Do(command) => {
                match &command {
                    ChatCommand::Open { .. } | ChatCommand::New { .. } => {
                        self.code = false;
                        self.trouble = None;
                        self.planning = None;
                        self.editing = Rc::default();
                        cx.focus("message");
                    }
                    ChatCommand::Export { .. } => {
                        return out(Out::Call(Tag::Chat(Asked::Export), COMMAND, Some(json!(command))));
                    }
                    ChatCommand::Move { project: Some(p), .. } => {
                        Rc::make_mut(&mut self.unfolded).insert(p.clone());
                    }
                    _ => {}
                }
                (self.picking, self.sure) = (false, false);
                self.find = None;
                self.filter.clear();
                self.gets.opened();
                self.rank = None;
                say(command);
            }
            Act::Draft(text) => {
                let draft = self.drafts.entry(self.here()).or_default();
                let before = draft.writing().typed(text);
                // The list is read again each time the menu opens.
                let opens = typed(&draft.text).is_some() && typed(&before).is_none();
                (self.offer, self.closed) = (0, None);
                if opens {
                    out(Out::Call(Tag::Chat(Asked::Offers), COMMAND, Some(json!(ChatCommand::Skills))));
                }
            }
            Act::Slash(by) => self.slash_moved(by, cx),
            Act::Bases(on) => self.bases = on,
            Act::Goal(words) => {
                if let Some(goal) = &mut self.goal {
                    goal.1 = words;
                }
            }
            Act::Beside(words) => self.beside.0 = words,
            Act::AskBeside => {
                let question = std::mem::take(&mut self.beside.0);
                if !question.trim().is_empty() {
                    say(ChatCommand::SideAsk { question });
                }
            }
            Act::HandOff => {
                if let Some((_, goal)) = self.goal.clone() {
                    let start = json!(ChatCommand::HandoffStart { goal });
                    out(Out::Call(Tag::Chat(Asked::HandedOff), COMMAND, Some(start)));
                }
            }
            Act::Base(id) => {
                let Some(chat) = self.state.as_ref().and_then(|s| s.chats.get(s.open.as_ref()?)) else {
                    return;
                };
                let mut bases = chat.knowledge.clone();
                if bases.contains(&id) {
                    bases.retain(|b| *b != id);
                } else {
                    bases.push(id);
                }
                say(ChatCommand::KnowledgeUse {
                    id: chat.id.clone(),
                    bases,
                });
            }
            Act::Seen(rows) => {
                // The last row is the space under the chat.
                self.seen.clone_from(&rows);
                self.above = self.state.as_ref().is_some_and(|s| rows.end <= s.rows.len());
            }
            Act::ToEnd => {
                if let Some(state) = &self.state {
                    cx.reveal_row("talk", state.rows.len());
                }
            }
            Act::Carry(over) => self.carried = over,
            Act::Dropped(id, onto) => {
                self.carried = None;
                let Some(chat) = self.state.as_ref().and_then(|s| s.chats.get(&id)) else {
                    return;
                };
                let to = |project| ChatCommand::Move { id: id.clone(), project };
                match onto {
                    Onto::List => {}
                    Onto::Project(p) => {
                        if chat.project_id.as_ref() != Some(&p) {
                            say(to(Some(p.clone())));
                        }
                        Rc::make_mut(&mut self.unfolded).insert(p);
                    }
                    Onto::NewProject => self.project(projects::Do::New(Some(id)), out, cx),
                    // Out of its project too, so it is seen there.
                    Onto::Pinned | Onto::Chats => {
                        let on = onto == Onto::Pinned;
                        if chat.project_id.is_some() {
                            say(to(None));
                        }
                        if chat.pinned != on {
                            say(ChatCommand::Pin { id: id.clone(), on });
                        }
                    }
                }
            }
            Act::Send => {
                if self.can_send() {
                    let chat = self.here();
                    let written = self.drafts.remove(&chat).unwrap_or_default();
                    self.trouble = None;
                    self.send(&chat, &written, None, out);
                    self.going.insert(chat, written);
                }
            }
            Act::Suggest(text) => {
                let chat = self.here();
                if !self.going.contains_key(&chat) {
                    let written = Written {
                        text,
                        ..Written::default()
                    };
                    self.send(&chat, &written, None, out);
                    self.going.insert(chat, written);
                }
            }
            Act::Where(place) => self.place = place,
            Act::Locate(what) => self.locate(what, cx),
            Act::Located(what, place) => self.located(what, place, out, cx),
            Act::TypePlace => self.type_place(cx),
            Act::Placed(place) => {
                self.locate_no_more(crate::locating::For::Message, cx);
                let Some(chat) = self.asks_place.take() else { return };
                match (place, self.going.get(&chat)) {
                    (Some(place), Some(written)) => self.send(&chat, written, Some(place), out),
                    _ => self.back(&chat),
                }
            }
            Act::Attach => {
                let ask = FileAsk {
                    title: attach,
                    what: FileKind::Many,
                    endings: Vec::new(),
                    folder: None,
                };
                cx.ask_files(ask, |paths| Msg::Chat(Act::Handed(handed(paths))));
            }
            Act::Handed(paths) if paths.is_empty() => {}
            Act::Handed(files) => {
                let chat = self.here();
                let said = self
                    .state
                    .iter()
                    .flat_map(|s| &s.messages)
                    .flat_map(|m| &m.attachments)
                    .map(|a| &a.name);
                let said = said.cloned().collect();
                self.trouble = None;
                if self.lots.add(chat, files, said) {
                    self.read_next(out);
                }
            }
            Act::Remove(id) => {
                if let Some(d) = self.drafts.get_mut(&self.here()) {
                    d.writing().loses(&id);
                }
            }
            Act::Mention(name) => crate::attach::name(vec![name], cx),
            Act::Held(on) => self.held = on,
            Act::Tool(name) => {
                let Some(s) = self.state.as_ref().map(|s| &s.settings) else {
                    return;
                };
                let on = match name {
                    "webSearch" => s.web_search,
                    "research" => s.research,
                    _ => s.think,
                };
                let change = Extra::from_iter([(name.to_owned(), json!(!on))]);
                say(ChatCommand::Settings { change });
            }
            Act::Unqueue(id) => {
                let queued = self.state.iter().flat_map(|s| s.queue.iter()).find(|q| q.id == id).cloned();
                let draft = self.drafts.entry(self.here()).or_default();
                // Only words come back: the host keeps the files' own text to itself.
                if let Some(q) = queued.filter(|_| draft.text.trim().is_empty()) {
                    draft.text = q.text;
                }
                say(ChatCommand::QueueRemove { id });
            }
            Act::Fold(id) => {
                let all = Rc::make_mut(&mut self.unfolded);
                if !all.remove(&id) {
                    all.insert(id);
                }
            }
            Act::Over(id, true) => self.over = Some(id),
            Act::Over(id, false) => self.over = self.over.take().filter(|o| *o != id),
            Act::Picking(on) => self.picking = on,
            Act::Sure(on) => self.sure = on,
            Act::Naming(name) => {
                if name.is_some() && self.naming.is_none() {
                    cx.focus("chat-name");
                }
                self.naming = name;
            }
            Act::Named => {
                if let Some((id, title)) = self.naming.take().filter(|n| !n.1.trim().is_empty()) {
                    say(ChatCommand::Rename { id, title });
                }
            }
            Act::Editing(text) => {
                if text.is_some() && self.editing.is_none() {
                    cx.focus("edit-message");
                }
                self.editing = Rc::new(text);
            }
            Act::Edited => {
                let busy = self.state.as_ref().is_some_and(ChatState::busy);
                if let Some((id, text)) = self.editing.as_ref().clone().filter(|e| !busy && !e.1.trim().is_empty()) {
                    self.editing = Rc::default();
                    say(ChatCommand::Edit { chat: None, id, text });
                }
            }
            Act::Find(None) => self.find = None,
            Act::Find(Some(words)) => {
                if self.find.is_none() {
                    cx.focus("find");
                }
                let find = self.find.get_or_insert_default();
                find.words = words.clone();
                let command = ChatCommand::Search { query: words.clone() };
                out(Out::Call(Tag::Chat(Asked::Found(words)), COMMAND, Some(json!(command))));
            }
            Act::Along(by) => {
                if let Some(find) = &mut self.find {
                    find.at = find.at.saturating_add_signed(by).min(find.hits.len().saturating_sub(1));
                    cx.reveal(format!("hit-{}", find.at));
                }
            }
            Act::Point(at) => {
                if let Some(find) = &mut self.find {
                    find.at = at;
                }
            }
            Act::SignIn(what) => self.sign_in(what, out),
            Act::Project(what) => self.project(what, out, cx),
            Act::Share(what) => self.share(what, out, cx),
            Act::Plan(what) => self.plan(what, out, cx),
            Act::Canvas(what) => self.draw_canvas(what, out, cx),
            Act::Setting(setting) => {
                if let Some(state) = &self.state {
                    self.setup.act(setting, state, out, cx);
                }
            }
            Act::Filter(words) => {
                self.gets.typed(&words, cx);
                self.filter = words;
            }
            Act::Rank(on) => self.rank = on,
            Act::Offer(what) => self.gets.act(what, out),
            Act::Copy(id, text) => {
                cx.copy(text);
                self.copied = Some(id);
                cx.after(1.5, Msg::Chat(Act::Copied));
            }
            Act::Copied => self.copied = None,
            Act::Waited => self.waiting.tick(WAITING, cx, Msg::Chat(Act::Waited)),
            Act::Save(to, text) => {
                self.trouble = to.first().and_then(|p| std::fs::write(p, text).err()).map(|e| e.to_string());
            }
            Act::Painted(id, painted) => {
                // The chat may have been left meanwhile.
                if let Some(Made::Here(_, shown)) = Rc::make_mut(&mut self.made).get_mut(&id) {
                    *shown = painted;
                }
            }
            Act::Played(id, event) => {
                let Some(made) = Rc::make_mut(&mut self.made).get_mut(&id) else {
                    return;
                };
                let Made::Plays(name, video) = made else { return };
                match video.hear(event) {
                    Heard::Nothing => {}
                    Heard::Failed => *made = Made::Here(std::mem::take(name), None),
                    Heard::Tell(all) => all.into_iter().for_each(|one| self.shower.say(made_video::key(&id), one, cx)),
                }
            }
            Act::Download(id, name) => {
                let ask = saving(&name);
                cx.ask_files(ask, move |paths| Msg::Chat(Act::DownloadTo(id, paths)));
            }
            Act::DownloadTo(id, paths) => {
                if let Some(path) = paths.first().map(|p| p.to_string_lossy().into_owned()) {
                    let command = ChatCommand::MediaSave { id, path };
                    out(Out::Call(Tag::Chat(Asked::Done), COMMAND, Some(json!(command))));
                }
            }
            Act::Drawn(id, picture) => {
                Rc::make_mut(&mut self.small).insert(id, picture);
            }
        }
    }

    /// The skills for what is typed, while the menu is open.
    pub fn offered(&self) -> Vec<&Command> {
        let draft = self.draft().map_or("", |d| &d.text);
        if self.closed.as_deref() == Some(draft) {
            return Vec::new();
        }
        matching(draft, &self.offers)
    }

    fn slash_moved(&mut self, by: Move, cx: &mut Cx<Msg>) {
        let offered = self.offered();
        let Some(last) = offered.len().checked_sub(1) else { return };
        let at = match by {
            Move::Close => return self.closed = self.draft().map(|d| d.text.clone()),
            Move::To(i) => return self.offer = i,
            Move::By(0) => return,
            Move::By(n) => {
                self.offer = (self.offer.min(last) + last + 1).saturating_add_signed(n) % (last + 1);
                return cx.reveal(format!("slash-{}", self.offer));
            }
            Move::Pick(i) => i,
            Move::Fill | Move::Run => self.offer,
        };
        let text = format!("/{} ", offered[at.min(last)].name);
        let end = text.len();
        self.drafts.entry(self.here()).or_default().text = text;
        self.offer = 0;
        cx.focus("message");
        cx.select("message", end..end);
    }

    /// Reads the replies that are new or longer, and makes the small pictures of files.
    fn changed(&mut self, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        self.look_for_tip(cx);
        let Some(state) = &self.state else { return };
        self.welcomed &= state.welcome.is_some();
        let waits = state.wait.as_ref().map(|w| (&*w.key, &*w.steps));
        self.waiting.follow(waits, WAITING, cx, Msg::Chat(Act::Waited));
        self.projects.follow(state, out);
        self.drawing.follow(state);
        self.beside.1 = crate::side::read(state.side.as_deref());
        // What was typed stays as long as the dialog is of the same request.
        self.goal = state.handoff.as_ref().map(|h| match self.goal.take() {
            Some(goal) if goal.0 == h.id => goal,
            _ => (h.id.clone(), h.goal.clone()),
        });
        self.face = crate::chats_account::kept(self.face.take(), &state.account);
        if state.account.status == ngtr_chat::AccountStatus::SignedIn {
            self.signing = None;
        }
        let writing = state.busy();
        let last = state.messages.last().map(|m| m.id.clone());
        let mut next = HashMap::new();
        for m in state
            .messages
            .iter()
            .filter(|m| m.role == ngtr_chat::Role::Assistant && !m.content.is_empty())
        {
            let open = writing && last.as_ref() == Some(&m.id);
            let words = m.shown.as_ref().unwrap_or(&m.content);
            let known = self.blocks.get(&m.id).filter(|b| b.0 == words.len() && b.1 == open);
            let read = || (words.len(), open, Rc::new(crate::quiz::read(words, open)));
            next.insert(m.id.clone(), known.cloned().unwrap_or_else(read));
        }
        self.blocks = Rc::new(next);
        // A chat in a project is seen in the list under it.
        if let Some(p) = state
            .open
            .as_ref()
            .and_then(|id| state.chats.get(id))
            .and_then(|c| c.project_id.clone())
        {
            let mark = format!("seen {p}");
            if !self.unfolded.contains(&mark) {
                let all = Rc::make_mut(&mut self.unfolded);
                all.extend([mark, p]);
            }
        }
        // Only of the chat that is open: they are large.
        let media = state
            .messages
            .iter()
            .filter_map(|m| Some(m.code_run.as_ref()?.media.as_ref()?.id.clone()));
        let mut made = HashMap::new();
        for id in media {
            let known = self.made.get(&id).cloned().unwrap_or_else(|| {
                let command = ChatCommand::Media { id: id.clone() };
                out(Out::Call(Tag::Chat(Asked::Made(id.clone())), COMMAND, Some(json!(command))));
                Made::Asked
            });
            made.insert(id, known);
        }
        self.made = Rc::new(made);
        let files: Vec<Attachment> = state.messages.iter().flat_map(|m| &m.attachments).filter_map(file).collect();
        for m in &state.messages {
            let seen = m.code_run.as_ref().and_then(|c| c.extra.get("image")?.as_str());
            let id = crate::chats_view::seen_id(&m.id);
            if let Some(url) = seen.filter(|_| !self.small.contains_key(&id)).map(str::to_owned) {
                Rc::make_mut(&mut self.small).insert(id.clone(), None);
                // Twice the height it is shown at, for a sharp screen.
                cx.spawn(move || Msg::Chat(Act::Drawn(id, picture(&url, 1600))));
            }
        }
        self.draw(files.iter(), cx);
    }

    fn draw<'a>(&mut self, files: impl Iterator<Item = &'a Attachment>, cx: &mut Cx<Msg>) {
        for a in files.filter(|a| a.kind == "image") {
            let Some(url) = a.data_url.clone().filter(|_| !self.small.contains_key(&a.id)) else {
                continue;
            };
            Rc::make_mut(&mut self.small).insert(a.id.clone(), None);
            let id = a.id.clone();
            cx.spawn(move || Msg::Chat(Act::Drawn(id, small(&url))));
        }
    }
}

/// All a turn said, for its Copy.
pub(crate) fn words_of(messages: &[&Message]) -> String {
    let said: Vec<&str> = messages.iter().map(|m| m.content.trim()).filter(|c| !c.is_empty()).collect();
    said.join("\n\n")
}
