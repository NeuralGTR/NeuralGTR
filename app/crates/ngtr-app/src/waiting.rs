//! The line while a reply hasn't started (`WaitLine` in web/src/components/chat/message-bubble.tsx): three dots, and after
//! a few seconds what is going on. What is said and when comes from the host (`web/src/lib/chat/wait-status.ts`); the
//! window only follows its clock. Chats and Code show the same line.

use everglass::*;
use ngtr_chat::WaitStep;

use crate::style;
use crate::words::Words;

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
                .child(small(title, 14.0, 20.0))
                .maybe(detail.map(|d| small(d, 12.0, 16.0)))
        }))
}
