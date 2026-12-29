//! The update's lifecycle: one union and one pure transition (web/AGENTS.md#lifecycles-are-state-machines).

/// Who started a check. One the user asked for skips the staged rollout, and its outcome is shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum By {
    App,
    User,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// A build without a feed or a key.
    Off,
    /// `checked`: the last check found nothing to do.
    Idle {
        checked: bool,
    },
    Checking {
        by: By,
    },
    Downloading {
        by: By,
        version: String,
    },
    /// Verified, and put in place when the app ends for it.
    Ready {
        version: String,
    },
    /// There is a new version, which this copy can't install itself.
    Available {
        version: String,
        page: String,
    },
    Failed {
        by: By,
        why: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Check(By),
    Nothing,
    Found { version: String },
    Downloaded,
    Elsewhere { version: String, page: String },
    Failed(String),
}

impl State {
    pub fn can_check(&self) -> bool {
        matches!(self, State::Idle { .. } | State::Available { .. } | State::Failed { .. })
    }

    /// What doesn't fit where it is changes nothing.
    #[must_use]
    pub fn after(self, event: Event) -> Self {
        match (self, event) {
            (s, Event::Check(by)) if s.can_check() => State::Checking { by },
            (State::Checking { .. }, Event::Nothing) => State::Idle { checked: true },
            (State::Checking { by }, Event::Found { version }) => State::Downloading { by, version },
            (State::Checking { .. }, Event::Elsewhere { version, page }) => State::Available { version, page },
            (State::Downloading { version, .. }, Event::Downloaded) => State::Ready { version },
            (State::Checking { by } | State::Downloading { by, .. }, Event::Failed(why)) => State::Failed { by, why },
            (s, _) => s,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_check_runs_to_ready_and_nothing_starts_it_twice() {
        let v = || "1.2.0".to_owned();
        let checking = State::Checking { by: By::User };
        let downloading = State::Downloading {
            by: By::User,
            version: v(),
        };
        let ready = State::Ready { version: v() };
        let available = State::Available {
            version: v(),
            page: "p".into(),
        };
        let cases = [
            (State::Off, Event::Check(By::User), State::Off),
            (State::Idle { checked: false }, Event::Check(By::User), checking.clone()),
            (checking.clone(), Event::Check(By::App), checking.clone()),
            (checking.clone(), Event::Nothing, State::Idle { checked: true }),
            (checking.clone(), Event::Found { version: v() }, downloading.clone()),
            // Nothing is ready that wasn't downloaded and verified.
            (checking.clone(), Event::Downloaded, checking.clone()),
            (
                checking.clone(),
                Event::Elsewhere {
                    version: v(),
                    page: "p".into(),
                },
                available.clone(),
            ),
            (downloading.clone(), Event::Downloaded, ready.clone()),
            (
                downloading,
                Event::Failed("x".into()),
                State::Failed {
                    by: By::User,
                    why: "x".into(),
                },
            ),
            (
                State::Failed {
                    by: By::App,
                    why: "x".into(),
                },
                Event::Check(By::User),
                checking.clone(),
            ),
            (available, Event::Check(By::User), checking),
            (ready.clone(), Event::Check(By::User), ready.clone()),
            (ready.clone(), Event::Failed("x".into()), ready),
        ];
        for (from, event, to) in cases {
            assert_eq!(from.clone().after(event.clone()), to, "{from:?} on {event:?}");
        }
    }
}
