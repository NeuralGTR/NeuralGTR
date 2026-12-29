//! Sealing with a keychain in memory; the last test uses the system's own and runs only when asked to.

use std::sync::Arc;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use keyring_core::mock::{Cred, Store};
use keyring_core::{CredentialStore, Entry, Error};
use ngtr_keychain::{Keychain, KeychainError};

const APP: &str = "NeuralGTR test";

fn entry(store: &Arc<CredentialStore>) -> Entry {
    Entry::new_in_store(store, APP, "sealing key").unwrap()
}

#[test]
fn what_is_sealed_opens_after_a_restart_and_shows_nothing() {
    let store: Arc<CredentialStore> = Store::new().unwrap();
    let first = Keychain::in_store(store.clone(), APP);
    assert!(first.available());
    for text in ["", "sk-very-secret", "schlüssel 🔑"] {
        let sealed = first.seal(text).unwrap();
        assert_ne!(
            sealed,
            first.seal(text).unwrap(),
            "the same text is never sealed the same way twice"
        );
        let bytes = BASE64_STANDARD.decode(&sealed).unwrap();
        assert!(text.is_empty() || !bytes.windows(text.len()).any(|w| w == text.as_bytes()));
        assert_eq!(Keychain::in_store(store.clone(), APP).open(&sealed).unwrap(), text);
    }
}

#[test]
fn refuses_what_it_did_not_seal() {
    let store: Arc<CredentialStore> = Store::new().unwrap();
    let ours = Keychain::in_store(store.clone(), APP);
    let sealed = ours.seal("secret").unwrap();
    let bytes = BASE64_STANDARD.decode(&sealed).unwrap();
    // Every single byte counts, the format and the nonce too.
    for at in 0..bytes.len() {
        let mut changed = bytes.clone();
        changed[at] ^= 1;
        assert!(
            matches!(ours.open(&BASE64_STANDARD.encode(changed)), Err(KeychainError::NotOurs)),
            "byte {at}"
        );
    }
    for cut in 0..bytes.len() {
        assert!(matches!(
            ours.open(&BASE64_STANDARD.encode(&bytes[..cut])),
            Err(KeychainError::NotOurs)
        ));
    }
    assert!(matches!(ours.open("not base64!"), Err(KeychainError::NotOurs)));
    // Another computer's key, and another app with the same key.
    let theirs = Keychain::in_store(Store::new().unwrap(), APP);
    assert!(matches!(theirs.open(&sealed), Err(KeychainError::NotOurs)));
    let other: Arc<CredentialStore> = Store::new().unwrap();
    let copied = Entry::new_in_store(&other, "Another app", "sealing key").unwrap();
    copied.set_secret(&entry(&store).get_secret().unwrap()).unwrap();
    assert!(matches!(
        Keychain::in_store(other, "Another app").open(&sealed),
        Err(KeychainError::NotOurs)
    ));
}

#[test]
fn never_replaces_a_key_it_cannot_read() {
    let store: Arc<CredentialStore> = Store::new().unwrap();
    let sealed = Keychain::in_store(store.clone(), APP).seal("secret").unwrap();
    let kept = entry(&store);
    let locked = || Error::NoStorageAccess("locked".into());
    let cred = kept.as_any().downcast_ref::<Cred>().unwrap();
    let keychain = Keychain::in_store(store.clone(), APP);
    cred.set_error(locked());
    assert!(!keychain.available());
    cred.set_error(locked());
    assert!(matches!(keychain.seal("new"), Err(KeychainError::Unavailable(_))));
    // Unlocked: the same key is still there.
    assert_eq!(keychain.open(&sealed).unwrap(), "secret");

    kept.set_secret(b"short").unwrap();
    assert!(matches!(Keychain::in_store(store, APP).seal("new"), Err(KeychainError::WrongKey)));
    assert_eq!(kept.get_secret().unwrap(), b"short");
}

/// For a computer without a Secret Service, as in CI before one is installed: the app then keeps nothing, instead of keeping it unsealed.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs a computer without a keychain"]
fn seals_nothing_where_the_system_has_no_keychain() {
    let sealed = Keychain::system("NeuralGTR test").and_then(|k| k.seal("secret"));
    assert!(matches!(sealed, Err(KeychainError::Unavailable(_))));
}

/// Makes an entry in your own keychain and removes it again: `cargo test -p ngtr-keychain -- --ignored`.
#[test]
#[ignore = "uses the system's own keychain"]
fn works_with_the_systems_keychain() {
    let name = format!("NeuralGTR test {}", std::process::id());
    let sealed = Keychain::system(&name).unwrap().seal("secret").unwrap();
    let opened = Keychain::system(&name).unwrap().open(&sealed);
    #[cfg(target_os = "macos")]
    let store = apple_native_keyring_store::keychain::Store::new().unwrap();
    #[cfg(windows)]
    let store = windows_native_keyring_store::Store::new().unwrap();
    #[cfg(target_os = "linux")]
    let store = zbus_secret_service_keyring_store::Store::new().unwrap();
    let store: Arc<CredentialStore> = store;
    Entry::new_in_store(&store, &name, "sealing key")
        .unwrap()
        .delete_credential()
        .unwrap();
    assert_eq!(opened.unwrap(), "secret");
}
