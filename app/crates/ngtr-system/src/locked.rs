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
/// The engine's folder in /opt, and the start of its profile's name.
const NAME: &str = "neuralgtr-desktop-browser";
/// What both were called in 0.7.0. An engine there is used until the next one has to be put in place, which asks for the password anyway.
const BEFORE: &str = "neuralgtr-native-browser";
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

fn home(name: &str) -> PathBuf {
    Path::new("/opt").join(name)
}

fn own(name: &str) -> String {
    format!("/etc/apparmor.d/{name}-own")
}

fn profile(name: &str) -> String {
    PROFILE
        .replace("/usr/lib/neuralgtr-desktop/resources/browser", &format!("/opt/{name}"))
        .replace("profile neuralgtr-desktop-browser ", &format!("profile {name}-own "))
        .replace("local/neuralgtr-desktop-browser>", &format!("local/{name}-own>"))
}

/// What a profile says, without the words for its reader, which may have been others in an earlier version.
fn rules(profile: &str) -> impl Iterator<Item = &str> {
    profile.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#'))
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
    pub fn home(&self) -> PathBuf {
        home(if !self.on_as(NAME) && self.on_as(BEFORE) { BEFORE } else { NAME })
    }

    /// Whether this app's own engine is there, with our profile where the system wants one. After an update of the app it may be an older one, which is never started.
    pub fn on(&self) -> bool {
        self.on_as(NAME) || self.on_as(BEFORE)
    }

    fn on_as(&self, name: &str) -> bool {
        let same = |a: &Path, b: &Path| matches!((fs::read(a), fs::read(b)), (Ok(a), Ok(b)) if a == b);
        same(&home(name).join("files.txt"), &self.engine.join("files.txt"))
            && (!ruled() || fs::read_to_string(self.seen(&own(name))).is_ok_and(|w| rules(&w).eq(rules(&profile(name)))))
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
            root.args(["put", &self.list, &profile(NAME)]);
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
        // The second as 0.7.0 wrote it, or its engine would count as not set up.
        for name in [NAME, BEFORE] {
            let own = profile(name);
            let want = [
                "abi <abi/4.0>,".to_owned(),
                "include <tunables/global>".to_owned(),
                format!("profile {name}-own /opt/{name}/ngtr-browser/ngtr-browser{{,-helper}} flags=(unconfined) {{"),
                "userns,".to_owned(),
                format!("include if exists <local/{name}-own>"),
                "}".to_owned(),
            ];
            assert_eq!(rules(&own).collect::<Vec<_>>(), want);
        }
        for place in [home(NAME).to_str().unwrap(), &own(NAME), RULE] {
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
        assert!(!wanted(read("1\n", "snap.neuralgtr-desktop.neuralgtr-desktop (enforce)\n")));
        assert!(!wanted(|_: &str| None));
    }
}
