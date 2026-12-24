//! What connects to this computer (`device-commands.ts`): Code's plugins, the user's own browser, paired phones and browsers,
//! and Local Anywhere. All of it is answered, not kept in the state, with its lines in words already.

use serde::{Deserialize, Serialize};

use crate::Key;

/// One of the answer to [`ChatCommand::CodePlugins`](crate::ChatCommand::CodePlugins).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plugin {
    pub id: String,
    pub name: String,
    pub version: Option<String>,
    pub description: Option<String>,
    pub on: bool,
    /// Why it can't be used.
    pub error: Option<String>,
    pub adds: Option<String>,
    pub from: String,
    /// Installed from here, so it can be updated and removed.
    pub source: Option<PluginSource>,
    /// Its pages for Settings.
    #[serde(default)]
    pub panels: Vec<Panel>,
}

/// A page of a plugin's own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Panel {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PluginSource {
    Npm,
    Git,
}

/// The answer to [`ChatCommand::CodeBrowser`](crate::ChatCommand::CodeBrowser), when there is one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowserLink {
    /// How it is, in a sentence.
    pub summary: String,
    pub failed: bool,
    /// Some browser is paired, connected now or not.
    pub paired: bool,
    /// To be typed into the extension, while one is being paired.
    pub code: Option<Key>,
}

/// The answer to [`ChatCommand::CodePhones`](crate::ChatCommand::CodePhones).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Phones {
    pub phones: Vec<Phone>,
    /// The relay used last.
    pub relay: String,
    /// Without the system's keychain nothing can be paired.
    pub keychain: bool,
    /// Whether browsers signed in to the account find this computer.
    pub listed: bool,
    /// The account's site; none when signed out.
    pub account: Option<String>,
    pub trust: Trust,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Phone {
    pub id: String,
    pub name: String,
    pub access: Access,
    pub line: String,
}

/// What a device may do in Code.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Watch,
    #[default]
    Steer,
    Full,
}

/// What a browser signed in to the account gets without a question.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Trust {
    #[default]
    Ask,
    Watch,
    Steer,
    Full,
}

/// The answer to [`ChatCommand::Anywhere`](crate::ChatCommand::Anywhere): this computer's models for the user's other
/// devices, and for people they invited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Anywhere {
    pub on: bool,
    pub awake: bool,
    pub trust: ModelsTrust,
    pub relay: String,
    pub keychain: bool,
    /// Browsers signed in to the account can reach this computer.
    pub account: bool,
    pub devices: Vec<OwnDevice>,
    pub guests: Vec<Guest>,
    /// How many requests a day an invite starts with.
    pub per_day: u32,
    /// The days an invite may last; none is until it is taken back.
    pub lengths: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelsTrust {
    Ask,
    Allow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnDevice {
    pub id: String,
    pub name: String,
    pub since: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guest {
    pub id: String,
    pub name: String,
    pub line: String,
    /// The time they were let in for is over.
    pub ended: bool,
    /// None is no limit.
    pub per_day: u32,
}

/// Whom an invite is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub label: String,
    pub per_day: u32,
    pub days: u32,
}

/// The answer to [`ChatCommand::Pair`](crate::ChatCommand::Pair). Whoever has the link, or its picture, can connect.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairLink {
    pub link: Key,
    /// In milliseconds since 1970.
    pub expires_at: i64,
    /// The rows of its QR code, `1` for dark, with the light edge around it.
    pub code: Vec<Key>,
}
