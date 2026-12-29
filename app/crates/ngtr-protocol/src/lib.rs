//! `agent-protocol/v1` (docs/product/agent-host.md#the-protocol) for the native app: the same messages as
//! `web/src/lib/agent/protocol.ts` and `wire.ts`, and the view a client keeps by folding events into it. Plain data and
//! pure functions. `app/fixtures/` holds messages and views recorded from the TypeScript code; the tests replay them here.
//!
//! The protocol only grows within `v1`, so what a newer host adds is never an error: unknown fields are kept in `extra`,
//! an unknown item is `Item::Other`, and an unknown event only moves the view's `seq`.

mod command;
mod item;
mod native;
mod session;
mod terminal;
mod view;
mod wire;

pub use command::{Approval, Attachment, CommandRun, HostCommand, Project, RewindRestore, RunContext, SessionSettings};
pub use item::*;
pub use native::*;
pub use session::{Cloud, Goal, GoalStatus, Mode, Session, SessionChange, Todo, TodoStatus};
pub use terminal::{TerminalEvent, TerminalScreen, TerminalSnapshot};
pub use view::{Automation, HostEvent, HostView, ItemsChange, Pending, Run};
pub use wire::{Caught, ClientMessage, MAX_MESSAGE, PROTOCOL, ServerMessage, Unreadable, parse_message};

/// Fields this version doesn't know, or that only the host uses, kept as they came.
pub type Extra = serde_json::Map<String, serde_json::Value>;
