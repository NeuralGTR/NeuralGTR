//! What the app tells the engine: one line of JSON each, on standard input. The first one is `Start`.
use crate::{extensions::Extension, keys::Mods, rules::Pages};
use serde::{Deserialize, Deserializer, Serialize};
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
    /// What the user reads, first the one they like best ("de-DE"), for websites that are there in more than one.
    #[serde(default)]
    pub languages: Vec<String>,
    /// None are added later: no order has any, and a page has no way to.
    #[serde(default)]
    pub certificates: Certificates,
    /// Websites' cookies of last time. Without it nothing is kept, and no cookie leaves the engine.
    #[serde(default, deserialize_with = "readable")]
    pub cookies: Option<Vec<Cookie>>,
    /// The app keeps what websites store besides them (`sites.rs`).
    #[serde(default)]
    pub sites: bool,
    /// Extensions for websites (`extensions.rs`).
    #[serde(default)]
    pub extensions: Vec<Extension>,
}

/// One that can't be read is left out, and not the others, or an engine would never start again because of it.
fn readable<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Vec<Cookie>>, D::Error> {
    Ok(match Value::deserialize(from)? {
        Value::Null => None,
        Value::Array(all) => Some(all.into_iter().filter_map(|c| serde_json::from_value(c).ok()).collect()),
        _ => Some(vec![]),
    })
}

/// A cookie as Chromium's developer tools have it, with what says which sites get it.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cookie {
    pub name: String,
    pub value: String,
    /// With a dot before it, the sites below it get the cookie too.
    pub domain: String,
    pub path: String,
    #[serde(default = "never")]
    pub expires: f64,
    #[serde(default)]
    pub http_only: bool,
    #[serde(default)]
    pub secure: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub same_site: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_scheme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_port: Option<i32>,
    /// It counts only below this site. Lost, another site's page could follow the user with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub partition_key: Option<Value>,
    /// The same for a page without a site of its own, which there is no way to say.
    #[serde(default, skip_serializing)]
    pub partition_key_opaque: bool,
}

fn never() -> f64 {
    -1.0
}

impl Cookie {
    /// Whether it is there after the browser was closed, as its site wanted.
    pub fn outlives(&self) -> bool {
        self.expires > 0.0 && !self.partition_key_opaque
    }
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

/// In degrees, about a kilometre exact.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    pub latitude: f64,
    pub longitude: f64,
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
        if !start.extensions.is_empty() && (start.pages != Pages::Web || !cfg!(any(target_os = "macos", target_os = "linux"))) {
            return Err("Extensions are for websites, on a system that keeps the engine to the proxy.");
        }
        if !start.extensions.iter().all(|e| e.folder.is_absolute()) {
            return Err("An extension's folder has to be a full path.");
        }
        let Certificates { trusted, distrusted } = &start.certificates;
        if !trusted.iter().chain(distrusted).all(|c| certificate(c)) {
            return Err("A certificate can't be read.");
        }
        Ok(start)
    }

    /// As Chromium wants them: a language of one country is followed by the language itself, for sites that have no other. What
    /// isn't a language's name is left out.
    pub fn languages(&self) -> String {
        let mut all: Vec<&str> = Vec::new();
        for l in self
            .languages
            .iter()
            .filter(|l| l.len() <= 35 && l.split('-').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric())))
        {
            let own = l.split('-').next().unwrap_or(l);
            // Another country's of the same language goes between.
            let at = all.iter().position(|a| *a == own).unwrap_or(all.len());
            if !all.contains(&l.as_str()) {
                all.insert(at, l);
            }
            if !all.contains(&own) {
                all.push(own);
            }
        }
        all.join(",")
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
    /// Cookies from another browser. `n` comes back once they are in.
    Cookies {
        n: u32,
        all: Vec<Cookie>,
    },
    /// The app couldn't write down those it was told last, so it is told them again at the next look.
    CookiesAgain,
    /// What the app has of a site that the engine wanted, or nothing. `shut`: there is something that it can't open now.
    Site {
        site: String,
        #[serde(default)]
        all: Option<Value>,
        #[serde(default)]
        shut: bool,
    },
    /// The app couldn't write down what it was told of this site last.
    SiteAgain {
        site: String,
    },
    /// Opens a page, an empty one without `html`. `ask` comes back with its number.
    Open {
        ask: u32,
        size: Size,
        /// The page itself. The app's own have it and no other kind does.
        #[serde(default)]
        html: Option<String>,
    },
    /// The app tells one of its own pages something.
    Say {
        page: i32,
        text: String,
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
        /// Where the user is, when that is what they allowed and the system knows it.
        #[serde(default)]
        place: Option<Place>,
        /// What was copied, where Chromium can't read it itself.
        #[serde(default)]
        text: Option<String>,
    },
    /// The user allowed this site notifications before, so its page is told before it asks.
    Notifies {
        page: i32,
        site: String,
    },
    /// A page's notification is gone.
    Noticed {
        page: i32,
        n: u32,
        clicked: bool,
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
    fn a_cookie_that_cannot_be_read_stops_neither_the_start_nor_the_others() {
        let good = r#"{"name":"a","value":"b","domain":"x.test","path":"/","expires":9}"#;
        for (cookies, want) in [
            ("null".to_owned(), None),
            ("[]".to_owned(), Some(0)),
            (r#""x""#.to_owned(), Some(0)),
            (format!(r#"["x",{{"name":"a"}},{good}]"#), Some(1)),
        ] {
            let line = format!(
                r#"{{"pages":"web","proxy":{{"address":"127.0.0.1:1","user":"u","password":"p"}},"folder":"{FOLDER}","cookies":{cookies}}}"#
            );
            assert_eq!(Start::read(&line).ok().unwrap().cookies.map(|c| c.len()), want, "{cookies}");
        }
    }

    #[test]
    fn websites_hear_the_users_languages_and_nothing_else() {
        for (given, want) in [
            (r#"[]"#, ""),
            (r#"["de-DE"]"#, "de-DE,de"),
            (r#"["de-DE","en-GB","en-US"]"#, "de-DE,de,en-GB,en-US,en"),
            (r#"["de","de-AT"]"#, "de-AT,de"),
            (r#"["zh-Hans-CN","ja"]"#, "zh-Hans-CN,zh,ja"),
            (r#"["en-US\r\nx: y","fr;q=2","","-","pt-BR"]"#, "pt-BR,pt"),
        ] {
            let line = format!(
                r#"{{"pages":"web","proxy":{{"address":"127.0.0.1:4000","user":"u","password":"p"}},"folder":"{FOLDER}","languages":{given}}}"#
            );
            assert_eq!(Start::read(&line).ok().map(|s| s.languages()).as_deref(), Some(want), "{given}");
        }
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
