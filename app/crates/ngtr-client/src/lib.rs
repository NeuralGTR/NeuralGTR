//! A client for `agent-protocol/v1` (docs/product/desktop-core.md#the-client): it connects, catches up from the last event
//! it has, keeps the view current and sends commands. How it reaches the host is a [`Connector`]: [`ServeConnector`] for
//! `ngtr serve`, `ngtr-host`'s for a host process it starts itself.
//!
//! The connection runs as one tokio task. Everything here can be used from any thread and any executor, so an interface
//! needs no tokio of its own beyond the runtime the task was started on.

mod client;
mod core;
mod driver;
mod error;
mod link;
mod own;
mod serve;
mod state;

pub use client::{Client, Reply};
pub use core::{Core, Step};
pub use error::{CommandError, LinkError};
pub use link::{Connector, Link};
pub use own::{FromHost, Question};
pub use serve::ServeConnector;
pub use state::{Event, Retry, State, transition};
