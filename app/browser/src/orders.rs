//! What the app tells the engine: one line of JSON each, on standard input. The first one is `Start`.
use crate::{keys::Mods, rules::Pages};
use serde::Deserialize;
use serde_json::Value;
use std::{net::SocketAddr, path::PathBuf};

/// Without a proxy there is no engine: it is the one way out for every page, so nothing opens before it is known.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Start {
    pub pages: Pages,
    pub proxy: Proxy,
    /// Chromium keeps its own files here while it runs. What pages store stays in memory.
    pub folder: PathBuf,
    /// Where websites' downloads are held, and nowhere else. Without it there are none.
    #[serde(default)]
    pub downloads: Option<PathBuf>,
    /// None are added later: no order has any, and a page has no way to.
    #[serde(default)]
    pub certificates: Certificates,
}

/// What the user's system says besides Chromium's own list of authorities, as the app read it: each a certificate in base64. Neither
/// may be left out, as a list that got lost would trust what the user doesn't.
#[derive(Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Certificates {
    pub trusted: Vec<String>,
    pub distrusted: Vec<String>,
}

/// Whether it can be one: Chromium passes over what it can't read, also in the list of those that mustn't count.
fn certificate(text: &str) -> bool {
    // A certificate starts with 0x30 and how long it is, which takes more than one byte.
    text.starts_with("MI")
        && text.len().is_multiple_of(4)
        && text
            .trim_end_matches('=')
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/".contains(&b))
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
        if !start.folder.is_absolute() || start.downloads.as_ref().is_some_and(|d| !d.is_absolute()) {
            return Err("The folder has to be a full path.");
        }
        let Certificates { trusted, distrusted } = &start.certificates;
        if !trusted.iter().chain(distrusted).all(|c| certificate(c)) {
            return Err("A certificate can't be read.");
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

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Move {
    Back,
    Forward,
    Reload,
    Stop,
}

#[derive(Deserialize)]
pub struct Given {
    pub name: String,
    pub password: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mouse {
    Moved,
    /// It isn't over the page any more.
    Left,
    Down,
    Up,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Button {
    Left,
    Middle,
    Right,
}

/// What a Mac's menu does to text, which there are no keys for in the page itself.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Edit {
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
}

/// `{"close":{"page":1}}`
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
    Go {
        page: i32,
        url: String,
    },
    Move {
        page: i32,
        to: Move,
    },
    /// The agent uses this page, or no longer does. Until then its developer tools show nobody what the page asks for or holds.
    Inspect {
        page: i32,
        on: bool,
    },
    /// A message for the page's developer tools, if `Pages::tool` lets it. With `site`, only while the page is on that one.
    Tools {
        page: i32,
        message: Value,
        site: Option<String>,
    },
    Find {
        page: i32,
        text: String,
        back: bool,
        /// The next place of the same words.
        next: bool,
    },
    FindStop {
        page: i32,
    },
    Zoom {
        page: i32,
        to: f64,
    },
    Mute {
        page: i32,
        on: bool,
    },
    /// A person's mouse, in points of the page. `button` is the one that is meant, or that is held while it moves.
    Mouse {
        page: i32,
        what: Mouse,
        x: i32,
        y: i32,
        #[serde(default)]
        button: Option<Button>,
        #[serde(default)]
        clicks: i32,
        #[serde(default)]
        mods: Mods,
    },
    Wheel {
        page: i32,
        x: i32,
        y: i32,
        across: i32,
        down: i32,
        /// A trackpad's.
        smooth: bool,
        #[serde(default)]
        mods: Mods,
    },
    /// A person's key, by its place, with what it writes when it goes down.
    Key {
        page: i32,
        code: String,
        down: bool,
        #[serde(default)]
        again: bool,
        #[serde(default)]
        text: String,
        #[serde(default)]
        mods: Mods,
        /// What it does to text on a Mac when the page has no use for it. `text` is then the letter on the key.
        #[serde(default)]
        does: Option<Edit>,
    },
    /// With `site`, only while the page is on that one.
    Edit {
        page: i32,
        what: Edit,
        #[serde(default)]
        site: Option<String>,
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
    /// Lets a download that waits go on. Its file gets this name once it is whole: one that isn't there yet, in the folder for them.
    Save {
        page: i32,
        n: u32,
        to: PathBuf,
    },
    /// Ends a download, whether it waits or runs. Nothing of it stays.
    Drop {
        page: i32,
        n: u32,
    },
    /// The user's answer to what a website asked for.
    Allow {
        page: i32,
        n: u32,
        yes: bool,
    },
    /// The name and password that the user gave for a website, or none.
    SignIn {
        page: i32,
        n: u32,
        given: Option<Given>,
    },
    Close {
        page: i32,
    },
    Quit,
}

#[cfg(test)]
mod tests {
    use super::*;

    const FOLDER: &str = if cfg!(windows) { "C:/x" } else { "/tmp/x" };

    fn start(address: &str, password: &str, folder: &str) -> Result<Start, &'static str> {
        Start::read(&format!(
            r#"{{"pages":"local","proxy":{{"address":"{address}","user":"u","password":"{password}"}},"folder":"{folder}"}}"#
        ))
    }

    #[test]
    fn it_starts_only_with_a_proxy_on_this_computer_that_asks_for_a_password() {
        assert!(start("127.0.0.1:4000", "p", FOLDER).is_ok());
        assert!(start("[::1]:4000", "p", FOLDER).is_ok());
        assert!(start("192.168.1.4:4000", "p", FOLDER).is_err());
        assert!(start("0.0.0.0:4000", "p", FOLDER).is_err());
        assert!(start("127.0.0.1:4000", "", FOLDER).is_err());
        assert!(start("127.0.0.1:4000", "p", "x").is_err());
        assert!(Start::read(r#"{"folder":"/tmp/x"}"#).is_err());
        assert!(Start::read("").is_err());
    }

    #[test]
    fn it_starts_only_with_certificates_it_can_read_and_both_lists() {
        for (certificates, fine) in [
            (r#"{"trusted":[],"distrusted":[]}"#, true),
            (r#"{"trusted":["MIIBAQ=="],"distrusted":["MIIB+/8="]}"#, true),
            (r#"{"trusted":["MIIBAQ=="]}"#, false),
            (r#"{"trusted":[],"distrusted":[],"hints":[]}"#, false),
            (r#"{"trusted":["MIIBAQ"],"distrusted":[]}"#, false),
            (r#"{"trusted":[],"distrusted":[""]}"#, false),
            (r#"{"trusted":[],"distrusted":["-----BEGIN CERTIFICATE-----"]}"#, false),
            (r#"{"trusted":[],"distrusted":["MIIB AQ="]}"#, false),
        ] {
            let line = format!(
                r#"{{"pages":"web","proxy":{{"address":"127.0.0.1:1","user":"u","password":"p"}},"folder":"{FOLDER}","certificates":{certificates}}}"#
            );
            assert_eq!(Start::read(&line).is_ok(), fine, "{certificates}");
        }
    }

    #[test]
    fn a_wrong_start_never_repeats_the_password() {
        let why = start("nowhere", "hunter2", FOLDER).err().unwrap();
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
    fn it_has_to_be_told_what_its_pages_are() {
        assert!(Start::read(r#"{"proxy":{"address":"127.0.0.1:1","user":"u","password":"p"},"folder":"/tmp/x"}"#).is_err());
        assert!(Start::read(r#"{"pages":"any","proxy":{"address":"127.0.0.1:1","user":"u","password":"p"},"folder":"/tmp/x"}"#).is_err());
    }
}
