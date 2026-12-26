//! The browser engine isn't in the app's package: it is fetched when it is first needed (docs/product/desktop-core.md#fetching-the-engine).
//! It comes in two parts, Chromium and our own small one, so that most updates are small. What each has to be was fixed when the
//! app was built, file by file: the server that gives them is never trusted, nor is what lies on the disk.

mod download;
mod fetch;
mod files;
mod pins;
mod state;
mod unpack;

pub use fetch::{Fetch, Program};
pub use pins::{Config, Part, Pins};
pub use state::{Event, State, Wait, Why};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("What this build says of the engine makes no sense.")]
    Pins,
    #[error("This app was built with a trial build of the browser engine, which a package can't use.")]
    Trial,
    #[error("The engine's address must be https.")]
    Address,
    #[error("The server couldn't be reached: {0}")]
    Network(String),
    #[error("The server doesn't have the file ({0}).")]
    Missing(u16),
    #[error("It isn't the file that this app was built for.")]
    Changed,
    #[error("The folder {0} isn't only this user's.")]
    NotOurs(String),
    #[error("The disk needs {0} free bytes.")]
    Full(u64),
    #[error("It was cancelled.")]
    Cancelled,
    /// Nothing is asked of the server until the user wants it again.
    #[error("It came to nothing before: {0:?}")]
    Before(Why),
    #[error("The engine couldn't be written: {0}")]
    Io(#[from] std::io::Error),
}
