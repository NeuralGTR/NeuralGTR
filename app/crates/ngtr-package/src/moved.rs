//! The data folder under its new name (docs/product/desktop-core.md#its-name). 0.7.0 called it something else, and what is in there has to
//! be there after the update.

use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use crate::Once;

/// So many times another copy may change something in between.
const TRIES: u32 = 5;

/// Takes the folder `new` as [`Once::start`] does. Where only `old` is there, that one is renamed first, in one step. Gives the folder that is
/// used: `old` while it can't be renamed, or a copy of 0.7.0 has it open. A folder of the new name is never made while the old one is
/// there, and where both are, the old one is left alone.
pub async fn take(new: &Path, old: &Path, words: &str) -> io::Result<(PathBuf, Once)> {
    for _ in 0..TRIES {
        if there(new)? || !there(old)? {
            return Ok((new.to_owned(), Once::start(new, words).await?));
        }
        let first = match Once::enter(old, words).await {
            Ok(Once::First(first)) => first,
            // Another start may have renamed it since.
            Ok(_) if !there(old)? => continue,
            Ok(other) => return Ok((old.to_owned(), other)),
            Err(_) if !there(old)? => continue,
            Err(e) => return Err(e),
        };
        // Windows renames no folder with an open file in it. Whoever opens it in between keeps it from being renamed.
        let mut first = Some(first);
        if cfg!(windows) {
            first = None;
        }
        let Err(e) = std::fs::rename(old, new) else { continue };
        if !there(old)? {
            continue;
        }
        eprintln!("{} keeps its name until the next start: {e}", old.display());
        let once = match first {
            Some(first) => Once::First(first),
            None => Once::enter(old, words).await?,
        };
        return Ok((old.to_owned(), once));
    }
    Err(io::Error::other(format!("{} can't be opened", old.display())))
}

/// Whether anything has this name, a link that leads nowhere too: it may lead to a disk that isn't connected now.
fn there(folder: &Path) -> io::Result<bool> {
    match folder.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::Duration;

    use tempfile::TempDir;

    use super::*;
    use crate::{BEFORE, OWN};

    struct Home {
        dir: TempDir,
        new: PathBuf,
        old: PathBuf,
    }

    /// `folders`: which of the two are there, each with a chat in it that says which.
    fn home(folders: &[&str]) -> Home {
        let dir = tempfile::tempdir().unwrap();
        for name in folders {
            fs::create_dir_all(dir.path().join(name).join("chats")).unwrap();
            fs::write(dir.path().join(name).join("chats").join("a"), name).unwrap();
        }
        Home {
            new: dir.path().join(OWN),
            old: dir.path().join(BEFORE),
            dir,
        }
    }

    impl Home {
        async fn start(&self) -> (PathBuf, Once) {
            take(&self.new, &self.old, "").await.unwrap()
        }

        /// The start got the folder, and it is that one.
        async fn starts_in(&self, folder: &Path) -> crate::First {
            let (used, Once::First(first)) = self.start().await else {
                panic!("nobody has it")
            };
            assert_eq!(used, folder);
            first
        }

        fn names(&self) -> Vec<String> {
            let all = fs::read_dir(self.dir.path()).unwrap();
            let mut names: Vec<_> = all.map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
            names.sort();
            names
        }
    }

    fn chat(folder: &Path) -> String {
        fs::read_to_string(folder.join("chats").join("a")).unwrap()
    }

    #[tokio::test]
    async fn what_0_7_0_kept_is_there_under_the_new_name() {
        let h = home(&[BEFORE]);
        // The whole folder goes over in one step, so a start that stops leaves one or the other.
        for _ in 0..2 {
            let mut first = h.starts_in(&h.new).await;
            assert_eq!((h.names(), chat(&h.new).as_str()), (vec![OWN.to_owned()], BEFORE));
            let (asked, (used, second)) = tokio::join!(tokio::time::timeout(Duration::from_secs(5), first.asked_forward()), h.start());
            asked.expect("the first was told");
            assert_eq!(used, h.new);
            assert!(matches!(second, Once::Other { told: true }));
        }
    }

    #[tokio::test]
    async fn a_start_that_ended_before_the_rename_loses_nothing() {
        let h = home(&[BEFORE]);
        // It had the lock and its door in the old folder.
        drop(Once::start(&h.old, "").await.unwrap());
        let _first = h.starts_in(&h.new).await;
        assert_eq!((h.names(), chat(&h.new).as_str()), (vec![OWN.to_owned()], BEFORE));
    }

    #[tokio::test]
    async fn without_the_old_folder_the_new_one_is_used_or_made() {
        for folders in [&[][..], &[OWN]] {
            let h = home(folders);
            let _first = h.starts_in(&h.new).await;
            assert_eq!(h.names(), [OWN]);
        }
    }

    #[tokio::test]
    async fn where_both_are_the_old_one_is_left_alone() {
        let h = home(&[BEFORE, OWN]);
        let _first = h.starts_in(&h.new).await;
        assert_eq!((chat(&h.new).as_str(), chat(&h.old).as_str()), (OWN, BEFORE));
        assert!(!h.old.join("app.lock").exists());
    }

    #[tokio::test]
    async fn a_copy_of_0_7_0_that_is_open_comes_forward_and_keeps_its_folder() {
        let h = home(&[BEFORE]);
        let Once::First(mut open) = Once::start(&h.old, "").await.unwrap() else {
            panic!("nobody has it")
        };
        let (asked, (used, second)) = tokio::join!(tokio::time::timeout(Duration::from_secs(5), open.asked_forward()), h.start());
        asked.expect("it was told");
        assert_eq!(used, h.old);
        assert!(matches!(second, Once::Other { told: true }));
        assert_eq!(h.names(), [BEFORE]);
        drop(open);
        let _first = h.starts_in(&h.new).await;
        assert_eq!(chat(&h.new), BEFORE);
    }

    #[tokio::test]
    async fn a_folder_that_cant_be_renamed_is_used_as_it_is_until_it_can() {
        let h = home(&[BEFORE]);
        #[cfg(unix)]
        let mode = |mode| fs::set_permissions(h.dir.path(), std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap();
        #[cfg(unix)]
        mode(0o500);
        #[cfg(windows)]
        let kept = fs::File::open(h.old.join("chats").join("a")).unwrap();
        let first = h.starts_in(&h.old).await;
        assert_eq!((h.names(), chat(&h.old).as_str()), (vec![BEFORE.to_owned()], BEFORE));
        assert!(matches!(h.start().await, (used, Once::Other { told: true }) if used == h.old));
        drop(first);
        #[cfg(unix)]
        mode(0o700);
        #[cfg(windows)]
        drop(kept);
        let _first = h.starts_in(&h.new).await;
        assert_eq!((h.names(), chat(&h.new).as_str()), (vec![OWN.to_owned()], BEFORE));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn of_many_starts_at_once_one_has_the_folder_and_nothing_is_split() {
        for _ in 0..20 {
            let h = home(&[BEFORE]);
            let starts: Vec<_> = (0..4)
                .map(|_| {
                    let (new, old) = (h.new.clone(), h.old.clone());
                    tokio::spawn(async move { take(&new, &old, "").await })
                })
                .collect();
            let mut had = Vec::new();
            for start in starts {
                had.push(start.await.unwrap());
            }
            let firsts = had.iter().filter(|s| matches!(s, Ok((_, Once::First(_))))).count();
            assert!(firsts <= 1, "{had:?}");
            drop(had);
            // On Windows one that looks keeps another from renaming it: then it is the old one, whole.
            assert_eq!(h.names().len(), 1);
            let _first = h.starts_in(&h.new).await;
            assert_eq!((h.names(), chat(&h.new).as_str()), (vec![OWN.to_owned()], BEFORE));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_link_to_a_disk_that_is_away_is_no_missing_folder() {
        let h = home(&[]);
        std::os::unix::fs::symlink(h.dir.path().join("away"), &h.old).unwrap();
        assert!(take(&h.new, &h.old, "").await.is_err());
        assert_eq!(h.names(), [BEFORE], "nothing new was begun beside it");
        fs::create_dir_all(h.dir.path().join("away").join("chats")).unwrap();
        fs::write(h.dir.path().join("away").join("chats").join("a"), "there").unwrap();
        let _first = h.starts_in(&h.new).await;
        assert_eq!(chat(&h.new), "there");
    }
}
