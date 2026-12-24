//! Settings, Models, On this computer: what is typed, searched and asked here. What runs, downloads and is recommended
//! is the host's (`local`, `local_download` and `local_setup` in its state); `local_models_view.rs` draws it.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, Got, HubFiles, HubModel};
use serde_json::{Value, json};

use crate::chats::Asked;
use crate::chats_settings::Typed;
use crate::desk::{Msg, Out, Tag};
use crate::local_api_settings::{Api, ApiForm, Secret};
use crate::local_import::{Importing, Weights};
use crate::models_settings::{Models, go};
use crate::own_models::{Own, OwnModels};
use crate::speech_trial::{Speech, Spoken, Trying};

/// Typing pauses this long before a search goes out.
const PAUSE: f64 = 0.35;

/// A question, what its button says, and what a yes does.
#[derive(Clone)]
pub struct Question(pub String, pub String, pub Msg);

impl std::fmt::Debug for Question {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("Question").field(&self.0).field(&self.1).finish()
    }
}

#[derive(Debug, Clone)]
pub enum Here {
    /// Asks the host; until it answers, what has this name waits and the rest can't be pressed.
    Do(String, ChatCommand),
    /// Asks the host without waiting: a download has its own place to say how it goes.
    Tell(ChatCommand),
    /// Asks first.
    Sure(Option<Box<Question>>),
    Query(Typed),
    /// Typing has paused since this try.
    Look(u32),
    /// What the model is for.
    Job(&'static str),
    /// Models for Apple's engine.
    Mlx(bool),
    /// The sizes of a repository, shown or folded away.
    Sizes(String),
    /// A file or a link, shown or folded away.
    More,
    Link(Typed),
    GetLink,
    /// The user's own models, and trying one that decides.
    Own(Own),
    /// Trying one that speaks or listens.
    Speech(Speech),
    Weights(Weights),
    Api(Api),
}

/// What was asked for one of the parts that have their own place to answer. The number is which opening of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ask {
    /// A file somebody shared.
    Opened,
    Base(u32),
    Adapter(u32),
    Saved(u32),
    /// With the questions.
    Decided(u32, Vec<String>),
    Speech(Spoken),
    Import,
    Api,
    ShowKey,
    CopyKey(Secret),
}

#[derive(Default)]
pub(crate) enum Search {
    #[default]
    Idle,
    Searching,
    Found(Vec<HubModel>),
    Failed(String),
}

/// The sizes of the one repository that is open.
pub(crate) struct Sizes {
    pub repo: String,
    /// None while they are read.
    pub files: Option<Result<HubFiles, String>>,
}

pub(crate) struct OnComputer {
    pub query: String,
    pub job: &'static str,
    pub mlx: bool,
    pub search: Search,
    /// The words that were searched for.
    pub searched: String,
    pub sizes: Option<Sizes>,
    pub link: String,
    pub more: bool,
    pub busy: Option<String>,
    pub trouble: Option<String>,
    pub sure: Option<Box<Question>>,
    pub own: OwnModels,
    pub speech: Trying,
    pub weights: Importing,
    pub api: ApiForm,
    /// The last search or file list that was asked for: an older one's answer is passed over.
    attempt: u32,
}

impl Default for OnComputer {
    fn default() -> OnComputer {
        OnComputer {
            query: String::new(),
            job: "chat",
            mlx: false,
            search: Search::Idle,
            searched: String::new(),
            sizes: None,
            link: String::new(),
            more: false,
            busy: None,
            trouble: None,
            sure: None,
            own: OwnModels::default(),
            speech: Trying::default(),
            weights: Importing::default(),
            api: ApiForm::default(),
            attempt: 0,
        }
    }
}

fn call(asked: Asked, command: ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
}
pub(crate) fn ask(asked: Ask, command: ChatCommand, out: &dyn Fn(Out)) {
    call(Asked::LocalPart(asked), command, out);
}

pub(crate) fn here(what: Here) -> Msg {
    go(Models::Here(what))
}

impl OnComputer {
    pub fn engine(&self) -> &'static str {
        if self.mlx { "mlx" } else { "llama" }
    }

    /// What is looked for changed: the search goes out once it stays so for a moment.
    fn again(&mut self, cx: &mut Cx<Msg>) {
        self.attempt += 1;
        cx.after(PAUSE, here(Here::Look(self.attempt)));
    }

    /// `limits`: how many characters the name and the instructions of a model of the user's own can have.
    pub fn act(&mut self, what: Here, limits: (usize, usize), out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        // Whatever is pressed next answers the question.
        if !matches!(what, Here::Look(_) | Here::Api(Api::Copied(_))) {
            self.sure = None;
        }
        match what {
            Here::Own(what) => {
                self.trouble = None;
                self.own.act(what, limits, out);
            }
            Here::Speech(what) => self.speech.act(what, out, cx),
            Here::Weights(what) => self.weights.act(what, out),
            Here::Api(what) => self.api.act(what, out, cx),
            Here::Do(name, command) => {
                if self.busy.is_some() {
                    return;
                }
                (self.busy, self.trouble) = (Some(name.clone()), None);
                call(Asked::Local(name), command, out);
            }
            Here::Tell(command) => {
                self.trouble = None;
                call(Asked::Local(String::new()), command, out);
            }
            Here::Sure(question) => self.sure = question,
            Here::Query(Typed(mut text)) => {
                if let Some((end, _)) = text.char_indices().nth(100) {
                    text.truncate(end);
                }
                self.query = text;
                self.again(cx);
            }
            Here::Job(job) => {
                (self.job, self.search) = (job, Search::Idle);
                self.again(cx);
            }
            Here::Mlx(on) => {
                (self.mlx, self.search) = (on, Search::Idle);
                self.again(cx);
            }
            Here::Look(attempt) if attempt == self.attempt => {
                self.sizes = None;
                self.searched = self.query.trim().to_owned();
                if self.searched.is_empty() {
                    self.search = Search::Idle;
                    return;
                }
                self.search = Search::Searching;
                let command = ChatCommand::LocalSearch {
                    query: self.searched.clone(),
                    engine: self.engine().to_owned(),
                    // MLX's server only runs chat models.
                    job: if self.mlx { "chat" } else { self.job }.to_owned(),
                };
                call(Asked::LocalFound(attempt), command, out);
            }
            Here::Look(_) => {}
            Here::Sizes(repo) => {
                if self.sizes.as_ref().is_some_and(|s| s.repo == repo) {
                    self.sizes = None;
                    return;
                }
                let engine = self.engine().to_owned();
                self.sizes = Some(Sizes {
                    repo: repo.clone(),
                    files: None,
                });
                call(Asked::LocalFiles(repo.clone()), ChatCommand::LocalFiles { repo, engine }, out);
            }
            Here::More => self.more = !self.more,
            Here::Link(Typed(text)) => self.link = text,
            Here::GetLink => {
                let url = self.link.trim().to_owned();
                if !url.is_empty() {
                    self.trouble = None;
                    call(Asked::LocalLinked, ChatCommand::LocalLink { url }, out);
                }
            }
        }
    }

    pub fn replied(&mut self, asked: &Asked, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match (asked, reply) {
            (Asked::LocalPart(Ask::Import), reply) => self.weights.trouble = reply.err(),
            (Asked::LocalPart(asked @ (Ask::Api | Ask::ShowKey | Ask::CopyKey(_))), reply) => {
                self.api.replied(asked, reply, out, cx);
            }
            (Asked::LocalPart(Ask::Speech(asked)), reply) => self.speech.replied(*asked, reply, out, cx),
            (Asked::LocalPart(asked), reply) => {
                if let Some(error) = self.own.replied(asked, reply) {
                    self.trouble = Some(error);
                }
            }
            (Asked::Local(name), reply) => {
                if self.busy.as_ref() == Some(name) {
                    self.busy = None;
                }
                if let Err(error) = reply {
                    self.trouble = Some(error);
                }
            }
            (Asked::LocalFound(attempt), reply) if *attempt == self.attempt => {
                self.search = match reply.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string())) {
                    Ok(found) => Search::Found(found),
                    Err(error) => Search::Failed(error),
                };
            }
            (Asked::LocalFiles(repo), reply) => {
                if let Some(sizes) = self.sizes.as_mut().filter(|s| s.repo == *repo) {
                    sizes.files = Some(reply.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string())));
                }
            }
            (Asked::LocalLinked, Ok(v)) => {
                if serde_json::from_value::<Got>(v).is_ok_and(|g| g.got) {
                    self.link.clear();
                }
            }
            (Asked::LocalLinked, Err(error)) => self.trouble = Some(error),
            _ => {}
        }
    }
}
