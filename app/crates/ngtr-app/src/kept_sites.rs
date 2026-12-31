//! What websites store besides cookies (localStorage and IndexedDB) between two starts of the browser engine
//! (docs/product/desktop-core.md#what-websites-keep). Each site has a file of its own, sealed with the key that the system's
//! keychain has, with the site's address inside. The files have random names, and a sealed list says whose they are, so nobody
//! sees from outside which sites were visited. The engine gets a site's file when that site is opened, and not before.
//!
//! What extensions store (docs/product/engine-extensions.md) is kept in the same way in a folder of its own, by the app's name for each.

use std::collections::{BTreeMap, HashSet};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use ngtr_keychain::{Keychain, KeychainError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tempfile::{Builder, NamedTempFile};
use url::Url;

pub(crate) const FOLDER: &str = "browser-sites";
pub(crate) const EXTENSIONS: &str = "browser-extension-settings";
const LIST: &str = "list";
/// A site's data as text. The engine keeps to it too (`app/browser/src/sites.rs`).
const MOST: usize = 10 << 20;
/// All of them, and how many. The ones that weren't opened for the longest go first.
const ALL: usize = 200 << 20;
const MANY: usize = 500;
/// So much later the list says that a site was opened again.
const HOUR: u64 = 3600;

#[derive(Clone, Deserialize, Serialize)]
struct Entry {
    file: String,
    size: usize,
    used: u64,
}

#[derive(Deserialize, Serialize)]
struct Sealed {
    site: String,
    all: Value,
}

/// What the app has of a site.
#[derive(Debug, PartialEq)]
pub(crate) enum Kept {
    Nothing,
    All(Value),
    /// There is something, and it can't be opened now.
    Shut,
}

#[derive(Default)]
struct State {
    /// Which engine's sites count: the one that was started last, and none from before they were cleared.
    turn: u64,
    list: BTreeMap<String, Entry>,
    /// Those that were removed for good. An engine that still ends may say something of them.
    gone: HashSet<String>,
}

pub(crate) struct Sites {
    folder: PathBuf,
    /// What can be the data of one. The engine isn't trusted, and looks at the rest itself before it uses it.
    whole: fn(&Value) -> bool,
    /// None in it: the app has no keychain.
    pub(crate) keychain: OnceLock<Option<Arc<Keychain>>>,
    state: Mutex<State>,
}

/// The site of an address, and none for what isn't on the web.
pub(crate) fn site(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// A site's: localStorage and IndexedDB.
fn site_data(all: &Value) -> bool {
    all.as_object()
        .is_some_and(|o| o.len() == 2 && all["local"].is_array() && all["databases"].is_array())
}

/// An extension's: its places in `chrome.storage` by name (`stored` in `app/browser/src/extensions.rs`).
fn extension_data(all: &Value) -> bool {
    all.as_object().is_some_and(|o| {
        o.iter()
            .all(|(place, its)| ["local", "sync"].contains(&place.as_str()) && its.is_object())
    })
}

impl Sites {
    pub(crate) fn new(data: &Path) -> Sites {
        Sites::of(data.join(FOLDER), site_data)
    }

    pub(crate) fn of_extensions(data: &Path) -> Sites {
        Sites::of(data.join(EXTENSIONS), extension_data)
    }

    fn of(folder: PathBuf, whole: fn(&Value) -> bool) -> Sites {
        Sites {
            folder,
            whole,
            keychain: OnceLock::new(),
            state: Mutex::default(),
        }
    }

    fn keychain(&self) -> Result<&Keychain, String> {
        let its = self.keychain.get().and_then(Option::as_deref);
        its.ok_or_else(|| "This app was started without a keychain.".to_owned())
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// For an engine that starts: its turn. An error says why nothing can be kept, and then what is there is left as it is. It may
    /// wait for the user to unlock the keychain, and holds nothing meanwhile.
    pub(crate) fn begin(&self) -> Result<u64, String> {
        let (turn, sealed) = {
            let mut state = self.state();
            state.turn += 1;
            state.list.clear();
            (state.turn, std::fs::read_to_string(self.folder.join(LIST)))
        };
        let list = self.opened(sealed)?;
        let mut state = self.state();
        if state.turn == turn {
            self.sweep(&list);
            state.list = list;
        }
        Ok(turn)
    }

    fn opened(&self, sealed: std::io::Result<String>) -> Result<BTreeMap<String, Entry>, String> {
        let keychain = self.keychain()?;
        Ok(match sealed {
            Ok(sealed) => match keychain.open(&sealed) {
                Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
                // Damaged, or from another computer: nobody can ever read it, nor say whose the files are.
                Err(KeychainError::NotOurs) => BTreeMap::new(),
                Err(e) => return Err(e.to_string()),
            },
            // The key has to be there for what comes.
            Err(e) if e.kind() == ErrorKind::NotFound => keychain.seal("").map(|_| BTreeMap::new()).map_err(|e| e.to_string())?,
            Err(e) => return Err(e.to_string()),
        })
    }

    /// Forgets one for good, whether an engine runs or not. It may wait for the keychain.
    pub(crate) fn remove(&self, site: &str) -> Result<(), String> {
        let unread = {
            let mut state = self.state();
            state.gone.insert(site.to_owned());
            state.list.is_empty()
        };
        let read = || match std::fs::read_to_string(self.folder.join(LIST)) {
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
            sealed => self.opened(sealed),
        };
        let list = if unread { read()? } else { BTreeMap::new() };
        let mut state = self.state();
        if state.list.is_empty() {
            state.list = list;
        }
        self.forget(&mut state, site)
    }

    /// Removes files that aren't on the list, as a crash may leave them.
    fn sweep(&self, list: &BTreeMap<String, Entry>) {
        let known: HashSet<&str> = list.values().map(|e| e.file.as_str()).chain([LIST]).collect();
        for file in std::fs::read_dir(&self.folder).into_iter().flatten().flatten() {
            if !file.file_name().to_str().is_some_and(|n| known.contains(n)) {
                let _ = std::fs::remove_file(file.path());
            }
        }
    }

    /// What there is of a site that is opened.
    pub(crate) fn get(&self, turn: u64, site: &str) -> Kept {
        let mut state = self.state();
        if state.turn != turn {
            return Kept::Nothing;
        }
        let Some(entry) = state.list.get(site).cloned() else {
            return Kept::Nothing;
        };
        let opened = match (std::fs::read_to_string(self.folder.join(&entry.file)), self.keychain()) {
            (Ok(sealed), Ok(keychain)) => keychain.open(&sealed),
            (Err(e), _) if e.kind() == ErrorKind::NotFound => Err(KeychainError::NotOurs),
            _ => return Kept::Shut,
        };
        match opened.map(|text| serde_json::from_str::<Sealed>(&text)) {
            // A file that was put in another one's place isn't its.
            Ok(Ok(its)) if its.site == site && (self.whole)(&its.all) => {
                if now() > entry.used + HOUR {
                    state.list.insert(site.to_owned(), Entry { used: now(), ..entry });
                    let _ = self.write_list(&state.list);
                }
                Kept::All(its.all)
            }
            Ok(_) | Err(KeychainError::NotOurs) => {
                let _ = self.forget(&mut state, site);
                Kept::Nothing
            }
            Err(_) => Kept::Shut,
        }
    }

    /// What the engine of this turn has of a site now, or that there is nothing any more. When it can't be written, what was there
    /// before is gone too: it is older, and may be how somebody was signed in before they signed out.
    pub(crate) fn set(&self, turn: u64, site: &str, all: Option<Value>) -> Result<(), String> {
        let sealed = match all.filter(self.whole) {
            Some(all) => {
                let text = json!(Sealed {
                    site: site.to_owned(),
                    all
                })
                .to_string();
                let sealed = (text.len() <= MOST + 1024).then(|| self.keychain()?.seal(&text).map_err(|e| e.to_string()));
                sealed.transpose()
            }
            None => Ok(None),
        };
        // From here on no clearing comes in between.
        let mut state = self.state();
        if state.turn != turn || state.gone.contains(site) {
            return Ok(());
        }
        let done = match sealed {
            Ok(Some(sealed)) => self.replace(&mut state, site, &sealed),
            Ok(None) => return self.forget(&mut state, site),
            Err(why) => Err(why),
        };
        done.inspect_err(|_| drop(self.forget(&mut state, site)))
    }

    /// The site took something out of its localStorage, which may be how somebody was signed in: that part goes, and its databases stay.
    /// What can't be opened now goes as a whole.
    pub(crate) fn less(&self, turn: u64, site: &str) -> Result<(), String> {
        let left = match self.get(turn, site) {
            Kept::All(mut all) => all["databases"].as_array().is_some_and(|d| !d.is_empty()).then(|| {
                all["local"] = json!([]);
                all
            }),
            Kept::Nothing | Kept::Shut => None,
        };
        self.set(turn, site, left)
    }

    /// The new file is there and on the list before the one from before goes, so a crash leaves one of them whole.
    fn replace(&self, state: &mut State, site: &str, sealed: &str) -> Result<(), String> {
        let text = |e: std::io::Error| e.to_string();
        std::fs::create_dir_all(&self.folder).map_err(text)?;
        let mut file = Builder::new().prefix("").rand_bytes(24).tempfile_in(&self.folder).map_err(text)?;
        file.write_all(sealed.as_bytes())
            .and_then(|()| file.as_file().sync_all())
            .map_err(text)?;
        let name = file.path().file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        let mut list = state.list.clone();
        list.insert(
            site.to_owned(),
            Entry {
                file: name,
                size: sealed.len(),
                used: now(),
            },
        );
        while list.len() > MANY || list.values().map(|e| e.size).sum::<usize>() > ALL {
            let oldest = list.iter().filter(|(of, _)| *of != site).min_by_key(|(_, e)| e.used);
            let Some(oldest) = oldest.map(|(of, _)| of.clone()) else { break };
            list.remove(&oldest);
        }
        self.write_list(&list)?;
        file.keep().map_err(|e| e.to_string())?;
        let before = std::mem::replace(&mut state.list, list);
        for (of, old) in before {
            if state.list.get(&of).is_none_or(|e| e.file != old.file) {
                let _ = std::fs::remove_file(self.folder.join(old.file));
            }
        }
        Ok(())
    }

    fn forget(&self, state: &mut State, site: &str) -> Result<(), String> {
        let Some(entry) = state.list.remove(site) else { return Ok(()) };
        let gone = std::fs::remove_file(self.folder.join(entry.file));
        // Without its file the list says nothing of use, also when it can't be written.
        let listed = self.write_list(&state.list);
        match gone {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
            _ => listed,
        }
    }

    /// All of it or nothing, and nobody else on this computer may read it.
    fn write_list(&self, list: &BTreeMap<String, Entry>) -> Result<(), String> {
        let sealed = self.keychain()?.seal(&json!(list).to_string()).map_err(|e| e.to_string())?;
        let write = || {
            let mut next = NamedTempFile::new_in(&self.folder)?;
            next.write_all(sealed.as_bytes())?;
            next.as_file().sync_all()?;
            next.persist(self.folder.join(LIST))?;
            Ok(())
        };
        write().map_err(|e: std::io::Error| e.to_string())
    }

    /// Forgets them all, also what an engine from before still says. It waits for nobody.
    pub(crate) fn clear(&self) -> Result<(), String> {
        let mut state = self.state();
        state.turn += 1;
        state.list.clear();
        match std::fs::remove_dir_all(&self.folder) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use keyring_core::mock::{Cred, Store};
    use keyring_core::{CredentialStore, Entry as Key, Error};

    use super::*;

    const APP: &str = "NeuralGTR test";
    const SHOP: &str = "https://shop.test";
    const BANK: &str = "https://bank.test";

    fn sites(data: &Path, store: Option<&Arc<CredentialStore>>) -> Sites {
        let its = Sites::new(data);
        let _ = its.keychain.set(store.map(|s| Arc::new(Keychain::in_store(s.clone(), APP))));
        its
    }
    fn store() -> Arc<CredentialStore> {
        Store::new().unwrap()
    }
    fn one(value: &str) -> Value {
        json!({ "local": [["token", value]], "databases": [] })
    }
    fn files(data: &Path) -> Vec<PathBuf> {
        let all = std::fs::read_dir(data.join(FOLDER)).into_iter().flatten();
        let mut all: Vec<PathBuf> = all.map(|f| f.unwrap().path()).filter(|f| !f.ends_with(LIST)).collect();
        all.sort();
        all
    }

    #[test]
    fn each_site_has_its_own_after_a_restart_and_the_files_show_nothing() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let first = sites(data.path(), Some(&store));
        let turn = first.begin().unwrap();
        assert_eq!(first.get(turn, SHOP), Kept::Nothing);
        first.set(turn, SHOP, Some(one("s3cret-1"))).unwrap();
        first.set(turn, SHOP, Some(one("s3cret-2"))).unwrap();
        first.set(turn, BANK, Some(one("s3cret-3"))).unwrap();
        assert_eq!(files(data.path()).len(), 2);
        for file in files(data.path()).into_iter().chain([data.path().join(FOLDER).join(LIST)]) {
            let written = std::fs::read_to_string(&file).unwrap();
            let bytes = base64::Engine::decode(&base64::prelude::BASE64_STANDARD, &written).unwrap();
            for text in ["s3cret", "shop", "bank", "token"] {
                assert!(!bytes.windows(text.len()).any(|w| w == text.as_bytes()), "{text}");
                assert!(!file.to_string_lossy().contains(text));
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
            }
        }
        // A crash left something half done.
        std::fs::write(data.path().join(FOLDER).join("half"), "x").unwrap();
        let second = sites(data.path(), Some(&store));
        let turn = second.begin().unwrap();
        assert_eq!(files(data.path()).len(), 2);
        assert_eq!(second.get(turn, SHOP), Kept::All(one("s3cret-2")));
        assert_eq!(second.get(turn, BANK), Kept::All(one("s3cret-3")));
        assert_eq!(second.get(turn, "http://shop.test"), Kept::Nothing);

        // One file in the place of another gives nobody anybody else's.
        let all = files(data.path());
        let (a, b) = (std::fs::read(&all[0]).unwrap(), std::fs::read(&all[1]).unwrap());
        std::fs::write(&all[0], b).unwrap();
        std::fs::write(&all[1], a).unwrap();
        assert_eq!((second.get(turn, SHOP), second.get(turn, BANK)), (Kept::Nothing, Kept::Nothing));
        assert_eq!(files(data.path()).len(), 0);
    }

    #[test]
    fn what_a_site_took_away_or_the_user_cleared_does_not_come_back() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = sites(data.path(), Some(&store));
        let old = its.begin().unwrap();
        its.set(old, SHOP, Some(one("a"))).unwrap();
        its.set(old, BANK, Some(one("b"))).unwrap();
        its.set(old, SHOP, None).unwrap();
        assert_eq!((its.get(old, SHOP), files(data.path()).len()), (Kept::Nothing, 1));
        // Only the newest engine writes.
        let new = its.begin().unwrap();
        its.set(old, SHOP, Some(one("late"))).unwrap();
        assert_eq!((its.get(new, SHOP), its.get(old, BANK)), (Kept::Nothing, Kept::Nothing));
        its.clear().unwrap();
        its.set(new, BANK, Some(one("late"))).unwrap();
        assert_eq!(std::fs::read_dir(data.path()).unwrap().count(), 0);
        its.clear().unwrap();
        let next = its.begin().unwrap();
        assert_eq!(its.get(next, BANK), Kept::Nothing);
    }

    #[test]
    fn what_a_site_took_out_of_its_local_storage_goes_and_its_databases_stay() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = sites(data.path(), Some(&store));
        let turn = its.begin().unwrap();
        let work = json!([{ "name": "work" }]);
        its.set(turn, SHOP, Some(json!({ "local": [["v", "s3ssion"]], "databases": work })))
            .unwrap();
        its.set(turn, BANK, Some(json!({ "local": [["v", "s3ssion"]], "databases": [] })))
            .unwrap();
        for site in [SHOP, BANK, "https://never.test"] {
            its.less(turn, site).unwrap();
        }
        let left = json!({ "local": [], "databases": work });
        assert_eq!((its.get(turn, SHOP), its.get(turn, BANK)), (Kept::All(left), Kept::Nothing));
        // Nor does an engine from before say it of what a newer one has.
        let new = its.begin().unwrap();
        its.set(new, SHOP, Some(one("new"))).unwrap();
        its.less(turn, SHOP).unwrap();
        assert_eq!(its.get(new, SHOP), Kept::All(one("new")));
        // Without its file nobody can say what was in it.
        std::fs::write(data.path().join(FOLDER).join(&its.state().list[SHOP].file), "no longer sealed").unwrap();
        its.less(new, SHOP).unwrap();
        assert_eq!((its.get(new, SHOP), files(data.path()).len()), (Kept::Nothing, 0));
    }

    #[test]
    fn what_cannot_be_written_leaves_nothing_older() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = sites(data.path(), Some(&store));
        let turn = its.begin().unwrap();
        its.set(turn, SHOP, Some(one("old"))).unwrap();
        let list = data.path().join(FOLDER).join(LIST);
        std::fs::remove_file(&list).unwrap();
        std::fs::create_dir(&list).unwrap();
        assert!(its.set(turn, SHOP, Some(one("new"))).is_err());
        assert_eq!((its.get(turn, SHOP), files(data.path()).len()), (Kept::Nothing, 0));
        std::fs::remove_dir(&list).unwrap();
        its.set(turn, SHOP, Some(one("new"))).unwrap();
        // Too much, or what no site can have: the older one goes as well.
        its.set(turn, SHOP, Some(one(&"x".repeat(MOST + 2000)))).unwrap();
        assert_eq!(its.get(turn, SHOP), Kept::Nothing);
        for bad in [
            json!([]),
            json!("x"),
            json!({ "local": [] }),
            json!({ "local": {}, "databases": [] }),
        ] {
            its.set(turn, SHOP, Some(one("old"))).unwrap();
            its.set(turn, SHOP, Some(bad)).unwrap();
            assert_eq!(its.get(turn, SHOP), Kept::Nothing);
        }
    }

    #[test]
    fn without_a_key_nothing_is_kept_and_what_is_there_stays() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = sites(data.path(), Some(&store));
        its.set(its.begin().unwrap(), SHOP, Some(one("mine"))).unwrap();
        assert!(sites(data.path(), None).begin().is_err());
        assert!(Sites::new(data.path()).begin().is_err());
        let locked = || Error::NoStorageAccess("locked".into());
        let entry = Key::new_in_store(&store, APP, "sealing key").unwrap();
        entry.as_any().downcast_ref::<Cred>().unwrap().set_error(locked());
        let its = sites(data.path(), Some(&store));
        assert!(its.begin().is_err());
        let turn = its.begin().unwrap();
        assert_eq!(its.get(turn, SHOP), Kept::All(one("mine")));
        // Nobody can read them with another computer's key, so they go.
        assert!(sites(data.path(), Some(&self::store())).begin().is_ok());
        assert_eq!(files(data.path()).len(), 0);
    }

    #[test]
    fn the_ones_not_opened_for_the_longest_go_first() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let its = sites(data.path(), Some(&store));
        let turn = its.begin().unwrap();
        for n in 0..3 {
            its.set(turn, &format!("https://{n}.test"), Some(one("x"))).unwrap();
        }
        {
            let mut state = its.state();
            let old = state.list["https://1.test"].clone();
            state.list.insert("https://1.test".into(), Entry { used: 5, ..old });
            for n in 0..MANY - 3 {
                let file = format!("f{n}");
                state
                    .list
                    .insert(format!("https://more-{n}.test"), Entry { file, size: 1, used: 10 });
            }
        }
        its.set(turn, SHOP, Some(one("x"))).unwrap();
        assert_eq!(its.state().list.len(), MANY);
        assert_eq!(
            (its.get(turn, "https://1.test"), its.get(turn, SHOP)),
            (Kept::Nothing, Kept::All(one("x")))
        );
        // Large ones too, as many as it takes.
        for e in its.state().list.values_mut().filter(|e| e.used == 10).take(3) {
            e.size = 70 << 20;
        }
        its.set(turn, SHOP, Some(one("y"))).unwrap();
        assert!(its.state().list.values().map(|e| e.size).sum::<usize>() <= ALL);
        assert_eq!(its.get(turn, "https://2.test"), Kept::All(one("x")));
    }

    #[test]
    fn what_an_extension_stored_goes_with_it_and_has_its_own_form() {
        let (data, store) = (tempfile::tempdir().unwrap(), store());
        let open = || {
            let its = Sites::of_extensions(data.path());
            let _ = its.keychain.set(Some(Arc::new(Keychain::in_store(store.clone(), APP))));
            its
        };
        let all = |n: i32| json!({ "local": { "n": n }, "sync": {} });
        let its = open();
        let turn = its.begin().unwrap();
        its.set(turn, "a", Some(all(1))).unwrap();
        its.set(turn, "b", Some(all(2))).unwrap();
        // The engine that had it still says something of it.
        its.remove("a").unwrap();
        its.set(turn, "a", Some(all(3))).unwrap();
        assert_eq!((its.get(turn, "a"), its.get(turn, "b")), (Kept::Nothing, Kept::All(all(2))));
        // Removed while no engine runs, after a restart.
        open().remove("b").unwrap();
        let its = open();
        let turn = its.begin().unwrap();
        assert_eq!(its.get(turn, "b"), Kept::Nothing);
        assert_eq!(
            std::fs::read_dir(data.path().join(EXTENSIONS)).unwrap().count(),
            1,
            "the list alone"
        );
        for bad in [one("x"), json!([]), json!({ "local": [] }), json!({ "session": {} })] {
            its.set(turn, "c", Some(bad)).unwrap();
            assert_eq!(its.get(turn, "c"), Kept::Nothing);
        }
    }

    #[test]
    fn a_site_is_the_whole_of_how_it_is_reached() {
        for (address, its) in [
            ("https://a.test/x?y#z", Some("https://a.test")),
            ("http://a.test:8080/", Some("http://a.test:8080")),
            ("https://a.test:443/", Some("https://a.test")),
            ("about:blank", None),
            ("file:///etc/passwd", None),
            ("", None),
        ] {
            assert_eq!(site(address).as_deref(), its, "{address}");
        }
    }
}
