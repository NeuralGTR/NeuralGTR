//! The apps a model can use (docs/product/connectors.md), as `ConnectorsView` in `web/src/lib/workspace/protocol.ts` has
//! them. The host never says a server's whole address or its headers: a token may be in them.

use serde::{Deserialize, Serialize};

use crate::Tile;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connectors {
    /// None until [`ChatCommand::ConnectorsLoad`](crate::ChatCommand::ConnectorsLoad).
    pub servers: Option<Vec<Connector>>,
    /// Why the file they are in couldn't be read.
    pub load_error: Option<String>,
    pub state: Connecting,
    /// The one whose place is being changed.
    pub placing: Option<String>,
    pub place_error: Option<String>,
    pub apps: McpApps,
}

/// A remote MCP server of the user's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connector {
    /// What its commands call it.
    pub name: String,
    /// Whose it is in the directory, if it is there.
    pub id: Option<String>,
    pub title: String,
    pub host: String,
    pub place: ConnectorPlace,
    /// It may sign in with an account of its own.
    pub signs_in: bool,
    pub signed_in: bool,
    pub needs_sign_in: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectorPlace {
    Device,
    /// Its name and address are in the account.
    Account,
    /// And its sign-in.
    AccountSignin,
}

/// One is connected or removed at a time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Connecting {
    Idle { attempt: u32 },
    Working { attempt: u32, name: String, step: ConnectStep },
    Failed { attempt: u32, name: String, error: String },
}

impl Default for Connecting {
    fn default() -> Self {
        Connecting::Idle { attempt: 0 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectStep {
    Saving,
    /// The browser is open on its sign-in.
    SigningIn,
    Removing,
}

/// Whether MCP servers may show pages of their own.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpApps {
    /// None until it was read.
    pub on: Option<bool>,
    pub error: Option<String>,
}

/// One of the directory.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorOffer {
    pub id: String,
    pub name: String,
    pub auth: ConnectorAuth,
    /// "work", "code", "docs", "business", "files" or "search".
    pub category: String,
    /// Where a token is made.
    pub make_token: Option<String>,
    pub tile: Tile,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConnectorAuth {
    OAuth,
    /// Needs one the user makes on its site.
    Token,
    None,
}
