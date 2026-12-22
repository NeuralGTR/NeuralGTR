//! Tells the user of an update, in the window's own dialog and the web app's words (`desktop.updates`).

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use everglass::Proxy;
use ngtr_app::words::Words;
use ngtr_app::{Connect, Msg, Out};
use ngtr_package::VERSION;
use ngtr_protocol::{Answer, Ask, MessageDialog, MessageKind};
use ngtr_update::State;
use serde_json::Value;
use tokio::sync::watch;

use crate::{OURS, ToWindow};

/// The numbers of its two questions, which no question of the host's has.
const READY: u64 = OURS - 1;
const ELSEWHERE: u64 = OURS - 2;

macro_rules! catalogs {
    ($($locale:literal),*) => {
        [$(($locale, include_str!(concat!("../../../../web/src/messages/", $locale, "/desktop.json")))),*]
    };
}

#[derive(Clone)]
pub struct Notice {
    words: Arc<Value>,
    /// The user pressed "Restart Now".
    restart: Arc<AtomicBool>,
    /// The page of the release that has to be installed by hand.
    page: Arc<Mutex<Option<String>>>,
}

impl Notice {
    pub fn new(language: &str) -> Self {
        let locale = Words::pick(language);
        let text = catalogs!("en", "de", "fr", "es", "pt-BR", "ja", "zh-Hans")
            .into_iter()
            .find(|c| c.0 == locale);
        let all: Value = text.and_then(|(_, t)| serde_json::from_str(t).ok()).unwrap_or_default();
        Self {
            words: Arc::new(all["updates"].clone()),
            restart: Arc::default(),
            page: Arc::default(),
        }
    }

    /// Whether the app is to be started again once the update is installed.
    pub fn wants_restart(&self) -> bool {
        self.restart.load(Ordering::Relaxed)
    }

    fn say(&self, key: &str, name: &str) -> String {
        let text = self.words[key].as_str().unwrap_or(key);
        text.replace("{name}", name).replace("{version}", VERSION).replace("''", "'")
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

    /// Tells of each new version once.
    pub async fn follow(self, mut states: watch::Receiver<State>, to: ToWindow) {
        let mut told = HashSet::new();
        while states.changed().await.is_ok() {
            let state = states.borrow_and_update().clone();
            let (id, version) = match state {
                State::Ready { version } => (READY, version),
                State::Available { version, page } => {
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

    /// The window's connection, with its way back kept in `keep`, and the answers to this notice taken out of it.
    pub fn connect(&self, inner: Connect, keep: ToWindow) -> Connect {
        let own = self.clone();
        Box::new(move |to| {
            let _ = keep.set(to.clone());
            let out = inner(to.clone());
            Box::new(move |o| match o {
                Out::Answer(id @ (READY | ELSEWHERE), answer) => own.answered(id, &answer, &to),
                Out::Answer(OURS, _) => {}
                o => out(o),
            })
        })
    }

    fn answered(&self, id: u64, answer: &Answer, to: &Proxy<Msg>) {
        if !matches!(answer, Answer::Message { button: Some(0), .. }) {
            return;
        }
        if id == READY {
            self.restart.store(true, Ordering::Relaxed);
            to.send(Msg::Asked(OURS, Ask::Quit { restart: true }));
        } else if let Some(url) = self.page.lock().unwrap_or_else(PoisonError::into_inner).clone() {
            to.send(Msg::Asked(OURS, Ask::OpenUrl { url }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_has_words_in_every_language() {
        for locale in Words::locales() {
            let n = Notice::new(locale);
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
                assert!(m.buttons[0] != button, "{locale} has no word for {button}");
            }
        }
    }
}
