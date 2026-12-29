//! Starts a program in a Windows AppContainer without any right, on a window station and a desktop where it can draw. From in there nothing on the
//! network and no other program of this computer is reached. There is no other way to start it: when a step fails, nothing is started.

#[cfg(windows)]
mod locked;
#[cfg_attr(not(windows), allow(dead_code))]
mod rights;
#[cfg(windows)]
mod start;
#[cfg(windows)]
mod station;

#[cfg(windows)]
pub use locked::locked;
#[cfg(windows)]
pub use start::{Container, Started, pass};

use std::fmt;
use std::io;

/// Why nothing was started.
#[derive(Debug)]
pub enum Refused {
    Container(String),
    OwnStation(io::Error),
    Station(io::Error),
    StationsRights(io::Error),
    Entry(io::Error),
    Desktop(String),
    /// A folder that the program has to read or write in there.
    Folder(String),
    /// What ends all of it together with this program.
    Job(String),
    Start(String),
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("Windows doesn't lock the engine in, so it isn't started: ")?;
        match self {
            Refused::Container(why) => write!(f, "there is no container ({why})"),
            Refused::OwnStation(why) => write!(f, "the rights of the user's window station can't be read ({why})"),
            Refused::Station(why) => write!(f, "the session's window station can't be opened ({why})"),
            Refused::StationsRights(why) => write!(f, "the rights of the session's window station can't be read ({why})"),
            Refused::Entry(why) => write!(f, "the container can't be let onto the session's window station ({why})"),
            Refused::Desktop(why) => write!(f, "there is no desktop for it ({why})"),
            Refused::Folder(why) => write!(f, "it can't be given its folder ({why})"),
            Refused::Job(why) => write!(f, "nothing would end it with the app ({why})"),
            Refused::Start(why) => write!(f, "it doesn't start in the container ({why})"),
        }
    }
}

impl std::error::Error for Refused {}
