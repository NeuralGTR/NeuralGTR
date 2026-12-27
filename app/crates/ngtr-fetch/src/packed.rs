//! The engine that is in the app's own package. Nothing is ever fetched for it.

use std::path::PathBuf;

use crate::files::{self, Whose};
use crate::{Error, Program};

/// As `app/packaging/engine-files.mjs` lays it out.
const PROGRAM: &str = if cfg!(target_os = "macos") {
    "ngtr-browser.app/Contents/MacOS/ngtr-browser"
} else if cfg!(windows) {
    "ngtr-browser/ngtr-browser.exe"
} else {
    "ngtr-browser/ngtr-browser"
};
const LIST: &str = "files.txt";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packed {
    dir: PathBuf,
    list: String,
}

impl Packed {
    /// `list`: the SHA-256 of the list of its files, fixed when the app was built.
    pub fn new(dir: PathBuf, list: &str) -> Self {
        Self {
            dir,
            list: list.to_owned(),
        }
    }

    /// The engine, if it is the one that this app was built with, down to its last file, and nothing lies beside it. Whose the files are
    /// isn't asked: whoever may write there may replace the app too. It reads all of them, so never on the thread that draws.
    pub fn get(&self) -> Result<Program, Error> {
        // The engine's lock on macOS knows the real path only, and the app may have been started through a link.
        #[cfg(unix)]
        let dir = std::fs::canonicalize(&self.dir)?;
        #[cfg(not(unix))]
        let dir = self.dir.clone();
        let lists = [(dir.join(LIST), &*self.list)];
        let held = files::check(&dir, PROGRAM, &lists, Whose::TheApps)?;
        Ok(Program {
            path: dir.join(PROGRAM),
            held,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::*;

    fn made() -> (tempfile::TempDir, Packed) {
        let dir = tempfile::tempdir().unwrap();
        let mut list = String::new();
        for (path, text, runs) in [(PROGRAM, "program", true), ("licenses/a.txt", "words", false)] {
            let file = dir.path().join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, text).unwrap();
            files::rights(&file, runs).unwrap();
            list += &format!(
                "{} {} {} {path}\n",
                files::sum(text.as_bytes()),
                text.len(),
                if runs { "x" } else { "-" }
            );
        }
        fs::write(dir.path().join(LIST), &list).unwrap();
        let packed = Packed::new(dir.path().to_owned(), &files::sum(list.as_bytes()));
        (dir, packed)
    }

    #[test]
    fn it_is_started_only_as_the_app_was_built_with_it() {
        let (dir, packed) = made();
        assert!(packed.get().unwrap().path.ends_with(PROGRAM));
        drop(dir);
        type Change = fn(&Path);
        let changes: [(&str, Change); 5] = [
            ("another program", |d| fs::write(d.join(PROGRAM), "progrom").unwrap()),
            ("one file less", |d| fs::remove_file(d.join("licenses/a.txt")).unwrap()),
            ("one more", |d| fs::write(d.join("ngtr-browser.dll"), "").unwrap()),
            ("a list of its own", |d| fs::write(d.join(LIST), "").unwrap()),
            ("none", |d| fs::remove_dir_all(d).unwrap()),
        ];
        for (what, change) in changes {
            let (dir, packed) = made();
            change(dir.path());
            assert!(packed.get().is_err(), "{what}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn through_a_link_it_is_started_by_its_real_path() {
        let (dir, packed) = made();
        let elsewhere = tempfile::tempdir().unwrap();
        let link = elsewhere.path().join("app");
        std::os::unix::fs::symlink(dir.path(), &link).unwrap();
        let through = Packed::new(link, &packed.list).get().unwrap();
        assert_eq!(through.path, dir.path().canonicalize().unwrap().join(PROGRAM));
    }

    /// As a package manager installs it.
    #[cfg(unix)]
    #[test]
    fn whoever_installed_it_may_write_there() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, packed) = made();
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o775)).unwrap();
        fs::set_permissions(dir.path().join(PROGRAM), fs::Permissions::from_mode(0o775)).unwrap();
        assert!(packed.get().is_ok());
    }
}
