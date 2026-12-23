//! The installed app: where its parts are, how it was installed, where its data goes, and that it runs once
//! (docs/product/desktop-core.md#packages). `app/packaging/` makes the folders this reads.
//!
//! Its name, id and folders are its own: it is installed beside the Electron app and never uses anything of it.

mod once;

pub use once::{First, Once};

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// The name people see, and of its data folder. The Electron app's is "NeuralGTR".
pub const NAME: &str = "NeuralGTR Native";
/// Its bundle id on macOS.
pub const ID: &str = "com.neuralgtr.native";
/// The app's version. A build may be given another one, to try an update from one to the next.
pub const VERSION: &str = match option_env!("NGTR_APP_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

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

    pub fn host(&self) -> PathBuf {
        self.resources.join("host").join("app-host.js")
    }
}

/// Where the app keeps its data unless told otherwise; none when the system doesn't say where a user's data goes.
pub fn data_folder() -> Option<PathBuf> {
    data_in(|name| std::env::var_os(name))
}

/// Where the Electron app keeps its data, beside ours. Only for reading: the app that is installed goes on using it.
pub fn electron_data_folder() -> Option<PathBuf> {
    Some(data_folder()?.with_file_name("NeuralGTR"))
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
    Some(parent.join(NAME))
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
        let p = Package::of(&app.join("Contents/MacOS/neuralgtr-native"), |_| None).unwrap();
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
        made(&root.join("usr/lib/neuralgtr-native/resources"));
        let program = root.join("usr/lib/neuralgtr-native/neuralgtr-native");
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
    fn its_data_is_never_the_electron_apps() {
        let home = if cfg!(windows) { r"C:\Users\someone" } else { "/home/someone" };
        let data = data_in(|name| matches!(name, "HOME" | "APPDATA").then(|| home.into())).unwrap();
        assert_eq!(data.file_name().unwrap(), "NeuralGTR Native");
        assert_eq!(
            data_in(|_| Some("somewhere".into())),
            None,
            "a folder that isn't a full path is no place for data"
        );
    }
}
