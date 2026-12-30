//! Offers what lets the browser engine of a Flatpak run, or of an AppImage or archive on Ubuntu, and is Settings' switch for it. `ngtr-system` does it,
//! with the system's own password question (docs/product/desktop-core.md#the-engines-sandbox-in-each-linux-package).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use everglass::Proxy;
use ngtr_app::words::Words;
use ngtr_app::{Connect, Msg, Out};
use ngtr_package::Install;
use ngtr_protocol::{Answer, Ask, MessageKind};
use ngtr_system::Locked;
use ngtr_update::Restart;

use crate::switches::Switch;
use crate::{OURS, message};

const SET_UP: u64 = OURS - 4;
const READY: u64 = OURS - 5;
/// Kept in the data folder once the user said no. The switch stays.
const DECLINED: &str = "browser-not-set-up";

#[derive(Clone)]
pub struct Offer {
    locked: Locked,
    words: Arc<Words>,
    declined: PathBuf,
    install: Install,
    /// The app is to be started again, to use it.
    again: Arc<Mutex<Option<Restart>>>,
}

impl Switch for Locked {
    fn on(&self) -> bool {
        Self::on(self)
    }

    fn set(&self, on: bool) -> Result<(), String> {
        Self::set(self, on).map(|_| ())
    }
}

impl Offer {
    pub fn new(locked: Locked, install: Install, data: &Path, language: &str) -> Self {
        Self {
            locked,
            words: Arc::new(Words::new(language)),
            declined: data.join(DECLINED),
            install,
            again: Arc::default(),
        }
    }

    pub fn take_again(&self) -> Option<Restart> {
        self.again.lock().unwrap_or_else(PoisonError::into_inner).take()
    }

    fn say(&self, key: &str) -> String {
        self.words.say(key, &[])
    }

    fn question(&self) -> Ask {
        message(
            MessageKind::Question,
            self.say("desktop.engineLock.title"),
            self.say(if self.locked.is_outside() {
                "desktop.engineLock.flatpak"
            } else {
                "desktop.engineLock.detail"
            }),
            [self.say("desktop.engineLock.setUp"), self.say("desktop.install.notNow")],
            0,
        )
    }

    /// The window's connection, with this question asked and its answers taken out.
    pub fn connect(self, inner: Connect) -> Connect {
        Box::new(move |to| {
            if !self.locked.on() && !self.declined.exists() {
                to.send(Msg::Asked(SET_UP, self.question()));
            }
            let out = inner(to.clone());
            Box::new(move |o| match o {
                Out::Answer(SET_UP, answer) if yes(&answer) => self.clone().set_up(to.clone()),
                Out::Answer(SET_UP, _) => {
                    if let Err(e) = fs::write(&self.declined, "") {
                        eprintln!("{}: {e}", self.declined.display());
                    }
                }
                Out::Answer(READY, answer) if yes(&answer) => {
                    *self.again.lock().unwrap_or_else(PoisonError::into_inner) = Some(Restart::of(&self.install));
                    to.send(Msg::Asked(OURS, Ask::Quit { restart: true }));
                }
                Out::Answer(READY, _) => {}
                o => out(o),
            })
        })
    }

    /// The password question waits for the user: not on the window's thread.
    fn set_up(self, to: Proxy<Msg>) {
        std::thread::spawn(move || {
            let (id, next) = match self.locked.set(true) {
                // Not asked again whether it is there: where there was no /opt, a Flatpak sees it only from its next start.
                Ok(true) => {
                    let buttons = [self.say("desktop.updates.restartNow"), self.say("desktop.updates.later")];
                    let (title, detail) = (self.say("desktop.engineLock.ready"), self.say("desktop.engineLock.readyDetail"));
                    // Enter never ends a running task.
                    (READY, message(MessageKind::Info, title, detail, buttons, 1))
                }
                // The password question was dismissed.
                Ok(false) => return,
                Err(why) => {
                    let title = self.say("desktop.engineLock.failed");
                    (
                        OURS,
                        message(MessageKind::Error, title, why, [self.say("localModels.setup.close")], 0),
                    )
                }
            };
            to.send(Msg::Asked(id, next));
        });
    }
}

fn yes(answer: &Answer) -> bool {
    matches!(answer, Answer::Message { button: Some(0), .. })
}
