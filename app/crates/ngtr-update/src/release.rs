//! What the feed says, once its signature is checked. Made by `app/packaging/release.mjs`.

use std::collections::BTreeMap;

use aws_lc_rs::signature::{ED25519, UnparsedPublicKey};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use semver::Version;
use serde::Deserialize;

use crate::Error;

/// What is signed starts with this, so that nothing else signed with the key can pass for a release.
const FOR: &[u8] = b"neuralgtr-native-update-v1\n";
const PRODUCT: &str = "neuralgtr-native";
/// A file larger than this is no release of ours.
const LARGEST: u64 = 2 << 30;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    signed: String,
    signatures: Vec<String>,
    /// When the release came out, as the website adds it: what is signed is made with the draft, which may wait for days. No one
    /// signs this, so it only ever makes a copy wait longer, which whoever answers could do by not answering as well.
    #[serde(default)]
    published_at: u64,
}

/// A release, as signed.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    product: String,
    pub version: Version,
    /// When it was published, in seconds since 1970: the later of what is signed and what the website says.
    pub published: u64,
    /// Over how many days it reaches everyone.
    #[serde(default)]
    pub rollout_days: u32,
    /// Its page, for a copy that can't update itself.
    pub page: String,
    /// By system and processor, `macos-aarch64`.
    pub files: BTreeMap<String, Artifact>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Artifact {
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

impl Release {
    /// Reads the feed's answer. Nothing of it is looked at before one of `keys` has signed it.
    pub fn read(answer: &[u8], keys: &[[u8; 32]]) -> Result<Self, Error> {
        let envelope: Envelope = serde_json::from_slice(answer).map_err(|_| Error::Unreadable)?;
        let signed = BASE64_STANDARD.decode(envelope.signed).map_err(|_| Error::Unreadable)?;
        let message = [FOR, &signed].concat();
        let ours = envelope.signatures.iter().filter_map(|s| BASE64_STANDARD.decode(s).ok()).any(|s| {
            keys.iter()
                .any(|k| UnparsedPublicKey::new(&ED25519, k).verify(&message, &s).is_ok())
        });
        if !ours {
            return Err(Error::Signature);
        }
        let mut release: Self = serde_json::from_slice(&signed).map_err(|_| Error::Unreadable)?;
        if release.product != PRODUCT {
            return Err(Error::OtherApp);
        }
        let sound = |a: &Artifact| a.size > 0 && a.size <= LARGEST && a.sha256.len() == 64;
        if !release.page.starts_with("https://") || !release.files.values().all(sound) {
            return Err(Error::Unreadable);
        }
        release.published = release.published.max(envelope.published_at);
        Ok(release)
    }

    /// The file for this system and processor.
    pub fn file(&self) -> Option<&Artifact> {
        self.files.get(&format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH))
    }

    /// Whether it still waits for this copy's group (0 to 6), so that a bad release reaches a seventh of the copies first.
    pub fn waits(&self, group: u64, now: u64) -> bool {
        now.saturating_sub(self.published) < group * u64::from(self.rollout_days) * 24 * 60 * 60 / 7
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_release_reaches_a_seventh_of_the_copies_at_a_time() {
        const DAY: u64 = 24 * 60 * 60;
        let r = |rollout_days| Release {
            product: PRODUCT.into(),
            version: Version::new(1, 0, 0),
            published: 100 * DAY,
            rollout_days,
            page: String::new(),
            files: BTreeMap::new(),
        };
        // Days of rollout, group, days since, and whether it waits.
        for (days, group, since, waits) in [
            (7, 0, 0, false),
            (7, 1, 0, true),
            (7, 1, 1, false),
            (7, 6, 5, true),
            (7, 6, 6, false),
            (0, 6, 0, false),
        ] {
            assert_eq!(
                r(days).waits(group, (100 + since) * DAY),
                waits,
                "{days} days, group {group}, after {since}"
            );
        }
        assert!(r(7).waits(3, 0), "a computer whose clock is behind waits");
    }
}
