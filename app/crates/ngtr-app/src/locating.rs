//! Asking the system where the user is, after they pressed a button that says what it is for: for a message that waits for it
//! and in Settings (`detectLocation` in `web/src/lib/chat/location.ts`). Only the town's name is kept; the host looks it up.

use everglass::*;
use ngtr_chat::{ChatCommand, Place};

use crate::chats::{Act, Asked, Chats};
use crate::chats_settings::{Field, Setting, Typed, ask};
use crate::desk::{Msg, Out};
use crate::words::Words;

/// What the place is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum For {
    Message,
    Setting,
}

impl For {
    fn key(self) -> &'static str {
        match self {
            For::Message => "locate for a message",
            For::Setting => "locate for the settings",
        }
    }
}

#[derive(Debug, Clone)]
enum Trouble {
    Declined,
    Failed,
    /// The host's words.
    Said(String),
}

/// One search for the place.
#[derive(Debug, Default)]
pub(crate) struct Locating {
    pub busy: bool,
    trouble: Option<Trouble>,
}

impl Locating {
    /// What went wrong, in words.
    pub fn trouble(&self, w: &Words) -> Option<String> {
        self.trouble.as_ref().map(|t| match t {
            Trouble::Declined => w.t("desktop.location.declined"),
            Trouble::Failed => w.t("errors.geo.failed"),
            Trouble::Said(words) => words.clone(),
        })
    }
}

impl Chats {
    pub(crate) fn locate(&mut self, what: For, cx: &mut Cx<Msg>) {
        *self.locating(what) = Locating { busy: true, trouble: None };
        cx.locate(what.key(), move |place| Msg::Chat(Act::Located(what, place)));
    }

    /// The card or the page it was for has gone.
    pub(crate) fn locate_no_more(&mut self, what: For, cx: &mut Cx<Msg>) {
        *self.locating(what) = Locating::default();
        cx.stop(what.key());
    }

    pub(crate) fn located(&mut self, what: For, place: Located, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        if !self.locating(what).busy {
            return;
        }
        match place {
            Located::Found { latitude, longitude } => ask(Asked::Town(what), ChatCommand::PlaceName { latitude, longitude }, out),
            Located::Refused => self.not_located(what, Trouble::Declined, cx),
            Located::Failed(_) => self.not_located(what, Trouble::Failed, cx),
        }
    }

    /// The town's name, or why the host has none.
    pub(crate) fn town(&mut self, what: For, reply: Result<serde_json::Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        if !self.locating(what).busy {
            return;
        }
        let name = match reply {
            Ok(name) => name.as_str().unwrap_or_default().to_owned(),
            Err(error) => return self.not_located(what, Trouble::Said(error), cx),
        };
        *self.locating(what) = Locating::default();
        let kept = match what {
            For::Message => Act::Placed(Some(Place::Location(name))),
            For::Setting => Act::Setting(Setting::Keep(Field::Place, Typed(name))),
        };
        self.act(kept, String::new(), out, cx);
    }

    fn not_located(&mut self, what: For, trouble: Trouble, cx: &mut Cx<Msg>) {
        *self.locating(what) = Locating {
            busy: false,
            trouble: Some(trouble),
        };
        if what == For::Message {
            self.type_place(cx);
        }
    }

    /// The card's field, for a place that is typed.
    pub(crate) fn type_place(&mut self, cx: &mut Cx<Msg>) {
        self.types_place = true;
        cx.focus("place");
    }

    fn locating(&mut self, what: For) -> &mut Locating {
        match what {
            For::Message => &mut self.locating,
            For::Setting => &mut self.setup.locating,
        }
    }
}
