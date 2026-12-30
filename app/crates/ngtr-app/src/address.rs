//! The addresses that open the app, `neuralgtr://session/…` (docs/product/desktop-core.md#links-that-open-the-app). Any web
//! page or program can make one, so an address only says what to show, of what is there: it never writes, sends, runs or
//! approves anything, and one that isn't known word for word opens the app and no more.

use everglass::Cx;
use ngtr_chat::ChatCommand;

use crate::chats::Act;
use crate::desk::{Desk, Msg};

/// Every package that installs something registers it. The Electron app never did: its `neuralgtr://app` is only inside its window.
pub const SCHEME: &str = "neuralgtr";

/// What to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Address {
    Session(String),
    Chat(String),
}

impl Address {
    /// Whether these words are an address for this app, known or not.
    pub fn ours(words: &str) -> bool {
        let scheme = words.split_once(':').map(|(s, _)| s);
        scheme.is_some_and(|s| s.eq_ignore_ascii_case(SCHEME))
    }

    pub fn read(words: &str) -> Option<Self> {
        let path = words.split_once("://").filter(|_| Self::ours(words))?.1;
        let (kind, id) = path.split_once('/')?;
        let id = id.strip_suffix('/').unwrap_or(id);
        let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
        if id.is_empty() || id.len() > 64 || !id.chars().all(plain) {
            return None;
        }
        match kind {
            "session" => Some(Self::Session(id.to_owned())),
            "chat" => Some(Self::Chat(id.to_owned())),
            _ => None,
        }
    }
}

impl Desk {
    /// Whether a question is in front. What it is about stays behind it.
    pub(crate) fn asks(&self) -> bool {
        self.question.is_some() || !self.asked.is_empty()
    }

    /// Shows it, once the host has said what there is.
    pub(crate) fn follow_address(&mut self, cx: &mut Cx<Msg>) {
        let ready = match &self.address {
            None => return,
            Some(Address::Session(_)) => self.view.loaded,
            Some(Address::Chat(_)) => self.chats.state.is_some(),
        };
        if !ready || self.asks() {
            return;
        }
        match self.address.take() {
            Some(Address::Session(id)) => {
                if let Some(id) = self.view.sessions.get_key_value(id.as_str()).map(|(id, _)| id.clone()) {
                    self.chats.code = true;
                    self.show(id, cx);
                }
            }
            Some(Address::Chat(id)) if self.chats.may_leave() && self.chats.has(&id) => {
                self.update_chats(Act::Do(ChatCommand::Open { id }), cx);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_it_knows_word_for_word_is_an_address() {
        let session = Some(Address::Session("a_B-9".to_owned()));
        assert_eq!(Address::read("neuralgtr://session/a_B-9"), session);
        assert_eq!(Address::read("NeuralGTR://session/a_B-9/"), session);
        assert_eq!(Address::read("neuralgtr://chat/c1"), Some(Address::Chat("c1".to_owned())));
        let long = format!("neuralgtr://chat/{}", "a".repeat(65));
        for bad in [
            "",
            "neuralgtr",
            "neuralgtr:session/a",
            "neuralgtr://",
            "neuralgtr://session",
            "neuralgtr://session/",
            "neuralgtr://session/a/b",
            "neuralgtr://session/a?send=1",
            "neuralgtr://session/a#b",
            "neuralgtr://chat/a b",
            "neuralgtr://chat/a\" --node",
            "neuralgtr://chat/a&prompt=x",
            "neuralgtr://me@chat/a",
            "neuralgtr://app/app",
            "neuralgtr://session/../a",
            "neuralgtr://session/%61",
            "neuralgtr://Session/a",
            "neuralgtr://run/a",
            "neuralgtr-desktop://session/a",
            "https://session/a",
            " neuralgtr://session/a",
            &long,
        ] {
            assert_eq!(Address::read(bad), None, "{bad}");
        }
        assert!(Address::ours("NEURALgtr:anything") && !Address::ours("neuralgtr-desktop://x"));
    }
}
