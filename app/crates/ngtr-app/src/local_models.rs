//! Settings, Models, On this computer: what is typed, searched and asked here. What runs, downloads and is recommended
//! is the host's (`local`, `local_download` and `local_setup` in its state); `local_models_view.rs` draws it.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, Got, HubFiles, HubModel};
use serde_json::{Value, json};

use crate::chats::Asked;
use crate::chats_settings::Typed;
use crate::desk::{Msg, Out, Tag};
use crate::models_settings::{Models, go};

/// Typing pauses this long before a search goes out.
const PAUSE: f64 = 0.35;

#[derive(Debug, Clone)]
pub enum Here {
    /// Asks the host; until it answers, what has this name waits and the rest can't be pressed.
    Do(String, ChatCommand),
    /// Asks the host without waiting: a download has its own place to say how it goes.
    Tell(ChatCommand),
    /// A question first, what its button says, and what a yes does.
    Sure(Option<Box<(String, String, String, ChatCommand)>>),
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
    pub sure: Option<Box<(String, String, String, ChatCommand)>>,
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
            attempt: 0,
        }
    }
}

fn ask(asked: Asked, command: ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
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

    pub fn act(&mut self, what: Here, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Here::Do(name, command) => {
                if self.busy.is_some() {
                    return;
                }
                (self.busy, self.trouble, self.sure) = (Some(name.clone()), None, None);
                ask(Asked::Local(name), command, out);
            }
            Here::Tell(command) => {
                self.trouble = None;
                ask(Asked::Local(String::new()), command, out);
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
                ask(Asked::LocalFound(attempt), command, out);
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
                ask(Asked::LocalFiles(repo.clone()), ChatCommand::LocalFiles { repo, engine }, out);
            }
            Here::More => self.more = !self.more,
            Here::Link(Typed(text)) => self.link = text,
            Here::GetLink => {
                let url = self.link.trim().to_owned();
                if !url.is_empty() {
                    self.trouble = None;
                    ask(Asked::LocalLinked, ChatCommand::LocalLink { url }, out);
                }
            }
        }
    }

    pub fn replied(&mut self, asked: &Asked, reply: Result<Value, String>) {
        match (asked, reply) {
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
