//! The browser engine where the package it came in can't give it Chromium's sandbox: an AppImage or an unpacked archive on a system that wants
//! an AppArmor profile for it, as Ubuntu does since 24.04, and a Flatpak on every system
//! (docs/product/desktop-core.md#the-engines-sandbox-in-each-linux-package). After a press and the system's own password question, root copies the
//! engine to a place where nobody else writes, checks each file, and installs a profile for that place where the system wants one.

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
const RULE: &str = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
const ABI: &str = "/etc/apparmor.d/abi/4.0";

/// Starts `program` on the computer itself, from inside our Flatpak: in the folder that this is started in, and gone with the app. It has the
/// environment of the user's session there. flatpak-spawn itself gets only what it needs.
pub fn outside(program: &Path) -> Command {
    let mut command = Command::new("/usr/bin/flatpak-spawn");
    command.env_clear();
    for name in ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command.args(["--host", "--watch-bus"]).arg(program);
    command
}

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
    flatpak: bool,
}

impl Locked {
    /// For our Flatpak, which gives Chromium's sandbox nothing on any system. The copy runs outside of it (`outside`). None where the
    /// system can't ask the user for the password, or has a rule that no profile of ours fits.
    pub fn in_flatpak(engine: &Path, list: &str) -> Option<Self> {
        let locked = Self {
            engine: engine.to_owned(),
            list: list.to_owned(),
            flatpak: true,
        };
        let there = |path: &str| locked.seen(path).exists();
        (there(PKEXEC) && (!ruled() || there(ABI))).then_some(locked)
    }

    /// Where a file of the computer's own is for this program: Flatpak shows those of the system below another folder.
    fn seen(&self, path: &str) -> PathBuf {
        PathBuf::from(if self.flatpak {
            format!("/run/host{path}")
        } else {
            path.to_owned()
        })
    }

    /// `engine` is the package's own, and `list` the SHA-256 of the list of its files. None where the system asks for no profile, has
    /// given this program one, or can't ask the user for the password.
    pub fn needed(engine: &Path, list: &str) -> Option<Self> {
        let read = |path: &str| fs::read_to_string(path).ok();
        let there = |path: &str| Path::new(path).exists();
        (wanted(read) && there(ABI) && there(PKEXEC)).then(|| Self {
            engine: engine.to_owned(),
            list: list.to_owned(),
            flatpak: false,
        })
    }

    /// Whether the engine then runs outside of the app's own sandbox, which the user is told before.
    pub fn is_outside(&self) -> bool {
        self.flatpak
    }

    /// Where the engine is then. The app checks every file there before each start, as in its package.
    pub fn home() -> &'static Path {
        Path::new(HOME)
    }

    /// Whether this app's own engine is there, with our profile where the system wants one. After an update of the app it may be an older one, which is never started.
    pub fn on(&self) -> bool {
        let same = |a: &Path, b: &Path| matches!((fs::read(a), fs::read(b)), (Ok(a), Ok(b)) if a == b);
        same(&Path::new(HOME).join("files.txt"), &self.engine.join("files.txt"))
            && (!ruled() || fs::read_to_string(self.seen(OWN)).is_ok_and(|w| w.trim_end() == profile().trim_end()))
    }

    /// Asks for the password, and takes as long as the user does. False for one who dismissed the question, which has changed nothing.
    /// The error is for the user.
    pub fn set(&self, on: bool) -> Result<bool, String> {
        let mut root = if self.flatpak {
            outside(Path::new(PKEXEC))
        } else {
            Command::new(PKEXEC)
        };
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
            // An AppImage is mounted for its user alone, and a Flatpak has paths of its own: root can't read there, so it is given the files.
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

fn ended(root: &mut Command) -> Result<bool, String> {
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
        Some(126) => Ok(false),
        Some(0) => Ok(true),
        _ if said.trim().is_empty() => Err("The system didn't allow it.".to_owned()),
        _ => Err(said),
    }
}

/// Whether the system wants a profile of every program that makes user namespaces. The script asks the same.
fn ruled() -> bool {
    fs::read_to_string(RULE).is_ok_and(|s| s.trim() == "1")
}

/// As the engine itself decides it (`app/browser/src/linux.rs`).
fn wanted(read: impl Fn(&str) -> Option<String>) -> bool {
    let is = |path, what| read(path).is_some_and(|s| s.trim() == what);
    is(RULE, "1") && is("/proc/self/attr/current", "unconfined")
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
        for place in [HOME, OWN, RULE] {
            assert!(ROOT.contains(&format!("={place}\n")), "the script has another place than {place}");
        }
        assert!(ROOT.contains(ABI));
    }

    #[test]
    fn from_a_flatpak_it_starts_on_the_computer_itself_and_ends_with_the_app() {
        let command = outside(Path::new("/opt/a b/starter"));
        let words: Vec<_> = command.get_args().collect();
        assert_eq!(command.get_program(), "/usr/bin/flatpak-spawn");
        assert_eq!(words, ["--host", "--watch-bus", "/opt/a b/starter"]);
        assert!(
            command
                .get_envs()
                .all(|(name, _)| name == "DBUS_SESSION_BUS_ADDRESS" || name == "XDG_RUNTIME_DIR")
        );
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
