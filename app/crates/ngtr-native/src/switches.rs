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
