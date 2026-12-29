//! Opening a file or folder with the program the system has for it, showing it in its folder, and the system's sound.

use std::path::Path;

/// As a double click on it does. The error is for the user.
pub fn open(path: &Path) -> Result<(), String> {
    system::open(there(path)?)
}

/// Its folder, with it selected where the system can.
pub fn reveal(path: &Path) -> Result<(), String> {
    system::reveal(there(path)?)
}

/// The system's short sound for the user's attention. Nothing where there is none.
pub fn beep() {
    system::beep();
}

/// A full path only: a program must not take it for an option, an address or a file somewhere else.
fn there(path: &Path) -> Result<&Path, String> {
    if !path.is_absolute() {
        return Err(format!("{} isn't a full path.", path.display()));
    }
    path.symlink_metadata().map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path)
}

#[cfg(unix)]
fn done(program: &mut std::process::Command) -> Result<(), String> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let name = program.get_program().to_string_lossy().into_owned();
    let mut child = program
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("{name}: {e}"))?;
    // On some desktops it stays for as long as the program it opened.
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err("The system has no program that opens it.".to_owned()),
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                std::thread::spawn(move || child.wait());
                return Ok(());
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod system {
    use std::path::Path;
    use std::process::Command;

    use super::done;

    const OPEN: &str = "/usr/bin/open";

    pub fn open(path: &Path) -> Result<(), String> {
        done(Command::new(OPEN).arg(path))
    }

    pub fn reveal(path: &Path) -> Result<(), String> {
        done(Command::new(OPEN).arg("-R").arg(path))
    }

    pub fn beep() {
        let _ = done(Command::new("/usr/bin/osascript").args(["-e", "beep"]));
    }
}

#[cfg(target_os = "linux")]
mod system {
    use std::path::Path;
    use std::process::Command;

    use super::done;
    use crate::bus;

    pub fn open(path: &Path) -> Result<(), String> {
        // Every desktop brings its own, so it has no one place.
        done(Command::new("xdg-open").arg(path))
    }

    pub fn reveal(path: &Path) -> Result<(), String> {
        let files = "org.freedesktop.FileManager1";
        let shown = bus::session().and_then(|bus| {
            bus.call_method(
                Some(files),
                "/org/freedesktop/FileManager1",
                Some(files),
                "ShowItems",
                &(vec![address(path)], ""),
            )
        });
        match (shown, path.parent()) {
            (Err(_), Some(folder)) => open(folder),
            _ => Ok(()),
        }
    }

    pub fn beep() {
        let _ = done(Command::new("canberra-gtk-play").args(["-i", "bell"]));
    }

    /// The path as a `file:` address.
    pub fn address(path: &Path) -> String {
        use std::fmt::Write;
        use std::os::unix::ffi::OsStrExt;

        let mut address = "file://".to_owned();
        for &b in path.as_os_str().as_bytes() {
            if b.is_ascii_alphanumeric() || b"/-._~".contains(&b) {
                address.push(char::from(b));
            } else {
                let _ = write!(address, "%{b:02X}");
            }
        }
        address
    }
}

#[cfg(windows)]
mod system {
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    pub fn open(path: &Path) -> Result<(), String> {
        opener::open(path).map_err(|e| e.to_string())
    }

    pub fn reveal(path: &Path) -> Result<(), String> {
        opener::reveal(path).map_err(|e| e.to_string())
    }

    pub fn beep() {
        let Some(root) = std::env::var_os("SystemRoot").map(PathBuf::from) else {
            return;
        };
        let _ = Command::new(root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[System.Media.SystemSounds]::Beep.Play()",
            ])
            // PowerShell 7, which may have started the app, names its own modules there (desktop/src/start.ts).
            .env_remove("PSModulePath")
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_full_path_to_something_there_is_opened() {
        for path in ["-a", "notes.txt", "https://example.com", ""] {
            assert!(open(Path::new(path)).unwrap_err().contains("full path"), "{path}");
            assert!(reveal(Path::new(path)).is_err(), "{path}");
        }
        let gone = std::env::temp_dir().join("ngtr-system-not-there");
        assert!(open(&gone).unwrap_err().contains("ngtr-system-not-there"));
    }

    #[cfg(unix)]
    #[test]
    fn the_user_hears_of_a_program_that_failed() {
        use std::process::Command;
        assert_eq!(done(&mut Command::new("/usr/bin/true")), Ok(()));
        assert!(done(&mut Command::new("/usr/bin/false")).is_err());
        assert!(done(&mut Command::new("/usr/bin/ngtr-not-there")).is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_path_as_an_address() {
        assert_eq!(system::address(Path::new("/a b/ü#?%.txt")), "file:///a%20b/%C3%BC%23%3F%25.txt");
    }
}
