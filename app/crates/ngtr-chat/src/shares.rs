//! A Code session's link (`docs/product/sharing.md#code-session-links`), Settings → Models → Shared
//! (`docs/product/sharing.md#shared-models`) and what Settings → Voice offers. All are answered, not kept in the state, with
//! their lines in words already.

use serde::{Deserialize, Serialize};

use crate::Key;

/// A Code session's read-only link (`docs/product/sharing.md#code-session-links`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLink {
    pub id: String,
    /// None once an admin removed it.
    pub url: Option<String>,
    /// The changed lines are in it, not only which files changed.
    pub diffs: bool,
    /// When the session last changed, as the link shows it.
    pub session_updated_at: i64,
    /// Why an admin removed it, "none" without a reason; None while it works.
    pub removed: Option<String>,
}

/// Connections of the account shared with others, and those the user is in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelShares {
    pub owned: Vec<OwnedShare>,
    pub joined: Vec<JoinedShare>,
    /// Those that aren't shared yet.
    pub connections: Vec<Shareable>,
    /// What a new share starts with.
    pub per_day: u32,
    pub max_members: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedShare {
    pub id: String,
    pub name: String,
    pub line: String,
    /// Requests a day for each person; 0 is no limit.
    pub per_day: u32,
    /// Whoever has it can join. None while it is off.
    pub link: Option<Key>,
    pub members: Vec<JoinedShare>,
}

/// A person in a share, or a share the user is in: both are a name with a line under it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JoinedShare {
    pub id: String,
    pub name: String,
    pub line: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shareable {
    pub id: String,
    pub label: String,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VoiceChoices {
    pub voices: Vec<Choice>,
    pub languages: Vec<Choice>,
    /// The realtime model and the one that writes down what is said, when the user names none.
    pub model: String,
    pub transcribe: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    pub name: String,
}
