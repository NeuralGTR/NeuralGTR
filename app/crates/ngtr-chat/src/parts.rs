//! What comes whole when it changes (`ChatParts` in `web/src/lib/workspace/protocol.ts`).

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Attachment, Extra, SharedInfo, is_false};

/// The settings, as saved. The ones the app draws have a field; the rest are in `extra` under their own names, and a
/// change is sent as only what changes ([`ChatCommand::Settings`](crate::ChatCommand::Settings)).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub model: String,
    pub web_search: bool,
    pub think: bool,
    pub research: bool,
    /// "enter" or "mod-enter".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub send_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub presets: Option<Vec<Preset>>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// What has a keyboard shortcut, in the order Settings lists them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shortcuts {
    pub mac: bool,
    pub list: Vec<Shortcut>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shortcut {
    pub id: String,
    /// `mod+shift+k`: "mod" is ⌘ on a Mac and Ctrl elsewhere, a key by the place it has on the keyboard.
    pub keys: Option<String>,
    /// Other keys that do the same, while the default ones are kept.
    pub also: Vec<String>,
    /// The caps to draw.
    pub shown: Vec<String>,
    /// The user's own, or taken off by them.
    pub own: bool,
}

/// A model saved under a name of its own.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub model: String,
    #[serde(flatten)]
    pub extra: Extra,
}

/// How a model is named and where it runs, as the picker shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelName {
    pub title: String,
    /// "device", "anywhere" (another of the user's computers), "provider" (the user's own) or "hosted"; "missing" for a chosen model that can't be reached or is gone.
    pub place: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    /// What the id of any model of that provider begins with, also of one that isn't listed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    /// One line on what it is good at.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blurb: Option<String>,
    /// The uses it ranks highest for of the models on offer: "chat", "coding", "vision".
    pub best: Vec<String>,
    /// How it ranks for each of them it has a rank for.
    pub ranks: IndexMap<String, f64>,
    pub fast: bool,
    pub facts: Vec<Fact>,
    /// How open it is, a line for each tag.
    #[serde(default)]
    pub tags: String,
    /// How hard it can be told to think.
    #[serde(default)]
    pub efforts: Vec<String>,
}

/// Something worth saying about a model, and what it means.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fact {
    pub label: String,
    pub note: String,
}

/// A row of the open chat: a message, or a run of tool calls folded into one quiet line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub id: String,
    /// The messages in it, by their place.
    pub at: Vec<usize>,
    /// It goes on with the turn of the row before it: set close to it.
    pub joined: bool,
    /// More of the turn follows: a reply leaves its actions to the turn's last one.
    pub goes_on: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<RowTools>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RowTools {
    pub words: String,
    pub failed: usize,
    pub running: bool,
}

/// One of our own themes or a plugin's: its colours by their names in `globals.css`, as `#rrggbb` or `#rrggbbaa`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Palette {
    pub id: String,
    /// What its plugin calls it; ours are named in the catalog.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// "light" or "dark".
    pub base: String,
    pub colors: IndexMap<String, String>,
}

/// How the app looks and reads; it follows the account.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Look {
    /// "system", "light" or "dark".
    pub theme: String,
    /// One of our own themes on top of it, by id.
    pub look: Option<String>,
    /// "auto", or a language of the app. It takes effect at the next start.
    pub language: String,
}

impl Default for Look {
    fn default() -> Look {
        Look {
            theme: "system".to_owned(),
            look: None,
            language: "auto".to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Model {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub vision: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub video: bool,
    /// The user's own connection that serves it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<Value>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub files: Vec<Attachment>,
    /// The knowledge bases its chats search.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub knowledge: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub code: Vec<CodeLink>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shared: Option<SharedInfoOfProject>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// A Code session of a linked folder on one of the account's computers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSession {
    pub id: String,
    pub title: String,
    pub updated_at: i64,
    /// The computer's id and name, and the folder's name there.
    pub computer: String,
    pub computer_name: String,
    pub folder: String,
}

/// A Code project on a computer, linked to a project of the chats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLink {
    pub computer: String,
    pub computer_name: String,
    pub project: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedInfoOfProject {
    pub id: String,
    pub role: String,
    pub owner_name: String,
    pub members: u32,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub id: String,
    pub text: String,
    pub created_at: i64,
    /// "identity", "preference", "work", "project", "relationship" or "other".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Knowledge {
    pub bases: Vec<KnowledgeBase>,
    /// Documents being read, by base.
    pub reading: indexmap::IndexMap<String, u32>,
    pub error: Option<String>,
    /// Documents whose text is still on its way from the account.
    pub missing: u32,
    pub sync_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeBase {
    pub id: String,
    pub name: String,
    pub sources: Vec<KnowledgeSource>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub sync: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeSource {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub chars: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// Scheduled chats: "off" where the service doesn't offer them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Schedules {
    /// "off", "loading", "ready" or "failed".
    pub status: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub schedules: Vec<Schedule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// None until the service has said them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<ScheduleLimits>,
    /// The models that can run on one: not those reached only from this computer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<String>,
    /// The time zone here, by its name, and Sunday to Saturday.
    #[serde(default)]
    pub tz: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub days: Vec<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleLimits {
    pub schedules: usize,
    pub runs_per_day: usize,
}

impl Schedules {
    /// Whether the app offers them: only once the service said it runs them.
    pub fn offered(&self) -> bool {
        self.status == "ready" || (self.status == "failed" && self.limits.is_some())
    }
}

impl Default for Schedules {
    fn default() -> Schedules {
        Schedules {
            status: "off".to_owned(),
            schedules: Vec::new(),
            error: None,
            limits: None,
            models: Vec::new(),
            tz: String::new(),
            days: Vec::new(),
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub id: String,
    pub chat_id: String,
    pub title: String,
    pub prompt: String,
    pub model: String,
    pub search: bool,
    pub cadence: Value,
    /// The time zone its hours are in.
    pub tz: String,
    /// "Every day at 08:00", and "Fri, Jan 2, 08:00 AM", in the user's language.
    pub often: String,
    pub next: Option<String>,
    pub paused: bool,
    pub next_run_at: Option<i64>,
    pub last_error: String,
    #[serde(flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AccountStatus {
    /// Until the first answer.
    #[default]
    Loading,
    SignedOut,
    /// The browser is open, for the user to approve there.
    Waiting,
    SignedIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub status: AccountStatus,
    /// The service's address, as the user sees it.
    pub host: String,
    pub mode: Option<String>,
    pub user: Option<User>,
    /// The email the app is signed in with while the service doesn't say who that is: nothing syncs until it answers.
    #[serde(default)]
    pub unanswered: Option<String>,
    pub error: Option<String>,
    /// Without a keychain a sign-in lasts until the app quits.
    pub keychain: bool,
    /// The service's message to everyone.
    pub announcement: String,
    /// What the user keeps out of the account: "providers", "sync", "schedules", "sharing".
    pub off: Vec<String>,
    /// Chats can be shared, once signed in; and projects too.
    #[serde(default)]
    pub sharing: bool,
    pub shared_projects: bool,
    /// Connections can be shared with other accounts.
    #[serde(default)]
    pub shared_models: bool,
    pub sync: Sync,
}

impl Default for Account {
    fn default() -> Account {
        Account {
            status: AccountStatus::Loading,
            host: String::new(),
            mode: None,
            user: None,
            unanswered: None,
            error: None,
            keychain: true,
            announcement: String::new(),
            off: Vec::new(),
            sharing: false,
            shared_projects: false,
            shared_models: false,
            sync: Sync::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub email: String,
    pub name: String,
    #[serde(default)]
    pub picture: Option<Blend>,
    /// Of an administrator of the service.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub admin: Option<Admin>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Admin {
    /// Where the service's console is, when it has one.
    pub console: Option<String>,
}

/// An account's picture: a colour all over, a light one on one side and a deep one opposite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Blend {
    pub colors: [String; 3],
    /// Where the light side is, in degrees.
    pub angle: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sync {
    /// "off", "idle", "syncing" or "error".
    pub status: String,
    pub at: Option<i64>,
    pub error: Option<String>,
    /// Chats too long to be kept in the account.
    pub too_big: u32,
    pub usage: Option<SyncUsage>,
}

impl Default for Sync {
    fn default() -> Sync {
        Sync {
            status: "off".to_owned(),
            at: None,
            error: None,
            too_big: 0,
            usage: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncUsage {
    pub items: u64,
    pub bytes: u64,
    /// "3.4 MB".
    pub size: String,
}

/// A message waiting for the reply being written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Queued {
    pub id: String,
    pub text: String,
    pub attachments: Vec<Attachment>,
}

/// The document beside the chat.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Canvas {
    pub title: String,
    pub language: String,
    pub content: String,
    /// How many of the model's edits can be undone.
    pub versions: usize,
    pub open: bool,
    /// What it is called as a file.
    pub file: String,
    /// The quick edits it offers: "grammar", "bugs", ...
    pub quick: Vec<String>,
}

/// The composer's figures for the open chat.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Meter {
    pub context: ContextUsed,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_length: Option<u64>,
    pub usage: Usage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spend: Option<Spend>,
    /// The older turns go as a summary.
    pub summarized: bool,
    /// The next message goes to another model than the last reply's.
    pub switched: Option<Switched>,
    /// What the chat came to so far, in words.
    pub total: Option<String>,
    /// The meter's card: what each line is, and its value.
    pub rows: Vec<(String, String)>,
    /// The names of the knowledge bases the next message searches, and all of them as words.
    pub bases: Vec<String>,
    pub searched: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct ContextUsed {
    pub used: f64,
    pub exact: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    pub replies: u32,
    pub input: f64,
    pub output: f64,
    pub estimated: bool,
    /// US dollars; none when no reply had a price.
    pub cost: Option<f64>,
    pub unpriced: u32,
}

/// US dollars on the user's own keys.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Spend {
    pub chat: f64,
    pub day: f64,
    /// The limit that is reached: "chat" or "day".
    pub reached: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Switched {
    /// "local", "provider" or "ours".
    #[serde(rename = "where")]
    pub place: String,
    pub tokens: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
}

impl SharedInfo {
    pub fn is_owner(&self) -> bool {
        self.role == "owner"
    }
}

/// A reply of the open chat that hasn't started.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Wait {
    /// Another wait, whose clock starts anew, has another one.
    pub key: String,
    /// Said instead of a step: it tries again soon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry: Option<String>,
    /// In order; before the first, and while a search shows how it goes, nothing is said.
    pub steps: Vec<WaitStep>,
}

/// What is said from this many milliseconds into the wait.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaitStep {
    pub after: u32,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Voice mode, in words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Voice {
    /// Off once it `failed`: `title` is why.
    pub status: VoiceStatus,
    pub title: String,
    pub note: Option<String>,
    /// What the user said last.
    pub heard: String,
    pub failed: bool,
    /// The user may cut in by talking.
    #[serde(rename = "talkOver")]
    pub talk_over: bool,
    /// Where the recording goes.
    pub place: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VoiceStatus {
    Off,
    Starting,
    Listening,
    Hearing,
    Transcribing,
    Thinking,
    Speaking,
}
