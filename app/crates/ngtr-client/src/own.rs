//! What a host the app started itself asks and tells the app, beside the protocol (docs/product/desktop-core.md#the-app-host).

use ngtr_protocol::{Answer, Ask, ClientMessage};
use serde_json::Value;
use tokio::sync::mpsc;

use crate::driver::json;

#[derive(Debug)]
pub enum FromHost {
    Question(Question),
    /// What the main process tells its windows: `code:terminal-output`, `local-models:changed` and the like.
    Notice {
        channel: String,
        data: Value,
    },
}

/// A question waiting for its answer, however long that takes. Dropped without one, it refuses itself, and the host takes
/// that as a no.
#[derive(Debug)]
pub struct Question {
    pub ask: Ask,
    id: u64,
    /// Weak: a question left open must not keep a closing connection open. None once it is answered.
    link: Option<mpsc::WeakUnboundedSender<String>>,
}

impl Question {
    pub(crate) fn new(id: u64, ask: Ask, link: &mpsc::UnboundedSender<String>) -> Question {
        Question {
            ask,
            id,
            link: Some(link.downgrade()),
        }
    }

    pub fn answer(mut self, answer: Answer) {
        self.say(ClientMessage::Answer {
            id: self.id,
            ok: true,
            value: Some(answer),
            error: None,
        });
    }

    /// `why` is shown to the user, or to the agent, where the question came from something they did.
    pub fn refuse(mut self, why: &str) {
        self.say(refusal(self.id, why));
    }

    fn say(&mut self, message: ClientMessage) {
        // The host it is for may be gone; the next one asks again.
        if let Some(link) = self.link.take().and_then(|l| l.upgrade()) {
            let _ = link.send(json(&message));
        }
    }
}

impl Drop for Question {
    fn drop(&mut self) {
        self.say(refusal(self.id, "The app didn't answer."));
    }
}

pub(crate) fn refusal(id: u64, why: &str) -> ClientMessage {
    ClientMessage::Answer {
        id,
        ok: false,
        value: None,
        error: Some(why.to_owned()),
    }
}
