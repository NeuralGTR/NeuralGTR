//! Settings' switch for starting with the computer, answered here: the host doesn't know how the app was installed.

use ngtr_app::{Connect, Msg, Out};
use ngtr_system::Login;
use serde_json::{Value, json};

/// The window's connection, with this switch's calls taken out of it. Without a `login` the host refuses them, and the window
/// shows no switch.
pub fn connect(inner: Connect, login: Option<Login>) -> Connect {
    Box::new(move |to| {
        let out = inner(to.clone());
        Box::new(move |o| match (o, &login) {
            (Out::Call(tag, channel, arg), Some(login)) if channel.starts_with("login:") => {
                to.send(Msg::Reply(tag, Ok(answer(login, channel, arg.as_ref()))));
            }
            (o, _) => out(o),
        })
    })
}

fn answer(login: &Login, channel: &str, arg: Option<&Value>) -> Value {
    let done = match (channel, arg.map(|a| &a["on"])) {
        ("login:get", _) => Ok(()),
        ("login:set", Some(Value::Bool(on))) => login.set(*on),
        _ => Err("Not a call of this app.".to_owned()),
    };
    match done {
        Ok(()) => json!({ "ok": true, "value": login.on() }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}
