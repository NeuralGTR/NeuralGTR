//! The first start: its setup, in four steps over the whole window (how the app looks, an account or none, what is switched on, where chats
//! run; docs/product/desktop.md#first-run), and the tips, one small hint at a time beside the control it is about (`web/src/components/chat/feature-tips.tsx`). The host decides which tip is due and
//! when; the window says which controls are there.

use everglass::prelude::*;
use everglass::{Icon, Rule};
use ngtr_chat::{AccountStatus, COMMAND, ChatCommand, Download, Tip, Welcome};
use serde_json::json;

use crate::anywhere_settings::Sharing;
use crate::chats::{Act, Asked, Chats};
use crate::chats_account::SignIn;
use crate::chats_settings::{Section, Setting};
use crate::chats_view::{Look, act, say, tiny};
use crate::desk::{Msg, Out, Tag};
use crate::local_api_settings::ApiForm;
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

/// The setup's steps.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Step {
    #[default]
    Look,
    Account,
    Switches,
    Models,
}
const STEPS: [Step; 4] = [Step::Look, Step::Account, Step::Switches, Step::Models];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum First {
    Step(Step),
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
            First::Step(step) => {
                self.step = step;
                if step == Step::Switches {
                    self.setup.load_switches(out);
                }
            }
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
                self.step = Step::default();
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

    /// The setup of the first start, over the whole window.
    pub(crate) fn welcome(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let t = self.t;
        let welcome = self.c.welcome()?;
        let step = self.c.step;
        let edge = if self.narrow { 20.0 } else { 40.0 };
        let room = size.0 as f32 - 2.0 * edge;
        let word = |key: &str| self.w.t(key);
        let signed = self.s.account.status == AccountStatus::SignedIn;
        let (title, words, inside) = match step {
            Step::Look => (
                word("chat.welcomeDialog.welcomeToNeuralgtr"),
                word("chat.welcomeDialog.setup.lookText"),
                self.looks(room.min(600.0), size),
            ),
            Step::Account if signed => {
                let email = self.s.account.user.as_ref().map(|u| u.email.clone()).unwrap_or_default();
                let words = self.w.say("chat.welcomeDialog.setup.signedInText", &[("email", (&email).into())]);
                (word("chat.welcomeDialog.setup.signedIn"), words, self.saved(room.min(520.0)))
            }
            Step::Account => (
                word("chat.welcomeDialog.setup.accountTitle"),
                word("chat.welcomeDialog.setup.accountText"),
                self.with_or_without(room.min(840.0)),
            ),
            Step::Switches => (
                word("chat.welcomeDialog.setup.onTitle"),
                word("chat.welcomeDialog.setup.onText"),
                self.switches(room.min(600.0), size),
            ),
            Step::Models => (
                word("chat.welcomeDialog.whereShouldYourChats"),
                word("chat.welcomeDialog.neuralgtrWorksWithAny"),
                self.routes(welcome, room.min(920.0), size),
            ),
        };
        let mark = (step == Step::Look).then(|| {
            row()
                .fixed()
                .center()
                .size(64.0, 64.0)
                .radius(20.0)
                .fill(t.text)
                .color(t.background)
                .child(style::logo(32.0))
        });
        let big = if self.narrow { 26.0 } else { 34.0 };
        let head = col()
            .align(Align::Center)
            .fixed()
            .gap(10.0)
            .maybe(mark.map(|m| col().fixed().pb(14.0).child(m)))
            .child(
                text(title.clone())
                    .font_size(big)
                    .letter_spacing(-0.03 * big)
                    .line_height(1.2)
                    .weight(600.0)
                    .text_center()
                    .role(Role::Heading),
            )
            .child(
                text(words)
                    .font_size(15.0)
                    .line_height(1.6)
                    .color(t.muted)
                    .text_center()
                    .max_w(room.min(680.0)),
            );
        // Each step comes in as one piece.
        let page = col()
            .key(format!("setup-{step:?}"))
            .align(Align::Center)
            .fixed()
            .gap(if self.narrow || step == Step::Account { 28.0 } else { 40.0 })
            .px(edge)
            // Clear of the system's window buttons.
            .pt(44.0)
            .pb(20.0)
            .child(head)
            .child(inside)
            .motion(Spring::smooth())
            .enter(Enter::from(0.0, 14.0));
        // In the middle while there is room, and scrolled when there isn't.
        // Each step has a room of its own, which starts at the top.
        let room_of = format!("setup-page-{step:?}");
        let page = col().key(room_of).grow().min_h(0.0).align(Align::Stretch).scroll().child(
            col()
                .align(Align::Center)
                .fixed()
                .min_h((size.1 as f32 - FOOT).max(0.0))
                .justify(Justify::Center)
                .child(page),
        );
        Some(
            col()
                .key("welcome")
                .layer()
                .role(Role::Dialog)
                .label(title)
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Stretch)
                .fill(t.background)
                .on_dismiss(go(First::Route(Route::Hosted)))
                .child(page)
                .child(self.setup_foot(welcome, signed, edge)),
        )
    }

    /// Back, how far it is, and on.
    fn setup_foot(&self, welcome: &Welcome, signed: bool, edge: f32) -> El<Msg> {
        let (t, w, step) = (self.t, self.w, self.c.step);
        let at = STEPS.iter().position(|s| *s == step).unwrap_or_default();
        let word = |key: &str| w.t(key);
        let back = at
            .checked_sub(1)
            .map(|before| style::plain_button(t, word("chat.welcomeDialog.setup.back"), go(First::Step(STEPS[before]))).key("setup-back"));
        let on = |words: &str, press| style::main_button(t, word(words), go(press)).key("setup-on").min_h(40.0).px(22.0);
        let on = match step {
            Step::Look => Some(on("chat.welcomeDialog.setup.continue", First::Step(Step::Account)).autofocus()),
            // Without an account, the cards have the two ways on.
            Step::Account => signed.then(|| on("chat.welcomeDialog.setup.continue", First::Step(Step::Switches)).autofocus()),
            Step::Switches => Some(on("chat.welcomeDialog.setup.continue", First::Step(Step::Models)).autofocus()),
            // The model goes on coming.
            Step::Models => welcome
                .working
                .then(|| on("chat.welcomeDialog.startChatting", First::Route(Route::Hosted))),
        };
        let dots = STEPS.iter().enumerate().map(|(i, _)| {
            row()
                .key(format!("dot-{i}"))
                .fixed()
                .size(if i == at { 22.0 } else { 6.0 }, 6.0)
                .radius(3.0)
                .fill(if i <= at { t.text } else { t.border })
                .motion(Spring::snappy())
        });
        let said = w.say(
            "chat.welcomeDialog.setup.step",
            &[("step", (at + 1).into()), ("steps", STEPS.len().into())],
        );
        let side = |justify| row().share(1.0).justify(justify);
        row()
            .fixed()
            .h(FOOT)
            .px(edge)
            .child(side(Justify::Start).maybe(back))
            .child(
                row()
                    .key("setup-step")
                    .fixed()
                    .gap(6.0)
                    .role(Role::Status)
                    .label(said)
                    .children(dots),
            )
            .child(side(Justify::End).maybe(on))
    }

    /// How the app looks: it wears what is pressed at once.
    fn looks(&self, wide: f32, size: (f64, f64)) -> El<Msg> {
        let (t, page) = (self.t, self.settings_like(size));
        let own: Vec<_> = self.s.themes.iter().filter(|p| p.name.is_none()).collect();
        let swatches = own.iter().map(|p| {
            let of = |name: &str| style::hex(p.colors.get(name)).unwrap_or(t.border);
            let (id, on) = (p.id.clone(), self.s.look.look.as_ref() == Some(&p.id));
            row()
                .key(format!("swatch-{id}"))
                .fixed()
                .center()
                .size(40.0, 40.0)
                .radius(20.0)
                .border(2.0, if on { t.text } else { Color::TRANSPARENT })
                .target()
                .role(Role::RadioButton)
                .label(page.palette(&id))
                .tooltip(page.palette(&id))
                .checked(on)
                .on_press(page.look(None, Some(id)))
                .child(
                    row()
                        .fixed()
                        .center()
                        .size(30.0, 30.0)
                        .radius(15.0)
                        .border(1.0, of("border"))
                        .fill(of("background"))
                        .child(row().fixed().size(12.0, 12.0).radius(6.0).fill(of("accent"))),
                )
        });
        let title = self.w.t("chat.welcomeDialog.setup.colors");
        let more = (!own.is_empty()).then(|| {
            col()
                .align(Align::Center)
                .gap(12.0)
                .child(text(title.clone()).font_size(SMALL).line_height(20.0 / 13.0).color(t.muted))
                .child(
                    row()
                        .wrap()
                        .justify(Justify::Center)
                        .gap(4.0)
                        .role(Role::RadioGroup)
                        .label(title)
                        .children(swatches),
                )
        });
        col()
            .w(wide)
            .align(Align::Stretch)
            .gap(28.0)
            .child(page.plain_themes(wide))
            .maybe(more)
    }

    /// What the account may keep, each with its switch. They hold before anyone signs in, so nothing is sent that wasn't wanted.
    fn keeps(&self, wide: f32) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let rows = ["sync", "providers", "schedules", "sharing"].map(|id| {
            let say_of = |key: &str| w.say(&format!("chat.welcomeDialog.setup.{key}"), &[("id", id.into())]);
            let name = say_of("saves");
            let on = !self.s.account.off.iter().any(|o| o == id);
            let press = act(Act::Do(ChatCommand::AccountFeature {
                feature: id.to_owned(),
                on: !on,
            }));
            row()
                .gap(16.0)
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .gap(2.0)
                        .child(say(name.clone()).weight(500.0))
                        .child(tiny(t, say_of("savesHint")).line_height(18.0 / 12.0)),
                )
                .child(style::switch(t, on, name, press).key(format!("saves-{id}")))
        });
        col().w(wide).align(Align::Stretch).gap(16.0).children(rows)
    }

    /// What is on from the start, each with the switch that Settings has for it. One that can't be read isn't shown.
    fn switches(&self, wide: f32, size: (f64, f64)) -> El<Msg> {
        let (t, w, setup) = (self.t, self.w, &self.c.setup);
        let set = |what| act(Act::Setting(what));
        let of = |name: &'static str| {
            let on = setup.on(self.s, name);
            (on, set(Setting::Set(name, json!(!on))))
        };
        let reach = setup.joins.sharing.on();
        let api = self.s.local_api.as_ref().filter(|a| a.keychain).map(|a| a.on);
        let rows = [
            ("anywhere", "anywhere.share.title", reach.map(|on| (on, Sharing::turn(!on)))),
            ("api", "localModels.api.title", api.map(|on| (on, ApiForm::turn(!on)))),
            ("memory", "settings.memory.rememberThingsAboutMe", Some(of("memory"))),
            ("autoSearch", "settings.page.automaticWebSearch", Some(of("autoSearch"))),
            ("computerAccess", "settings.page.computerAccess", Some(of("computerAccess"))),
            (
                "counting",
                "settings.page.analytics",
                setup.counted.map(|on| (on, set(Setting::Counted(!on)))),
            ),
        ];
        let page = self.settings_like(size);
        let rows = rows.into_iter().filter_map(|(id, name, switch)| {
            let (on, press) = switch?;
            let name = w.t(name);
            let hint = w.say("chat.welcomeDialog.setup.onHint", &[("id", id.into())]);
            let words = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .gap(2.0)
                .child(say(name.clone()).weight(500.0))
                .child(text(hint).font_size(SMALL).line_height(20.0 / 13.0).color(t.muted));
            Some(
                row()
                    .gap(20.0)
                    .child(words)
                    .child(page.switch(on, name, press).key(format!("starts-{id}"))),
            )
        });
        self.card(wide, false).gap(18.0).children(rows).maybe(page.first_engine())
    }

    fn saved(&self, wide: f32) -> El<Msg> {
        self.card(wide, true).child(self.keeps(wide - 50.0))
    }

    /// One of the setup's cards.
    fn card(&self, wide: f32, first: bool) -> El<Msg> {
        let t = self.t;
        col()
            .w(wide)
            .align(Align::Stretch)
            .p(24.0)
            .radius(24.0)
            .border(1.0, if first { t.text.with_alpha(0.4) } else { t.border })
    }

    /// What an account is for, and what is missed without one.
    fn with_or_without(&self, wide: f32) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("chat.welcomeDialog.setup.{key}"));
        let beside = wide >= 680.0;
        let one = if beside { ((wide - 16.0) / 2.0).floor() } else { wide };
        let head = |p: Pic, title: &str, words: &str| {
            row()
                .gap(14.0)
                .pb(20.0)
                .child(
                    row()
                        .fixed()
                        .center()
                        .size(40.0, 40.0)
                        .radius(20.0)
                        .fill(t.surface)
                        .child(pic(p, 19.0)),
                )
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(text(word(title)).font_size(17.0).line_height(24.0 / 17.0).weight(600.0))
                        .child(text(word(words)).font_size(SMALL).line_height(20.0 / 13.0).color(t.muted)),
                )
        };
        let point = |p: Pic, key: &str, there: bool| {
            row()
                .align(Align::Start)
                .gap(10.0)
                .child(
                    row()
                        .fixed()
                        .h(20.0)
                        .center()
                        .child(pic(p, 15.0).color(if there { t.text } else { t.muted })),
                )
                .child(say(word(key)).color(if there { t.text } else { t.muted }).grow())
        };
        let wide_button = |b: El<Msg>| b.min_h(42.0).justify(Justify::Center);
        let with = self
            .card(one, true)
            .key("with-account")
            .child(head(Pic::Cloud, "with", "withText"))
            .child(self.keeps(one - 50.0))
            .child(spacer().min_h(24.0))
            .child(wide_button(
                style::main_button(t, word("signIn"), Msg::Chat(Act::SignIn(SignIn::Start))).key("setup-sign-in"),
            ));
        let missed = ["missDevices", "missCopy", "missSchedules", "missSharing"].map(|key| point(Pic::Close, key, false));
        let without = self
            .card(one, false)
            .key("without-account")
            .child(head(Pic::Monitor, "without", "withoutText"))
            .child(
                col()
                    .align(Align::Stretch)
                    .gap(10.0)
                    .child(point(Pic::Check, "keepsWorking", true))
                    .child(point(Pic::Check, "keepsHere", true))
                    .child(tiny(t, word("missed")).pt(10.0))
                    .children(missed),
            )
            .child(spacer().min_h(24.0))
            .child(wide_button(
                style::outline(t, word("continueWithout"), go(First::Step(Step::Switches))).key("setup-without"),
            ));
        let both = if beside {
            row().align(Align::Stretch)
        } else {
            col().align(Align::Stretch)
        };
        col()
            .w(wide)
            .align(Align::Stretch)
            .gap(16.0)
            .child(both.gap(16.0).child(with).child(without))
            .child(tiny(t, word("later")).text_center())
    }

    /// Where chats run: the last step.
    fn routes(&self, welcome: &Welcome, wide: f32, size: (f64, f64)) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("chat.welcomeDialog.{key}"));
        let page = self.settings_like(size);
        // Nothing would run well here: that is said, and another way recommended.
        let missing = welcome.missing.as_deref().filter(|_| welcome.pick.is_none());
        let local = match &welcome.pick {
            None if missing == Some("disk") => word("routes.localNoDisk"),
            None if missing.is_some() => word("routes.localNoMemory"),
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
        let beside = wide >= 760.0;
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
            let best = route == if missing.is_some() { Route::Hosted } else { Route::Local };
            let tag = best.then(|| {
                row().fixed().px(8.0).py(2.0).radius(10.0).fill(t.text).child(
                    text(word("routes.recommended"))
                        .font_size(11.0)
                        .line_height(16.0 / 11.0)
                        .weight(500.0)
                        .color(t.background),
                )
            });
            let failed = welcome
                .error
                .as_ref()
                .filter(|_| first && !welcome.working)
                .map(|error| w.say("chat.welcomeDialog.routes.localFailed", &[("error", error.into())]));
            // What is in something to press is read out only as its name.
            let now = if first && welcome.working {
                Some(self.stage())
            } else {
                failed.clone()
            };
            let said = [Some(name.clone()), Some(words.clone()), now];
            let said = said.into_iter().flatten().collect::<Vec<_>>().join(". ");
            let sign = row()
                .fixed()
                .center()
                .size(40.0, 40.0)
                .radius(20.0)
                .fill(t.surface)
                .child(pic(p, 19.0));
            let card = col()
                .key(key)
                .align(Align::Stretch)
                .p(20.0)
                .radius(24.0)
                .border(1.0, if best { t.text.with_alpha(0.4) } else { t.border })
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(said)
                .on_press(go(First::Route(route)))
                .child(row().fixed().justify(Justify::Between).child(sign).maybe(tag))
                .child(text(name).font_size(16.0).line_height(1.4).weight(600.0).pt(16.0))
                .child(text(words).font_size(SMALL).line_height(20.0 / 13.0).color(t.muted).pt(4.0))
                .maybe((first && welcome.working).then(|| self.coming()))
                .maybe(failed.map(|words| tiny(t, words).color(t.danger).pt(8.0).role(Role::Alert)));
            let card = if beside { card.share(1.0) } else { card };
            // One below the other, the keyboard on the first would scroll the title away.
            if first && beside { card.autofocus() } else { card }
        });
        let all = if beside { row().gap(16.0) } else { col().gap(12.0) };
        all.w(wide).align(Align::Stretch).children(routes)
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

/// The height of the setup's last row.
const FOOT: f32 = 76.0;

/// Between a control and its tip.
const GAP: f32 = 10.0;

/// `text-[13px]`
const SMALL: f32 = 13.0;
