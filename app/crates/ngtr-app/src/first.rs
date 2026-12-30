//! The first start: **Where should your chats run?** (`web/src/components/chat/welcome-dialog.tsx`), and the tips, one small hint
//! at a time beside the control it is about (`web/src/components/chat/feature-tips.tsx`). The host decides which tip is due and
//! when; the window says which controls are there.

use everglass::prelude::*;
use everglass::{Icon, Rule};
use ngtr_chat::{COMMAND, ChatCommand, Download, Tip, Welcome};
use serde_json::json;

use crate::chats::{Act, Asked, Chats};
use crate::chats_settings::{Section, Setting};
use crate::chats_view::{Look, act, say, tiny};
use crate::desk::{Msg, Out, Tag};
use crate::models_settings::{Models, Part};
use crate::projects::Do;
use crate::share::Share;
use crate::style::{self, Pic, hover, pic};
use crate::words::Words;

/// How long a control is there before its tip, and how long it is quiet after one (`TIP_PACE`).
const DELAY: f64 = 1.2;
const QUIET: f64 = 30.1;

/// Where the first chats run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    Local,
    Key,
    Hosted,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum First {
    Route(Route),
    /// The controls have been there for a moment.
    Look,
    /// **Got it**, or its control was used.
    Seen,
    Skip,
}

fn go(what: First) -> Msg {
    act(Act::First(what))
}

/// The tip a press uses the control of.
fn used(what: &Act) -> Option<&'static str> {
    Some(match what {
        Act::Tool("think") => "think",
        Act::Tool("webSearch") => "search",
        // Its menu opens.
        Act::Rank(None) => "model",
        Act::Attaches => "attach",
        Act::Fold(id) if id.starts_with("memory ") => "memory",
        Act::Share(Share::Open(_)) => "share",
        Act::Project(Do::New(_)) => "projects",
        Act::Setting(Setting::Open(Some(_))) => "settings",
        _ => return None,
    })
}

impl Chats {
    /// Where the first chats run, while that is to be asked. Once it is answered it is gone, before the host says so.
    pub(crate) fn welcome(&self) -> Option<&Welcome> {
        self.state.as_ref()?.welcome.as_deref().filter(|_| !self.welcomed)
    }

    /// Something is in front of the chats, or they aren't shown: no tips.
    fn covered(&self) -> bool {
        !self.shown() || self.beneath()
    }

    /// Settings or another dialog of the chats' is in front of the page, which may be Code's.
    pub(crate) fn beneath(&self) -> bool {
        let Some(s) = &self.state else { return false };
        self.welcome().is_some()
            || s.handoff.is_some()
            || s.voice.is_some()
            || self.setup.open.is_some()
            || self.signing.is_some()
            || self.handing.shown()
            || self.news.is_some()
            || self.sharing.is_some()
            || self.planning.is_some()
            || self.projects.form.is_some()
            || self.find.is_some()
            || self.bases
    }

    /// The tip on screen.
    pub(crate) fn tip(&self) -> Option<&Tip> {
        self.tip.as_ref().filter(|_| !self.covered())
    }

    /// The tips whose controls are on screen.
    fn tips(&self) -> Vec<String> {
        let Some(s) = self.state.as_ref().filter(|_| !self.covered()) else {
            return Vec::new();
        };
        let open = s.open.as_ref().and_then(|id| s.chats.get(id));
        let set = &s.settings;
        let there = [
            ("attach", true),
            ("mic", true),
            ("think", set.think),
            ("model", !s.models.is_empty()),
            ("search", set.web_search),
            ("memory", s.messages.last().is_some_and(|m| !m.memory.is_empty())),
            // On phones it is in a menu.
            ("share", s.account.sharing && open.is_some_and(|c| !c.private) && !self.phone),
            ("projects", self.side),
            ("settings", self.side),
        ];
        there.into_iter().filter(|t| t.1).map(|t| t.0.to_owned()).collect()
    }

    /// Something changed: once it is quiet, a tip may be due.
    pub(crate) fn look_for_tip(&self, cx: &mut Cx<Msg>) {
        if self.tip.is_none()
            && !self.covered()
            && self
                .state
                .as_ref()
                .is_some_and(|s| !s.busy() && s.settings.extra.get("tips") != Some(&json!(false)))
        {
            cx.after_quiet("tip", DELAY, go(First::Look));
        }
    }

    /// Using a control closes its tip.
    pub(crate) fn tip_used(&mut self, what: &Act, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        if self.tip().is_some_and(|tip| used(what) == Some(&*tip.id)) {
            self.first(First::Seen, out, cx);
        }
    }

    pub(crate) fn first(&mut self, what: First, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let tell = |asked, command: ChatCommand| out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
        match what {
            First::Route(route) => {
                let Some(welcome) = self.welcome().cloned() else {
                    return;
                };
                if route == Route::Local && welcome.pick.is_some() {
                    if !welcome.working {
                        tell(Asked::Done, ChatCommand::WelcomeLocal);
                    }
                    return;
                }
                self.welcomed = true;
                tell(Asked::Welcomed, ChatCommand::WelcomeClose);
                // A model the dialog couldn't set up, and a key, are set up there.
                if route != Route::Hosted {
                    let part = if route == Route::Key { Part::Providers } else { Part::Local };
                    self.act(Act::Setting(Setting::Models(Models::Part(part))), String::new(), out, cx);
                    self.act(Act::Setting(Setting::Open(Some(Section::Models))), String::new(), out, cx);
                }
            }
            First::Look => {
                let available = self.tips();
                if self.tip.is_none() && !available.is_empty() {
                    tell(Asked::Tip, ChatCommand::TipNext { available, typing: true });
                }
            }
            First::Seen => {
                if let Some(tip) = self.tip.take() {
                    tell(Asked::Done, ChatCommand::TipSeen { id: tip.id });
                    cx.after_quiet("tip", QUIET, go(First::Look));
                }
            }
            First::Skip => {
                self.tip = None;
                tell(Asked::Done, ChatCommand::TipSkip);
            }
        }
    }
}

/// A control, with its tip beside it while that is shown: over it or under it, from its start or to its end.
pub(crate) fn beside(t: &Theme, w: &Words, tip: Option<&Tip>, control: El<Msg>, side: Side, end: bool) -> El<Msg> {
    let both = stack().min_w(0.0).child(control);
    let Some(tip) = tip else { return both };
    let above = side == Side::Above;
    // At the edge of the sidebar there is room on the other side only.
    let on = if tip.id == "projects" { 29.0 } else { 0.0 };
    let ring = row()
        .absolute(Some(-3.0), Some(-3.0), Some(-3.0), Some(-3.0))
        .radius(22.0)
        .border(2.0, t.accent);
    let small = |words: &str| text(w.t(words)).font_size(12.0).line_height(16.0 / 12.0).color(t.on_accent);
    let press = |name: &'static str, words: &str, what| {
        row()
            .key(name)
            .fixed()
            .px(10.0)
            .py(4.0)
            .radius(12.0)
            .target()
            .role(Role::Button)
            .label(w.t(words))
            .on_press(go(what))
    };
    let skip = press("skip-tips", "chat.featureTips.skipTips", First::Skip).child(small("chat.featureTips.skipTips").opacity(0.8));
    let seen = press("tip-seen", "chat.featureTips.gotIt", First::Seen)
        .fill(t.on_accent)
        .child(small("chat.featureTips.gotIt").weight(500.0).color(t.accent));
    let point = if above { "M0 0H20L10 10Z" } else { "M0 20H20L10 10Z" };
    let point = Icon::filled(point, 20.0).expect("a path of ours");
    let point = icon(&point, 14.0).color(t.accent).absolute(
        if above { None } else { Some(-13.0) },
        if end { Some(12.0 + on) } else { None },
        if above { Some(-13.0) } else { None },
        if end { None } else { Some(12.0) },
    );
    let away = Some(-(GAP));
    let card = col()
        .key("tip")
        .layer()
        .role(Role::Status)
        .label(format!("{}: {}", w.t("chat.featureTips.tip"), tip.text))
        .absolute(
            if above { None } else { Some(0.0) },
            if end { Some(-on) } else { None },
            if above { Some(0.0) } else { None },
            if end { None } else { Some(0.0) },
        )
        .allow(Rule::Spills, "a tip hangs beside its control, over what is there")
        .w(272.0)
        .align(Align::Stretch)
        .radius(16.0)
        .fill(t.accent)
        .color(t.on_accent)
        .px(14.0)
        .pt(12.0)
        .pb(10.0)
        .shadow(8.0, 24.0, style::shade(t))
        .child(text(tip.text.clone()).font_size(SMALL).line_height(20.0 / 13.0).color(t.on_accent))
        .child(row().pt(8.0).gap(4.0).justify(Justify::End).child(skip).child(seen))
        .child(point)
        .motion(Spring::snappy())
        .enter(Enter::from(0.0, if above { 4.0 } else { -4.0 }));
    // It hangs on the control's edge, whatever its own height is.
    let hook = col()
        .absolute(
            if above { away } else { None },
            Some(0.0),
            if above { None } else { away },
            Some(0.0),
        )
        .h(0.0)
        .child(card);
    both.child(ring).child(hook)
}

impl Look<'_> {
    /// [`beside`], for the chats' own controls.
    pub(crate) fn tipped(&self, id: &str, control: El<Msg>, side: Side, end: bool) -> El<Msg> {
        beside(self.t, self.w, self.c.tip().filter(|tip| tip.id == id), control, side, end)
    }

    pub(crate) fn welcome(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let welcome = self.c.welcome()?;
        let word = |key: &str| w.t(&format!("chat.welcomeDialog.{key}"));
        let title = word("whereShouldYourChats");
        let mark = row()
            .fixed()
            .center()
            .size(48.0, 48.0)
            .radius(16.0)
            .fill(t.text)
            .color(t.background)
            .child(style::logo(24.0));
        let page = self.settings_like(size);
        let local = match &welcome.pick {
            None => word("routes.localText"),
            Some(pick) => {
                let (name, device) = ((&pick.name).into(), page.device().into());
                match pick.size.filter(|_| pick.kind == "get") {
                    Some(bytes) => w.say(
                        "chat.welcomeDialog.routes.localGet",
                        &[("name", name), ("size", page.gb(bytes)), ("device", device)],
                    ),
                    None => w.say("chat.welcomeDialog.routes.localStart", &[("name", name), ("device", device)]),
                }
            }
        };
        let routes = [
            (Route::Local, "route-local", "routes.local", local, Pic::Monitor),
            (Route::Key, "route-key", "routes.key", word("routes.keyText"), Pic::Link),
            (
                Route::Hosted,
                "route-hosted",
                "routes.hosted",
                word("routes.hostedText"),
                Pic::Globe,
            ),
        ];
        let routes = routes.into_iter().map(|(route, key, name, words, p)| {
            let first = route == Route::Local;
            let name = word(name);
            let tag = first.then(|| {
                row().px(8.0).py(1.0).radius(9.0).fill(t.text).child(
                    text(word("routes.recommended"))
                        .font_size(10.5)
                        .line_height(16.0 / 10.5)
                        .color(t.background),
                )
            });
            let failed = welcome
                .error
                .as_ref()
                .filter(|_| first && !welcome.working)
                .map(|error| w.say("chat.welcomeDialog.routes.localFailed", &[("error", error.into())]));
            let inside = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .child(row().wrap().gap(8.0).child(say(name.clone()).weight(500.0)).maybe(tag))
                .child(tiny(t, words.clone()).font_size(SMALL).line_height(20.0 / 13.0).pt(2.0))
                .maybe((first && welcome.working).then(|| self.coming()))
                .maybe(failed.clone().map(|words| tiny(t, words).color(t.danger).pt(8.0).role(Role::Alert)));
            // What is in something to press is read out only as its name.
            let now = if first && welcome.working { Some(self.stage()) } else { failed };
            let said = [Some(name.clone()), Some(words.clone()), now];
            let said = said.into_iter().flatten().collect::<Vec<_>>().join(". ");
            let one = row()
                .key(key)
                .align(Align::Start)
                .gap(14.0)
                .p(16.0)
                .radius(16.0)
                .border(1.0, if first { t.text.with_alpha(0.4) } else { t.border })
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(said)
                .on_press(go(First::Route(route)))
                .child(
                    row()
                        .fixed()
                        .center()
                        .size(36.0, 36.0)
                        .radius(18.0)
                        .fill(t.surface)
                        .child(pic(p, 17.0)),
                )
                .child(inside);
            let one = style::rise(one);
            if first { one.autofocus() } else { one }
        });
        let inside = col()
            .align(Align::Stretch)
            .fixed()
            .px(28.0)
            .pt(32.0)
            .pb(28.0)
            .child(row().child(mark))
            .child(
                text(title.clone())
                    .font_size(22.0)
                    .letter_spacing(-0.44)
                    .line_height(1.25)
                    .weight(600.0)
                    .role(Role::Heading)
                    .pt(20.0),
            )
            .child(
                text(word("neuralgtrWorksWithAny"))
                    .font_size(14.0)
                    .line_height(24.0 / 14.0)
                    .color(t.muted)
                    .pt(6.0),
            )
            .child(col().align(Align::Stretch).gap(10.0).pt(24.0).children(routes));
        let card = style::over(t, col())
            .key("welcome")
            .role(Role::Dialog)
            .label(title)
            .fixed()
            .w(style::dialog_width(size.0, 480.0))
            .align(Align::Stretch)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
            .on_dismiss(go(First::Route(Route::Hosted)))
            .child(col().align(Align::Stretch).scroll().max_h((size.1 * 0.85) as f32).child(inside));
        Some(
            row()
                .key("welcome-behind")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .center()
                .fill(Color::BLACK.with_alpha(if t.dark { 0.6 } else { 0.35 }))
                .glass(style::BEHIND)
                .child(card),
        )
    }

    /// What is being done for **On this computer**.
    fn stage(&self) -> String {
        let pick = self.s.welcome.as_ref().and_then(|x| x.pick.as_ref());
        let name = pick.map(|p| p.name.clone()).unwrap_or_default();
        let key = if self.s.local_download.busy() {
            "localDownloading"
        } else {
            "localStarting"
        };
        self.w.say(&format!("chat.welcomeDialog.routes.{key}"), &[("name", (&name).into())])
    }

    /// The same, with how far it is.
    fn coming(&self) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let pick = self.s.welcome.as_ref().and_then(|x| x.pick.as_ref());
        let load: &Download = &self.s.local_download;
        let words = self.stage();
        let bar = load.busy().then(|| {
            let full = row().h(4.0).radius(2.0).fill(t.accent);
            let full = match load.share() {
                Some(part) => full.w_part(part.max(0.02) as f32),
                None => full.w_part(0.25).pulse(2.0, 0.0),
            };
            row().h(4.0).radius(2.0).fill(t.surface).clip().child(full)
        });
        let later = pick
            .is_some_and(|p| p.kind == "get")
            .then(|| tiny(t, w.t("chat.welcomeDialog.routes.localLater")));
        col()
            .align(Align::Stretch)
            .live()
            .pt(10.0)
            .gap(6.0)
            .child(text(words).font_size(SMALL).line_height(20.0 / 13.0).weight(500.0))
            .maybe(bar)
            .maybe(later)
    }
}

/// Between a control and its tip.
const GAP: f32 = 10.0;

/// `text-[13px]`
const SMALL: f32 = 13.0;
