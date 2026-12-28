//! How the chats look: `web/src/components/chat/` (`sidebar.tsx`, `chat-app.tsx`, `message-bubble.tsx`, `composer.tsx`), piece by
//! piece with their sizes, in the window's own elements. A class like `px-3 py-2 text-sm` there is 12, 8 and 14/20 here.

use std::rc::Rc;

use everglass::prelude::*;
use everglass::{Color, Rule};
use ngtr_chat::{
    ChatCommand, ChatHit, ChatInfo, ChatState, Media, Message, ModelName, Place, Preset, Project, Quoted, Row, Search, Tip, ToolRun,
};
use ngtr_protocol::HostView;
use ngtr_text::markdown::Block;

use crate::attach::{Handed, chip};
use crate::canvas::Draw;
use crate::chats::{Act, Chats, Made, Onto, file, handed, words_of};
use crate::chats_account;
use crate::chats_settings::{Section, Setting};
use crate::chats_settings_view::Page;
use crate::desk::{Desk, Msg};
use crate::donate::Donating;
use crate::first::beside;
use crate::foot::menu_over;
use crate::frames::Who;
use crate::local_offer::Offering;
use crate::locating::For;
use crate::markdown::{Paper, Reading, SIZE};
use crate::meter::meter;
use crate::presets_settings::Choice;
use crate::project_dialog::Frame;
use crate::projects::{Do, Tab, home};
use crate::projects_view::glyph;
use crate::schedules::{Plan, offered};
use crate::share::{Share, What};
use crate::slash::{Move, offers};
use crate::style::{self, Pic, hover, pic, soft};
use crate::view::{above_side, round, top};
use crate::words::Words;

/// `max-w-3xl` with its padding inside.
const COLUMN: f32 = 768.0;
/// The top row, `h-16`.
const TOP: f32 = 64.0;
const SMALL: f32 = 14.0;
/// How much of a long message is seen, `max-h-56`.
const FOLDED: f32 = 224.0;
/// The height of a line of small text, as a share of its size (`text-sm`).
const LINE: f32 = 20.0 / 14.0;

pub(crate) fn act(a: Act) -> Msg {
    Msg::Chat(a)
}
pub(crate) fn run(c: ChatCommand) -> Msg {
    Msg::Chat(Act::Do(c))
}

pub(crate) fn say(words: impl Into<String>) -> El<Msg> {
    text(words).font_size(SMALL).line_height(LINE)
}
pub(crate) fn tiny(t: &Theme, words: impl Into<String>) -> El<Msg> {
    text(words).font_size(12.0).line_height(16.0 / 12.0).color(t.muted)
}
/// `.label`
pub(crate) fn label(t: &Theme, words: impl Into<String>) -> El<Msg> {
    text(words).font_size(12.5).line_height(1.4).color(t.muted)
}

fn share_chat(c: &ChatInfo) -> Msg {
    act(Act::Share(Share::Open(What::Chat(c.id.clone()))))
}

/// The keys of an action, as `useShortcuts().text` writes them; none when the user took them off.
fn keys(s: &ChatState, action: &str) -> Option<String> {
    let shown = &s.shortcuts.list.iter().find(|k| k.id == action)?.shown;
    (!shown.is_empty()).then(|| shown.join(if s.shortcuts.mac { "" } else { "+" }))
}

/// Words that name the action's keys, or do without ("none").
fn with_keys(w: &Words, s: &ChatState, words: &str, arg: &str, action: &str) -> String {
    w.say(words, &[(arg, keys(s, action).as_deref().unwrap_or("none").into())])
}

/// The box of the chat's menus.
pub(crate) fn menu(t: &Theme, name: String, wide: f32) -> El<Msg> {
    style::menu(t).label(name).w(wide).p(6.0).radius(12.0).fill(t.background)
}

pub(crate) fn menu_line(t: &Theme, p: Pic, words: String, press: Msg) -> El<Msg> {
    row()
        .gap(10.0)
        .px(10.0)
        .min_h(36.0)
        .radius(12.0)
        .target()
        .role(Role::MenuItem)
        .label(words.clone())
        .hover_fill(hover(t))
        .on_press(press)
        .child(pic(p, 15.0))
        .child(say(words).truncate().grow())
}

/// The menu of the message box and of the phone's header (`ActionMenu`), whose rows are large.
pub(crate) fn action_menu(t: &Theme, name: String) -> El<Msg> {
    menu(t, name, 272.0).radius(16.0)
}

/// A line of [`action_menu`], with what it means under it. `on` is what a switch is at.
pub(crate) fn action_line(t: &Theme, p: Pic, name: String, hint: Option<String>, on: Option<bool>, press: Msg) -> El<Msg> {
    let lit = on == Some(true);
    let mark = row().fixed().center().size(32.0, 32.0).radius(16.0);
    let mark = if lit {
        mark.fill(soft(t).0).color(soft(t).1)
    } else {
        mark.fill(t.surface)
    };
    let both = col()
        .grow()
        .min_w(0.0)
        .align(Align::Stretch)
        .py(6.0)
        .child(text(name.clone()).font_size(15.0).line_height(20.0 / 15.0).truncate())
        .maybe(hint.map(|h| text(h).font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate()));
    let end = on.map(|on| {
        let ring = row().fixed().center().size(20.0, 20.0).radius(10.0);
        if on {
            ring.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0))
        } else {
            ring.border(1.0, t.border)
        }
    });
    row()
        .gap(12.0)
        .px(12.0)
        .min_h(48.0)
        .radius(12.0)
        .target()
        .role(Role::MenuItem)
        .label(name)
        .when(on.is_some(), |r| r.checked(lit))
        .hover_fill(hover(t))
        .on_press(press)
        .child(mark.child(pic(p, 17.0)))
        .child(both)
        .maybe(end)
}

/// A row of the sidebar, `rowBtn`.
fn side_row(t: &Theme, p: Pic, words: String, end: Option<String>, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .gap(12.0)
        .px(12.0)
        .min_h(36.0)
        .radius(8.0)
        .target()
        .role(Role::Button)
        .label(words.clone())
        .hover_fill(hover(t))
        .on_press(press)
        .child(pic(p, 17.0))
        .child(say(words).truncate().grow())
        .maybe(end.map(|e| tiny(t, e).fixed()))
}

/// Under or over a message, `actionBtn`.
/// The name a call's picture of the screen is kept under.
pub(crate) fn seen_id(message: &str) -> String {
    format!("seen {message}")
}

fn action(t: &Theme, p: Pic, name: String, off: bool, press: Msg) -> El<Msg> {
    round(t, p, 15.0, name, press).size(32.0, 32.0).when(off, style::pale(0.4))
}

impl Desk {
    pub(crate) fn look<'a>(&'a self, env: &'a Env) -> Option<Look<'a>> {
        Some(Look {
            t: &env.theme,
            w: &self.words,
            c: &self.chats,
            how: &self.reading,
            s: self.chats.state.as_ref()?,
            narrow: env.size.width < 768.0,
            side: self.sidebar_shown(),
            code: &self.view,
            peek: self.peeked.is_some(),
            runs: &self.runs,
            live: &self.live,
        })
    }

    /// Settings, signing in and Continue in Code, which open over Code as they do over the chats.
    pub(crate) fn chats_over(&self, env: &Env) -> Vec<El<Msg>> {
        // The rest is about chats and Settings, which are the main window's.
        if self.beside_main {
            return self.side_panel(env).into_iter().collect();
        }
        let size = (env.size.width, env.size.height);
        let Some(look) = self.look(env) else {
            return Vec::new();
        };
        let signing = self.chats.signing.as_ref();
        let signing = signing.and_then(|s| chats_account::dialog(look.t, look.w, &look.s.account, s, size));
        look.settings(env)
            .draw()
            .into_iter()
            .chain(signing)
            .chain(look.handoff_dialog(size))
            .chain(if self.chats.handing.shown() { None } else { look.welcome(size) })
            .chain(self.side_panel(env))
            .collect()
    }

    /// The foot of both sidebars: Settings, and the account.
    pub(crate) fn side_foot(&self, t: &Theme) -> Option<El<Msg>> {
        let state = self.chats.state.as_ref()?;
        let w = &self.words;
        let settings = act(Act::Setting(Setting::Open(Some(Section::General))));
        let face = self.chats.face.as_ref().map(|f| &f.1);
        Some(
            col()
                .fixed()
                .align(Align::Stretch)
                .gap(4.0)
                .p(12.0)
                .child(side_row(t, Pic::Heart, w.t("sidebar.donate"), None, Msg::Donate(Donating::Open)).key("donate"))
                .child(side_row(t, Pic::Settings, w.t("sidebar.settings"), None, settings).key("to-settings"))
                .maybe(chats_account::row_of(t, w, &state.account, face)),
        )
    }

    pub(crate) fn chats_page(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        let size = (env.size.width, env.size.height);
        let Some(look) = self.look(env) else {
            return stack().w_full().h_full();
        };
        let canvas = look.canvas(env);
        let peek = self.peek_panel(env, look.side, look.peek_beside(env));
        let alone = (canvas.is_some() || peek.is_some()) && look.panel_beside(env).is_none();
        let page = row()
            .w_full()
            .h_full()
            .align(Align::Stretch)
            .when(!look.narrow && look.side, |r| r.child(look.sidebar(env)))
            .maybe((look.narrow || !alone).then(|| look.main(env)));
        // On phones it is over everything; where there is no room beside the chat it is in its place.
        let panel = peek.or(canvas);
        let (page, panel) = if look.narrow { (page, panel) } else { (page.maybe(panel), None) };
        let drawer = (look.narrow && look.side).then(|| {
            row()
                .key("drawer")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Stretch)
                .fill(Color::BLACK.with_alpha(if t.dark { 0.6 } else { 0.35 }))
                .child(
                    look.sidebar(env)
                        .motion(Spring::smooth())
                        .enter(Enter::from(-280.0, 0.0))
                        .on_dismiss(Msg::Sidebar(false)),
                )
        });
        let signing = self.chats.signing.as_ref();
        let signing = signing.and_then(|s| chats_account::dialog(t, &self.words, &look.s.account, s, size));
        stack()
            .w_full()
            .h_full()
            .child(page)
            .maybe(panel)
            .maybe(drawer)
            .maybe(look.finding(env.size.height as f32))
            .maybe(look.settings(env).draw())
            .maybe(look.project_dialog(size))
            .maybe(look.share_dialog(size))
            .maybe(look.schedules_dialog(size))
            .maybe(look.bases_dialog(env))
            .maybe(look.handoff_dialog(size))
            .maybe(look.voice_mode(env))
            .maybe(if self.chats.handing.shown() { None } else { look.welcome(size) })
            .maybe(signing)
    }
}

pub(crate) struct Look<'a> {
    pub(crate) t: &'a Theme,
    pub(crate) w: &'a Rc<Words>,
    pub(crate) c: &'a Chats,
    pub(crate) how: &'a Rc<Reading>,
    pub(crate) s: &'a ChatState,
    /// Under `md`: the sidebar is a drawer.
    pub(crate) narrow: bool,
    /// The sidebar is there.
    pub(crate) side: bool,
    /// Code's sessions, which a project's page lists.
    pub(crate) code: &'a HostView,
    /// Something is looked at, in the canvas's place.
    pub(crate) peek: bool,
    /// The menu of the models running on this computer.
    pub(crate) runs: &'a crate::running::Running,
    /// The app a reply uses in the background, live.
    pub(crate) live: &'a crate::live::Live,
}

const GROUPS: [&str; 6] = [
    "sidebar.groups.pinned",
    "sidebar.groups.today",
    "sidebar.groups.yesterday",
    "sidebar.groups.week",
    "sidebar.groups.month",
    "sidebar.groups.older",
];

impl Look<'_> {
    pub(crate) fn settings(&self, env: &Env) -> Page<'_> {
        Page {
            edges: (env.title_room.width as f32, env.title_end.width as f32),
            ..self.settings_like((env.size.width, env.size.height))
        }
    }

    /// The same for a window of this size.
    pub(crate) fn settings_like(&self, size: (f64, f64)) -> Page<'_> {
        Page {
            t: self.t,
            w: self.w,
            c: self.c,
            s: self.s,
            how: self.how,
            narrow: self.narrow,
            size,
            edges: (0.0, 0.0),
        }
    }

    fn open(&self) -> Option<&ChatInfo> {
        self.s.chats.get(self.s.open.as_ref()?).map(|c| &**c)
    }
    fn private(&self) -> bool {
        self.open().is_some_and(|c| c.private)
    }

    /// `groupChats`: Pinned, Today, Yesterday, the last 7 and 30 days, Older.
    fn group(&self, c: &ChatInfo) -> usize {
        const DAY: i64 = 86_400_000;
        let today = self.c.day().1;
        match c.updated_at {
            _ if c.pinned => 0,
            at if at >= today => 1,
            at if at >= today - DAY => 2,
            at if at >= today - 7 * DAY => 3,
            at if at >= today - 30 * DAY => 4,
            _ => 5,
        }
    }

    fn sidebar(&self, env: &Env) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let begin = |project| run(ChatCommand::New { project });
        let started = self.s.listed();
        let known = |c: &ChatInfo| c.project_id.as_ref().is_some_and(|p| self.s.projects.iter().any(|x| x.id == *p));

        let mut list = col()
            .key("chats")
            .role(Role::List)
            .label(w.t("sidebar.history"))
            .align(Align::Stretch)
            .grow()
            .scroll()
            .takes(|c| onto(&c.what, Onto::List))
            .on_carry(|c| act(Act::Carry(c.map(|_| Onto::List))))
            .px(12.0)
            .py(8.0)
            .child(
                row()
                    .fixed()
                    .px(12.0)
                    .pt(8.0)
                    .pb(6.0)
                    .child(label(t, w.t("sidebar.projects.heading")).role(Role::Heading).grow())
                    .child(
                        self.tipped(
                            "projects",
                            row()
                                .key("new-project")
                                .fixed()
                                .min_h(24.0)
                                .px(6.0)
                                .target()
                                .role(Role::Button)
                                .label(w.t("sidebar.projects.new"))
                                .tooltip(w.t("sidebar.projects.newTitle"))
                                .on_press(act(Act::Project(Do::New(None))))
                                .child(label(t, w.t("sidebar.projects.new"))),
                            Side::Below,
                            true,
                        )
                        .margin(-4.0, 0.0, -4.0, 0.0),
                    ),
            );
        let dragging = self.c.carried.is_some();
        if self.s.projects.is_empty() && !dragging {
            list = list.child(tiny(t, w.t("sidebar.projects.empty")).line_height(20.0 / 12.0).px(12.0).fixed());
        }
        for p in self.s.projects.iter() {
            let inside: Vec<&ChatInfo> = started
                .iter()
                .filter(|c| c.project_id.as_ref() == Some(&p.id))
                .map(|c| &***c)
                .collect();
            let open = self.c.unfolded.contains(&p.id);
            let mut part = self.drop_on(Onto::Project(p.id.clone())).child(self.project(p, inside.len(), open));
            if open {
                let rows = inside.iter().map(|c| self.chat(c));
                let none = inside
                    .is_empty()
                    .then(|| side_row(t, Pic::Plus, w.t("sidebar.newChat"), None, begin(Some(p.id.clone()))).color(t.muted));
                part = part.child(
                    row()
                        .fixed()
                        .align(Align::Stretch)
                        .gap(6.0)
                        .child(
                            row()
                                .fixed()
                                .w(20.0)
                                .justify(Justify::End)
                                .align(Align::Stretch)
                                .child(row().w(1.0).fill(t.border)),
                        )
                        .child(col().grow().align(Align::Stretch).children(rows).maybe(none)),
                );
            }
            list = list.child(part);
        }
        if dragging {
            let line = row()
                .gap(12.0)
                .px(12.0)
                .py(8.0)
                .child(pic(Pic::Plus, 15.0))
                .child(say(w.t("sidebar.projects.dropNew")).grow());
            list = list.child(self.drop_box(Onto::NewProject).margin(4.0, 0.0, 0.0, 0.0).child(line));
        }
        let loose: Vec<&ChatInfo> = started.iter().map(|c| &***c).filter(|c| !known(c)).collect();
        let pinned = loose.iter().any(|c| self.group(c) == 0);
        let head = |name: String| {
            let name = label(t, name).role(Role::Heading);
            row().fixed().px(12.0).pb(6.0).child(name)
        };
        if dragging && !pinned {
            let line = row()
                .gap(8.0)
                .px(12.0)
                .pb(8.0)
                .child(pic(Pic::Pin, 13.0))
                .child(tiny(t, w.t("sidebar.dropToPin")).grow());
            let part = self.drop_box(Onto::Pinned).margin(20.0, 0.0, 0.0, 0.0);
            list = list.child(part.child(head(w.t(GROUPS[0]))).child(line));
        }
        if dragging && !loose.iter().any(|c| self.group(c) > 0) {
            let line = tiny(t, w.t("sidebar.dropToChats")).px(12.0).pb(8.0);
            let part = self.drop_box(Onto::Chats).margin(20.0, 0.0, 0.0, 0.0);
            list = list.child(part.child(head(w.t("sidebar.chats"))).child(line));
        }
        if loose.is_empty() && !dragging {
            list = list.child(tiny(t, w.t("sidebar.empty")).line_height(20.0 / 12.0).px(12.0).py(12.0).fixed());
        }
        for (g, name) in GROUPS.iter().enumerate() {
            let mut of = loose.iter().filter(|c| self.group(c) == g).peekable();
            if of.peek().is_some() {
                let part = self.drop_on(if g == 0 { Onto::Pinned } else { Onto::Chats });
                let part = part.margin(20.0, 0.0, 0.0, 0.0).key(format!("chats-{g}"));
                list = list.child(part.child(head(w.t(name))).children(of.map(|c| self.chat(c))));
            }
        }

        let first = row()
            .key("new-chat")
            .fixed()
            .gap(12.0)
            .px(12.0)
            .min_h(36.0)
            .radius(8.0)
            .target()
            .role(Role::Button)
            .label(w.t("sidebar.newChat"))
            .hover_fill(hover(t))
            .on_press(begin(None))
            .child(pic(Pic::Plus, 17.0))
            .child(say(w.t("sidebar.newChat")).weight(500.0).truncate().grow())
            .tooltip(with_keys(w, self.s, "sidebar.newChatTitle", "shortcut", "newChat"))
            .maybe(keys(self.s, "newChat").filter(|_| !self.narrow).map(|k| tiny(t, k).fixed()));
        let tops = col()
            .fixed()
            .align(Align::Stretch)
            .px(12.0)
            .child(first)
            .child(row().h(4.0))
            .child(
                side_row(
                    t,
                    Pic::Search,
                    w.t("sidebar.searchChats"),
                    keys(self.s, "searchChats").filter(|_| !self.narrow),
                    act(Act::Find(Some(String::new()))),
                )
                .key("find-chats"),
            )
            .maybe(
                offered(self.s)
                    .then(|| side_row(t, Pic::Clock, w.t("sidebar.scheduled"), None, act(Act::Plan(Plan::Open))).key("to-schedules")),
            )
            .child(side_row(t, Pic::Code, w.t("sidebar.code"), None, act(Act::Show(false))).key("to-code"));
        let column = col()
            .key("chat-sidebar")
            .grow()
            .align(Align::Stretch)
            .fill(style::sidebar(t))
            .when(!self.narrow, |c| c.desktop_fill(style::over_desktop(t)))
            .maybe(above_side(env))
            .child(
                top(env, TOP).pe(12.0).child(spacer()).child(
                    round(t, Pic::Sidebar, 18.0, w.t("sidebar.closeSidebar"), Msg::Sidebar(false))
                        .key("close-sidebar")
                        .size(36.0, 36.0),
                ),
            )
            .child(tops)
            .child(list)
            .child(
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .p(12.0)
                    .child(
                        self.tipped(
                            "settings",
                            side_row(
                                t,
                                Pic::Settings,
                                w.t("sidebar.settings"),
                                None,
                                act(Act::Setting(Setting::Open(Some(Section::General)))),
                            )
                            .key("to-settings"),
                            Side::Above,
                            false,
                        ),
                    )
                    .maybe(chats_account::row_of(t, w, &self.s.account, self.c.face.as_ref().map(|f| &f.1))),
            );
        row()
            .fixed()
            .w(280.0)
            .align(Align::Stretch)
            .child(column)
            .child(row().fixed().w(1.0).fill(t.border))
    }

    /// A part of the sidebar a chat can be let go on (`DropTarget`).
    fn drop_on(&self, place: Onto) -> El<Msg> {
        let lit = self.c.carried.as_ref() == Some(&place);
        let key = match &place {
            Onto::List => "onto-list".to_owned(),
            Onto::Project(id) => format!("onto-{id}"),
            Onto::NewProject => "onto-new".to_owned(),
            Onto::Pinned => "onto-pinned".to_owned(),
            Onto::Chats => "onto-chats".to_owned(),
        };
        let (takes, over) = (place.clone(), place);
        col()
            .key(key)
            .fixed()
            .align(Align::Stretch)
            .radius(8.0)
            .takes(move |c| onto(&c.what, takes.clone()))
            .on_carry(move |c| act(Act::Carry(c.map(|_| over.clone()))))
            // Behind the rows, so that they stay where they are.
            .maybe(lit.then(|| {
                row()
                    .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                    .radius(8.0)
                    .fill(self.t.accent.with_alpha(0.1))
                    .border(1.0, self.t.accent.with_alpha(0.4))
            }))
    }

    /// A box that is only there while a chat is carried.
    fn drop_box(&self, place: Onto) -> El<Msg> {
        let t = self.t;
        let lit = self.c.carried.as_ref() == Some(&place);
        style::dashes(self.drop_on(place))
            .border(1.0, if lit { t.accent.with_alpha(0.6) } else { t.border })
            .color(if lit { t.text } else { t.muted })
    }

    fn project(&self, p: &Project, count: usize, open: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let home = self.open().is_some_and(|c| c.empty && c.project_id.as_ref() == Some(&p.id));
        let mine = self.open().is_some_and(|c| c.project_id.as_ref() == Some(&p.id));
        let words = w.say("sidebar.projects.toggle", &[("project", (&p.name).into())]);
        let over = self.c.over.as_ref() == Some(&p.id);
        let options = w.say("sidebar.projects.edit", &[("project", (&p.name).into())]);
        let mark = match (over, open) {
            (false, _) => glyph(p, 16.0),
            (true, true) => pic(Pic::Down, 14.0),
            (true, false) => pic(Pic::Next, 14.0),
        };
        let id = p.id.clone();
        row()
            .key(format!("project-{}", p.id))
            .fixed()
            .radius(8.0)
            .hover_fill(hover(t))
            .when(home, |r| r.fill(hover(t)))
            .group()
            .on_hover(move |on| act(Act::Over(id.clone(), on)))
            .child(
                row()
                    .fixed()
                    .center()
                    .size(36.0, 36.0)
                    .color(t.muted)
                    .hover_color(t.text)
                    .target()
                    .role(Role::Button)
                    .label(words)
                    .checked(open)
                    .on_press(act(Act::Fold(p.id.clone())))
                    .child(mark),
            )
            .child(
                row()
                    .grow()
                    .gap(8.0)
                    .min_h(36.0)
                    .pe(4.0)
                    .target()
                    .role(Role::Button)
                    .label(p.name.clone())
                    .on_press(run(ChatCommand::New {
                        project: Some(p.id.clone()),
                    }))
                    .child(say(p.name.clone()).weight(if mine { 500.0 } else { 400.0 }).truncate())
                    .maybe(p.shared.as_ref().map(|_| pic(Pic::Users, 13.0).color(t.muted)))
                    .child(spacer())
                    .maybe((count > 0 && !over && !self.narrow).then(|| tiny(t, count.to_string()).fixed())),
            )
            .child(
                round(t, Pic::Dots, 16.0, options, act(Act::Project(Do::Edit(p.id.clone()))))
                    .key(format!("edit-{}", p.id))
                    .size(32.0, 32.0)
                    .when(!self.narrow, El::on_approach),
            )
    }

    fn chat(&self, c: &ChatInfo) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        if let Some((id, name)) = self.c.naming.as_ref().filter(|n| n.0 == c.id) {
            let id = id.clone();
            return input(name)
                .key("chat-name")
                .label(w.t("sidebar.chatName"))
                .font_size(SMALL)
                .min_h(38.0)
                .px(12.0)
                .radius(8.0)
                .fill(t.background)
                .border(1.0, t.muted)
                .target()
                .on_input(move |s| act(Act::Naming(Some((id.clone(), s)))))
                .on_submit(act(Act::Named))
                .on_dismiss(act(Act::Naming(None)));
        }
        let open = self.s.open.as_ref() == Some(&c.id);
        let shared = c.shared.as_ref().map(|s| {
            let words = w.say("sidebar.chat.shared", &[("members", (s.members as usize).into())]);
            pic(Pic::Users, 14.0)
                .color(t.muted)
                .role(Role::Image)
                .label(w.t("sidebar.chat.sharedLabel"))
                .tooltip(words)
        });
        row()
            .key(format!("chat-{}", c.id))
            // On a phone its menu moves it.
            .when(!self.narrow, |r| r.carries(format!("chat:{}", c.id)))
            .fixed()
            .min_h(36.0)
            .radius(8.0)
            .role(Role::ListItem)
            .label(c.title.clone())
            .checked(open)
            .when(open, |r| r.fill(hover(t)))
            .hover_fill(hover(t))
            .target()
            .on_press(run(ChatCommand::Open { id: c.id.clone() }))
            .when(may_rename(c), |r| {
                r.on_double_press(act(Act::Naming(Some((c.id.clone(), c.title.clone())))))
            })
            .group()
            .child(
                row()
                    .grow()
                    .gap(10.0)
                    .px(12.0)
                    .child(
                        say(c.title.clone())
                            .weight(if open { 500.0 } else { 400.0 })
                            .color(if open { t.text } else { t.text.with_alpha(0.85) })
                            .group_hover_color(t.text)
                            .truncate()
                            .grow(),
                    )
                    .maybe(shared),
            )
            .child(self.chat_menu(c).when(!self.narrow, El::on_approach))
    }

    fn chat_menu(&self, c: &ChatInfo) -> El<Msg> {
        let (t, w) = (*self.t, self.w.clone());
        let name = w.say("sidebar.chat.options", &[("title", (&c.title).into())]);
        let (picking, sure) = (self.c.picking, self.c.sure);
        let sharing = self.s.account.sharing;
        let projects: Vec<(String, String)> = self.s.projects.iter().map(|p| (p.id.clone(), p.name.clone())).collect();
        let c = c.clone();
        let title = name.clone();
        row()
            .key(format!("options-{}", c.id))
            .fixed()
            .center()
            .size(28.0, 28.0)
            .radius(6.0)
            .color(t.muted)
            .hover_color(t.text)
            .target()
            .role(Role::Button)
            .label(name)
            .tooltip(w.t("common.actions.options"))
            .child(pic(Pic::Dots, 16.0))
            .popup(Side::Below, move || {
                let t = &t;
                let line = |p, key: &str, press| menu_line(t, p, w.t(key), press);
                let all = menu(t, title.clone(), 224.0);
                let id = || c.id.clone();
                let to = |project| run(ChatCommand::Move { id: c.id.clone(), project });
                if picking {
                    let others = projects.iter().filter(|p| c.project_id.as_ref() != Some(&p.0));
                    let none = projects
                        .is_empty()
                        .then(|| tiny(t, w.t("sidebar.chat.noProjects")).px(10.0).py(6.0));
                    let out = c
                        .project_id
                        .is_some()
                        .then(|| line(Pic::Close, "sidebar.chat.removeFromProject", to(None)));
                    return all
                        .child(
                            line(Pic::Back, "sidebar.chat.moveToProject", act(Act::Picking(false)))
                                .color(t.muted)
                                .stays_open(),
                        )
                        .child(col().align(Align::Stretch).py(4.0).child(ui::divider(t)))
                        .children(others.map(|p| menu_line(t, Pic::Folder, p.1.clone(), to(Some(p.0.clone())))))
                        .maybe(none)
                        .maybe(out)
                        .child(line(Pic::Plus, "sidebar.chat.newProject", act(Act::Project(Do::New(Some(id()))))));
                }
                let role = c.shared.as_ref().map_or("none", |s| s.role.as_str());
                let pin = w.say("sidebar.chat.pin", &[("pinned", if c.pinned { "true" } else { "false" }.into())]);
                let pin = menu_line(t, Pic::Pin, pin, run(ChatCommand::Pin { id: id(), on: !c.pinned }));
                let rename =
                    may_rename(&c).then(|| line(Pic::Edit, "common.actions.rename", act(Act::Naming(Some((id(), c.title.clone()))))));
                let delete = if sure {
                    let words = w.say("sidebar.chat.confirmDelete", &[("role", role.into())]);
                    menu_line(t, Pic::Trash, words, run(ChatCommand::Delete { id: id() }))
                        .weight(500.0)
                        .fill(t.danger.with_alpha(0.12))
                        .hover_fill(t.danger.with_alpha(0.2))
                } else {
                    line(Pic::Trash, "common.actions.delete", act(Act::Sure(true))).stays_open()
                };
                let share = (!c.private && sharing).then(|| {
                    let words = w.say(
                        "sidebar.chat.share",
                        &[("shared", if c.shared.is_some() { "true" } else { "false" }.into())],
                    );
                    menu_line(t, Pic::Share, words, act(Act::Share(Share::Open(What::Chat(id())))))
                });
                all.child(pin)
                    .maybe(rename)
                    .maybe(share)
                    .child(
                        line(Pic::Folder, "sidebar.chat.moveToProject", act(Act::Picking(true)))
                            .stays_open()
                            .child(pic(Pic::Next, 14.0).color(t.muted)),
                    )
                    .child(line(Pic::Download, "sidebar.chat.export", run(ChatCommand::Export { id: id() })))
                    .maybe(
                        c.shared
                            .is_none()
                            .then(|| line(Pic::Code, "sidebar.chat.continueInCode", run(ChatCommand::HandOff { id: id() }))),
                    )
                    .child(delete.color(t.danger))
            })
            .popup_at_end()
    }

    fn main(&self, env: &Env) -> El<Msg> {
        let t = self.t;
        let empty = self.s.messages.is_empty();
        let page = col()
            .key("chat-main")
            .grow()
            .h_full()
            .align(Align::Stretch)
            .child(self.head(env))
            .maybe(self.offline())
            .maybe(self.notice());
        let page = if let Some(p) = home(self.s) {
            let head = self.project_head(p, env.class() == SizeClass::Compact);
            let head = style::rise(head.key(format!("home-{}", p.id)));
            let panels = self.project_panels(env, p);
            // On phones the message box is at the bottom, in reach of a thumb.
            if env.class() == SizeClass::Compact {
                page.child(head).child(panels).child(self.foot(env))
            } else {
                page.child(head).child(self.foot(env)).child(panels)
            }
        } else if empty {
            let (start, ideas) = (self.start(), self.ideas(env.size.width as f32));
            // On phones the greeting is in the middle and the message box at the bottom, in reach of a thumb.
            if env.class() == SizeClass::Compact {
                page.child(start.justify(Justify::Center))
                    .child(ideas.fixed())
                    .child(self.foot(env))
            } else {
                // The room under the ideas is a little less than the room over the greeting.
                let page = page.child(start.justify(Justify::End)).child(self.foot(env)).child(ideas.grow());
                page.child(row().fixed().h(4.0))
            }
        } else {
            page.child(self.talk(env)).child(self.foot(env))
        };
        // On a project's page under its files they are for the project.
        let files = home(self.s).is_some() && self.c.projects.tab == Tab::Files;
        // `frame-private`: a dashed line around a chat that isn't kept.
        let frame = self.private().then(|| {
            let inside = Some(4.5);
            row()
                .key("private-frame")
                .absolute(inside, inside, inside, inside)
                .border(1.5, t.muted)
                .dashed(4.5, 3.0)
        });
        page.maybe(frame)
            .fill(t.background)
            .on_drop(move |paths| {
                act(if files {
                    Act::Project(Do::Handed(paths))
                } else {
                    Act::Handed(handed(paths))
                })
            })
            .on_paste(|p| {
                act(Act::Handed(match p {
                    Pasted::Files(paths) => handed(paths),
                    Pasted::Picture(p) => vec![Handed::Picture(p)],
                }))
            })
            .on_files_over(move |on| act(if files { Act::Project(Do::Held(on)) } else { Act::Held(on) }))
    }

    fn head(&self, env: &Env) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let private = self.private();
        let phone = env.class() == SizeClass::Compact;
        if phone {
            return self.phone_head(env);
        }
        let begin = || run(ChatCommand::New { project: None });
        let line = if self.narrow || !self.side {
            let menu = round(t, Pic::Sidebar, 18.0, w.t("chat.chatApp.openSidebar"), Msg::Sidebar(true));
            let about = with_keys(w, self.s, "chat.chatApp.openSidebarB", "keys", "sidebar");
            top(env, TOP)
                .px(16.0)
                .child(menu.key("open-sidebar").size(36.0, 36.0).tooltip(about))
        } else {
            row().fixed().px(16.0).moves_window()
        };
        let beside = (!self.narrow && !self.side).then(|| {
            round(t, Pic::Edit, 17.0, w.t("chat.chatApp.newChat"), begin())
                .key("new-here")
                .size(36.0, 36.0)
                .tooltip(with_keys(w, self.s, "chat.chatApp.newChatO", "keys", "newChat"))
        });
        let project = self.open().filter(|c| !c.empty).and_then(|c| c.project_id.as_ref());
        let project = project.and_then(|id| self.s.projects.iter().find(|p| p.id == *id)).map(|p| {
            row()
                .gap(6.0)
                .px(12.0)
                .min_h(32.0)
                .radius(16.0)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(p.name.clone())
                .tooltip(w.t("chat.chatApp.openProject"))
                .on_press(run(ChatCommand::New {
                    project: Some(p.id.clone()),
                }))
                .child(pic(Pic::Folder, 15.0))
                .child(say(p.name.clone()).truncate().max_w(160.0))
        });
        let pill = |p: Pic, words: String, name: String, press: Msg| {
            row()
                .fixed()
                .gap(6.0)
                .h(36.0)
                .px(14.0)
                .radius(18.0)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(name.clone())
                .tooltip(name)
                .on_press(press)
                .child(pic(p, 16.0))
                .child(say(words).truncate())
        };
        let keep = (private && !self.s.messages.is_empty()).then(|| {
            pill(
                Pic::Save,
                w.t("chat.chatApp.saveChat"),
                w.t("chat.chatApp.keepThisChatSave"),
                run(ChatCommand::Keep),
            )
        });
        let share = self.sharable().map(|c| {
            let button = match &c.shared {
                Some(s) => {
                    let words = w.say("chat.chatApp.shared", &[("members", (s.members as usize).into())]);
                    pill(Pic::Users, words, w.t("chat.chatApp.peopleInThisChat"), share_chat(c))
                        .fill(soft(t).0)
                        .color(soft(t).1)
                }
                None => pill(
                    Pic::Share,
                    w.t("chat.chatApp.share"),
                    w.t("chat.chatApp.shareThisChatOr"),
                    share_chat(c),
                ),
            };
            self.tipped("share", button.px(12.0).shrink(1.0).key("share-chat"), Side::Below, true)
                .min_w(60.0)
        });
        // Beside a panel this word and Share's give way, with large text or in a language of long words.
        let words = w.t("chat.chatApp.donate");
        let donate = pill(Pic::Heart, words.clone(), words, Msg::Donate(Donating::Open))
            .px(12.0)
            .shrink(1.0)
            .min_w(60.0);
        let donate = donate.key("donate").tooltip(w.t("chat.chatApp.supportNeuralgtrWithA"));
        let (name, about) = if private {
            (w.t("chat.chatApp.turnOffPrivateChat"), "chat.chatApp.leavePrivateChatP")
        } else {
            (w.t("chat.chatApp.privateChat"), "chat.chatApp.privateChatNotSaved")
        };
        let about = with_keys(w, self.s, about, "keys", "privateChat");
        let press = run(ChatCommand::Private { on: !private });
        let on = pill(Pic::Incognito, w.t("chat.chatApp.private"), name, press)
            .key("private")
            .tooltip(about)
            .checked(private);
        let on = if private {
            on.fill(soft(t).0).color(soft(t).1).weight(500.0)
        } else {
            on.border(1.0, t.border)
        };
        let new = self
            .narrow
            .then(|| round(t, Pic::Edit, 17.0, w.t("chat.chatApp.newChat"), begin()).size(36.0, 36.0));
        // On a tablet the buttons need the room, and the canvas takes half of the window.
        let tight = env.size.width < 1024.0 || self.peek || self.s.canvas.as_ref().is_some_and(|c| c.open);
        let runs = self.runs.button(t, w, self.s, env.size.width as f32, 300.0, tight);
        line.h(TOP)
            .gap(4.0)
            .maybe(beside)
            .maybe(project)
            .child(spacer())
            .maybe(share)
            .child(donate)
            .maybe(runs)
            .maybe(keep)
            .child(on)
            .maybe(new)
            .maybe(crate::view::corner(env).filter(|_| self.panel_beside(env).is_none()))
    }

    /// The open chat, where it can be shared.
    fn sharable(&self) -> Option<&ChatInfo> {
        self.open().filter(|c| !c.private && self.s.account.sharing)
    }

    /// On phones the model is the title, and what else there is sits in one menu.
    fn phone_head(&self, env: &Env) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let private = self.private();
        let round = |p, size, name: &str, press| round(t, p, size, w.t(name), press).size(40.0, 40.0);
        let (theme, words) = (*t, self.w.clone());
        let saved = private && !self.s.messages.is_empty();
        let project = self.open().filter(|c| !c.empty).and_then(|c| c.project_id.as_ref());
        let project = project.and_then(|id| self.s.projects.iter().find(|p| p.id == *id)).cloned();
        let share = self.sharable().cloned();
        let more = row()
            .key("more")
            .fixed()
            .center()
            .size(40.0, 40.0)
            .radius(20.0)
            .color(t.muted)
            .hover_color(t.text)
            .target()
            .role(Role::Button)
            .label(w.t("chat.chatApp.more"))
            .child(pic(Pic::Dots, 18.0))
            .popup(Side::Below, move || {
                let (t, w) = (&theme, &words);
                let hint = |key: &str| w.t(&format!("chat.chatApp.{key}"));
                let project = project.as_ref().map(|p| {
                    let press = run(ChatCommand::New {
                        project: Some(p.id.clone()),
                    });
                    action_line(t, Pic::Folder, p.name.clone(), Some(hint("openProject")), None, press)
                });
                let keep = saved.then(|| {
                    action_line(
                        t,
                        Pic::Save,
                        hint("saveChat"),
                        Some(hint("keepItInYour")),
                        None,
                        run(ChatCommand::Keep),
                    )
                });
                let on = run(ChatCommand::Private { on: !private });
                let share = share.as_ref().map(|c| {
                    let (icon, words) = match &c.shared {
                        Some(s) => {
                            let members = [("members", (s.members as usize).into())];
                            (Pic::Users, w.say("chat.chatApp.shared", &members))
                        }
                        None => (Pic::Share, hint("share")),
                    };
                    action_line(t, icon, words, None, None, share_chat(c))
                });
                action_menu(t, hint("more"))
                    .maybe(share)
                    .maybe(project)
                    .maybe(keep)
                    .child(action_line(
                        t,
                        Pic::Incognito,
                        hint("privateChat"),
                        Some(hint("notSavedNoMemory")),
                        Some(private),
                        on,
                    ))
                    .child(action_line(
                        t,
                        Pic::Heart,
                        hint("donate"),
                        Some(hint("keepNeuralgtrFree")),
                        None,
                        Msg::Donate(Donating::Open),
                    ))
            })
            // 4 under the head it is in, not under the button.
            .popup_room(12.0, 0.0);
        let on = private.then(|| {
            let press = run(ChatCommand::Private { on: false });
            round(Pic::Incognito, 16.0, "chat.chatApp.turnOffPrivateChat", press)
                .key("private")
                .checked(true)
                .fill(soft(t).0)
                .color(soft(t).1)
                .hover_color(soft(t).1)
        });
        let after = if private { 128.0 } else { 88.0 };
        let runs = self.runs.button(t, w, self.s, env.size.width as f32, after, false);
        let head = top(env, 56.0)
            .px(8.0)
            .child(round(Pic::Sidebar, 18.0, "chat.chatApp.openSidebar", Msg::Sidebar(true)).key("open-sidebar"))
            .child(
                // Balances the two buttons on the right, so that the name is mid-screen; it gives way before the name does.
                row()
                    .grow()
                    .child(row().w(44.0).min_w(0.0).shrink(100.0))
                    .child(spacer())
                    .maybe(self.model(true).map(|m| self.tipped("model", m, Side::Below, false)))
                    .child(spacer()),
            )
            .maybe(runs)
            .maybe(on)
            .child(more)
            .child(round(
                Pic::Edit,
                17.0,
                "chat.chatApp.newChat",
                run(ChatCommand::New { project: None }),
            ));
        // The window's own buttons would leave the model's name no room, so they have a line of their own.
        col().fixed().align(Align::Stretch).maybe(crate::view::above(env)).child(head)
    }

    /// Looking for a chat by its name or what was said in it (`SearchDialog`).
    fn finding(&self, height: f32) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let find = self.c.find.as_ref()?;
        let open = |h: &ChatHit| run(ChatCommand::Open { id: h.id.clone() });
        let chosen = find.hits.get(find.at).map(open);
        let field = input(&find.words)
            .key("find")
            .placeholder(w.t("chat.searchDialog.searchChats2"))
            .label(w.t("chat.searchDialog.searchChats"))
            .font_size(16.0)
            .line_height(1.5)
            .grow()
            .on_input(|s| act(Act::Find(Some(s))))
            .on_key(|key, _| match key {
                Key::Down => Some(act(Act::Along(1))),
                Key::Up => Some(act(Act::Along(-1))),
                _ => None,
            });
        let field = match chosen {
            Some(open) => field.on_submit(open),
            None => field,
        };
        let line = |(i, h): (usize, &ChatHit)| {
            let snippet = h.snippet.as_ref().map(|s| {
                let found = Span::new(s.found.clone()).behind(soft(t).0).color(soft(t).1);
                rich(vec![Span::new(s.before.clone()), found, Span::new(s.after.clone())])
                    .font_size(12.0)
                    .line_height(16.0 / 12.0)
                    .color(t.muted)
            });
            col()
                .key(format!("hit-{i}"))
                .fixed()
                .align(Align::Stretch)
                .gap(2.0)
                .px(14.0)
                .py(10.0)
                .radius(16.0)
                .target()
                .role(Role::ListBoxOption)
                .label(h.title.clone())
                .checked(i == find.at)
                .when(i == find.at, |r| r.fill(t.surface))
                .on_hover(move |on| if on { act(Act::Point(i)) } else { act(Act::Along(0)) })
                .on_press(open(h))
                .child(say(h.title.clone()).weight(500.0).truncate())
                .maybe(snippet)
        };
        let none = (find.said && find.hits.is_empty()).then(|| {
            let words = w.say("chat.searchDialog.noChatsMatch", &[("trim", find.words.trim().into())]);
            row().center().px(12.0).py(24.0).child(say(words).color(t.muted).text_center())
        });
        let list = col()
            .role(Role::ListBox)
            .label(w.t("chat.searchDialog.results"))
            .align(Align::Stretch)
            .scroll()
            .max_h(480.0)
            .p(8.0)
            .maybe(none)
            .children(find.hits.iter().enumerate().map(line));
        let card = style::over(t, col())
            .key("find-dialog")
            .role(Role::Dialog)
            .label(w.t("chat.searchDialog.searchChats"))
            .grow()
            .align(Align::Stretch)
            .max_w(640.0)
            .radius(24.0)
            .border(1.0, t.border)
            .fill(t.background)
            .on_dismiss(act(Act::Find(None)))
            .motion(Spring::snappy())
            .enter(Enter::scale(0.98))
            .child(
                row()
                    .gap(12.0)
                    .px(20.0)
                    .py(14.0)
                    .child(pic(Pic::Search, 18.0).color(t.muted))
                    .child(field),
            )
            .child(ui::divider(t))
            .child(list);
        Some(
            row()
                .key("find-behind")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Start)
                .justify(Justify::Center)
                .px(16.0)
                .pt(0.12 * height)
                .fill(Color::BLACK.with_alpha(if t.dark { 0.6 } else { 0.35 }))
                .glass(style::BEHIND)
                .child(card),
        )
    }

    /// Lines over the chat, in its column.
    fn over(&self, inside: El<Msg>) -> El<Msg> {
        self.within(inside, if self.narrow { 16.0 } else { 24.0 })
    }

    fn within(&self, inside: El<Msg>, side: f32) -> El<Msg> {
        row()
            .fixed()
            .justify(Justify::Center)
            .py(4.0)
            .child(col().align(Align::Stretch).grow().max_w(COLUMN).px(side).child(inside))
    }

    fn offline(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let error = self.s.server_error.as_ref()?;
        let words = w.say("chat.chatApp.canTReachThe", &[("serverError", error.into())]);
        let line = row().grow().px(16.0).py(8.0).radius(18.0).fill(t.surface).role(Role::Status);
        let retry = style::button(t, w.t("chat.chatApp.retry"), run(ChatCommand::ModelsRefresh));
        let line = line.tooltip(error.clone()).child(say(words).color(t.muted).truncate());
        Some(self.over(row().gap(12.0).child(line).child(retry)))
    }

    fn notice(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let card = |words: &str| {
            let words = say(words).selectable(true);
            row()
                .grow()
                .px(16.0)
                .py(10.0)
                .radius(12.0)
                .border(1.0, t.border)
                .role(Role::Status)
                .child(words)
        };
        let told = self.s.notice.as_ref().map(|n| {
            let away = style::plain_button(t, w.t("chat.chatApp.dismiss"), run(ChatCommand::NoticeSeen));
            row().gap(12.0).child(card(n)).child(away)
        });
        let all = &self.s.account.announcement;
        let all = (!all.is_empty()).then(|| card(all));
        (told.is_some() || all.is_some()).then(|| self.over(col().align(Align::Stretch).gap(8.0).maybe(told).maybe(all)))
    }

    /// An empty chat: the greeting, or what a private one is.
    fn start(&self) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let part = match self.c.day().0 / 60 {
            5..12 => "morning",
            12..18 => "afternoon",
            _ => "evening",
        };
        let (first, second, under) = if self.private() {
            (
                w.t("chat.chatApp.privateChat"),
                "chat.chatApp.nothingHereIsSaved",
                "chat.chatApp.thisChatDoesNot",
            )
        } else {
            let under = if self.s.account.user.is_some() {
                "chat.chatApp.freeAndPrivateYour"
            } else {
                "chat.chatApp.freeAndPrivateNo"
            };
            (
                w.say("chat.chatApp.greeting", &[("part", part.into())]),
                "chat.chatApp.whatSOnYour",
                under,
            )
        };
        let large = if self.narrow { 28.0 } else { 36.0 };
        let big = |s: String| {
            text(s)
                .font_size(large)
                .letter_spacing(large * -0.02)
                .line_height(1.25)
                .weight(600.0)
        };
        let words = col()
            .align(Align::Stretch)
            .px(4.0)
            .child(big(first).role(Role::Heading))
            .child(row().h(4.0))
            .child(big(w.t(second)).color(t.muted.with_alpha(0.7)))
            .child(row().h(16.0))
            .child(text(w.t(under)).font_size(SMALL).line_height(24.0 / 14.0).color(t.muted));
        col()
            .grow()
            .align(Align::Stretch)
            .child(self.over(style::rise(words.key("greeting"))))
            .child(row().fixed().h(if self.narrow { 12.0 } else { 20.0 }))
    }

    fn ideas(&self, wide: f32) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        const IDEAS: [(&str, Pic); 4] = [
            ("explain", Pic::Bulb),
            ("code", Pic::Terminal),
            ("ideas", Pic::Sparkle),
            ("surprise", Pic::Shuffle),
        ];
        let off = self.s.models.is_empty() || self.s.busy();
        let card = |(id, p): (&str, Pic)| {
            let prompt = w.say("chat.chatApp.suggestions.prompt", &[("id", id.into())]);
            let name = w.say("chat.chatApp.suggestions.label", &[("id", id.into())]);
            let head = row()
                .gap(8.0)
                .color(t.muted)
                .child(pic(p, 15.0))
                .child(text(name).font_size(13.0).line_height(1.5));
            col()
                .key(format!("idea-{id}"))
                .align(Align::Stretch)
                .gap(if self.narrow { 4.0 } else { 8.0 })
                .px(16.0)
                .py(if self.narrow { 12.0 } else { 14.0 })
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .hover_fill(t.surface)
                .target()
                .role(Role::Button)
                .label(prompt.clone())
                .disabled(off)
                .on_press(act(Act::Suggest(prompt.clone())))
                .child(head)
                .child(text(prompt).font_size(15.0).line_height(1.375).weight(500.0))
        };
        let cards = if self.narrow {
            row()
                .scroll_x()
                .no_bar()
                .align(Align::Stretch)
                .gap(12.0)
                .px(12.0)
                .children(IDEAS.map(|i| card(i).fixed().w(((wide - 24.0) * 0.72).round())))
        } else {
            grid(2).align(Align::Stretch).gap(12.0).children(IDEAS.map(card))
        };
        col()
            .align(Align::Stretch)
            .child(self.within(cards, if self.narrow { 0.0 } else { 24.0 }))
    }

    /// How wide the column of the talk is, with its edges.
    fn room(&self, env: &Env) -> f32 {
        let side = if self.side && !self.narrow { 280.0 } else { 0.0 };
        (env.size.width as f32 - side - self.panel_beside(env).unwrap_or(0.0)).min(COLUMN)
    }

    fn talk(&self, env: &Env) -> El<Msg> {
        let (theme, words, open) = (*self.t, self.w.clone(), self.c.unfolded.clone());
        let (rows, messages, how) = (self.s.rows.clone(), self.s.messages.clone(), self.how.clone());
        let (blocks, small, editing) = (self.c.blocks.clone(), self.c.small.clone(), self.c.editing.clone());
        let made = self.c.made.clone();
        let (copied, names) = (self.c.copied.clone(), self.s.model_names.clone());
        let (read, listens) = (self.c.aloud.of().map(str::to_owned), self.c.dictation.on());
        let (busy, narrow, others) = (self.s.busy(), self.narrow, self.models());
        let wide = self.room(env) - if narrow { 32.0 } else { 48.0 };
        let role = self.open().and_then(|c| c.shared.as_ref()).map(|s| s.role == "owner");
        let (shared, owner) = (role.is_some(), role == Some(true));
        let me = self.s.account.user.as_ref().map(|u| u.id.clone());
        let tip = self.c.tip().filter(|tip| tip.id == "memory").cloned();
        let last = messages.last().map(|m| m.id.clone());
        let live = self.live.seen().filter(|_| busy);
        let waits = self.c.waiting.step().cloned();
        let apps = rows.iter().enumerate().filter(|(_, r)| r.tools.is_none()).flat_map(|(i, r)| {
            let of = r.at.iter().filter_map(|at| messages.get(*at));
            of.filter_map(move |m| Some((i, Who::of_call(&m.id, m.code_run.as_ref()?)?)))
        });
        let kept = how.frames.kept(apps);
        let feed = feed(rows.len() + 1, 90.0, move |i| {
            // The space under the chat is a row of its own, so it is known when its end can be seen.
            let Some(r) = rows.get(i) else {
                return row().key("end").fixed().h(36.0);
            };
            let line = Line {
                t: &theme,
                w: &words,
                how: &how,
                open: |id: &str| open.contains(id),
                blocks: |id: &str| blocks.get(id).map(|b| b.2.clone()),
                picture: |id: &str| small.get(id).and_then(Option::as_ref),
                media: &made,
                editing: (*editing).as_ref(),
                copied: copied.as_deref() == Some(&r.id),
                read: read.as_deref() == Some(&r.id),
                listens,
                name: |id: &str| names.get(id).map(|n| n.title.clone()),
                busy,
                waits: waits.as_ref(),
                narrow,
                shared,
                owner,
                me: me.clone(),
                tip: tip.as_ref().filter(|_| i + 1 == rows.len()),
                wide,
                others: &others,
            };
            let of: Vec<&Message> = r.at.iter().filter_map(|at| messages.get(*at)).map(|m| &**m).collect();
            // The replies of this row's turn, for the actions under its last one.
            let mut from = i;
            while from > 0 && rows[from].joined {
                from -= 1;
            }
            let turn = rows[from..=i].iter().filter(|r| r.tools.is_none()).flat_map(|r| &r.at);
            let turn: Vec<&Message> = turn
                .filter_map(|at| messages.get(*at))
                .map(|m| &**m)
                .filter(|m| m.role == ngtr_chat::Role::Assistant && m.code_run.is_none())
                .collect();
            let inside = match (&r.tools, &of[..]) {
                (Some(_), runs) => line.tools(r, runs),
                (None, [m]) if m.code_run.is_some() => col()
                    .align(Align::Stretch)
                    .maybe(m.code_run.as_ref().map(|c| line.shown_call(&m.id, c))),
                (None, [m]) if m.role == ngtr_chat::Role::User => line.mine(m),
                (None, [m]) => line.reply(m, r, &turn, last.as_ref() == Some(&m.id)),
                _ => row(),
            };
            let above = match i {
                0 => 16.0,
                _ if r.joined => 8.0,
                _ => 28.0,
            };
            col()
                .key(format!("row-{}", r.id))
                .fixed()
                .align(Align::Stretch)
                .group()
                .child(row().fixed().h(above))
                .child(
                    row().justify(Justify::Center).child(
                        col()
                            .align(Align::Stretch)
                            .grow()
                            .max_w(COLUMN)
                            .px(if narrow { 16.0 } else { 24.0 })
                            .child(inside)
                            .maybe(
                                live.as_ref()
                                    .filter(|_| i + 1 == rows.len())
                                    .map(|l| l.view(&theme, &words, wide).margin(12.0, 0.0, 0.0, 0.0)),
                            ),
                    ),
                )
        })
        .key("talk")
        .role(Role::Log)
        .w_full()
        .h_full()
        .stick_to_end()
        .keep_rows(kept)
        .on_rows(|seen| act(Act::Seen(seen)));
        let t = self.t;
        let down = self.c.above.then(|| {
            round(
                t,
                Pic::ArrowDown,
                16.0,
                self.w.t("chat.messageList.scrollToLatestMessage"),
                act(Act::ToEnd),
            )
            .key("to-end")
            .size(36.0, 36.0)
            .color(t.text)
            .fill(t.background)
            .border(1.0, t.border)
            .shadow(8.0, 24.0, style::shade(t))
        });
        let down = down.map(|d| {
            row()
                .absolute(None, Some(0.0), Some(12.0), Some(0.0))
                .justify(Justify::Center)
                .child(d)
        });
        stack().grow().w_full().child(feed).maybe(down)
    }

    fn foot(&self, env: &Env) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let typing = self.s.typing.as_ref().map(|who| {
            tiny(t, w.say("chat.chatApp.replyingTo", &[("typing", who.into())]))
                .px(8.0)
                .role(Role::Status)
        });
        let under = (!self.s.messages.is_empty()).then(|| {
            let private = if self.private() {
                w.t("chat.chatApp.privateChatNotSaved2")
            } else {
                String::new()
            };
            tiny(t, private + &w.t("chat.chatApp.aiCanMakeMistakes"))
                .line_height(16.0 / 12.0)
                .text_center()
        });
        let trouble = self
            .c
            .trouble
            .as_ref()
            .map(|s| text(s.clone()).font_size(12.0).color(t.danger).px(8.0).role(Role::Alert));
        let column = col()
            .align(Align::Stretch)
            .gap(8.0)
            .maybe(self.place())
            .maybe(typing)
            .maybe(self.queue())
            .maybe(self.switched())
            .child(menu_over(self.skills_menu(env), self.composer(env)))
            .maybe(trouble)
            .maybe(self.too_long())
            .maybe(under);
        let column = if home(self.s).is_some() && !self.narrow {
            self.broad(column).pb(8.0)
        } else {
            self.within(column, if self.narrow { 12.0 } else { 24.0 })
        };
        col()
            .fixed()
            .align(Align::Stretch)
            .child(column)
            .child(row().h(if self.narrow || self.s.messages.is_empty() { 8.0 } else { 12.0 }))
    }

    /// The message waits until the user has said where they are, or that they won't.
    fn place(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let chat = self.c.asks_place.as_ref().filter(|c| **c == self.c.here())?;
        let message = self.c.going.get(chat).map(|g| g.text.clone()).unwrap_or_default();
        let typed = self.c.place.trim().to_owned();
        let place = act(Act::Placed(Some(Place::Location(typed.clone()))));
        let skip = |how: &str| act(Act::Placed(Some(Place::Skip(how.to_owned()))));
        let field = self.c.types_place.then(|| {
            let field = style::blank(
                t,
                &self.c.place,
                w.t("chat.locationPrompt.yourLocation"),
                w.t("chat.locationPrompt.cityCountry"),
            )
            .key("place")
            .grow()
            .on_input(|s| act(Act::Where(s)))
            .when(!typed.is_empty(), |i| i.on_submit(place.clone()));
            let give = style::main_button(t, w.t("chat.locationPrompt.use"), place.clone()).min_h(36.0);
            row()
                .max_w(448.0)
                .gap(8.0)
                .child(field)
                .child(style::off(give, typed.is_empty(), 0.5))
        });
        let busy = self.c.locating.busy;
        let share = if busy {
            "chat.locationPrompt.findingYou"
        } else {
            "chat.locationPrompt.shareLocation"
        };
        let share = style::main_button(t, w.t(share), act(Act::Locate(For::Message))).key("share-place");
        let instead =
            (!self.c.types_place).then(|| style::outline(t, w.t("chat.locationPrompt.typeAPlace"), act(Act::TypePlace)).key("type-place"));
        let mut about = vec![Span::new(w.t("chat.locationPrompt.thisDependsOnWhere"))];
        if let Some(trouble) = self.c.locating.trouble(w) {
            about.push(Span::new(format!(" {trouble}")).color(t.text));
        }
        let quoted = say(format!("“{message}”"))
            .color(t.text.with_alpha(0.8))
            .truncate()
            .tooltip(message);
        Some(
            col()
                .align(Align::Stretch)
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .role(Role::Group)
                .label(w.t("chat.locationPrompt.shareYourLocation"))
                .child(
                    col()
                        .align(Align::Stretch)
                        .child(say(w.t("chat.locationPrompt.shareYourLocationFor")).weight(500.0))
                        .child(row().py(4.0).child(quoted))
                        .child(rich(about).font_size(SMALL).line_height(LINE).color(t.muted)),
                )
                .maybe(field)
                .child(
                    row()
                        .wrap()
                        .gap(8.0)
                        .child(style::off(share, busy, 0.6))
                        .maybe(instead)
                        .child(
                            style::plain_button(t, w.t("chat.locationPrompt.sendWithout"), skip("once"))
                                .px(12.0)
                                .key("without-place"),
                        )
                        .child(row().grow())
                        .child(
                            row()
                                .target()
                                .px(4.0)
                                .py(8.0)
                                .on_press(skip("never"))
                                .child(tiny(t, w.t("chat.locationPrompt.donTAskAgain"))),
                        ),
                ),
        )
    }

    /// Another model was picked in this chat, and hasn't answered yet (`model-switch-note.tsx`).
    fn switched(&self) -> Option<El<Msg>> {
        let s = self.s.meter.switched.as_ref()?;
        let name = self
            .s
            .model_names
            .get(&self.s.settings.model)
            .map(|n| n.title.clone())
            .unwrap_or_default();
        let (key, cost) = match (s.place.as_str(), s.cost.filter(|c| *c > 0.0)) {
            ("provider", Some(cost)) => ("priced", money(cost)),
            (place, _) => (place, String::new()),
        };
        let args = [
            ("name", (&name).into()),
            ("tokens", (s.tokens as usize).into()),
            ("cost", (&cost).into()),
        ];
        let said = self.w.say(&format!("chat.modelSwitch.{key}"), &args);
        Some(
            row()
                .key("switched")
                .px(8.0)
                .role(Role::Status)
                .child(tiny(self.t, said).line_height(20.0 / 12.0).grow()),
        )
    }

    fn skills_menu(&self, env: &Env) -> Option<El<Msg>> {
        let phone = env.class() == SizeClass::Compact;
        offers(self.t, self.w, &self.c.offered(), self.c.offer, phone, |by| act(Act::Slash(by)))
    }

    /// Which knowledge bases this chat searches (`KnowledgePicker`).
    fn bases_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let chat = self.open().filter(|_| self.c.bases)?;
        let word = |key: &str| w.t(&format!("chat.knowledge.{key}"));
        let all = &self.s.knowledge.bases;
        let project = self.s.projects.iter().find(|p| chat.project_id.as_ref() == Some(&p.id));
        let rows: Vec<_> = all
            .iter()
            .map(|b| {
                let from = project.is_some_and(|p| p.knowledge.contains(&b.id));
                Choice::of(b, chat.knowledge.contains(&b.id), from)
            })
            .collect();
        let frame = Frame {
            key: "chat-knowledge",
            title: word("title"),
            wide: 512.0,
            close: act(Act::Bases(false)),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let (none, manage) = (all.is_empty(), act(Act::Setting(Setting::Open(Some(Section::Knowledge)))));
        let list = (!none).then(|| self.settings(env).knowledge_choices(rows, &|id| act(Act::Base(id))));
        let buttons = row()
            .justify(Justify::Between)
            .gap(8.0)
            .child(style::outline(t, word(if none { "make" } else { "manage" }), manage).key("manage-knowledge"))
            .child(style::main_button(t, word("done"), act(Act::Bases(false))).key("knowledge-done"));
        let page = col()
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(4.0)
            .pb(20.0)
            .child(say(word(if none { "none" } else { "intro" })).color(t.muted))
            .maybe(list)
            .child(buttons);
        Some(frame.around(page, None))
    }

    /// That the attached files are more than the model reads at once (`tooLong` in composer.tsx).
    fn too_long(&self) -> Option<El<Msg>> {
        let context = self.s.meter.context_length?;
        let draft = self.c.draft().filter(|d| !d.files.is_empty())?;
        let read = draft.files.iter().filter(|f| f.kind != "image" && f.kind != "video");
        // About four characters a token, as `estimateTokens` has it.
        let long = draft.text.len() + read.map(|f| f.text.len()).sum::<usize>();
        let tokens = long.div_ceil(4);
        (tokens as u64 > context).then(|| {
            let args = [("tokens", tokens.into()), ("context", (context as usize).into())];
            tiny(self.t, self.w.say("composer.tooLong", &args))
                .line_height(16.0 / 12.0)
                .px(8.0)
                .text_center()
        })
    }

    fn queue(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let streaming = if self.s.busy() { "true" } else { "false" };
        let line = |(i, q): (usize, &ngtr_chat::Queued)| {
            let names = q.attachments.iter().map(|a| a.name.as_str()).collect::<Vec<_>>().join(", ");
            let words = if q.text.is_empty() { names } else { q.text.clone() };
            let files = (!q.text.is_empty() && !q.attachments.is_empty()).then(|| {
                let files = w.say("composer.queue.files", &[("count", q.attachments.len().into())]);
                say(format!(" · {files}")).color(t.muted).fixed()
            });
            let place = if i == 0 {
                w.t("composer.queue.next")
            } else {
                w.say("composer.queue.position", &[("position", (i + 1).into())])
            };
            row()
                .key(format!("queued-{}", q.id))
                .gap(8.0)
                .px(12.0)
                .min_h(44.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .role(Role::ListItem)
                .child(pic(Pic::Clock, 15.0).color(t.muted))
                .child(row().grow().child(say(words).truncate()).maybe(files))
                .maybe((!self.narrow).then(|| tiny(t, place).fixed()))
                .child(
                    style::button(t, w.t("composer.queue.sendNow"), run(ChatCommand::QueueNow { id: q.id.clone() }))
                        .font_size(12.0)
                        .tooltip(w.say("composer.queue.sendNowTitle", &[("streaming", streaming.into())])),
                )
                .child(
                    round(t, Pic::Close, 14.0, w.t("composer.queue.remove"), act(Act::Unqueue(q.id.clone())))
                        .size(28.0, 28.0)
                        .tooltip(w.t("composer.queue.removeTitle")),
                )
        };
        (!self.s.queue.is_empty()).then(|| {
            col()
                .align(Align::Stretch)
                .gap(6.0)
                .role(Role::List)
                .label(w.t("composer.queue.label"))
                .children(self.s.queue.iter().enumerate().map(line))
        })
    }

    fn composer(&self, env: &Env) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let phone = env.class() == SizeClass::Compact;
        // `@max-md`: the box itself is narrow, on a phone or beside the canvas.
        let tight = phone || self.room(env) - 48.0 < 448.0 * env.text_scale;
        let round = if tight { 40.0 } else { 36.0 };
        let busy = self.s.busy();
        let draft = self.c.draft();
        let files = draft.map_or(&[][..], |d| &d.files[..]);
        let can = self.c.can_send();
        let set = &self.s.settings;

        let chips = (!files.is_empty() || self.c.reading > 0).then(|| {
            let small = |id: &str| self.c.small.get(id).and_then(Option::as_ref);
            let reading = (self.c.reading > 0).then(|| {
                let words = w.t("composer.attach.reading");
                row()
                    .gap(8.0)
                    .px(12.0)
                    .py(8.0)
                    .radius(16.0)
                    .border(1.0, t.border)
                    .child(ui::spinner(t, words.clone()))
                    .child(tiny(t, words))
            });
            let all = files.iter().map(|a| {
                chip(
                    t,
                    w,
                    a,
                    small(&a.id),
                    Some((&|id| act(Act::Remove(id)), &|name| act(Act::Mention(name)))),
                )
            });
            row().wrap().gap(8.0).px(12.0).py(12.0).children(all).maybe(reading)
        });

        let tools = [
            (
                set.web_search,
                "webSearch",
                Pic::Globe,
                "composer.tools.search",
                "composer.tools.searchHint",
                "composer.chips.search",
                "composer.chips.searchTitle",
            ),
            (
                set.research,
                "research",
                Pic::Search,
                "composer.tools.research",
                "composer.tools.researchHint",
                "composer.chips.research",
                "composer.chips.researchTitle",
            ),
            (
                set.think,
                "think",
                Pic::Bulb,
                "composer.tools.think",
                "composer.tools.thinkHint",
                "composer.chips.think",
                "composer.chips.thinkTitle",
            ),
        ];
        let on = tools.iter().filter(|x| x.0).map(|(_, id, p, name, _, words, title)| {
            row()
                .key(format!("tool-{id}"))
                .fixed()
                .gap(6.0)
                .h(round)
                .px(if tight { 11.0 } else { 12.0 })
                .radius(20.0)
                .fill(soft(t).0)
                .color(soft(t).1)
                .target()
                .role(Role::Button)
                .label(w.t(if *id == "think" { "composer.chips.thinkLabel" } else { name }))
                .checked(true)
                .tooltip(w.say(title, &[("on", "true".into())]))
                .on_press(act(Act::Tool(id)))
                .child(pic(*p, 17.0))
                .when(!tight, |r| r.child(say(w.t(words)).weight(500.0)))
        });
        let on = on.zip(tools.iter().filter(|x| x.0)).map(|(chip, tool)| match tool.1 {
            "webSearch" => self.tipped("search", chip, Side::Above, false).fixed(),
            "think" => self.tipped("think", chip, Side::Above, false).fixed(),
            _ => chip,
        });
        let bases = &self.s.meter.bases;
        let searched = (!bases.is_empty()).then(|| self.s.meter.searched.clone());
        let chip = searched.as_ref().map(|names| {
            let words = match &bases[..] {
                [one] => one.clone(),
                all => w.say("composer.chips.knowledge", &[("count", all.len().into())]),
            };
            row()
                .key("tool-knowledge")
                .gap(6.0)
                .h(round)
                .px(if tight { 11.0 } else { 12.0 })
                .radius(20.0)
                .fill(soft(t).0)
                .color(soft(t).1)
                .target()
                .role(Role::Button)
                .label(w.say("composer.chips.knowledgeLabel", &[("names", names.into())]))
                .tooltip(names.clone())
                .on_press(act(Act::Bases(true)))
                .child(pic(Pic::Book, 17.0))
                .when(!tight, |r| r.child(say(words).weight(500.0).truncate().max_w(160.0)))
        });
        let (theme, words, sees, watches) = (*t, self.w.clone(), self.c.sees(), self.c.watches());
        let (paper, paper_on) = self.canvas_line();
        let plus = row()
            .key("tools")
            .fixed()
            .center()
            .size(round, round)
            .radius(20.0)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(w.t("composer.attach.menu"))
            .tooltip(w.say(
                "composer.attach.menuTitle",
                &[("images", if sees { "true" } else { "false" }.into())],
            ))
            .child(pic(Pic::Plus, if tight { 21.0 } else { 20.0 }))
            .on_press(act(Act::Attaches))
            .popup(Side::Above, move || {
                let t = &theme;
                let line = |p, name: &str, hint: &str, on, press| action_line(t, p, words.t(name), Some(words.t(hint)), on, press);
                // A narrow box says what can be attached; a wide one, that a folder can be dragged in.
                let files = if tight {
                    let media = match (sees, watches) {
                        (true, true) => "imagesVideos",
                        (true, false) => "images",
                        (false, true) => "videos",
                        (false, false) => "none",
                    };
                    words.say("composer.attach.hint", &[("media", media.into())])
                } else {
                    words.t("composer.attach.dragFolder")
                };
                let name = words.t("composer.attach.label");
                let attach = action_line(t, Pic::Clip, name, Some(files), None, act(Act::Attach));
                action_menu(t, words.t("composer.attach.menu"))
                    .child(attach)
                    .children(
                        tools
                            .iter()
                            .map(|(on, id, p, name, hint, ..)| line(*p, name, hint, Some(*on), act(Act::Tool(id)))),
                    )
                    .child(action_line(
                        t,
                        Pic::Canvas,
                        words.t("composer.tools.canvas"),
                        Some(paper.clone().unwrap_or_else(|| words.t("composer.tools.canvasHint"))),
                        Some(paper_on),
                        act(Act::Canvas(Draw::Toggle(words.t("chat.chatApp.untitled")))),
                    ))
                    .child(action_line(
                        t,
                        Pic::Book,
                        words.t("composer.tools.knowledge"),
                        Some(searched.clone().unwrap_or_else(|| words.t("composer.tools.knowledgeHint"))),
                        None,
                        act(Act::Bases(true)),
                    ))
            })
            .popup_beside("composer")
            .popup_room(6.0, 8.0);

        let filled = |p: Option<Pic>, name: &str, title: &str, press: Msg| {
            let mark = match p {
                Some(p) => pic(p, 18.0),
                None => row().fixed().size(8.0, 8.0).radius(1.5).fill(t.background),
            };
            row()
                .fixed()
                .center()
                .size(round, round)
                .radius(20.0)
                .fill(t.accent)
                .color(t.on_accent)
                .target()
                .role(Role::Button)
                .label(w.t(name))
                .tooltip(w.t(title))
                .on_press(press)
                .child(mark)
        };
        let wait = (busy && can).then(|| {
            row()
                .key("queue")
                .fixed()
                .gap(6.0)
                .h(36.0)
                .px(12.0)
                .radius(20.0)
                .fill(t.accent)
                .color(t.on_accent)
                .target()
                .role(Role::Button)
                .label(w.t("composer.queue.queueLabel"))
                .tooltip(w.t("composer.queue.queueTitle"))
                .on_press(act(Act::Send))
                .child(pic(Pic::Clock, 15.0))
                .when(!tight, |r| r.child(say(w.t("composer.queue.queue")).weight(500.0)))
        });
        // On phones it has the place of a **Send** that has nothing to send.
        let talk = (!busy && !can && !self.c.dictation.on()).then(|| {
            let start = Msg::Voice(crate::voice_mode::Do::Start);
            let button = filled(Some(Pic::Wave), "composer.voice.mode", "composer.voice.modeTitle", start);
            let button = button
                .key("voice")
                .fill(t.surface)
                .color(t.text)
                .hover_fill(soft(t).0)
                .hover_color(soft(t).1);
            style::off(button, self.s.models.is_empty(), 0.4)
        });
        let hidden = tight && talk.is_some();
        let go = if busy {
            filled(None, "composer.stop", "composer.stopTitle", run(ChatCommand::Stop { chat: None }))
                .key("stop")
                .fill(t.text)
                .color(t.background)
        } else {
            let send = filled(Some(Pic::Up), "composer.send", "composer.sendTitle", act(Act::Send)).key("send");
            if can {
                send
            } else {
                style::off(send.fill(hover(t)).color(t.muted.with_alpha(0.7)), true, 1.0)
            }
        };
        let go = (!hidden).then_some(go);

        let hint = if self.c.held {
            "composer.placeholder.dropping"
        } else if busy {
            "composer.placeholder.busy"
        } else {
            "composer.placeholder.default"
        };
        let offering = !self.c.offered().is_empty();
        let mod_enter = set.send_key.as_deref() == Some("mod-enter");
        let field = input(draft.map_or("", |d| &d.text))
            .key("message")
            .multiline()
            .spelled()
            .placeholder(w.t(hint))
            .label(w.t("composer.message"))
            .on_input(|s| act(Act::Draft(s)))
            .font_size(16.0)
            .line_height(1.5)
            .min_h(56.0)
            .max_h(240.0)
            .px(20.0)
            .pt(16.0)
            .pb(4.0)
            .on_key(move |key, mods| {
                let menu = |by| Some(act(Act::Slash(by)));
                match key {
                    Key::Down if offering => menu(Move::By(1)),
                    Key::Up if offering => menu(Move::By(-1)),
                    Key::Escape if offering => menu(Move::Close),
                    Key::Tab | Key::Enter if offering && !mods.shift => menu(Move::Fill),
                    Key::Enter if mod_enter && mods.primary() => Some(act(Act::Send)),
                    _ => None,
                }
            });
        let field = crate::attach::naming(field, t, files);
        let field = if mod_enter { field } else { field.on_submit(act(Act::Send)) };
        col()
            .align(Align::Stretch)
            .radius(28.0)
            .border(1.0, if self.c.held { t.text } else { t.border })
            .when(self.c.held, style::dashes)
            .fill(t.background)
            .shadow(1.0, 3.0, Color::BLACK.with_alpha(if t.dark { 0.3 } else { 0.05 }))
            .maybe(chips)
            .child(field)
            .maybe(
                self.c
                    .dictation
                    .line(t, w, &self.c.field(), Some(self.s), &self.c.gets)
                    .map(|l| col().align(Align::Stretch).px(8.0).pb(4.0).child(l)),
            )
            .child(
                row()
                    .gap(4.0)
                    .px(if tight { 10.0 } else { 12.0 })
                    .child(self.tipped("attach", plus, Side::Above, false).fixed())
                    .children(on)
                    .maybe(chip)
                    .child(spacer())
                    .maybe(meter(self.t, self.w, self.s.meter.clone(), tight))
                    .maybe(
                        self.model(false)
                            .filter(|_| !phone)
                            .map(|m| self.tipped("model", m, Side::Above, true)),
                    )
                    .child(
                        self.tipped("mic", self.c.dictation.button(t, w, &self.c.field(), round), Side::Above, true)
                            .fixed(),
                    )
                    .maybe(talk)
                    .maybe(wait)
                    .maybe(go),
            )
            .child(row().h(if tight { 10.0 } else { 12.0 }))
    }

    fn models(&self) -> Models {
        // Only the ones whose model is there.
        let preset = |p: &Preset| {
            let model = self.s.model_names.get(&p.model)?.title.clone();
            self.s
                .models
                .iter()
                .any(|m| m.id == p.model)
                .then(|| (p.id.clone(), p.name.clone(), model))
        };
        let all = self.s.models.iter().filter_map(|m| {
            let name = self.s.model_names.get(&m.id)?.clone();
            Some(Offer {
                id: m.id.clone(),
                name,
                sees: m.vision,
                watches: m.video,
            })
        });
        Models {
            all: all.collect(),
            chosen: self.s.settings.model.clone(),
            presets: self.s.settings.presets.iter().flatten().filter_map(preset).collect(),
            picked: self.picked_preset().map(|p| p.id.clone()),
            filter: self.c.filter.clone(),
            rank: self.c.rank,
            adds: false,
            more: self.c.gets.on(self.s),
        }
    }

    /// The preset picked, while the chat's model is still its model.
    fn picked_preset(&self) -> Option<&Preset> {
        let settings = &self.s.settings;
        let picked = settings
            .presets
            .iter()
            .flatten()
            .find(|p| Some(&p.id) == settings.preset.as_ref())?;
        (picked.model == settings.model).then_some(picked)
    }

    /// Which model answers, and always where it runs. As the title on phones, in the message box elsewhere.
    fn model(&self, title: bool) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let size = if title { 15.0 } else { SMALL };
        if self.s.models.is_empty() {
            let dot = row().fixed().size(8.0, 8.0).radius(4.0);
            let words = |key: &str| say(w.t(key)).font_size(size).color(t.muted).truncate();
            let (dot, words) = if self.s.server_error.is_some() {
                (dot.fill(t.danger), words("chat.modelPicker.modelServerIsOffline"))
            } else {
                let words = words("chat.modelPicker.loadingModels");
                (dot.fill(t.muted).pulse(2.0, 0.0), style::shimmer(t, words))
            };
            return Some(row().min_w(0.0).gap(6.0).px(10.0).child(dot).child(words));
        }
        let id = &self.s.settings.model;
        let known = self.s.model_names.get(id);
        let words = match self.picked_preset() {
            Some(p) => p.name.clone(),
            None if id.is_empty() => w.t("chat.modelPicker.choose"),
            None => known.map_or_else(|| id.clone(), |n| n.title.clone()),
        };
        let missing = known.is_some_and(|n| n.place == "missing");
        let place = match known.map(|n| (n.place.as_str(), &n.provider)) {
            Some(("device", _)) => w.t("chat.modelPicker.onThisComputer"),
            Some(("missing", _)) => w.t("chat.modelPicker.unreachable"),
            Some((_, Some(p))) => p.clone(),
            _ => w.t("chat.modelPicker.hosted"),
        };
        // Whose rules what is sent there falls under.
        let goes = known.and_then(|n| match (n.place.as_str(), &n.provider) {
            ("anywhere", _) => Some(w.t("chat.modelPicker.anywhereTitle")),
            ("provider", Some(p)) => Some(w.say("chat.modelPicker.sentWithYourKey", &[("label", p.into())])),
            _ => None,
        });
        let via = known.and_then(|n| n.provider.as_ref());
        let place = text(place).font_size(12.5).line_height(1.4).truncate().max_w(112.0);
        let name = w.say("chat.modelPicker.model", &[("label", (&words).into())]);
        let all = Models {
            adds: true,
            ..self.models()
        };
        let (theme, w, menu_name) = (*t, self.w.clone(), name.clone());
        let through = via.map(|p| {
            self.w
                .say("chat.modelPicker.modelVia", &[("label", (&words).into()), ("label2", p.into())])
        });
        let words = say(words).font_size(size).truncate();
        let chip = row().fixed().px(6.0).radius(9.0).border(1.0, t.border).color(t.muted).child(place);
        let chip = match goes {
            Some(about) => chip.tooltip(about),
            None => chip,
        };
        Some(
            row()
                .key("model")
                .min_w(0.0)
                .gap(if title { 4.0 } else { 6.0 })
                .h(if title { 40.0 } else { 36.0 })
                .px(if title { 8.0 } else { 10.0 })
                .radius(20.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::ComboBox)
                .label(if missing {
                    format!("{name}. {}", w.t("chat.modelPicker.unreachable"))
                } else {
                    name.clone()
                })
                .tooltip(if missing {
                    w.t("chat.modelPicker.unreachableHint")
                } else {
                    through.unwrap_or(name)
                })
                .on_press(act(Act::Rank(None)))
                .maybe(missing.then(|| row().fixed().size(8.0, 8.0).radius(4.0).fill(t.danger)))
                .child(if title {
                    words.weight(500.0)
                } else {
                    // Its beginning stays readable beside the chips.
                    words.color(t.muted).max_w(128.0).min_w(32.0)
                })
                .maybe((!id.is_empty()).then_some(chip))
                .child(pic(Pic::Down, 14.0).color(if title { t.text } else { t.muted }))
                .popup(if title { Side::Below } else { Side::Above }, move || {
                    all.menu(&theme, &w, menu_name.clone(), true, |id| {
                        run(ChatCommand::Model { id, custom: false })
                    })
                })
                // Over the whole message box, so what is typed stays in sight.
                .when(!title, |b| b.popup_beside("composer").popup_room(6.0, 8.0).popup_at_end()),
        )
    }
}

impl Desk {
    /// The models Code can use, in the chats' own menu (`ModelPicker` in `session-view.tsx`). Presets are for chats.
    pub(crate) fn code_models(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        let names = self.chats.state.as_ref().map(|s| &s.model_names);
        let offer = |m: &crate::desk::Model| {
            let place = match m.place() {
                None => "hosted",
                Some(p) if crate::foot::is_here(p) => "device",
                Some(_) => "provider",
            };
            // What the chats know of it, or what its listing says.
            let name = names.and_then(|n| n.get(&m.id)).cloned().unwrap_or_else(|| ModelName {
                title: m.title.clone(),
                place: place.to_owned(),
                provider: m.place().map(str::to_owned),
                blurb: None,
                best: Vec::new(),
                ranks: Default::default(),
                fast: false,
                prefix: None,
                facts: Vec::new(),
                tags: String::new(),
                efforts: Vec::new(),
            });
            Offer {
                id: m.id.clone(),
                name,
                sees: m.listing["vision"] == true,
                watches: m.listing["video"] == true,
            }
        };
        let chosen = self.model().filter(|m| self.models.iter().any(|x| x.id == m.id));
        let words = chosen.map_or_else(
            || {
                // The session's own model isn't offered now: say so, and let another be picked.
                let gone = self.session().and_then(|s| s.model.clone()).unwrap_or_default();
                w.say("code.codeWorkspace.missing", &[("agent", (&gone).into())])
            },
            |m| m.title.clone(),
        );
        let all = Models {
            all: self.models.iter().map(offer).collect(),
            chosen: chosen.map(|m| m.id.clone()).unwrap_or_default(),
            presets: Rc::new([]),
            picked: None,
            filter: self.chats.filter.clone(),
            rank: self.chats.rank,
            // They are added in Settings, which the chats bring.
            adds: self.chats.state.is_some(),
            more: self.chats.state.as_ref().and_then(|s| self.chats.gets.on(s)),
        };
        let name = w.say("chat.modelPicker.model", &[("label", (&words).into())]);
        let (theme, w, menu_name) = (*t, w.clone(), name.clone());
        row()
            .key("model")
            .min_w(72.0)
            .max_w(260.0)
            .gap(6.0)
            .h(36.0)
            .px(10.0)
            .radius(18.0)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .role(Role::ComboBox)
            .label(name.clone())
            .tooltip(name)
            .on_press(act(Act::Rank(None)))
            .child(say(words).truncate())
            .child(pic(Pic::Down, 14.0))
            .popup(Side::Above, move || all.menu(&theme, &w, menu_name.clone(), false, Msg::Model))
            .popup_beside("composer")
            .popup_room(6.0, 8.0)
            .popup_at_end()
    }
}

/// Words the web app sets paler than its quiet ones, for what is said better elsewhere on the row.
fn faint(words: El<Msg>) -> El<Msg> {
    words.allow(Rule::Contrast, "the model menu's side notes are as pale as the web app's")
}

/// A model that can be picked.
struct Offer {
    id: String,
    name: ModelName,
    sees: bool,
    watches: bool,
}

/// The models on offer, as the picker lists them (`ModelPicker`).
#[derive(Clone)]
struct Models {
    all: Rc<[Offer]>,
    chosen: String,
    /// The user's presets: id, name and the name of the model; and the one picked.
    presets: Rc<[(String, String, String)]>,
    picked: Option<String>,
    filter: String,
    rank: Option<&'static str>,
    /// More can be added from here: the picker of a message field has it, the one under a reply only lists them.
    adds: bool,
    /// What can be started or downloaded here, where more can be added.
    more: Option<Offering>,
}

/// The picker says these three the same in every language.
const USES: [(&str, &str); 3] = [("chat", "Chat"), ("coding", "Coding"), ("vision", "Vision")];

impl Models {
    /// `presets`: also the user's own.
    fn menu(&self, t: &Theme, w: &Words, name: String, presets: bool, pick: fn(String) -> Msg) -> El<Msg> {
        let typed = self.filter.trim().to_lowercase();
        let fits = |m: &&Offer| {
            let all = format!("{} {} {}", m.id, m.name.title, m.name.provider.as_deref().unwrap_or_default());
            typed.is_empty() || all.to_lowercase().contains(&typed)
        };
        let shown: Vec<&Offer> = self.all.iter().filter(fits).collect();
        let line = |m: &&Offer| self.line(t, w, m, pick);
        let head = |words: String, more: String| {
            let small = |s: String| text(s).font_size(11.0).line_height(1.4);
            row()
                .gap(8.0)
                .px(10.0)
                .pt(12.0)
                .pb(4.0)
                .child(small(words).weight(500.0).color(t.muted).grow().role(Role::Heading))
                .child(faint(small(more).color(t.muted.with_alpha(0.7))))
        };
        // Any model of a provider can be asked for by the name it has there, also one that isn't listed.
        let mut providers: Vec<(&str, &str)> = Vec::new();
        for n in self.all.iter().map(|m| &m.name).filter(|_| self.adds && presets) {
            if let (Some(prefix), Some(label)) = (&n.prefix, &n.provider)
                && !providers.iter().any(|p| p.0 == prefix)
            {
                providers.push((prefix, label));
            }
        }
        let own = self.filter.trim();
        let whole = !own.is_empty() && own.chars().count() <= 200 && !own.chars().any(|c| c.is_whitespace() || c.is_control());
        let named: Vec<El<Msg>> = providers
            .iter()
            .filter(|_| whole)
            .map(|(prefix, label)| (format!("{prefix}{own}"), label))
            .filter(|(id, _)| !self.all.iter().any(|m| m.id == *id))
            .map(|(id, label)| Self::named(t, w, own, id, label))
            .collect();
        let field = (self.adds || self.all.len() > 12).then(|| {
            let field = input(&self.filter)
                .key("filter-models")
                .placeholder(w.t(if providers.is_empty() {
                    "chat.modelPicker.searchModels"
                } else {
                    "chat.modelPicker.searchOrTypeAny"
                }))
                .label(w.t("chat.modelPicker.filterModelsOrType"))
                .font_size(SMALL)
                .min_h(36.0)
                .px(12.0)
                .radius(8.0)
                .fill(t.surface)
                .stays_open()
                .on_input(|s| act(Act::Filter(s)));
            col()
                .fixed()
                .align(Align::Stretch)
                .child(col().align(Align::Stretch).p(8.0).child(field))
                .child(ui::divider(t))
        });
        let uses: Vec<_> = USES
            .iter()
            .filter(|u| self.all.iter().any(|m| m.name.ranks.contains_key(u.0)))
            .collect();
        let chips = (!uses.is_empty()).then(|| {
            let chip = |id: Option<&'static str>, words: String| {
                let on = self.rank == id;
                let chip = row()
                    .key(format!("rank-{}", id.unwrap_or("all")))
                    .share(1.0)
                    .center()
                    .h(32.0)
                    .radius(16.0)
                    .color(if on { t.text } else { t.muted })
                    .hover_color(t.text)
                    .target()
                    .role(Role::Button)
                    .label(words.clone())
                    .checked(on)
                    .stays_open()
                    .on_press(act(Act::Rank(id)))
                    .child(text(words).font_size(12.0).weight(500.0));
                if on {
                    chip.fill(t.background).shadow(1.0, 2.0, Color::BLACK.with_alpha(0.08))
                } else {
                    chip
                }
            };
            row()
                .fixed()
                .margin(8.0, 8.0, 0.0, 8.0)
                .gap(2.0)
                .p(2.0)
                .radius(18.0)
                .fill(t.surface)
                .role(Role::Group)
                .label(w.t("chat.modelPicker.rankModelsFor"))
                .child(chip(None, w.t("chat.modelPicker.all")))
                .children(uses.iter().map(|u| chip(Some(u.0), u.1.to_owned())))
        });
        let mut list = col().align(Align::Stretch).scroll().p(6.0).role(Role::ListBox).label(name.clone());
        let nothing = || say(w.t("chat.modelPicker.noModelMatches")).color(t.muted).px(12.0).py(12.0);
        if !typed.is_empty() && shown.is_empty() && named.is_empty() {
            list = list.child(nothing());
        }
        list = list.children(named);
        if let Some(focus) = self.rank {
            let rank = |m: &Offer| m.name.ranks.get(focus).copied().unwrap_or_default();
            let mut ranked: Vec<&Offer> = shown.into_iter().filter(|m| rank(m) > 0.0).collect();
            ranked.sort_by(|a, b| rank(b).total_cmp(&rank(a)));
            let words = w.say("chat.modelPicker.bestFor2", &[("focus", focus.into())]);
            list = list
                .child(head(words, w.t("chat.modelPicker.bestFirst")).tooltip(w.t("chat.modelPicker.rankedFromEachMaker")))
                .maybe((ranked.is_empty() && typed.is_empty()).then(nothing))
                .children(ranked.iter().map(line));
        } else {
            let fits = |p: &&(String, String, String)| typed.is_empty() || format!("{} {}", p.1, p.2).to_lowercase().contains(&typed);
            let mut of = self.presets.iter().filter(|_| presets).filter(fits).peekable();
            if of.peek().is_some() {
                list = list
                    .child(head(w.t("chat.modelPicker.presets"), w.t("chat.modelPicker.presetsHint")))
                    .children(of.map(|p| self.preset(t, w, p)));
            }
            let here: Vec<_> = shown.iter().filter(|m| m.name.place == "device").map(line).collect();
            let more = self.more.as_ref().filter(|_| self.adds);
            if !here.is_empty() || more.is_some() {
                list = list
                    .child(
                        head(w.t("chat.modelPicker.onThisComputer"), w.t("chat.modelPicker.privateOffline"))
                            .tooltip(w.t("chat.modelPicker.runningInNeuralgtrDesktop")),
                    )
                    .children(here)
                    .maybe(more.map(|m| m.view(t, w, &typed)));
            }
            // The user's other computers, each under its name.
            let away: Vec<_> = shown.iter().filter(|m| m.name.place == "anywhere").collect();
            let mut computers: Vec<&String> = away.iter().filter_map(|m| m.name.provider.as_ref()).collect();
            computers.dedup();
            for name in computers {
                let hint = w.say("chat.modelPicker.anywhereHint", &[("name", name.into())]);
                let on = away.iter().filter(|m| m.name.provider.as_ref() == Some(name));
                list = list
                    .child(head(w.t("chat.modelPicker.anywhere"), hint).tooltip(w.t("chat.modelPicker.anywhereTitle")))
                    .children(on.map(|m| line(m)));
            }
            for (place, words, more) in [
                ("provider", "chat.modelPicker.yourOwnModels", "chat.modelPicker.withYourKeys"),
                ("hosted", "chat.modelPicker.hostedOpenModels", "chat.modelPicker.onOurServers"),
            ] {
                let about = (place == "hosted").then(|| w.t("chat.modelPicker.openModelsMadeBy"));
                let mut of = shown.iter().filter(|m| m.name.place == place).peekable();
                if of.peek().is_some() {
                    let head = head(w.t(words), w.t(more));
                    let head = match about {
                        Some(about) => head.tooltip(about),
                        None => head,
                    };
                    list = list.child(head).children(of.map(line));
                }
            }
        }
        style::menu(t)
            .label(name)
            .w(384.0)
            .p(0.0)
            .radius(16.0)
            .max_h(544.0)
            .clip()
            .fill(t.background)
            .maybe(field)
            .maybe(chips)
            .child(list)
            .maybe(self.adds.then(|| Self::adding(t, w)))
    }

    /// A provider's model by the name typed for it.
    fn named(t: &Theme, w: &Words, typed: &str, id: String, provider: &str) -> El<Msg> {
        let words = w.say("chat.modelPicker.use", &[("typed", typed.into())]);
        let with = format!("{} {provider}{}", w.t("chat.modelPicker.with"), w.t("chat.modelPicker.evenIfItIsn"));
        col()
            .key(format!("named-{id}"))
            .fixed()
            .align(Align::Stretch)
            .px(10.0)
            .py(8.0)
            .radius(12.0)
            .hover_fill(hover(t))
            .target()
            .role(Role::ListBoxOption)
            .label(format!("{words} {with}"))
            .on_press(run(ChatCommand::Model { id, custom: true }))
            .child(say(words).weight(500.0).truncate())
            .child(text(with).font_size(12.0).line_height(16.0 / 12.0).color(t.muted))
    }

    /// The buttons at its foot, wherever the list is scrolled to. Both lead to Settings, Models.
    fn adding(t: &Theme, w: &Words) -> El<Msg> {
        let button = |key: &str, p: Pic, words: &str, hint: &str| {
            let words = w.t(words);
            row()
                .key(key)
                .share(1.0)
                .min_w(0.0)
                .center()
                .gap(6.0)
                .min_h(36.0)
                .px(10.0)
                .radius(12.0)
                .fill(t.surface)
                .color(t.text.with_alpha(0.85))
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .tooltip(w.t(hint))
                .on_press(act(Act::Setting(Setting::Open(Some(Section::Models)))))
                .child(pic(p, 15.0))
                .child(text(words).font_size(13.0).weight(500.0).truncate())
        };
        let local = button(
            "add-local-model",
            Pic::Monitor,
            "chat.modelPicker.addLocal",
            "chat.modelPicker.addLocalHint",
        );
        let hint = "chat.modelPicker.openaiAnthropicDeepseekGemini";
        let key = button("add-api-key", Pic::Key, "chat.modelPicker.addApiKey", hint);
        col()
            .fixed()
            .align(Align::Stretch)
            .child(ui::divider(t))
            .child(row().p(8.0).gap(6.0).child(local).child(key))
    }

    fn preset(&self, t: &Theme, w: &Words, (id, name, model): &(String, String, String)) -> El<Msg> {
        let on = self.picked.as_ref() == Some(id);
        let of = w.say("chat.modelPicker.presetModel", &[("model", model.into())]);
        row()
            .key(format!("pick-preset-{id}"))
            .fixed()
            .align(Align::Start)
            .gap(12.0)
            .px(10.0)
            .py(10.0)
            .radius(12.0)
            .target()
            .role(Role::ListBoxOption)
            .label(name.clone())
            .checked(on)
            .when(on, |r| r.fill(hover(t)))
            .hover_fill(hover(t))
            .on_press(run(ChatCommand::Preset { id: id.clone() }))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(2.0)
                    .child(say(name.clone()).weight(500.0).truncate())
                    .child(text(of).font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate()),
            )
            .child(if on { pic(Pic::Check, 16.0) } else { row().fixed().w(16.0) })
    }

    fn line(&self, t: &Theme, w: &Words, m: &Offer, pick: fn(String) -> Msg) -> El<Msg> {
        let on = m.id == self.chosen && self.picked.is_none();
        let n = &m.name;
        let best = (!n.best.is_empty()).then(|| {
            let words = w.say("chat.modelPicker.bestFor", &[("join", (&n.best.join(" & ")).into())]);
            let words = text(words)
                .font_size(10.5)
                .line_height(16.0 / 10.5)
                .weight(500.0)
                .color(t.background);
            row()
                .fixed()
                .px(8.0)
                .py(1.0)
                .radius(9.0)
                .fill(t.text)
                .tooltip(w.t("chat.modelPicker.ranksHighestOfThe"))
                .child(words)
        });
        let via = |key: &str, args: &[_]| w.say(key, args);
        let about = match (&n.blurb, &n.provider) {
            (Some(b), Some(p)) => Some(via("chat.modelPicker.via", &[("blurb", b.into()), ("label", p.into())])),
            (Some(b), None) => Some(b.clone()),
            (None, Some(p)) => Some(via("chat.modelPicker.via2", &[("label", p.into())])),
            _ => None,
        };
        let quiet = |s: String| text(s).font_size(11.0).line_height(16.0 / 11.0);
        let can = [
            (
                m.sees,
                Pic::Image,
                "chat.modelPicker.images",
                "chat.modelPicker.readsImagesYouAttach",
            ),
            (
                m.watches,
                Pic::Video,
                "chat.modelPicker.video",
                "chat.modelPicker.watchesVideosYouAttach",
            ),
            (n.fast, Pic::Bolt, "chat.modelPicker.fast", "chat.modelPicker.aMixtureOfExperts"),
        ];
        let can = can.into_iter().filter(|c| c.0).map(|(_, p, key, note)| {
            row()
                .tooltip(w.t(note))
                .fixed()
                .gap(4.0)
                .color(t.text.with_alpha(0.7))
                .child(pic(p, 12.0))
                .child(quiet(w.t(key)))
        });
        let pale = t.muted.with_alpha(0.8);
        let fact = |(i, f): (usize, &ngtr_chat::Fact)| {
            let dot = (i > 0).then(|| row().fixed().size(2.0, 2.0).radius(1.0).fill(pale));
            row()
                .fixed()
                .gap(6.0)
                .tooltip(f.note.clone())
                .maybe(dot)
                .child(faint(quiet(f.label.clone()).color(pale)))
        };
        // They wrap as one, with dots only between them.
        let facts = (!n.facts.is_empty()).then(|| row().fixed().gap(6.0).children(n.facts.iter().enumerate().map(fact)));
        row()
            .key(format!("pick-{}", m.id))
            .fixed()
            .gap(12.0)
            .px(10.0)
            .py(10.0)
            .radius(12.0)
            .target()
            .role(Role::ListBoxOption)
            .label(n.title.clone())
            .checked(on)
            .when(on, |r| r.fill(hover(t)))
            .hover_fill(hover(t))
            .on_press(pick(m.id.clone()))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(2.0)
                    .child(
                        row()
                            .gap(8.0)
                            .child(say(n.title.clone()).weight(500.0).truncate().tooltip(m.id.clone()))
                            .maybe(best),
                    )
                    .maybe(about.map(|s| text(s).font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate()))
                    .child(
                        row()
                            .wrap()
                            .gap(10.0)
                            .when(!n.tags.is_empty(), |r| r.tooltip(n.tags.clone()))
                            .children(can)
                            .maybe(facts),
                    ),
            )
            .child(if on { pic(Pic::Check, 16.0) } else { row().fixed().w(16.0) })
    }
}

/// What a row of the talk is drawn with.
struct Line<'a, O, B, P, N> {
    t: &'a Theme,
    w: &'a Rc<Words>,
    how: &'a Reading,
    open: O,
    blocks: B,
    picture: P,
    media: &'a std::collections::HashMap<String, Made>,
    name: N,
    editing: Option<&'a (String, String)>,
    copied: bool,
    /// It is being read aloud.
    read: bool,
    /// The microphone is on.
    listens: bool,
    busy: bool,
    /// What is said of the reply that hasn't started.
    waits: Option<&'a ngtr_chat::WaitStep>,
    narrow: bool,
    shared: bool,
    /// The shared chat is the user's, and who the user is in it.
    owner: bool,
    me: Option<String>,
    /// The one about what the chat remembered.
    tip: Option<&'a Tip>,
    /// The width it has.
    wide: f32,
    others: &'a Models,
}

impl<'a, O, B, P, N> Line<'a, O, B, P, N>
where
    O: Fn(&str) -> bool,
    B: Fn(&str) -> Option<Rc<Vec<Block>>>,
    P: Fn(&str) -> Option<&'a Image>,
    N: Fn(&str) -> Option<String>,
{
    /// A quiet line that opens to more.
    fn fold(&self, id: String, p: Pic, words: String, failed: Option<String>, running: bool) -> El<Msg> {
        let open = (self.open)(&id);
        self.header(id, p, words, failed, running, open)
    }

    fn header(&self, id: String, p: Pic, words: String, failed: Option<String>, running: bool, open: bool) -> El<Msg> {
        let t = self.t;
        let said = say(words.clone()).truncate();
        row().child(
            row()
                .key(format!("fold-{id}"))
                .min_w(0.0)
                .gap(8.0)
                .px(4.0)
                .min_h(36.0)
                .radius(8.0)
                .color(t.muted)
                .hover_color(t.text)
                .target()
                .role(Role::Button)
                .label(words)
                .checked(open)
                .on_press(act(Act::Fold(id)))
                .child(pic(p, 14.0))
                .child(if running { style::shimmer(self.t, said) } else { said })
                .maybe(failed.map(|f| say(f).color(t.danger).fixed()))
                .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0)),
        )
    }

    /// A line of the reply itself that opens to more, no taller than its words: what it searched, read or kept.
    fn quiet(&self, id: String, p: Pic, words: String, how: Quiet) -> El<Msg> {
        let open = (self.open)(&id);
        let (size, icon, arrow, gap) = if how.small {
            (12.0, 13.0, 12.0, 4.0)
        } else {
            (SMALL, 15.0, 14.0, 6.0)
        };
        let line = if how.small { 16.0 / 12.0 } else { LINE };
        let said = text(words.clone()).font_size(size).line_height(line).truncate();
        let head = row()
            .key(format!("fold-{id}"))
            .min_w(0.0)
            .gap(gap)
            .color(if how.failed { self.t.danger } else { self.t.muted })
            .label(words)
            .child(if how.running { pic(p, icon).pulse(2.0, 0.0) } else { pic(p, icon) })
            .child(said);
        if !how.opens {
            return head;
        }
        head.target()
            .role(Role::Button)
            .checked(open)
            .on_press(act(Act::Fold(id)))
            .child(pic(if open { Pic::Less } else { Pic::Down }, arrow))
    }

    /// What a fold opens to, beside a line.
    fn beside(&self, inside: El<Msg>) -> El<Msg> {
        let edge = row().fixed().w(1.0).fill(self.t.border);
        row().align(Align::Stretch).gap(12.0).child(edge).child(inside.grow())
    }

    fn tools(&self, r: &Row, runs: &[&Message]) -> El<Msg> {
        let Some(tools) = &r.tools else { return row() };
        let calls: Vec<_> = runs.iter().filter_map(|m| m.code_run.as_ref().map(|c| (&m.id, c))).collect();
        let first = calls.iter().find(|c| c.1.running).or(calls.first());
        let failed = (tools.failed > 0).then(|| self.w.say("chat.messageBubble.failed", &[("failed", tools.failed.into())]));
        let head = self.fold(
            r.id.clone(),
            first.map_or(Pic::Terminal, |c| kind(c.1)),
            tools.words.clone(),
            failed,
            tools.running,
        );
        let inside = (self.open)(&r.id).then(|| {
            self.beside(
                col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .children(calls.iter().map(|(id, c)| self.call(id, c))),
            )
        });
        col().align(Align::Stretch).gap(4.0).child(head).maybe(inside)
    }

    /// One call in a row of its own, with the app its server showed.
    fn shown_call(&self, id: &str, c: &ToolRun) -> El<Msg> {
        let app = Who::of_call(id, c).map(|who| crate::frames::frame(self.t, self.w, self.how, &who));
        col().align(Align::Stretch).gap(4.0).child(self.call(id, c)).maybe(app)
    }

    /// The quiet line of one call, with how it goes at its end (`ComputerRunCard`, `CodeRunCard` in message-bubble.tsx).
    fn call_line(&self, key: String, c: &ToolRun, open: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let line = |words: &str| {
            row()
                .key(format!("fold-{key}"))
                .gap(8.0)
                .min_h(32.0)
                .py(4.0)
                .color(t.muted)
                .hover_color(t.text)
                .target()
                .role(Role::Button)
                .label(words)
                .checked(open)
                .on_press(act(Act::Fold(key.clone())))
                .child(pic(kind(c), 14.0).fixed())
        };
        let Some(tool) = c.tool.as_deref() else {
            let words = w.t(match (c.running, c.ok) {
                (true, _) => "chat.messageBubble.runningPython",
                (_, true) => "chat.messageBubble.ranPython",
                _ => "chat.messageBubble.pythonFailed",
            });
            let said = say(words.clone()).truncate();
            return line(&words).child(match (c.running, c.ok) {
                (true, _) => said.pulse(2.0, 0.0),
                (_, true) => said,
                _ => said.color(t.danger),
            });
        };
        let words = say(c.code.clone());
        let words = if tool == "run_terminal" {
            words.mono().font_size(13.0)
        } else {
            words
        };
        // Only what may reach the computer waits for the user's yes.
        let itself = !matches!(kind(c), Pic::Terminal) || tool == "notify";
        let state = match (c.running, c.ok) {
            (true, _) if itself => Some("chat.messageBubble.working"),
            (true, _) => Some("chat.messageBubble.askingYou"),
            (_, false) => Some("chat.messageBubble.failed2"),
            _ => None,
        };
        let state = state.map(|state| w.t(state));
        let name = [Some(c.code.clone()), state.clone()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
        let state = state.map(|state| {
            let state = text(state)
                .key(format!("state-{key}"))
                .font_size(12.0)
                .line_height(16.0 / 12.0)
                .fixed();
            if c.running { state.pulse(2.0, 0.0) } else { state.color(t.danger) }
        });
        line(&name).child(words.truncate().grow()).maybe(state)
    }

    /// One call: a line that opens to what it was given and gave.
    fn call(&self, id: &str, c: &ToolRun) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let key = format!("call {id}");
        // A picture or video shows open, since it is the answer: pressing its line closes it.
        let open = (self.open)(&key) != c.media.is_some();
        let mono = |s: String| text(s).mono().font_size(12.0).line_height(20.0 / 12.0).selectable(true);
        let rule = || row().fixed().h(1.0).fill(t.border);
        let out = (!c.running).then(|| {
            let out = if c.output.is_empty() {
                w.t("chat.messageBubble.noOutput")
            } else {
                c.output.clone()
            };
            mono(out).color(if c.ok { t.text } else { t.danger })
        });
        let line = self.call_line(key, c, open);
        let card = || col().align(Align::Stretch).radius(12.0).border(1.0, t.border);
        if c.tool.is_none() {
            let inside = open.then(|| {
                let out = out.map(|out| col().align(Align::Stretch).gap(8.0).child(rule()).child(out));
                card().gap(8.0).px(16.0).py(12.0).child(mono(c.code.clone())).maybe(out)
            });
            return col().align(Align::Stretch).child(line).maybe(inside);
        }
        let out = out.map(|out| col().align(Align::Stretch).max_h(320.0).scroll().px(16.0).py(12.0).child(out));
        if let Some(media) = &c.media {
            return col()
                .align(Align::Stretch)
                .radius(16.0)
                .border(1.0, t.border)
                .child(line.px(16.0))
                .maybe(open.then(rule))
                .maybe(open.then(|| self.made(media, c.code.clone())))
                .maybe((open && out.is_some()).then(rule))
                .maybe(out.filter(|_| open));
        }
        // What it saw of the screen.
        let seen = (self.picture)(&seen_id(id)).filter(|_| !c.running).map(|p| {
            let high = (self.wide * p.height() as f32 / p.width() as f32).min(320.0);
            let words = w.t("chat.messageBubble.screenshot");
            let shown = image(p).fit(Fit::Contain).w_full().h(high).role(Role::Image).label(words);
            col().align(Align::Stretch).child(row().w_full().h(high).child(shown)).child(rule())
        });
        let inside = out.filter(|_| open).map(|out| card().clip().maybe(seen).child(out));
        col().align(Align::Stretch).child(line).maybe(inside)
    }

    /// What the model made (`MadeMedia` in message-bubble.tsx). A video that can't be played here is named, and can be saved.
    fn made(&self, media: &Media, alt: String) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let (name, picture, video) = match self.media.get(&media.id) {
            Some(Made::Here(name, picture)) => (name, picture.as_ref(), None),
            Some(Made::Plays(name, video)) => (name, None, Some(video)),
            Some(Made::Elsewhere) => return tiny(t, w.t("chat.messageBubble.theFileIsKept")).px(16.0).py(12.0),
            _ => return row(),
        };
        let named = (media.kind == "video" && video.is_none()).then(|| {
            row()
                .gap(8.0)
                .px(16.0)
                .pt(12.0)
                .child(pic(Pic::Video, 16.0).fixed())
                .child(say(name.clone()).truncate())
        });
        let video = video.map(|v| v.view(&media.id, &alt, self.wide));
        let shown = picture.map(|p| {
            // As wide as the card, no taller than `max-h-[32rem]`.
            let high = (self.wide * p.height() as f32 / p.width() as f32).min(512.0);
            row()
                .w_full()
                .h(high)
                .child(image(p).fit(Fit::Contain).w_full().h(high).role(Role::Image).label(alt))
        });
        let words = w.t("chat.messageBubble.download");
        let save = row()
            .key(format!("download-{}", media.id))
            .px(16.0)
            .min_h(32.0)
            .color(t.muted)
            .hover_color(t.text)
            .target()
            .role(Role::Button)
            .label(words.clone())
            .on_press(act(Act::Download(media.id.clone(), name.clone())))
            .child(text(words).font_size(12.0));
        col()
            .align(Align::Stretch)
            .maybe(named)
            .maybe(video)
            .maybe(shown)
            .child(row().child(save))
    }

    fn versions(&self, m: &Message) -> Option<El<Msg>> {
        let v = m.versions.filter(|v| v.count > 1)?;
        let (t, w) = (self.t, self.w);
        let turn = |p: Pic, key: &str, off: bool, to: usize| {
            let press = run(ChatCommand::Version {
                chat: None,
                id: m.id.clone(),
                to,
            });
            round(t, p, 14.0, w.t(key), press)
                .size(24.0, 28.0)
                .when(off || self.busy, style::pale(0.3))
        };
        Some(
            row()
                .role(Role::Group)
                .label(w.t("chat.messageBubble.versions"))
                .child(turn(
                    Pic::Before,
                    "chat.messageBubble.previousVersion",
                    v.index == 0,
                    v.index.saturating_sub(1),
                ))
                .child(tiny(t, format!("{}/{}", v.index + 1, v.count)).even_figures())
                .child(turn(
                    Pic::Next,
                    "chat.messageBubble.nextVersion",
                    v.index + 1 == v.count,
                    v.index + 1,
                )),
        )
    }

    fn copy(&self, id: &str, words: String) -> El<Msg> {
        let (p, name) = if self.copied {
            (Pic::Check, "ui.copyButton.copied")
        } else {
            (Pic::Copy, "chat.dataTable.copy")
        };
        action(self.t, p, self.w.t(name), false, act(Act::Copy(id.to_owned(), words)))
    }

    /// Without an author it isn't on the server yet, so it is the user's.
    fn own(&self, m: &Message) -> bool {
        m.author.as_ref().is_none_or(|a| a.id.is_some() && a.id == self.me)
    }

    /// Whose message it is, or whose a reply answers.
    fn author(&self, m: &Message, reply: bool) -> Option<El<Msg>> {
        let who = m.author.as_ref().filter(|_| self.shared && !self.own(m))?;
        let name = if reply {
            self.w.say("chat.messageBubble.answering", &[("name", (&who.name).into())])
        } else {
            who.name.clone()
        };
        Some(label(self.t, name).px(4.0))
    }

    /// In a shared chat: someone else's message is reported, and one's own (anyone's, by the chat's owner) removed for everyone
    /// after a second press.
    fn shared_actions(&self, m: &Message) -> Vec<El<Msg>> {
        let (t, w) = (self.t, self.w);
        if !self.shared {
            return Vec::new();
        }
        let report = (!self.own(m)).then(|| {
            let press = act(Act::Share(Share::ReportMessage(m.id.clone())));
            action(t, Pic::Flag, w.t("chat.messageBubble.reportMessage"), false, press)
                .key(format!("report-{}", m.id))
                .tooltip(w.t("chat.messageBubble.report"))
        });
        let remove = (self.owner || self.own(m)).then(|| {
            let name = w.t("chat.messageBubble.removeMessageForEveryone");
            let (theme, sure, id, title) = (*t, w.t("chat.messageBubble.confirmRemove"), m.id.clone(), name.clone());
            row()
                .key(format!("remove-{}", m.id))
                .fixed()
                .center()
                .size(32.0, 32.0)
                .radius(16.0)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(name)
                .tooltip(w.t("chat.messageBubble.removeForEveryone"))
                .child(pic(Pic::Trash, 15.0))
                .popup(Side::Above, move || {
                    let press = run(ChatCommand::MessageRemove {
                        chat: None,
                        id: id.clone(),
                    });
                    // A question, so it is read whole.
                    let yes = row()
                        .gap(10.0)
                        .px(10.0)
                        .py(8.0)
                        .radius(12.0)
                        .color(theme.danger)
                        .hover_fill(hover(&theme))
                        .target()
                        .role(Role::MenuItem)
                        .label(sure.clone())
                        .on_press(press)
                        .child(pic(Pic::Trash, 16.0))
                        .child(say(sure.clone()).grow().min_w(0.0));
                    menu(&theme, title.clone(), 320.0).child(yes)
                })
        });
        report.into_iter().chain(remove).collect()
    }

    fn mine(&self, m: &Message) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        if let Some((id, words)) = self.editing.filter(|e| e.0 == m.id) {
            let id = id.clone();
            let field = input(words)
                .key("edit-message")
                .multiline()
                .spelled()
                .label(w.t("chat.messageBubble.editMessage"))
                .font_size(16.0)
                .line_height(1.75)
                .min_h(48.0)
                .max_h(288.0)
                .px(8.0)
                .py(4.0)
                .on_input(move |s| act(Act::Editing(Some((id.clone(), s)))))
                .on_submit(act(Act::Edited));
            let buttons = row()
                .justify(Justify::End)
                .gap(8.0)
                .child(style::plain_button(t, w.t("chat.messageBubble.cancel"), act(Act::Editing(None))))
                .child(
                    style::main_button(t, w.t("chat.messageBubble.send"), act(Act::Edited))
                        .key("save-edit")
                        .when(words.trim().is_empty() || self.busy, style::pale(0.4)),
                );
            return col()
                .align(Align::Stretch)
                .gap(8.0)
                .p(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.background)
                .on_dismiss(act(Act::Editing(None)))
                .child(field)
                .child(buttons);
        }
        let small = |id: &str| (self.picture)(id);
        let files: Vec<_> = m.attachments.iter().filter_map(file).collect();
        let files = (!files.is_empty()).then(|| {
            let all = files.iter().map(|a| chip(t, w, a, small(&a.id), None));
            row().wrap().justify(Justify::End).gap(8.0).max_w(self.wide * 0.85).children(all)
        });
        let note = match (m.steer, m.scheduled) {
            (true, _) => Some("chat.messageBubble.sentWhileItWorked"),
            (_, true) => Some("chat.messageBubble.scheduled"),
            _ => None,
        };
        let fold = format!("long-{}", m.id);
        let open = !m.long || (self.open)(&fold);
        let bubble = (!m.content.is_empty()).then(|| {
            let words = |s: &str| {
                let words = text(s.to_owned()).font_size(16.0).line_height(1.75).wrap_wide().selectable(true);
                words.when(!open, |w| w.allow(Rule::Spills, "the rest shows with Show more"))
            };
            let part = |p: &Quoted| {
                if p.quote {
                    row()
                        .align(Align::Stretch)
                        .gap(12.0)
                        .role(Role::Blockquote)
                        .child(row().fixed().w(2.0).fill(t.text.with_alpha(0.3)))
                        .child(words(&p.text).color(t.muted))
                } else {
                    words(&p.text)
                }
            };
            let bubble = col().max_w(self.wide * 0.85).px(20.0).py(10.0).radius(24.0).fill(soft(t).0);
            let bubble = if m.quoted.is_empty() {
                bubble.child(words(&m.content))
            } else {
                bubble.align(Align::Start).gap(8.0).children(m.quoted.iter().map(part))
            };
            if open {
                return bubble;
            }
            // Its beginning, going out at the bottom: `max-h-56` and its mask.
            let fade = row()
                .absolute(None, Some(0.0), Some(0.0), Some(0.0))
                .h(FOLDED * 0.4)
                .gradient(90.0, [(0.0, t.background.with_alpha(0.0)), (1.0, t.background)]);
            stack().max_w(self.wide * 0.85).max_h(FOLDED).clip().child(bubble).child(fade)
        });
        let more = (m.long && !m.content.is_empty()).then(|| {
            let words = w.t(if open { "chat.longText.showLess" } else { "chat.longText.showMore" });
            row()
                .key(fold.clone())
                .gap(4.0)
                .min_h(36.0)
                .px(12.0)
                .radius(18.0)
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .expanded(open)
                .on_press(act(Act::Fold(fold.clone())))
                .child(label(t, words))
                .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0))
        });
        let versions = self.versions(m);
        let seen = self.narrow || versions.is_some();
        let edit = (!self.shared).then(|| {
            let press = act(Act::Editing(Some((m.id.clone(), m.content.clone()))));
            action(t, Pic::Edit, w.t("chat.messageBubble.editMessage"), self.busy, press).tooltip(w.t("chat.messageBubble.edit"))
        });
        col()
            .align(Align::End)
            .gap(4.0)
            .maybe(self.author(m, false))
            .maybe(note.map(|n| tiny(t, w.t(n)).px(4.0)))
            .maybe(files)
            .maybe(bubble)
            .maybe(more)
            .child(
                row()
                    .gap(2.0)
                    .when(!seen, El::on_approach)
                    .maybe(versions)
                    .maybe((!m.content.is_empty()).then(|| self.copy(&m.id, m.content.clone())))
                    .children(self.shared_actions(m))
                    .maybe(edit),
            )
    }

    fn reply(&self, m: &Message, r: &Row, turn: &[&Message], last: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let writing = self.busy && last;
        let note = |key: &str| say(w.t(key)).color(t.muted);
        let words = if let Some(said) = (self.blocks)(&m.id) {
            let paper = Paper {
                t,
                w,
                id: &m.id,
                how: self.how,
                size: SIZE,
                bare: false,
                canvas: true,
                live: last && !self.busy,
            };
            Some(paper.blocks(&said))
        } else if writing && m.reasoning.is_none() {
            // Until its first words.
            Some(crate::waiting::line(t, w, self.waits, m.retry.as_deref()))
        } else if writing || !m.tool_calls.is_empty() {
            None
        } else if m.finish.as_deref() == Some("stopped") {
            Some(note("chat.messageBubble.youStoppedThisReply"))
        } else {
            Some(note("chat.messageBubble.theModelSentAn"))
        };
        let ended = m
            .cut
            .clone()
            .or_else(|| (m.finish.as_deref() == Some("length")).then(|| w.t("chat.messageBubble.stoppedAtTheMax")));
        let more = ended.filter(|_| !writing && last && !m.content.is_empty()).map(|why| {
            row()
                .wrap()
                .gap(8.0)
                .child(tiny(t, why))
                .child(style::button(t, w.t("chat.messageBubble.continue"), run(ChatCommand::Continue { chat: None })).key("continue"))
        });
        col()
            .align(Align::Stretch)
            .gap(4.0)
            .maybe(self.author(m, true))
            .maybe(m.search.as_ref().map(|s| self.search(&m.id, s)))
            .maybe(self.knowledge(m))
            .maybe(self.thinking(m, writing && m.content.is_empty()))
            .maybe(words)
            .maybe(m.under.as_ref().filter(|_| !writing).map(|u| self.sources(m, u)))
            .maybe(self.memory(m).filter(|_| !writing))
            .maybe(more)
            .maybe((!writing && !r.goes_on).then(|| self.under(m, turn, last)))
    }

    /// What can be done with a reply, and what it took.
    fn under(&self, m: &Message, turn: &[&Message], last: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let copied = words_of(turn);
        let aloud = copied.clone();
        let first = turn.first().copied().unwrap_or(m);
        let versions = self.versions(first);
        let seen = last || self.narrow || self.read || versions.is_some();
        let model = m.stats.as_ref().and_then(|s| s.model.as_ref());
        let writer = model.filter(|_| versions.is_some()).and_then(|id| (self.name)(id));
        let again = (last && !self.shared).then(|| {
            let press = run(ChatCommand::Regenerate { chat: None, model: None });
            action(t, Pic::Refresh, w.t("chat.messageBubble.regenerateReply"), self.busy, press)
                .key("regenerate")
                .tooltip(w.t("chat.messageBubble.regenerate"))
        });
        let took = m.stats.as_ref().filter(|s| s.tokens > 0.0).map(|s| {
            let speed = if s.ms > 0.0 { s.tokens / s.ms * 1000.0 } else { 0.0 };
            let about = if s.estimated { "~" } else { "" };
            let speed = if speed > 0.0 {
                // The catalog's number has one digit after the point, which the window's own formatter doesn't do.
                w.say("chat.messageBubble.tokS", &[("value", w.tenth(speed).as_str().into())])
            } else {
                String::new()
            };
            let cost = s.cost.map(|c| format!(" · {}", money(c))).unwrap_or_default();
            let tokens = w.say("chat.messageBubble.tokens", &[("value", (s.tokens as usize).into())]);
            label(t, format!("{about}{tokens}{speed}{cost}")).fixed()
        });
        let other = (last && !self.shared && !self.busy).then(|| {
            let (theme, words, all) = (*t, w.clone(), self.others.clone());
            action(t, Pic::Shuffle, w.t("chat.modelPicker.tryAnother"), false, act(Act::Rank(None)))
                .key("other-model")
                .popup(Side::Above, move || {
                    all.menu(&theme, &words, words.t("chat.modelPicker.tryAnother"), false, |id| {
                        run(ChatCommand::Regenerate {
                            chat: None,
                            model: Some(id),
                        })
                    })
                })
        });
        row()
            .wrap()
            .gap(2.0)
            .min_h(32.0)
            .margin(0.0, 0.0, 0.0, -6.0)
            .when(!seen, El::on_approach)
            .maybe(versions)
            .maybe((!copied.is_empty()).then(|| self.copy(&m.id, copied.clone())))
            .maybe((!copied.is_empty()).then(|| {
                let put = crate::canvas::put(copied, None);
                action(t, Pic::Canvas, w.t("chat.messageBubble.editInCanvas"), false, put).key(format!("to-canvas-{}", m.id))
            }))
            .maybe((!aloud.trim().is_empty()).then(|| {
                let press = Msg::Aloud(crate::aloud::Do::Toggle(m.id.clone(), aloud));
                let button = if self.read {
                    let name = w.t("chat.messageBubble.stopReading");
                    let plain = row().fixed().center().size(32.0, 32.0).radius(16.0).hover_fill(hover(t)).target();
                    let square = style::stop(6.0).fill(t.text);
                    plain
                        .role(Role::Button)
                        .label(name.clone())
                        .tooltip(name)
                        .on_press(press)
                        .child(square)
                } else {
                    action(t, Pic::Speaker, w.t("chat.messageBubble.readAloud"), self.listens, press)
                };
                button.key(format!("aloud-{}", m.id))
            }))
            .children(self.shared_actions(m))
            .maybe(again)
            .maybe(other)
            .maybe(writer.map(|n| label(t, n).truncate().max_w(176.0)))
            .child(spacer())
            .maybe(took)
    }

    fn thinking(&self, m: &Message, now: bool) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let thought = m.reasoning.as_ref().filter(|r| !r.trim().is_empty())?;
        let key = format!("think {}", m.id);
        let open = (self.open)(&key);
        let words = w.t(if now {
            "chat.messageBubble.thinking"
        } else {
            "chat.messageBubble.thoughtItThrough"
        });
        let said = say(words.clone());
        let head = row()
            .key(format!("fold-{key}"))
            .gap(6.0)
            .px(12.0)
            .min_h(32.0)
            .radius(16.0)
            .fill(t.surface)
            .color(t.muted)
            .hover_color(t.text)
            .target()
            .role(Role::Button)
            .label(words)
            .checked(open)
            .on_press(act(Act::Fold(key)))
            .child(pic(Pic::Bulb, 15.0))
            .child(if now { said.pulse(2.0, 0.0) } else { said })
            .child(pic(if open { Pic::Less } else { Pic::Down }, 14.0));
        let inside = open.then(|| {
            let words = text(thought.trim().to_owned())
                .font_size(SMALL)
                .line_height(24.0 / 14.0)
                .selectable(true);
            col()
                .align(Align::Stretch)
                .px(16.0)
                .py(12.0)
                .radius(16.0)
                .fill(t.surface)
                .child(words.color(t.muted))
        });
        Some(col().align(Align::Stretch).gap(8.0).pb(3.0).child(row().child(head)).maybe(inside))
    }

    fn knowledge(&self, m: &Message) -> Option<El<Msg>> {
        let count = m.knowledge.len();
        let key = format!("read {}", m.id);
        let words = self.w.say("chat.messageBubble.knowledgeRead", &[("count", count.into())]);
        let inside = (self.open)(&key).then(|| {
            let all = m.knowledge.iter().map(|d| tiny(self.t, d.clone()).truncate());
            self.beside(col().align(Align::Stretch).gap(4.0).children(all))
        });
        (count > 0).then(|| {
            let how = Quiet {
                opens: true,
                ..Quiet::default()
            };
            col()
                .align(Align::Stretch)
                .gap(6.0)
                .pb(4.0)
                .child(row().child(self.quiet(key, Pic::Book, words, how)))
                .maybe(inside)
        })
    }

    fn memory(&self, m: &Message) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let key = format!("memory {}", m.id);
        let inside = (self.open)(&key).then(|| {
            let line = |c: &ngtr_chat::MemoryChange| {
                let span = Span::new(c.text.clone());
                let how = w.say("chat.messageBubble.memoryChange", &[("kind", (&c.kind).into())]);
                let how = Span::new(format!("{how} ")).weight(500.0).color(t.text.with_alpha(0.8));
                rich(vec![how, if c.kind == "forgot" { span.strike() } else { span }])
                    .font_size(12.0)
                    .line_height(16.0 / 12.0)
                    .color(t.muted)
            };
            let all = col().align(Align::Stretch).gap(4.0).children(m.memory.iter().map(line));
            self.beside(all.child(tiny(t, w.t("chat.messageBubble.manageInSettingsMemory")).color(t.muted.with_alpha(0.8))))
        });
        let words = w.t("chat.messageBubble.memoryUpdated");
        (!m.memory.is_empty()).then(|| {
            let how = Quiet {
                opens: true,
                small: true,
                ..Quiet::default()
            };
            col()
                .align(Align::Stretch)
                .gap(6.0)
                .pt(4.0)
                .child(row().child(beside(t, w, self.tip, self.quiet(key, Pic::Bulb, words, how), Side::Above, false)))
                .maybe(inside)
        })
    }

    /// Under a finished reply that searched (`SourceList`): what to check, and a button that opens to every source.
    fn sources(&self, m: &Message, under: &ngtr_chat::Sources) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let small = |words: String| text(words).font_size(12.0).line_height(16.0 / 12.0);
        let note = |words: &String, color: Color| {
            row()
                .align(Align::Start)
                .gap(6.0)
                .pb(6.0)
                .color(color)
                .role(Role::Note)
                .child(row().fixed().pt(1.0).child(pic(Pic::Alert, 13.0)))
                .child(small(words.clone()).grow())
        };
        let key = format!("sources {}", m.id);
        let open = (self.open)(&key);
        let words = w.t("chat.searchSources.sources");
        let sites = small(format!("· {}", under.sites)).truncate();
        let button = row()
            .key(key.clone())
            .gap(6.0)
            .px(10.0)
            .py(4.0)
            .radius(13.0)
            .border(1.0, t.border)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(format!("{words} · {}", under.sites))
            .checked(open)
            .tooltip(w.t("chat.searchSources.showThePagesThis"))
            .on_press(act(Act::Fold(key)))
            .child(pic(Pic::Globe, 13.0))
            .child(small(words).fixed())
            .child(sites)
            .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0));
        let all = m.search.as_ref().map_or(&[][..], |s| &s.sources[..]);
        let line = |l: &ngtr_chat::Listed| {
            let p = all.iter().find(|p| p.n == l.n)?;
            let title = Span::new(if p.title.is_empty() { p.url.clone() } else { p.title.clone() });
            let when = p.extra.get("published").and_then(|d| d.as_str());
            let place = format!(" · {}{}", host(&p.url), when.map(|d| format!(" · {d}")).unwrap_or_default());
            Some(
                row()
                    .gap(8.0)
                    .opacity(if l.cited { 1.0 } else { 0.7 })
                    .child(tiny(t, format!("[{}]", p.n)).even_figures().fixed())
                    .child(
                        row()
                            .grow()
                            .child(
                                rich(vec![title.link(p.url.clone())])
                                    .font_size(SMALL)
                                    .line_height(LINE)
                                    .truncate()
                                    .on_link(Msg::Link),
                            )
                            .child(tiny(t, place).fixed()),
                    ),
            )
        };
        let list = open.then(|| {
            let all = col().align(Align::Stretch).gap(4.0).children(under.list.iter().filter_map(line));
            col().align(Align::Stretch).pt(8.0).child(self.beside(all))
        });
        col()
            .align(Align::Stretch)
            .pt(4.0)
            .maybe(under.unverified.as_ref().map(|n| note(n, t.danger)))
            .maybe(under.repeated.as_ref().map(|n| note(n, t.muted)))
            .child(row().child(button))
            .maybe(list)
    }

    /// The web search behind a reply (`SearchSources`), which opens to its pages.
    fn search(&self, id: &str, s: &Search) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let part = |k: &str| s.extra.get(k).cloned().unwrap_or_default();
        let research = if part("research") == true { "true" } else { "false" };
        let round = usize::try_from(part("round").as_u64().unwrap_or(0)).unwrap_or(0);
        let round = if research == "true" { round } else { 0 };
        let count = s.sources.len();
        let error = s.error.clone().unwrap_or_else(|| w.t("chat.searchSources.status.unknownError"));
        let queries = s.queries.join(" · ");
        let key = match (part("links") == true, s.status.as_str()) {
            (true, "failed") => "chat.searchSources.status.linksFailed",
            (true, "reading") => "chat.searchSources.status.readingLinks",
            (true, "stopped") => "chat.searchSources.status.linksStopped",
            (true, _) => "chat.searchSources.status.readLinks",
            (_, "failed") => "chat.searchSources.status.searchFailed",
            (_, "stopped") => "chat.searchSources.status.stopped",
            (_, "searching") if !s.queries.is_empty() => "chat.searchSources.status.searchingQueries",
            (_, "searching") => "chat.searchSources.status.searching",
            (_, "reading") => "chat.searchSources.status.reading",
            _ if count > 0 => "chat.searchSources.status.done",
            _ => "chat.searchSources.status.noResults",
        };
        // One message counts the searches, the other names them.
        let queries = if key.ends_with("done") {
            s.queries.len().max(1).into()
        } else {
            (&queries).into()
        };
        let args = [
            ("error", (&error).into()),
            ("research", research.into()),
            ("round", round.into()),
            ("count", count.into()),
            ("queries", queries),
        ];
        let words = w.say(key, &args);
        let fold = format!("search {id}");
        let running = matches!(s.status.as_str(), "searching" | "reading");
        let inside = ((self.open)(&fold) && count > 0).then(|| {
            let line = |p: &ngtr_chat::Source| {
                let title = Span::new(if p.title.is_empty() { p.url.clone() } else { p.title.clone() });
                let title = title.link(p.url.clone());
                let when = p
                    .extra
                    .get("published")
                    .and_then(|d| d.as_str())
                    .map(|d| format!(" · {d}"))
                    .unwrap_or_default();
                row()
                    .align(Align::Start)
                    .gap(8.0)
                    .child(tiny(t, format!("[{}]", p.n)).even_figures().fixed())
                    .child(
                        col()
                            .grow()
                            .align(Align::Stretch)
                            .child(rich(vec![title]).font_size(SMALL).line_height(LINE).truncate().on_link(Msg::Link))
                            .child(tiny(t, format!("{}{when}", host(&p.url))).truncate()),
                    )
            };
            let looked = (!s.queries.is_empty()).then(|| {
                let words = s.queries.join(" · ");
                tiny(t, w.say("chat.searchSources.queries", &[("join", (&words).into())]))
            });
            let service = (part("service") == true).then(|| tiny(t, w.t("chat.searchSources.service")));
            let all = col().align(Align::Stretch).gap(6.0).maybe(looked).maybe(service);
            self.beside(all.children(s.sources.iter().map(line)))
        });
        let how = Quiet {
            opens: count > 0 && !running,
            running,
            failed: s.status == "failed",
            small: false,
        };
        let head = row().child(self.quiet(fold, Pic::Globe, words, how));
        col().align(Align::Stretch).gap(8.0).pb(4.0).child(head).maybe(inside)
    }
}

/// How a [`Line::quiet`] line looks and whether there is more under it.
#[derive(Clone, Copy, Default)]
struct Quiet {
    opens: bool,
    running: bool,
    failed: bool,
    small: bool,
}

/// A page's site, without its "www.".
fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |u| u.1);
    let host = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    host.strip_prefix("www.").unwrap_or(host)
}

fn kind(c: &ToolRun) -> Pic {
    match c.tool.as_deref() {
        Some("web_search" | "fetch_url") => Pic::Globe,
        Some("remember" | "forget" | "recall") => Pic::Sparkle,
        Some("generate_image" | "generate_video") => Pic::Image,
        _ => Pic::Terminal,
    }
}

/// `formatCost` in `web/src/lib/chat/chat-usage.ts`.
fn money(dollars: f64) -> String {
    match dollars {
        d if d <= 0.0 => "$0".to_owned(),
        d if d < 0.0001 => "<$0.0001".to_owned(),
        d if d < 0.01 => format!("${d:.4}"),
        d if d < 1.0 => format!("${d:.3}"),
        d => format!("${d:.2}"),
    }
}

/// What letting go of what is carried does there; only a chat is taken.
fn onto(what: &str, place: Onto) -> Option<Msg> {
    let id = what.strip_prefix("chat:")?;
    Some(act(Act::Dropped(id.to_owned(), place)))
}

/// A chat that someone else shares keeps the name they gave it.
fn may_rename(c: &ChatInfo) -> bool {
    c.shared.as_ref().is_none_or(|s| s.role != "member")
}
