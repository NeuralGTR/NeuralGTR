//! What chats and Code hand each other: **Continue in Code** (`docs/product/web.md#continue-in-code`), and side questions
//! about a Code session (`docs/product/code.md#side-questions-in-code`).

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Handoff {
    /// Another one is another request, whose goal takes the place of what was typed.
    pub id: String,
    /// "menu", or "tool" when the model suggests it.
    pub via: String,
    pub goal: String,
    pub include: bool,
    /// How many of the chat's messages go along, with how many files.
    pub messages: usize,
    pub files: usize,
    /// None while they are read.
    pub projects: Option<Vec<Folder>>,
    pub project: Option<String>,
    pub busy: bool,
    pub error: Option<String>,
}

/// A project of Code to pick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub root: String,
}

/// A Code session to make in `project`, and its first message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HandedOff {
    pub project: String,
    pub text: String,
    /// As Code's messages have them.
    pub attachments: Vec<Value>,
}

/// The open panel with a side question.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SideQuestion {
    /// The session it is about.
    pub session: String,
    pub status: SideStatus,
    pub quote: String,
    pub question: String,
    pub answer: String,
    pub stopped: bool,
    pub error: Option<String>,
    /// The quote and the question as a message for the agent.
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SideStatus {
    Open,
    Asking,
    Answered,
    Failed,
}
