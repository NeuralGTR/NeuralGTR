use std::path::PathBuf;

use thiserror::Error;

/// Why there is no connection to the host. The words are for logs and terminals; an interface shows its own by variant.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum LinkError {
    /// It was there and is gone.
    #[error("The connection to the host was lost.")]
    Dropped,
    #[error("The host can't be reached: {0}")]
    Unreachable(String),
    /// It connected, then said nothing for too long.
    #[error("The host doesn't answer.")]
    Silent,
    /// The host couldn't give its sessions.
    #[error("The host couldn't say what it has: {0}")]
    NotCaughtUp(String),
    /// The address or the key is wrong.
    #[error("{0}")]
    Refused(String),
    #[error("The host speaks {host}, this app {}. Update the older one.", ngtr_protocol::PROTOCOL)]
    WrongProtocol { host: String },
    /// Going on without the message would show something false.
    #[error("The host sent something this app can't read: {0}")]
    Unreadable(String),
    #[error("The program that runs the host isn't at {}.", .0.display())]
    MissingRuntime(PathBuf),
    #[error("The host's own file isn't at {}.", .0.display())]
    MissingHost(PathBuf),
    #[error("The host couldn't be started: {0}")]
    CantStart(String),
    /// The host process ended by itself. `log` is the end of what it wrote to stderr.
    #[error("The host stopped by itself ({}).{}", .code.map_or("ended by a signal".to_owned(), |c| format!("exit code {c}")), after(.log))]
    Exited { code: Option<i32>, log: String },
}

fn after(log: &str) -> String {
    if log.is_empty() { String::new() } else { format!("\n{log}") }
}

impl LinkError {
    /// Whether trying again can't help until something else changes.
    pub fn is_final(&self) -> bool {
        match self {
            LinkError::Refused(_)
            | LinkError::WrongProtocol { .. }
            | LinkError::Unreadable(_)
            | LinkError::MissingRuntime(_)
            | LinkError::MissingHost(_)
            | LinkError::CantStart(_) => true,
            LinkError::Dropped | LinkError::Unreachable(_) | LinkError::Silent | LinkError::NotCaughtUp(_) | LinkError::Exited { .. } => {
                false
            }
        }
    }
}

/// Why a command has no answer.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum CommandError {
    /// It wasn't sent.
    #[error("Not connected to the host.")]
    NotConnected,
    /// It was sent and the connection went before the answer: the host may have done it. The view says so once it is
    /// current again. A turn goes on in `ngtr serve`.
    #[error("The connection was lost before the host answered.")]
    Lost,
    /// The host's own words.
    #[error("{0}")]
    Refused(String),
    /// The host drops a message this large without an answer, so it wasn't sent.
    #[error("The message is too large to send.")]
    TooLarge,
    #[error("The host answered with something this app can't read: {0}")]
    Unreadable(String),
}
