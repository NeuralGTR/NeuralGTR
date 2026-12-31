//! Updates against a server on this computer, with a key made for the test: what is installed, and everything that is refused.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::{Arc, Mutex};

use aws_lc_rs::digest::{SHA256, digest};
use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use ngtr_package::Install;
use ngtr_update::{By, Config, Error, Found, State, Updater, Updates};
use serde_json::{Value, json};
use tempfile::TempDir;

const FOR: &[u8] = b"neuralgtr-update-v1\n";

struct Server {
    address: String,
    pages: Arc<Mutex<HashMap<String, Vec<u8>>>>,
}

impl Server {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let pages: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        let has = pages.clone();
        std::thread::spawn(move || {
            for mut to in listener.incoming().flatten() {
                let mut lines = BufReader::new(to.try_clone().unwrap()).lines().map_while(Result::ok);
                let path = lines
                    .next()
                    .and_then(|l| l.split(' ').nth(1).map(str::to_owned))
                    .unwrap_or_default();
                lines.take_while(|l| !l.is_empty()).for_each(drop);
                let page = has.lock().unwrap().get(&path).cloned();
                let (status, body) = page.map_or(("404 Not Found", Vec::new()), |b| ("200 OK", b));
                let _ = write!(
                    to,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = to.write_all(&body);
            }
        });
        Self { address, pages }
    }

    fn give(&self, path: &str, body: impl Into<Vec<u8>>) {
        self.pages.lock().unwrap().insert(path.to_owned(), body.into());
    }
}

struct Setup {
    server: Server,
    key: Ed25519KeyPair,
    data: TempDir,
}

fn sum(bytes: &[u8]) -> String {
    digest(&SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

impl Setup {
    fn new() -> Self {
        Self {
            server: Server::new(),
            key: Ed25519KeyPair::generate().unwrap(),
            data: tempfile::tempdir().unwrap(),
        }
    }

    fn feed(&self) -> String {
        format!("{}/latest.json", self.server.address)
    }

    fn updater(&self, install: &Install) -> Updater {
        let key = BASE64_STANDARD.encode(self.key.public_key());
        Updater::new(
            Config::new(&self.feed(), &[&key]).unwrap(),
            install.clone(),
            "1.0.0",
            self.data.path(),
        )
        .unwrap()
    }

    /// A release with this file for every system, served at `/file`.
    fn release(&self, version: &str, file: &[u8]) -> Value {
        self.server.give("/file", file);
        let artifact = json!({ "url": format!("{}/file", self.server.address), "size": file.len(), "sha256": sum(file) });
        let files: serde_json::Map<_, _> = ["macos", "windows", "linux"]
            .iter()
            .flat_map(|os| ["x86_64", "aarch64"].map(|arch| (format!("{os}-{arch}"), artifact.clone())))
            .collect();
        json!({ "product": "neuralgtr", "version": version, "published": 1_700_000_000, "page": "https://example.com/", "files": files })
    }

    fn publish(&self, release: &Value) {
        let signed = release.to_string().into_bytes();
        self.publish_as(&signed, &[FOR, &signed].concat(), &self.key);
    }

    fn publish_as(&self, signed: &[u8], message: &[u8], key: &Ed25519KeyPair) {
        let signature = BASE64_STANDARD.encode(key.sign(message));
        let envelope = json!({ "signed": BASE64_STANDARD.encode(signed), "signatures": [signature] });
        self.server.give("/latest.json", envelope.to_string());
    }
}

/// An app that can be replaced on this system, and one that can't.
fn somewhere(dir: &Path) -> Install {
    if cfg!(target_os = "macos") {
        let app = dir.join("App.app");
        fs::create_dir_all(&app).unwrap();
        Install::Mac(app)
    } else if cfg!(windows) {
        Install::Windows(dir.to_owned())
    } else {
        let file = dir.join("App.AppImage");
        fs::write(&file, "old").unwrap();
        Install::AppImage(file)
    }
}

#[test]
fn only_what_our_key_signed_for_this_app_is_a_release() {
    let s = Setup::new();
    let u = s.updater(&somewhere(s.data.path()));
    let release = s.release("1.1.0", b"new");

    s.publish(&release);
    assert!(matches!(u.check(By::App).unwrap(), Found::Update(r) if r.version.to_string() == "1.1.0"));

    let signed = release.to_string().into_bytes();
    s.publish_as(&signed, &[FOR, &signed].concat(), &Ed25519KeyPair::generate().unwrap());
    assert!(matches!(u.check(By::User), Err(Error::Signature)), "another key");

    s.publish_as(&signed, &signed, &s.key);
    assert!(matches!(u.check(By::User), Err(Error::Signature)), "signed for something else");

    let changed = release.to_string().replace("1.1.0", "9.9.9").into_bytes();
    s.publish_as(&changed, &[FOR, &signed].concat(), &s.key);
    assert!(matches!(u.check(By::User), Err(Error::Signature)), "changed after signing");

    let envelope = json!({ "signed": BASE64_STANDARD.encode(&signed), "signatures": [] });
    s.server.give("/latest.json", envelope.to_string());
    assert!(matches!(u.check(By::User), Err(Error::Signature)), "not signed at all");

    // The words of 0.7.0, which is answered at another address.
    s.publish_as(&signed, &[&b"neuralgtr-native-update-v1\n"[..], &signed].concat(), &s.key);
    assert!(matches!(u.check(By::User), Err(Error::Signature)), "for an earlier version");

    let mut other = release.clone();
    other["product"] = json!("neuralgtr-native");
    s.publish(&other);
    assert!(matches!(u.check(By::User), Err(Error::OtherApp)));

    s.publish(&json!({ "product": "neuralgtr", "version": "2.0.0" }));
    assert!(matches!(u.check(By::User), Err(Error::Unreadable)));
    s.server.give("/latest.json", "<html>");
    assert!(matches!(u.check(By::User), Err(Error::Unreadable)));
    s.server.pages.lock().unwrap().clear();
    assert!(matches!(u.check(By::User), Err(Error::Network(_))));
}

#[test]
fn an_old_or_the_same_release_is_nothing_new() {
    let s = Setup::new();
    let u = s.updater(&somewhere(s.data.path()));
    for version in ["0.9.9", "1.0.0", "1.0.0-beta.2"] {
        s.publish(&s.release(version, b"old"));
        assert!(matches!(u.check(By::User).unwrap(), Found::Nothing), "{version}");
    }
}

#[test]
fn the_rollout_holds_only_the_apps_own_checks() {
    let s = Setup::new();
    fs::write(s.data.path().join("update-group"), "6").unwrap();
    let u = s.updater(&somewhere(s.data.path()));
    let mut release = s.release("1.1.0", b"new");
    // From a clock that is ahead, so it has always just come out.
    release["published"] = json!(u64::from(u32::MAX));
    release["rolloutDays"] = json!(7);
    s.publish(&release);
    assert!(matches!(u.check(By::App).unwrap(), Found::Nothing));
    assert!(matches!(u.check(By::User).unwrap(), Found::Update(_)));
}

/// A draft may wait for days before it is published, and only the website knows when that was.
#[test]
fn the_rollout_begins_when_the_release_is_published() {
    const DAY: u64 = 24 * 60 * 60;
    let now = std::time::UNIX_EPOCH.elapsed().unwrap().as_secs();
    let s = Setup::new();
    fs::write(s.data.path().join("update-group"), "3").unwrap();
    let u = s.updater(&somewhere(s.data.path()));
    // Days since the draft, days since it was published if the website says so, days of rollout, and whether the copy waits.
    for (draft, published, days, waits) in [
        (5, None, 7, false),
        (5, Some(1), 7, true),
        (5, Some(4), 7, false),
        (1, Some(5), 7, true),
        (5, Some(0), 0, false),
    ] {
        let mut release = s.release("1.1.0", b"new");
        release["published"] = json!(now - draft * DAY);
        release["rolloutDays"] = json!(days);
        s.publish(&release);
        if let Some(published) = published {
            let mut pages = s.server.pages.lock().unwrap();
            let mut envelope: Value = serde_json::from_slice(&pages["/latest.json"]).unwrap();
            envelope["publishedAt"] = json!(now - published * DAY);
            pages.insert("/latest.json".to_owned(), envelope.to_string().into_bytes());
        }
        let found = u.check(By::App).unwrap();
        assert_eq!(matches!(found, Found::Nothing), waits, "{draft} {published:?} {days}");
    }
}

#[test]
fn a_copy_that_cant_replace_itself_is_told_where_the_new_one_is() {
    let s = Setup::new();
    s.publish(&s.release("1.1.0", b"new"));
    assert!(matches!(s.updater(&Install::Other).check(By::App).unwrap(), Found::Elsewhere(_)));
    let mut release = s.release("1.1.0", b"new");
    release["files"] = json!({});
    s.publish(&release);
    assert!(matches!(
        s.updater(&somewhere(s.data.path())).check(By::App).unwrap(),
        Found::Elsewhere(_)
    ));
}

#[test]
fn a_download_that_isnt_what_was_signed_is_deleted() {
    let s = Setup::new();
    let u = s.updater(&somewhere(s.data.path()));
    s.publish(&s.release("1.1.0", b"the new app"));
    let Found::Update(release) = u.check(By::User).unwrap() else {
        panic!("there is one")
    };
    for (served, why) in [
        ("the bad app", "other bytes"),
        ("the new", "cut short"),
        ("the new app and more", "longer"),
    ] {
        s.server.give("/file", served);
        assert!(matches!(u.download(&release), Err(Error::Changed)), "{why}");
        assert_eq!(fs::read_dir(s.data.path().join("updates")).unwrap().count(), 0, "{why}");
    }
}

/// "Check now" is pressed on the window's thread, which is in no runtime.
#[test]
fn a_check_from_the_windows_thread_downloads_what_is_new() {
    let s = Setup::new();
    s.publish(&s.release("1.1.0", b"the new app"));
    s.server.give("/file", "the new app");
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let updater = s.updater(&somewhere(s.data.path()));
    let updates = runtime.block_on(async { Updates::start(Some(updater)) });
    let mut states = updates.watch();
    updates.check(By::User);
    let ready = async {
        states
            .wait_for(|s| matches!(s, State::Ready { .. } | State::Failed { .. }))
            .await
            .unwrap()
            .clone()
    };
    let ready = runtime.block_on(async { tokio::time::timeout(std::time::Duration::from_secs(20), ready).await });
    assert!(matches!(ready.unwrap(), State::Ready { version } if version == "1.1.0"));
    assert!(updates.take_ready().is_some());
}

#[test]
fn a_file_changed_while_it_waits_is_not_installed() {
    let s = Setup::new();
    let install = somewhere(s.data.path());
    let u = s.updater(&install);
    s.publish(&s.release("1.1.0", b"the new app"));
    let Found::Update(release) = u.check(By::User).unwrap() else {
        panic!("there is one")
    };
    let ready = u.download(&release).unwrap();
    let file = fs::read_dir(s.data.path().join("updates")).unwrap().next().unwrap().unwrap().path();
    fs::write(file, "the bad app").unwrap();
    assert!(matches!(ready.install(true), Err(Error::Changed)));
}

#[test]
fn updates_need_https_and_a_key() {
    let key = BASE64_STANDARD.encode([7; 32]);
    assert!(Config::new("https://example.com/latest.json", &[&key]).is_ok());
    for feed in [
        "http://example.com/latest.json",
        "http://127.0.0.1.example.com/",
        "http://127.0.0.1:80@example.com/",
        "file:///tmp/latest.json",
        "",
    ] {
        assert!(matches!(Config::new(feed, &[&key]), Err(Error::Address)), "{feed}");
    }
    for keys in [&[][..], &[""], &["bm90IGEga2V5"], &[&key, "x"]] {
        assert!(matches!(Config::new("https://example.com/", keys), Err(Error::Key)), "{keys:?}");
    }
}

#[cfg(unix)]
#[test]
fn an_appimage_is_replaced_in_one_step() {
    use std::os::unix::fs::PermissionsExt;
    let s = Setup::new();
    let file = s.data.path().join("App.AppImage");
    fs::write(&file, "old").unwrap();
    let u = s.updater(&Install::AppImage(file.clone()));
    s.publish(&s.release("1.1.0", b"new"));
    let Found::Update(release) = u.check(By::User).unwrap() else {
        panic!("there is one")
    };
    assert!(u.download(&release).unwrap().install(true).unwrap().is_some());
    assert_eq!(fs::read(&file).unwrap(), b"new");
    assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o755);
    let hidden = |e: &fs::DirEntry| e.file_name().to_string_lossy().starts_with('.');
    assert!(
        !fs::read_dir(s.data.path()).unwrap().flatten().any(|e| hidden(&e)),
        "nothing is left behind"
    );
}

/// A Mac app of nothing but a plist and a program, signed for this computer only.
#[cfg(target_os = "macos")]
fn mac_app(app: &Path, id: &str, version: &str) -> std::path::PathBuf {
    use std::process::Command;
    fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
    fs::copy("/usr/bin/true", app.join("Contents/MacOS/app")).unwrap();
    let plist = format!(
        "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleExecutable</key><string>app</string><key>CFBundleIdentifier</key><string>{id}</string><key>CFBundleShortVersionString</key><string>{version}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>"
    );
    fs::write(app.join("Contents/Info.plist"), plist).unwrap();
    assert!(
        Command::new("/usr/bin/codesign")
            .args(["-f", "-s", "-"])
            .arg(app)
            .output()
            .unwrap()
            .status
            .success()
    );
    app.to_owned()
}

#[cfg(target_os = "macos")]
#[test]
fn a_mac_app_is_replaced_only_by_the_next_of_itself() {
    use std::process::Command;
    let s = Setup::new();
    let app = mac_app(&s.data.path().join("The App.app"), ngtr_package::ID, "1.0.0");
    let made = tempfile::tempdir().unwrap();
    let try_with = |id: &str, version: &str, spoil: bool| {
        let new = mac_app(&made.path().join("New.app"), id, version);
        if spoil {
            fs::write(
                new.join("Contents/Info.plist"),
                fs::read_to_string(new.join("Contents/Info.plist")).unwrap() + " ",
            )
            .unwrap();
        }
        let zip = made.path().join("new.zip");
        assert!(
            Command::new("/usr/bin/ditto")
                .args(["-c", "-k", "--keepParent"])
                .args([&new, &zip])
                .status()
                .unwrap()
                .success()
        );
        s.publish(&s.release("1.1.0", &fs::read(&zip).unwrap()));
        let u = s.updater(&Install::Mac(app.clone()));
        let Found::Update(release) = u.check(By::User).unwrap() else {
            panic!("there is one")
        };
        u.download(&release).unwrap().install(false).map(|again| assert!(again.is_none()))
    };
    let version = || fs::read_to_string(app.join("Contents/Info.plist")).unwrap().contains("1.1.0");
    assert!(
        matches!(try_with("com.neuralgtr.desktop", "1.1.0", false), Err(Error::NotTheApp(_))),
        "the Electron app"
    );
    assert!(
        matches!(try_with(ngtr_package::ID, "1.2.0", false), Err(Error::NotTheApp(_))),
        "another version than signed for"
    );
    assert!(
        matches!(try_with(ngtr_package::ID, "1.1.0", true), Err(Error::NotTheApp(_))),
        "a broken signature"
    );
    assert!(!version(), "the old app is still there");
    try_with(ngtr_package::ID, "1.1.0", false).unwrap();
    assert!(version());
    let left = fs::read_dir(s.data.path())
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with('.'))
        .count();
    assert_eq!(left, 0, "nothing is left behind");
}

#[cfg(target_os = "macos")]
#[test]
fn a_download_moves_to_applications_and_takes_nothing_from_what_is_there() {
    use ngtr_update::{Settle, Settled};
    let here = tempfile::tempdir().unwrap();
    let folder = here.path().join("Applications");
    fs::create_dir(&folder).unwrap();
    let from = mac_app(&here.path().join("Image/NeuralGTR.app"), ngtr_package::ID, ngtr_package::VERSION);
    let place = folder.join("NeuralGTR.app");
    let id = |app: &std::path::Path| {
        let plist = fs::read_to_string(app.join("Contents/Info.plist")).unwrap();
        [ngtr_package::ID, "com.neuralgtr.desktop"]
            .into_iter()
            .find(|i| plist.contains(i))
            .unwrap()
    };
    let names = || {
        let mut all: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        all.sort();
        all
    };

    let first = Settle::into(&from, &folder).unwrap();
    assert!(!first.earlier && matches!(first.now(), Ok(Settled::Moved(_))));
    assert_eq!((id(&place), names()), (ngtr_package::ID, vec!["NeuralGTR.app".to_owned()]));
    assert!(from.exists(), "the one it was opened from stays");

    // The same version again, then a newer one, which it never replaces.
    assert!(matches!(Settle::into(&from, &folder).unwrap().now(), Ok(Settled::Moved(_))));
    mac_app(&place, ngtr_package::ID, "99.0.0");
    assert_eq!(Settle::into(&from, &folder), None);
    mac_app(&place, "com.example.other", "1.0.0");
    assert_eq!(Settle::into(&from, &folder), None, "another app of that name");

    // The Electron app has the same name.
    mac_app(&place, "com.neuralgtr.desktop", "0.6.2");
    let beside = Settle::into(&from, &folder).unwrap();
    assert!(beside.earlier && matches!(beside.now(), Ok(Settled::Moved(_))));
    let kept = folder.join("NeuralGTR (earlier version).app");
    assert_eq!((id(&place), id(&kept)), (ngtr_package::ID, "com.neuralgtr.desktop"));
    assert_eq!(names(), ["NeuralGTR (earlier version).app", "NeuralGTR.app"]);

    // Changed after it was signed: nothing changes.
    fs::remove_dir_all(&place).unwrap();
    let plist = from.join("Contents/Info.plist");
    fs::write(&plist, fs::read_to_string(&plist).unwrap() + " ").unwrap();
    assert!(Settle::into(&from, &folder).unwrap().now().is_err());
    assert_eq!(names(), ["NeuralGTR (earlier version).app"]);
}
