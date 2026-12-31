//! The app has no window to say that it has none, as without a graphics driver: a dialog of the system's says so, and the log.
//! The log also has where the app failed.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use ngtr_app::words::{Words, log_time};

/// The title, what to do with the reason after it, and the button.
fn say(words: &Words, why: &str) -> [String; 3] {
    let with = [("system", std::env::consts::OS.into()), ("error", why.into())];
    ["desktop.noWindow.title", "desktop.noWindow.detail", "desktop.noWindow.ok"].map(|key| words.say(key, &with))
}

pub fn tell(words: &Words, logs: &Path, why: &str) {
    log(logs, &format!("The window couldn't be opened: {why}"));
    let [title, detail, button] = say(words, why);
    if !ngtr_system::tell(&title, &detail, &button) {
        eprintln!("{title}\n\n{detail}");
    }
}

/// Writes down where the app failed, which the system's crash report doesn't say. Never the words of the failure: they may be
/// from a chat.
pub fn note_failures(logs: PathBuf) {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |failure| {
        if let Some(at) = failure.location() {
            log(&logs, &format!("The app failed at {at}"));
        }
        before(failure);
    }));
}

/// A line in the host's log, as the host writes them (`desktop/src/log-file.ts`).
fn log(logs: &Path, why: &str) {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let time = log_time(i64::try_from(now).unwrap_or_default());
    let line = format!("{time} error {}\n", why.replace('\n', "\n    "));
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
        assert!(lines[0].starts_with("20") && lines[0].ends_with("Z error one"), "{text}");
        assert!(lines[2].ends_with(" three"), "{text}");
    }

    #[test]
    fn the_log_has_where_the_app_failed_and_none_of_its_words() {
        let folder = tempfile::tempdir().unwrap();
        note_failures(folder.path().to_owned());
        let failed = std::thread::spawn(|| panic!("words of a chat")).join();
        assert!(failed.is_err());
        let text = std::fs::read_to_string(folder.path().join("main.log")).unwrap();
        assert!(
            text.contains("error The app failed at ") && text.contains("no_window.rs:"),
            "{text}"
        );
        assert!(!text.contains("words of a chat"), "{text}");
    }
}
