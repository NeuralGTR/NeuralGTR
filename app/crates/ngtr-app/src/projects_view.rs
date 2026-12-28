//! A project's page, `web/src/components/chat/project-home.tsx` piece by piece: its name over the message box, and under it
//! its chats, instructions, files, memory and Code folder in tabs, with who is in it beside them.

use everglass::prelude::*;
use everglass::{Color, Env};
use ngtr_chat::{Blend, ChatCommand, ChatState, Project};

use crate::attach;
use crate::chats::{Act, now};
use crate::chats_account::{self, SignIn};
use crate::chats_view::{Look, act, run, say};
use crate::desk::Msg;
use crate::knowledge_settings::small;
use crate::presets_settings::Choice;
use crate::projects::{Do, Tab, chats_of, memories_of};
use crate::share::{Share, What};
use crate::style::{self, Pic, hover, pic, rgb};
use crate::view::round;

/// `max-w-5xl`
const WIDE: f32 = 1024.0;
/// Something is set.
const SET: Color = rgb(0x30_a4_6c);

/// `PROJECT_ICONS` and `PROJECT_COLORS` in `web/src/lib/chat/project-look.ts`.
pub(crate) const ICONS: [(&str, Pic); 16] = [
    ("folder", Pic::Folder),
    ("book", Pic::Book),
    ("code", Pic::Code),
    ("bulb", Pic::Bulb),
    ("chat", Pic::Bubble),
    ("chart", Pic::Chart),
    ("canvas", Pic::Canvas),
    ("globe", Pic::Globe),
    ("image", Pic::Image),
    ("terminal", Pic::Terminal),
    ("sparkle", Pic::Sparkle),
    ("heart", Pic::Heart),
    ("flag", Pic::Flag),
    ("shield", Pic::Shield),
    ("scale", Pic::Scale),
    ("bolt", Pic::Bolt),
];
pub(crate) const COLORS: [(&str, Color); 9] = [
    ("gray", rgb(0x8e_8e_93)),
    ("red", rgb(0xe5_48_4d)),
    ("orange", rgb(0xf7_6b_15)),
    ("amber", rgb(0xd6_a0_00)),
    ("green", rgb(0x30_a4_6c)),
    ("teal", rgb(0x12_a5_94)),
    ("blue", rgb(0x3e_63_dd)),
    ("violet", rgb(0x8e_4e_c6)),
    ("pink", rgb(0xd6_40_9f)),
];

fn go(what: Do) -> Msg {
    act(Act::Project(what))
}

fn picture(icon: Option<&str>) -> Pic {
    ICONS.iter().find(|i| Some(i.0) == icon).map_or(Pic::Folder, |i| i.1)
}

fn ink(color: Option<&str>) -> Option<Color> {
    COLORS.iter().find(|c| Some(c.0) == color).map(|c| c.1)
}

/// `ProjectGlyph`: its icon in its colour.
pub(crate) fn glyph(p: &Project, size: f32) -> El<Msg> {
    let drawn = pic(picture(p.icon.as_deref()), size);
    match ink(p.color.as_deref()) {
        Some(c) => drawn.color(c),
        None => drawn,
    }
}

/// `ProjectTile`: its icon on a faint tint of its colour. The corners and the icon are of `size`, also where the tile is
/// smaller (`side`).
pub(crate) fn tile(t: &Theme, icon: Option<&str>, color: Option<&str>, size: f32, side: f32) -> El<Msg> {
    let tile = row()
        .fixed()
        .center()
        .size(side, side)
        .radius(f64::from((size * 0.28).round()))
        .child(pic(picture(icon), (size * 0.45).round()));
    match ink(color) {
        Some(c) => tile.color(c).fill(c.with_alpha(0.16)),
        None => tile.color(t.muted).fill(t.surface).border(1.0, t.border),
    }
}

/// Someone's picture, round.
pub(crate) fn avatar(t: &Theme, name: &str, blend: Option<&Blend>, size: f32) -> El<Msg> {
    let drawn = blend
        .and_then(chats_account::portrait)
        .map_or_else(|| row().fill(t.border), |p| image(&p).label(name));
    drawn.fixed().size(size, size).radius(f64::from(size) / 2.0).clip()
}

/// `text-xs font-medium uppercase tracking-wide`
pub(crate) fn heading(t: &Theme, words: &str) -> El<Msg> {
    small(t, words.to_uppercase())
        .weight(500.0)
        .letter_spacing(style::WIDE)
        .role(Role::Heading)
}

/// The filled button of these pages, `px-3.5 py-1.5`.
pub(crate) fn filled(t: &Theme, words: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .gap(6.0)
        .min_h(32.0)
        .px(14.0)
        .radius(style::ROUND)
        .fill(t.accent)
        .color(t.on_accent)
        .target()
        .role(Role::Button)
        .on_press(press)
        .child(say(words).weight(500.0))
}

/// A button that is only its words.
pub(crate) fn quiet(t: &Theme, words: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .min_h(36.0)
        .px(12.0)
        .radius(style::ROUND)
        .hover_fill(hover(t))
        .color(t.muted)
        .hover_color(t.text)
        .target()
        .role(Role::Button)
        .on_press(press)
        .child(say(words))
}

/// Room around an edge that is a line high: `divide-y` in a rounded box.
fn lines(t: &Theme, radius: f64, rows: impl IntoIterator<Item = El<Msg>>) -> El<Msg> {
    let rows = rows.into_iter().enumerate().map(|(i, r)| {
        let edge = (i > 0).then(|| ui::divider(t));
        col().align(Align::Stretch).maybe(edge).child(r)
    });
    col()
        .align(Align::Stretch)
        .radius(radius)
        .border(1.0, t.border)
        .clip()
        .role(Role::List)
        .children(rows)
}

fn nothing(t: &Theme, p: Pic, title: String, hint: Option<String>) -> El<Msg> {
    let hint = hint.map(|h| {
        text(h)
            .font_size(14.0)
            .line_height(24.0 / 14.0)
            .color(t.muted)
            .text_center()
            .max_w(384.0)
    });
    style::dashes(col())
        .center()
        .gap(8.0)
        .px(24.0)
        .py(40.0)
        .radius(16.0)
        .border(1.0, t.border)
        .child(
            row()
                .fixed()
                .center()
                .size(40.0, 40.0)
                .radius(20.0)
                .fill(t.surface)
                .color(t.muted)
                .child(pic(p, 18.0)),
        )
        .child(say(title).weight(500.0).text_center())
        .maybe(hint)
}

/// How long ago this was, as `format.relativeTime` says it: the words are the host's.
pub(crate) fn ago(s: &ChatState, at: i64) -> String {
    const UNITS: [(&str, i64, i64); 7] = [
        ("second", 1, 60),
        ("minute", 60, 3_600),
        ("hour", 3_600, 86_400),
        ("day", 86_400, 604_800),
        ("week", 604_800, 2_628_000),
        ("month", 2_628_000, 31_536_000),
        ("year", 31_536_000, i64::MAX),
    ];
    let seconds = ((now() - at) / 1000).max(0);
    let (unit, long, _) = UNITS.into_iter().find(|u| seconds < u.2).unwrap_or(UNITS[6]);
    let many = usize::try_from((seconds + long / 2) / long).unwrap_or_default();
    let known = s.ago.get(unit).and_then(|w| w.get(many).or(w.last()));
    known.cloned().unwrap_or_default()
}

impl Look<'_> {
    fn key(&self, key: &str) -> String {
        self.w.t(&format!("chat.projectHome.{key}"))
    }

    /// Projects can be shared here, and somebody is signed in to do it.
    pub(crate) fn shares_projects(&self) -> bool {
        self.s.account.shared_projects && self.s.account.user.is_some()
    }

    /// Text that turns into a field when it is pressed (`InlineText`).
    fn in_place(
        &self,
        name: &'static str,
        (value, typed): (&str, Option<&String>),
        label: &str,
        hint: &str,
        put: fn(Option<String>) -> Do,
        look: impl Fn(El<Msg>) -> El<Msg>,
    ) -> El<Msg> {
        let t = self.t;
        let label = self.key(label);
        if let Some(typed) = typed {
            return look(input(typed))
                .key(name)
                .label(label)
                .placeholder(hint)
                .placeholder_color(t.text.with_alpha(0.5))
                .grow()
                .px(8.0)
                .radius(8.0)
                .fill(t.surface)
                .border(1.0, t.muted)
                .on_input(move |s| go(put(Some(s))))
                .on_key(move |key, _| (*key == Key::Escape).then(|| go(put(None))))
                .on_submit(go(Do::Named))
                .on_dismiss(go(Do::Named));
        }
        let shown = if value.is_empty() { text(hint) } else { text(value) };
        let shown = look(shown);
        // The web app fades it further, to less than can be read well.
        let shown = if value.is_empty() { shown.color(t.muted) } else { shown };
        row()
            .key(format!("{name}-in-place"))
            .min_h(24.0)
            .gap(8.0)
            .px(8.0)
            .radius(8.0)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(label.clone())
            .tooltip(label)
            .group()
            .on_press(go(put(Some(value.to_owned()))))
            .child(shown.truncate())
            .child(pic(Pic::Edit, 14.0).color(t.muted).on_approach())
    }

    /// `ProjectHeader`
    pub(crate) fn project_head(&self, p: &Project, phone: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let mine = &self.c.projects;
        let large = if phone { 22.0 } else { 28.0 };
        let title = |e: El<Msg>| e.font_size(large).letter_spacing(large * -0.02).line_height(1.25).weight(600.0);
        let words = |e: El<Msg>| {
            let (size, line) = if phone { (14.0, 20.0) } else { (15.0, 22.5) };
            e.color(t.muted).font_size(size).line_height(line / size)
        };
        let name = self.in_place("rename-project", (&p.name, mine.name.as_ref()), "rename", "", Do::Name, title);
        let hint = self.key("addDescription");
        let about = mine.about.as_ref();
        let old = p.description.as_deref().unwrap_or_default();
        let about = self.in_place("describe-project", (old, about), "editDescription", &hint, Do::About, words);
        let who = match &p.shared {
            None => self.key("onlyYou"),
            Some(s) if s.role == "member" => w.say("chat.projectHome.sharedBy", &[("name", (&s.owner_name).into())]),
            Some(s) => {
                let others = s.members.saturating_sub(1) as usize;
                w.say("chat.projectHome.sharedWith", &[("others", others.into())])
            }
        };
        let count = w.say("chat.projectHome.chatCount", &[("count", chats_of(self.s, &p.id).len().into())]);
        // `gap-x-2 gap-y-1`: the room beside a dot is its own.
        let dot = || small(t, "·").px(4.0);
        let updated = p.updated_at.map(|at| {
            let when = ago(self.s, at);
            small(t, w.say("chat.projectHome.updated", &[("when", (&when).into())]))
        });
        let meta = row()
            .wrap()
            .gap(4.0)
            .pt(6.0)
            .color(t.muted)
            .child(
                row()
                    .gap(4.0)
                    .child(pic(if p.shared.is_some() { Pic::Users } else { Pic::Lock }, 13.0))
                    .child(small(t, who)),
            )
            .child(dot())
            .child(small(t, count))
            .maybe(updated.as_ref().map(|_| dot()))
            .maybe(updated);
        let words = self.key(if p.shared.is_some() { "people" } else { "share" });
        let press = if self.shares_projects() {
            Some(act(Act::Share(Share::Open(What::Project(p.id.clone())))))
        } else {
            self.s.account.shared_projects.then(|| act(Act::SignIn(SignIn::Start)))
        };
        let share = press.map(|press| {
            let icon = pic(if p.shared.is_some() { Pic::Users } else { Pic::Share }, 15.0);
            let button = row()
                .key("share-project")
                .fixed()
                .center()
                .gap(6.0)
                .h(36.0)
                .radius(18.0)
                .fill(t.accent)
                .color(t.on_accent)
                .target()
                .role(Role::Button)
                .label(words.clone())
                .tooltip(words.clone())
                .on_press(press)
                .child(icon);
            if phone {
                button.w(36.0)
            } else {
                button.px(14.0).child(say(words).weight(500.0))
            }
        });
        let edit = go(Do::Edit(p.id.clone()));
        let settings = round(t, Pic::Settings, 16.0, self.key("projectSettings"), edit.clone())
            .key("project-settings")
            .size(36.0, 36.0)
            .border(1.0, t.border);
        let look = tile(t, p.icon.as_deref(), p.color.as_deref(), 60.0, if phone { 48.0 } else { 60.0 })
            .key("project-look")
            .target()
            .role(Role::Button)
            .label(self.key("changeLook"))
            .tooltip(self.key("changeLook"))
            .on_press(edit);
        // The two lines start where the text does, their fill 8 px before it.
        let over = |line: El<Msg>| row().margin(0.0, -8.0, 0.0, -8.0).child(line.min_w(0.0));
        let line = row()
            .align(Align::Start)
            .gap(if phone { 12.0 } else { 16.0 })
            .child(look)
            .child(
                col()
                    .grow()
                    .min_w(0.0)
                    .align(Align::Stretch)
                    .child(over(name))
                    .child(over(about))
                    .child(meta),
            )
            .child(row().fixed().gap(8.0).pt(4.0).maybe(share).child(settings));
        let (above, under) = if phone { (12.0, 12.0) } else { (48.0, 20.0) };
        self.broad(line).pt(above).pb(under)
    }

    /// In the middle, as wide as a project's page gets.
    pub(crate) fn broad(&self, inside: El<Msg>) -> El<Msg> {
        let side = if self.narrow { 16.0 } else { 24.0 };
        row()
            .fixed()
            .justify(Justify::Center)
            .child(col().align(Align::Stretch).grow().max_w(WIDE).px(side).child(inside))
    }

    /// `ProjectPanels`
    pub(crate) fn project_panels(&self, env: &Env, p: &Project) -> El<Msg> {
        let mine = &self.c.projects;
        let phone = env.class() == SizeClass::Compact;
        let wide = env.size.width >= f64::from(WIDE);
        let inside = match mine.tab {
            Tab::Chats => self.chats_tab(p),
            Tab::Instructions => self.instructions_tab(p),
            Tab::Files => self.files_tab(env, p),
            Tab::Memory => self.memory_tab(p),
            Tab::Code => self.code_tab(p),
        };
        let page = col()
            .grow()
            .min_w(0.0)
            .align(Align::Stretch)
            .gap(16.0)
            .child(self.tabs(p))
            .child(col().role(Role::TabPanel).align(Align::Stretch).child(inside));
        let people = self.people_card(p, wide);
        let all = if wide {
            let aside = col()
                .fixed()
                .w(288.0)
                .gap(16.0)
                .pt(4.0)
                .align(Align::Stretch)
                .maybe(people)
                .child(self.context_card(p));
            row().align(Align::Start).gap(32.0).child(page).child(aside)
        } else {
            col().align(Align::Stretch).gap(32.0).maybe(people).child(page)
        };
        let all = if phone {
            col().fixed().align(Align::Stretch).px(12.0).pt(12.0).pb(48.0).child(all)
        } else {
            self.broad(all).pt(24.0).pb(48.0)
        };
        col().key("project-page").grow().align(Align::Stretch).scroll().child(all)
    }

    fn counts(&self, p: &Project) -> [(Tab, &'static str, usize); 5] {
        [
            (Tab::Chats, "tabs.chats", chats_of(self.s, &p.id).len()),
            (Tab::Instructions, "tabs.instructions", 0),
            (Tab::Files, "tabs.files", p.files.len() + p.knowledge.len()),
            (Tab::Memory, "tabs.memory", memories_of(self.s, &p.id).len()),
            (Tab::Code, "tabs.code", self.synced(p).count()),
        ]
    }

    fn tabs(&self, p: &Project) -> El<Msg> {
        let t = self.t;
        let tab = |(tab, name, count): (Tab, &'static str, usize)| {
            let on = self.c.projects.tab == tab;
            let count = (count > 0).then(|| {
                row().fixed().px(6.0).radius(style::ROUND).fill(t.surface).child(
                    text(count.to_string())
                        .font_size(11.0)
                        .line_height(16.0 / 11.0)
                        .color(t.muted)
                        .even_figures(),
                )
            });
            let words = say(self.key(name)).weight(if on { 500.0 } else { 400.0 });
            col()
                .key(name)
                .fixed()
                .align(Align::Stretch)
                .h(40.0)
                .color(if on { t.text } else { t.muted })
                .hover_color(t.text)
                .target()
                .role(Role::Tab)
                .label(self.key(name))
                .checked(on)
                .on_press(go(Do::Tab(tab)))
                .child(row().grow().gap(6.0).px(10.0).child(words).maybe(count))
                .child(row().fixed().h(2.0).when(on, |r| r.fill(t.text)))
        };
        let edge = row().absolute(None, Some(0.0), Some(0.0), Some(0.0)).h(1.0).fill(t.border);
        row()
            .fixed()
            .h(40.0)
            .gap(4.0)
            .scroll_x()
            .role(Role::TabList)
            .label(self.key("sections"))
            .child(edge)
            .children(self.counts(p).map(tab))
    }

    /// `PeopleCard`; where projects can't be shared there is only room for it beside the page.
    fn people_card(&self, p: &Project, wide: bool) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let on = self.shares_projects();
        let account = &self.s.account;
        let offered = account.shared_projects;
        if !offered && !wide {
            return None;
        }
        let manage = || act(Act::Share(Share::Open(What::Project(p.id.clone()))));
        let words = |key: &str| self.key(&format!("peopleCard.{key}"));
        let more = on.then(|| {
            row()
                .key("manage-people")
                .fixed()
                .min_h(24.0)
                .target()
                .role(Role::Button)
                .on_press(manage())
                .child(small(t, words(if p.shared.is_some() { "manage" } else { "invite" })).weight(500.0))
        });
        let known = p.shared.as_ref().filter(|_| on).and_then(|s| self.c.projects.people(&s.id));
        let me = account.user.as_ref();
        let inside = if let Some(people) = known.filter(|k| !k.members.is_empty()) {
            let line = |m: &ngtr_chat::Member| {
                let name = if me.is_some_and(|u| u.id == m.id) {
                    w.say("chat.projectHome.peopleCard.you", &[("name", (&m.name).into())])
                } else {
                    m.name.clone()
                };
                let role = words(if m.role == "owner" { "owner" } else { "member" });
                row()
                    .gap(10.0)
                    .role(Role::ListItem)
                    .child(avatar(t, &m.name, Some(&m.picture), 28.0))
                    .child(say(name).truncate().grow())
                    .child(small(t, role).fixed())
            };
            let rest = people.members.len().saturating_sub(5);
            let rest = (rest > 0).then(|| small(t, w.say("chat.projectHome.peopleCard.more", &[("count", rest.into())])));
            col()
                .align(Align::Stretch)
                .gap(10.0)
                .role(Role::List)
                .children(people.members.iter().take(5).map(line))
                .maybe(rest)
        } else {
            let who = match me.filter(|_| on) {
                Some(user) => avatar(t, &user.name, user.picture.as_ref(), 28.0),
                None => row()
                    .fixed()
                    .center()
                    .size(28.0, 28.0)
                    .radius(14.0)
                    .fill(t.surface)
                    .color(t.muted)
                    .child(pic(Pic::Users, 14.0)),
            };
            let why = words(match (on, offered) {
                (true, _) => "justYou",
                (_, true) => "signIn",
                _ => "unavailable",
            });
            row()
                .align(Align::Start)
                .gap(12.0)
                .child(who)
                .child(say(why).color(t.muted).grow().min_w(0.0))
        };
        let button = if on && p.shared.is_none() {
            let button = row()
                .fixed()
                .center()
                .gap(8.0)
                .min_h(36.0)
                .radius(style::ROUND)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .on_press(manage())
                .child(pic(Pic::Plus, 14.0))
                .child(say(words("invitePeople")).weight(500.0));
            Some(button.key("invite-people"))
        } else {
            (offered && !on).then(|| {
                filled(t, words("signInButton"), act(Act::SignIn(SignIn::Start)))
                    .key("sign-in-to-share")
                    .min_h(36.0)
            })
        };
        let card = col()
            .align(Align::Stretch)
            .gap(12.0)
            .p(if wide { 16.0 } else { 14.0 })
            .radius(16.0)
            .border(1.0, t.border)
            .child(
                row()
                    .gap(8.0)
                    // As tall as its words for what is around it.
                    .margin(-4.0, 0.0, -4.0, 0.0)
                    .min_h(24.0)
                    .child(heading(t, &words("title")).grow())
                    .maybe(more),
            )
            .child(inside)
            .maybe(button.map(|b| col().align(Align::Stretch).pt(2.0).child(b)));
        Some(card)
    }

    /// What every chat here starts with.
    fn context_card(&self, p: &Project) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let told = p.instructions.split_whitespace().collect::<Vec<_>>().join(" ");
        let files = (!p.files.is_empty() || !p.knowledge.is_empty()).then(|| {
            let args = [("files", p.files.len().into()), ("bases", p.knowledge.len().into())];
            w.say("chat.projectHome.cards.filesAndKnowledge", &args)
        });
        let memory = memories_of(self.s, &p.id).first().map(|m| m.text.clone());
        let on = |l: &ngtr_chat::CodeLink| {
            let args = [("folder", (&l.name).into()), ("computer", (&l.computer_name).into())];
            w.say("chat.projectHome.code.folderOn", &args)
        };
        let code = (!p.code.is_empty()).then(|| p.code.iter().map(on).collect::<Vec<_>>().join("\n"));
        let told = Some(told).filter(|x| !x.is_empty());
        let line = |(tab, icon, name, none, body): (Tab, Pic, &str, &str, Option<String>)| {
            let set = body.is_some();
            let mark = set.then(|| {
                row()
                    .fixed()
                    .size(6.0, 6.0)
                    .radius(3.0)
                    .fill(SET)
                    .role(Role::Image)
                    .label(self.key("context.set"))
            });
            // Two lines at most, `line-clamp-2`.
            let body = text(body.unwrap_or_else(|| self.key(none)))
                .font_size(12.0)
                .line_height(20.0 / 12.0)
                .color(t.muted);
            row()
                .key(format!("context-{name}"))
                .align(Align::Start)
                .gap(12.0)
                .px(16.0)
                .py(10.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(self.key(name))
                .on_press(go(Do::Tab(tab)))
                .child(
                    row()
                        .fixed()
                        .pt(2.0)
                        .child(pic(icon, 15.0).color(if set { t.text } else { t.muted })),
                )
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(row().gap(8.0).child(say(self.key(name)).weight(500.0)).maybe(mark))
                        .child(col().fixed().align(Align::Stretch).max_h(40.0).clip().child(body.fixed())),
                )
        };
        let all = [
            (Tab::Instructions, Pic::Edit, "tabs.instructions", "cards.noInstructions", told),
            (Tab::Files, Pic::File, "tabs.files", "cards.noFiles", files),
            (Tab::Memory, Pic::Bulb, "tabs.memory", "cards.noMemory", memory),
            (Tab::Code, Pic::Code, "tabs.code", "cards.noCode", code),
        ];
        col()
            .align(Align::Stretch)
            .radius(16.0)
            .border(1.0, t.border)
            .clip()
            .pb(6.0)
            .child(heading(t, &self.key("context.title")).px(16.0).pt(14.0).pb(4.0))
            .children(all.map(line))
    }

    fn chats_tab(&self, p: &Project) -> El<Msg> {
        let t = self.t;
        let all = chats_of(self.s, &p.id);
        if all.is_empty() {
            let hint = self.key("chats.emptyBody");
            return nothing(t, Pic::Bubble, self.key("chats.emptyTitle"), Some(hint));
        }
        let find = &self.c.projects.find;
        let wanted = find.trim().to_lowercase();
        let has = |s: &str| s.to_lowercase().contains(&wanted);
        let search = (all.len() > 6).then(|| {
            row()
                .fixed()
                .min_h(40.0)
                .gap(8.0)
                .px(12.0)
                .radius(12.0)
                .border(1.0, t.border)
                .focus_border(t.muted)
                .child(pic(Pic::Search, 15.0).color(t.muted))
                .child(
                    input(find)
                        .key("find-in-project")
                        .label(self.key("chats.search"))
                        .placeholder(self.key("chats.search"))
                        .placeholder_color(t.text.with_alpha(0.5))
                        .font_size(14.0)
                        .py(2.0)
                        .target()
                        .grow()
                        .on_input(|s| go(Do::Find(s))),
                )
        });
        let shown: Vec<_> = all
            .into_iter()
            .filter(|c| wanted.is_empty() || has(&c.title) || c.last.as_deref().is_some_and(has))
            .collect();
        let none = shown.is_empty().then(|| say(self.key("chats.noMatch")).color(t.muted).px(4.0));
        let line = |c: &ngtr_chat::ChatInfo| {
            let last = c.last.clone().filter(|l| !l.is_empty());
            let head = row()
                .gap(12.0)
                .child(
                    text(c.title.clone())
                        .font_size(15.0)
                        .line_height(1.5)
                        .weight(500.0)
                        .truncate()
                        .grow(),
                )
                .maybe(c.shared.as_ref().map(|_| pic(Pic::Users, 13.0).color(t.muted)))
                .child(small(t, ago(self.s, c.updated_at)).fixed());
            col()
                .key(format!("in-project-{}", c.id))
                .align(Align::Stretch)
                .gap(2.0)
                .px(16.0)
                .py(12.0)
                .hover_fill(t.surface)
                .target()
                .role(Role::ListItem)
                .label(c.title.clone())
                .on_press(run(ChatCommand::Open { id: c.id.clone() }))
                .child(head)
                .maybe(last.map(|l| say(l).color(t.muted).truncate()))
        };
        let list = (!shown.is_empty()).then(|| lines(t, 16.0, shown.into_iter().map(line)));
        col().align(Align::Stretch).gap(8.0).maybe(search).maybe(list).maybe(none)
    }

    fn instructions_tab(&self, p: &Project) -> El<Msg> {
        let t = self.t;
        let typed = self.c.projects.instructions.as_ref();
        let field = style::blank(
            t,
            typed.unwrap_or(&p.instructions),
            self.key("tabs.instructions"),
            self.key("instructions.placeholder"),
        )
        .key("project-instructions")
        .multiline()
        .spelled()
        .line_height(24.0 / 14.0)
        .px(16.0)
        .py(12.0)
        .radius(16.0)
        .min_h(266.0)
        .on_input(|s| go(Do::Instructions(Some(s))));
        let discard = typed.map(|_| {
            style::plain_button(t, self.key("instructions.discard"), go(Do::Instructions(None)))
                .key("discard-instructions")
                .color(t.text)
        });
        let words = self.key(if typed.is_some() {
            "instructions.save"
        } else {
            "instructions.saved"
        });
        let save = style::main_button(t, words, go(Do::Instructed))
            .key("save-instructions")
            .when(typed.is_none(), style::pale(0.4));
        self.told("instructions.hint")
            .child(field)
            .child(row().gap(8.0).justify(Justify::End).maybe(discard).child(save))
    }

    /// What a tab is for, over what is in it.
    fn told(&self, key: &str) -> El<Msg> {
        let words = text(self.key(key)).font_size(14.0).line_height(24.0 / 14.0).color(self.t.muted);
        col().align(Align::Stretch).gap(12.0).child(words)
    }

    fn files_tab(&self, env: &Env, p: &Project) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let mine = &self.c.projects;
        // `estimateTokens`: four characters each.
        let tokens = p.files.iter().map(|f| f.chars as usize).sum::<usize>().div_ceil(4);
        let hint = if p.files.is_empty() {
            self.key("files.hint")
        } else {
            let args = [("count", p.files.len().into()), ("tokens", tokens.into())];
            w.say("chat.projectHome.files.summary", &args)
        };
        let head = row()
            .gap(12.0)
            .child(
                row()
                    .fixed()
                    .center()
                    .size(36.0, 36.0)
                    .radius(12.0)
                    .fill(t.surface)
                    .color(t.muted)
                    .child(pic(Pic::Upload, 16.0)),
            )
            .child(
                col()
                    .grow()
                    .min_w(0.0)
                    .align(Align::Stretch)
                    .child(say(self.key("files.title")).weight(500.0))
                    .child(small(t, hint).line_height(20.0 / 12.0)),
            )
            .child(filled(t, self.key("files.add"), go(Do::Pick(self.key("files.add")))).key("add-files"));
        let line = |f: &ngtr_chat::Attachment| {
            let name = w.say("chat.projectHome.files.remove", &[("name", (&f.name).into())]);
            let away = run(ChatCommand::ProjectFilesRemove {
                id: p.id.clone(),
                file: f.id.clone(),
            });
            row()
                .gap(12.0)
                .px(12.0)
                .py(10.0)
                .role(Role::ListItem)
                .label(f.name.clone())
                .child(pic(Pic::File, 16.0).color(t.muted))
                .child(say(f.name.clone()).truncate().grow())
                .child(small(t, attach::size(f.size)).fixed())
                .child(round(t, Pic::Close, 14.0, name, away).size(28.0, 28.0))
        };
        let reading = (mine.reading > 0).then(|| say(self.key("files.reading")).color(t.muted).px(12.0).py(10.0).role(Role::Status));
        let list =
            (!p.files.is_empty() || reading.is_some()).then(|| lines(t, 12.0, p.files.iter().map(line).chain(reading)).fill(t.background));
        let trouble = mine.trouble.as_ref().map(|e| small(t, e.clone()).color(t.danger).role(Role::Alert));
        let edge = if mine.held { t.accent } else { t.border };
        let all = style::dashes(col())
            .key("project-files")
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .radius(16.0)
            .border(1.0, edge)
            .when(mine.held, |r| r.fill(style::soft(t).0.with_alpha(0.4)))
            .child(head)
            .maybe(list)
            .maybe(trouble);
        let bases = &self.s.knowledge.bases;
        let bases = (!bases.is_empty()).then(|| {
            let rows = bases.iter().map(|b| Choice::of(b, p.knowledge.contains(&b.id), false));
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .child(
                    row()
                        .gap(8.0)
                        .child(pic(Pic::Book, 15.0))
                        .child(say(self.key("files.knowledge")).weight(500.0).role(Role::Heading)),
                )
                .child(small(t, self.key("files.knowledgeHint")).line_height(20.0 / 12.0))
                .child(self.settings(env).knowledge_choices(rows.collect(), &|id| go(Do::Base(id))))
        });
        col().align(Align::Stretch).gap(20.0).child(all).maybe(bases)
    }

    fn memory_tab(&self, p: &Project) -> El<Msg> {
        let remembers = self.s.settings.extra.get("memory").is_some_and(|v| *v == true);
        let t = self.t;
        let typed = &self.c.projects.memory;
        let none = typed.trim().is_empty();
        let field = style::blank(t, typed, self.key("memory.placeholder"), self.key("memory.placeholder"))
            .key("project-memory")
            .grow()
            .px(16.0)
            .py(8.0)
            .radius(style::ROUND)
            .on_input(|s| go(Do::Memory(s)))
            .on_submit(go(Do::Remember));
        let add = row()
            .key("add-memory")
            .fixed()
            .center()
            .gap(4.0)
            .min_h(36.0)
            .px(16.0)
            .radius(style::ROUND)
            .fill(t.accent)
            .color(t.on_accent)
            .target()
            .role(Role::Button)
            .label(self.key("memory.add"))
            .on_press(go(Do::Remember))
            .when(none, style::pale(0.4))
            .child(pic(Pic::Plus, 15.0))
            .child(say(self.key("memory.add")).weight(500.0));
        let memories = memories_of(self.s, &p.id);
        let line = |m: &ngtr_chat::Memory| {
            let away = run(ChatCommand::MemoryDelete { id: m.id.clone() });
            row()
                .key(format!("memory-{}", m.id))
                .align(Align::Start)
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .role(Role::ListItem)
                .label(m.text.clone())
                .group()
                .child(row().fixed().pt(4.0).child(pic(Pic::Bulb, 15.0).color(t.muted)))
                .child(text(m.text.clone()).font_size(14.0).line_height(24.0 / 14.0).grow().min_w(0.0))
                .child(
                    round(t, Pic::Close, 14.0, self.key("memory.forget"), away)
                        .size(28.0, 28.0)
                        .when(!self.narrow, El::on_approach),
                )
        };
        let list = if memories.is_empty() {
            nothing(t, Pic::Bulb, self.key("memory.emptyTitle"), None)
        } else {
            lines(t, 16.0, memories.into_iter().map(line))
        };
        self.told(if remembers { "memory.hint" } else { "memory.off" })
            .child(row().gap(8.0).child(field).child(add))
            .child(list)
    }

    /// Sessions of the project's folders that other computers left in the account.
    fn synced<'a>(&'a self, p: &'a Project) -> impl Iterator<Item = &'a ngtr_chat::CodeSession> {
        let of = |s: &&ngtr_chat::CodeSession| p.code.iter().any(|l| l.computer == s.computer && l.name == s.folder);
        self.s.code_sessions.iter().filter(of)
    }

    fn code_tab(&self, p: &Project) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let mine = &self.c.projects;
        let linked = mine.linked(p);
        let link = |l: &ngtr_chat::CodeLink| {
            let new = linked
                .is_some_and(|x| x.computer == l.computer)
                .then(|| filled(t, self.key("code.newSession"), go(Do::Session(None))).key("project-new-session"));
            let away = run(ChatCommand::ProjectCodeUnlink {
                id: p.id.clone(),
                computer: l.computer.clone(),
            });
            let away = quiet(t, self.key("code.unlink"), away).key(format!("unlink-{}", l.computer));
            row()
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .role(Role::ListItem)
                .label(l.name.clone())
                .child(pic(Pic::Folder, 16.0).color(t.muted))
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(say(l.name.clone()).weight(500.0).truncate())
                        .child(small(t, w.say("chat.projectHome.code.on", &[("computer", (&l.computer_name).into())])).truncate()),
                )
                .maybe(new)
                .child(away)
        };
        let pick = mine.computer.as_ref().filter(|_| linked.is_none()).map(|(_, computer)| {
            let name = w.say("chat.projectHome.code.linkHere", &[("computer", computer.into())]);
            let none = self.key(if mine.folders.is_empty() { "code.noProjects" } else { "code.pick" });
            let choices = std::iter::once((none, go(Do::Tab(Tab::Code))))
                .chain(mine.folders.iter().map(|f| (f.name.clone(), go(Do::Link(f.id.clone())))));
            col().align(Align::Stretch).gap(6.0).child(say(name.clone()).weight(500.0)).child(
                style::pick(t, name, choices.collect(), 0)
                    .key("link-folder")
                    .min_h(40.0)
                    .radius(12.0)
                    .px(12.0),
            )
        });
        // This computer's come from its own host, live; the other computers' from the account.
        struct Line {
            id: std::sync::Arc<str>,
            title: String,
            place: String,
            at: i64,
            here: bool,
        }
        let mut all: Vec<Line> = Vec::new();
        if let Some(l) = linked {
            let of = |s: &&std::sync::Arc<ngtr_protocol::Session>| *s.project_id == *l.project && s.lead.is_none() && !s.items.is_empty();
            all.extend(self.code.sessions.values().filter(of).map(|s| Line {
                id: s.id.clone(),
                title: s.title.to_string(),
                place: l.computer_name.clone(),
                at: s.updated_at,
                here: true,
            }));
        }
        for s in self.synced(p) {
            if !all.iter().any(|x| *x.id == *s.id) {
                all.push(Line {
                    id: s.id.as_str().into(),
                    title: s.title.clone(),
                    place: s.computer_name.clone(),
                    at: s.updated_at,
                    here: false,
                });
            }
        }
        all.sort_by_key(|s| std::cmp::Reverse(s.at));
        let line = |s: &Line| {
            let when = ago(self.s, s.at);
            let args = [("where", (&s.place).into()), ("when", (&when).into())];
            let line = row()
                .key(format!("project-session-{}", s.id))
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .role(Role::ListItem)
                .label(s.title.clone())
                .child(pic(Pic::Code, 15.0).color(t.muted))
                .child(say(s.title.clone()).truncate().grow())
                .child(small(t, w.say("chat.projectHome.code.sessionMeta", &args)).fixed());
            if s.here {
                line.hover_fill(t.surface).target().on_press(go(Do::Session(Some(s.id.clone()))))
            } else {
                line
            }
        };
        let sessions = if all.is_empty() {
            (!p.code.is_empty()).then(|| nothing(t, Pic::Code, self.key("code.emptyTitle"), None))
        } else {
            let head = say(self.key("code.sessions")).weight(500.0).role(Role::Heading);
            Some(
                col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .child(head)
                    .child(lines(t, 16.0, all.iter().map(line))),
            )
        };
        let links = (!p.code.is_empty()).then(|| {
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .role(Role::List)
                .children(p.code.iter().map(link))
        });
        self.told("code.hint").gap(16.0).maybe(links).maybe(pick).maybe(sessions)
    }
}
