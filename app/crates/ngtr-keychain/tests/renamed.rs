//! The key under the entry's new name (docs/product/desktop-core.md#the-keychain): what 0.7.0 sealed opens after the update, wherever a
//! start stopped and whatever the system's keychain answered.

use std::any::Any;
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, PoisonError};

use keyring_core::api::{CredentialApi, CredentialStoreApi};
use keyring_core::{Credential, CredentialStore, Entry, Error, Result};
use ngtr_keychain::{Keychain, KeychainError};

const NEW: &str = "App Desktop";
const OLD: &str = "App Native";

/// What happens at the asking of this number, counted from 0.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Fault {
    /// The system says no, as when it is locked. Nothing changes.
    No,
    /// Something else is kept than what was given.
    Else,
    /// The app is gone, before it or right after.
    StopBefore,
    StopAfter,
}

/// A keychain in memory that does as it is told.
#[derive(Debug, Clone, Default)]
struct Told(Arc<Mutex<Its>>);

#[derive(Debug, Default)]
struct Its {
    kept: BTreeMap<String, Vec<u8>>,
    asked: Vec<String>,
    faults: Vec<(usize, Fault)>,
}

impl Told {
    fn its<T>(&self, does: impl FnOnce(&mut Its) -> T) -> T {
        does(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    fn with(kept: &[(&str, &[u8])]) -> Self {
        let told = Self::default();
        told.its(|i| i.kept = kept.iter().map(|(name, key)| ((*name).to_owned(), key.to_vec())).collect());
        told
    }

    /// From now on, and what was asked so far is forgotten.
    fn faults(&self, faults: &[(usize, Fault)]) {
        self.its(|i| (i.faults, i.asked) = (faults.to_vec(), Vec::new()));
    }

    fn kept(&self, name: &str) -> Option<Vec<u8>> {
        self.its(|i| i.kept.get(name).cloned())
    }

    /// The app as it starts after the update.
    fn app(&self) -> Keychain {
        Keychain::in_store(self.store(), NEW).called_before(OLD)
    }

    fn store(&self) -> Arc<CredentialStore> {
        Arc::new(self.clone())
    }

    fn ask<T>(&self, what: String, does: impl FnOnce(&mut Its, bool) -> Result<T>) -> Result<T> {
        let fault = self.its(|i| {
            i.asked.push(what);
            let now = i.asked.len() - 1;
            i.faults.iter().find(|(at, _)| *at == now).map(|(_, f)| *f)
        });
        match fault {
            Some(Fault::No) => return Err(Error::NoStorageAccess("locked".into())),
            Some(Fault::StopBefore) => panic!("stopped"),
            _ => {}
        }
        let done = self.its(|i| does(i, fault == Some(Fault::Else)));
        assert!(fault != Some(Fault::StopAfter), "stopped");
        done
    }
}

impl CredentialStoreApi for Told {
    fn vendor(&self) -> String {
        "a test".to_owned()
    }

    fn id(&self) -> String {
        "told".to_owned()
    }

    fn build(&self, service: &str, _: &str, _: Option<&std::collections::HashMap<&str, &str>>) -> Result<Entry> {
        Ok(Entry::new_with_credential(Arc::new(One(self.clone(), service.to_owned()))))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

#[derive(Debug)]
struct One(Told, String);

impl CredentialApi for One {
    fn set_secret(&self, secret: &[u8]) -> Result<()> {
        self.0.ask(format!("set {}", self.1), |i, other| {
            let secret = if other { vec![7; 32] } else { secret.to_vec() };
            i.kept.insert(self.1.clone(), secret);
            Ok(())
        })
    }

    fn get_secret(&self) -> Result<Vec<u8>> {
        self.0
            .ask(format!("get {}", self.1), |i, _| i.kept.get(&self.1).cloned().ok_or(Error::NoEntry))
    }

    fn delete_credential(&self) -> Result<()> {
        self.0.ask(format!("delete {}", self.1), |i, _| {
            i.kept.remove(&self.1).map(drop).ok_or(Error::NoEntry)
        })
    }

    fn get_credential(&self) -> Result<Option<Arc<Credential>>> {
        Ok(None)
    }

    fn get_specifiers(&self) -> Option<(String, String)> {
        None
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// A computer with 0.7.0 on it: its keychain, the key, and something that is sealed.
fn from_0_7_0() -> (Told, Vec<u8>, String) {
    let told = Told::default();
    let sealed = Keychain::in_store(told.store(), OLD).seal("secret").unwrap();
    let key = told.kept(OLD).unwrap();
    told.faults(&[]);
    (told, key, sealed)
}

#[test]
fn what_0_7_0_sealed_opens_and_the_key_has_both_names() {
    let (told, key, sealed) = from_0_7_0();
    let app = told.app();
    assert_eq!(app.open(&sealed).unwrap(), "secret");
    assert_eq!((told.kept(NEW).unwrap(), told.kept(OLD).unwrap()), (key.clone(), key));
    // From then on the old name isn't asked for.
    told.faults(&[]);
    assert_eq!(told.app().open(&app.seal("new").unwrap()).unwrap(), "new");
    assert_eq!(told.its(|i| i.asked.clone()), [format!("get {NEW}")]);
    // 0.7.0, installed again, opens what this one sealed.
    let again = Keychain::in_store(told.store(), OLD);
    assert_eq!(again.open(&told.app().seal("back").unwrap()).unwrap(), "back");
}

#[test]
fn wherever_a_start_stops_the_next_one_opens_everything() {
    let steps = {
        let (told, ..) = from_0_7_0();
        assert!(told.app().available());
        told.its(|i| i.asked.clone())
    };
    let want = [
        format!("get {NEW}"),
        format!("get {OLD}"),
        format!("set {NEW}"),
        format!("get {NEW}"),
    ];
    assert_eq!(steps, want);
    for at in 0..steps.len() {
        for fault in [Fault::StopBefore, Fault::StopAfter] {
            let (told, key, sealed) = from_0_7_0();
            told.faults(&[(at, fault)]);
            assert!(
                catch_unwind(AssertUnwindSafe(|| told.app().available())).is_err(),
                "{fault:?} at {at}"
            );
            told.faults(&[]);
            assert_eq!(told.app().open(&sealed).unwrap(), "secret", "{fault:?} at {at}");
            assert_eq!((told.kept(NEW), told.kept(OLD)), (Some(key.clone()), Some(key)));
        }
    }
}

#[test]
fn a_keychain_that_says_no_gets_no_new_key() {
    // At either name, once and then at the next attempt of the same start too.
    for at in [0, 1] {
        let (told, key, sealed) = from_0_7_0();
        told.faults(&[(at, Fault::No)]);
        let app = told.app();
        assert!(matches!(app.seal("new"), Err(KeychainError::Unavailable(_))), "{at}");
        assert_eq!((told.kept(NEW), told.kept(OLD)), (None, Some(key)), "{at}");
        // Unlocked.
        assert_eq!(app.open(&sealed).unwrap(), "secret", "{at}");
    }
    // The new entry is there and can't be read: the old one isn't taken in its place.
    let (told, _, sealed) = from_0_7_0();
    assert!(told.app().available());
    told.faults(&[(0, Fault::No)]);
    assert!(matches!(told.app().open(&sealed), Err(KeychainError::Unavailable(_))));
    assert_eq!(told.its(|i| i.asked.len()), 1);
}

#[test]
fn a_copy_that_fails_leaves_the_key_where_it_was() {
    // The system takes no new entry, keeps something else, or can't be asked what it kept.
    for faults in [
        &[(2, Fault::No)][..],
        &[(2, Fault::Else)],
        &[(3, Fault::No)],
        &[(2, Fault::No), (3, Fault::No)],
    ] {
        let (told, key, sealed) = from_0_7_0();
        told.faults(faults);
        assert_eq!(told.app().open(&sealed).unwrap(), "secret", "{faults:?}");
        assert!(
            told.kept(NEW).is_none_or(|k| k == key),
            "{faults:?}: a wrong key would be used next"
        );
        assert_eq!(told.kept(OLD).unwrap(), key, "{faults:?}");
        told.faults(&[]);
        assert_eq!(told.app().open(&sealed).unwrap(), "secret", "{faults:?}");
        assert_eq!(told.kept(NEW), Some(key), "{faults:?}: tried again");
    }
}

#[test]
fn only_without_either_name_a_new_key_is_made() {
    let told = Told::default();
    let sealed = told.app().seal("secret").unwrap();
    assert_eq!(told.app().open(&sealed).unwrap(), "secret");
    assert!(told.kept(NEW).is_some() && told.kept(OLD).is_none());
}

#[test]
fn where_both_are_the_new_name_counts_and_the_old_is_left_alone() {
    let told = Told::with(&[(NEW, &[1; 32]), (OLD, &[2; 32])]);
    let sealed = told.app().seal("secret").unwrap();
    assert_eq!((told.kept(NEW), told.kept(OLD)), (Some(vec![1; 32]), Some(vec![2; 32])));
    let first = Told::with(&[(NEW, &[1; 32])]);
    assert_eq!(first.app().open(&sealed).unwrap(), "secret");
}

#[test]
fn a_damaged_entry_is_never_written_over() {
    let (told, key, sealed) = from_0_7_0();
    told.its(|i| i.kept.insert(NEW.to_owned(), b"short".to_vec()));
    assert_eq!(told.app().open(&sealed).unwrap(), "secret");
    assert_eq!((told.kept(NEW).unwrap(), told.kept(OLD).unwrap()), (b"short".to_vec(), key));
    for kept in [&[(OLD, &b"short"[..])][..], &[(NEW, b"short")]] {
        let told = Told::with(kept);
        assert!(matches!(told.app().seal("new"), Err(KeychainError::WrongKey)));
        let (name, short) = kept[0];
        assert_eq!(told.kept(name).unwrap(), short);
        assert_eq!(told.its(|i| i.kept.len()), 1);
    }
}
