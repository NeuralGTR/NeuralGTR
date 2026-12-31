//! The app in the desktop's menu, and as what opens its links, for a copy on Linux that nothing installed: an AppImage or an unpacked
//! archive (docs/product/desktop-core.md#links-that-open-the-app). The user's own files, and what is there is the setting itself.

use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::login::{folder, quoted};

const LINKS: &str = "x-scheme-handler/neuralgtr";

/// Where a package has its files for the desktop, and where the user's own go.
#[derive(Debug, Clone)]
pub struct Menu {
    entry: PathBuf,
    words: String,
    icon: PathBuf,
    icon_from: PathBuf,
    /// A link to the program, where its own path can't be named in `TryExec`.
    link: PathBuf,
    linked: Option<PathBuf>,
    /// Which app the user has for what.
    choices: Option<PathBuf>,
}

impl Menu {
    /// `share` is the package's own `usr/share`; `start` is the program by its full path, and what it is given. None when the package
    /// has no entry, or `start` can't be written in one.
    pub fn new(id: &str, share: &Path, start: &[String]) -> Option<Self> {
        let own = folder("XDG_DATA_HOME").or_else(|| Some(folder("HOME")?.join(".local/share")))?;
        let settings = folder("XDG_CONFIG_HOME").or_else(|| Some(folder("HOME")?.join(".config")));
        let menu = Self::at(&own, id, share, start)?;
        Some(Self {
            choices: settings.map(|s| s.join("mimeapps.list")),
            ..menu
        })
    }

    fn at(own: &Path, id: &str, share: &Path, start: &[String]) -> Option<Self> {
        let sound = !start.is_empty() && start.iter().all(|s| !s.contains(char::is_control));
        let program = start.first().filter(|_| sound)?;
        let entry = Path::new("applications").join(format!("{id}.desktop"));
        let icon = Path::new("icons/hicolor/512x512/apps").join(format!("{id}.png"));
        let exec: Vec<_> = start.iter().map(|s| quoted(s)).collect();
        // Once the file is gone, the desktop doesn't show the entry any more. For that Xfce before 4.20 looks at this one alone, and splits it
        // into words as a shell does, which GNOME doesn't. So a path that the two read differently is named by a link to it.
        let plain = |p: &str| !p.contains([' ', '\'', '"', '\\']);
        let link = own.join("applications").join(format!("{id}.program"));
        let linked = (!plain(program)).then(|| PathBuf::from(program));
        let named = if linked.is_some() { link.to_str()? } else { program };
        let tried = if plain(named) {
            format!("TryExec={named}\n")
        } else {
            String::new()
        };
        let words = fs::read_to_string(share.join(&entry)).ok()?;
        let words = words.lines().map(|l| {
            if l.starts_with("Exec=") {
                format!("{tried}Exec={} %u\n", exec.join(" "))
            } else {
                format!("{l}\n")
            }
        });
        Some(Self {
            words: words.collect(),
            entry: own.join(entry),
            icon_from: share.join(&icon),
            icon: own.join(icon),
            link,
            linked,
            choices: None,
        })
    }

    /// Whether the desktop starts this copy. An entry for another one, or that was changed, is not ours.
    pub fn on(&self) -> bool {
        fs::read_to_string(&self.entry).is_ok_and(|w| w == self.words) && fs::read_link(&self.link).ok() == self.linked
    }

    /// The error is for the user.
    pub fn set(&self, on: bool) -> Result<(), String> {
        let done = if on {
            put(&self.icon, |new| fs::write(new, fs::read(&self.icon_from)?))
                .and_then(|()| match &self.linked {
                    Some(program) => put(&self.link, |new| symlink(program, new)),
                    None => gone(&self.link),
                })
                .and_then(|()| put(&self.entry, |new| fs::write(new, &self.words)))
        } else {
            gone(&self.entry).and_then(|()| gone(&self.icon)).and_then(|()| gone(&self.link))
        };
        done.map_err(|(file, e)| format!("{}: {e}", file.display()))?;
        self.tell_desktop(on);
        Ok(())
    }

    /// Goes on from the entry that an earlier version of the app wrote under this `id`. One that the user hid stays. The error is for the log.
    pub fn take_over(&self, id: &str) -> Result<(), String> {
        let named = |file: &Path, ending: &str| file.with_file_name(format!("{id}.{ending}"));
        let before = Self {
            entry: named(&self.entry, "desktop"),
            icon: named(&self.icon, "png"),
            link: named(&self.link, "program"),
            ..self.clone()
        };
        let Ok(words) = fs::read_to_string(&before.entry) else {
            return Ok(());
        };
        if before.entry == self.entry || words.lines().any(|l| matches!(l.trim_end(), "NoDisplay=true" | "Hidden=true")) {
            return Ok(());
        }
        self.set(true)?;
        before.set(false)
    }

    /// Desktops look up who opens a link in a list made from the entries, and first in the user's own list of choices, where another
    /// app may stand. Neither program missing is an error: the menu has the app then all the same.
    fn tell_desktop(&self, on: bool) {
        let run = |program: &str, args: &[&Path]| {
            let mut c = Command::new(program);
            c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            drop(c.status());
        };
        let (Some(folder), Some(name)) = (self.entry.parent(), self.entry.file_name()) else {
            return;
        };
        run("/usr/bin/update-desktop-database", &[folder]);
        if on {
            run("/usr/bin/xdg-mime", &["default".as_ref(), name.as_ref(), LINKS.as_ref()]);
        } else if let Some(choices) = &self.choices {
            // Said to the user by nobody: a choice of an app that isn't there is passed over.
            drop(unchoose(choices, &name.to_string_lossy()));
        }
    }
}

/// Takes this entry out as the one for our links, and leaves every other line as it is.
fn unchoose(choices: &Path, entry: &str) -> std::io::Result<()> {
    let was = fs::read_to_string(choices)?;
    let ours = |l: &&str| l.trim_end().trim_end_matches(';') == format!("{LINKS}={entry}");
    let rest: String = was.split_inclusive('\n').filter(|l| !ours(l)).collect();
    if rest == was { Ok(()) } else { fs::write(choices, rest) }
}

type Done = Result<(), (PathBuf, std::io::Error)>;

/// Whole or not at all: the desktop reads it at any moment.
fn put(file: &Path, make: impl FnOnce(&Path) -> std::io::Result<()>) -> Done {
    let done = || {
        let folder = file.parent().unwrap_or(file);
        fs::create_dir_all(folder)?;
        let new = file.with_extension("ngtr-new");
        // What a run that broke off left: a link can't be made over it.
        gone(&new).map_err(|(_, e)| e)?;
        make(&new)?;
        fs::rename(&new, file)
    };
    done().map_err(|e| (file.to_owned(), e))
}

fn gone(file: &Path) -> Done {
    match fs::remove_file(file) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err((file.to_owned(), e)),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_there_for_this_copy_and_gone_again() {
        let dir = std::env::temp_dir().join(format!("ngtr-menu-{}", std::process::id()));
        let (own, share) = (dir.join("own"), dir.join("share"));
        for (file, words) in [
            (
                "applications/com.example.notes.desktop",
                "[Desktop Entry]\nName=Notes\nExec=notes %u\nIcon=com.example.notes\nMimeType=x-scheme-handler/neuralgtr;\n",
            ),
            ("icons/hicolor/512x512/apps/com.example.notes.png", "a picture"),
        ] {
            fs::create_dir_all(share.join(file).parent().unwrap()).unwrap();
            fs::write(share.join(file), words).unwrap();
        }
        let menu = |program: &str| Menu::at(&own, "com.example.notes", &share, &[program.to_owned()]);
        let program = dir.join("a b").join("100%.AppImage");
        fs::create_dir_all(program.parent().unwrap()).unwrap();
        fs::write(&program, "the app").unwrap();
        let program = program.to_str().unwrap();
        let here = menu(program).unwrap();
        assert!(!here.on());
        here.set(false).unwrap();
        here.set(true).unwrap();
        assert!(here.on() && here.icon.exists());
        let words = fs::read_to_string(&here.entry).unwrap();
        assert!(
            words.contains(&format!("\nExec=\"{}\" %u\n", program.replace('%', "%%"))),
            "{words}"
        );
        // What the desktop looks for has no space, is there with the program, and goes with it.
        let tried = words.lines().find_map(|l| l.strip_prefix("TryExec=")).unwrap();
        assert!(!tried.contains(' ') && Path::new(tried).exists(), "{words}");
        fs::remove_file(program).unwrap();
        assert!(!Path::new(tried).exists());
        fs::remove_file(tried).unwrap();
        assert!(!here.on(), "without the link the desktop hides it");
        here.set(true).unwrap();
        assert!(here.on());
        let spaced = Menu::at(&dir.join("o wn"), "com.example.notes", &share, &[program.to_owned()]).unwrap();
        assert!(!spaced.words.contains("TryExec"), "the link's own path has a space");
        let words = menu("/home/ab/Notes.AppImage").unwrap().words;
        assert!(words.contains("\nTryExec=/home/ab/Notes.AppImage\nExec="), "{words}");
        assert!(words.ends_with("MimeType=x-scheme-handler/neuralgtr;\n"));
        let there = menu("/home/ab/Notes.AppImage").unwrap();
        there.set(true).unwrap();
        assert!(
            there.on() && !here.on() && !there.link.is_symlink(),
            "a copy without a space needs no link"
        );
        here.set(true).unwrap();
        assert!(!menu("/elsewhere.AppImage").unwrap().on(), "it was moved since");
        assert!(menu("/a\nExec=/evil").is_none());
        let choices = dir.join("mimeapps.list");
        fs::write(
            &choices,
            "[Default Applications]\nx-scheme-handler/neuralgtr=com.example.notes.desktop\ntext/plain=a.desktop\n",
        )
        .unwrap();
        let here = Menu {
            choices: Some(choices.clone()),
            ..here
        };
        here.set(false).unwrap();
        assert_eq!(
            fs::read_to_string(choices).unwrap(),
            "[Default Applications]\ntext/plain=a.desktop\n"
        );
        assert!(!here.on() && !here.entry.exists() && !here.icon.exists() && !here.link.is_symlink());

        // An earlier version had another id. Without an entry of it nothing is put there, nor for one that was hidden.
        let before = Menu {
            entry: own.join("applications/before.desktop"),
            icon: own.join("icons/hicolor/512x512/apps/before.png"),
            link: own.join("applications/before.program"),
            ..here.clone()
        };
        here.take_over("before").unwrap();
        assert!(!here.on());
        before.set(true).unwrap();
        fs::write(&before.entry, format!("{}NoDisplay=true\n", before.words)).unwrap();
        here.take_over("before").unwrap();
        assert!(!here.on() && before.entry.exists());
        for stopped in [false, true] {
            before.set(true).unwrap();
            here.set(stopped).unwrap();
            here.take_over("before").unwrap();
            assert!(here.on() && !before.entry.exists() && !before.icon.exists() && !before.link.is_symlink());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
