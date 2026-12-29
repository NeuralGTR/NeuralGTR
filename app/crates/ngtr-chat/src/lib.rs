//! `chat-protocol/v1` (docs/product/desktop-core.md#chats-settings-and-accounts) for the native app: the user's chats,
//! settings, projects, memories and account, which the web app's own code keeps in the app's host
//! (`web/src/lib/workspace/`). A client asks for the [`ChatState`] once (`chat:state`), folds each [`ChatEvent`]
//! (`chat:event`) into it, asks again after `chat:reset`, and sends [`ChatCommand`]s (`chat:command`). Plain data and
//! pure functions. What a newer host adds is kept in `extra` or passed over, never an error.

mod account;
mod code;
mod command;
mod computers;
mod connectors;
mod control;
mod devices;
mod event;
mod handoff;
mod local;
mod message;
mod parts;
mod shares;
mod state;

pub use account::*;
pub use code::*;
pub use command::*;
pub use computers::*;
pub use connectors::*;
pub use control::*;
pub use devices::*;
pub use event::{ChatEvent, Part, TextField};
pub use handoff::*;
pub use local::*;
pub use message::*;
pub use parts::*;
pub use shares::*;
pub use state::{ChatInfo, ChatState, SharedInfo};

/// The calls and notices of the app's host.
pub const STATE: &str = "chat:state";
pub const COMMAND: &str = "chat:command";
pub const EVENT: &str = "chat:event";
/// The chats started again (signed in or out): ask for the state anew, and pass over events until it is there.
pub const RESET: &str = "chat:reset";

/// Fields this version doesn't know, kept as they came.
pub type Extra = serde_json::Map<String, serde_json::Value>;

fn is_false(v: &bool) -> bool {
    !v
}
