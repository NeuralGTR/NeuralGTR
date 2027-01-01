//! How Settings look: `web/src/components/chat/settings-page.tsx` and the files of its sections, with their sizes.

use everglass::Color;
use everglass::kurbo::{Affine, Circle, Rect, Size};
use everglass::prelude::*;
use ngtr_chat::{AccountStatus, ChatCommand, ChatState, Kept, Memory};
use serde_json::{Value, json};

use crate::account_settings::of_account;
use crate::chats::{Act, Chats};
use crate::chats_settings::{Field, Missing, OnSystem, Section, Setting, Setup, Typed};
use crate::chats_view::{label, say, tiny};
use crate::desk::Msg;
use crate::locating::For;
use crate::style::{self, Pic, hover, pic};
use crate::view::round;
use crate::words::Words;

/// `max-w-2xl` with its padding inside.
const COLUMN: f32 = 672.0;
/// `lib/chat/memory.ts`
const MEMORIES: usize = 200;
/// `lib/tools/chat-tools.ts`
const ROUNDS: f64 = 12.0;
const MOST_ROUNDS: f64 = 40.0;

const SECTIONS: [(Section, Pic, &str, &str); 19] = [
    (
        Section::General,
        Pic::Settings,
        "settings.page.sections.general",
        "settings.page.intros.general",
    ),
    (
        Section::Appearance,
        Pic::Sun,
        "settings.page.sections.appearance",
        "settings.page.intros.appearance",
    ),
    (
        Section::Models,
        Pic::Models,
        "settings.page.sections.models",
        "settings.page.intros.models",
    ),
    (
        Section::Responses,
        Pic::Sparkle,
        "settings.page.sections.responses",
        "settings.page.intros.responses",
    ),
    (
        Section::Tools,
        Pic::Terminal,
        "settings.page.sections.tools",
        "settings.page.intros.tools",
    ),
    (
        Section::Connectors,
        Pic::Link,
        "settings.page.sections.connectors",
        "settings.page.intros.connectors",
    ),
    (
        Section::Memory,
        Pic::Bulb,
        "settings.page.sections.memory",
        "settings.page.intros.memory",
    ),
    (
        Section::Knowledge,
        Pic::Book,
        "settings.page.sections.knowledge",
        "settings.page.intros.knowledge",
    ),
    (
        Section::Voice,
        Pic::Speaker,
        "settings.page.sections.voice",
        "settings.page.intros.voice",
    ),
    (
        Section::Skills,
        Pic::File,
        "settings.page.sections.skills",
        "settings.page.intros.skills",
    ),
    (Section::Code, Pic::Code, "settings.page.sections.code", "settings.page.intros.code"),
    (
        Section::Shortcuts,
        Pic::Keyboard,
        "settings.page.sections.shortcuts",
        "settings.page.intros.shortcuts",
    ),
    (
        Section::Browser,
        Pic::Globe,
        "settings.page.sections.browser",
        "settings.page.intros.browser",
    ),
    (
        Section::Profile,
        Pic::User,
        "settings.page.sections.profile",
        "settings.page.intros.profile",
    ),
    (
        Section::Security,
        Pic::Shield,
        "settings.page.sections.security",
        "settings.page.intros.security",
    ),
    (
        Section::Devices,
        Pic::Monitor,
        "settings.page.sections.devices",
        "settings.page.intros.devices",
    ),
    (
        Section::Usage,
        Pic::Chart,
        "settings.page.sections.usage",
        "settings.page.intros.usage",
    ),
    (
        Section::Data,
        Pic::Download,
        "settings.page.sections.data",
        "settings.page.intros.data",
    ),
    (
        Section::About,
        Pic::Info,
        "settings.page.sections.about",
        "settings.page.intros.about",
    ),
];

/// Each language's name in itself, as `web/src/messages/locales.ts` has them.
const LANGUAGES: [(&str, &str); 7] = [
    ("en", "English"),
    ("de", "Deutsch"),
    ("fr", "Français"),
    ("es", "Español"),
    ("pt-BR", "Português (Brasil)"),
    ("ja", "日本語"),
    ("zh-Hans", "简体中文"),
];
const CATEGORIES: [&str; 6] = ["identity", "preference", "work", "project", "relationship", "other"];
const FEATURES: [&str; 4] = ["providers", "sync", "schedules", "sharing"];

pub(crate) fn set(s: Setting) -> Msg {
    Msg::Chat(Act::Setting(s))
}
fn run(c: ChatCommand) -> Msg {
    Msg::Chat(Act::Do(c))
}

/// The small picture of the app a theme is shown with.
#[derive(Clone, Copy)]
struct Small {
    page: Color,
    side: Color,
    line: Color,
    bubble: Color,
    accent: Color,
}
const LIGHT: Small = Small {
    page: style::rgb(0xff_ff_ff),
    side: style::rgb(0xf4_f4_f4),
    line: style::rgb(0xdc_dc_dc),
    bubble: style::rgb(0xec_ec_ec),
    accent: style::rgb(0x0d_0d_0d),
};
const DARK: Small = Small {
    page: style::rgb(0x21_21_21),
    side: style::rgb(0x17_17_17),
    line: style::rgb(0x3d_3d_3d),
    bubble: style::rgb(0x32_3232),
    accent: style::rgb(0xec_ec_ec),
};

fn preview(c: Small) -> El<Msg> {
    let line = |part: f32| row().fixed().h(4.0).w_part(part).radius(2.0).fill(c.line);
    row()
        .w_full()
        .h_full()
        .align(Align::Stretch)
        .fill(c.page)
        .child(
            col()
                .fixed()
                .w_part(0.25)
                .align(Align::Start)
                .gap(4.0)
                .p(6.0)
                .fill(c.side)
                .children([1.0, 0.75, 0.8].map(line)),
        )
        .child(
            col()
                .grow()
                .align(Align::Start)
                .gap(6.0)
                .p(8.0)
                .child(row().fixed().h(10.0).w_part(0.4).align_self(Align::End).radius(5.0).fill(c.bubble))
                .children([0.8, 0.6].map(line))
                .child(spacer())
                .child(
                    row()
                        .fixed()
                        .w_full()
                        .h(12.0)
                        .px(2.0)
                        .radius(6.0)
                        .border(1.0, c.line)
                        .justify(Justify::End)
                        .child(row().fixed().size(6.0, 6.0).radius(3.0).fill(c.accent)),
                ),
        )
}

/// The dark [`preview`] over the light one, right of a line that leans: from 55% of the way at the top to 35% at the bottom.
fn dark_half(p: &mut Pen<'_>) {
    let (w, h) = (p.size.width, p.size.height);
    let lean = Affine::new([1.0, 0.0, -0.2 * w / h, 1.0, 0.0, 0.0]);
    let c = DARK;
    let (left, right) = (w * 0.25 + 8.0, w - 8.0);
    let inner = right - left;
    p.moved(lean, |p| {
        p.clip(Rect::new(w * 0.55, 0.0, w * 1.3, h), 0.0, |p| {
            p.moved(lean.inverse(), |p| {
                p.fill(&Rect::new(0.0, 0.0, w, h), c.page);
                p.fill(&Rect::new(right - inner * 0.4, 8.0, right, 18.0).to_rounded_rect(5.0), c.bubble);
                for (top, part) in [(24.0, 0.8), (34.0, 0.6)] {
                    p.fill(&Rect::new(left, top, left + inner * part, top + 4.0).to_rounded_rect(2.0), c.line);
                }
                let field = Rect::new(left, h - 20.0, right, h - 8.0);
                p.stroke(&field.inset(-0.5).to_rounded_rect(5.5), 1.0, c.line);
                p.fill(&Circle::new((right - 6.0, h - 14.0), 3.0), c.accent);
            });
        });
    });
}

pub(crate) struct Page<'a> {
    pub t: &'a Theme,
    pub w: &'a Words,
    pub c: &'a Chats,
    pub s: &'a ChatState,
    pub how: &'a crate::markdown::Reading,
    pub narrow: bool,
    /// The window's.
    pub size: (f64, f64),
    /// What the window's own buttons cover at the start and the end of its top edge.
    pub edges: (Size, Size),
}

/// What is left free around the card, and how large it gets.
const FREE: f32 = 32.0;
const MOST_HIGH: f32 = 736.0;

fn card_wide(window: f32) -> f32 {
    (window - 2.0 * FREE).min(1024.0)
}

impl Page<'_> {
    pub(crate) fn setup(&self) -> &Setup {
        &self.c.setup
    }
    pub(crate) fn word(&self, key: &str) -> String {
        self.w.t(key)
    }
    pub(crate) fn signed_in(&self) -> bool {
        self.s.account.status == AccountStatus::SignedIn
    }

    fn has(&self, section: Section) -> bool {
        if section == Section::Browser {
            return self.setup().web.there();
        }
        self.signed_in() || !of_account(section)
    }
    fn sections(&self) -> impl Iterator<Item = (Section, Pic, &'static str, &'static str)> {
        SECTIONS.into_iter().filter(|s| self.has(s.0))
    }

    pub fn draw(&self) -> Option<El<Msg>> {
        let t = self.t;
        // The account's own aren't there for a guest.
        let section = self.setup().open.map(|s| if self.has(s) { s } else { Section::General })?;
        let inside = if self.narrow {
            col()
                .grow()
                .align(Align::Stretch)
                .child(self.head())
                .child(self.tabs(section))
                .child(self.main(section))
        } else {
            row()
                .grow()
                .align(Align::Stretch)
                .child(self.aside(section))
                .child(self.main(section))
        };
        let (wide, high) = (self.size.0 as f32, self.size.1 as f32);
        // Below the window's own buttons where it would reach under them, and in the middle of the window otherwise.
        let under = if self.narrow { 0.0 } else { self.under(wide, high) };
        let (wide, high) = if self.narrow {
            (wide, high)
        } else {
            (card_wide(wide), (high - under.max(FREE) - FREE).min(MOST_HIGH))
        };
        let card = row()
            .key("settings")
            .role(Role::Dialog)
            .label(self.word("settings.page.settings"))
            .fixed()
            .size(wide, high)
            .align(Align::Stretch)
            .fill(t.background)
            .clip()
            .on_dismiss(set(Setting::Open(None)))
            .when(!self.narrow, |c| style::over(t, c).radius(16.0).border(1.0, t.border))
            .child(inside);
        Some(
            row()
                .key("settings-behind")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .center()
                .when(under > 0.0, |r| r.pt(under).pb(FREE))
                .fill(Color::BLACK.with_alpha(0.4))
                .glass(style::BEHIND)
                .child(card)
                .maybe(self.own_dialog())
                .maybe(self.local_question())
                .maybe(self.skill_question())
                .maybe(self.guest_question())
                .maybe(self.share_question())
                .maybe(self.computer_question())
                .maybe(self.everywhere_question())
                .maybe(self.pair_dialog())
                .maybe(self.plan_welcome()),
        )
    }

    /// How much to leave free above the card for the window's buttons: nothing where it doesn't reach them.
    fn under(&self, wide: f32, high: f32) -> f32 {
        let (side, top) = ((wide - card_wide(wide)) / 2.0, ((high - MOST_HIGH) / 2.0).max(FREE));
        [self.edges.0, self.edges.1]
            .into_iter()
            .filter(|b| side < b.width as f32 && top < b.height as f32)
            .fold(0.0, |most, b| most.max(b.height as f32))
    }

    /// A phone's top bar: the way back and what this is.
    fn head(&self) -> El<Msg> {
        let back = round(
            self.t,
            Pic::Back,
            19.0,
            self.word("settings.page.backToChat"),
            set(Setting::Open(None)),
        );
        let room = |wide: f32| (wide > 0.0).then(|| row().fixed().w(wide));
        row()
            .fixed()
            .h(56.0)
            .px(12.0)
            .gap(8.0)
            .moves_window()
            .maybe(room(self.edges.0.width as f32))
            .child(
                back.key("close-settings")
                    .tooltip(self.word("settings.page.backToChatEsc"))
                    .size(36.0, 36.0),
            )
            .child(
                text(self.word("settings.page.settings"))
                    .font_size(18.0)
                    .letter_spacing(style::tight(18.0))
                    .weight(600.0)
                    .truncate()
                    .grow()
                    .role(Role::Heading),
            )
            .maybe(room(self.edges.1.width as f32))
    }

    fn tabs(&self, on: Section) -> El<Msg> {
        let row = row().key("sections").gap(4.0).px(12.0).pb(8.0).scroll_x().no_bar();
        let row = row
            .fixed()
            .role(Role::Navigation)
            .label(self.word("settings.page.settingsSections"));
        col()
            .fixed()
            .align(Align::Stretch)
            .child(row.children(self.sections().map(|s| self.tab(s, on))))
            .child(ui::divider(self.t))
    }

    fn tab(&self, (id, p, name, _): (Section, Pic, &'static str, &'static str), on: Section) -> El<Msg> {
        let (t, here) = (self.t, id == on);
        let icon = (!self.narrow).then(|| pic(p, 17.0).color(if here { t.text } else { t.muted }));
        let ink = if here { t.text } else { t.text.with_alpha(0.8) };
        row()
            .key(if here { "settings-section".to_owned() } else { name.to_owned() })
            .fixed()
            .min_h(36.0)
            .gap(12.0)
            .px(if self.narrow { 14.0 } else { 12.0 })
            .radius(if self.narrow { 18.0 } else { 8.0 })
            .target()
            .role(Role::Tab)
            .label(self.word(name))
            .checked(here)
            .when(here, |r| r.fill(hover(t)))
            .hover_fill(hover(t))
            .on_press(set(Setting::Open(Some(id))))
            .maybe(icon)
            .child(
                say(self.word(name))
                    .weight(if here { 500.0 } else { 400.0 })
                    .color(ink)
                    .group_hover_color(t.text),
            )
    }

    fn aside(&self, on: Section) -> El<Msg> {
        let t = self.t;
        let title = text(self.word("settings.page.settings"))
            .font_size(18.0)
            .letter_spacing(style::tight(18.0))
            .line_height(28.0 / 18.0)
            .weight(600.0);
        let sections = col()
            .grow()
            .align(Align::Stretch)
            .scroll()
            .gap(2.0)
            .px(12.0)
            .pt(4.0)
            .pb(16.0)
            .role(Role::Navigation)
            .label(self.word("settings.page.settingsSections"))
            .children(self.sections().flat_map(|s| {
                // The account's own are under its name.
                let name = (s.0 == Section::Profile).then(|| {
                    let name = tiny(t, self.word("settings.page.groups.account"));
                    name.fixed().px(12.0).pt(16.0).pb(4.0).role(Role::Heading)
                });
                [name, Some(self.tab(s, on))].into_iter().flatten()
            }));
        row()
            .fixed()
            .w(224.0)
            .align(Align::Stretch)
            .fill(style::sections(t))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(row().fixed().px(24.0).pt(24.0).pb(12.0).child(title))
                    .child(sections),
            )
            .child(row().fixed().w(1.0).fill(t.border))
    }

    fn main(&self, on: Section) -> El<Msg> {
        let t = self.t;
        let (_, _, name, intro) = SECTIONS.into_iter().find(|s| s.0 == on).unwrap_or(SECTIONS[0]);
        let title = text(self.word(name))
            .font_size(20.0)
            .letter_spacing(style::tight(20.0))
            .line_height(1.4)
            .weight(600.0)
            .role(Role::Heading);
        let intro = text(self.word(intro)).font_size(14.0).line_height(24.0 / 14.0).color(t.muted);
        let top = if self.narrow { 24.0 } else { 28.0 };
        let trouble = self.setup().said.as_ref().map(|(bad, words)| {
            let ink = if *bad { t.danger } else { t.muted };
            say(words.clone()).color(ink).role(if *bad { Role::Alert } else { Role::Status })
        });
        let groups = match on {
            Section::General => self.general(),
            Section::Appearance => self.appearance(),
            Section::Models => self.models(),
            Section::Responses => self.responses(),
            Section::Tools => self.tools(),
            Section::Memory => self.memory(),
            Section::Knowledge => self.knowledge(),
            Section::Connectors => self.connectors(),
            Section::Voice => self.voice(),
            Section::Skills => self.skills(),
            Section::Code => self.code(),
            Section::Shortcuts => self.shortcuts(),
            Section::Browser => self.browser(),
            Section::Data => self.data(),
            Section::Profile | Section::Security | Section::Devices | Section::Usage => self.account(on),
            Section::About => self.about(),
        };
        let column = col()
            .grow()
            .align(Align::Stretch)
            .max_w(COLUMN)
            .gap(32.0)
            .px(if self.narrow { 16.0 } else { 32.0 })
            .pb(48.0)
            .child(col().align(Align::Stretch).gap(4.0).pt(top).child(title).child(intro))
            .maybe(trouble)
            .children(groups);
        let page = col()
            .key(name)
            .grow()
            .align(Align::Stretch)
            .scroll()
            // The close button's room is taken from the page, as on the website.
            .child(
                row()
                    .fixed()
                    .pe(if self.narrow { 0.0 } else { 48.0 })
                    .justify(Justify::Center)
                    .align(Align::Start)
                    .child(column),
            );
        let close = (!self.narrow).then(|| {
            round(t, Pic::Close, 18.0, self.word("settings.page.backToChat"), set(Setting::Open(None)))
                .key("close-settings")
                .tooltip(self.word("settings.page.backToChatEsc"))
                .size(36.0, 36.0)
                .fill(t.background)
                .absolute(Some(12.0), Some(12.0), None, None)
        });
        stack().grow().child(page).maybe(close)
    }

    // The pieces of a section, `settings-controls.tsx`.

    pub(crate) fn group(&self, title: Option<&str>, danger: bool, rows: Vec<El<Msg>>) -> El<Msg> {
        let t = self.t;
        let last = rows.len().saturating_sub(1);
        let lines = rows.into_iter().enumerate().map(|(i, r)| {
            let line = (i < last).then(|| ui::divider(t));
            col().align(Align::Stretch).child(r.py(16.0)).maybe(line)
        });
        let head = title.map(|key| {
            let ink = if danger { t.danger } else { t.text };
            row()
                .px(4.0)
                .child(say(self.word(key)).weight(600.0).color(ink).role(Role::Heading))
        });
        col().align(Align::Stretch).gap(8.0).maybe(head).child(
            col()
                .align(Align::Stretch)
                .px(if self.narrow { 16.0 } else { 20.0 })
                .radius(16.0)
                .border(1.0, if danger { t.danger.with_alpha(0.3) } else { t.border })
                .children(lines),
        )
    }

    pub(crate) fn what(&self, title: String, hint: Option<String>) -> El<Msg> {
        let hint = hint.map(|h| text(h).font_size(13.0).line_height(20.0 / 13.0).color(self.t.muted));
        col()
            .align(Align::Stretch)
            .gap(2.0)
            .max_w(512.0)
            .child(say(title).weight(500.0))
            .maybe(hint)
    }

    /// What a setting is at the left and its control at the right; one above the other on a phone.
    pub(crate) fn line(&self, title: String, hint: Option<String>, control: El<Msg>) -> El<Msg> {
        if self.narrow {
            return self.tall(title, hint, col().align(Align::Stretch).child(control));
        }
        row()
            .gap(32.0)
            .justify(Justify::Between)
            .child(self.what(title, hint).grow())
            .child(control.fixed())
    }

    pub(crate) fn tall(&self, title: String, hint: Option<String>, control: El<Msg>) -> El<Msg> {
        col().align(Align::Stretch).gap(12.0).child(self.what(title, hint)).child(control)
    }

    pub(crate) fn switch(&self, on: bool, name: String, press: Msg) -> El<Msg> {
        let t = self.t;
        let knob = row()
            .key("knob")
            .size(20.0, 20.0)
            .radius(10.0)
            .fill(t.background)
            .motion(Spring::snappy());
        let pill = row()
            .fixed()
            .size(44.0, 24.0)
            .px(2.0)
            .radius(12.0)
            .fill(if on { t.accent } else { t.border })
            .justify(if on { Justify::End } else { Justify::Start })
            .child(knob);
        // A finger's room is around the pill: given to the pill itself, it stretches it. On a phone the row is as wide as
        // the page, with the pill where the words start.
        row()
            .fixed()
            .align(Align::Center)
            .radius(12.0)
            .target()
            .role(Role::Switch)
            .label(name)
            .checked(on)
            .on_press(press)
            .child(pill)
    }

    /// A switch over one of the chats' settings. `label` names it when the title alone wouldn't.
    pub(crate) fn toggle(&self, title: &str, hint: &str, label: &str, name: &'static str) -> El<Msg> {
        let on = self.setup().on(self.s, name);
        let switch = self.switch(on, self.word(label), set(Setting::Set(name, json!(!on)))).key(name);
        self.line(self.word(title), Some(self.word(hint)), switch)
    }

    pub(crate) fn select(&self, name: String, choices: Vec<(String, Msg)>, on: usize) -> El<Msg> {
        style::pick(self.t, name, choices, on)
    }

    fn field(&self, field: Field, value: &str, name: String, hint: String) -> El<Msg> {
        self.blank(value, name, hint).on_input(move |s| set(Setting::Type(field, Typed(s))))
    }

    pub(crate) fn blank(&self, value: &str, name: String, hint: String) -> El<Msg> {
        style::blank(self.t, value, name, hint)
    }

    fn button(&self, key: &str, press: Setting) -> El<Msg> {
        self.press(self.word(key), set(press))
    }

    pub(crate) fn press(&self, words: String, press: Msg) -> El<Msg> {
        style::outline(self.t, words, press)
    }

    /// The question before something is deleted, in place of the button that asks it.
    fn sure(&self, yes: El<Msg>, no: &str) -> El<Msg> {
        let no = style::plain_button(self.t, self.word(no), set(Setting::Sure(false))).color(self.t.text);
        row().gap(8.0).child(no).child(yes)
    }

    // The sections.

    fn general(&self) -> Vec<El<Msg>> {
        let look = |language: &str| {
            set(Setting::Look(ChatCommand::Look {
                theme: None,
                look: None,
                language: Some(language.to_owned()),
            }))
        };
        let mut choices = vec![(self.word("common.languageMenu.automatic"), look("auto"))];
        choices.extend(LANGUAGES.map(|(id, name)| (name.to_owned(), look(id))));
        let on = LANGUAGES.iter().position(|l| l.0 == self.s.look.language).map_or(0, |i| i + 1);
        let name = self.word("common.languageMenu.label");
        let language = self
            .select(name.clone(), choices, on)
            .key("language")
            .w(if self.narrow { 224.0 } else { 160.0 });
        // The host's words and the window's change together, at the next start.
        let hint = format!(
            "{} {}",
            self.word("common.languageMenu.hint"),
            self.word("common.languageMenu.nextStart")
        );
        let language = self.line(name, Some(hint), language);

        let on = self.setup().value(self.s, "tips") != false;
        let tips = self.word("settings.page.showTips");
        let tips = self.line(
            tips.clone(),
            Some(self.word("settings.page.smallHintsNextTo")),
            self.switch(on, tips, set(Setting::Tips(!on))).key("tips"),
        );
        let computer: Vec<_> = self
            .keep_awake()
            .into_iter()
            .chain(OnSystem::ALL.iter().filter_map(|w| self.on_system(*w)))
            .chain(self.setup().missing.iter().map(|m| self.missing(*m)))
            .collect();
        let computer = (!computer.is_empty()).then(|| self.group(Some("settings.page.groups.computer"), false, computer));

        let place = self.setup().value(self.s, "location");
        let place = place.as_str().unwrap_or_default();
        let name = self.word("settings.page.yourLocation");
        let field = self
            .blank(place, name.clone(), self.word("settings.page.cityCountry"))
            .key("place")
            .grow()
            .on_commit(|s| set(Setting::Keep(Field::Place, Typed(s))));
        let clear = (!place.is_empty()).then(|| self.button("settings.page.clear", Setting::ClearPlace));
        let busy = self.setup().locating.busy;
        let detect = self.word(if busy { "settings.page.detecting" } else { "settings.page.detect" });
        let detect = style::outline(self.t, detect, Msg::Chat(Act::Locate(For::Setting)))
            .key("detect")
            .when(busy, style::pale(1.0));
        let field = row().align(Align::Stretch).gap(8.0).child(field).child(detect).maybe(clear);
        let credit = self.word("settings.page.detectLooksUpThe");
        let credit = credit.split("<link>").flat_map(|part| match part.split_once("</link>") {
            Some((link, after)) => vec![
                Span::new(link)
                    .link("https://www.openstreetmap.org/copyright".to_owned())
                    .underline(),
                Span::new(after),
            ],
            None => vec![Span::new(part)],
        });
        let credit = rich(credit.collect())
            .font_size(12.0)
            .line_height(16.0 / 12.0)
            .color(self.t.muted)
            .on_link(Msg::Link);
        let field = col().max_w(448.0).align(Align::Stretch).gap(6.0).child(field).child(credit);
        let about = self.word("settings.page.forQuestionsAboutWeather");
        let about = match self.setup().locating.trouble(self.w) {
            Some(trouble) => format!("{about} {trouble}"),
            None => about,
        };
        let place = self.tall(name, Some(about), field);

        let state = self.s.server_error.clone().unwrap_or_else(|| self.word("settings.page.connected"));
        let again = self.press(self.word("settings.page.reconnect"), run(ChatCommand::ModelsRefresh));
        let server = self.line(self.word("settings.page.modelServer"), Some(state), again);
        let reset = self.line(
            self.word("settings.page.resetSettings"),
            Some(self.word("settings.page.putEverySettingExcept")),
            self.button("settings.page.resetToDefaults", Setting::Reset).key("reset"),
        );
        self.policy()
            .into_iter()
            .chain([self.group(Some("settings.page.groups.look"), false, vec![language, tips])])
            .chain(computer)
            .chain([
                self.group(Some("settings.page.groups.context"), false, vec![place]),
                self.group(Some("settings.page.groups.connection"), false, vec![server]),
                self.group(Some("settings.page.groups.reset"), true, vec![reset]),
            ])
            .collect()
    }

    /// A theme to pick: its picture, and its name under it.
    fn theme(&self, id: &str, on: bool, picture: El<Msg>, name: El<Msg>, said: String, pick: Msg) -> El<Msg> {
        let t = self.t;
        let ring = if on { t.text } else { t.border };
        let edge = |by: f32| row().absolute(Some(by), Some(by), Some(by), Some(by));
        let picture = stack()
            .w_full()
            .child(picture.radius(12.0).clip())
            .child(edge(0.0).radius(12.0).border(1.0, ring))
            .maybe(on.then(|| edge(-2.0).radius(14.0).border(2.0, t.text.with_alpha(0.15))));
        col()
            .key(format!("theme-{id}"))
            .share(1.0)
            .align(Align::Stretch)
            .gap(if matches!(id, "system" | "light" | "dark") { 8.0 } else { 6.0 })
            .radius(12.0)
            .target()
            .role(Role::RadioButton)
            .label(said)
            .checked(on)
            .on_press(pick)
            .child(picture)
            .child(name)
    }

    /// System, light and dark, side by side in a room this wide.
    pub(crate) fn plain_themes(&self, room: f32) -> El<Msg> {
        let (t, look) = (self.t, &self.s.look);
        // The pictures are 16 to 10.
        let high = (room - 24.0) / 3.0 * 0.625;
        let both =
            stack()
                .w_full()
                .h_full()
                .child(preview(LIGHT))
                .child(canvas(dark_half).absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0)));
        let plain = [
            ("system", Pic::Monitor, "settings.page.themes.system", both),
            ("light", Pic::Sun, "settings.page.themes.light", preview(LIGHT)),
            ("dark", Pic::Moon, "settings.page.themes.dark", preview(DARK)),
        ];
        let plain = plain.map(|(id, p, key, picture)| {
            let on = look.look.is_none() && look.theme == id;
            let weight = if on { 500.0 } else { 400.0 };
            let name = row()
                .gap(6.0)
                .px(2.0)
                .child(pic(p, 14.0).color(t.muted))
                .child(
                    say(self.word(key))
                        .weight(weight)
                        .color(if on { t.text } else { t.text.with_alpha(0.8) }),
                );
            self.theme(id, on, picture.h(high), name, self.word(key), self.look(Some(id), None))
        });
        row()
            .align(Align::Start)
            .max_w(room)
            .gap(12.0)
            .role(Role::RadioGroup)
            .label(self.word("settings.page.theme"))
            .children(plain)
    }

    /// Wears a built-in look, or a theme of its own by its name.
    pub(crate) fn look(&self, theme: Option<&str>, look: Option<String>) -> Msg {
        set(Setting::Look(ChatCommand::Look {
            theme: theme.map(str::to_owned),
            look: Some(look),
            language: None,
        }))
    }

    /// What a theme of ours is called.
    pub(crate) fn palette(&self, id: &str) -> String {
        self.w.say("settings.page.palettes", &[("id", camel(id).as_str().into())])
    }

    fn appearance(&self) -> Vec<El<Msg>> {
        let t = self.t;
        let look = &self.s.look;
        // The pictures are 16 to 10, in what the panel leaves them.
        let wide = self.size.0 as f32;
        let panel = if self.narrow { wide } else { (wide - 64.0).min(1024.0) - 225.0 };
        let room = panel.min(COLUMN) - if self.narrow { 66.0 } else { 106.0 };
        let high = |across: f32| (room.min(512.0) - 12.0 * (across - 1.0)) / across * 0.625;

        let name = self.word("settings.page.theme");
        let first = self.plain_themes(room.min(512.0));

        let across = if self.narrow { 2 } else { 4 };
        let own = ["light", "dark"].map(|base| {
            let all: Vec<_> = self.s.themes.iter().filter(|p| p.name.is_none() && p.base == base).collect();
            let title = self.w.say("settings.page.paletteGroups", &[("base", base.into())]);
            let rows = all.chunks(across).map(|some| {
                let cells = some.iter().map(|p| {
                    let on = look.look.as_ref() == Some(&p.id);
                    let of = |name: &str| style::hex(p.colors.get(name)).unwrap_or(t.border);
                    let picture = preview(Small {
                        page: of("background"),
                        side: of("sidebar"),
                        line: of("border"),
                        bubble: of("accent-soft"),
                        accent: of("accent"),
                    });
                    let said = self.palette(&p.id);
                    let ink = if on { t.text } else { t.text.with_alpha(0.8) };
                    let name = say(said.clone()).px(2.0).weight(if on { 500.0 } else { 400.0 }).color(ink);
                    let (id, picture) = (p.id.clone(), picture.h(high(across as f32)));
                    self.theme(&p.id, on, picture, name, said, self.look(None, Some(id.clone())))
                        .on_hover(move |over| set(Setting::Try(over.then(|| id.clone()))))
                });
                let rest = (some.len()..across).map(|_| row().share(1.0));
                row().align(Align::Start).gap(12.0).children(cells).children(rest)
            });
            let group = col()
                .align(Align::Stretch)
                .gap(12.0)
                .role(Role::RadioGroup)
                .label(title.clone())
                .children(rows);
            col()
                .align(Align::Stretch)
                .max_w(512.0)
                .gap(8.0)
                .pt(20.0)
                .child(tiny(t, title))
                .child(group)
        });
        let all = col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(first)
            .children(own.into_iter().filter(|_| !self.s.themes.is_empty()))
            .maybe(self.plugin_themes());
        vec![self.group(None, false, vec![self.tall(name, None, all)])]
    }

    /// Those of the turned-on plugins, under ours.
    fn plugin_themes(&self) -> Option<El<Msg>> {
        let t = self.t;
        let all: Vec<_> = self.s.themes.iter().filter_map(|p| Some((p, p.name.as_ref()?))).collect();
        if all.is_empty() {
            return None;
        }
        let across = if self.narrow { 2 } else { 3 };
        let rows = all.chunks(across).map(|some| {
            let cells = some.iter().map(|(p, name)| {
                let on = self.s.look.look.as_ref() == Some(&p.id);
                let (page, accent) = if p.base == "dark" {
                    (0x21_21_21, 0xec_ec_ec)
                } else {
                    (0xff_ff_ff, 0x0d_0d_0d)
                };
                let half = |of: &str, otherwise: u32| {
                    let color = style::hex(p.colors.get(of)).unwrap_or(style::rgb(otherwise));
                    row().w(14.0).h(14.0).fill(color)
                };
                let two = row()
                    .child(half("background", page))
                    .child(half("accent", accent))
                    .radius(7.0)
                    .clip()
                    .border(1.0, t.border);
                let look = ChatCommand::Look {
                    theme: None,
                    look: Some(Some(p.id.clone())),
                    language: None,
                };
                let cell = row()
                    .key(format!("theme-{}", p.id))
                    .share(1.0)
                    .gap(8.0)
                    .px(12.0)
                    .py(10.0)
                    .radius(12.0)
                    .border(1.0, if on { t.text } else { t.border })
                    .target()
                    .role(Role::RadioButton)
                    .label((*name).clone())
                    .checked(on)
                    .on_press(set(Setting::Look(look)))
                    .child(two.fixed())
                    .child(say((*name).clone()).weight(if on { 500.0 } else { 400.0 }).truncate());
                cell.when(!on, |c| c.hover_fill(hover(t)))
            });
            let rest = (some.len()..across).map(|_| row().share(1.0));
            row().gap(12.0).children(cells).children(rest)
        });
        let group = col()
            .align(Align::Stretch)
            .max_w(448.0)
            .gap(12.0)
            .role(Role::RadioGroup)
            .label(self.word("settings.page.pluginThemes"))
            .children(rows);
        Some(group)
    }

    fn slide(&self, name: &str, value: f64, range: (f64, f64), step: f64, to: impl Fn(f64) -> Msg + Clone + 'static) -> El<Msg> {
        let slider = ui::slider(self.t, self.word(name), value, range, step, to);
        // As high as a browser's (16), with the room a hand needs around it.
        let slider = slider.h(32.0).margin(-8.0, 0.0, -8.0, 0.0);
        if self.narrow { slider } else { slider.w(256.0) }
    }

    fn responses(&self) -> Vec<El<Msg>> {
        let setup = self.setup();
        let prompt = setup.value(self.s, "systemPrompt");
        let typed = setup.typed(Field::Prompt).or(prompt.as_str()).unwrap_or_default();
        let name = self.word("settings.page.systemPrompt");
        let field = self
            .field(Field::Prompt, typed, name.clone(), self.word("settings.page.none"))
            .key("prompt")
            .multiline()
            .spelled()
            .min_h(142.0)
            .max_h(320.0);
        let prompt = self.tall(name, Some(self.word("settings.page.optionalInstructionsSentAt")), field);

        let with = |key: &str| set(Setting::Set("sendKey", json!(key)));
        let with_enter = if cfg!(target_os = "macos") {
            "settings.page.enter2"
        } else {
            "settings.page.ctrlEnter"
        };
        let choices = vec![
            (self.word("settings.page.enter"), with("enter")),
            (self.word(with_enter), with("mod-enter")),
        ];
        let on = usize::from(setup.value(self.s, "sendKey") == "mod-enter");
        let name = self.word("settings.page.sendWith");
        let send = self
            .select(name.clone(), choices, on)
            .key("send-with")
            .w(if self.narrow { 176.0 } else { 120.0 });
        let send = self.line(name, Some(self.word("settings.page.whichKeySendsA")), send);

        let heat = setup.value(self.s, "temperature").as_f64().unwrap_or_default();
        let to = |v: f64| set(Setting::Set("temperature", json!((v * 10.0).round() / 10.0)));
        let slider = self
            .slide("settings.page.temperature2", heat, (0.0, 1.5), 0.1, to)
            .key("temperature");
        let title = self
            .w
            .say("settings.page.temperature", &[("value", format!("{heat:.1}").as_str().into())]);
        let heat = self.line(title, Some(self.word("settings.page.lowerIsMoreFocused")), slider);

        let longest = setup.value(self.s, "maxTokens").as_i64().unwrap_or_default().to_string();
        let field = self
            .blank(&longest, self.word("settings.page.maxTokens"), String::new())
            .key("length")
            .when(!self.narrow, |f| f.w(160.0))
            .on_commit(|s| set(Setting::Keep(Field::Length, Typed(s))));
        let hint = self.word("settings.page.upperLimitOnTokens");
        let longest = self.line(self.word("settings.page.maxReplyLength"), Some(hint), field);
        vec![
            self.group(Some("settings.page.groups.instructions"), false, vec![prompt]),
            self.group(Some("settings.page.groups.replies"), false, vec![send, heat, longest]),
        ]
    }

    fn tools(&self) -> Vec<El<Msg>> {
        let setup = self.setup();
        let web = vec![
            self.toggle(
                "settings.page.automaticWebSearch",
                "settings.page.theModelSearchesThe",
                "settings.page.letTheModelDecide",
                "autoSearch",
            ),
            self.engine(),
            self.toggle(
                "settings.page.readLinkedPages",
                "settings.page.whenAMessageHas",
                "settings.page.readLinkedPages",
                "readLinks",
            ),
            self.toggle(
                "settings.page.citationNumbers",
                "settings.page.show12After",
                "settings.page.showCitationNumbersAnd",
                "citations",
            ),
        ];
        let rounds = setup.value(self.s, "toolRounds").as_f64().unwrap_or(ROUNDS);
        let to = |v: f64| set(Setting::Set("toolRounds", json!(v.round() as i64)));
        let slider = self
            .slide("settings.page.toolRoundsPerMessage2", rounds, (1.0, MOST_ROUNDS), 1.0, to)
            .key("rounds");
        let title = self
            .w
            .say("settings.page.toolRoundsPerMessage", &[("value", (rounds.round() as usize).into())]);
        let mut answers = vec![
            self.toggle(
                "settings.page.visualAnswers",
                "settings.page.theModelAnswersWith",
                "settings.page.letTheModelAnswer",
                "visuals",
            ),
            self.line(title, Some(self.word("settings.page.howManyRoundsOf")), slider),
        ];
        if !setup.no_python {
            let python = self.toggle(
                "settings.page.runPython",
                "settings.page.theModelWritesPython",
                "settings.page.letTheModelRun",
                "codeTool",
            );
            answers.insert(1, python);
        }
        let computer = self.toggle(
            "settings.page.computerAccess",
            "settings.page.theModelCanRun",
            "settings.page.computerAccess",
            "computerAccess",
        );
        let mut controls = vec![computer];
        if setup.on(self.s, "computerAccess") {
            controls.extend(self.screen_control());
        }
        controls.push(self.allowed());
        vec![
            self.group(Some("settings.page.groups.web"), false, web),
            self.group(Some("settings.page.groups.answers"), false, answers),
            self.group(Some("settings.page.groups.computer"), false, controls),
        ]
    }

    /// `search-backend-settings.tsx`
    fn engine(&self) -> El<Msg> {
        let (t, w, setup) = (self.t, self.w, self.setup());
        let title = self.word("settings.searchBackend.searchWith");
        let Some(all) = &setup.engines else {
            return self.tall(title, None, tiny(t, self.word("settings.searchBackend.desktopDefault")));
        };
        let account = self.signed_in() && !self.s.account.off.iter().any(|o| o == "providers");
        let hint = match &all.engine {
            None => self.word("settings.searchBackend.desktopDefault"),
            Some(e) if e.kind == "searxng" => {
                let host = e
                    .hint
                    .split_once("://")
                    .map_or(e.hint.as_str(), |h| h.1)
                    .split('/')
                    .next()
                    .unwrap_or_default();
                let key = match e.place {
                    Kept::Device => "settings.searchBackend.searchingWithOwnSearxng",
                    Kept::Account => "settings.searchBackend.accountSearxng",
                };
                w.say(key, &[("host", host.into())])
            }
            Some(e) => {
                let kind = all.kinds.get(&e.kind);
                let (label, price) = kind.map_or((e.kind.as_str(), ""), |k| (k.label.as_str(), k.price.as_str()));
                match e.place {
                    Kept::Device => format!(
                        "{} {label} {} {label} {}",
                        self.word("settings.searchBackend.searchingWith"),
                        self.word("settings.searchBackend.onYourOwnKey"),
                        w.say("settings.searchBackend.charges", &[("price", price.into())]),
                    ),
                    Kept::Account => {
                        let args = [("label", label.into()), ("hint", (&e.hint).into()), ("price", price.into())];
                        w.say("settings.searchBackend.accountKey", &args)
                    }
                }
            }
        };
        let choice = setup.choice();
        let mut kinds: Vec<(Option<&str>, String)> = vec![
            (None, self.word("settings.searchBackend.neuralgtrSearch")),
            (Some("searxng"), self.word("settings.searchBackend.yourOwnSearxng")),
        ];
        kinds.extend(all.kinds.iter().map(|(id, k)| (Some(id.as_str()), k.label.clone())));
        let on = kinds.iter().position(|k| k.0 == choice).unwrap_or(0);
        let choices = kinds
            .into_iter()
            .map(|(id, name)| (name, set(Setting::Engine(id.map(str::to_owned)))))
            .collect();
        let select = self
            .select(self.word("settings.searchBackend.searchBackend"), choices, on)
            .key("engine")
            // Of the fields' size, as this one is where they are.
            .min_h(42.0)
            .px(18.0)
            .w(192.0);

        let changed = setup.engine_changed(account) && !setup.saving;
        let preset = choice.and_then(|c| all.kinds.get(c));
        let used = all.engine.as_ref().filter(|e| Some(e.kind.as_str()) == choice);
        let field = match (choice, preset) {
            (Some("searxng"), _) => {
                let hint = match used.filter(|e| e.place == Kept::Account) {
                    Some(e) => w.say("settings.searchBackend.addressSavedTypeTo", &[("host", (&e.hint).into())]),
                    None => self.word("settings.searchBackend.searxngAddressPlaceholder"),
                };
                let typed = setup.typed(Field::Address).unwrap_or_default();
                Some(
                    self.field(Field::Address, typed, self.word("settings.searchBackend.searxngAddress"), hint)
                        .key("address"),
                )
            }
            (_, Some(k)) => {
                let name = w.say("settings.searchBackend.apiKey", &[("label", (&k.label).into())]);
                let hint = if used.is_some() {
                    self.word("settings.searchBackend.keySavedPasteTo")
                } else {
                    name.clone()
                };
                let typed = setup.typed(Field::Key).unwrap_or_default();
                Some(self.field(Field::Key, typed, name, hint).key("engine-key").secret())
            }
            _ => None,
        };
        let field = field
            .map(|f| if changed { f.on_submit(set(Setting::SaveEngine)) } else { f })
            .map(El::grow);
        let save = self.button("settings.searchBackend.save", Setting::SaveEngine).key("save-engine");
        let save = style::off(save, !changed, 0.4);
        let form = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(select.w_full()).maybe(field).child(save)
        } else {
            // As tall as a field to type in, which some of these services need.
            row()
                .align(Align::Stretch)
                .gap(8.0)
                .child(select.fixed().w(192.0).min_h(42.0))
                .maybe(field.map(El::grow))
                .child(save)
        };

        let keep = (account && choice.is_some()).then(|| {
            let name = self.word("settings.searchBackend.keepInMyAccount");
            let hint = self.word(if setup.keep {
                "settings.searchBackend.keptInAccount"
            } else {
                "settings.searchBackend.keptOnThisDevice"
            });
            row()
                .gap(12.0)
                .child(col().grow().align(Align::Stretch).child(say(name.clone())).child(tiny(t, hint)))
                .child(
                    self.switch(setup.keep, name, set(Setting::KeepInAccount(!setup.keep)))
                        .key("keep-in-account"),
                )
        });
        let note = (choice == Some("searxng")).then(|| tiny(t, self.word("settings.searchBackend.searxngNoteDesktop")));
        let get = preset.map(|k| {
            let get = [
                self.word("settings.searchBackend.getA"),
                k.label.clone(),
                self.word("settings.searchBackend.key"),
            ]
            .join(" ");
            rich(vec![
                Span::new(format!("{}. ", k.price)),
                Span::new(get).link(k.keys_url.clone()).underline(),
            ])
            .font_size(12.0)
            .line_height(20.0 / 12.0)
            .color(t.muted)
        });
        let trouble = setup
            .engine_trouble
            .as_ref()
            .map(|e| say(e.clone()).color(style::red(t)).role(Role::Alert));
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(form)
            .maybe(keep)
            .maybe(note)
            .maybe(get)
            .maybe(used.filter(|e| e.until_quit).map(|_| self.until_quit()))
            .maybe(trouble);
        self.tall(title, Some(hint), inside)
    }

    fn category(&self, id: &str) -> String {
        self.w.say("settings.memory.categoryName", &[("id", id.into())])
    }

    fn categories(&self, on: &str, to: impl Fn(&'static str) -> Msg) -> El<Msg> {
        let choices = CATEGORIES.map(|id| (self.category(id), to(id))).into();
        let on = CATEGORIES.iter().position(|c| *c == on).unwrap_or(CATEGORIES.len() - 1);
        self.select(self.word("settings.memory.category"), choices, on)
    }

    /// The chats a memory is used in: all of them, or a project's.
    fn scope(&self, on: Option<&String>, to: impl Fn(Option<String>) -> Msg) -> Option<El<Msg>> {
        let projects = &self.s.projects;
        let mut choices = vec![(self.word("settings.memory.allChats"), to(None))];
        choices.extend(projects.iter().map(|p| (p.name.clone(), to(Some(p.id.clone())))));
        let at = projects.iter().position(|p| Some(&p.id) == on).map_or(0, |i| i + 1);
        let used = (!projects.is_empty() || on.is_some()).then(|| self.word("settings.memory.usedIn"));
        used.map(|name| self.select(name, choices, at))
    }

    /// `memory-settings.tsx`
    fn memory(&self) -> Vec<El<Msg>> {
        let (t, w, setup) = (self.t, self.w, self.setup());
        let all = &self.s.memories;
        let mut rows = vec![self.toggle(
            "settings.memory.rememberThingsAboutMe",
            "settings.memory.theAssistantSavesLasting",
            "settings.memory.rememberThingsAboutMe",
            "memory",
        )];
        if self.signed_in() && self.s.account.sync.status != "off" {
            let device = setup.value(self.s, "memorySync") == "device";
            let to = |place: &str| set(Setting::Set("memorySync", json!(place)));
            let choices = vec![
                (self.word("settings.memory.inMyAccount"), to("account")),
                (self.word("settings.memory.onlyOnEachDevice"), to("device")),
            ];
            let hint = if device {
                "settings.memory.keepMemoriesDeviceHint"
            } else {
                "settings.memory.keepMemoriesAccountHint"
            };
            let name = self.word("settings.memory.keepMemories");
            let select = self.select(name.clone(), choices, usize::from(device)).key("memory-sync");
            rows.push(self.line(name, Some(self.word(hint)), select));
        }
        rows.push(self.toggle(
            "settings.memory.referenceEarlierChats",
            "settings.memory.whenYouMentionAn",
            "settings.memory.referenceEarlierChats",
            "chatRecall",
        ));

        let typed = setup.typed(Field::Fact).unwrap_or_default();
        let field = self
            .field(
                Field::Fact,
                typed,
                self.word("settings.memory.newMemory"),
                self.word("settings.memory.addSomethingToRemember"),
            )
            .key("new-memory")
            .spelled()
            .grow()
            .on_submit(set(Setting::Remember));
        let category = self
            .categories(setup.category.unwrap_or("other"), |id| set(Setting::Category(id)))
            .key("category");
        let scope = self.scope(setup.project.as_ref(), |p| set(Setting::For(p))).map(|s| s.key("scope"));
        let add = self
            .pictured(Pic::Plus, "settings.memory.add", 4.0, set(Setting::Remember))
            .key("remember");
        let add = style::off(add, typed.trim().is_empty(), 0.4);
        let choose = row().gap(8.0).wrap().child(category).maybe(scope).child(add);
        let form = if self.narrow {
            col().align(Align::Stretch).gap(8.0).child(field).child(choose)
        } else {
            row().gap(8.0).child(field).child(choose.fixed())
        };
        let mut inside = col().align(Align::Stretch).gap(12.0).child(form);
        if all.is_empty() {
            inside = inside.child(say(self.word("settings.memory.nothingRememberedYetTell")).color(t.muted));
        } else {
            let query = setup.typed(Field::Query).unwrap_or_default();
            if all.len() > 8 {
                let name = self.word("settings.memory.searchMemories");
                inside = inside.child(self.field(Field::Query, query, name.clone(), name).key("find-memory"));
            }
            inside = inside.children(self.remembered(query)).child(self.forget(all.len()));
        }
        let count = w.say(
            "settings.memory.ofPinnedMemoriesAre",
            &[("length", all.len().into()), ("maxMemories", MEMORIES.into())],
        );
        rows.push(self.tall(self.word("settings.memory.whatTheAssistantRemembers"), Some(count), inside));
        vec![self.group(None, false, rows)]
    }

    /// The memories with these words, by what they are about.
    fn remembered(&self, query: &str) -> Vec<El<Msg>> {
        let t = self.t;
        let wanted = query.trim().to_lowercase();
        let found: Vec<&Memory> = self.s.memories.iter().filter(|m| m.text.to_lowercase().contains(&wanted)).collect();
        if found.is_empty() {
            return vec![say(self.w.say("settings.memory.noMemoryMatches", &[("query", query.into())])).color(t.muted)];
        }
        let when = |m: &Memory| m.extra.get("updatedAt").and_then(Value::as_i64).unwrap_or(m.created_at);
        let group = |id: &&str| {
            let of = |m: &&&Memory| m.category.as_deref().unwrap_or("other") == *id;
            let mut some: Vec<&Memory> = found.iter().filter(of).copied().collect();
            some.sort_by_key(|m| (!m.pinned, std::cmp::Reverse(when(m))));
            (!some.is_empty()).then(|| {
                let name = self.category(id);
                let rows = some.iter().enumerate().map(|(i, m)| {
                    let line = (i > 0).then(|| ui::divider(t));
                    col().align(Align::Stretch).maybe(line).child(self.fact(m))
                });
                let list = col()
                    .align(Align::Stretch)
                    .radius(12.0)
                    .border(1.0, t.border)
                    .role(Role::List)
                    .label(name.clone());
                col()
                    .align(Align::Stretch)
                    .gap(6.0)
                    .child(label(t, name).role(Role::Heading))
                    .child(list.children(rows))
            })
        };
        CATEGORIES.iter().filter_map(group).collect()
    }

    fn fact(&self, m: &Memory) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let change = |text, category, pinned, project| {
            run(ChatCommand::MemoryChange {
                id: m.id.clone(),
                text,
                category,
                pinned,
                project,
            })
        };
        let small = |p, name: String, press| round(t, p, 15.0, name, press).size(27.0, 27.0).radius(6.0);
        if self.setup().changing.as_ref() == Some(&m.id) {
            let typed = self.setup().typed(Field::Changed).unwrap_or_default();
            let field = self
                .field(Field::Changed, typed, self.word("settings.memory.editMemory"), String::new())
                .key("change-memory")
                .multiline()
                .spelled()
                .min_h(62.0)
                .on_submit(set(Setting::Changed));
            let category = self.categories(m.category.as_deref().unwrap_or("other"), |id| {
                change(None, Some(id.to_owned()), None, None)
            });
            let scope = self.scope(m.project_id.as_ref(), |p| change(None, None, None, Some(p)));
            let under = row()
                .gap(8.0)
                .wrap()
                .child(category)
                .maybe(scope)
                .child(spacer())
                .child(small(Pic::Close, self.word("settings.memory.cancel"), set(Setting::Change(None))))
                .child(small(Pic::Check, self.word("settings.memory.save"), set(Setting::Changed)).key("save-memory"));
            return col()
                .align(Align::Stretch)
                .gap(8.0)
                .px(12.0)
                .py(10.0)
                .role(Role::ListItem)
                .on_dismiss(set(Setting::Change(None)))
                .child(field)
                .child(under);
        }
        let project = m.project_id.as_ref().map(|id| {
            let known = self.s.projects.iter().find(|p| p.id == *id);
            match known {
                Some(p) => w.say("settings.memory.meta.onlyIn", &[("project", (&p.name).into())]),
                None => self.word("settings.memory.meta.deletedProject"),
            }
        });
        let by = if m.extra.get("source").is_some_and(|s| s == "manual") {
            "settings.memory.meta.manual"
        } else {
            "settings.memory.meta.fromChat"
        };
        let uses = m.extra.get("uses").and_then(Value::as_u64).filter(|n| *n > 0);
        let used = uses.map(|n| w.say("settings.memory.meta.used", &[("count", (n as usize).into())]));
        let about = [
            m.pinned.then(|| self.word("settings.memory.meta.pinned")),
            Some(self.word(by)),
            project,
            used,
        ];
        let about = about.into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let named = |key: &str| w.say(key, &[("text", (&m.text).into())]);
        let pin = named(if m.pinned { "settings.memory.unpin" } else { "settings.memory.pin" });
        let ink = if m.pinned { t.text } else { t.muted };
        row()
            .key(format!("memory-{}", m.id))
            .align(Align::Start)
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .role(Role::ListItem)
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(2.0)
                    .child(say(m.text.clone()).selectable(true))
                    .child(tiny(t, about)),
            )
            .child(
                row()
                    .fixed()
                    .child(
                        small(Pic::Pin, pin, change(None, None, Some(!m.pinned), None))
                            .color(ink)
                            .checked(m.pinned)
                            .tooltip(self.word(if m.pinned {
                                "settings.memory.unpin2"
                            } else {
                                "settings.memory.pinAlwaysUsedNever"
                            })),
                    )
                    .child(
                        small(
                            Pic::Edit,
                            named("settings.memory.edit"),
                            set(Setting::Change(Some((m.id.clone(), m.text.clone())))),
                        )
                        .tooltip(self.word("settings.memory.edit2")),
                    )
                    .child(
                        small(
                            Pic::Trash,
                            named("settings.memory.forget"),
                            run(ChatCommand::MemoryDelete { id: m.id.clone() }),
                        )
                        .tooltip(self.word("settings.memory.forget2")),
                    ),
            )
    }

    fn forget(&self, count: usize) -> El<Msg> {
        let export = self.button("settings.memory.exportMemories", Setting::Memories);
        let row = row().gap(8.0).wrap().child(export);
        if !self.setup().sure {
            return row.child(
                self.button("settings.memory.forgetEverything", Setting::Sure(true))
                    .key("forget-all"),
            );
        }
        let yes = self.w.say("settings.memory.forgetAll", &[("length", count.into())]);
        let danger = self.t.danger;
        let yes = self
            .press(yes, set(Setting::ForgetAll))
            .key("forget-sure")
            .border(1.0, danger)
            .color(danger);
        row.child(yes).child(self.button("settings.memory.cancel", Setting::Sure(false)))
    }

    /// Keeping the computer awake: there once the main process said how it is.
    fn keep_awake(&self) -> Option<El<Msg>> {
        const MODES: [&str; 3] = ["working", "display", "off"];
        let mode = self.setup().awake.as_deref()?;
        let word = |key: &str| self.word(&format!("settings.keepAwake.{key}"));
        let on = MODES.iter().position(|m| *m == mode).unwrap_or_default();
        let choices = MODES.map(|m| (word(m), set(Setting::Awake(m)))).to_vec();
        let pick = self
            .select(word("title"), choices, on)
            .key("keep-awake")
            .w(if self.narrow { 256.0 } else { 224.0 })
            .radius(19.0);
        let hint = word(if self.setup().not_awake { "couldntSave" } else { "hint" });
        Some(self.line(word("title"), Some(hint), pick))
    }

    /// There once the app said how it is, which it does only where this copy needs it.
    fn on_system(&self, what: OnSystem) -> Option<El<Msg>> {
        let (on, failed) = self.setup().on_system[what as usize];
        let on = on?;
        let (key, name, hint) = match what {
            OnSystem::Login => ("at-login", "settings.startAtLogin.title", "settings.startAtLogin.hint"),
            OnSystem::Menu => ("in-menu", "settings.inMenu.title", "settings.inMenu.hint"),
            OnSystem::EngineLock => ("engine-lock", "settings.engineLock.title", "settings.engineLock.hint"),
            OnSystem::EngineOutside => ("engine-outside", "settings.engineLock.title", "settings.engineLock.flatpak"),
        };
        let hint = self.word(if failed { "settings.keepAwake.couldntSave" } else { hint });
        let name = self.word(name);
        let switch = self.switch(on, name.clone(), set(Setting::System(what, !on))).key(key);
        Some(self.line(name, Some(hint), switch))
    }

    /// What can't be done here, and what to install for it.
    fn missing(&self, what: Missing) -> El<Msg> {
        let (name, hint) = match what {
            Missing::Sound => ("settings.missing.sound", "settings.missing.soundHint"),
            Missing::Spelling => ("settings.missing.spelling", "settings.missing.spellingHint"),
        };
        self.what(self.word(name), Some(self.word(hint)))
    }

    /// The daily count of this copy (docs/product/analytics.md#app-installs), where the main process makes one.
    fn counting(&self) -> Option<El<Msg>> {
        let on = self.setup().counted?;
        let name = self.word("settings.page.analytics");
        let switch = self.switch(on, name.clone(), set(Setting::Counted(!on))).key("counting");
        let failed = self.setup().uncounted.then(|| {
            text(self.word("settings.page.analyticsFailed"))
                .font_size(13.0)
                .line_height(20.0 / 13.0)
                .color(self.t.danger)
                .role(Role::Status)
        });
        let row = self.line(name, Some(self.word("settings.page.analyticsDesktop")), switch);
        let row = col().align(Align::Stretch).gap(4.0).child(row).maybe(failed);
        Some(self.group(Some("settings.page.groups.privacy"), false, vec![row]))
    }

    fn data(&self) -> Vec<El<Msg>> {
        let (t, w, setup) = (self.t, self.w, self.setup());
        let mut groups = Vec::new();
        if self.signed_in() {
            let mut rows = vec![self.features()];
            if self.s.account.sync.status != "off" {
                rows.push(self.sync());
            }
            groups.push(self.group(Some("settings.page.groups.account"), false, rows));
        }
        groups.extend(self.counting());
        let saved = self.s.listed().len();
        let export = self.line(
            self.word("settings.page.exportChats"),
            Some(w.say("settings.page.downloadAllSavedChats", &[("length", saved.into())])),
            self.button("settings.page.exportAllChats", Setting::Backup)
                .key("backup")
                .when(saved == 0, style::pale(0.4)),
        );
        let said = setup.added.map(|a| {
            let words = match a.added {
                0 => self.word("settings.page.alreadyHere"),
                n => w.say("settings.page.imported", &[("count", n.into())]),
            };
            tiny(t, words).role(Role::Status)
        });
        let import = self.button("settings.page.importChats2", Setting::Pick).key("import");
        let end = if self.narrow { Align::Stretch } else { Align::End };
        let import = self.line(
            self.word("settings.page.importChats"),
            Some(self.word("settings.page.bringChatsOverFrom")),
            col().align(end).gap(8.0).child(import).maybe(said),
        );
        let mine = self.signed_in().then(|| self.export_account());
        let backups = [export, import].into_iter().chain(mine).collect();
        groups.push(self.group(Some("settings.page.groups.backups"), false, backups));

        let delete = if setup.sure {
            let yes = style::main_button(t, self.word("settings.page.deleteAllChats"), set(Setting::DeleteAll));
            self.sure(yes.key("delete-sure").fill(t.danger).color(Color::WHITE), "settings.page.cancel")
        } else {
            self.button("settings.page.deleteAllChats2", Setting::Sure(true))
                .key("delete-all")
                .color(t.danger)
        };
        let synced = self.s.account.sync.status != "off";
        let hint = if synced {
            "settings.page.removesEveryChatFrom"
        } else {
            "settings.page.removesEveryChatFrom2"
        };
        let delete = self.line(self.word("settings.page.deleteAllChats"), Some(self.word(hint)), delete);
        let account = self.signed_in().then(|| self.delete_account()).flatten();
        let delete = std::iter::once(delete).chain(account).collect();
        groups.push(self.group(Some("settings.page.groups.danger"), true, delete));
        groups
    }

    fn features(&self) -> El<Msg> {
        let account = &self.s.account;
        let rows = FEATURES.map(|id| {
            let name = self.w.say("settings.page.accountFeature", &[("id", id.into())]);
            let hint = self.w.say("settings.page.accountFeatureHint", &[("id", id.into())]);
            let on = !account.off.iter().any(|o| o == id);
            let press = run(ChatCommand::AccountFeature {
                feature: id.to_owned(),
                on: !on,
            });
            row()
                .gap(24.0)
                .child(
                    col()
                        .grow()
                        .align(Align::Stretch)
                        .child(say(name.clone()))
                        .child(tiny(self.t, hint).line_height(20.0 / 12.0)),
                )
                .child(self.switch(on, name, press).key(format!("feature-{id}")))
        });
        let error = account
            .error
            .as_ref()
            .map(|e| tiny(self.t, e.clone()).color(self.t.danger).role(Role::Alert));
        let hint = self.w.say("settings.page.signedInToThese", &[("host", (&account.host).into())]);
        let inside = col().align(Align::Stretch).gap(12.0).children(rows).maybe(error);
        self.tall(self.word("settings.page.throughYourAccount"), Some(hint), inside)
    }

    fn sync(&self) -> El<Msg> {
        let (w, sync) = (self.w, &self.s.account.sync);
        let state = match (sync.status.as_str(), sync.at) {
            ("syncing", _) => self.word("settings.page.sync.syncing"),
            ("error", _) => {
                let error = sync.error.clone().unwrap_or_default();
                w.say("settings.page.sync.failed", &[("error", (&error).into())])
            }
            (_, None) => self.word("settings.page.sync.never"),
            (_, Some(at)) => {
                let ago = self.ago(at);
                match &sync.usage {
                    Some(u) => {
                        let args = [
                            ("ago", (&ago).into()),
                            ("items", (u.items as usize).into()),
                            ("size", (&u.size).into()),
                        ];
                        w.say("settings.page.sync.syncedWithSize", &args)
                    }
                    None => w.say("settings.page.sync.synced", &[("ago", (&ago).into())]),
                }
            }
        };
        let args = [("state", state.as_str().into()), ("tooBig", (sync.too_big as usize).into())];
        let hint = w.say("settings.page.yourChatsProjectsMemories", &args);
        let now = self.press(self.word("settings.page.syncNow"), run(ChatCommand::SyncNow));
        let now = style::off(now.key("sync-now"), sync.status == "syncing", 0.4);
        self.line(self.word("settings.page.accountSync"), Some(hint), now)
    }

    /// `ago` in `web/src/lib/accounts/client.ts`
    pub(crate) fn ago(&self, at: i64) -> String {
        let seconds = usize::try_from((crate::chats::now() - at) / 1000).unwrap_or_default();
        let (key, count) = match seconds {
            0..60 => return self.word("common.ago.justNow"),
            60..3_600 => ("common.ago.minutes", seconds / 60),
            3_600..86_400 => ("common.ago.hours", seconds / 3_600),
            _ => ("common.ago.days", seconds / 86_400),
        };
        self.w.say(key, &[("count", count.into())])
    }
}

/// An id as the catalogs' choices spell it, `selectKey` in `web/src/lib/i18n/core.ts`.
fn camel(id: &str) -> String {
    let mut up = false;
    let mut out = String::new();
    for c in id.chars() {
        if c == '-' {
            up = true;
        } else {
            out.extend(if up { c.to_uppercase().collect::<Vec<_>>() } else { vec![c] });
            up = false;
        }
    }
    out
}
