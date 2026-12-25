//! What the app tells the engine: one line of JSON each, on standard input. The first one is `Start`.
use serde::Deserialize;
use serde_json::value::RawValue;
use std::{net::SocketAddr, path::PathBuf};

/// Without a proxy there is no engine: it is the one way out for every page, so nothing opens before it is known.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Start {
    pub proxy: Proxy,
    /// Chromium keeps its own files here while it runs. What pages store stays in memory.
    pub folder: PathBuf,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Proxy {
    pub address: SocketAddr,
    pub user: String,
    pub password: String,
}

impl Start {
    /// The errors never repeat the line, as the proxy's password is in it.
    pub fn read(line: &str) -> Result<Self, &'static str> {
        let start: Self = serde_json::from_str(line).map_err(|_| "The first line has to say which proxy and which folder to use.")?;
        if !start.proxy.address.ip().is_loopback() {
            return Err("The proxy has to be on this computer.");
        }
        if start.proxy.password.is_empty() {
            return Err("The proxy has to ask for a password.");
        }
        if !start.folder.is_absolute() {
            return Err("The folder has to be a full path.");
        }
        Ok(start)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub struct Size {
    /// In pixels.
    pub width: u32,
    pub height: u32,
    /// How many pixels a point has.
    pub scale: f32,
}

impl Size {
    /// A picture has at least one pixel and at most what the app takes, whatever was asked for.
    pub fn sound(self) -> Self {
        let scale = if self.scale.is_finite() { self.scale.clamp(0.5, 8.0) } else { 1.0 };
        Self {
            width: self.width.clamp(1, 8192),
            height: self.height.clamp(1, 8192),
            scale,
        }
    }
    /// In points, as Chromium counts. Rounded up, so that the picture fills its place.
    pub fn points(self) -> (i32, i32) {
        let points = |pixels: u32| (pixels as f32 / self.scale).ceil().max(1.0) as i32;
        (points(self.width), points(self.height))
    }
}

/// `{"close":{"page":1}}`: named from outside, as serde can't hand a message on as it is from within a tagged one.
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Order {
    /// Opens an empty page. `ask` comes back with its number.
    Open {
        ask: u32,
        size: Size,
    },
    Size {
        page: i32,
        size: Size,
    },
    Focus {
        page: i32,
        on: bool,
    },
    /// A page that isn't seen draws nothing.
    Hide {
        page: i32,
        on: bool,
    },
    /// A message for the page's developer tools, as it is: addresses, input, and everything the agent's tools do.
    Tools {
        page: i32,
        message: Box<RawValue>,
    },
    /// What an input method is putting together, with the part of it that is chosen, in UTF-16 units. Nothing ends it.
    Compose {
        page: i32,
        text: String,
        from: u32,
        to: u32,
    },
    /// Text that is finished, from an input method or a key.
    Write {
        page: i32,
        text: String,
    },
    Close {
        page: i32,
    },
    Quit,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(address: &str, password: &str, folder: &str) -> Result<Start, &'static str> {
        Start::read(&format!(
            r#"{{"proxy":{{"address":"{address}","user":"u","password":"{password}"}},"folder":"{folder}"}}"#
        ))
    }

    #[test]
    fn it_starts_only_with_a_proxy_on_this_computer_that_asks_for_a_password() {
        assert!(start("127.0.0.1:4000", "p", "/tmp/x").is_ok());
        assert!(start("[::1]:4000", "p", "/tmp/x").is_ok());
        assert!(start("192.168.1.4:4000", "p", "/tmp/x").is_err());
        assert!(start("0.0.0.0:4000", "p", "/tmp/x").is_err());
        assert!(start("127.0.0.1:4000", "", "/tmp/x").is_err());
        assert!(start("127.0.0.1:4000", "p", "x").is_err());
        assert!(Start::read(r#"{"folder":"/tmp/x"}"#).is_err());
        assert!(Start::read("").is_err());
    }

    #[test]
    fn a_wrong_start_never_repeats_the_password() {
        let why = start("nowhere", "hunter2", "/tmp/x").err().unwrap();
        assert!(!why.contains("hunter2"));
    }

    #[test]
    fn a_size_is_never_empty_or_endless() {
        let size = |width, height, scale| Size { width, height, scale }.sound();
        assert_eq!(size(0, 0, 0.0).points(), (2, 2));
        assert_eq!(size(u32::MAX, 10, f32::NAN).points(), (8192, 10));
        assert_eq!(size(2000, 1401, 2.0).points(), (1000, 701));
    }

    #[test]
    fn a_message_for_the_developer_tools_goes_on_as_it_is() {
        let line = r#"{"tools":{"page":3,"message":{"id":1,"method":"Page.enable","params":{"n":1e400}}}}"#;
        let Ok(Order::Tools { page: 3, message }) = serde_json::from_str(line) else {
            panic!("not read")
        };
        assert_eq!(message.get(), r#"{"id":1,"method":"Page.enable","params":{"n":1e400}}"#);
    }
}
