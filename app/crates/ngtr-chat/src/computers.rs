//! Settings → Models → Your computers (`docs/product/local-anywhere.md#on-the-other-device`): the other computers whose models
//! are used here, in words already. Their keys, rooms and links stay with the host.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Computers {
    pub list: Vec<Computer>,
    pub join: Joining,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Computer {
    pub id: String,
    /// Its id in the account, when it was asked through it.
    pub account: Option<String>,
    pub name: String,
    pub reach: Reached,
    /// How it is, in words.
    pub line: String,
    /// Its models, and what a guest was given.
    pub about: Vec<String>,
}

/// Whether a computer answered lately.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reached {
    Idle,
    Connecting,
    Live,
    Away,
    /// One a newer host has.
    #[serde(other)]
    Other,
}

/// Connecting one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Joining {
    #[default]
    Idle,
    /// `account`: its id there, when it was asked through the account; `code`: the digits its question shows.
    Asking {
        account: Option<String>,
        code: Option<String>,
    },
    Connected {
        line: String,
    },
    Failed {
        error: String,
    },
}

/// A computer of the account that is on and offers its models.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OtherComputer {
    pub id: String,
    pub name: String,
}
