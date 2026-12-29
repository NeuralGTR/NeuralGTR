//! What is decided for this computer, as Settings show it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Something the user doesn't want to be asked about again (docs/product/code.md#remembered-approvals).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Remembered {
    /// These two go back as they came with [`ApprovalsForget`](crate::ChatCommand::ApprovalsForget).
    pub kind: String,
    pub value: Value,
    pub key: String,
    pub label: String,
}

/// An organization's managed policy (docs/product/code.md#managed-policy).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Policy {
    /// Where its file is.
    pub path: String,
    /// What it fixes, or why it can't be read, which turns everything off.
    pub lines: Vec<String>,
    pub unreadable: bool,
}
