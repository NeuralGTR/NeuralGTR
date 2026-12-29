//! The app has no window to say that it has none, as without a graphics driver: a dialog of the system's says so, and the log.

use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use ngtr_app::words::{Words, log_time};

/// The title, what to do with the reason after it, and the button.
fn say(words: &Words, why: &str) -> [String; 3] {
    let with = [("system", std::env::consts::OS.into()), ("error", why.into())];
    ["desktop.noWindow.title", "desktop.noWindow.detail", "desktop.noWindow.ok"].map(|key| words.say(key, &with))
}

pub fn tell(words: &Words, logs: &Path, why: &str) {
    log(logs, why);
    let [title, detail, button] = say(words, why);
    if !ngtr_system::tell(&title, &detail, &button) {
        eprintln!("{title}\n\n{detail}");
    }
}

/// A line in the host's log, as the host writes them (`desktop/src/log-file.ts`). The host has ended by now.
fn log(logs: &Path, why: &str) {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let time = log_time(i64::try_from(now).unwrap_or_default());
    let line = format!("{time} error The window couldn't be opened: {}\n", why.replace('\n', "\n    "));
    let mut open = std::fs::OpenOptions::new();
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    // A full disk or a read-only folder may be why there is no window.
    let _ = std::fs::create_dir_all(logs)
        .and_then(|()| open.create(true).append(true).open(logs.join("main.log")))
        .and_then(|mut f| f.write_all(line.as_bytes()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_says_why_and_what_to_do_in_every_language() {
        for locale in Words::locales() {
            let [title, detail, button] = say(&Words::new(locale), "No driver was found.");
            assert!(detail.ends_with("\n\nNo driver was found."), "{locale}: {detail}");
            for text in [&title, &detail, &button] {
                assert!(
                    !text.is_empty() && !text.contains(['{', '}']) && !text.contains("noWindow"),
                    "{locale}: {text}"
                );
            }
        }
    }

    #[test]
    fn the_log_has_the_reason_after_what_the_host_wrote() {
        let folder = tempfile::tempdir().unwrap();
        let logs = folder.path().join("logs");
        log(&logs, "one\ntwo");
        log(&logs, "three");
        let text = std::fs::read_to_string(logs.join("main.log")).unwrap();
        let lines: Vec<_> = text.lines().collect();
        assert_eq!((lines.len(), lines[1]), (3, "    two"), "{text}");
        assert!(
            lines[0].starts_with("20") && lines[0].contains("Z error The window couldn't be opened: one"),
            "{text}"
        );
        assert!(lines[2].ends_with(": three"), "{text}");
    }
}
