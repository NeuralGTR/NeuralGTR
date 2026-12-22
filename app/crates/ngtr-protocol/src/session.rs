//! A Code session (`CodeSession` in `web/src/lib/agent/protocol.ts`) and a change to one.

use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize};

use crate::{Extra, Item};

/// What the agent may do without asking.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    Ask,
    AutoEdit,
    FullAuto,
    Plan,
    #[serde(untagged)]
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TodoStatus {
    Pending,
    InProgress,
    Completed,
    #[serde(untagged)]
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Todo {
    pub content: String,
    pub status: TodoStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GoalStatus {
    Working,
    Checking,
    Done,
    Blocked,
    Limit,
    Stalled,
    Waiting,
    Stopped,
    #[serde(untagged)]
    Other(String),
}

/// Goal mode's state (`GoalState`): `quiet` while it runs, `reason` once it ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Goal {
    pub status: GoalStatus,
    pub objective: String,
    pub round: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// The public repository a session's cloud computer has a copy of.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cloud {
    pub repo: String,
    pub commit: String,
}

/// Tells a field that is there but `null` (`Some(None)`: it was cleared) from one that isn't there (`None`).
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::deserialize(d).map(Some)
}

/// One list of a session's fields, so a session and a change to one can't come apart.
macro_rules! session {
    (required { $($req:ident: $req_ty:ty,)* } optional { $($(#[$doc:meta])* $opt:ident: $opt_ty:ty,)* }) => {
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct Session {
            pub id: Arc<str>,
            $(pub $req: $req_ty,)*
            #[serde(default)]
            pub items: Vec<Arc<Item>>,
            $($(#[$doc])* #[serde(skip_serializing_if = "Option::is_none")] pub $opt: Option<$opt_ty>,)*
            /// What only the host uses (`claim`, `instructionBaseline`, `projectMap`, ...) and what a newer one adds.
            #[serde(flatten)]
            pub extra: Arc<Extra>,
        }

        /// The fields of a session that an event changes; the others stay as they are.
        #[derive(Debug, Clone, Default, PartialEq, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct SessionChange {
            $(pub $req: Option<$req_ty>,)*
            $(#[serde(default, deserialize_with = "present")] pub $opt: Option<Option<$opt_ty>>,)*
            #[serde(flatten)]
            pub extra: Extra,
        }

        impl Session {
            pub(crate) fn change(&mut self, change: SessionChange) {
                $(if let Some(v) = change.$req { self.$req = v; })*
                $(if let Some(v) = change.$opt { self.$opt = v; })*
                for (k, v) in change.extra {
                    // An event's items come beside its change, and a session keeps its id.
                    if k != "id" && k != "items" {
                        Arc::make_mut(&mut self.extra).insert(k, v);
                    }
                }
            }
        }
    };
}

session! {
    required {
        project_id: String,
        title: String,
        created_at: i64,
        updated_at: i64,
        todos: Vec<Todo>,
        mode: Mode,
    }
    optional {
        /// The mode to go back to after a plan is approved.
        work_mode: Mode,
        model: String,
        variant: String,
        /// The custom agent it runs as.
        agent: String,
        /// Its own git worktree, when it works in one.
        work_project_id: String,
        /// The worktree's branch.
        branch: String,
        /// The session that started this one as a helper.
        lead: String,
        /// Computer access; on unless it is `false`.
        computer: bool,
        /// Kept to this computer.
        local: bool,
        /// The automation that started it.
        automation: String,
        goal: Goal,
        /// A turn ended that you haven't looked at.
        unread: bool,
        /// How many rewinds Redo can put back.
        redo: u32,
        archived: bool,
        cloud: Cloud,
    }
}
