//! Extensions, on macOS and Linux only, where the system keeps the engine to the proxy (`lock.rs`, `apart.rs`): a background has no page, so no rule for pages
//! sees it. Each gets a copy in the engine's own folder, with a manifest written here that has nothing but what is allowed
//! (docs/product/engine-extensions.md).
use crate::{engine::OUT, out::Said};
use cef::*;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{
    ffi::c_int,
    fs,
    io::{self, Read},
    path::{Component, Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// One that the app wants loaded.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Extension {
    pub folder: PathBuf,
    /// Its files as the user said yes to them (`sum`).
    pub sum: String,
    /// What it had stored when an engine with it ended, from the app, which keeps it sealed. None the first time.
    #[serde(default)]
    pub kept: Option<Value>,
}

/// No other reaches Chromium, also none that a later one adds: some change the proxy, go around it, or are developer tools. Those are left
/// out, as in the Electron app, and the app says which ones before the user says yes. What needs them doesn't work, and the rest does.
/// With the last two, Chromium itself blocks what websites load, by the extension's rules. Rules that send a request elsewhere or change its
/// headers work only on sites that the extension may read, and none works on what another one or the engine asks for.
const PERMISSIONS: [&str; 6] = [
    "storage",
    "unlimitedStorage",
    "scripting",
    "alarms",
    "declarativeNetRequest",
    "declarativeNetRequestWithHostAccess",
];
const SCRIPTS: [&str; 9] = [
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
/// Patterns for anything else are left out.
fn sites(all: &Value, name: &str) -> Its<Vec<Value>> {
    let mut now = Vec::new();
    for one in list(all, name)? {
        match word(one, name)? {
            "<all_urls>" => now.extend(["http://*/*", "https://*/*"].map(Value::from)),
            its if ["http://", "https://", "*://"].iter().any(|s| its.starts_with(s)) => now.push(one.clone()),
            _ => {}
        }
    }
    Ok(now)
}
/// Each thing in a list that is for websites, with those of its fields that are in `names`. One that is for no website goes.
fn for_sites(all: &Value, name: &str, names: &[&str]) -> Its<Value> {
    let mut now: Vec<Value> = Vec::new();
    for one in list(all, name)? {
        let Value::Object(from) = one else { return no("manifest", name) };
        let mut its: Map<String, Value> = from
            .iter()
            .filter(|(k, _)| names.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let matches = sites(&one["matches"], "matches")?;
        if matches.is_empty() {
            continue;
        }
        its.insert("matches".into(), matches.into());
        if let Some(not) = from.get("exclude_matches") {
            its.insert("exclude_matches".into(), sites(not, "exclude_matches")?.into());
        }
        now.push(its.into());
    }
    Ok(now.into())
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
            // Files with rules, all in its folder.
            "declarative_net_request" => {
                let mut files = Vec::new();
                for one in list(&value["rule_resources"], key)? {
                    let path = word(&one["path"], key)?.trim_start_matches('/');
                    if path.is_empty() || Path::new(path).components().any(|c| !matches!(c, Component::Normal(_))) {
                        return no("manifest", key);
                    }
                    files.push(json!({ "id": word(&one["id"], key)?, "enabled": one["enabled"] == true, "path": path }));
                }
                json!({ "rule_resources": files })
            }
            "permissions" => {
                let all = list(value, key)?
                    .iter()
                    .filter(|p| p.as_str().is_some_and(|p| PERMISSIONS.contains(&p)));
                all.cloned().collect::<Vec<_>>().into()
            }
            "host_permissions" => sites(value, key)?.into(),
            "content_scripts" => for_sites(value, key, &SCRIPTS)?,
            "web_accessible_resources" => for_sites(value, key, &["resources", "use_dynamic_url"])?,
            // Chromium refuses one that allows more than its own.
            "content_security_policy" => {
                json!({ "extension_pages": value["extension_pages"].as_str().unwrap_or("script-src 'self'; object-src 'self'") })
            }
            "background" => {
                // One of the older kind, which this Chromium doesn't run.
                let Some(script) = value["service_worker"].as_str() else {
                    return no("version", key);
                };
                let script = PathBuf::from(script.trim_start_matches('/'));
                if script.components().any(|c| !matches!(c, Component::Normal(_))) || script.file_name().is_none() {
                    return no("manifest", key);
                }
                back = Some(Background {
                    script,
                    module: value["type"] == "module",
                });
                continue;
            }
            _ => continue,
        };
        now.insert(key.clone(), its);
    }
    Ok((now, back))
}

/// What is found while one is copied.
struct Found {
    /// How many files and bytes it may still have.
    left: (usize, u64),
    /// Each file's place in the folder, and its bytes' SHA-256.
    files: Vec<(String, String)>,
}

/// One for all its files, whether Chromium gets them or not. The app has the same (`sumOf` in `browser-extensions.ts`).
fn sum(mut files: Vec<(String, String)>) -> String {
    files.sort();
    let all: String = files.iter().map(|(name, its)| format!("{its} {name}\0")).collect();
    hex(all.as_bytes())
}
fn hex(of: &[u8]) -> String {
    Sha256::digest(of).iter().map(|b| format!("{b:02x}")).collect()
}

/// Copies plain files only: a link would lead out of the folder. Without `to` they are only looked at.
fn copy(from: &Path, to: Option<&Path>, at: &str, found: &mut Found) -> io::Result<()> {
    let much = || io::Error::from(io::ErrorKind::FileTooLarge);
    if let Some(to) = to {
        fs::create_dir(to)?;
    }
    for one in fs::read_dir(from)? {
        let one = one?;
        let (kind, name) = (one.file_type()?, one.file_name());
        // Chromium takes no folder with such a name but this one.
        let its = name.to_str().ok_or(io::ErrorKind::InvalidInput)?;
        // The Finder leaves one in a folder that is looked at.
        if its == ".DS_Store" {
            continue;
        }
        let wanted = !its.starts_with('.') && (!at.is_empty() || !its.starts_with('_') || its == "_locales");
        let to = to.filter(|_| wanted).map(|to| to.join(its));
        found.left.0 = found.left.0.checked_sub(1).ok_or_else(much)?;
        if kind.is_dir() {
            copy(&one.path(), to.as_deref(), &format!("{at}{its}/"), found)?;
        } else if kind.is_file() {
            found.left.1 = found.left.1.checked_sub(one.metadata()?.len()).ok_or_else(much)?;
            // What is copied is what is summed up, also when somebody changes it now.
            let bytes = fs::read(one.path())?;
            found.files.push((format!("{at}{its}"), hex(&bytes)));
            if let Some(to) = to {
                fs::write(to, bytes)?;
            }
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

/// What the engine tells a background once it has signed in to the proxy, by being there (`first.js`).
const SIGNED_IN: &str = "ngtr-signed-in";
/// What it had stored, until it has it back.
const KEPT: &str = "ngtr-kept.json";
/// Where `first.js` says things. No such request leaves the engine (`Hears`).
const HEARS: &str = "http://extension.ngtr.invalid/";

/// Makes the copy that Chromium loads, in `to`, which isn't there yet. `secret`: what it says who it is with.
pub fn prepare(from: &Extension, to: &Path, secret: &str) -> Its<()> {
    let bad = |_| No("files", String::new());
    let mut found = Found {
        left: (FILES, BYTES),
        files: Vec::new(),
    };
    copy(&from.folder, Some(to), "", &mut found).map_err(bad)?;
    if sum(found.files) != from.sum {
        return no("changed", "");
    }
    let text = fs::read_to_string(to.join("manifest.json")).map_err(bad)?;
    let its = serde_json::from_str(text.trim_start_matches('\u{feff}')).or(no("manifest", ""))?;
    let (mut now, back) = manifest(&its)?;
    // One without a background gets ours alone, as somebody has to look after what it stores.
    let own = back.as_ref().map(|b| b.script.as_path());
    if own.is_some_and(|own| !to.join(own).is_file()) {
        return no("manifest", "background");
    }
    // Beside its own script, which may name others from where it is.
    let folder = own.and_then(Path::parent).unwrap_or(Path::new(""));
    let name = |p: &Path| json!(format!("./{}", p.file_name().unwrap_or_default().to_string_lossy()));
    let first = free(&to.join(folder));
    let ours = FIRST.replacen("\"HEARS\"", &json!(format!("{HEARS}{secret}")).to_string(), 1);
    fs::write(&first, ours).map_err(bad)?;
    let start = free(&to.join(folder));
    let all: Vec<Value> = [first.as_path()].into_iter().chain(own).map(name).collect();
    let module = back.as_ref().is_some_and(|b| b.module);
    let mut text: String = if module {
        all.iter().map(|one| format!("import {one};\n")).collect()
    } else {
        all.iter().map(|one| format!("importScripts({one});\n")).collect()
    };
    // The last line isn't reached when its own script can't run.
    text.push_str("dispatchEvent(new Event(\"ngtr-ran\"));\n");
    fs::write(&start, text).map_err(bad)?;
    let start = folder.join(start.file_name().unwrap_or_default());
    let mut its = json!({ "service_worker": start.to_string_lossy() });
    if module {
        its["type"] = "module".into();
    }
    now.insert("background".into(), its);
    let kept = from.kept.as_ref().filter(|k| stored(k));
    fs::write(to.join(KEPT), json!({ "again": from.kept.is_some(), "kept": kept }).to_string()).map_err(bad)?;
    fs::write(to.join("manifest.json"), Value::from(now).to_string()).map_err(bad)
}

/// Whether it can be what an extension stored: each of its places by name.
fn stored(all: &Value) -> bool {
    all.as_object().is_some_and(|all| {
        all.iter()
            .all(|(place, its)| ["local", "sync"].contains(&place.as_str()) && its.is_object())
    })
}

/// The extensions of this engine that were given to Chromium.
struct Loaded {
    /// Its place among those that the app wanted.
    n: usize,
    copy: PathBuf,
    secret: String,
    /// It said that it runs, and has what it had stored.
    runs: bool,
    /// What it has stored, and wasn't told to the app yet.
    new: Option<Value>,
}
struct All {
    loaded: Vec<Loaded>,
    /// What waits until all of them run.
    ready: Option<fn()>,
}
static ALL: Mutex<All> = Mutex::new(All {
    loaded: Vec::new(),
    ready: None,
});
fn all() -> MutexGuard<'static, All> {
    ALL.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The copies that Chromium gets, as its switch wants them. The app hears which ones aren't loaded, and why.
pub fn loadable(wanted: &[Extension], folder: &Path) -> io::Result<String> {
    if wanted.is_empty() {
        return Ok(String::new());
    }
    let place = folder.join("extensions");
    fs::create_dir(&place)?;
    // Chromium takes no link on the way there.
    let place = place.canonicalize()?;
    let mut now = Vec::new();
    for (n, from) in wanted.iter().enumerate() {
        let copy = place.join(n.to_string());
        let mut random = [0; 16];
        fs::File::open("/dev/urandom")?.read_exact(&mut random)?;
        let secret: String = random.iter().map(|b| format!("{b:02x}")).collect();
        match prepare(from, &copy, &secret) {
            Ok(()) => {
                now.push(
                    copy.to_str()
                        .filter(|t| !t.contains(','))
                        .ok_or(io::ErrorKind::InvalidInput)?
                        .to_owned(),
                );
                all().loaded.push(Loaded {
                    n,
                    copy,
                    secret,
                    runs: false,
                    new: None,
                });
            }
            Err(No(why, what)) => OUT.say(0, &Said::ExtensionRefused { n, why, what: &what }),
        }
    }
    Ok(now.join(","))
}

/// Lets their backgrounds go on: the engine has signed in to the proxy.
pub fn signed_in() {
    for one in &all().loaded {
        // Without it their requests wait longer, and nothing else is lost.
        let _ = fs::write(one.copy.join(SIGNED_IN), "");
    }
}

/// So long pages wait for them.
const STARTS_MS: i64 = 8000;
/// Calls `ready` once all run and have what they had stored, as their scripts in pages read that too. One that doesn't come is named.
pub fn when_they_run(ready: fn()) {
    all().ready = Some(ready);
    go_on(false);
    post_delayed_task(ThreadId::UI, Some(&mut GoOn::new(true)), STARTS_MS);
}
wrap_task! {
    struct GoOn { late: bool }
    impl Task {
        fn execute(&self) {
            go_on(self.late);
        }
    }
}
fn go_on(late: bool) {
    let mut its = all();
    if !late && its.loaded.iter().any(|one| !one.runs) {
        return;
    }
    let Some(ready) = its.ready.take() else { return };
    let never: Vec<usize> = its.loaded.iter().filter(|one| !one.runs).map(|one| one.n).collect();
    drop(its);
    for n in never {
        OUT.say(0, &Said::ExtensionRefused { n, why: "load", what: "" });
    }
    ready();
}

/// All that one may have stored, as text. The app has the same limit.
const MOST: usize = 10 << 20;
// Hears what isn't asked for by a page: Chromium brings the requests of backgrounds here.
wrap_request_context_handler! {
    pub struct Backgrounds;
    impl RequestContextHandler {
        fn resource_request_handler(&self, browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, _is_navigation: c_int, _is_download: c_int, initiator: Option<&CefString>, _disable_default_handling: Option<&mut c_int>) -> Option<ResourceRequestHandler> {
            let url = CefString::from(&request?.url()).to_string();
            let from = initiator.map(ToString::to_string).unwrap_or_default();
            // A script of an extension's in a page asks in the page's name.
            let theirs = browser.is_none() && from.starts_with("chrome-extension://");
            url.starts_with(HEARS).then(|| Hears::new(theirs))
        }
    }
}
wrap_resource_request_handler! {
    struct Hears { theirs: bool }
    impl ResourceRequestHandler {
        /// It never goes on. `first.js` waits for the end of one before it says the next.
        fn on_before_resource_load(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, request: Option<&mut Request>, callback: Option<&mut Callback>) -> ReturnValue {
            let (Some(request), true) = (request, self.theirs) else {
                return ReturnValue::CANCEL;
            };
            heard(request);
            let ends = callback.map(|c| post_delayed_task(ThreadId::IO, Some(&mut End::new(c.clone())), NEXT_MS));
            if ends == Some(1) { ReturnValue::CONTINUE_ASYNC } else { ReturnValue::CANCEL }
        }
    }
}
/// So long after one the next may come.
const NEXT_MS: i64 = 200;
wrap_task! {
    struct End { request: Callback }
    impl Task {
        fn execute(&self) {
            self.request.cancel();
        }
    }
}
fn heard(request: &Request) {
    let url = CefString::from(&request.url()).to_string();
    let text = said(request);
    let mut its = all();
    let Some(one) = its
        .loaded
        .iter_mut()
        .find(|one| url.strip_prefix(HEARS) == Some(one.secret.as_str()))
    else {
        return;
    };
    let new = !std::mem::replace(&mut one.runs, true);
    let waits = one.new.is_some();
    if new {
        // Or a background that starts again would get the old ones back.
        let _ = fs::remove_file(one.copy.join(KEPT));
    }
    // Unknown input: an extension may say this itself. It can only change what is its own.
    match text.and_then(|t| serde_json::from_slice::<Value>(&t).ok()) {
        Some(now) if stored(&now) => one.new = Some(now),
        Some(Value::Null) => {}
        _ => eprintln!("What an extension stored came without its text, or can't be read."),
    }
    let tells = !waits && one.new.is_some();
    drop(its);
    if tells {
        post_delayed_task(ThreadId::UI, Some(&mut Tell::new()), TELLS_MS);
    }
    if new {
        post_task(ThreadId::UI, Some(&mut GoOn::new(false)));
    }
}
/// What is sent with a request, unless that is more than is kept.
fn said(request: &Request) -> Option<Vec<u8>> {
    let data = request.post_data()?;
    let mut parts = vec![None; data.element_count()];
    data.elements(Some(&mut parts));
    let mut all = Vec::new();
    for part in parts.into_iter().flatten() {
        let long = part.bytes_count();
        if all.len() + long > MOST {
            return None;
        }
        let from = all.len();
        all.resize(from + long, 0);
        let got = part.bytes(long, all[from..].as_mut_ptr());
        all.truncate(from + got.min(long));
    }
    Some(all)
}

/// What they store in so long is told at once.
const TELLS_MS: i64 = 1000;
wrap_task! {
    struct Tell;
    impl Task {
        fn execute(&self) {
            tell();
        }
    }
}
/// Tells the app what they have stored since the last time.
pub fn tell() {
    let new: Vec<(usize, Value)> = all().loaded.iter_mut().filter_map(|one| Some((one.n, one.new.take()?))).collect();
    for (n, all) in new {
        OUT.say(0, &Said::ExtensionStored { n, all: &all });
    }
}

/// A background that takes more than this is ended. Chromium starts it again when something happens that it waits for.
const ROOM: u64 = 512 << 20;
/// So is one that has worked for so long beyond this part of a processor, which it may always have: after half a minute with a whole one, and
/// later with less, as on a computer with much to do. What it doesn't use is taken off again. Chromium by itself lets one work for five minutes.
const BUSY: f32 = 22.5;
const PART: f32 = 0.25;
const LOOK: Duration = Duration::from_secs(1);

/// Chromium ends one too that hasn't answered it for half a minute or more, which comes first where a loop gets little of a processor, as on a Mac
/// with Intel. It says so to nobody, and one that had nothing to do goes away in the same way. That one has rested by then, for half a
/// minute: one that is gone and used more than this of a processor, without a rest for so many seconds, was ended for its silence.
const RESTS: f32 = 0.05;
const RESTLESS: f32 = 20.0;

/// How one has worked until now.
#[derive(Clone, Copy, Default)]
struct Worked {
    /// The seconds that count against it.
    against: f32,
    /// The part of a processor that it used in the last seconds.
    lately: f32,
    /// The seconds since it rested.
    restless: f32,
}

impl Worked {
    /// It used this part of a processor for so many seconds more.
    fn and(self, part: f32, seconds: f32) -> Worked {
        let lately = self.lately + (part - self.lately) * (seconds / 5.0).min(1.0);
        Worked {
            against: (self.against + (part - PART) * seconds).max(0.0),
            lately,
            restless: if lately > RESTS { self.restless + seconds } else { 0.0 },
        }
    }
    fn too_long(&self) -> bool {
        self.against > BUSY
    }
    /// Asked of one that is gone, and that nobody here ended.
    fn was_silent(&self) -> bool {
        self.restless >= RESTLESS
    }
}

/// Whether `engine` started it, or one that it started: on Linux two are in between.
fn belongs(engine: u32, mut to: u32, parent: impl Fn(u32) -> Option<u32>) -> bool {
    for _ in 0..4 {
        match parent(to) {
            Some(p) if p == engine => return true,
            Some(p) => to = p,
            None => return false,
        }
    }
    false
}

/// Whether an extension runs in it. On Linux it says so itself before anything of the extension's does (`inside.rs`).
#[cfg(target_os = "linux")]
fn is_background(p: &sysinfo::Process) -> bool {
    fs::read(format!("/proc/{}/comm", p.pid())).is_ok_and(|name| name.trim_ascii_end() == crate::inside::BACKGROUND.to_bytes())
}
#[cfg(not(target_os = "linux"))]
fn is_background(p: &sysinfo::Process) -> bool {
    p.cmd()
        .iter()
        .any(|part| part.to_str().and_then(|p| p.strip_prefix("--")) == Some(crate::inside::EXTENSION))
}

/// Looks after the backgrounds from a thread of its own.
pub fn watch() {
    let Ok(mut system) = System::new() else {
        eprintln!("Nobody could look after the extensions.");
        std::process::exit(1);
    };
    std::thread::spawn(move || {
        let what = ProcessRefreshKind::nothing()
            .without_tasks()
            .with_cpu()
            .with_memory()
            .with_cmd(UpdateKind::OnlyIfNotSet);
        // Once it was one it stays one, whatever it calls itself later. Its number may be another's one day, but not with the same start.
        // Beside it, what counts against it, and the milliseconds it had worked in all. That is held against the clock: the part of a
        // processor that `sysinfo` gives goes by the ticks of all processors, and on CI's Mac with Intel no busy one was ever ended by it.
        let mut busy: Vec<((sysinfo::Pid, u64), Worked, u64)> = Vec::new();
        let mut last = Instant::now();
        loop {
            std::thread::sleep(LOOK);
            let began = Instant::now();
            system.refresh_processes_specifics(ProcessesToUpdate::All, true, what);
            crate::hold::slow("extensions", began);
            let seconds = std::mem::replace(&mut last, Instant::now()).elapsed().as_secs_f32();
            let parent = |of| Some(system.process(sysinfo::Pid::from_u32(of))?.parent()?.as_u32());
            let mut now = Vec::new();
            let mut there = Vec::new();
            for p in system.processes().values() {
                let which = (p.pid(), p.start_time());
                let known = busy
                    .iter()
                    .find(|(it, ..)| *it == which)
                    .map(|(_, before, till_then)| (*before, *till_then));
                if known.is_none() && !(belongs(std::process::id(), p.pid().as_u32(), parent) && is_background(p)) {
                    continue;
                }
                there.push(which);
                let in_all = p.accumulated_cpu_time();
                let (before, till_then) = known.unwrap_or((Worked::default(), in_all));
                let all = before.and(in_all.saturating_sub(till_then) as f32 / 1000.0 / seconds, seconds);
                let much = p.memory() > ROOM;
                if much || all.too_long() {
                    p.kill();
                    OUT.say(
                        0,
                        &Said::ExtensionStopped {
                            why: if much { "memory" } else { "busy" },
                        },
                    );
                } else {
                    now.push((which, all, in_all));
                }
            }
            for (which, all, _) in &busy {
                if !there.contains(which) && all.was_silent() {
                    OUT.say(0, &Said::ExtensionStopped { why: "silent" });
                }
            }
            busy = now;
        }
    });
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
    fn one_that_works_without_end_is_ended_on_a_busy_computer_too() {
        // The seconds after which one is ended that uses such a part, each second another.
        let ends = |part: &dyn Fn(u32) -> f32| {
            let mut all = Worked::default();
            (1..=3600).find(|&n| {
                all = all.and(part(n), 1.0);
                all.too_long()
            })
        };
        assert_eq!(ends(&|_| 1.0), Some(31));
        assert_eq!(ends(&|_| 0.5), Some(91));
        // It gets more and less from one second to the next.
        assert!(ends(&|n| if n % 5 == 0 { 0.1 } else { 0.9 }).is_some_and(|n| n < 60));
        // One that always works a little, and one that works for 14 seconds in each minute.
        assert_eq!(ends(&|_| 0.2), None);
        assert_eq!(ends(&|n| if n % 60 < 14 { 1.0 } else { 0.0 }), None);
    }

    #[test]
    fn one_that_chromium_ended_for_its_silence_is_told_from_one_that_had_nothing_to_do() {
        // How it worked in each second until it was gone.
        let silent =
            |seconds: u32, part: &dyn Fn(u32) -> f32| (0..seconds).fold(Worked::default(), |all, n| all.and(part(n), 1.0)).was_silent();
        // A loop, with what it got in CI on a Mac with Intel and beside others.
        for part in [1.0, 0.5, 0.15, 0.08] {
            assert!(silent(43, &|_| part), "{part}");
        }
        assert!(silent(43, &|n| if n % 5 == 0 { 0.0 } else { 0.4 }), "it gets more and less");
        assert!(silent(90, &|n| if n < 45 { 0.0 } else { 0.5 }), "it began late");
        // Chromium ends one after half a minute without anything to do, whatever it did before or does with a timer.
        assert!(!silent(40, &|n| if n < 10 { 1.0 } else { 0.0 }));
        assert!(!silent(60, &|_| 0.01));
        assert!(
            !silent(30, &|n| if n >= 26 { 1.0 } else { 0.0 }),
            "it worked at its end, for a moment"
        );
        assert!(!silent(300, &|n| if n % 30 < 5 { 1.0 } else { 0.0 }), "now and then");
    }

    /// On Linux there are two processes in between, and none was ever ended there, as only the engine's own children were looked at.
    #[test]
    fn a_background_is_found_wherever_chromium_starts_it() {
        // As on Ubuntu in CI: the one outside, the engine, what Chromium makes processes from, twice, and one of those.
        let parents = [(11, 10), (20, 11), (21, 20), (30, 21), (40, 10), (50, 40), (60, 61), (61, 60)];
        let its = |pid| belongs(11, pid, |of| parents.iter().find(|(pid, _)| *pid == of).map(|(_, parent)| *parent));
        assert_eq!(
            [10, 11, 20, 21, 30, 40, 50, 60, 70].map(its),
            [false, false, true, true, true, false, false, false, false]
        );
    }

    #[test]
    fn nothing_reaches_chromium_that_isnt_on_the_list() {
        for name in [
            "proxy",
            "privacy",
            "debugger",
            "nativeMessaging",
            "cookies",
            "management",
            "downloads",
            "webRequest",
            "declarativeNetRequestFeedback",
            "tabs",
            "offscreen",
            "activeTab",
            "newInChrome200",
            "http://*/*",
        ] {
            assert_eq!(
                with(json!({ "permissions": ["storage", name, 1] })).unwrap()["permissions"],
                json!(["storage"])
            );
        }
        let nothing = with(json!({})).unwrap();
        for key in [
            "optional_permissions",
            "optional_host_permissions",
            "externally_connectable",
            "chrome_settings_overrides",
            "chrome_url_overrides",
            "devtools_page",
            "side_panel",
            "sandbox",
            "oauth2",
            "action",
            "key",
            "update_url",
            "incognito",
            "something_new",
        ] {
            assert_eq!(with(json!({ key: ["<all_urls>"] })).unwrap(), nothing, "{key}");
        }
        let rules = |path: &str| {
            with(
                json!({ "declarative_net_request": { "more": 1, "rule_resources": [{ "id": "ads", "enabled": true, "path": path, "x": 1 }] } }),
            )
        };
        assert_eq!(
            rules("/rules/ads.json").unwrap()["declarative_net_request"],
            json!({ "rule_resources": [{ "id": "ads", "enabled": true, "path": "rules/ads.json" }] })
        );
        for path in ["../ads.json", "a/../../ads.json", "", "/"] {
            assert_eq!(rules(path), no("manifest", "declarative_net_request"), "{path}");
        }
        assert_eq!(with(json!({ "manifest_version": 2 })), no("version", ""));
        assert_eq!(with(json!({ "background": { "page": "x.html" } })), no("version", "background"));
        for script in ["../x.js", "a/../../x.js", "", "/", "a/.."] {
            let its = json!({ "background": { "service_worker": script } });
            assert_eq!(with(its), no("manifest", "background"), "{script}");
        }
        for (key, value) in [
            ("permissions", json!("proxy")),
            ("host_permissions", json!({})),
            ("host_permissions", json!([1])),
            ("content_scripts", json!([1])),
        ] {
            assert_eq!(with(json!({ key: value })), no("manifest", key));
        }
        let script = json!({ "matches": ["http://a/*"], "js": ["a.js"], "new": 1 });
        assert_eq!(
            with(json!({ "content_scripts": [script] })).unwrap()["content_scripts"],
            json!([{ "matches": ["http://a/*"], "js": ["a.js"] }])
        );
    }

    #[test]
    fn it_is_for_websites_only_and_never_for_the_users_files() {
        let web = json!(["http://*/*", "https://*/*"]);
        let all = json!(["<all_urls>"]);
        let now = with(json!({
            "host_permissions": all,
            "content_scripts": [{ "matches": all, "exclude_matches": ["file:///*"], "js": ["a.js"] }],
            "web_accessible_resources": [{ "resources": ["a"], "matches": all }],
        }))
        .unwrap();
        for its in [
            &now["host_permissions"],
            &now["content_scripts"][0]["matches"],
            &now["web_accessible_resources"][0]["matches"],
        ] {
            assert_eq!(its, &web);
        }
        assert_eq!(now["content_scripts"][0]["exclude_matches"], json!([]));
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
            let its = json!({ "host_permissions": [address], "content_scripts": [{ "matches": [address], "js": ["a.js"] }] });
            let now = with(its).unwrap();
            assert_eq!([&now["host_permissions"], &now["content_scripts"]], [&json!([]); 2], "{address}");
        }
    }

    #[test]
    fn what_was_stored_is_only_taken_in_its_form() {
        assert!(stored(&json!({ "local": { "a": 1 }, "sync": {} })) && stored(&json!({})));
        for bad in [
            json!(null),
            json!([]),
            json!({ "local": 1 }),
            json!({ "session": {} }),
            json!({ "local": {}, "x": {} }),
        ] {
            assert!(!stored(&bad), "{bad}");
        }
    }

    #[test]
    fn a_sum_is_the_same_as_the_apps() {
        // The same files are in desktop/src/app-host/extensions.test.ts.
        let files = [("manifest.json", "{}"), ("a/ü.js", "1"), ("a.js", "2")];
        let all = files.map(|(name, text)| (name.to_owned(), hex(text.as_bytes()))).to_vec();
        assert_eq!(sum(all), "828352dc1081066610d3b8cf74ea6b82fff91ab14581b2ecd1a82ef903561c35");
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
        let its = |kept| {
            let mut found = Found {
                left: (9, 999),
                files: Vec::new(),
            };
            let _ = copy(&from, None, "", &mut found);
            Extension {
                folder: from.clone(),
                sum: sum(found.files),
                kept,
            }
        };
        prepare(&its(Some(json!({ "local": { "a": 1 } }))), &to, "its-secret").unwrap();
        let read = |name: &str| fs::read_to_string(to.join(name)).unwrap();
        let now: Value = serde_json::from_str(&read("manifest.json")).unwrap();
        assert_eq!(now["background"], json!({ "service_worker": "js/ngtr-2.js" }));
        assert_eq!(
            read("js/ngtr-2.js"),
            "importScripts(\"./ngtr-1.js\");\nimportScripts(\"./back.js\");\ndispatchEvent(new Event(\"ngtr-ran\"));\n"
        );
        assert!(read("js/ngtr-1.js").contains(r#"ask("http://extension.ngtr.invalid/its-secret","#));
        assert_eq!(read("js/ngtr-0.js"), "its own");
        assert_eq!(
            serde_json::from_str::<Value>(&read(KEPT)).unwrap(),
            json!({ "again": true, "kept": { "local": { "a": 1 } } })
        );
        assert!(!to.join("_metadata").exists());
        // One without a background has ours alone.
        fs::write(from.join("manifest.json"), r#"{"manifest_version":3,"name":"x","version":"1"}"#).unwrap();
        prepare(&its(None), &folder.join("bare"), "s").unwrap();
        assert_eq!(
            fs::read_to_string(folder.join("bare/ngtr-1.js")).unwrap(),
            "importScripts(\"./ngtr-0.js\");\ndispatchEvent(new Event(\"ngtr-ran\"));\n"
        );
        // One that isn't what was said yes to, also in a file that Chromium wouldn't get.
        let known = its(None);
        fs::write(from.join("_metadata/new"), "").unwrap();
        assert_eq!(prepare(&known, &folder.join("changed"), "s"), no("changed", ""));
        std::os::unix::fs::symlink("/etc/hosts", from.join("hosts")).unwrap();
        assert_eq!(prepare(&its(None), &folder.join("other"), "s"), no("files", ""));
        fs::remove_dir_all(&folder).unwrap();
    }
}
