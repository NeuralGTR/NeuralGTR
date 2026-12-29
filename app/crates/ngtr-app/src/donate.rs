//! The Donate dialog (`web/src/components/chat/donate-dialog.tsx`). The addresses are the host's (`lib/donate.ts`).

use everglass::Color;
use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, Donate};
use serde_json::{Value, json};

use crate::chats_view::say;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::Frame;
use crate::style::{self, Pic, hover, pic};

#[derive(Debug, Clone)]
pub enum Donating {
    Open,
    /// This coin's address.
    Coin(usize),
    Close,
}

/// It is open.
#[derive(Debug, Default)]
pub(crate) struct Giving {
    ways: Option<Donate>,
    coin: usize,
}

/// `.label`
fn label(t: &Theme, words: String) -> El<Msg> {
    let words = text(words).font_size(12.5).line_height(1.4).color(t.muted).role(Role::Heading);
    row().pt(24.0).pb(8.0).child(words)
}

impl Desk {
    pub(crate) fn donating(&mut self, what: Donating) {
        match what {
            Donating::Open => {
                self.giving = Some(Giving::default());
                // On phones the button that opens it is in the sidebar, in Code.
                if self.phone.get() {
                    self.beside = false;
                }
                self.out(Out::Call(Tag::Donate, COMMAND, Some(json!(ChatCommand::Donate))));
            }
            Donating::Close => self.giving = None,
            Donating::Coin(at) => {
                if let Some(g) = &mut self.giving {
                    g.coin = at;
                }
            }
        }
    }

    pub(crate) fn donate_ways(&mut self, ways: Value) {
        if let Some(g) = &mut self.giving {
            g.ways = serde_json::from_value(ways).ok();
        }
    }

    /// The button beside what it copies.
    fn copy_way(&self, t: &Theme, key: &str, value: &str) -> El<Msg> {
        let copied = self.reading.copied.as_deref() == Some(value);
        let words = self.words.t(if copied { "ui.copyButton.copied" } else { "chat.donateDialog.copy" });
        row()
            .key(format!("copy-{key}"))
            .fixed()
            .center()
            .gap(6.0)
            .px(12.0)
            .py(6.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(words.clone())
            .on_press(Msg::Copy(value.to_owned()))
            .child(pic(if copied { Pic::Check } else { Pic::Copy }, 15.0))
            .child(small(t, words).color(t.text).weight(500.0))
    }

    pub(crate) fn donate_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let mine = self.giving.as_ref()?;
        let (t, w) = (&env.theme, &*self.words);
        let word = |key: &str| w.t(&format!("chat.donateDialog.{key}"));
        let frame = Frame {
            key: "donate-dialog",
            title: word("supportNeuralgtr"),
            wide: 480.0,
            close: Msg::Donate(Donating::Close),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let (soft, ink) = style::soft(t);
        let heart = row()
            .fixed()
            .center()
            .size(40.0, 40.0)
            .radius(20.0)
            .fill(soft)
            .color(ink)
            .child(pic(Pic::Heart, 19.0));
        let thanks = text(word("neuralgtrIsFreeWith"))
            .font_size(14.0)
            .line_height(24.0 / 14.0)
            .color(t.muted);
        let intro = row().align(Align::Start).gap(12.0).child(heart).child(thanks.grow().min_w(0.0));
        let inside = col().align(Align::Stretch).px(24.0).pt(4.0).pb(24.0).child(intro);
        let Some(ways) = &mine.ways else {
            return Some(frame.around(inside, None));
        };

        let tabs = ways.coins.iter().enumerate().map(|(at, c)| {
            let on = at == mine.coin;
            row()
                .key(format!("coin-{}", c.coin))
                .share(1.0)
                .center()
                .px(8.0)
                .py(6.0)
                .radius(style::ROUND)
                .target()
                .role(Role::Tab)
                .label(c.coin.clone())
                .checked(on)
                .on_press(Msg::Donate(Donating::Coin(at)))
                .color(if on { t.text } else { t.muted })
                .hover_color(t.text)
                .when(on, |r| r.fill(t.background).shadow(1.0, 3.0, Color::BLACK.with_alpha(0.1)))
                .child(say(c.coin.clone()).weight(if on { 500.0 } else { 400.0 }).truncate())
        });
        let tabs = row()
            .role(Role::TabList)
            .label(word("coin"))
            .gap(4.0)
            .p(4.0)
            .radius(style::ROUND)
            .fill(t.surface)
            .children(tabs);

        let network = [("donateNetwork", (&ways.network).into())];
        let chosen = ways.coins.get(mine.coin).map(|c| {
            let address = text(c.address.clone())
                .mono()
                .font_size(13.0)
                .line_height(1.5)
                .selectable(true)
                .grow()
                .min_w(0.0);
            let line = row()
                .gap(8.0)
                .py(8.0)
                .ps(12.0)
                .pe(8.0)
                .radius(12.0)
                .fill(t.surface)
                .child(address)
                .child(self.copy_way(t, "address", &c.address));
            let only = small(t, w.say("chat.donateDialog.sendOnlyOnCoins", &network)).line_height(20.0 / 12.0);
            let warning = row()
                .align(Align::Start)
                .gap(8.0)
                .child(row().fixed().pt(2.0).child(pic(Pic::Alert, 14.0).color(t.muted)))
                .child(only.grow().min_w(0.0));
            col()
                .align(Align::Stretch)
                .margin(12.0, 0.0, 0.0, 0.0)
                .p(16.0)
                .radius(16.0)
                .border(1.0, t.border)
                .child(say(c.token.clone()).weight(500.0))
                .child(small(t, w.say("chat.donateDialog.network", &network)))
                .child(row().pt(12.0).child(line.grow().min_w(0.0)))
                .child(row().pt(12.0).child(warning.grow().min_w(0.0)))
        });

        let pay = |key: &str, value: &str| {
            let about = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .child(small(t, word(key)))
                .child(say(value.to_owned()).weight(500.0).selectable(true));
            row().gap(12.0).px(16.0).py(12.0).child(about).child(self.copy_way(t, key, value))
        };
        let binance = col()
            .align(Align::Stretch)
            .radius(16.0)
            .border(1.0, t.border)
            .child(pay("username", &ways.binance.username))
            .child(ui::divider(t))
            .child(pay("email", &ways.binance.email));
        let inside = inside
            .child(label(t, word("crypto")))
            .child(tabs)
            .maybe(chosen)
            .child(label(t, word("binancePay")))
            .child(binance);
        Some(frame.around(inside, None))
    }
}
