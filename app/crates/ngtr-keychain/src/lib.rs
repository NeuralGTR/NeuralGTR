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
    service: String,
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
            key: Mutex::new(None),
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

    /// Bound to the app's name, so one app's can't be passed off as another's.
    fn with<'a>(&'a self, msg: &'a [u8]) -> Payload<'a, 'a> {
        Payload {
            msg,
            aad: self.service.as_bytes(),
        }
    }

    fn key(&self) -> Result<Key<XChaCha20Poly1305>, KeychainError> {
        let mut known = self.key.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(key) = *known {
            return Ok(key);
        }
        let entry = Entry::new_in_store(&self.store, &self.service, USER).map_err(KeychainError::Unavailable)?;
        let bytes = match entry.get_secret() {
            // Only when there surely is none: a new key over one that couldn't be read now would lose every secret.
            Err(keyring_core::Error::NoEntry) => {
                let new = Key::<XChaCha20Poly1305>::generate();
                entry.set_secret(&new).map_err(KeychainError::Unavailable)?;
                // What is kept counts, not what was given.
                entry.get_secret()
            }
            found => found,
        }
        .map_err(KeychainError::Unavailable)?;
        let bytes: [u8; 32] = bytes.try_into().map_err(|_| KeychainError::WrongKey)?;
        Ok(*known.insert(bytes.into()))
    }
}
