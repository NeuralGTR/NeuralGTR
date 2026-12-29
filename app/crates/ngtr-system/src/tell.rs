//! Telling the user something when the app has no window to say it in: with a dialog that the system has by itself.

use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Shows it and waits until the user has read it. False when nothing here can show it.
pub fn tell(title: &str, text: &str, button: &str) -> bool {
    first(system::dialogs(title, text, button)) || system::otherwise(title, text)
}

/// The first of these that shows something. One that isn't there, or ends at once with a failure, has shown nothing; one that
/// stayed for a while was read, however it was closed.
fn first(dialogs: Vec<Command>) -> bool {
    const AT_ONCE: Duration = Duration::from_millis(700);
    dialogs.into_iter().any(|mut run| {
        let start = Instant::now();
        let ended = run.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        ended.is_ok_and(|s| s.success() || start.elapsed() > AT_ONCE)
    })
}

#[cfg(target_os = "macos")]
mod system {
    use std::process::Command;

    pub fn dialogs(title: &str, text: &str, button: &str) -> Vec<Command> {
        // The words are given beside the script, so nothing in them is part of it.
        const SHOW: &str = "on run {t, m, b}\nactivate\ndisplay alert t message m as critical buttons {b} default button 1\nend run";
        let mut run = Command::new("/usr/bin/osascript");
        run.args(["-e", SHOW, "--", title, text, button]);
        vec![run]
    }

    pub fn otherwise(_: &str, _: &str) -> bool {
        false
    }
}

#[cfg(windows)]
mod system {
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    pub fn dialogs(title: &str, text: &str, _: &str) -> Vec<Command> {
        // Windows has its own word for the button.
        const SHOW: &str = "Add-Type -AssemblyName System.Windows.Forms; \
                            [void][System.Windows.Forms.MessageBox]::Show($env:NGTR_TEXT, $env:NGTR_TITLE, 'OK', 'Error')";
        let Some(root) = std::env::var_os("SystemRoot").map(PathBuf::from) else {
            return Vec::new();
        };
        let mut run = Command::new(root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
        run.args(["-NoProfile", "-NonInteractive", "-STA", "-Command", SHOW])
            .env("NGTR_TITLE", title)
            .env("NGTR_TEXT", text)
            // PowerShell 7, which may have started the app, names its own modules there (desktop/src/start.ts).
            .env_remove("PSModulePath")
            .creation_flags(CREATE_NO_WINDOW);
        vec![run]
    }

    pub fn otherwise(_: &str, _: &str) -> bool {
        false
    }
}

#[cfg(target_os = "linux")]
mod system {
    use std::collections::HashMap;
    use std::process::Command;

    use zbus::zvariant::Value;

    use crate::bus;

    /// Every desktop brings its own, so they have no one place. Not `xmessage`: it cuts long lines off and knows only Latin letters.
    pub fn dialogs(title: &str, text: &str, button: &str) -> Vec<Command> {
        let with = |name: &str, args: &[&str]| {
            let mut run = Command::new(name);
            run.args(args);
            run
        };
        let whole = format!("{title}\n\n{text}");
        let mut zenity = with(
            "zenity",
            &[
                "--error",
                "--no-markup",
                "--width=460",
                "--title",
                title,
                "--text",
                &whole,
                "--ok-label",
                button,
            ],
        );
        // At its start it asks the desktop's portal a few things, and waits 25 seconds for each where that doesn't answer. It needs
        // none of them for this, so it gets no way to ask.
        zenity.env("DBUS_SESSION_BUS_ADDRESS", "disabled:");
        vec![zenity, with("kdialog", &["--title", title, "--error", text])]
    }

    /// A notification that stays until it is closed.
    pub fn otherwise(title: &str, text: &str) -> bool {
        const TO: &str = "org.freedesktop.Notifications";
        let hints = HashMap::from([("urgency", Value::from(2_u8))]);
        let said = (title, 0_u32, "dialog-error", title, text, Vec::<&str>::new(), hints, 0_i32);
        bus::session()
            .and_then(|bus| bus.call_method(Some(TO), "/org/freedesktop/Notifications", Some(TO), "Notify", &said))
            .is_ok()
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn the_next_dialog_is_tried_when_one_is_missing_or_fails_at_once() {
        let folder = std::env::temp_dir().join(format!("ngtr-tell-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let shown = folder.join("shown");
        let sh = |line: &str| {
            let mut c = Command::new("/bin/sh");
            c.args(["-c", line, "sh"]).arg(&shown);
            c
        };
        let missing = || Command::new("/not/there/zenity");
        assert!(!first(vec![missing(), sh("exit 1")]), "nobody showed it");
        assert!(first(vec![missing(), sh("exit 1"), sh("echo one >> \"$1\"")]));
        // Closed without its button after it was read: it isn't said twice.
        assert!(first(vec![sh("sleep 1; echo two >> \"$1\"; exit 1"), sh("echo three >> \"$1\"")]));
        assert_eq!(std::fs::read_to_string(&shown).unwrap(), "one\ntwo\n");
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
