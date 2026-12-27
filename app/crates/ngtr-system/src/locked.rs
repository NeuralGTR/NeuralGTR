//! The browser engine of an AppImage or an unpacked archive on a system that gives Chromium's sandbox only to programs with an AppArmor
//! profile, as Ubuntu does since 24.04 (docs/product/desktop-core.md#the-engines-sandbox-in-each-linux-package). After a press and the system's own
//! password question, root copies the engine to a place where nobody else writes, checks each file, and installs a profile for that place.

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// What runs as root. It goes to the shell as words of its command: a file could be changed before root reads it.
const ROOT: &str = include_str!("../../../packaging/linux/engine-root.sh");
/// The `.deb`'s, which names the place that the `.deb` has the engine in.
const PROFILE: &str = include_str!("../../../packaging/linux/apparmor-browser");
const HOME: &str = "/opt/neuralgtr-native-browser";
const OWN: &str = "/etc/apparmor.d/neuralgtr-native-browser-own";
const PKEXEC: &str = "/usr/bin/pkexec";

fn profile() -> String {
    PROFILE
        .replace("/usr/lib/neuralgtr-native/resources/browser", HOME)
        .replace("neuralgtr-native-browser ", "neuralgtr-native-browser-own ")
        .replace("local/neuralgtr-native-browser>", "local/neuralgtr-native-browser-own>")
}

#[derive(Debug, Clone)]
pub struct Locked {
    engine: PathBuf,
    list: String,
}

impl Locked {
    /// `engine` is the package's own, and `list` the SHA-256 of the list of its files. None where the system asks for no profile, has
    /// given this program one, or can't ask the user for the password.
    pub fn needed(engine: &Path, list: &str) -> Option<Self> {
        let read = |path: &str| fs::read_to_string(path).ok();
        let there = |path: &str| Path::new(path).exists();
        (wanted(read) && there("/etc/apparmor.d/abi/4.0") && there(PKEXEC)).then(|| Self {
            engine: engine.to_owned(),
            list: list.to_owned(),
        })
    }

    /// Where the engine is then. The app checks every file there before each start, as in its package.
    pub fn home() -> &'static Path {
        Path::new(HOME)
    }

    /// Whether this app's own engine is there, with our profile. After an update of the app it may be an older one, which is never started.
    pub fn on(&self) -> bool {
        let same = |a: &Path, b: &Path| matches!((fs::read(a), fs::read(b)), (Ok(a), Ok(b)) if a == b);
        same(&Path::new(HOME).join("files.txt"), &self.engine.join("files.txt"))
            && fs::read_to_string(OWN).is_ok_and(|w| w.trim_end() == profile().trim_end())
    }

    /// Asks for the password, and takes as long as the user does. One who dismisses the question has changed nothing, which is no error.
    /// The error is for the user.
    pub fn set(&self, on: bool) -> Result<(), String> {
        let mut root = Command::new(PKEXEC);
        root.args(["/bin/sh", "-c", ROOT, "neuralgtr"]);
        let done = if on {
            let mut files = Command::new("/usr/bin/tar")
                .args(["-c", "-f", "-", "-C"])
                .arg(&self.engine)
                .arg(".")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| e.to_string())?;
            // An AppImage is mounted for its user alone: root can't read there, so it is given the files.
            let stream = files.stdout.take().map_or_else(Stdio::null, Stdio::from);
            root.args(["put", &self.list, &profile()]);
            let done = ended(root.stdin(stream));
            // It would wait for a reader that is gone.
            let _ = files.kill();
            let _ = files.wait();
            done
        } else {
            root.arg("take");
            ended(root.stdin(Stdio::null()))
        };
        done.map_err(|e| e.trim().to_owned())
    }
}

fn ended(root: &mut Command) -> Result<(), String> {
    let mut root = root
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut said = String::new();
    if let Some(err) = root.stderr.take() {
        let read = err.take(4096).read_to_string(&mut said);
        read.or_else(|e| if e.kind() == ErrorKind::InvalidData { Ok(0) } else { Err(e) })
            .map_err(|e| e.to_string())?;
    }
    match root.wait().map_err(|e| e.to_string())?.code() {
        // pkexec's own number for a question that was dismissed.
        Some(0 | 126) => Ok(()),
        _ if said.trim().is_empty() => Err("The system didn't allow it.".to_owned()),
        _ => Err(said),
    }
}

/// As the engine itself decides it (`app/browser/src/linux.rs`).
fn wanted(read: impl Fn(&str) -> Option<String>) -> bool {
    let is = |path, what| read(path).is_some_and(|s| s.trim() == what);
    is("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "1") && is("/proc/self/attr/current", "unconfined")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_profile_names_the_place_that_only_root_writes_to_and_nothing_else() {
        let own = profile();
        let line = own.lines().find(|l| l.starts_with("profile ")).unwrap();
        assert_eq!(
            line,
            "profile neuralgtr-native-browser-own /opt/neuralgtr-native-browser/ngtr-browser/ngtr-browser{,-helper} flags=(unconfined) {"
        );
        assert!(
            own.contains("include if exists <local/neuralgtr-native-browser-own>") && !own.contains("/usr/lib/"),
            "{own}"
        );
        for place in [HOME, OWN] {
            assert!(ROOT.contains(&format!("={place}\n")), "the script has another place than {place}");
        }
    }

    #[test]
    fn it_is_only_for_a_system_that_asks_for_a_profile() {
        let read = |rule: &'static str, current: &'static str| {
            move |path: &str| Some(if path.ends_with("userns") { rule } else { current }.to_owned())
        };
        assert!(wanted(read("1\n", "unconfined\n")));
        assert!(!wanted(read("0\n", "unconfined\n")));
        assert!(!wanted(read("1\n", "snap.neuralgtr-native.neuralgtr-native (enforce)\n")));
        assert!(!wanted(|_: &str| None));
    }
}
