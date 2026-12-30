//! Seals what the host writes down (sign-ins, keys of providers and MCP servers) with a key that only the system's
//! keychain has: the login keychain on macOS, Credential Manager on Windows, the Secret Service on Linux
//! (docs/product/desktop-core.md#the-keychain). The host's files stay as they were made: this crate only turns a text into
//! a sealed one and back.
//!
//! Every call may wait for the system, which may ask the user to unlock the keychain: never make one on a thread that
//! draws or that other work waits for.

use std::sync::{Arc, Mutex, PoisonError};

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use chacha20poly1305::aead::{Aead, Generate, Key, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use keyring_core::{CredentialStore, Entry};
use thiserror::Error;

/// The first byte of what is sealed, so a later way of sealing can tell this one.
const FORMAT: u8 = 1;
const NONCE: usize = 24;
const USER: &str = "sealing key";

#[derive(Debug, Error)]
pub enum KeychainError {
    /// It is locked, there is none, or the user said no.
    #[error("The system's keychain can't be used: {0}")]
    Unavailable(keyring_core::Error),
    /// What it has under our name isn't our key. It is left alone: what was sealed with the real one may still be wanted.
    #[error("The key in the system's keychain is damaged.")]
    WrongKey,
    /// Changed, cut short, or sealed with another computer's or user's key.
    #[error("This can't be opened with this computer's key.")]
    NotOurs,
}

pub struct Keychain {
    store: Arc<CredentialStore>,
    /// The name of its entry, and the one that had in an earlier version.
    service: String,
    before: Option<String>,
    key: Mutex<Option<Key<XChaCha20Poly1305>>>,
}

impl Keychain {
    /// The system's own. `service` is the name the user sees there, one per app.
    pub fn system(service: &str) -> Result<Keychain, KeychainError> {
        #[cfg(target_os = "macos")]
        let store = apple_native_keyring_store::keychain::Store::new();
        #[cfg(windows)]
        let store = windows_native_keyring_store::Store::new();
        #[cfg(target_os = "linux")]
        let store = zbus_secret_service_keyring_store::Store::new();
        Ok(Keychain::in_store(store.map_err(KeychainError::Unavailable)?, service))
    }

    pub fn in_store(store: Arc<CredentialStore>, service: &str) -> Keychain {
        Keychain {
            store,
            service: service.to_owned(),
            before: None,
            key: Mutex::new(None),
        }
    }

    /// What an earlier version called the entry. The key it has goes on being used, and what is sealed stays bound to that name for good.
    #[must_use]
    pub fn called_before(self, name: &str) -> Keychain {
        Keychain {
            before: Some(name.to_owned()),
            ..self
        }
    }

    /// Whether sealing works; makes the key the first time.
    pub fn available(&self) -> bool {
        self.key().is_ok()
    }

    pub fn seal(&self, text: &str) -> Result<String, KeychainError> {
        let cipher = XChaCha20Poly1305::new(&self.key()?);
        let nonce = XNonce::generate();
        let body = cipher.encrypt(&nonce, self.with(text.as_bytes()));
        let mut sealed = vec![FORMAT];
        sealed.extend_from_slice(&nonce);
        sealed.extend(body.expect("a text in memory is shorter than the cipher's limit"));
        Ok(BASE64_STANDARD.encode(sealed))
    }

    pub fn open(&self, sealed: &str) -> Result<String, KeychainError> {
        let bytes = BASE64_STANDARD.decode(sealed).map_err(|_| KeychainError::NotOurs)?;
        let Some((&[FORMAT], rest)) = bytes.split_first_chunk::<1>() else {
            return Err(KeychainError::NotOurs);
        };
        let Some((nonce, body)) = rest.split_first_chunk::<NONCE>() else {
            return Err(KeychainError::NotOurs);
        };
        let cipher = XChaCha20Poly1305::new(&self.key()?);
        let text = cipher
            .decrypt(&XNonce::from(*nonce), self.with(body))
            .map_err(|_| KeychainError::NotOurs)?;
        String::from_utf8(text).map_err(|_| KeychainError::NotOurs)
    }

    /// Bound to the app's name, so one app's can't be passed off as another's. That is the name from before, if there was one: bound to
    /// another, nothing that was sealed then could be opened.
    fn with<'a>(&'a self, msg: &'a [u8]) -> Payload<'a, 'a> {
        Payload {
            msg,
            aad: self.before.as_ref().unwrap_or(&self.service).as_bytes(),
        }
    }

    fn key(&self) -> Result<Key<XChaCha20Poly1305>, KeychainError> {
        let mut known = self.key.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(key) = *known {
            return Ok(key);
        }
        Ok(*known.insert(self.kept()?))
    }

    /// The key as the system has it. A new one is made only when there surely is none under either name: a new one in the place of one
    /// that couldn't be read now would lose every secret.
    fn kept(&self) -> Result<Key<XChaCha20Poly1305>, KeychainError> {
        let entry = self.entry(&self.service)?;
        match (found(&entry), &self.before) {
            (Ok(Some(key)), _) => Ok(key),
            (Ok(None), None) => made(&entry),
            (Err(e @ KeychainError::Unavailable(_)), _) | (Err(e), None) => Err(e),
            (ours, Some(before)) => match (found(&self.entry(before)?)?, ours) {
                (Some(key), Ok(_)) => {
                    also(&entry, &key);
                    Ok(key)
                }
                (Some(key), Err(_)) => Ok(key),
                (None, Ok(_)) => made(&entry),
                (None, Err(e)) => Err(e),
            },
        }
    }

    fn entry(&self, name: &str) -> Result<Entry, KeychainError> {
        Entry::new_in_store(&self.store, name, USER).map_err(KeychainError::Unavailable)
    }
}

/// None only when there surely is no such entry.
fn found(entry: &Entry) -> Result<Option<Key<XChaCha20Poly1305>>, KeychainError> {
    match entry.get_secret() {
        Ok(bytes) => <[u8; 32]>::try_from(bytes)
            .map(|b| Some(b.into()))
            .map_err(|_| KeychainError::WrongKey),
        Err(keyring_core::Error::NoEntry) => Ok(None),
        Err(e) => Err(KeychainError::Unavailable(e)),
    }
}

fn made(entry: &Entry) -> Result<Key<XChaCha20Poly1305>, KeychainError> {
    let new = Key::<XChaCha20Poly1305>::generate();
    entry.set_secret(&new).map_err(KeychainError::Unavailable)?;
    // What is kept counts, not what was given.
    found(entry)?.ok_or(KeychainError::Unavailable(keyring_core::Error::NoEntry))
}

/// The key from the entry of before under the new name too. That entry stays, so without this one nothing is lost, and the next start
/// tries again.
fn also(entry: &Entry, key: &Key<XChaCha20Poly1305>) {
    let set = entry.set_secret(key);
    match found(entry) {
        Ok(Some(kept)) if kept == *key => return,
        // It would be taken for the key from then on.
        Ok(Some(_)) => {
            if let Err(e) = entry.delete_credential() {
                eprintln!("A wrong key stays in the system's keychain: {e}");
            }
        }
        _ => {}
    }
    eprintln!("The key keeps its old name in the system's keychain for now: {set:?}");
}
