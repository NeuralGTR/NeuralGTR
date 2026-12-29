//! Tells the user of an update, in the window's own dialog and the web app's words (`desktop.updates`), and Settings, About how
//! the updates are.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use everglass::Proxy;
use ngtr_app::about_settings::{Brought, CHECK, Newer, RESTART, UPDATES, Update, UpdateStatus};
use ngtr_app::words::Words;
use ngtr_app::{Connect, Msg, Out};
use ngtr_package::{Brings, VERSION};
use ngtr_protocol::{Answer, Ask, MessageDialog, MessageKind};
use ngtr_update::{By, State, Updates};
use serde_json::json;
use tokio::sync::watch;

use crate::{OURS, ToWindow};

/// The numbers of its two questions, which no question of the host's has.
const READY: u64 = OURS - 1;
const ELSEWHERE: u64 = OURS - 2;

#[derive(Clone)]
pub struct Notice {
    words: Arc<Words>,
    /// The user pressed "Restart Now".
    restart: Arc<AtomicBool>,
    /// The page of the release that has to be installed by hand.
    page: Arc<Mutex<Option<String>>>,
    /// What brings this copy its new versions, if something does. Then the user has nothing to do, and only About says that one is out.
    brings: Option<Brings>,
    /// What About was told last.
    about: Arc<Mutex<Update>>,
}

/// The state as About shows it; `before` knows when the server last answered.
fn about(state: &State, brings: Option<Brings>, before: &Update, now: i64) -> Update {
    let newer = |version: &String, page: Option<&String>| {
        let brought = brings.filter(|_| page.is_some()).map(|b| match b {
            Brings::Store => Brought::Store,
            Brings::Repository => Brought::Repository,
        });
        Some(Newer {
            version: version.clone(),
            url: page.filter(|_| brought.is_none()).cloned(),
            brought,
        })
    };
    let (status, error, answered, newer) = match state {
        State::Off => (UpdateStatus::Off, None, false, None),
        State::Idle { checked } => (UpdateStatus::Idle, None, *checked, None),
        State::Checking { .. } => (UpdateStatus::Checking, None, false, None),
        State::Downloading { version, .. } => (UpdateStatus::Downloading, None, true, newer(version, None)),
        State::Ready { version } => (UpdateStatus::Ready, None, false, newer(version, None)),
        State::Available { version, page } => (UpdateStatus::Idle, None, true, newer(version, Some(page))),
        State::Failed { why, .. } => (UpdateStatus::Error, Some(why.clone()), false, None),
    };
    Update {
        version: VERSION.to_owned(),
        status,
        error,
        checked_at: if answered { Some(now) } else { before.checked_at },
        newer,
    }
}

fn told(update: &Update) -> Msg {
    Msg::Notice(UPDATES.to_owned(), json!(update))
}

impl Notice {
    pub fn new(language: &str, brings: Option<Brings>) -> Self {
        Self {
            words: Arc::new(Words::new(language)),
            restart: Arc::default(),
            page: Arc::default(),
            brings,
            about: Arc::new(Mutex::new(Update {
                version: VERSION.to_owned(),
                status: UpdateStatus::Off,
                error: None,
                checked_at: None,
                newer: None,
            })),
        }
    }

    /// Whether the app is to be started again once the update is installed.
    pub fn wants_restart(&self) -> bool {
        self.restart.load(Ordering::Relaxed)
    }

    fn say(&self, key: &str, name: &str) -> String {
        self.words.say(
            &format!("desktop.updates.{key}"),
            &[("name", name.into()), ("version", VERSION.into())],
        )
    }

    fn dialog(&self, message: &str, detail: &str, button: &str, name: &str) -> Ask {
        Ask::Message(MessageDialog {
            kind: MessageKind::Info,
            title: String::new(),
            message: self.say(message, name),
            detail: self.say(detail, name),
            buttons: vec![self.say(button, name), self.say("later", name)],
            // Enter never ends a running task.
            default: 1,
            cancel: Some(1),
            checkbox: None,
        })
    }

    fn tell_about(&self, state: &State, to: &ToWindow) {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
        let mut last = self.about.lock().unwrap_or_else(PoisonError::into_inner);
        *last = about(state, self.brings, &last, now);
        if let Some(to) = to.get() {
            to.send(told(&last));
        }
    }

    /// Tells About of every change, and the user of each new version once.
    pub async fn follow(self, mut states: watch::Receiver<State>, to: ToWindow) {
        let mut told = HashSet::new();
        let first = states.borrow_and_update().clone();
        self.tell_about(&first, &to);
        while states.changed().await.is_ok() {
            let state = states.borrow_and_update().clone();
            self.tell_about(&state, &to);
            let (id, version) = match state {
                State::Ready { version } => (READY, version),
                State::Available { version, page } if self.brings.is_none() => {
                    *self.page.lock().unwrap_or_else(PoisonError::into_inner) = Some(page);
                    (ELSEWHERE, version)
                }
                _ => continue,
            };
            if !told.insert(version.clone()) {
                continue;
            }
            let name = format!("{} {version}", ngtr_package::NAME);
            let ask = match id {
                READY => self.dialog("ready", "restartDetail", "restartNow", &name),
                _ => self.dialog("available", "availableDetail", "download", &name),
            };
            if let Some(to) = to.get() {
                to.send(Msg::Asked(id, ask));
            }
        }
    }

    /// The window's connection, with its way back kept in `keep`, and what is for the updates taken out of it.
    pub fn connect(&self, inner: Connect, keep: ToWindow, updates: Updates) -> Connect {
        let own = self.clone();
        Box::new(move |to| {
            let _ = keep.set(to.clone());
            to.send(told(&own.about.lock().unwrap_or_else(PoisonError::into_inner)));
            let out = inner(to.clone());
            Box::new(move |o| match o {
                Out::Answer(id @ (READY | ELSEWHERE), answer) => own.answered(id, &answer, &to),
                Out::Answer(OURS, _) => {}
                Out::Call(_, CHECK, _) => updates.check(By::User),
                Out::Call(_, RESTART, _) => own.restart_now(&to),
                o => out(o),
            })
        })
    }

    fn restart_now(&self, to: &Proxy<Msg>) {
        self.restart.store(true, Ordering::Relaxed);
        to.send(Msg::Asked(OURS, Ask::Quit { restart: true }));
    }

    fn answered(&self, id: u64, answer: &Answer, to: &Proxy<Msg>) {
        if !matches!(answer, Answer::Message { button: Some(0), .. }) {
            return;
        }
        if id == READY {
            self.restart_now(to);
        } else if let Some(url) = self.page.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            to.send(Msg::Asked(OURS, Ask::OpenUrl { url }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn about_says_the_state_and_when_the_server_answered() {
        let start = Notice::new("en", None).about.lock().unwrap().clone();
        let version = || "1.2.3".to_owned();
        let after = |states: &[State]| {
            let step = |(u, now): (Update, i64), s: &State| (about(s, None, &u, now), now + 1);
            states.iter().fold((start.clone(), 1), step).0
        };
        let checking = State::Checking { by: By::User };
        assert_eq!(after(&[State::Idle { checked: false }]).checked_at, None);
        let found_nothing = after(&[checking.clone(), State::Idle { checked: true }]);
        assert_eq!((found_nothing.status, found_nothing.checked_at), (UpdateStatus::Idle, Some(2)));
        let failed = State::Failed {
            by: By::User,
            why: "off".into(),
        };
        let failed = after(&[State::Idle { checked: true }, checking, failed]);
        assert_eq!((failed.error.as_deref(), failed.checked_at), (Some("off"), Some(1)));
        let by_hand = State::Available {
            version: version(),
            page: "https://example.test".into(),
        };
        let url = |u: Update| u.newer.and_then(|n| n.url);
        assert_eq!(url(after(std::slice::from_ref(&by_hand))).as_deref(), Some("https://example.test"));
        // Brought by the system: there is nothing to download.
        let brought = about(&by_hand, Some(Brings::Repository), &start, 1).newer.unwrap();
        assert_eq!((brought.url, brought.brought), (None, Some(Brought::Repository)));
        // Installed by itself: there is no page to open.
        assert_eq!(url(after(&[State::Ready { version: version() }])), None);
    }

    #[test]
    fn it_has_words_in_every_language() {
        for locale in Words::locales() {
            let n = Notice::new(locale, None);
            for (message, detail, button) in [
                ("ready", "restartDetail", "restartNow"),
                ("available", "availableDetail", "download"),
            ] {
                let Ask::Message(m) = n.dialog(message, detail, button, "X 1.2.3") else {
                    panic!("a message")
                };
                assert!(m.message.contains("X 1.2.3"), "{locale}: {}", m.message);
                for text in [&m.message, &m.detail, &m.buttons[0], &m.buttons[1]] {
                    assert!(!text.contains('{') && !text.is_empty(), "{locale}: {text}");
                }
                assert!(!m.buttons[0].contains(button), "{locale} has no word for {button}");
            }
        }
    }
}
