//! The folder for an engine's own files. It goes with the engine. When the app and the engine crash together, or on Windows when the
//! app is gone and Chromium still has files open, some of it stays, and the app clears it when it starts the next time.
//!
//! Beside the folder is an empty file, which the app that made the folder keeps locked as long as it runs: the system lets go of it
//! in a crash too. So a folder is only cleared when nobody uses it, also with several apps at once.

use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tempfile::{Builder, NamedTempFile};

/// The engine clears no folder with another name (`app/browser/src/lib.rs`).
const NAME: &str = "ngtr-browser-";
const LOCK: &str = "in-use";

pub struct Folder {
    path: PathBuf,
    /// Removed when this goes, and after the folder.
    lock: NamedTempFile,
}

impl Folder {
    /// Nobody else on this computer may read it. On Windows `within`, the user's folder for such files, is theirs alone.
    pub fn new(within: &Path) -> io::Result<Folder> {
        for _ in 0..10 {
            let lock = Builder::new().prefix(NAME).suffix(&format!(".{LOCK}")).tempfile_in(within)?;
            // One that clears at this moment may have it, or have removed it.
            if lock.as_file().try_lock().is_err() || !lock.path().exists() {
                continue;
            }
            let path = lock.path().with_extension("");
            private(&path)?;
            return Ok(Folder { path, lock });
        }
        Err(io::Error::other("no folder for it could be locked"))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        // Another process of Chromium's may still be writing there.
        for _ in 0..20 {
            if clear(&self.path) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        // What is left is cleared at the next start, which looks for the file.
        self.lock.disable_cleanup(true);
    }
}

#[cfg(unix)]
fn private(folder: &Path) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new().mode(0o700).create(folder)
}
#[cfg(not(unix))]
fn private(folder: &Path) -> io::Result<()> {
    std::fs::create_dir(folder)
}

fn clear(folder: &Path) -> bool {
    std::fs::remove_dir_all(folder).is_ok() || !folder.exists()
}

/// Clears what engines left that ended together with their app.
pub fn clear_left(within: &Path) {
    let Ok(mine) = tempfile::tempfile_in(within).and_then(|f| f.metadata()) else {
        return;
    };
    for one in std::fs::read_dir(within).into_iter().flatten().flatten() {
        let path = one.path();
        let name = one.file_name();
        let ours = name.to_str().is_some_and(|n| n.starts_with(NAME)) && path.extension().is_some_and(|e| e == LOCK);
        // On Linux everybody writes there: something else under such a name isn't opened, and nobody else's file is a word on a folder.
        if !ours || !one.metadata().is_ok_and(|m| m.is_file() && same_user(&m, &mine)) {
            continue;
        }
        if let Ok(lock) = File::options().read(true).write(true).open(&path)
            && lock.try_lock().is_ok()
            && clear(&path.with_extension(""))
        {
            let _ = std::fs::remove_file(&path);
        }
    }
}

#[cfg(unix)]
fn same_user(one: &std::fs::Metadata, other: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    one.uid() == other.uid()
}
#[cfg(not(unix))]
fn same_user(_: &std::fs::Metadata, _: &std::fs::Metadata) -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(within: &Path) -> Vec<String> {
        let mut all: Vec<_> = std::fs::read_dir(within)
            .unwrap()
            .map(|f| f.unwrap().file_name().into_string().unwrap())
            .collect();
        all.sort();
        all
    }

    #[test]
    fn what_a_crash_left_is_cleared_and_nothing_that_is_used_or_not_ours() {
        let within = tempfile::tempdir().unwrap();
        let at = |name: &str| within.path().join(name);
        let used = Folder::new(within.path()).unwrap();
        std::fs::write(used.path().join("file"), "x").unwrap();
        std::fs::create_dir_all(at("ngtr-browser-left/Default")).unwrap();
        std::fs::write(at("ngtr-browser-left/Default/db"), "x").unwrap();
        // One of which only the file is left, one that nobody vouches for, and another program's.
        for file in ["ngtr-browser-left.in-use", "ngtr-browser-gone.in-use", "other.in-use"] {
            std::fs::write(at(file), "").unwrap();
        }
        for folder in ["ngtr-browser-unknown", "other"] {
            std::fs::create_dir(at(folder)).unwrap();
        }
        // The folder's name leads elsewhere: what is there stays.
        #[cfg(unix)]
        {
            std::fs::write(at("other/file"), "x").unwrap();
            std::os::unix::fs::symlink(at("other"), at("ngtr-browser-link")).unwrap();
            std::fs::write(at("ngtr-browser-link.in-use"), "").unwrap();
        }
        clear_left(within.path());
        let name = used.path().file_name().unwrap().to_str().unwrap().to_owned();
        #[cfg(unix)]
        assert!(at("other/file").exists());
        let mut want = vec![
            name.clone(),
            format!("{name}.in-use"),
            "ngtr-browser-unknown".into(),
            "other".into(),
            "other.in-use".into(),
        ];
        want.sort();
        let there: Vec<_> = names(within.path())
            .into_iter()
            .filter(|n| !n.starts_with("ngtr-browser-link"))
            .collect();
        assert_eq!(there, want);
        assert!(used.path().join("file").exists());
        drop(used);
        assert!(!names(within.path()).iter().any(|n| n.starts_with(&name)));
    }
}
