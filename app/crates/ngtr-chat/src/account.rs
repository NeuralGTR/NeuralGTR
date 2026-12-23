//! The account's sections in Settings (`web/src/lib/workspace/account-commands.ts`): asked for when one opens, never in the
//! state. The service checks every change; what must not be printed is a [`Key`].

use serde::{Deserialize, Serialize};

use crate::Key;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountPage {
    pub id: String,
    pub name: String,
    pub email: String,
    pub since: String,
    pub badges: Vec<Badge>,
    /// False for an account made with Google: a change is then confirmed on the service's site.
    pub has_password: bool,
    /// What to do about an address that isn't confirmed yet.
    pub unconfirmed: Option<String>,
    /// The connected Google account's address.
    pub google: Option<String>,
    pub passkeys: Vec<Passkey>,
    /// When the password was last changed, and what a new one needs.
    pub password: String,
    pub password_rule: String,
    pub two_factor: bool,
    pub two_factor_hint: String,
    pub devices: Vec<SignedInDevice>,
    pub usage: AccountUsage,
    /// The service's address, for what is only done there: a passkey, Google.
    pub site: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Badge {
    pub words: String,
    pub strong: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Passkey {
    pub id: String,
    pub name: String,
    pub synced: bool,
    pub line: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignedInDevice {
    pub id: String,
    pub name: String,
    pub line: String,
    pub admin: bool,
    pub current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountUsage {
    pub stats: Vec<Stat>,
    /// Model time on the hosted models; empty when there is no allowance.
    pub allowance: Vec<Allowance>,
    /// How much of today's limit is used, in percent; none without a limit.
    pub today: Option<serde_json::Number>,
    /// The last 30 days, oldest first.
    pub days: Vec<UsageDay>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stat {
    pub label: String,
    pub value: String,
    pub hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Allowance {
    pub label: String,
    /// In percent.
    pub used: u32,
    pub words: String,
    pub frees: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsageDay {
    pub day: String,
    pub requests: u64,
    pub words: String,
}

/// What happened on the account: a sign-in, a failed attempt, a change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountEvent {
    pub id: u64,
    pub name: String,
    pub line: String,
    #[serde(default)]
    pub new_device: bool,
    #[serde(default)]
    pub by_staff: bool,
}

/// How a change to the account went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountChanged {
    pub said: Option<String>,
    pub error: Option<String>,
    /// The service wants a fresh Google sign-in first, which happens on its site.
    #[serde(default)]
    pub confirm: bool,
    /// The account after it; none when it couldn't be read again.
    pub account: Option<AccountPage>,
    /// To show once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup: Option<AppKey>,
    /// New recovery codes, to show once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codes: Option<Vec<Key>>,
}

/// For an authenticator app: the key by hand, and the link that adds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppKey {
    pub key: Key,
    pub link: Key,
}

/// A step of two-step sign-in's settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "lowercase")]
pub enum TwoStep {
    /// Answers the key for an authenticator app.
    Setup {
        #[serde(default)]
        password: Key,
    },
    /// Turns it on with a code of the app; answers the recovery codes.
    Enable { code: Key },
    /// New recovery codes in place of the old ones.
    Recovery {
        #[serde(default)]
        password: Key,
    },
    Disable {
        #[serde(default)]
        password: Key,
    },
}
