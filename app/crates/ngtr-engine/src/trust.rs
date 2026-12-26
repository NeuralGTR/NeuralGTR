//! What the user, their company or a developer told this Mac about certificates: which ones count besides those that Apple and
//! Chromium know, and which don't. The engine can't ask the system for it (`browser/src/lock.rs`), so it is read here, before each
//! start. Nothing here writes, and no certificate's name is in an error.

use std::collections::BTreeMap;
use std::io;
use std::path::Path;
use std::process::{Command, Stdio};

use base64::Engine as _;
use base64::prelude::BASE64_STANDARD;
use plist::{Dictionary, Value};
use security_framework::trust_settings::{Domain, TrustSettings};
use serde_json::json;
use sha1::{Digest, Sha1};

/// The policy for websites, as the system writes it: 1.2.840.113635.100.1.3.
const WEBSITES: [u8; 9] = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x01, 0x03];
// What a setting can say (SecTrustSettings.h).
const TRUST_ROOT: i64 = 1;
const TRUST_AS_ROOT: i64 = 2;
const DENY: i64 = 3;

struct Certificate {
    der: Vec<u8>,
    /// It names itself as who made it.
    own: bool,
}

/// What one domain says, by the SHA-1 of each certificate.
type Settings = BTreeMap<String, Vec<Dictionary>>;

fn odd(_: impl Sized) -> io::Error {
    io::Error::other("the system's trust settings can't be read")
}

/// Both lists for the engine's start. Without them there is no start: it would trust what the user told the system not to.
pub fn read() -> io::Result<serde_json::Value> {
    let folder = tempfile::tempdir()?;
    // The user's own come first, and Apple's aren't asked for, as Chromium does it.
    let mut settings = vec![];
    let mut certificates = BTreeMap::new();
    for (domain, option) in [(Domain::User, None), (Domain::Admin, Some("-d"))] {
        for c in TrustSettings::new(domain).iter().map_err(odd)? {
            let der = c.to_der();
            let own = c.issuer() == c.subject();
            certificates.insert(name(&der), Certificate { der, own });
        }
        settings.push(exported(option, &folder.path().join("settings"))?);
    }
    let (trusted, distrusted) = sorted(&certificates, &settings);
    Ok(json!({ "trusted": trusted, "distrusted": distrusted }))
}

/// The system's own command, since the library leaves out that a setting is for one program or one website only.
fn exported(option: Option<&str>, to: &Path) -> io::Result<Settings> {
    let done = Command::new("/usr/bin/security")
        .arg("trust-settings-export")
        .args(option)
        .arg(to)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if !done.success() {
        return Err(odd(done));
    }
    let all = std::fs::read(to)?;
    std::fs::remove_file(to)?;
    parsed(&all)
}

/// Anything that isn't as expected is an error, as it could be a certificate that mustn't count.
fn parsed(file: &[u8]) -> io::Result<Settings> {
    let file = Value::from_reader(io::Cursor::new(file)).map_err(odd)?;
    let file = file.as_dictionary().ok_or(()).map_err(odd)?;
    if file.get("trustVersion").and_then(Value::as_signed_integer) != Some(1) {
        return Err(odd(()));
    }
    let list = file.get("trustList").and_then(Value::as_dictionary).ok_or(()).map_err(odd)?;
    let one = |(name, its): (&String, &Value)| {
        let settings = match its.as_dictionary()?.get("trustSettings") {
            // It counts for everything.
            None => vec![],
            Some(all) => all.as_array()?.iter().map(|s| s.as_dictionary().cloned()).collect::<Option<_>>()?,
        };
        Some((name.to_uppercase(), settings))
    };
    list.iter().map(one).collect::<Option<_>>().ok_or(()).map_err(odd)
}

fn name(der: &[u8]) -> String {
    Sha1::digest(der).iter().map(|b| format!("{b:02X}")).collect()
}

/// Which count and which don't, by the rules of Chromium's own reader (net/cert/internal/trust_store_mac.cc): the first of
/// `settings` with a word on a certificate decides.
fn sorted(certificates: &BTreeMap<String, Certificate>, settings: &[Settings]) -> (Vec<String>, Vec<String>) {
    let (mut trusted, mut distrusted) = (vec![], vec![]);
    for (name, c) in certificates {
        match settings.iter().find_map(|s| s.get(name).and_then(|its| verdict(its, c.own))) {
            Some(true) => trusted.push(BASE64_STANDARD.encode(&c.der)),
            Some(false) => distrusted.push(BASE64_STANDARD.encode(&c.der)),
            None => {}
        }
    }
    (trusted, distrusted)
}

/// Whether these settings make a certificate count for every website, or for none. They may say neither.
fn verdict(settings: &[Dictionary], own: bool) -> Option<bool> {
    if settings.is_empty() {
        return own.then_some(true);
    }
    settings.iter().find_map(|s| {
        // For one program, or one website's name: nothing that can be handed on.
        if s.contains_key("kSecTrustSettingsApplication") || s.contains_key("kSecTrustSettingsPolicyString") {
            return None;
        }
        if s.get("kSecTrustSettingsPolicy").is_some_and(|p| p.as_data() != Some(&WEBSITES)) {
            return None;
        }
        match s
            .get("kSecTrustSettingsResult")
            .map_or(Some(TRUST_ROOT), Value::as_signed_integer)?
        {
            DENY => Some(false),
            TRUST_AS_ROOT => Some(true),
            TRUST_ROOT if own => Some(true),
            _ => None,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As `security trust-settings-export` writes them.
    fn file(entries: &[(&str, &str)]) -> Vec<u8> {
        let list: String = entries
            .iter()
            .map(|(name, its)| {
                format!("<key>{name}</key><dict><key>issuerName</key><data>MAA=</data><key>modDate</key><date>2026-12-26T10:00:00Z</date>{its}</dict>")
            })
            .collect();
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>trustList</key><dict>{list}</dict><key>trustVersion</key><integer>1</integer></dict></plist>"#
        )
        .into_bytes()
    }

    fn settings(all: &[&str]) -> String {
        let all: String = all.iter().map(|s| format!("<dict>{s}</dict>")).collect();
        format!("<key>trustSettings</key><array>{all}</array>")
    }

    const SITES: &str =
        "<key>kSecTrustSettingsPolicy</key><data>KoZIhvdjZAED</data><key>kSecTrustSettingsPolicyName</key><string>sslServer</string>";
    const MAIL: &str =
        "<key>kSecTrustSettingsPolicy</key><data>KoZIhvdjZAEI</data><key>kSecTrustSettingsPolicyName</key><string>SMIME</string>";
    const ONE_SITE: &str = "<key>kSecTrustSettingsPolicyString</key><string>one.test</string>";
    const ONE_PROGRAM: &str = "<key>kSecTrustSettingsApplication</key><data>AAAA</data>";
    const ROOT: &str = "<key>kSecTrustSettingsResult</key><integer>1</integer>";
    const AS_ROOT: &str = "<key>kSecTrustSettingsResult</key><integer>2</integer>";
    const NO: &str = "<key>kSecTrustSettingsResult</key><integer>3</integer>";
    const NOTHING: &str = "<key>kSecTrustSettingsResult</key><integer>4</integer>";

    /// The verdict on one made-up certificate, whose settings are `user`'s and `admin`'s.
    fn judged(own: bool, user: Option<&str>, admin: Option<&str>) -> Option<bool> {
        let der = b"made up".to_vec();
        let its = name(&der);
        let read = |s: Option<&str>| parsed(&file(&s.map(|s| (its.as_str(), s)).into_iter().collect::<Vec<_>>())).unwrap();
        let all = BTreeMap::from([(its.clone(), Certificate { der, own })]);
        match sorted(&all, &[read(user), read(admin)]) {
            (t, d) if t.is_empty() && d.is_empty() => None,
            (t, d) if t == ["bWFkZSB1cA=="] && d.is_empty() => Some(true),
            (t, d) if t.is_empty() && d == ["bWFkZSB1cA=="] => Some(false),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_certificate_counts_for_websites_only_as_far_as_the_settings_say() {
        let s = |parts: &[&str]| parts.concat();
        for (what, own, its, verdict) in [
            ("no settings at all, a root", true, String::new(), Some(true)),
            ("no settings at all, not a root", false, String::new(), None),
            ("an empty list", true, settings(&[]), Some(true)),
            ("one that says nothing", true, settings(&[""]), Some(true)),
            (
                "as a tool for developers writes it",
                true,
                settings(&[&s(&[SITES, ROOT]), &s(&[MAIL, ROOT])]),
                Some(true),
            ),
            ("for mail only", true, settings(&[&s(&[MAIL, ROOT])]), None),
            ("not for mail", true, settings(&[&s(&[MAIL, NO])]), None),
            ("for one website only", true, settings(&[&s(&[SITES, ONE_SITE, ROOT])]), None),
            ("for one program only", true, settings(&[&s(&[SITES, ONE_PROGRAM, ROOT])]), None),
            ("never", true, settings(&[NO]), Some(false)),
            ("never for websites", false, settings(&[&s(&[SITES, NO])]), Some(false)),
            ("the first word counts", true, settings(&[&s(&[SITES, NO]), ROOT]), Some(false)),
            (
                "one that says nothing leaves it to the next",
                true,
                settings(&[NOTHING, NO]),
                Some(false),
            ),
            ("between, as a root", false, settings(&[AS_ROOT]), Some(true)),
            ("between, but said to be a root", false, settings(&[ROOT]), None),
            (
                "a number that isn't known",
                true,
                settings(&["<key>kSecTrustSettingsResult</key><integer>9</integer>"]),
                None,
            ),
            (
                "a policy that isn't one",
                true,
                settings(&["<key>kSecTrustSettingsPolicy</key><string>all</string>"]),
                None,
            ),
        ] {
            assert_eq!(judged(own, Some(&its), None), verdict, "{what}");
            assert_eq!(judged(own, None, Some(&its)), verdict, "{what}, for the whole computer");
        }
    }

    #[test]
    fn the_users_own_word_comes_before_the_computers() {
        let (yes, no, mail) = (settings(&[ROOT]), settings(&[NO]), settings(&[MAIL]));
        assert_eq!(judged(true, Some(&no), Some(&yes)), Some(false));
        assert_eq!(judged(true, Some(&yes), Some(&no)), Some(true));
        assert_eq!(judged(true, Some(&mail), Some(&no)), Some(false));
        assert_eq!(judged(true, None, None), None);
    }

    #[test]
    fn settings_that_cannot_be_read_are_an_error_and_not_an_empty_list() {
        assert!(parsed(&file(&[])).unwrap().is_empty());
        let fine = String::from_utf8(file(&[("AB", &settings(&[NO]))])).unwrap();
        assert!(parsed(fine.as_bytes()).is_ok());
        for wrong in [
            String::new(),
            "no".into(),
            fine[..fine.len() / 2].into(),
            fine.replace("trustList", "list"),
            fine.replace(
                "<key>trustVersion</key><integer>1</integer>",
                "<key>trustVersion</key><integer>2</integer>",
            ),
            fine.replace("<array>", "<string>").replace("</array>", "</string>"),
            fine.replace("<array><dict>", "<array><string>x</string><dict>"),
        ] {
            assert!(parsed(wrong.as_bytes()).is_err(), "{wrong}");
        }
    }

    #[test]
    fn this_computers_own_can_be_read() {
        // Nothing of it is shown, whatever is wrong.
        let all = read().ok().filter(|all| all["trusted"].is_array() && all["distrusted"].is_array());
        assert!(all.is_some());
    }
}
