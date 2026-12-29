//! What the Code window shows, worked out from a [`HostView`](ngtr_protocol::HostView) (docs/product/desktop-core.md#the-session-models):
//! the session list, a session's transcript rows, what it is doing, and what changed since the last look. Pure functions
//! over plain data. They give facts, never words: the interface has the words, in the user's language.

mod activity;
mod changes;
mod files;
mod list;
mod search;
mod stats;
mod subagents;
mod tabs;
pub mod terminal;
mod transcript;

pub use activity::{Activity, activity};
pub use changes::{TextChange, first_change, text_change};
pub use files::{ChangedFile, files_by_turn, folders};
pub use list::{ListedSession, session_list};
pub use search::{HitField, SessionHit, display_path, search_sessions, session_files};
pub use stats::{Stats, stats};
pub use subagents::{SubagentNode, SubagentState, subagents, working};
pub use tabs::{MAX_TABS, Tabs, TabsEvent};
pub use transcript::{Row, Working, quiet_run, transcript};
