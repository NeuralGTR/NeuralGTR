//! The list of a part's files, and the check of what is on the disk against it.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};

use aws_lc_rs::digest::{Context, SHA256};

use crate::{Error, Part};

/// Longer than any list.
pub const LONGEST_LIST: u64 = 1 << 20;
/// How many files are read at once: most of it is one large one.
const AT_ONCE: usize = 4;

pub fn hex(sum: Context) -> String {
    sum.finish().as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sum(bytes: &[u8]) -> String {
    let mut sum = Context::new(&SHA256);
    sum.update(bytes);
    hex(sum)
}

/// Reads all of it. Gives its sum, to go on with, and its size.
pub fn summed(mut from: impl Read) -> io::Result<(Context, u64)> {
    let (mut sum, mut size, mut part) = (Context::new(&SHA256), 0, vec![0; 1 << 18]);
    loop {
        match from.read(&mut part) {
            Ok(0) => return Ok((sum, size)),
            Ok(n) => {
                sum.update(&part[..n]);
                size += n as u64;
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

/// A path that means the same file below a folder on every system, and nothing outside of it.
pub fn portable(path: &str) -> bool {
    let kept = |name: &str| {
        let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
        let numbered = |s: &str| {
            stem.strip_prefix(s)
                .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
        };
        matches!(&*stem, "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT")
    };
    path.len() <= 200
        && path.bytes().all(|b| b.is_ascii_alphanumeric() || b"/ ._-+()".contains(&b))
        && path
            .split('/')
            .all(|name| !name.is_empty() && !name.ends_with(['.', ' ']) && !name.starts_with(' ') && !kept(name))
}

/// One file as the list has it: `<sha256> <size> <x or -> <path>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    pub runs: bool,
}

/// Reads a list whose own hash is the pinned one.
pub fn list(text: &[u8], pinned: &str) -> Result<Vec<Entry>, Error> {
    if sum(text) != pinned {
        return Err(Error::Changed);
    }
    let one = |line: &str| {
        let mut words = line.splitn(4, ' ');
        let (sha256, size, runs, path) = (words.next()?, words.next()?, words.next()?, words.next()?);
        Some(Entry {
            path: Some(path).filter(|p| portable(p))?.to_owned(),
            sha256: sha256.to_owned(),
            size: size.parse().ok()?,
            runs: runs == "x",
        })
    };
    let text = std::str::from_utf8(text).map_err(|_| Error::Pins)?;
    let all: Vec<Entry> = text.lines().map(one).collect::<Option<_>>().ok_or(Error::Pins)?;
    // Two names that are one file on a Mac or on Windows.
    let names: HashSet<String> = all.iter().map(|e| e.path.to_ascii_lowercase()).collect();
    if all.is_empty() || names.len() != all.len() {
        return Err(Error::Pins);
    }
    Ok(all)
}

/// Where a part's list lies in the engine's folder.
pub fn list_file(dir: &Path, part: &Part) -> PathBuf {
    dir.join(format!("{}.txt", part.name))
}

/// The list of a part that is in this folder; none when there is no such part, or another version of it.
pub fn listed(dir: &Path, part: &Part) -> Option<Vec<Entry>> {
    read_list(&list_file(dir, part), &part.list)
}

fn read_list(file: &Path, pinned: &str) -> Option<Vec<Entry>> {
    let mut text = Vec::new();
    if !fs::symlink_metadata(file).ok()?.is_file() {
        return None;
    }
    File::open(file).ok()?.take(LONGEST_LIST + 1).read_to_end(&mut text).ok()?;
    list(&text, pinned).ok()
}

/// Whether only this user could have put it there. On Windows that is the folder's to say: a user's own data is theirs alone, and
/// what is in the files is checked there as everywhere.
#[cfg(unix)]
pub fn ours(of: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    of.uid() == rustix::process::geteuid().as_raw() && of.mode() & 0o022 == 0
}
#[cfg(not(unix))]
pub fn ours(_of: &Metadata) -> bool {
    true
}

/// Without it the system wouldn't start it, however right its content is.
#[cfg(unix)]
fn can_run(of: &Metadata) -> bool {
    std::os::unix::fs::MetadataExt::mode(of) & 0o100 != 0
}
#[cfg(not(unix))]
fn can_run(_of: &Metadata) -> bool {
    true
}

/// As `new_file` makes them, for a copy.
pub fn rights(file: &Path, runs: bool) -> io::Result<()> {
    #[cfg(unix)]
    fs::set_permissions(file, std::os::unix::fs::PermissionsExt::from_mode(if runs { 0o700 } else { 0o600 }))?;
    #[cfg(not(unix))]
    let _ = (file, runs);
    Ok(())
}

/// Opened so that on Windows no program can change or replace the file until it is dropped.
fn held(file: &Path) -> io::Result<File> {
    let mut how = OpenOptions::new();
    how.read(true);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut how, 1);
    how.open(file)
}

/// Whether each of these files is what its list says. On Windows they are given open, which is what holds them (`held`). Elsewhere that
/// would hold nothing, and macOS lets an app that is opened from the Finder have 256 files open, fewer than an engine has.
pub fn right(dir: &Path, all: &[Entry]) -> Result<Vec<File>, Error> {
    let (next, open) = (AtomicUsize::new(0), Mutex::new(Vec::with_capacity(all.len())));
    let work = || -> Result<(), Error> {
        while let Some(entry) = all.get(next.fetch_add(1, Ordering::Relaxed)) {
            let mut file = held(&dir.join(&entry.path))?;
            // Not more than it may be, whatever lies there.
            let (sum, size) = summed((&mut file).take(entry.size + 1))?;
            if size != entry.size || hex(sum) != entry.sha256 {
                return Err(Error::Changed);
            }
            if cfg!(windows) {
                open.lock().unwrap_or_else(PoisonError::into_inner).push(file);
            }
        }
        Ok(())
    };
    std::thread::scope(|s| {
        let all: Vec<_> = (0..AT_ONCE).map(|_| s.spawn(work)).collect();
        all.into_iter().try_for_each(|t| t.join().unwrap_or(Err(Error::Changed)))
    })?;
    Ok(open.into_inner().unwrap_or_else(PoisonError::into_inner))
}

/// Who may have put a folder there.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Whose {
    /// This user, and nobody else can write to it.
    Ours,
    /// Whoever installed the app: the administrator, a store, or the user.
    TheApps,
}

/// Everything in the folder is what its lists say, nothing else is there, and it is the right one's. Gives what `right` does. `lists`:
/// each by its full path, with its SHA-256.
pub fn check(dir: &Path, program: &str, lists: &[(PathBuf, &str)], whose: Whose) -> Result<Vec<File>, Error> {
    let mut all = Vec::new();
    for (file, pinned) in lists {
        all.extend(read_list(file, pinned).ok_or(Error::Changed)?);
    }
    let mut wanted: HashMap<PathBuf, &Entry> = all.iter().map(|e| (dir.join(&e.path), e)).collect();
    if wanted.len() != all.len() || !wanted.get(&dir.join(program)).is_some_and(|e| e.runs) {
        return Err(Error::Changed);
    }
    let lists: HashSet<&PathBuf> = lists.iter().map(|(file, _)| file).collect();
    let mut folders = vec![dir.to_owned()];
    while let Some(folder) = folders.pop() {
        if whose == Whose::Ours {
            mine(&folder)?;
        }
        for entry in fs::read_dir(&folder)? {
            let path = entry?.path();
            let is = fs::symlink_metadata(&path)?;
            if is.is_dir() {
                folders.push(path);
                continue;
            }
            // A link is neither.
            let right = lists.contains(&path) || wanted.remove(&path).is_some_and(|e| !e.runs || can_run(&is));
            if !is.is_file() || !right {
                return Err(Error::Changed);
            }
            if whose == Whose::Ours && !ours(&is) {
                return Err(Error::NotOurs(folder.display().to_string()));
            }
        }
    }
    if !wanted.is_empty() {
        return Err(Error::Changed);
    }
    right(dir, &all)
}

/// A real folder, and this user's.
pub fn mine(folder: &Path) -> Result<(), Error> {
    let is = fs::symlink_metadata(folder)?;
    if is.is_dir() && ours(&is) {
        Ok(())
    } else {
        Err(Error::NotOurs(folder.display().to_string()))
    }
}

/// A folder for this user only, and those above it that aren't there.
pub fn make(folder: &Path) -> io::Result<()> {
    let mut how = fs::DirBuilder::new();
    how.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut how, 0o700);
    how.create(folder)
}

/// A new file for this user only, never one that is there.
pub fn new_file(file: &Path, runs: bool) -> io::Result<File> {
    let mut how = OpenOptions::new();
    how.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, if runs { 0o700 } else { 0o600 });
    #[cfg(not(unix))]
    let _ = runs;
    how.open(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_stays_below_its_folder_on_every_system() {
        for good in [
            "a",
            "ngtr-browser.app/Contents/ngtr-browser Helper (GPU).app/x",
            "libc++.so.1",
            "v8_context_snapshot.bin",
            ".a",
        ] {
            assert!(portable(good), "{good}");
        }
        for bad in [
            "",
            "/a",
            "a/",
            "a//b",
            "..",
            "a/../b",
            "./a",
            "a\\b",
            "C:a",
            "a\0",
            "a\n",
            "é",
            "a.",
            "a /b",
            "nul",
            "x/Com1.txt",
            "~\u{7f}",
        ] {
            assert!(!portable(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_list_counts_only_when_it_is_the_pinned_one() {
        let hash = "a".repeat(64);
        let read = |text: &str, pinned: &str| list(text.as_bytes(), &sum(pinned.as_bytes()));
        let good = format!("{hash} 3 x bin/a b\n{hash} 0 - c\n");
        let all = read(&good, &good).unwrap();
        assert_eq!((&*all[0].path, all[0].size, all[0].runs, all[1].runs), ("bin/a b", 3, true, false));
        assert!(matches!(read(&good, "another"), Err(Error::Changed)));
        for bad in [
            String::new(),
            format!("{hash} 3 x ../a\n"),
            format!("{hash} x - a\n"),
            format!("{hash} 3 -\n"),
            format!("{hash} 3 - a\n{hash} 3 - A\n"),
        ] {
            assert!(matches!(read(&bad, &bad), Err(Error::Pins)), "{bad}");
        }
    }
}
