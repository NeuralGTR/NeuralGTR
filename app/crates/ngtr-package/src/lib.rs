//! The installed app: where its parts are, how it was installed, where its data goes, and that it runs once
//! (docs/product/desktop-core.md#packages). `app/packaging/` makes the folders this reads.
//!
//! The app before this one, which was made with Electron, has the folder "NeuralGTR" for its data. That stays its user's: this app never
//! writes to it or deletes it.

mod moved;
mod once;

pub use moved::take;
pub use once::{First, Once};

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// The name people see.
pub const NAME: &str = "NeuralGTR";
/// The name of its data folder and of its entry in the keychain. Another name needs a move for both, or an update would leave the
/// user's data behind (docs/product/desktop-core.md#its-name).
pub const OWN: &str = "NeuralGTR Desktop";
/// What both were called in 0.7.0. What is sealed stays bound to this word for good, so it is never taken out.
pub const BEFORE: &str = "NeuralGTR Native";
/// Its id. On macOS the updates of 0.7.0, the keychain and the permissions go by it, and on Windows its login entry and its place in the
/// taskbar, so there it stays as it was.
pub const ID: &str = if cfg!(target_os = "linux") {
    "com.neuralgtr.NeuralGTR"
} else {
    "com.neuralgtr.native"
};
/// The id and the program of 0.7.0, for the files on Linux and the login entry that it wrote for itself.
pub const ID_BEFORE: &str = "com.neuralgtr.native";
pub const PROGRAM_BEFORE: &str = "neuralgtr-native";
/// The app's version. A build may be given another one, to try an update from one to the next.
pub const VERSION: &str = match option_env!("NGTR_APP_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

/// Whether this program was made for a package (`app/packaging/stage.mjs` gives those their version). Fixed when it is built: a
/// program copied out of its package is still one.
pub const PACKAGED: bool = option_env!("NGTR_APP_VERSION").is_some();

/// The SHA-256 of the list of the host's files, in a Mac package (`app/packaging/mac.mjs`).
pub const HOST_FILES: Option<&str> = option_env!("NGTR_HOST_FILES");
/// The SHA-256 of the list of the browser engine's files, in a package that has one (`app/packaging/engine-files.mjs`).
pub const ENGINE_FILES: Option<&str> = option_env!("NGTR_ENGINE_FILES");
/// The Apple team that signed this copy; none for one signed for the computer it was built on.
pub const TEAM: Option<&str> = option_env!("NGTR_APPLE_TEAM");

/// How this copy was installed, which decides how it can be updated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Install {
    /// The `.app` folder.
    Mac(PathBuf),
    /// The folder the Windows installer made.
    Windows(PathBuf),
    /// The AppImage file.
    AppImage(PathBuf),
    /// A Linux package, a store's or an unpacked archive: something else updates it.
    Other,
}

/// What brings a new version to a copy that something else updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Brings {
    /// The store it came from.
    Store,
    /// The system's updates, from our repository.
    Repository,
}

/// What a `.deb` or an `.rpm` writes to add our repository (`app/packaging/linux/`).
const REPOSITORIES: [&str; 2] = [
    "/etc/apt/sources.list.d/neuralgtr-desktop.sources",
    "/etc/yum.repos.d/neuralgtr-desktop.repo",
];

/// The parts of an installed app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Package {
    /// What the host gets as `--resources`: the web app, the agent's host, the helpers.
    pub resources: PathBuf,
    pub install: Install,
}

impl Package {
    /// The package this program is part of; none when it runs from a build folder.
    pub fn here() -> Option<Self> {
        Self::of(&std::env::current_exe().ok()?, |name| std::env::var_os(name))
    }

    fn of(program: &Path, env: impl Fn(&str) -> Option<OsString>) -> Option<Self> {
        let folder = program.parent()?;
        let (resources, install) = if cfg!(target_os = "macos") {
            let contents = folder.parent()?;
            let app = contents.parent()?;
            (contents.join("Resources"), Install::Mac(app.to_owned()))
        } else if cfg!(windows) {
            // Beside each other, so an update writes a whole new folder and then changes one file, the program.
            let installed = folder.join("unins000.exe").is_file();
            let install = if installed {
                Install::Windows(folder.to_owned())
            } else {
                Install::Other
            };
            (folder.join(VERSION), install)
        } else {
            // Another AppImage's variables reach the programs started from it: they count only when this program is inside.
            let image = env("APPDIR")
                .filter(|dir| program.starts_with(dir))
                .and(env("APPIMAGE"))
                .map(PathBuf::from);
            let install = image.filter(|i| i.is_absolute()).map_or(Install::Other, Install::AppImage);
            (folder.join("resources"), install)
        };
        let package = Self { resources, install };
        package.host().is_file().then_some(package)
    }

    /// The app's own Node.
    pub fn node(&self) -> PathBuf {
        self.resources.join("bin").join(if cfg!(windows) { "node.exe" } else { "node" })
    }

    /// What starts this app again at another time, for a file or setting of the system's: the same words after an update.
    /// None for a copy that may be gone by then.
    pub fn starts(&self) -> Option<Vec<String>> {
        starts(&self.install, &std::env::current_exe().ok()?, |name| std::env::var_os(name))
    }

    /// The folder with the menu entry and the icon, for a copy on Linux that nothing installed them from: an AppImage or an unpacked
    /// archive. A package, a Flatpak or a Snap has put them where the desktop finds them.
    pub fn loose_share(&self) -> Option<PathBuf> {
        loose_share(self, |name| std::env::var_os(name))
    }

    /// Whether this is our Flatpak, and not a program started from inside another one.
    pub fn in_flatpak(&self) -> bool {
        in_flatpak(|name| std::env::var_os(name))
    }

    /// What brings this copy its updates; none for one that updates itself, or that the user has to download anew: an archive, a package
    /// without our repository, a Snap from a file, and a Flatpak, which is in no store yet.
    pub fn brings(&self) -> Option<Brings> {
        brings(self, |name| std::env::var_os(name), |file| Path::new(file).exists())
    }

    /// The browser engine's folder.
    pub fn engine(&self) -> PathBuf {
        self.resources.join("browser")
    }

    pub fn host(&self) -> PathBuf {
        self.resources.join("host").join("app-host.js")
    }
}

fn in_flatpak(env: impl Fn(&str) -> Option<OsString>) -> bool {
    cfg!(target_os = "linux") && env("FLATPAK_ID").is_some_and(|id| id == ID)
}

fn loose_share(package: &Package, env: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    // usr/lib/neuralgtr-desktop/resources
    let usr = package.resources.ancestors().nth(3)?;
    let installed = usr == Path::new("/usr") || in_flatpak(&env) || env("SNAP").is_some_and(|dir| usr.starts_with(dir));
    (cfg!(target_os = "linux") && !installed).then(|| usr.join("share"))
}

fn brings(package: &Package, env: impl Fn(&str) -> Option<OsString>, exists: impl Fn(&str) -> bool) -> Option<Brings> {
    if !cfg!(target_os = "linux") || package.install != Install::Other || in_flatpak(&env) {
        return None;
    }
    if let Some(snap) = env("SNAP").map(PathBuf::from).filter(|dir| package.resources.starts_with(dir)) {
        // Its folder is named by its revision: a number from the store, x1, x2 and so on from a file.
        let revision = snap.file_name()?.to_str()?;
        return revision.bytes().all(|b| b.is_ascii_digit()).then_some(Brings::Store);
    }
    (package.resources.starts_with("/usr") && REPOSITORIES.into_iter().any(exists)).then_some(Brings::Repository)
}

fn starts(install: &Install, program: &Path, env: impl Fn(&str) -> Option<OsString>) -> Option<Vec<String>> {
    let word = |p: &Path| p.to_str().map(str::to_owned);
    match install {
        // Opened from its disk image, or by macOS from a copy it made of a download.
        Install::Mac(app) if app.starts_with("/Volumes") || app.iter().any(|p| p == "AppTranslocation") => None,
        // As a click does. Started by itself, its update would end with it.
        Install::Mac(app) => Some(vec!["/usr/bin/open".to_owned(), word(app)?]),
        Install::AppImage(file) => Some(vec![word(file)?]),
        Install::Windows(_) => Some(vec![word(program)?]),
        // The program's own path is another one after each update of a Snap, and means nothing outside a Flatpak.
        Install::Other if in_flatpak(&env) => Some(["flatpak", "run", ID].map(str::to_owned).to_vec()),
        Install::Other if cfg!(target_os = "linux") && env("SNAP").is_some_and(|dir| program.starts_with(dir)) => {
            Some(vec!["/snap/bin/neuralgtr-desktop".to_owned()])
        }
        Install::Other => Some(vec![word(program)?]),
    }
}

/// Where the app keeps its data unless told otherwise; none when the system doesn't say where a user's data goes.
pub fn data_folder() -> Option<PathBuf> {
    data_in(|name| std::env::var_os(name))
}

fn data_in(env: impl Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let full = |name: &str| env(name).map(PathBuf::from).filter(|p| p.is_absolute());
    let parent = if cfg!(target_os = "macos") {
        full("HOME")?.join("Library").join("Application Support")
    } else if cfg!(windows) {
        full("APPDATA")?
    } else {
        full("XDG_CONFIG_HOME").or_else(|| Some(full("HOME")?.join(".config")))?
    };
    Some(parent.join(OWN))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn made(at: &Path) {
        fs::create_dir_all(at.join("host")).unwrap();
        fs::write(at.join("host").join("app-host.js"), "").unwrap();
    }

    #[test]
    fn a_program_outside_a_package_has_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Package::of(&dir.path().join("Contents").join("MacOS").join("app"), |_| None), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_app_has_its_parts_in_its_resources() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("Some Name.app");
        made(&app.join("Contents/Resources"));
        let p = Package::of(&app.join("Contents/MacOS/neuralgtr-desktop"), |_| None).unwrap();
        assert_eq!(p.install, Install::Mac(app.clone()));
        assert_eq!(p.node(), app.join("Contents/Resources/bin/node"));
    }

    #[cfg(windows)]
    #[test]
    fn an_installed_windows_app_uses_the_folder_of_its_own_version() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("app.exe");
        made(&dir.path().join("0.0.0"));
        assert_eq!(Package::of(&program, |_| None), None);
        made(&dir.path().join(VERSION));
        assert_eq!(Package::of(&program, |_| None).unwrap().install, Install::Other);
        fs::write(dir.path().join("unins000.exe"), "").unwrap();
        assert_eq!(
            Package::of(&program, |_| None).unwrap().install,
            Install::Windows(dir.path().to_owned())
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_a_program_inside_an_appimage_is_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("mounted");
        made(&root.join("usr/lib/neuralgtr-desktop/resources"));
        let program = root.join("usr/lib/neuralgtr-desktop/neuralgtr-desktop");
        let env = |appdir: &str| {
            let appdir = OsString::from(appdir);
            move |name: &str| match name {
                "APPDIR" => Some(appdir.clone()),
                "APPIMAGE" => Some("/home/someone/NeuralGTR.AppImage".into()),
                _ => None,
            }
        };
        let inside = Package::of(&program, env(root.to_str().unwrap())).unwrap();
        assert_eq!(inside.install, Install::AppImage("/home/someone/NeuralGTR.AppImage".into()));
        // Started from a terminal inside another AppImage: that file is never replaced.
        assert_eq!(Package::of(&program, env("/tmp/.mount_other")).unwrap().install, Install::Other);
    }

    #[test]
    fn it_is_started_again_by_what_an_update_leaves_in_place() {
        let none = |_: &str| None;
        let program = Path::new("/opt/neuralgtr-desktop/neuralgtr-desktop");
        let said = |install: Install| starts(&install, program, none).map(|w| w.join(" "));
        assert_eq!(
            said(Install::Mac("/Applications/A.app".into())).unwrap(),
            "/usr/bin/open /Applications/A.app"
        );
        assert_eq!(said(Install::Mac("/Volumes/A/A.app".into())), None);
        assert_eq!(
            said(Install::Mac("/private/var/folders/x/T/AppTranslocation/1/d/A.app".into())),
            None
        );
        assert_eq!(said(Install::AppImage("/home/a/A.AppImage".into())).unwrap(), "/home/a/A.AppImage");
        assert_eq!(said(Install::Other).unwrap(), program.to_str().unwrap());
        if cfg!(target_os = "linux") {
            let within = |name: &'static str, value: &'static str| {
                let env = move |n: &str| (n == name).then(|| OsString::from(value));
                starts(&Install::Other, Path::new("/snap/neuralgtr-desktop/7/usr/lib/a"), env)
                    .unwrap()
                    .join(" ")
            };
            assert_eq!(within("SNAP", "/snap/neuralgtr-desktop/7"), "/snap/bin/neuralgtr-desktop");
            // Started from a terminal inside another Snap.
            assert_eq!(within("SNAP", "/snap/code/1"), "/snap/neuralgtr-desktop/7/usr/lib/a");
            assert_eq!(within("FLATPAK_ID", ID), format!("flatpak run {ID}"));
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_a_copy_that_nothing_installed_puts_itself_in_the_menu() {
        let of = |resources: &str, name: &'static str, value: &'static str| {
            let package = Package {
                resources: resources.into(),
                install: Install::Other,
            };
            loose_share(&package, move |n| (n == name).then(|| value.into()))
        };
        let unpacked = "/home/a/neuralgtr-desktop-1.2.3/usr/lib/neuralgtr-desktop/resources";
        assert_eq!(of(unpacked, "", ""), Some("/home/a/neuralgtr-desktop-1.2.3/usr/share".into()));
        assert_eq!(
            of(unpacked, "SNAP", "/snap/code/1"),
            Some("/home/a/neuralgtr-desktop-1.2.3/usr/share".into())
        );
        assert_eq!(of("/usr/lib/neuralgtr-desktop/resources", "", ""), None);
        assert_eq!(
            of(
                "/snap/neuralgtr-desktop/7/usr/lib/neuralgtr-desktop/resources",
                "SNAP",
                "/snap/neuralgtr-desktop/7"
            ),
            None
        );
        assert_eq!(of("/app/lib/neuralgtr-desktop/resources", "FLATPAK_ID", ID), None);
    }

    #[test]
    fn a_store_or_our_repository_brings_only_what_came_from_it() {
        let of = |install: Install, resources: &str, (name, value): (&'static str, &'static str), file: &'static str| {
            let resources = resources.into();
            brings(
                &Package { resources, install },
                move |n| (n == name).then(|| value.into()),
                |f| f == file,
            )
        };
        let (deb, snap, x1) = (
            "/usr/lib/neuralgtr-desktop/resources",
            "/snap/neuralgtr-desktop/7/usr/lib/neuralgtr-desktop/resources",
            "/snap/neuralgtr-desktop/x1/usr/lib/neuralgtr-desktop/resources",
        );
        let [apt, dnf] = REPOSITORIES;
        let (none, linux) = (("", ""), |b| cfg!(target_os = "linux").then_some(b));
        assert_eq!(of(Install::Other, deb, none, apt), linux(Brings::Repository));
        assert_eq!(of(Install::Other, deb, none, dnf), linux(Brings::Repository));
        assert_eq!(
            of(Install::Other, snap, ("SNAP", "/snap/neuralgtr-desktop/7"), ""),
            linux(Brings::Store)
        );
        // Started from a terminal inside another Snap.
        assert_eq!(of(Install::Other, deb, ("SNAP", "/snap/code/1"), apt), linux(Brings::Repository));
        for (install, resources, env, file) in [
            // Arch's, or one whose repository was taken out.
            (Install::Other, deb, none, ""),
            // The repositories of the app before this one, and of 0.7.0.
            (Install::Other, deb, none, "/etc/apt/sources.list.d/neuralgtr.sources"),
            (Install::Other, deb, none, "/etc/apt/sources.list.d/neuralgtr-native.sources"),
            (Install::Other, x1, ("SNAP", "/snap/neuralgtr-desktop/x1"), apt),
            (Install::Other, "/home/a/usr/lib/neuralgtr-desktop/resources", none, apt),
            (Install::Other, "/app/lib/neuralgtr-desktop/resources", ("FLATPAK_ID", ID), apt),
            (
                Install::AppImage("/home/a/A.AppImage".into()),
                "/tmp/.mount/usr/lib/resources",
                none,
                apt,
            ),
        ] {
            assert_eq!(of(install, resources, env, file), None, "{resources} {env:?} {file}");
        }
    }

    #[test]
    fn its_data_has_a_folder_of_its_own() {
        let home = if cfg!(windows) { r"C:\Users\someone" } else { "/home/someone" };
        let data = data_in(|name| matches!(name, "HOME" | "APPDATA").then(|| home.into())).unwrap();
        assert_eq!(data.file_name().unwrap(), "NeuralGTR Desktop");
        assert_eq!(
            data_in(|_| Some("somewhere".into())),
            None,
            "a folder that isn't a full path is no place for data"
        );
    }
}
