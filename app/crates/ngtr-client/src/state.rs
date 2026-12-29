//! The connection's lifecycle as one union and one pure transition (web/AGENTS.md#lifecycles-are-state-machines).

use std::time::Duration;

use crate::LinkError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// Reaching the host (starting it, for a host process) or catching up. `attempt`: tries in a row so far.
    Connecting {
        attempt: u32,
    },
    /// The view is current and commands go through.
    Live {
        attempt: u32,
    },
    /// No connection; tried again after `wait`. The view stays as it was.
    Lost {
        error: LinkError,
        attempt: u32,
        wait: Duration,
    },
    /// Not tried again until `Client::retry`.
    Failed {
        error: LinkError,
    },
    Closed,
}

impl State {
    pub fn is_live(&self) -> bool {
        matches!(self, State::Live { .. })
    }

    /// Why there is no connection now.
    pub fn error(&self) -> Option<&LinkError> {
        match self {
            State::Lost { error, .. } | State::Failed { error } => Some(error),
            _ => None,
        }
    }
}

/// How a lost connection is tried again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Retry {
    /// The first wait; each later one is twice as long, up to `longest`.
    pub first: Duration,
    pub longest: Duration,
    /// Tries in a row before it counts as failed; none to go on for ever.
    pub limit: Option<u32>,
    /// A connection that was live for this long starts the count again.
    pub steady: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    CaughtUp,
    /// `live_for`: how long it had been live, if it got there.
    Ended {
        error: LinkError,
        live_for: Option<Duration>,
    },
    WaitOver,
    /// The user asked to try now.
    Retry,
    Close,
}

/// The state after `event`; one that doesn't apply leaves it as it is.
pub fn transition(state: State, event: Event, retry: &Retry) -> State {
    match (state, event) {
        (_, Event::Close) => State::Closed,
        (State::Connecting { attempt }, Event::CaughtUp) => State::Live { attempt },
        (State::Connecting { attempt } | State::Live { attempt }, Event::Ended { error, live_for }) => {
            let attempt = if live_for.is_some_and(|t| t >= retry.steady) {
                1
            } else {
                attempt + 1
            };
            if error.is_final() || retry.limit.is_some_and(|most| attempt > most) {
                return State::Failed { error };
            }
            let wait = retry.first.saturating_mul(1 << (attempt - 1).min(16)).min(retry.longest);
            State::Lost { error, attempt, wait }
        }
        (State::Lost { attempt, .. }, Event::WaitOver) => State::Connecting { attempt },
        (State::Lost { .. } | State::Failed { .. }, Event::Retry) => State::Connecting { attempt: 0 },
        (state, _) => state,
    }
}
