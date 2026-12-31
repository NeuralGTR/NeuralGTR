//! On a Mac: puts a copy of an app that was opened from its disk image or from Downloads into Applications
//! (docs/product/desktop-core.md#moving-to-applications). From there it can update itself and start with the computer.

use std::path::{Path, PathBuf};

use ngtr_package::{Install, NAME, VERSION};
use semver::Version;

use crate::{Error, Restart, place::mac};

/// A copy that isn't in Applications, and what is in the place it would take.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settle {
    from: PathBuf,
    to: PathBuf,
}

/// How it went. An app that is open is left alone: its files would go from under it.
#[derive(Debug)]
pub enum Settled {
    Moved(Restart),
    Open,
}

impl Settle {
    /// None for a copy that is somewhere the user put it, and where the place is taken by a newer one or by an app that isn't ours.
    pub fn offered(install: &Install) -> Option<Self> {
        let Install::Mac(from) = install else { return None };
        let home = PathBuf::from(std::env::var_os("HOME")?);
        if !passing(from, &home) {
            return None;
        }
        // Only an administrator writes to the first; the other is each user's own.
        let folder = [PathBuf::from("/Applications"), home.join("Applications")]
            .into_iter()
            .find(|f| tempfile::tempdir_in(f).is_ok())?;
        Self::into(from, &folder)
    }

    pub fn into(from: &Path, folder: &Path) -> Option<Self> {
        let to = folder.join(format!("{NAME}.app"));
        let settle = || Self {
            from: from.to_owned(),
            to: to.clone(),
        };
        if !to.exists() {
            return Some(settle());
        }
        match mac::said(&to, "CFBundleIdentifier").ok()?.as_str() {
            ngtr_package::ID => {
                let there = Version::parse(&mac::said(&to, "CFBundleShortVersionString").ok()?).ok()?;
                (there <= Version::parse(VERSION).ok()?).then(settle)
            }
            _ => None,
        }
    }

    /// Copies the app there, checks the copy, and changes over with renames. The one it was opened from stays.
    pub fn now(&self) -> Result<Settled, Error> {
        if mac::is_open(&self.to)? {
            return Ok(Settled::Open);
        }
        mac::put(&self.from, &self.to, |stage| Ok(stage.join("old")))?;
        Ok(Settled::Moved(Restart::of(&Install::Mac(self.to.clone()))))
    }
}

/// Where macOS or the browser put it, not the user: its disk image, macOS' own copy of a download, or Downloads.
fn passing(app: &Path, home: &Path) -> bool {
    app.starts_with("/Volumes") || app.iter().any(|p| p == "AppTranslocation") || app.starts_with(home.join("Downloads"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_offered_only_where_a_download_lies() {
        for (app, want) in [
            ("/Volumes/NeuralGTR/NeuralGTR.app", true),
            ("/private/var/folders/x/T/AppTranslocation/1/d/NeuralGTR.app", true),
            ("/Users/a/Downloads/NeuralGTR.app", true),
            ("/Applications/NeuralGTR.app", false),
            ("/Users/a/Applications/NeuralGTR.app", false),
            ("/Users/a/tools/NeuralGTR.app", false),
        ] {
            assert_eq!(passing(Path::new(app), Path::new("/Users/a")), want, "{app}");
        }
    }
}
