//! Extensions, on macOS only, where the system keeps the engine to the proxy (`lock.rs`): a background has no page, so no rule for pages
//! sees it. Each gets a copy in the engine's own folder, with a manifest written here that has nothing but what is allowed
//! (docs/product/engine-extensions.md).
use serde_json::{Map, Value, json};
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};

/// All else is refused, also what a later Chromium adds: some change the proxy, go around it, or are developer tools.
const PERMISSIONS: [&str; 4] = ["storage", "unlimitedStorage", "scripting", "alarms"];
/// What there is no place for here, such as a button. An extension mostly does something without it, so it is left out.
const LEFT_OUT: [&str; 17] = [
    "action",
    "author",
    "commands",
    "homepage_url",
    "icons",
    "incognito",
    "key",
    "minimum_chrome_version",
    "offline_enabled",
    "omnibox",
    "options_page",
    "options_ui",
    "short_name",
    "update_url",
    "version_name",
    "browser_specific_settings",
    "differential_fingerprint",
];
const FILES: usize = 5000;
const BYTES: u64 = 100 << 20;
const FIRST: &str = include_str!("first.js");

/// Why one isn't loaded: a word for the app, and what of the extension it is about.
#[derive(Debug, PartialEq)]
pub struct No(pub &'static str, pub String);
type Its<T> = Result<T, No>;

fn no<T>(why: &'static str, what: impl Into<String>) -> Its<T> {
    Err(No(why, what.into()))
}
fn list<'a>(of: &'a Value, name: &str) -> Its<&'a [Value]> {
    match of {
        Value::Null => Ok(&[]),
        Value::Array(all) => Ok(all),
        _ => no("manifest", name),
    }
}
fn word<'a>(of: &'a Value, name: &str) -> Its<&'a str> {
    of.as_str().ok_or_else(|| No("manifest", name.to_owned()))
}

/// The websites that patterns name. `<all_urls>` would be the user's files too, which a background may read when it is loaded this way.
fn sites(all: &Value, name: &str) -> Its<Value> {
    let mut now = Vec::new();
    for one in list(all, name)? {
        match word(one, name)? {
            "<all_urls>" => now.extend(["http://*/*", "https://*/*"].map(Value::from)),
            its if ["http://", "https://", "*://"].iter().any(|s| its.starts_with(s)) => now.push(one.clone()),
            other => return no("address", other),
        }
    }
    Ok(now.into())
}
/// The fields of `from` that are in `names`; another one is refused. Those with websites hold only such.
fn only(from: &Value, name: &str, names: &[&str]) -> Its<Map<String, Value>> {
    let Value::Object(from) = from else { return no("manifest", name) };
    from.iter()
        .map(|(key, value)| match key.as_str() {
            "matches" | "exclude_matches" => Ok((key.clone(), sites(value, key)?)),
            _ if names.contains(&key.as_str()) => Ok((key.clone(), value.clone())),
            _ => no("manifest", format!("{name}.{key}")),
        })
        .collect()
}

struct Background {
    /// Its script, in the extension's folder.
    script: PathBuf,
    module: bool,
}

/// The manifest as Chromium gets it. The background's script is put in when it is known (`prepare`).
fn manifest(from: &Value) -> Its<(Map<String, Value>, Option<Background>)> {
    let Value::Object(from) = from else { return no("manifest", "") };
    let mut now = Map::new();
    let mut back = None;
    if from.get("manifest_version") != Some(&json!(3)) {
        return no("version", "");
    }
    for (key, value) in from {
        let its = match key.as_str() {
            "manifest_version" | "name" | "version" | "description" | "default_locale" => value.clone(),
            "permissions" => {
                for one in list(value, key)? {
                    let one = word(one, key)?;
                    if !PERMISSIONS.contains(&one) {
                        return no("permission", one);
                    }
                }
                value.clone()
            }
            "host_permissions" => sites(value, key)?,
            "content_scripts" => {
                let names = [
                    "js",
                    "css",
                    "run_at",
                    "all_frames",
                    "match_about_blank",
                    "match_origin_as_fallback",
                    "world",
                    "include_globs",
                    "exclude_globs",
                ];
                list(value, key)?
                    .iter()
                    .map(|v| Ok(only(v, key, &names)?.into()))
                    .collect::<Its<Vec<Value>>>()?
                    .into()
            }
            "web_accessible_resources" => list(value, key)?
                .iter()
                .map(|v| Ok(only(v, key, &["resources", "use_dynamic_url"])?.into()))
                .collect::<Its<Vec<Value>>>()?
                .into(),
            // Chromium refuses one that allows more than its own.
            "content_security_policy" => {
                json!({ "extension_pages": value["extension_pages"].as_str().unwrap_or("script-src 'self'; object-src 'self'") })
            }
            "background" => {
                let its = only(value, key, &["service_worker", "type"])?;
                let script = PathBuf::from(word(its.get("service_worker").unwrap_or(&Value::Null), key)?.trim_start_matches('/'));
                if script.components().any(|c| !matches!(c, Component::Normal(_))) || script.file_name().is_none() {
                    return no("manifest", key);
                }
                back = Some(Background {
                    script,
                    module: its.get("type").is_some_and(|t| t == "module"),
                });
                continue;
            }
            _ if LEFT_OUT.contains(&key.as_str()) => continue,
            _ => return no("manifest", key),
        };
        now.insert(key.clone(), its);
    }
    Ok((now, back))
}

/// Copies plain files only: a link would lead out of the folder.
fn copy(from: &Path, to: &Path, top: bool, left: &mut (usize, u64)) -> io::Result<()> {
    let much = || io::Error::from(io::ErrorKind::FileTooLarge);
    fs::create_dir(to)?;
    for one in fs::read_dir(from)? {
        let one = one?;
        let (kind, name) = (one.file_type()?, one.file_name());
        // Chromium takes no folder with such a name but this one.
        let its = name.to_string_lossy();
        if its.starts_with('.') || top && its.starts_with('_') && its != "_locales" {
            continue;
        }
        left.0 = left.0.checked_sub(1).ok_or_else(much)?;
        if kind.is_dir() {
            copy(&one.path(), &to.join(name), false, left)?;
        } else if kind.is_file() {
            left.1 = left.1.checked_sub(one.metadata()?.len()).ok_or_else(much)?;
            fs::write(to.join(name), fs::read(one.path())?)?;
        } else {
            return Err(io::ErrorKind::InvalidInput.into());
        }
    }
    Ok(())
}

/// A name in this folder that nothing has yet.
fn free(folder: &Path) -> PathBuf {
    (0..)
        .map(|n| folder.join(format!("ngtr-{n}.js")))
        .find(|p| !p.exists())
        .expect("a name")
}

/// Lets the backgrounds of those in `place` go on: the engine has signed in to the proxy (`first.js`).
pub fn signed_in(place: &Path) {
    for one in fs::read_dir(place).into_iter().flatten().flatten() {
        // Without it their requests wait longer, and nothing else is lost.
        let _ = fs::write(one.path().join("ngtr-signed-in"), "");
    }
}

/// Makes the copy that Chromium loads, in `to`, which isn't there yet.
pub fn prepare(from: &Path, to: &Path) -> Its<()> {
    let bad = |_| No("files", String::new());
    let text = fs::read_to_string(from.join("manifest.json")).map_err(bad)?;
    let its = serde_json::from_str(text.trim_start_matches('\u{feff}')).or(no("manifest", ""))?;
    let (mut now, back) = manifest(&its)?;
    copy(from, to, true, &mut (FILES, BYTES)).map_err(bad)?;
    if let Some(Background { script, module }) = back {
        if !to.join(&script).is_file() {
            return no("manifest", "background");
        }
        // Beside its own script, which may name others from where it is.
        let folder = script.parent().unwrap_or(Path::new(""));
        let name = |p: &Path| json!(format!("./{}", p.file_name().unwrap_or_default().to_string_lossy()));
        let first = free(&to.join(folder));
        fs::write(&first, FIRST).map_err(bad)?;
        let start = free(&to.join(folder));
        let (first, own) = (name(&first), name(&script));
        let text = if module {
            format!("import {first};\nimport {own};\n")
        } else {
            format!("importScripts({first}, {own});\n")
        };
        fs::write(&start, text).map_err(bad)?;
        let start = folder.join(start.file_name().unwrap_or_default());
        let mut its = json!({ "service_worker": start.to_string_lossy() });
        if module {
            its["type"] = "module".into();
        }
        now.insert("background".into(), its);
    }
    fs::write(to.join("manifest.json"), Value::from(now).to_string()).map_err(bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(more: Value) -> Its<Value> {
        let mut all = json!({ "manifest_version": 3, "name": "x", "version": "1" });
        all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        manifest(&all).map(|(now, _)| now.into())
    }

    #[test]
    fn an_extension_that_wants_more_than_is_allowed_is_refused_with_what_it_was() {
        for name in [
            "proxy",
            "privacy",
            "debugger",
            "nativeMessaging",
            "cookies",
            "management",
            "downloads",
            "webRequest",
            "declarativeNetRequest",
            "tabs",
            "offscreen",
            "activeTab",
            "newInChrome200",
            "http://*/*",
        ] {
            assert_eq!(with(json!({ "permissions": ["storage", name] })), no("permission", name));
        }
        for (key, value) in [
            ("optional_permissions", json!(["proxy"])),
            ("optional_host_permissions", json!(["<all_urls>"])),
            ("externally_connectable", json!({})),
            ("chrome_settings_overrides", json!({})),
            ("chrome_url_overrides", json!({})),
            ("devtools_page", json!("x.html")),
            ("side_panel", json!({})),
            ("sandbox", json!({})),
            ("declarative_net_request", json!({})),
            ("oauth2", json!({})),
            ("something_new", json!(1)),
        ] {
            assert_eq!(with(json!({ key: value })), no("manifest", key));
        }
        assert_eq!(with(json!({ "manifest_version": 2 })), no("version", ""));
        assert_eq!(
            with(json!({ "background": { "page": "x.html" } })),
            no("manifest", "background.page")
        );
        for script in ["../x.js", "a/../../x.js", "", "/", "a/.."] {
            assert_eq!(
                with(json!({ "background": { "service_worker": script } })),
                no("manifest", "background"),
                "{script}"
            );
        }
        for (key, value) in [
            ("permissions", json!("proxy")),
            ("permissions", json!([1])),
            ("host_permissions", json!({})),
            ("content_scripts", json!([1])),
        ] {
            assert_eq!(with(json!({ key: value })), no("manifest", key));
        }
        assert_eq!(
            with(json!({ "content_scripts": [{ "matches": [], "js": [], "new": 1 }] })),
            no("manifest", "content_scripts.new")
        );
    }

    #[test]
    fn it_is_for_websites_only_and_never_for_the_users_files() {
        let web = json!(["http://*/*", "https://*/*"]);
        let all = json!(["<all_urls>"]);
        let now = with(json!({ "host_permissions": all, "content_scripts": [{ "matches": all, "js": ["a.js"] }], "web_accessible_resources": [{ "resources": ["a"], "matches": all }] })).unwrap();
        assert_eq!(
            [
                &now["host_permissions"],
                &now["content_scripts"][0]["matches"],
                &now["web_accessible_resources"][0]["matches"]
            ],
            [&web; 3]
        );
        for address in [
            "file:///*",
            "file://*",
            "ftp://x/*",
            "chrome-extension://x/*",
            "chrome://*/*",
            "*",
            "data:*",
            "ws://x/*",
        ] {
            assert_eq!(with(json!({ "host_permissions": [address] })), no("address", address));
            assert_eq!(
                with(json!({ "content_scripts": [{ "matches": [address], "js": ["a.js"] }] })),
                no("address", address)
            );
        }
        // What there is no place for doesn't reach Chromium.
        assert_eq!(
            with(json!({ "action": {}, "key": "x", "update_url": "http://x/", "incognito": "split" })),
            with(json!({}))
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_copy_has_plain_files_and_a_background_that_begins_with_ours() {
        let folder = std::env::temp_dir().join(format!("ngtr-extension-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        let from = folder.join("from");
        fs::create_dir_all(from.join("js")).unwrap();
        fs::create_dir_all(from.join("_metadata")).unwrap();
        fs::write(from.join("js/back.js"), "1").unwrap();
        fs::write(from.join("js/ngtr-0.js"), "its own").unwrap();
        fs::write(
            from.join("manifest.json"),
            "\u{feff}{\"manifest_version\":3,\"name\":\"x\",\"version\":\"1\",\"background\":{\"service_worker\":\"/js/back.js\"}}",
        )
        .unwrap();
        let to = folder.join("to");
        prepare(&from, &to).unwrap();
        let now: Value = serde_json::from_str(&fs::read_to_string(to.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(now["background"], json!({ "service_worker": "js/ngtr-2.js" }));
        assert_eq!(
            fs::read_to_string(to.join("js/ngtr-2.js")).unwrap(),
            "importScripts(\"./ngtr-1.js\", \"./back.js\");\n"
        );
        assert_eq!(fs::read_to_string(to.join("js/ngtr-1.js")).unwrap(), FIRST);
        assert_eq!(fs::read_to_string(to.join("js/ngtr-0.js")).unwrap(), "its own");
        assert!(!to.join("_metadata").exists());
        std::os::unix::fs::symlink("/etc/hosts", from.join("hosts")).unwrap();
        assert_eq!(prepare(&from, &folder.join("other")), no("files", ""));
        fs::remove_dir_all(&folder).unwrap();
    }
}
