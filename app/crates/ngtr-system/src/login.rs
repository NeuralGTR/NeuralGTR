//! Starting the app when the user signs in to the computer: a file the system reads then, or on Windows a value in the user's
//! registry. What the system has is the setting itself, so turning it off there is turned off here too.

/// An entry of one app.
#[derive(Debug, Clone)]
pub struct Login(system::Entry);

impl Login {
    /// `id` such as `com.example.notes`; `start` is the program, by its full path, and what it is given. None when the system
    /// doesn't say where such an entry goes, or `start` can't be written in one.
    pub fn new(id: &str, name: &str, start: &[String]) -> Option<Self> {
        let sound = !start.is_empty() && start.iter().all(|s| !s.contains(char::is_control));
        sound.then(|| system::entry(id, name, start)).flatten().map(Self)
    }

    /// Whether this copy of the app starts then. An entry that starts another one, or that was changed, is not ours.
    pub fn on(&self) -> bool {
        self.0.on()
    }

    /// The error is for the user.
    pub fn set(&self, on: bool) -> Result<(), String> {
        self.0.set(on)
    }

    /// Goes on from the entry that an earlier version of the app wrote, whose program had the file name `program`, and which had this `id`
    /// where entries are files. One that the user turned off stays off. The error is for the log.
    pub fn take_over(&self, id: &str, program: &str) -> Result<(), String> {
        self.0.take_over(id, program)
    }
}

#[cfg(target_os = "linux")]
pub(crate) use {file::folder, system::quoted};

/// A file that is there, with these words, or isn't.
#[cfg(unix)]
mod file {
    use std::fs;
    use std::io::ErrorKind;
    use std::path::PathBuf;

    #[derive(Debug, Clone)]
    pub struct Entry {
        pub file: PathBuf,
        pub words: String,
    }

    /// Without the app's name on Linux: an entry from before the app was called something else still starts it.
    fn nameless(words: &str) -> impl Iterator<Item = &str> {
        words.split('\n').filter(|l| !(cfg!(target_os = "linux") && l.starts_with("Name=")))
    }

    impl Entry {
        pub fn on(&self) -> bool {
            fs::read_to_string(&self.file).is_ok_and(|w| nameless(&w).eq(nameless(&self.words)))
        }

        pub fn set(&self, on: bool) -> Result<(), String> {
            let done = if on {
                self.file
                    .parent()
                    .map_or(Ok(()), fs::create_dir_all)
                    .and_then(|()| fs::write(&self.file, &self.words))
            } else {
                match fs::remove_file(&self.file) {
                    Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
                    done => done,
                }
            };
            done.map_err(|e| format!("{}: {e}", self.file.display()))
        }

        /// Whichever copy it starts: what the user wants is this app, and the copy from before has its data no more.
        #[cfg(target_os = "linux")]
        pub fn take_over(&self, id: &str, _program: &str) -> Result<(), String> {
            let before = Self {
                file: self.file.with_file_name(format!("{id}.desktop")),
                ..self.clone()
            };
            fn rest(words: &str) -> impl Iterator<Item = &str> {
                nameless(words).filter(|l| !l.starts_with("Exec="))
            }
            // With another line in it the desktop's own settings turned it off, or it is the user's.
            let ours = fs::read_to_string(&before.file).is_ok_and(|w| rest(&w).eq(rest(&self.words)));
            if before.file == self.file || !ours {
                return Ok(());
            }
            self.set(true)?;
            before.set(false)
        }

        /// Its id is the same, and so is what is started: the app's folder.
        #[cfg(target_os = "macos")]
        #[expect(clippy::unused_self, clippy::unnecessary_wraps, reason = "as on the other systems")]
        pub fn take_over(&self, _id: &str, _program: &str) -> Result<(), String> {
            Ok(())
        }
    }

    /// A folder the environment names, by its full path.
    pub fn folder(name: &str) -> Option<PathBuf> {
        std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute())
    }
}

#[cfg(target_os = "macos")]
mod system {
    pub use super::file::Entry;
    use super::file::folder;

    /// A launch agent, which System Settings lists under Login Items.
    pub fn entry(id: &str, _name: &str, start: &[String]) -> Option<Entry> {
        let file = folder("HOME")?.join("Library/LaunchAgents").join(format!("{id}.plist"));
        Some(Entry {
            file,
            words: words(id, start),
        })
    }

    pub fn words(id: &str, start: &[String]) -> String {
        let plain = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        let start: String = start.iter().map(|s| format!("    <string>{}</string>\n", plain(s))).collect();
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{}</string>
  <key>ProgramArguments</key>
  <array>
{start}  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
"#,
            plain(id)
        )
    }
}

#[cfg(target_os = "linux")]
mod system {
    pub use super::file::Entry;
    use super::file::folder;

    /// An autostart entry, which every common desktop reads. A Flatpak's own settings folder isn't the user's.
    pub fn entry(id: &str, name: &str, start: &[String]) -> Option<Entry> {
        let settings = if std::env::var_os("FLATPAK_ID").is_some() {
            folder("HOST_XDG_CONFIG_HOME")
        } else {
            folder("XDG_CONFIG_HOME")
        };
        let settings = settings.or_else(|| Some(folder("HOME")?.join(".config")))?;
        let file = settings.join("autostart").join(format!("{id}.desktop"));
        Some(Entry {
            file,
            words: words(name, start),
        })
    }

    pub fn words(name: &str, start: &[String]) -> String {
        let start: Vec<String> = start.iter().map(|s| quoted(s)).collect();
        format!(
            "[Desktop Entry]\nType=Application\nName={name}\nExec={}\nTerminal=false\n",
            start.join(" ")
        )
    }

    /// As the Desktop Entry Specification has it: quoted for the command, then again for the file, where `\` is special too.
    pub fn quoted(word: &str) -> String {
        let mut said = String::from('"');
        for c in word.chars() {
            match c {
                '\\' => said.push_str(r"\\\\"),
                '"' | '`' | '$' => said.extend([r"\\", c.encode_utf8(&mut [0; 4])]),
                '%' => said.push_str("%%"),
                c => said.push(c),
            }
        }
        said.push('"');
        said
    }
}

#[cfg(windows)]
mod system {
    use windows_registry::CURRENT_USER;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// What the user turned off in Task Manager or Settings.
    const ALLOWED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    #[derive(Debug, Clone)]
    pub struct Entry {
        pub run: String,
        pub allowed: String,
        pub id: String,
        pub words: String,
    }

    pub fn entry(id: &str, _name: &str, start: &[String]) -> Option<Entry> {
        Some(Entry {
            run: RUN.to_owned(),
            allowed: ALLOWED.to_owned(),
            id: id.to_owned(),
            words: words(start)?,
        })
    }

    /// No path has a quote in it on Windows, and nothing else here needs one.
    pub fn words(start: &[String]) -> Option<String> {
        let sound = start.iter().all(|s| !s.contains('"') && !s.ends_with('\\'));
        sound.then(|| start.iter().map(|s| format!("\"{s}\"")).collect::<Vec<_>>().join(" "))
    }

    impl Entry {
        pub fn on(&self) -> bool {
            let ours = CURRENT_USER
                .open(&self.run)
                .and_then(|k| k.get_string(&self.id))
                .is_ok_and(|w| w == self.words);
            // Its first byte is odd for one that was turned off.
            let off = CURRENT_USER
                .open(&self.allowed)
                .and_then(|k| k.get_value(&self.id))
                .is_ok_and(|v| v.first().is_some_and(|b| b % 2 == 1));
            ours && !off
        }

        pub fn set(&self, on: bool) -> Result<(), String> {
            let run = CURRENT_USER.create(&self.run).map_err(|e| e.to_string())?;
            if on {
                run.set_string(&self.id, &self.words).map_err(|e| e.to_string())?;
            } else if run.get_string(&self.id).is_ok() {
                run.remove_value(&self.id).map_err(|e| e.to_string())?;
            }
            // Turned on here, it is no longer turned off there.
            if let Ok(k) = CURRENT_USER.options().read().write().open(&self.allowed)
                && k.get_value(&self.id).is_ok()
            {
                k.remove_value(&self.id).map_err(|e| e.to_string())?;
            }
            Ok(())
        }

        /// The id is the same here. Whether the user turned it off elsewhere isn't touched.
        pub fn take_over(&self, _id: &str, program: &str) -> Result<(), String> {
            let Ok(run) = CURRENT_USER.options().read().write().open(&self.run) else {
                return Ok(());
            };
            let Some((folder, _)) = self.words.rsplit_once('\\') else {
                return Ok(());
            };
            let before = format!(r#"{folder}\{program}.exe""#);
            if run.get_string(&self.id).is_ok_and(|w| w.eq_ignore_ascii_case(&before)) {
                run.set_string(&self.id, &self.words).map_err(|e| e.to_string())?;
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(words: &[&str]) -> Vec<String> {
        words.iter().map(|w| (*w).to_owned()).collect()
    }

    #[test]
    fn what_cant_be_written_in_an_entry_makes_none() {
        assert!(Login::new("com.example.notes", "Notes", &[]).is_none());
        assert!(Login::new("com.example.notes", "Notes", &start(&["/a\nExec=/b"])).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn it_is_on_while_the_file_is_as_it_was_written() {
        let dir = std::env::temp_dir().join(format!("ngtr-login-{}", std::process::id()));
        let file = dir.join("not/there/yet");
        let login = Login(system::Entry {
            file: file.clone(),
            words: "ours".to_owned(),
        });
        assert!(!login.on());
        login.set(false).unwrap();
        login.set(true).unwrap();
        assert!(login.on());
        std::fs::write(&file, "ours\nHidden=true").unwrap();
        assert!(!login.on(), "the desktop's own settings turned it off");
        login.set(true).unwrap();
        assert!(login.on());
        login.set(false).unwrap();
        assert!(!login.on() && !file.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_reads_it() {
        let app = "/Applications/A & <B>.app";
        let file = std::env::temp_dir().join(format!("ngtr-login-{}.plist", std::process::id()));
        std::fs::write(&file, system::words("com.example.notes", &start(&["/usr/bin/open", app]))).unwrap();
        let said = std::process::Command::new("/usr/bin/plutil")
            .args(["-extract", "ProgramArguments.1", "raw", "-o", "-"])
            .arg(&file)
            .output()
            .unwrap();
        std::fs::remove_file(file).unwrap();
        assert_eq!(String::from_utf8(said.stdout).unwrap().trim_end(), app);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_path_stays_one_word_and_runs_nothing() {
        let words = system::words("Notes", &start(&[r#"/home/a b/100%/$(x)`y`"\n"#, "run"]));
        let exec = words.lines().find(|l| l.starts_with("Exec=")).unwrap();
        assert_eq!(exec, r#"Exec="/home/a b/100%%/\\$(x)\\`y\\`\\"\\\\n" "run""#);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_entry_from_before_the_app_had_another_name_is_still_ours() {
        let file = std::env::temp_dir().join(format!("ngtr-login-{}.desktop", std::process::id()));
        let entry = |name: &str, program: &str| {
            Login(system::Entry {
                file: file.clone(),
                words: system::words(name, &start(&[program])),
            })
        };
        entry("Notes", "/a").set(true).unwrap();
        assert!(entry("Better Notes", "/a").on());
        assert!(!entry("Better Notes", "/b").on(), "it starts another program");
        std::fs::remove_file(file).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn it_goes_on_from_the_entry_of_an_earlier_version() {
        let dir = std::env::temp_dir().join(format!("ngtr-login-before-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let entry = |id: &str, program: &str| system::Entry {
            file: dir.join(format!("{id}.desktop")),
            words: system::words("Notes", &start(&[program])),
        };
        let (before, now) = (entry("before", "/usr/lib/before/before"), entry("now", "/usr/lib/now/now"));
        let login = Login(now.clone());
        // Off stays off.
        login.take_over("before", "before").unwrap();
        assert!(!login.on());
        before.set(true).unwrap();
        // Stopped between the two files, it is done the next time.
        for stopped in [false, true] {
            before.set(true).unwrap();
            now.set(stopped).unwrap();
            login.take_over("before", "before").unwrap();
            assert!(login.on() && !before.file.exists());
        }
        login.set(false).unwrap();
        for line in ["Hidden=true", "X-GNOME-Autostart-enabled=false"] {
            std::fs::write(&before.file, format!("{}{line}\n", before.words)).unwrap();
            login.take_over("before", "before").unwrap();
            assert!(!now.file.exists() && before.file.exists(), "{line}: the user turned it off");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn windows_has_it_until_it_is_turned_off_there() {
        use windows_registry::CURRENT_USER;
        let own = format!(r"Software\ngtr-login-test-{}", std::process::id());
        let program = r"C:\Program Files\Notes\notes.exe";
        let login = Login(system::Entry {
            run: format!(r"{own}\Run"),
            allowed: format!(r"{own}\Allowed"),
            id: "com.example.notes".to_owned(),
            words: system::words(&start(&[program])).unwrap(),
        });
        assert!(!login.on());
        login.set(true).unwrap();
        assert!(login.on());
        let run = CURRENT_USER.open(&login.0.run).unwrap();
        assert_eq!(run.get_string("com.example.notes").unwrap(), format!("\"{program}\""));
        let allowed = CURRENT_USER.create(&login.0.allowed).unwrap();
        allowed
            .set_bytes("com.example.notes", windows_registry::Type::Bytes, &[3, 0, 0, 0])
            .unwrap();
        assert!(!login.on());
        login.set(true).unwrap();
        assert!(login.on());
        login.set(false).unwrap();
        login.set(false).unwrap();
        assert!(!login.on());
        // Off stays off, another program's stays, and one from an earlier version of this app starts this one.
        let run = CURRENT_USER.create(&login.0.run).unwrap();
        login.take_over("", "before").unwrap();
        assert!(run.get_string("com.example.notes").is_err());
        for (there, taken) in [
            (r#""C:\Program Files\Notes\before.exe""#, true),
            (r#""C:\Elsewhere\before.exe""#, false),
            (r#""C:\Program Files\Notes\other.exe""#, false),
        ] {
            run.set_string("com.example.notes", there).unwrap();
            login.take_over("", "before").unwrap();
            assert_eq!(login.on(), taken, "{there}");
        }
        // Turned off in Task Manager.
        run.set_string("com.example.notes", r#""C:\Program Files\Notes\before.exe""#)
            .unwrap();
        allowed
            .set_bytes("com.example.notes", windows_registry::Type::Bytes, &[3, 0, 0, 0])
            .unwrap();
        login.take_over("", "before").unwrap();
        assert_eq!(run.get_string("com.example.notes").unwrap(), format!("\"{program}\""));
        assert!(!login.on());
        CURRENT_USER.remove_tree(&own).unwrap();
        assert!(system::words(&start(&["a\" b"])).is_none());
    }
}
