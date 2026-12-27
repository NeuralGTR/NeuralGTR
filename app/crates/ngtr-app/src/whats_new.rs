//! What's new after an update (`web/src/components/chat/whats-new-dialog.tsx`, docs/product/desktop.md#whats-new-after-an-update):
//! the notes of every release since the version that ran before, once. The host asks our website for them and keeps which
//! version was seen (`desktop/src/whats-new.ts`).

use everglass::prelude::*;
use ngtr_text::markdown::{Block, parse};
use serde::Deserialize;
use serde_json::Value;

use crate::chats::{Act, Asked, Chats};
use crate::chats_view::{act, say};
use crate::desk::{Desk, Msg, Out, Tag};
use crate::markdown::Paper;
use crate::project_dialog::Frame;
use crate::style;

const NOTES: &str = "updates:whats-new";
const SEEN: &str = "updates:whats-new-seen";
const CHANGELOG: &str = "https://neuralgtr.com/changelog";

#[derive(Deserialize)]
struct Notes {
    /// The one running.
    version: String,
    releases: Vec<Release>,
}

#[derive(Deserialize)]
struct Release {
    version: String,
    name: String,
    /// `2026-12-01`.
    date: String,
    notes: String,
}

/// The notes to show, with each release's as blocks.
pub(crate) struct News {
    version: String,
    releases: Vec<(Release, Vec<Block>)>,
}

pub(crate) fn ask(out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::News), NOTES, None));
}

impl Chats {
    pub(crate) fn have_news(&mut self, reply: Result<Value, String>) {
        // Without an answer there is nothing to tell: it is asked again at the next start.
        let notes = reply.ok().and_then(|v| serde_json::from_value::<Option<Notes>>(v).ok()).flatten();
        self.news = notes.filter(|n| !n.releases.is_empty()).map(|n| News {
            version: n.version,
            releases: n
                .releases
                .into_iter()
                .map(|r| {
                    let blocks = parse(&r.notes);
                    (r, blocks)
                })
                .collect(),
        });
    }

    pub(crate) fn news_seen(&mut self, out: &dyn Fn(Out)) {
        if self.news.take().is_some() {
            out(Out::Call(Tag::Chat(Asked::Done), SEEN, None));
        }
    }

    /// The notes, once nothing that has to be answered first is in front.
    pub(crate) fn news(&self) -> Option<&News> {
        let first = self.handing.shown() || self.state.as_ref().is_none_or(|s| s.welcome.is_some());
        self.news.as_ref().filter(|_| !first)
    }
}

impl Desk {
    pub(crate) fn news_dialog(&self, t: &Theme, size: (f64, f64)) -> Option<El<Msg>> {
        let news = self.chats.news()?;
        let w = &self.words;
        let word = |key: &str| w.t(&format!("updates.whatsNew.{key}"));
        let count = news.releases.len();
        let many = count > 1;
        let sub = if many {
            w.say("updates.whatsNew.subtitleMany", &[("count", count.into())])
        } else {
            word("subtitleOne")
        };
        let version = w.say("updates.whatsNew.heading", &[("version", (&news.version).into())]);
        let head = col()
            .align(Align::Stretch)
            .gap(6.0)
            .child(
                text(version)
                    .font_size(26.0)
                    .letter_spacing(style::tight(26.0))
                    .line_height(1.25)
                    .weight(600.0)
                    .role(Role::Heading),
            )
            .child(say(sub).color(t.muted));
        let releases = news.releases.iter().map(|(r, blocks)| {
            let day = row()
                .fixed()
                .px(8.0)
                .py(2.0)
                .radius(10.0)
                .fill(style::soft(t).0)
                .child(text(w.named_day(&r.date)).font_size(11.5).line_height(1.4).color(t.muted));
            let current = (many && r.version == news.version).then(|| text(word("current")).font_size(11.5).weight(500.0).color(t.muted));
            let name = text(r.name.clone())
                .font_size(16.0)
                .line_height(1.5)
                .weight(600.0)
                .role(Role::Heading);
            let paper = Paper {
                t,
                w,
                id: &r.version,
                how: &self.reading,
                size: 14.5,
                bare: false,
                canvas: false,
                live: false,
            };
            let notes = if blocks.is_empty() {
                say(word("noNotes")).color(t.muted)
            } else {
                paper.blocks(blocks)
            };
            col()
                .key(format!("news-{}", r.version))
                .align(Align::Stretch)
                .gap(10.0)
                .child(row().wrap().gap(10.0).child(name).child(day).maybe(current))
                .child(notes)
        });
        let inside = col().align(Align::Stretch).gap(28.0).child(head).children(releases);
        let all = style::plain_button(t, word("changelog"), Msg::Link(CHANGELOG.to_owned()))
            .key("news-changelog")
            .role(Role::Link);
        let done = style::main_button(t, word("done"), act(Act::NewsSeen)).px(20.0).key("news-done");
        let buttons = row()
            .fixed()
            .wrap()
            .gap(8.0)
            .px(24.0)
            .py(16.0)
            .child(all)
            .child(row().grow())
            .child(done);
        let frame = Frame {
            key: "news",
            title: word("title"),
            wide: 608.0,
            close: act(Act::NewsSeen),
            size,
            t,
            w,
        };
        let foot = col().fixed().align(Align::Stretch).child(ui::divider(t)).child(buttons);
        Some(frame.around(inside.px(24.0).pt(8.0).pb(24.0), Some(foot)))
    }
}
