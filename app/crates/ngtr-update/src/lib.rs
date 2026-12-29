//! Updates of the native app (docs/product/desktop-core.md#updates): it reads a release signed with our key, downloads the
//! file for this computer, checks it against what was signed, and puts it in place when the app has ended.
//!
//! Whatever isn't right stops it, and the app that is there stays: the server that gives the files is never trusted, only
//! the key built into the app.

mod place;
mod release;
#[cfg(target_os = "macos")]
mod settle;
mod state;
mod updater;

pub use release::{Artifact, Release};
pub use state::{By, Event, State};
pub use updater::{Config, Found, Ready, Updater, Updates};

/// Starts the app again, once this one has let go of its data folder.
pub use place::Restart;
#[cfg(target_os = "macos")]
pub use settle::{Settle, Settled};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("The update address must be https.")]
    Address,
    #[error("The update key isn't one.")]
    Key,
    #[error("The update server couldn't be reached: {0}")]
    Network(String),
    #[error("The update server's answer wasn't understood.")]
    Unreadable,
    #[error("The update isn't signed by NeuralGTR.")]
    Signature,
    #[error("The update is for another app.")]
    OtherApp,
    #[error("The download isn't the file that was signed.")]
    Changed,
    #[error("This copy can't replace itself.")]
    Place,
    #[error("The new app isn't what it should be: {0}")]
    NotTheApp(&'static str),
    #[error("The update couldn't be written: {0}")]
    Io(#[from] std::io::Error),
}
