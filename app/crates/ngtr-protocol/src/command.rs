//! What a client asks of the host (`HostCommand` in `web/src/lib/agent/protocol.ts`).

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::item::is_false;
use crate::{Cloud, Extra, Mode, Session};

/// The commands a host takes over a connection (`COMMAND_TYPES`), without the `browser.*` ones, which this app doesn't send.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all_fields = "camelCase")]
pub enum HostCommand {
    #[serde(rename = "session.create")]
    Create { session: Arc<Session> },
    #[serde(rename = "session.delete")]
    Delete { id: Arc<str> },
    #[serde(rename = "session.set")]
    Set { id: Arc<str>, set: SessionSettings },
    /// Only before the session's first message.
    #[serde(rename = "session.cloud")]
    Cloud { id: Arc<str>, cloud: Cloud },
    /// Answered when the turn ends; a client follows the turn in its view.
    #[serde(rename = "session.send")]
    Send {
        id: Arc<str>,
        text: String,
        ctx: Box<RunContext>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        attachments: Vec<Attachment>,
        /// The slash command the user typed, when `text` is the prompt it became.
        #[serde(skip_serializing_if = "Option::is_none")]
        command: Option<String>,
        /// `text` is an objective to work toward across turns.
        #[serde(default, skip_serializing_if = "is_false")]
        goal: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        run: Option<CommandRun>,
    },
    #[serde(rename = "session.steer")]
    Steer {
        id: Arc<str>,
        text: String,
        /// Keep it for when the turn ends instead of adding it before the next step.
        #[serde(default, skip_serializing_if = "is_false")]
        queue: bool,
    },
    #[serde(rename = "session.stop")]
    Stop { id: Arc<str> },
    #[serde(rename = "session.stop-subagent")]
    StopSubagent { id: Arc<str>, tool_id: String },
    #[serde(rename = "session.mcp-app-call")]
    McpAppCall {
        id: Arc<str>,
        tool_id: String,
        tool: String,
        args: Extra,
    },
    #[serde(rename = "session.answer")]
    Answer {
        id: Arc<str>,
        /// The question it is for: the host drops an answer that comes too late.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<String>,
        approval: Approval,
        /// What a paired device says of its page: that it showed the whole call. This app isn't one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        whole: Option<bool>,
    },
    #[serde(rename = "session.approve-plan")]
    ApprovePlan { id: Arc<str>, ctx: Box<RunContext> },
    #[serde(rename = "session.rewind")]
    Rewind {
        id: Arc<str>,
        /// A checkpoint or a user message.
        item_id: String,
        project: Project,
        #[serde(skip_serializing_if = "Option::is_none")]
        restore: Option<RewindRestore>,
    },
    #[serde(rename = "session.redo")]
    Redo { id: Arc<str>, project: Project },
    #[serde(rename = "session.compact")]
    Compact { id: Arc<str>, ctx: Box<RunContext> },
    #[serde(rename = "sessions.import")]
    Import { sessions: Vec<Arc<Session>> },
    /// `AutomationInput` in `web/src/lib/agent/automations.ts`; the host checks it.
    #[serde(rename = "automation.save")]
    SaveAutomation { automation: Value },
    #[serde(rename = "automation.delete")]
    DeleteAutomation { id: String },
    #[serde(rename = "automation.run")]
    RunAutomation { id: String },
    /// `WorkspaceContext` by Code project id.
    #[serde(rename = "workspaces.set")]
    SetWorkspaces { workspaces: Extra },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Approval {
    Once,
    Always,
    Deny,
}

/// What a rewind puts back; everything when it isn't said.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RewindRestore {
    All,
    Conversation,
    Files,
}

/// The fields a client may change; only the ones that are set are sent.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SessionSettings {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Empty for the model's own settings.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    /// Empty for the default agent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub computer: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<Mode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unread: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local: Option<bool>,
}

/// A custom command's own agent and model for the turn it sends.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CommandRun {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub subagent: bool,
}

/// What a turn needs from the window that starts it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunContext {
    pub project: Project,
    pub model: String,
    /// The model's listing, as the host gave it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_info: Option<Value>,
    pub context_tokens: u64,
    pub sandbox: bool,
    /// As Node names it: `darwin`, `linux`, `win32`.
    pub platform: String,
    /// The rest: `describer`, `extra`, `media`, `workspace`.
    #[serde(flatten)]
    pub rest: Extra,
}

/// A project folder (`CodeProject`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub root: String,
    /// Off where it isn't said, as for the host: a file written by hand or long ago may leave it out.
    #[serde(default)]
    pub network: bool,
    pub added_at: i64,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A file with a message: text for documents, a data URL for pictures.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub name: String,
    pub size: u64,
    /// `text`, `pdf`, `image` or `video`.
    pub kind: String,
    pub text: String,
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}
