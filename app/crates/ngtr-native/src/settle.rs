//! A Mac app that was opened from its disk image or from Downloads offers once to move to Applications, as the Electron app does
//! (docs/product/desktop-core.md#moving-to-applications).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use everglass::Proxy;
use ngtr_app::words::Words;
use ngtr_app::{Connect, Msg, Out};
use ngtr_protocol::{Answer, Ask, MessageDialog, MessageKind};
use ngtr_update::{Restart, Settle, Settled};

use crate::OURS;

/// The number of its question, which no question of the host's or of the updates' has.
const MOVE: u64 = OURS - 3;
/// The Electron app's file for the same answer.
const STAYS: &str = "stay-outside-applications";

#[derive(Clone)]
pub struct Offer {
    settle: Settle,
    words: Arc<Words>,
    answered: PathBuf,
    /// The copy in Applications, to be opened once this one has ended.
    moved: Arc<Mutex<Option<Restart>>>,
}

impl Offer {
    /// None where nothing is to be asked, or once the user said no.
    pub fn new(settle: Option<Settle>, data: &Path, language: &str) -> Option<Self> {
        let answered = data.join(STAYS);
        let settle = settle.filter(|_| !answered.exists())?;
        Some(Self {
            settle,
            words: Arc::new(Words::new(language)),
            answered,
            moved: Arc::default(),
        })
    }

    pub fn take_moved(&self) -> Option<Restart> {
        self.moved.lock().unwrap_or_else(PoisonError::into_inner).take()
    }

    fn say(&self, key: &str) -> String {
        self.words.say(key, &[])
    }

    fn question(&self) -> Ask {
        let mut detail = self.say("desktop.install.moveDetail");
        if self.settle.earlier {
            detail = format!("{detail}\n\n{}", self.say("desktop.install.moveKeepsEarlier"));
        }
        Ask::Message(MessageDialog {
            kind: MessageKind::Question,
            title: String::new(),
            message: self.say("desktop.install.moveTitle"),
            detail,
            buttons: vec![self.say("desktop.install.move"), self.say("desktop.install.notNow")],
            default: 0,
            cancel: Some(1),
            checkbox: None,
        })
    }

    fn failed(&self, detail: String) -> Ask {
        Ask::Message(MessageDialog {
            kind: MessageKind::Error,
            title: String::new(),
            message: self.say("desktop.install.moveFailed"),
            detail,
            buttons: vec![self.say("desktop.handover.close")],
            default: 0,
            cancel: Some(0),
            checkbox: None,
        })
    }

    /// The window's connection, with this question asked and its answer taken out.
    pub fn connect(self, inner: Connect) -> Connect {
        Box::new(move |to| {
            to.send(Msg::Asked(MOVE, self.question()));
            let out = inner(to.clone());
            Box::new(move |o| match o {
                Out::Answer(MOVE, answer) => self.clone().answered(&answer, to.clone()),
                o => out(o),
            })
        })
    }

    fn answered(self, answer: &Answer, to: Proxy<Msg>) {
        if !matches!(answer, Answer::Message { button: Some(0), .. }) {
            if let Err(e) = fs::write(&self.answered, "") {
                eprintln!("{}: {e}", self.answered.display());
            }
            return;
        }
        // Some hundred megabytes are copied and checked: not on the window's thread.
        std::thread::spawn(move || {
            let next = match self.settle.now() {
                Ok(Settled::Moved(again)) => {
                    *self.moved.lock().unwrap_or_else(PoisonError::into_inner) = Some(again);
                    Ask::Quit { restart: true }
                }
                Ok(Settled::Open) => self.failed(self.say("desktop.install.moveOpen")),
                Err(e) => self.failed(e.to_string()),
            };
            to.send(Msg::Asked(OURS, next));
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_asks_in_every_language_until_the_answer_was_no() {
        let dir = tempfile::tempdir().unwrap();
        let settle = || Settle::into(Path::new("/Volumes/NeuralGTR/NeuralGTR.app"), dir.path());
        for locale in Words::locales() {
            let offer = Offer::new(settle(), dir.path(), locale).unwrap();
            for ask in [offer.question(), offer.failed(offer.say("desktop.install.moveOpen"))] {
                let Ask::Message(m) = ask else { panic!("a message") };
                for text in [&m.message, &m.detail].into_iter().chain(&m.buttons) {
                    assert!(
                        !text.is_empty() && !text.contains("desktop.install") && !text.contains("desktop.handover"),
                        "{locale}: {text}"
                    );
                }
            }
        }
        fs::write(dir.path().join(STAYS), "").unwrap();
        assert!(Offer::new(settle(), dir.path(), "en").is_none());
    }
}
