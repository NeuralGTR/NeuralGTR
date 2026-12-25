use std::sync::Arc;

use indexmap::IndexMap;
use serde::de::{DeserializeOwned, Error};
use serde::{Deserialize, Deserializer};
use serde_json::Value;

use crate::{
    Account, Canvas, ChatInfo, Code, CodeSession, Computers, ConnectorOffer, Connectors, Download, Extra, Handoff, Import, Knowledge,
    Local, LocalApi, LocalSetup, Look, Memory, Message, Meter, Model, ModelName, Palette, Project, Queued, Row, Schedules, Settings,
    Shortcuts, SideQuestion, Tiles, Voice, Wait, Welcome,
};

#[derive(Debug, Clone, PartialEq)]
pub enum ChatEvent {
    Chat {
        seq: u64,
        chat: Arc<ChatInfo>,
    },
    Gone {
        seq: u64,
        id: String,
    },
    /// The chat shown, or its messages, changed as a whole.
    Messages {
        seq: u64,
        open: Option<String>,
        messages: Vec<Arc<Message>>,
    },
    /// The message at `at` is this one now; one past the end is a new one.
    Message {
        seq: u64,
        at: usize,
        message: Arc<Message>,
    },
    /// Text arrived at the end of a message.
    Text {
        seq: u64,
        at: usize,
        field: TextField,
        add: String,
    },
    Part {
        seq: u64,
        part: Box<Part>,
    },
    /// A newer host's event: only its place in the order is known.
    Other {
        seq: u64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextField {
    Content,
    Reasoning,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Part {
    Settings(Arc<Settings>),
    Look(Arc<Look>),
    Shortcuts(Arc<Shortcuts>),
    Themes(Arc<Vec<Palette>>),
    Models(Arc<Vec<Model>>),
    ModelNames(Arc<IndexMap<String, ModelName>>),
    ServerError(Option<String>),
    Projects(Arc<Vec<Project>>),
    CodeSessions(Arc<Vec<CodeSession>>),
    Ago(Arc<IndexMap<String, Vec<String>>>),
    Memories(Arc<Vec<Memory>>),
    Knowledge(Arc<Knowledge>),
    Schedules(Arc<Schedules>),
    Account(Arc<Account>),
    Local(Option<Arc<Local>>),
    LocalDownload(Arc<Download>),
    LocalSetup(Arc<LocalSetup>),
    Welcome(Option<Arc<Welcome>>),
    LocalImport(Arc<Import>),
    LocalApi(Option<Arc<LocalApi>>),
    Connectors(Arc<Connectors>),
    Computers(Arc<Computers>),
    Handoff(Option<Arc<Handoff>>),
    Side(Option<Arc<SideQuestion>>),
    Voice(Option<Arc<Voice>>),
    Wait(Option<Arc<Wait>>),
    Code(Arc<Code>),
    ConnectorDirectory(Arc<Vec<ConnectorOffer>>),
    MakerTiles(Arc<Tiles>),
    Rows(Arc<Vec<Row>>),
    Queue(Arc<Vec<Queued>>),
    Canvas(Option<Arc<Canvas>>),
    Meter(Arc<Meter>),
    Typing(Option<String>),
    Zone(i64),
    Notice(Option<String>),
    Streaming(Vec<String>),
    Replying(Vec<String>),
    /// A newer host's.
    Other,
}

impl ChatEvent {
    pub fn seq(&self) -> u64 {
        match self {
            ChatEvent::Chat { seq, .. }
            | ChatEvent::Gone { seq, .. }
            | ChatEvent::Messages { seq, .. }
            | ChatEvent::Message { seq, .. }
            | ChatEvent::Text { seq, .. }
            | ChatEvent::Part { seq, .. }
            | ChatEvent::Other { seq } => *seq,
        }
    }
}

fn take<T: DeserializeOwned, E: Error>(ev: &mut Extra, key: &str) -> Result<T, E> {
    let v = ev.remove(key).unwrap_or(Value::Null);
    T::deserialize(v).map_err(|e| E::custom(format!("{key}: {e}")))
}

/// By hand, so a known event that can't be read is an error (the state would go wrong unnoticed) and only an unknown
/// one is passed over.
impl<'de> Deserialize<'de> for ChatEvent {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let mut ev = Extra::deserialize(d)?;
        let seq = take(&mut ev, "seq")?;
        let kind: String = take(&mut ev, "type")?;
        Ok(match kind.as_str() {
            "chat" => ChatEvent::Chat {
                seq,
                chat: take(&mut ev, "chat")?,
            },
            "chat.gone" => ChatEvent::Gone {
                seq,
                id: take(&mut ev, "id")?,
            },
            "messages" => ChatEvent::Messages {
                seq,
                open: take(&mut ev, "open")?,
                messages: take(&mut ev, "messages")?,
            },
            "message" => ChatEvent::Message {
                seq,
                at: take(&mut ev, "at")?,
                message: take(&mut ev, "message")?,
            },
            "text" => ChatEvent::Text {
                seq,
                at: take(&mut ev, "at")?,
                field: take(&mut ev, "field")?,
                add: take(&mut ev, "add")?,
            },
            "part" => {
                let name: String = take(&mut ev, "name")?;
                ChatEvent::Part {
                    seq,
                    part: Box::new(part(&name, &mut ev)?),
                }
            }
            _ => ChatEvent::Other { seq },
        })
    }
}

fn part<E: Error>(name: &str, ev: &mut Extra) -> Result<Part, E> {
    Ok(match name {
        "settings" => Part::Settings(take(ev, "value")?),
        "look" => Part::Look(take(ev, "value")?),
        "shortcuts" => Part::Shortcuts(take(ev, "value")?),
        "themes" => Part::Themes(take(ev, "value")?),
        "models" => Part::Models(take(ev, "value")?),
        "modelNames" => Part::ModelNames(take(ev, "value")?),
        "rows" => Part::Rows(take(ev, "value")?),
        "serverError" => Part::ServerError(take(ev, "value")?),
        "projects" => Part::Projects(take(ev, "value")?),
        "codeSessions" => Part::CodeSessions(take(ev, "value")?),
        "ago" => Part::Ago(take(ev, "value")?),
        "memories" => Part::Memories(take(ev, "value")?),
        "knowledge" => Part::Knowledge(take(ev, "value")?),
        "schedules" => Part::Schedules(take(ev, "value")?),
        "account" => Part::Account(take(ev, "value")?),
        "local" => Part::Local(take(ev, "value")?),
        "localDownload" => Part::LocalDownload(take(ev, "value")?),
        "localSetup" => Part::LocalSetup(take(ev, "value")?),
        "welcome" => Part::Welcome(take(ev, "value")?),
        "localImport" => Part::LocalImport(take(ev, "value")?),
        "localApi" => Part::LocalApi(take(ev, "value")?),
        "connectors" => Part::Connectors(take(ev, "value")?),
        "computers" => Part::Computers(take(ev, "value")?),
        "handoff" => Part::Handoff(take(ev, "value")?),
        "side" => Part::Side(take(ev, "value")?),
        "voice" => Part::Voice(take(ev, "value")?),
        "wait" => Part::Wait(take(ev, "value")?),
        "code" => Part::Code(take(ev, "value")?),
        "connectorDirectory" => Part::ConnectorDirectory(take(ev, "value")?),
        "makerTiles" => Part::MakerTiles(take(ev, "value")?),
        "queue" => Part::Queue(take(ev, "value")?),
        "canvas" => Part::Canvas(take(ev, "value")?),
        "meter" => Part::Meter(take(ev, "value")?),
        "typing" => Part::Typing(take(ev, "value")?),
        "zone" => Part::Zone(take(ev, "value")?),
        "notice" => Part::Notice(take(ev, "value")?),
        "streaming" => Part::Streaming(take(ev, "value")?),
        "replying" => Part::Replying(take(ev, "value")?),
        _ => Part::Other,
    })
}
