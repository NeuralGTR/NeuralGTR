//! Websites' cookies between two starts of the browser engine (docs/product/desktop-core.md#what-websites-keep). The engine keeps
//! them in memory and says them here when one has changed. They are written down only sealed, with the key that the system's
//! keychain has. Neither the host nor the window gets them.

use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use ngtr_keychain::{Keychain, KeychainError};
use serde_json::{Value, json};
use tempfile::NamedTempFile;

const FILE: &str = "browser-cookies";
/// Far more than Chromium keeps, so an engine that was taken over can't fill the disk with them, nor hold up the next one, which
/// puts them in one by one.
const MOST: usize = 32 << 20;
const MANY: usize = 10_000;
/// The longest that one may be. Chromium takes about 4,000 letters for its name and value.
const LONG: usize = 16 << 10;

/// What can be a cookie. The engine isn't trusted, and what it leaves here comes back at every start.
fn whole(cookie: &Value) -> bool {
    ["name", "value", "domain", "path"].iter().all(|n| cookie[n].is_string())
        && cookie["expires"].is_number()
        && cookie.to_string().len() <= LONG
}

/// Those of a list that can be cookies. None when it is no list.
fn readable(all: &Value) -> Option<Value> {
    Some(all.as_array()?.iter().filter(|c| whole(c)).take(MANY).cloned().collect())
}

pub(crate) struct Cookies {
    file: PathBuf,
    /// None in it: the app has no keychain.
    pub(crate) keychain: OnceLock<Option<Arc<Keychain>>>,
    /// Which engine's cookies count: the one that was started last, and none from before they were cleared.
    turn: Mutex<u64>,
}

impl Cookies {
    pub(crate) fn new(data: &Path) -> Cookies {
        Cookies {
            file: data.join(FILE),
            keychain: OnceLock::new(),
            turn: Mutex::new(0),
        }
    }

    fn keychain(&self) -> Result<&Keychain, String> {
        let its = self.keychain.get().and_then(Option::as_deref);
        its.ok_or_else(|| "This app was started without a keychain.".to_owned())
    }

    /// For an engine that starts: its turn, and the cookies of last time. An error says why none can be kept, and then what is
    /// there is left as it is: the keychain may be open the next time. It may wait for the user to unlock it.
    pub(crate) fn begin(&self) -> (u64, Result<Value, String>) {
        let (turn, sealed) = {
            // Read under the lock, so no engine from before writes in between. The keychain is asked without it, or clearing
            // would wait for the user's answer too.
            let mut turn = self.turn.lock().unwrap_or_else(PoisonError::into_inner);
            *turn += 1;
            (*turn, std::fs::read_to_string(&self.file))
        };
        (turn, self.open(sealed))
    }

    fn open(&self, sealed: std::io::Result<String>) -> Result<Value, String> {
        let keychain = self.keychain()?;
        let sealed = match sealed {
            Ok(sealed) => sealed,
            // The key has to be there for what comes.
            Err(e) if e.kind() == ErrorKind::NotFound => String::new(),
            Err(e) => return Err(e.to_string()),
        };
        let opened = if sealed.is_empty() {
            keychain.seal("").map(|_| String::new())
        } else {
            keychain.open(&sealed)
        };
        match opened {
            Ok(all) => Ok(serde_json::from_str(&all)
                .ok()
                .and_then(|all| readable(&all))
                .unwrap_or_else(|| json!([]))),
            // Damaged, or from another computer: nobody can ever read it.
            Err(KeychainError::NotOurs) => Ok(json!([])),
            Err(e) => Err(e.to_string()),
        }
    }

    /// What the engine of this turn has now. Another one's are left out, and so is what can't be a cookie.
    pub(crate) fn write(&self, turn: u64, all: &Value) -> Result<(), String> {
        let all = readable(all).ok_or_else(|| "The browser gave no list of cookies.".to_owned())?;
        let text = all.to_string();
        if text.len() > MOST {
            return Err("The websites' cookies are too large.".to_owned());
        }
        let sealed = self.keychain()?.seal(&text).map_err(|e| e.to_string())?;
        let now = self.turn.lock().unwrap_or_else(PoisonError::into_inner);
        if *now != turn {
            return Ok(());
        }
        self.replace(&sealed).map_err(|e| e.to_string())
    }

    /// All of it or nothing, and nobody else on this computer may read it.
    fn replace(&self, sealed: &str) -> std::io::Result<()> {
        let folder = self.file.parent().unwrap_or(Path::new("."));
        let mut next = NamedTempFile::new_in(folder)?;
        next.write_all(sealed.as_bytes())?;
        next.as_file().sync_all()?;
        next.persist(&self.file)?;
        Ok(())
    }

    /// Forgets them all, also those that an engine from before still says. It waits for nobody.
    pub(crate) fn clear(&self) -> Result<(), String> {
        let mut turn = self.turn.lock().unwrap_or_else(PoisonError::into_inner);
        *turn += 1;
        match std::fs::remove_file(&self.file) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use keyring_core::mock::{Cred, Store};
    use keyring_core::{CredentialStore, Entry, Error};

    use super::*;

    const APP: &str = "NeuralGTR test";

    fn cookies(data: &Path, store: Option<&Arc<CredentialStore>>) -> Cookies {
        let its = Cookies::new(data);
        let _ = its.keychain.set(store.map(|s| Arc::new(Keychain::in_store(s.clone(), APP))));
        its
    }
    fn store() -> Arc<CredentialStore> {
        Store::new().unwrap()
    }
    fn one(value: &str) -> Value {
        json!([{ "name": "session", "value": value, "domain": "shop.test", "path": "/", "expires": 9e9 }])
    }

    #[test]
    fn they_are_there_after_a_restart_and_the_file_shows_nothing() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let first = cookies(data.path(), Some(&store));
        let (turn, before) = first.begin();
        assert_eq!(before, Ok(json!([])));
        first.write(turn, &one("s3cret-8812")).unwrap();
        first.write(turn, &one("s3cret-9923")).unwrap();
        let file = data.path().join(FILE);
        let written = std::fs::read_to_string(&file).unwrap();
        let bytes = base64::Engine::decode(&base64::prelude::BASE64_STANDARD, &written).unwrap();
        for text in ["s3cret", "shop.test", "session"] {
            assert!(
                !written.contains(text) && !bytes.windows(text.len()).any(|w| w == text.as_bytes()),
                "{text}"
            );
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert_eq!(cookies(data.path(), Some(&store)).begin().1, Ok(one("s3cret-9923")));
        // Nothing else is left beside it.
        assert_eq!(std::fs::read_dir(data.path()).unwrap().count(), 1);
    }

    #[test]
    fn only_the_newest_engine_writes_and_none_after_they_were_cleared() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = cookies(data.path(), Some(&store));
        let (old, _) = its.begin();
        let (new, _) = its.begin();
        its.write(new, &one("new")).unwrap();
        its.write(old, &one("old")).unwrap();
        assert_eq!(cookies(data.path(), Some(&store)).begin().1, Ok(one("new")));
        its.clear().unwrap();
        its.write(new, &one("late")).unwrap();
        assert_eq!(std::fs::read_dir(data.path()).unwrap().count(), 0);
        its.clear().unwrap();
        assert_eq!(its.begin().1, Ok(json!([])));
    }

    #[test]
    fn what_cannot_be_opened_now_stays_and_what_nobody_can_open_goes() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = cookies(data.path(), Some(&store));
        its.write(its.begin().0, &one("mine")).unwrap();
        let file = data.path().join(FILE);
        let sealed = std::fs::read(&file).unwrap();

        // No keychain, and one that is locked.
        assert!(cookies(data.path(), None).begin().1.is_err());
        assert!(Cookies::new(data.path()).begin().1.is_err());
        let entry = Entry::new_in_store(&store, APP, "sealing key").unwrap();
        let its = cookies(data.path(), Some(&store));
        let locked = || Error::NoStorageAccess("locked".into());
        entry.as_any().downcast_ref::<Cred>().unwrap().set_error(locked());
        assert!(its.begin().1.is_err());
        assert_eq!(std::fs::read(&file).unwrap(), sealed);
        assert_eq!(its.begin().1, Ok(one("mine")));

        // The first start of all asks for the key as well.
        let (empty, other) = (tempfile::tempdir().unwrap(), self::store());
        let entry = Entry::new_in_store(&other, APP, "sealing key").unwrap();
        entry.as_any().downcast_ref::<Cred>().unwrap().set_error(locked());
        assert!(cookies(empty.path(), Some(&other)).begin().1.is_err());

        // Another computer's, and one cut short.
        let theirs = cookies(data.path(), Some(&self::store()));
        assert_eq!(theirs.begin().1, Ok(json!([])));
        std::fs::write(&file, &sealed[..sealed.len() / 2]).unwrap();
        assert_eq!(its.begin().1, Ok(json!([])));
    }

    #[test]
    fn what_an_engine_leaves_cannot_stop_the_next_one_or_fill_the_disk() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = cookies(data.path(), Some(&store));
        let (turn, _) = its.begin();
        its.write(turn, &one("mine")).unwrap();
        // What is no list leaves those of before.
        for all in [json!("x"), json!(null), json!({ "0": one("x") })] {
            assert!(its.write(turn, &all).is_err(), "{all}");
        }
        let too_large = Value::from_iter(std::iter::repeat_n(one(&"x".repeat(LONG - 200))[0].clone(), 2100));
        assert!(its.write(turn, &too_large).is_err());
        assert_eq!(cookies(data.path(), Some(&store)).begin().1, Ok(one("mine")));
        // Of a list, only what can be a cookie.
        let good = one("good")[0].clone();
        let without = |name: &str| {
            let mut bad = good.clone();
            bad.as_object_mut().unwrap().remove(name);
            bad
        };
        let all = json!(["x", 7, without("path"), without("expires"), one(&"x".repeat(LONG))[0], good]);
        its.write(turn, &all).unwrap();
        assert_eq!(cookies(data.path(), Some(&store)).begin().1, Ok(one("good")));
        its.write(turn, &Value::from_iter(std::iter::repeat_n(good, MANY + 5))).unwrap();
        assert_eq!(
            cookies(data.path(), Some(&store)).begin().1.unwrap().as_array().unwrap().len(),
            MANY
        );
        // As a version before this one may have left it.
        its.replace(&its.keychain().unwrap().seal("\"x\"").unwrap()).unwrap();
        assert_eq!(cookies(data.path(), Some(&store)).begin().1, Ok(json!([])));
    }
}
