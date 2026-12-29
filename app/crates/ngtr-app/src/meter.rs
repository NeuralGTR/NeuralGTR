//! The ring in the message field that shows how full the model's window is, and its card (`components/chat/context-meter.tsx`),
//! for the chats and for Code.

use std::rc::Rc;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_chat::Meter;

use crate::chats_view::{say, tiny};
use crate::desk::{Desk, Msg};
use crate::style::{self, hover};
use crate::words::Words;

/// The longest reply a Code session's model may write (`meter` in session-view.tsx).
const LONGEST: usize = 8192;

impl Desk {
    /// The open session's figures; what is being typed counts too.
    pub(crate) fn session_meter(&self, t: &Theme, narrow: bool) -> Option<El<Msg>> {
        let w = &self.words;
        let stats = self.session_stats();
        let model = self.model();
        // As the web app counts: four of JavaScript's characters are about a token.
        let draft = (self.draft().encode_utf16().count() + 2) / 4;
        let row = |key: &str, value: String| (w.t(&format!("chat.contextMeter.rows.{key}")), value);
        let tokens = |n: usize, about: &str| w.say("chat.contextMeter.rows.tokens", &[("count", n.into()), ("about", about.into())]);
        let place = model.and_then(|m| m.place());
        let mut rows = vec![
            row("model", model.map_or_else(|| w.t("code.codeWorkspace.noModel"), |m| m.id.clone())),
            row("runsOn", place.map_or_else(|| w.t("code.codeWorkspace.ourServers"), str::to_owned)),
            row("messages", w.number(i64::try_from(stats.turns).unwrap_or(i64::MAX))),
            row("longestReply", tokens(LONGEST, "false")),
        ];
        if draft > 0 {
            rows.push(row("draft", tokens(draft, "true")));
        }
        let mut m = Meter {
            context_length: model.map(|m| m.context).filter(|n| *n > 0),
            rows,
            ..Meter::default()
        };
        m.context.used = (stats.tokens() + draft) as f64;
        meter(t, w, Arc::new(m), narrow)
    }
}

/// How full the model's context window is, and what the chat came to (`ContextMeter`).
pub(crate) fn meter(t: &Theme, w: &Rc<Words>, m: Arc<Meter>, narrow: bool) -> Option<El<Msg>> {
    if m.rows.is_empty() {
        return None;
    }
    let used = m.context.used.max(0.0);
    let share = m.context_length.map_or(0.0, |all| used / all as f64);
    let percent = (share.min(1.0) * 100.0).round() as usize;
    let tone = match share {
        s if s >= 0.9 => t.danger,
        s if s >= 0.7 => t.text,
        _ => t.muted,
    };
    let ring = if m.context_length.is_some() {
        w.say("chat.contextMeter.rows.labelFull", &[("pct", percent.into())])
    } else {
        w.t("chat.contextMeter.rows.label")
    };
    let name = match &m.total {
        Some(total) => w.say(
            "chat.contextMeter.rows.labelWithTotal",
            &[("ring", (&ring).into()), ("total", total.into())],
        ),
        None => ring,
    };
    let drawn = share.min(1.0).max(if used > 0.0 { 0.04 } else { 0.0 });
    let mark = stack()
        .fixed()
        .size(18.0, 18.0)
        .maybe(arc(1.0).map(|i| icon(&i, 18.0).color(t.border)))
        .maybe(arc(drawn).map(|i| icon(&i, 18.0).color(tone)));
    let (theme, words) = (*t, w.clone());
    let total = m.total.clone();
    Some(
        row()
            .key("meter")
            .fixed()
            .center()
            .gap(6.0)
            .h(36.0)
            .min_w(32.0)
            .px(if total.is_some() { 8.0 } else { 0.0 })
            .radius(18.0)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(name.clone())
            .tooltip(name)
            .child(mark)
            .maybe(
                total
                    .filter(|_| !narrow || m.usage.cost.is_some())
                    .map(|s| tiny(t, s).even_figures()),
            )
            .popup(Side::Above, move || {
                let (t, w) = (&theme, &words);
                let say_ = |key: &str, args: &[_]| w.say(&format!("chat.contextMeter.{key}"), args);
                let about = if m.context.exact { "false" } else { "true" };
                let small = |s: String| text(s).font_size(12.0).line_height(16.0 / 12.0);
                let note = |key: &str| {
                    text(w.t(&format!("chat.contextMeter.{key}")))
                        .font_size(11.0)
                        .line_height(16.0 / 11.0)
                        .color(t.muted)
                };
                let of = match m.context_length {
                    Some(all) => {
                        let args = [
                            ("about", about.into()),
                            ("used", (used as usize).into()),
                            ("total", (all as usize).into()),
                        ];
                        say_("ofTokens", &args)
                    }
                    None => say_("tokensThisModelDoesn", &[("about", about.into()), ("used", (used as usize).into())]),
                };
                let part = (share.min(1.0) as f32).max(if used > 0.0 { 0.02 } else { 0.0 });
                let bar = m.context_length.map(|_| {
                    let done = row()
                        .h(6.0)
                        .w_part(part)
                        .radius(3.0)
                        .fill(if share >= 0.9 { t.danger } else { t.text });
                    row().h(6.0).radius(3.0).clip().fill(t.surface).child(done)
                });
                let line = |(what, value): &(String, String)| {
                    row()
                        .gap(12.0)
                        .child(small(what.clone()).color(t.muted).fixed())
                        .child(spacer())
                        .child(small(value.clone()).truncate())
                };
                let title = row()
                    .gap(12.0)
                    .child(say(w.t("chat.contextMeter.contextWindow")).weight(500.0).grow())
                    .maybe(m.context_length.map(|_| say(format!("{percent}%")).color(tone).even_figures()));
                let price = (m.usage.replies > 0).then(|| {
                    note(if m.usage.cost.is_some() {
                        "costIsForYour"
                    } else {
                        "tokensOfThisChat"
                    })
                });
                style::menu(t)
                    .role(Role::Dialog)
                    .label(w.t("chat.contextMeter.contextAndModelDetails"))
                    .w(304.0)
                    .p(16.0)
                    .gap(12.0)
                    .radius(16.0)
                    .fill(t.background)
                    .child(
                        col()
                            .align(Align::Stretch)
                            .gap(2.0)
                            .child(title)
                            .child(small(of).color(t.muted).even_figures()),
                    )
                    .maybe(bar)
                    .child(ui::divider(t))
                    .child(col().align(Align::Stretch).gap(6.0).children(m.rows.iter().map(line)))
                    .maybe(price)
                    .maybe(m.summarized.then(|| note("thisChatOutgrewThe")))
            })
            .popup_beside("composer")
            .popup_room(6.0, 8.0)
            .popup_at_end(),
    )
}

/// Part of a circle from its top, clockwise, as the context meter's.
fn arc(share: f64) -> Option<Icon> {
    if share <= 0.0 {
        return None;
    }
    if share >= 0.999 {
        return Icon::lines("M9 2a7 7 0 1 1 0 14a7 7 0 1 1 0-14", 18.0, 2.25);
    }
    let turn = share * std::f64::consts::TAU;
    let (x, y) = (9.0 + 7.0 * turn.sin(), 9.0 - 7.0 * turn.cos());
    let far = i32::from(share > 0.5);
    Icon::lines(&format!("M9 2A7 7 0 {far} 1 {x:.3} {y:.3}"), 18.0, 2.25)
}
