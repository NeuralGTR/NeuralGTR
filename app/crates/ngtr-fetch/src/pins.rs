//! What the engine has to be, fixed when the app is built. Made by `app/packaging/engine.mjs`.

use std::collections::HashSet;

use serde::Deserialize;

use crate::Error;
use crate::files::{portable, sum};

/// Larger than any part will be.
const LARGEST: u64 = 2 << 30;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Pins {
    /// Signed by nobody and for the computer it was made on: on macOS the engine's lock can be got around then. Always said, so that
    /// what doesn't say it isn't taken for a release.
    pub trial: bool,
    /// The file that is started, below the engine's folder.
    pub program: String,
    pub parts: Vec<Part>,
}

/// One download.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Part {
    /// `chromium` or `engine`: also the name of its list on the disk.
    pub name: String,
    pub version: String,
    /// The archive's name at the address.
    pub file: String,
    pub size: u64,
    pub sha256: String,
    /// How much its files take.
    pub unpacked: u64,
    /// The SHA-256 of the list of its files.
    pub list: String,
}

impl Pins {
    pub fn read(text: &str) -> Result<Self, Error> {
        let pins: Self = serde_json::from_str(text).map_err(|_| Error::Pins)?;
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        let sound = |p: &Part| {
            let name = !p.name.is_empty() && p.name.bytes().all(|b| b.is_ascii_lowercase());
            let size = |n: u64| (1..=LARGEST).contains(&n);
            // Part of an address as it is.
            let file = portable(&p.file) && p.file.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
            name && file && size(p.size) && size(p.unpacked) && hash(&p.sha256) && hash(&p.list)
        };
        let names: HashSet<&str> = pins.parts.iter().map(|p| &*p.name).collect();
        if pins.parts.is_empty() || names.len() != pins.parts.len() || !portable(&pins.program) || !pins.parts.iter().all(sound) {
            return Err(Error::Pins);
        }
        Ok(pins)
    }

    /// The folder's name: another one for every other content.
    pub(crate) fn id(&self) -> String {
        let all: Vec<&str> = self.parts.iter().map(|p| &*p.list).chain([&*self.program]).collect();
        sum(all.join("\n").as_bytes())[..16].to_owned()
    }
}

/// Where the engine comes from and what it has to be.
#[derive(Debug, Clone)]
pub struct Config {
    pub(crate) from: String,
    pub(crate) pins: Pins,
    /// Only for trying it on one computer.
    pub(crate) loopback: bool,
}

impl Config {
    /// The name of this version's folder.
    pub fn id(&self) -> String {
        self.pins.id()
    }

    /// `from`: the address that the files are below.
    pub fn new(from: &str, pins: &str) -> Result<Self, Error> {
        let loopback = from
            .strip_prefix("http://127.0.0.1:")
            .and_then(|r| r.split('/').next())
            .is_some_and(|port| port.parse::<u16>().is_ok());
        if !loopback && !from.starts_with("https://") {
            return Err(Error::Address);
        }
        Ok(Self {
            from: from.trim_end_matches('/').to_owned(),
            pins: Pins::read(pins)?,
            loopback,
        })
    }

    /// What this build was given (`app/packaging/`). None without both, as in every build so far: then nothing is ever fetched.
    pub fn built(packaged: bool) -> Result<Option<Self>, Error> {
        let (Some(from), Some(pins)) = (option_env!("NGTR_ENGINE_FROM"), option_env!("NGTR_ENGINE_PINS")) else {
            return Ok(None);
        };
        Self::new(from, pins)?.allowed(packaged).map(Some)
    }

    /// An app made for a package takes no trial build of the engine, whatever it was built with.
    fn allowed(self, packaged: bool) -> Result<Self, Error> {
        if packaged && self.pins.trial { Err(Error::Trial) } else { Ok(self) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn pins() -> Value {
        let part = |name: &str| json!({ "name": name, "version": "1", "file": format!("{name}.tar.zst"), "size": 5, "sha256": "a".repeat(64), "unpacked": 9, "list": "b".repeat(64) });
        json!({ "trial": false, "program": "bin/engine", "parts": [part("chromium"), part("engine")] })
    }

    #[test]
    fn only_what_makes_sense_is_taken() {
        assert!(Pins::read(&pins().to_string()).is_ok());
        for (at, wrong) in [
            ("/parts", json!([])),
            ("/parts/1/name", json!("chromium")),
            ("/parts/0/name", json!("../x")),
            ("/parts/0/file", json!("a/b")),
            ("/parts/0/file", json!("a b?c")),
            ("/program", json!("/bin/sh")),
            ("/trial", Value::Null),
            ("/parts/0/size", json!(0)),
            ("/parts/0/sha256", json!("ab")),
            ("/parts/0/list", json!("")),
        ] {
            let mut all = pins();
            *all.pointer_mut(at).unwrap() = wrong;
            assert!(Pins::read(&all.to_string()).is_err(), "{at}");
        }
    }

    #[test]
    fn a_package_takes_no_trial_build_and_none_that_does_not_say() {
        let config = |trial: Value| {
            let mut all = pins();
            all["trial"] = trial;
            Config::new("https://example.com", &all.to_string())
        };
        assert!(matches!(config(json!(true)).unwrap().allowed(true), Err(Error::Trial)));
        assert!(config(json!(true)).unwrap().allowed(false).is_ok());
        assert!(config(json!(false)).unwrap().allowed(true).is_ok());
        let mut silent = pins();
        silent.as_object_mut().unwrap().remove("trial");
        assert!(matches!(Pins::read(&silent.to_string()), Err(Error::Pins)));
    }

    #[test]
    fn it_comes_over_https_or_from_this_computer() {
        let from = |a: &str| Config::new(a, &pins().to_string()).is_ok();
        assert!(from("https://example.com/engine/") && from("http://127.0.0.1:80/x"));
        for wrong in [
            "http://example.com",
            "http://127.0.0.1",
            "http://127.0.0.1:80@example.com",
            "ftp://x",
            "",
        ] {
            assert!(!from(wrong), "{wrong}");
        }
    }
}
