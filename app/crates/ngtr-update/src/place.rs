//! Puts a verified update where the app is. Every way writes all of the new one first and changes over in one step, so a
//! computer that stops halfway still has an app that starts.

use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use ngtr_package::Install;
use semver::Version;

use crate::Error;

/// Whether this copy can replace itself: another user's folder, or a disk image it was started from, it can't.
pub fn possible(install: &Install) -> bool {
    let beside = |app: &Path| app.exists() && app.parent().is_some_and(|p| tempfile::tempdir_in(p).is_ok());
    match install {
        Install::Mac(app) => cfg!(target_os = "macos") && beside(app),
        Install::AppImage(file) => cfg!(unix) && beside(file),
        Install::Windows(folder) => cfg!(windows) && tempfile::tempdir_in(folder).is_ok(),
        Install::Other => false,
    }
}

pub fn replace(install: &Install, update: &Path, version: &Version, restart: bool) -> Result<Option<Restart>, Error> {
    match install {
        #[cfg(target_os = "macos")]
        Install::Mac(app) => mac::replace(app, update, version)?,
        #[cfg(unix)]
        Install::AppImage(file) => app_image(file, update)?,
        #[cfg(windows)]
        Install::Windows(_) => {
            // It waits until this program has ended, and starts the new one, or this one when it couldn't.
            let again = if restart { "/RESTARTAPP=1" } else { "/RESTARTAPP=0" };
            Command::new(update)
                .args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", again])
                .spawn()?;
            return Ok(None);
        }
        _ => {
            let _ = (update, version);
            return Err(Error::Place);
        }
    }
    #[cfg_attr(windows, expect(unreachable_code))]
    Ok(restart.then(|| Restart::of(install)))
}

/// How the app is started again.
#[derive(Debug)]
#[must_use = "the app has ended and is to be started again"]
pub struct Restart(PathBuf, Vec<OsString>);

impl Restart {
    /// The app as it is now, also after an update that couldn't be installed.
    pub fn of(install: &Install) -> Self {
        match install {
            Install::Mac(app) => Self("/usr/bin/open".into(), vec!["-n".into(), app.into()]),
            Install::AppImage(file) => Self(file.clone(), Vec::new()),
            Install::Windows(_) | Install::Other => Self(std::env::current_exe().unwrap_or_default(), Vec::new()),
        }
    }

    /// Only once this one has let go of its data folder.
    pub fn start(self) -> io::Result<()> {
        let mut c = Command::new(self.0);
        c.args(self.1).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        // The old AppImage's folder is gone with it.
        for name in ["APPDIR", "APPIMAGE", "ARGV0", "OWD"] {
            c.env_remove(name);
        }
        c.spawn().map(drop)
    }
}

#[cfg(unix)]
fn app_image(file: &Path, update: &Path) -> Result<(), Error> {
    use std::os::unix::fs::PermissionsExt;
    let folder = file.parent().ok_or(Error::Place)?;
    let mut new = tempfile::Builder::new().prefix(".neuralgtr-native-").tempfile_in(folder)?;
    io::copy(&mut std::fs::File::open(update)?, &mut new)?;
    new.as_file().set_permissions(std::fs::Permissions::from_mode(0o755))?;
    new.as_file().sync_all()?;
    new.persist(file).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(target_os = "macos")]
pub mod mac {
    use std::fs;

    use super::*;

    /// The team and id an app is signed with; none of either when it is only signed for this computer.
    fn signer(app: &Path) -> Result<Option<(String, String)>, Error> {
        let out = Command::new("/usr/bin/codesign").args(["-d", "--verbose=2"]).arg(app).output()?;
        if !out.status.success() {
            return Err(Error::NotTheApp("its signature can't be read"));
        }
        let said = String::from_utf8_lossy(&out.stderr);
        let line = |name: &str| said.lines().find_map(|l| l.strip_prefix(name)).map(str::to_owned);
        let plain = |s: &String| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || ".-".contains(c));
        // An unsigned one says "not set".
        Ok(line("TeamIdentifier=").filter(plain).zip(line("Identifier=").filter(plain)))
    }

    /// macOS' own check of the app: whole, and from the same developer as the one it replaces.
    fn verify(app: &Path, like: Option<(String, String)>) -> Result<(), Error> {
        let mut c = Command::new("/usr/bin/codesign");
        c.args(["--verify", "--deep", "--strict"]);
        if let Some((team, id)) = like {
            c.arg(format!(
                "-R=anchor apple generic and identifier \"{id}\" and certificate leaf[subject.OU] = \"{team}\""
            ));
        }
        let ok = c.arg(app).stderr(Stdio::null()).status()?.success();
        if ok {
            Ok(())
        } else {
            Err(Error::NotTheApp("its signature isn't the one of the app here"))
        }
    }

    pub fn said(app: &Path, key: &str) -> Result<String, Error> {
        let out = Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(app.join("Contents/Info.plist"))
            .output()?;
        if !out.status.success() {
            return Err(Error::NotTheApp("it doesn't say what it is"));
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
    }

    pub fn replace(app: &Path, update: &Path, version: &Version) -> Result<(), Error> {
        let folder = app.parent().ok_or(Error::Place)?;
        // On the same disk, so that changing over is one rename.
        let stage = tempfile::Builder::new().prefix(".neuralgtr-native-").tempdir_in(folder)?;
        let unpacked = stage.path().join("new");
        let ok = Command::new("/usr/bin/ditto")
            .args(["-x", "-k"])
            .arg(update)
            .arg(&unpacked)
            .stderr(Stdio::null())
            .status()?;
        if !ok.success() {
            return Err(Error::NotTheApp("it can't be unpacked"));
        }
        let mut inside = fs::read_dir(&unpacked)?.map(|e| e.map(|e| e.path()));
        let new = inside.next().ok_or(Error::NotTheApp("it is empty"))??;
        if inside.next().is_some() || !fs::symlink_metadata(&new)?.is_dir() {
            return Err(Error::NotTheApp("it isn't one app"));
        }
        if said(&new, "CFBundleIdentifier")? != ngtr_package::ID {
            return Err(Error::NotTheApp("it has another id"));
        }
        if said(&new, "CFBundleShortVersionString")? != version.to_string() {
            return Err(Error::NotTheApp("it has another version"));
        }
        verify(&new, signer(app)?)?;
        change_over(&new, app, &stage.path().join("old")).inspect_err(|_| keep(stage))
    }

    /// `new` in the place of `app`, which goes to `old`. When it can't, everything is as it was.
    fn change_over(new: &Path, app: &Path, old: &Path) -> Result<(), Error> {
        let was = app.exists();
        if was {
            fs::rename(app, old)?;
        }
        if let Err(e) = fs::rename(new, app) {
            if was {
                fs::rename(old, app)?;
            }
            return Err(e.into());
        }
        Ok(())
    }

    /// If even going back failed, the app that was there must not go with the folder.
    fn keep(stage: tempfile::TempDir) {
        if stage.path().join("old").exists() {
            eprintln!("{} is now in {}", ngtr_package::NAME, stage.keep().display());
        }
    }

    /// Whether something runs from this app.
    pub fn is_open(app: &Path) -> Result<bool, Error> {
        let out = Command::new("/bin/ps").args(["-axww", "-o", "comm="]).output()?;
        if !out.status.success() {
            return Err(Error::Place);
        }
        Ok(String::from_utf8_lossy(&out.stdout).lines().any(|l| Path::new(l).starts_with(app)))
    }

    /// A checked copy of the app at `from`, the running one, put at `to`. `old` says where what is there goes, given a folder that is
    /// deleted afterwards. The user has opened this app and asked for the move, so the copy isn't marked as a download again:
    /// macOS would go on running it from a copy of its own.
    pub fn put(from: &Path, to: &Path, old: impl Fn(&Path) -> Result<PathBuf, Error>) -> Result<(), Error> {
        let folder = to.parent().ok_or(Error::Place)?;
        let stage = tempfile::Builder::new().prefix(".neuralgtr-native-").tempdir_in(folder)?;
        let new = stage.path().join("new");
        let old = old(stage.path())?;
        let ok = Command::new("/usr/bin/ditto")
            .arg("--noqtn")
            .args([from, &new])
            .stderr(Stdio::null())
            .status()?;
        if !ok.success() {
            return Err(Error::NotTheApp("it can't be copied"));
        }
        verify(&new, signer(from)?)?;
        change_over(&new, to, &old).inspect_err(|_| keep(stage))
    }
}
