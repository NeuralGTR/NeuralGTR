use std::sync::Arc;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use crate::{
    Account, Canvas, ChatEvent, Code, CodeSession, Computers, ConnectorOffer, Connectors, Download, Extra, Handoff, Import, Knowledge,
    Local, LocalApi, LocalSetup, Look, Memory, Message, Meter, Model, ModelName, Palette, Part, Project, Queued, Row, Schedules, Settings,
    Shortcuts, SideQuestion, Tiles, Voice, Wait, Welcome,
};
use crate::{TextField, is_false};

/// Everything a client knows. Cheap to clone; what an event doesn't change stays the same `Arc`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatState {
    /// The last event in it.
    pub seq: u64,
    pub chats: IndexMap<String, Arc<ChatInfo>>,
    /// The chat shown, whose messages these are.
    pub open: Option<String>,
    pub messages: Vec<Arc<Message>>,
    pub settings: Arc<Settings>,
    pub look: Arc<Look>,
    #[serde(default)]
    pub shortcuts: Arc<Shortcuts>,
    /// The themes on offer.
    #[serde(default)]
    pub themes: Arc<Vec<Palette>>,
    pub models: Arc<Vec<Model>>,
    /// By a model's id.
    pub model_names: Arc<IndexMap<String, ModelName>>,
    /// Why there are no models, or what failed with the last request to a server.
    pub server_error: Option<String>,
    pub projects: Arc<Vec<Project>>,
    pub code_sessions: Arc<Vec<CodeSession>>,
    /// How long ago in words, by unit ("second" to "year"), then by how many.
    pub ago: Arc<IndexMap<String, Vec<String>>>,
    pub memories: Arc<Vec<Memory>>,
    pub knowledge: Arc<Knowledge>,
    pub schedules: Arc<Schedules>,
    pub account: Arc<Account>,
    /// The models on this computer; none until the host has looked.
    #[serde(default)]
    pub local: Option<Arc<Local>>,
    #[serde(default)]
    pub local_download: Arc<Download>,
    #[serde(default)]
    pub local_setup: Arc<LocalSetup>,
    /// Where the chats should run, asked at the first start; none once it was answered.
    #[serde(default)]
    pub welcome: Option<Arc<Welcome>>,
    /// Weights being made into a model here.
    #[serde(default)]
    pub local_import: Arc<Import>,
    #[serde(default)]
    pub local_api: Option<Arc<LocalApi>>,
    #[serde(default)]
    pub connectors: Arc<Connectors>,
    /// The other computers whose models are used here.
    #[serde(default)]
    pub computers: Arc<Computers>,
    /// The open **Continue in Code** dialog.
    #[serde(default)]
    pub handoff: Option<Arc<Handoff>>,
    /// The open panel with a side question about a Code session.
    #[serde(default)]
    pub side: Option<Arc<SideQuestion>>,
    /// Voice mode, while it is on.
    #[serde(default)]
    pub voice: Option<Arc<Voice>>,
    /// The reply that hasn't started.
    #[serde(default)]
    pub wait: Option<Arc<Wait>>,
    /// Settings for Code.
    #[serde(default)]
    pub code: Arc<Code>,
    /// The connectors on offer.
    #[serde(default)]
    pub connector_directory: Arc<Vec<ConnectorOffer>>,
    /// The model makers' logos, by name.
    #[serde(default)]
    pub maker_tiles: Arc<Tiles>,
    pub rows: Arc<Vec<Row>>,
    pub queue: Arc<Vec<Queued>>,
    pub canvas: Option<Arc<Canvas>>,
    pub meter: Arc<Meter>,
    /// Whose message someone else's reply is being written to, in a shared chat.
    pub typing: Option<String>,
    /// Minutes the user's clock is ahead of UTC.
    pub zone: i64,
    /// Something to tell the user once.
    pub notice: Option<String>,
    /// The chats text arrives in, and the ones whose turn still runs.
    pub streaming: Vec<String>,
    pub replying: Vec<String>,
}

/// A chat in the list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatInfo {
    pub id: String,
    pub title: String,
    pub updated_at: i64,
    /// The start of what was said last, of a project's chats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last: Option<String>,
    /// Nothing said yet: not listed.
    #[serde(default, skip_serializing_if = "is_false")]
    pub empty: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub private: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub knowledge: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shared: Option<SharedInfo>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedInfo {
    pub id: String,
    pub role: String,
    pub members: u32,
    pub owner_name: String,
    pub link_on: bool,
}

impl ChatState {
    /// Folds an event in, as `applyChatEvent` does; false when it was in already.
    pub fn apply(&mut self, event: ChatEvent) -> bool {
        if event.seq() <= self.seq {
            return false;
        }
        self.seq = event.seq();
        match event {
            ChatEvent::Chat { chat, .. } => {
                self.chats.insert(chat.id.clone(), chat);
            }
            ChatEvent::Gone { id, .. } => {
                self.chats.shift_remove(&id);
            }
            ChatEvent::Messages { open, messages, .. } => {
                self.open = open;
                self.messages = messages;
            }
            ChatEvent::Message { at, message, .. } => match self.messages.get_mut(at) {
                Some(m) => *m = message,
                None => self.messages.push(message),
            },
            ChatEvent::Text { at, field, add, .. } => {
                if let Some(m) = self.messages.get_mut(at).map(Arc::make_mut) {
                    match field {
                        TextField::Content => m.content.push_str(&add),
                        TextField::Reasoning => m.reasoning.get_or_insert_default().push_str(&add),
                    }
                }
            }
            ChatEvent::Part { part, .. } => self.put(*part),
            ChatEvent::Other { .. } => {}
        }
        true
    }

    fn put(&mut self, part: Part) {
        match part {
            Part::Settings(v) => self.settings = v,
            Part::Look(v) => self.look = v,
            Part::Shortcuts(v) => self.shortcuts = v,
            Part::Themes(v) => self.themes = v,
            Part::Models(v) => self.models = v,
            Part::ModelNames(v) => self.model_names = v,
            Part::Rows(v) => self.rows = v,
            Part::ServerError(v) => self.server_error = v,
            Part::Projects(v) => self.projects = v,
            Part::CodeSessions(v) => self.code_sessions = v,
            Part::Ago(v) => self.ago = v,
            Part::Memories(v) => self.memories = v,
            Part::Knowledge(v) => self.knowledge = v,
            Part::Schedules(v) => self.schedules = v,
            Part::Account(v) => self.account = v,
            Part::Local(v) => self.local = v,
            Part::LocalDownload(v) => self.local_download = v,
            Part::LocalSetup(v) => self.local_setup = v,
            Part::Welcome(v) => self.welcome = v,
            Part::LocalImport(v) => self.local_import = v,
            Part::LocalApi(v) => self.local_api = v,
            Part::Connectors(v) => self.connectors = v,
            Part::Computers(v) => self.computers = v,
            Part::Handoff(v) => self.handoff = v,
            Part::Side(v) => self.side = v,
            Part::Voice(v) => self.voice = v,
            Part::Wait(v) => self.wait = v,
            Part::Code(v) => self.code = v,
            Part::ConnectorDirectory(v) => self.connector_directory = v,
            Part::MakerTiles(v) => self.maker_tiles = v,
            Part::Queue(v) => self.queue = v,
            Part::Canvas(v) => self.canvas = v,
            Part::Meter(v) => self.meter = v,
            Part::Typing(v) => self.typing = v,
            Part::Zone(v) => self.zone = v,
            Part::Notice(v) => self.notice = v,
            Part::Streaming(v) => self.streaming = v,
            Part::Replying(v) => self.replying = v,
            Part::Other => {}
        }
    }

    /// The chats to list, the newest first. Pinned ones and projects' are among them.
    pub fn listed(&self) -> Vec<&Arc<ChatInfo>> {
        let mut chats: Vec<_> = self.chats.values().filter(|c| !c.empty && !c.private).collect();
        chats.sort_by_key(|c| std::cmp::Reverse(c.updated_at));
        chats
    }

    /// The open chat's turn is running: Stop is shown, and a message sent now waits.
    pub fn busy(&self) -> bool {
        self.open
            .as_ref()
            .is_some_and(|id| self.replying.contains(id) || self.streaming.contains(id))
    }
}
