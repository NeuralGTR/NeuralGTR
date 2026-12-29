//! Settings' switches for what the desktop has of the app, answered here: the host doesn't know how the app was installed.

use std::sync::{Arc, Mutex, PoisonError};

use ngtr_app::{Connect, Msg, Out};
use ngtr_system::Login;
use serde_json::{Value, json};

/// Something of the system's own, read anew each time: what is there is the setting.
pub trait Switch: Send + 'static {
    fn on(&self) -> bool;
    /// The error is for the user.
    fn set(&self, on: bool) -> Result<(), String>;
}

impl Switch for Login {
    fn on(&self) -> bool {
        Self::on(self)
    }

    fn set(&self, on: bool) -> Result<(), String> {
        Self::set(self, on)
    }
}

#[cfg(target_os = "linux")]
impl Switch for ngtr_system::Menu {
    fn on(&self) -> bool {
        Self::on(self)
    }

    fn set(&self, on: bool) -> Result<(), String> {
        Self::set(self, on)
    }
}

/// One change at a time, and not on the window's thread: the system may ask for a password first. The window's connection, with the calls `<name>:get` and `<name>:set` taken out of it. Without a `switch` the host refuses them,
/// and the window shows none.
pub fn connect(inner: Connect, name: &'static str, switch: Option<impl Switch>) -> Connect {
    Box::new(move |to| {
        let out = inner(to.clone());
        let switch = switch.map(|s| Arc::new(Mutex::new(s)));
        Box::new(move |o| {
            if let (Out::Call(tag, channel, arg), Some(switch)) = (&o, &switch)
                && let Some(call) = channel.strip_prefix(name).and_then(|c| c.strip_prefix(':'))
            {
                let (switch, to, tag, call, arg) = (switch.clone(), to.clone(), tag.clone(), call.to_owned(), arg.clone());
                std::thread::spawn(move || {
                    let switch = switch.lock().unwrap_or_else(PoisonError::into_inner);
                    to.send(Msg::Reply(tag, Ok(answer(&*switch, &call, arg.as_ref()))));
                });
                return;
            }
            out(o);
        })
    })
}

/// What this computer lacks, by the names of `Missing` in ngtr-app. Read anew each time, as the user may just have installed it.
#[cfg(target_os = "linux")]
pub fn missing(inner: Connect) -> Connect {
    Box::new(move |to| {
        let out = inner(to.clone());
        Box::new(move |o| match o {
            Out::Call(tag, "missing:get", _) => {
                to.send(Msg::Reply(
                    tag,
                    Ok(json!({ "ok": true, "value": lacks(cfg!(feature = "sound"), &std::env::var_os("PATH").unwrap_or_default()) })),
                ));
            }
            o => out(o),
        })
    })
}

/// `whole`: this is the program with pages and sound, which can't even start without their libraries (`packaging/linux/start.sh`).
#[cfg(any(target_os = "linux", test))]
/// Everglass asks either of the two programs for misspelled words, wherever `path` has it.
fn lacks(whole: bool, path: &std::ffi::OsStr) -> Vec<&'static str> {
    let has = |name| std::env::split_paths(path).any(|folder| folder.join(name).is_file());
    let spells = has("hunspell") || has("aspell");
    [("sound", whole), ("spelling", spells)]
        .into_iter()
        .filter_map(|(name, there)| (!there).then_some(name))
        .collect()
}

fn answer(switch: &impl Switch, call: &str, arg: Option<&Value>) -> Value {
    let done = match (call, arg.map(|a| &a["on"])) {
        ("get", _) => Ok(()),
        ("set", Some(Value::Bool(on))) => switch.set(*on),
        _ => Err("Not a call of this app.".to_owned()),
    };
    match done {
        Ok(()) => json!({ "ok": true, "value": switch.on() }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_the_computer_lacks_is_named() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let path = std::env::join_paths([one.path(), two.path()]).unwrap();
        assert_eq!(lacks(true, &path), ["spelling"]);
        assert_eq!(lacks(false, &path), ["sound", "spelling"]);
        for program in ["hunspell", "aspell"] {
            let file = two.path().join(program);
            std::fs::write(&file, "").unwrap();
            assert!(lacks(true, &path).is_empty(), "{program}");
            assert_eq!(lacks(false, &path), ["sound"], "{program}");
            std::fs::remove_file(file).unwrap();
        }
    }
}
