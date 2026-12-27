//! The engine's coming, as one union and one pure transition (web/AGENTS.md#lifecycles-are-state-machines).

/// Why a download waits by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wait {
    Battery,
    Metered,
}

/// Why there is no engine, in what the user can do about it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// The server can't be reached, or stopped answering.
    Offline,
    /// The server has no such file.
    Missing,
    /// It isn't the file that this app was built for. It is deleted.
    Changed,
    /// The one in the app's own package isn't what the app was built with. Only installing it again helps.
    Damaged,
    /// So many bytes have to be free.
    Full(u64),
    /// Another user can write where the engine belongs.
    NotOurs,
    Disk,
    /// The user stopped it. What came is kept.
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum State {
    /// Nobody has asked for it.
    #[default]
    Idle,
    /// Looks at what is there.
    Checking,
    Downloading {
        got: u64,
        of: u64,
    },
    /// What came is kept.
    Waiting {
        why: Wait,
        got: u64,
        of: u64,
    },
    Unpacking,
    Ready,
    Failed(Why),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    Asked,
    Got {
        got: u64,
        of: u64,
    },
    Waits(Wait),
    /// Everything is here and is what it should be.
    Whole,
    Done,
    Failed(Why),
}

impl State {
    /// Whether it is on its way.
    pub fn runs(&self) -> bool {
        !matches!(self, State::Idle | State::Ready | State::Failed(_))
    }

    /// What doesn't fit where it is changes nothing.
    #[must_use]
    pub fn after(self, event: Event) -> Self {
        match (self, event) {
            (s, Event::Asked) if !s.runs() => State::Checking,
            (State::Checking | State::Downloading { .. } | State::Waiting { .. }, Event::Got { got, of }) => State::Downloading { got, of },
            (State::Downloading { got, of }, Event::Waits(why)) => State::Waiting { why, got, of },
            (State::Waiting { got, of, .. }, Event::Waits(why)) => State::Waiting { why, got, of },
            (State::Checking | State::Downloading { .. }, Event::Whole) => State::Unpacking,
            (State::Checking | State::Unpacking, Event::Done) => State::Ready,
            (s, Event::Failed(why)) if s.runs() => State::Failed(why),
            (s, _) => s,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_goes_from_asked_for_to_ready_and_nothing_skips_the_check() {
        let down = |got| State::Downloading { got, of: 9 };
        let got = |got| Event::Got { got, of: 9 };
        let waits = State::Waiting {
            why: Wait::Battery,
            got: 4,
            of: 9,
        };
        for (from, event, to) in [
            (State::Idle, Event::Asked, State::Checking),
            (State::Checking, Event::Done, State::Ready),
            (State::Checking, got(0), down(0)),
            (down(4), Event::Waits(Wait::Battery), waits),
            (waits, got(4), down(4)),
            (down(9), Event::Whole, State::Unpacking),
            (State::Unpacking, Event::Done, State::Ready),
            (down(9), Event::Done, down(9)),
            (State::Idle, got(1), State::Idle),
            (down(1), Event::Asked, down(1)),
            (down(1), Event::Failed(Why::Cancelled), State::Failed(Why::Cancelled)),
            (State::Ready, Event::Failed(Why::Cancelled), State::Ready),
            (down(1), Event::Failed(Why::Offline), State::Failed(Why::Offline)),
            (State::Idle, Event::Failed(Why::Offline), State::Idle),
            (State::Failed(Why::Offline), Event::Asked, State::Checking),
            (State::Ready, Event::Asked, State::Checking),
        ] {
            assert_eq!(from.after(event), to, "{from:?} on {event:?}");
        }
    }
}
