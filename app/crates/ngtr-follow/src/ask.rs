//! Answers what the app's own host asks, in the terminal: the dialogs as numbered choices, and a no for what a terminal
//! can't do. The user decides every one, as in the app.

use std::io::{BufRead, Write};

use ngtr_client::{FromHost, Question};
use ngtr_keychain::Keychain;
use ngtr_protocol::{Answer, Ask, MessageDialog};
use ngtr_text::visible;
use tokio::sync::mpsc::UnboundedReceiver;

use crate::print::safe;

/// On a thread of its own, since the terminal and the keychain are waited for. It ends with the program.
pub fn answer_questions(mut from_host: UnboundedReceiver<FromHost>, keychain: Option<Keychain>) {
    std::thread::spawn(move || {
        while let Some(message) = from_host.blocking_recv() {
            match message {
                FromHost::Question(question) => settle(question, keychain.as_ref(), &mut std::io::stdin().lock()),
                FromHost::Notice { channel, .. } => eprintln!("({})", safe(&channel)),
            }
        }
    });
}

fn settle(question: Question, keychain: Option<&Keychain>, input: &mut impl BufRead) {
    match reply(&question.ask, keychain, input) {
        Ok(answer) => question.answer(answer),
        Err(why) => question.refuse(&why),
    }
}

fn reply(ask: &Ask, keychain: Option<&Keychain>, input: &mut impl BufRead) -> Result<Answer, String> {
    let kept = |e: ngtr_keychain::KeychainError| e.to_string();
    let none = "ngtr-follow was started without --keychain.";
    Ok(match ask {
        Ask::Message(m) => {
            eprint!("{}", shown(m));
            pressed(m, &line(input))
        }
        Ask::OpenDialog(o) => {
            let what = if o.folders { "folder" } else { "file" };
            eprintln!("\n{} Full path of the {what}, or nothing to cancel:", safe(&o.title));
            Answer::Paths {
                paths: Some(line(input)).filter(|p| !p.is_empty()).into_iter().collect(),
            }
        }
        Ask::SaveDialog { title, path, .. } => {
            eprintln!("\n{} Full path to save {} as, or nothing to cancel:", safe(title), safe(path));
            Answer::Path {
                path: Some(line(input)).filter(|p| !p.is_empty()),
            }
        }
        Ask::Notify { title, body, .. } => {
            eprintln!("[{}] {}", safe(title), safe(body));
            Answer::Clicked { clicked: false }
        }
        Ask::OpenUrl { url } => {
            eprintln!("Open in your browser: {}", safe(url));
            Answer::Done
        }
        Ask::KeychainAvailable {} => Answer::Available {
            available: keychain.is_some_and(Keychain::available),
        },
        Ask::Seal { text } => Answer::Sealed {
            sealed: keychain.ok_or(none)?.seal(&text.0).map_err(kept)?,
        },
        Ask::Unseal { sealed } => Answer::Text {
            text: ngtr_protocol::Secret(keychain.ok_or(none)?.open(sealed).map_err(kept)?),
        },
        Ask::ResolveProxy { .. } => Answer::Proxy {
            proxy: "DIRECT".to_owned(),
        },
        _ => return Err("A terminal can't do that.".to_owned()),
    })
}

/// One line; nothing when the input is over.
fn line(input: &mut impl BufRead) -> String {
    let _ = std::io::stderr().flush();
    let mut text = String::new();
    let _ = input.read_line(&mut text);
    text.trim().to_owned()
}

/// With what can't be seen written out: the user says yes to these words.
fn shown(m: &MessageDialog) -> String {
    let mut out = format!("\n{}\n", visible(&m.message));
    if !m.detail.is_empty() {
        out += &format!("{}\n", visible(&m.detail));
    }
    for (i, button) in m.buttons.iter().enumerate() {
        out += &format!("  {}  {}\n", i + 1, visible(button));
    }
    if let Some(checkbox) = &m.checkbox {
        out += &format!("Add x to tick \"{}\".\n", visible(&checkbox.label));
    }
    out + "Your choice, or nothing to cancel: "
}

/// "2" presses the second button, "2 x" with the box ticked. Anything else presses none.
fn pressed(m: &MessageDialog, line: &str) -> Answer {
    let mut words = line.split_whitespace();
    let button = words
        .next()
        .and_then(|n| n.parse::<usize>().ok())
        .and_then(|n| n.checked_sub(1))
        .filter(|n| *n < m.buttons.len());
    let ticked = match words.next() {
        None => Some(false),
        Some("x") if m.checkbox.is_some() && words.next().is_none() => Some(true),
        Some(_) => None,
    };
    match (button, ticked) {
        (Some(button), Some(checked)) => Answer::Message {
            button: Some(button),
            checked,
        },
        _ => Answer::Message {
            button: None,
            checked: false,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_clear_choice_presses_a_button() {
        let arg = |checkbox| serde_json::json!({"type": "warning", "title": "", "message": "Run?\u{1b}[2J", "detail": "npm test", "buttons": ["Run", "Don't"], "default": 1, "cancel": 1, "checkbox": checkbox});
        let read = |checkbox| Ask::read("dialog.message", arg(checkbox)).unwrap();
        let boxed = read(serde_json::json!({"label": "Always", "checked": false}));
        let press = |ask: &Ask, typed: &str| match reply(ask, None, &mut typed.as_bytes()).unwrap() {
            Answer::Message { button, checked } => (button, checked),
            other => panic!("{other:?}"),
        };
        for (typed, wanted) in [
            ("1\n", (Some(0), false)),
            ("2 x\n", (Some(1), true)),
            ("", (None, false)),
            ("\n", (None, false)),
            ("0\n", (None, false)),
            ("3\n", (None, false)),
            ("yes\n", (None, false)),
            ("1 y\n", (None, false)),
            ("1 x x\n", (None, false)),
        ] {
            assert_eq!(press(&boxed, typed), wanted, "{typed:?}");
        }
        assert_eq!(press(&read(serde_json::Value::Null), "1 x\n"), (None, false));
        let Ask::Message(m) = &boxed else { panic!() };
        assert!(shown(m).starts_with("\nRun?<U+001B>[2J\n"), "{}", shown(m));
    }
}
