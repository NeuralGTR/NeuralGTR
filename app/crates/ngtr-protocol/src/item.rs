//! The items of a session's transcript (`AgentItem` in `web/src/lib/agent/loop.ts`).

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Attachment, Extra};

/// One item of a transcript. `Other` is one this version can't read (a newer host's kind or shape), as it came.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Item {
    User(UserItem),
    Assistant(AssistantItem),
    Tool(Box<ToolItem>),
    Plan(PlanItem),
    Checkpoint(CheckpointItem),
    Compaction(CompactionItem),
    Error(ErrorItem),
    #[serde(untagged)]
    Other(Value),
}

impl Item {
    /// Its id; empty for one that can't be read and names none.
    pub fn id(&self) -> &str {
        match self {
            Item::User(i) => &i.id,
            Item::Assistant(i) => &i.id,
            Item::Tool(i) => &i.id,
            Item::Plan(i) => &i.id,
            Item::Checkpoint(i) => &i.id,
            Item::Compaction(i) => &i.id,
            Item::Error(i) => &i.id,
            Item::Other(v) => v.get("id").and_then(Value::as_str).unwrap_or_default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UserItem {
    pub id: String,
    pub text: String,
    pub at: i64,
    /// Sent by the app, not typed by the user, and which note it is: shown as a line, never as their message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<Attachment>,
    /// The slash command the user typed, shown in place of the prompt it became.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// Typed while the agent was working and added to that turn.
    #[serde(default, skip_serializing_if = "is_false")]
    pub steer: bool,
    /// Typed while the agent was working, to be sent when the turn ends.
    #[serde(default, skip_serializing_if = "is_false")]
    pub queued: bool,
    /// The session of the same project it came from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<SessionRef>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionRef {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AssistantItem {
    pub id: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    #[serde(default)]
    pub calls: Vec<ToolCall>,
    pub at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streaming: Option<bool>,
    /// While streaming: the tool call the model is writing now.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drafting: Option<Drafting>,
    /// While waiting to try again: what the waiting line says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry: Option<String>,
    /// While waiting for the first words: how much of the prompt a model on this computer has read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reading: Option<Reading>,
    /// Every retry this step needed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retries: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<Usage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// US dollars at the catalog's list price.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl AssistantItem {
    pub fn is_streaming(&self) -> bool {
        self.streaming == Some(true)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// JSON text, as the model wrote it.
    pub arguments: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Drafting {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub chars: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Reading {
    pub done: f64,
    pub total: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    /// Inside `input`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cached: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ToolStatus {
    /// For the user's answer.
    Waiting,
    Running,
    Done,
    Error,
    Denied,
    Stopped,
    #[serde(untagged)]
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolItem {
    pub id: String,
    pub call_id: String,
    pub name: String,
    #[serde(default)]
    pub args: Extra,
    pub status: ToolStatus,
    #[serde(default)]
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edit: Option<Edit>,
    /// Every file the call changed when it changed several; `edit` is the first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub edits: Vec<Edit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i64>,
    /// A picture, as a data URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// A subagent's own steps.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sub: Vec<Arc<Item>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subagent: Option<Subagent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background: Option<Background>,
    /// Shown with the approval question: what a plugin's hook said about this call.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
    /// Asked about every time: "always" can't be the answer.
    #[serde(default, skip_serializing_if = "is_false")]
    pub once_only: bool,
    /// The rest: `artifact`, `app`, `outputId`, and what a newer host adds.
    #[serde(flatten)]
    pub extra: Extra,
}

impl ToolItem {
    /// The files a finished call changed (`toolEdits`).
    pub fn changed_files(&self) -> &[Edit] {
        match (&self.status, &self.edit) {
            (ToolStatus::Done, _) if !self.edits.is_empty() => &self.edits,
            (ToolStatus::Done, Some(edit)) => std::slice::from_ref(edit),
            _ => &[],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Edit {
    pub path: String,
    pub before: String,
    pub after: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Subagent {
    pub id: String,
    pub agent: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// The subagent that started it; none for the main agent's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Background {
    pub status: ToolStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlanStatus {
    Proposed,
    Approved,
    Changed,
    #[serde(untagged)]
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlanItem {
    pub id: String,
    pub plan: String,
    pub status: PlanStatus,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckpointItem {
    pub id: String,
    pub snapshot: String,
    pub at: i64,
    pub label: String,
    #[serde(flatten)]
    pub extra: Extra,
}

/// The work before it, folded into a summary when the session neared the model's window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CompactionItem {
    pub id: String,
    pub at: i64,
    /// `running`, `done` or `failed`.
    pub status: String,
    pub text: String,
    /// How many items it covers.
    pub steps: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ErrorItem {
    pub id: String,
    pub text: String,
    /// A usage limit stopped the turn, not the model or a tool.
    #[serde(default, skip_serializing_if = "is_false")]
    pub limit: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

pub(crate) fn is_false(b: &bool) -> bool {
    !b
}
