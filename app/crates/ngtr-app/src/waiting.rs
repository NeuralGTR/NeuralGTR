//! The line while a reply hasn't started (`WaitLine` in web/src/components/chat/message-bubble.tsx): three dots, and after
//! a few seconds what is going on. What is said and when comes from the host (`web/src/lib/chat/wait-status.ts`); the
//! window only follows its clock. Chats and Code show the same line.

use everglass::*;
use ngtr_chat::{COMMAND, ChatCommand, Reading, WaitStep};
use ngtr_protocol::Item as Said;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::style;
use crate::words::Words;

/// The timer of the open session's [`Waiting`].
const CODE: &str = "waiting for a session's reply";
/// How long a model on this computer stays loaded after an answer (`LOCAL_WARM_MS`).
const WARM: i64 = 5 * 60_000 - 10_000;

/// The clock of one reply that hasn't started. Nothing waits by default.
#[derive(Default)]
pub(crate) struct Waiting {
    key: Option<String>,
    since: f64,
    steps: Vec<WaitStep>,
    at: Option<usize>,
}

impl Waiting {
    /// What waits now, none when nothing does. The clock starts with a new `key` and goes on when only the steps change.
    /// `again` comes back when the next step begins, to [`tick`](Self::tick); `timer` is its name, one for each `Waiting`.
    pub fn follow<M: Send + 'static>(&mut self, now: Option<(&str, &[WaitStep])>, timer: &str, cx: &mut Cx<M>, again: M) {
        let Some((key, steps)) = now else {
            if self.key.is_some() {
                *self = Self::default();
                cx.stop(timer);
            }
            return;
        };
        if self.key.as_deref() == Some(key) && self.steps == steps {
            return;
        }
        if self.key.as_deref() != Some(key) {
            self.key = Some(key.to_owned());
            self.since = cx.now();
        }
        self.steps = steps.to_vec();
        self.tick(timer, cx, again);
    }

    pub fn tick<M: Send + 'static>(&mut self, timer: &str, cx: &mut Cx<M>, again: M) {
        // A timer may come a hair early.
        let waited = (cx.now() - self.since) * 1000.0 + 1.0;
        self.at = self.steps.iter().rposition(|s| waited >= f64::from(s.after));
        match self.steps.iter().find(|s| waited < f64::from(s.after)) {
            Some(next) => cx.after_quiet(timer, (f64::from(next.after) - waited + 1.0) / 1000.0, again),
            None => cx.stop(timer),
        }
    }

    /// What is said now; none while the dots are enough.
    pub fn step(&self) -> Option<&WaitStep> {
        self.at.and_then(|i| self.steps.get(i))
    }
}

/// The line. `retry` is what is said while it waits to try again, instead of the step.
pub(crate) fn line<M: 'static>(t: &Theme, w: &Words, step: Option<&WaitStep>, retry: Option<&str>) -> El<M> {
    let said = retry.map(|r| (r, None)).or(step.map(|s| (&*s.title, s.detail.as_deref())));
    let dot = |i: u8| {
        row()
            .fixed()
            .size(7.0, 7.0)
            .radius(3.5)
            .fill(t.muted)
            .pulse(1.2, f64::from(i) * 0.15)
    };
    let small = |words: &str, size: f32, line: f32| text(words.to_owned()).font_size(size).line_height(line / size).color(t.muted);
    row()
        .min_h(28.0)
        .gap(12.0)
        .role(Role::Status)
        .label(said.map_or_else(|| w.t("chat.messageBubble.writing"), |s| s.0.to_owned()))
        .child(row().fixed().gap(6.0).children((0..3).map(dot)))
        .maybe(said.map(|(title, detail)| {
            // Each thing said comes up anew.
            style::rise(col().grow().key(title.to_owned()))
                .child(style::shimmer(t, small(title, 14.0, 20.0)))
                .maybe(detail.map(|d| small(d, 12.0, 16.0)))
        }))
}

/// The reply of the open session that hasn't started. The host is asked what is said of it (`wait.steps`).
#[derive(Default)]
pub(crate) struct CodeWait {
    clock: Waiting,
    asked: Option<(String, ChatCommand)>,
    /// Counts the questions: an answer to an older one says nothing any more.
    asks: u32,
}

impl CodeWait {
    pub fn step(&self) -> Option<&WaitStep> {
        self.clock.step()
    }
}

impl Desk {
    /// Which reply waits, and what is known of it.
    fn waits(&self) -> Option<(String, ChatCommand)> {
        let session = self.session().filter(|_| self.running())?;
        let Said::Assistant(a) = &**session.items.last()? else {
            return None;
        };
        if !a.is_streaming() || !a.text.is_empty() || a.drafting.is_some() || a.reasoning.as_ref().is_some_and(|r| !r.is_empty()) {
            return None;
        }
        let provider = self.model().and_then(|m| m.place()).map(str::to_owned);
        // The session's last answer says whether a model here was in use a moment ago; it keeps its own record.
        let answered = session.items.iter().rev().find_map(|i| match &**i {
            Said::Assistant(a) if !a.is_streaming() => Some(a.at),
            _ => None,
        });
        let here = provider.as_deref().is_some_and(crate::foot::is_here);
        let ask = ChatCommand::WaitSteps {
            provider,
            warm: here && answered.is_some_and(|then| a.at - then < WARM),
            files: false,
            reading: a.reading.map(|r| Reading {
                done: r.done,
                total: r.total,
            }),
        };
        Some((format!("{} {}", session.id, a.id), ask))
    }

    /// After anything that may have changed: starts, goes on with or ends the wait.
    pub(crate) fn follow_wait(&mut self, cx: &mut Cx<Msg>) {
        // Its host answers once the chats are there. A session's own window has none, and the main one's host is up.
        let now = self.waits().filter(|_| self.beside_main || self.chats.state.is_some());
        if now == self.waiting.asked {
            return;
        }
        let same = |(key, _): &(String, ChatCommand)| self.waiting.asked.as_ref().is_some_and(|(k, _)| k == key);
        match &now {
            None => self.waiting.clock.follow(None, CODE, cx, Msg::Waited),
            Some(it) => {
                if !same(it) {
                    self.waiting.clock.follow(Some((&it.0, &[])), CODE, cx, Msg::Waited);
                }
                self.waiting.asks += 1;
                self.out(Out::Call(Tag::Waits(self.waiting.asks), COMMAND, Some(json!(it.1))));
            }
        }
        self.waiting.asked = now;
    }

    pub(crate) fn wait_answered(&mut self, ask: u32, steps: Value, cx: &mut Cx<Msg>) {
        if let (Some((key, _)), Ok(steps)) = (&self.waiting.asked, serde_json::from_value::<Vec<WaitStep>>(steps))
            && ask == self.waiting.asks
        {
            self.waiting.clock.follow(Some((key, &steps)), CODE, cx, Msg::Waited);
        }
    }

    pub(crate) fn waited(&mut self, cx: &mut Cx<Msg>) {
        self.waiting.clock.tick(CODE, cx, Msg::Waited);
    }
}
