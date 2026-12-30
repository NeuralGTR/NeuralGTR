//! The app's windows (docs/product/desktop.md#windows): the main one, with chats, Settings and Code, and Code windows beside it.
//! Each is a [`Desk`] that doesn't know there are others; this gives them what the host says, takes each answer to the window
//! that asked, and keeps a session a tab of one window only.

use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;

use everglass::prelude::*;
use everglass::{FontUse, Place, Point, Size, TextMenu, Web, WebEvent, WindowButtons};
use ngtr_chat::ChatCommand;
use ngtr_protocol::Ask;
use ngtr_session::TabsEvent;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::address::Address;
use crate::chats::Act;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::diagrams::Heard;
use crate::folders::Gather;
use crate::frames::Framing;
use crate::peek::Peek;
use crate::python::Pythoning;
use crate::terminal;
use crate::visuals::Visual;

/// The windows there can be.
const MOST: usize = 10;
const TABS: usize = 30;
/// What a page says to show that it runs.
const HERE: &str = "here";

/// What the user does with windows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Go {
    /// Opens a Code window, with this session or empty.
    New(Option<Arc<str>>),
    /// Takes this session to the window with this key.
    To(Arc<str>, Arc<str>),
}

/// How large everything is shown, in all windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Zoom {
    In,
    Out,
    Usual,
}

/// The steps from the smallest to the largest, two of them for each of a browser's levels.
const ZOOMS: std::ops::RangeInclusive<i32> = -7..=12;

/// Told whether a page came, or why not.
pub type Report = Arc<dyn Fn(Result<(), String>) + Send + Sync>;

/// Something that happened, in the window with this key; the main one's is empty.
#[derive(Clone)]
pub enum Happened {
    In(Arc<str>, Msg),
    /// Chosen in a menu. On macOS the main window's are there while it is closed.
    Chosen(Arc<str>, Msg),
    Closed(Arc<str>),
    Placed(Arc<str>, Place),
    Tried(WebEvent),
}

/// Another window, as the menu of a tab names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Other {
    pub key: Arc<str>,
    /// The session it shows.
    pub shows: Option<Arc<str>>,
}

/// The windows to open at the next start, the main one first, as they are kept in a file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    windows: Vec<Kept>,
    /// How many steps larger than usual everything is.
    zoom: i32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Kept {
    at: Option<(f64, f64)>,
    size: Option<(f64, f64)>,
    maximized: bool,
    /// None for a window that never had any: it opens the latest session.
    tabs: Option<Vec<Arc<str>>>,
    active: Option<Arc<str>>,
}

impl Kept {
    fn place(&self) -> Option<Place> {
        let sound = |(a, b): (f64, f64), most: f64| a.abs() < most && b.abs() < most;
        let (w, h) = self.size.filter(|s| s.0 >= 100.0 && s.1 >= 100.0 && sound(*s, 20_000.0))?;
        Some(Place {
            at: self.at.filter(|p| sound(*p, 200_000.0)).map(|p| Point::new(p.0, p.1)),
            size: Size::new(w, h),
            maximized: self.maximized,
        })
    }
}

impl Saved {
    /// What a file says; what can't be used in it is left out.
    pub fn read(words: &str) -> Saved {
        let mut saved: Saved = serde_json::from_str(words).unwrap_or_default();
        saved.windows.truncate(MOST);
        saved.zoom = saved.zoom.clamp(*ZOOMS.start(), *ZOOMS.end());
        let mut seen = HashSet::new();
        for w in &mut saved.windows {
            if let Some(tabs) = &mut w.tabs {
                // A session is a tab of one window only.
                tabs.retain(|t| seen.insert(t.clone()));
                tabs.truncate(TABS);
                w.active = w.active.take().filter(|a| tabs.contains(a)).or_else(|| tabs.first().cloned());
            }
        }
        saved
    }

    pub fn words(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

struct One {
    key: Arc<str>,
    desk: Desk,
    /// Where it opened, and where it is now.
    opens: Option<Place>,
    is: Option<Place>,
}

impl One {
    fn new(key: Arc<str>, mut desk: Desk, kept: &Kept) -> One {
        if let Some(tabs) = &kept.tabs {
            desk.started = true;
            desk.tabs.tabs.clone_from(tabs);
            desk.tabs.active.clone_from(&kept.active);
        }
        let opens = kept.place();
        One {
            key,
            desk,
            opens,
            is: opens,
        }
    }

    fn kept(&self) -> Kept {
        Kept {
            at: self.is.and_then(|p| p.at).map(|p| (p.x, p.y)),
            size: self.is.map(|p| (p.size.width, p.size.height)),
            maximized: self.is.is_some_and(|p| p.maximized),
            tabs: self.desk.own_tabs().map(|t| t.tabs.clone()),
            active: self.desk.own_tabs().and_then(|t| t.active.clone()),
        }
    }

    fn has(&self, session: &str) -> bool {
        self.desk.tabs.place(session).is_some()
    }

    fn window(&self, title: &str) -> Window {
        let w = Window::new(&*self.key, title, 1100.0, 720.0);
        self.opens.map_or(w.clone(), |p| w.placed(p))
    }
}

/// The app, with all its windows.
pub struct Windows {
    /// The main one first, which is always there, though the user may have closed it.
    all: Vec<One>,
    /// The main one is closed.
    away: bool,
    /// The one the user was in last.
    front: Arc<str>,
    /// How many were opened, for their keys.
    opened: usize,
    language: String,
    zoom: i32,
    link: Option<Rc<dyn Fn(Out)>>,
    saved: Saved,
    save: Box<dyn Fn(&Saved)>,
    /// The projects whose browser is in sight, as the host was told.
    browsing: Vec<String>,
    /// Waits for a page to say that it is there.
    trial: Option<Report>,
}

type Going<'a> = &'a mut Cx<Happened>;

impl Windows {
    /// `save` gets the windows each time they are others than before, to give back as `saved` at the next start.
    pub fn new(language: &str, main: Desk, saved: Saved, save: Box<dyn Fn(&Saved)>) -> Windows {
        let mut all = Windows {
            all: Vec::new(),
            away: false,
            front: "".into(),
            opened: 0,
            language: language.to_owned(),
            zoom: saved.zoom,
            link: None,
            saved: Saved::default(),
            save,
            browsing: Vec::new(),
            trial: None,
        };
        let mut kept = saved.windows.iter();
        all.all.push(One::new("".into(), main, kept.next().unwrap_or(&Kept::default())));
        for w in kept {
            all.add(w);
        }
        all.saved = saved;
        all
    }

    /// Another Code window; it isn't connected yet.
    fn add(&mut self, kept: &Kept) -> Arc<str> {
        self.opened += 1;
        let key: Arc<str> = format!("code-{}", self.opened).into();
        self.all.push(One::new(key.clone(), Desk::for_code(&self.language), kept));
        key
    }

    fn at(&self, key: &str) -> Option<usize> {
        self.all.iter().position(|w| *w.key == *key)
    }

    fn holding(&self, session: &str) -> Option<Arc<str>> {
        self.all.iter().find(|w| w.has(session)).map(|w| w.key.clone())
    }

    /// The window the user sees something in: the one they were in last.
    fn seen(&self) -> Arc<str> {
        let there = |key: &str| self.at(key).is_some_and(|i| i > 0 || !self.away);
        if there(&self.front) {
            return self.front.clone();
        }
        self.all[usize::from(self.away && self.all.len() > 1)].key.clone()
    }

    /// Does this in one window. A session it opens that another window has is shown there instead.
    fn tell(&mut self, key: &str, msg: Msg, cx: Going) {
        let Some(i) = self.at(key) else { return };
        // The most usual way to open one, without a look at it here first.
        if let Msg::Open(session) = &msg
            && let Some(other) = self.all.iter().position(|w| *w.key != *key && w.has(session))
        {
            self.come(&self.all[other].key.clone(), cx);
            return self.show(other, session.clone(), cx);
        }
        let before = self.all[i].desk.tabs.clone();
        self.inside(i, cx, |desk, cx| desk.update(msg, cx));
        if self.all.len() == 1 || self.all[i].desk.tabs == before {
            return;
        }
        let new = |t: &&Arc<str>| before.place(t).is_none();
        let taken = self.all[i].desk.tabs.tabs.iter().filter(new);
        let taken = taken.cloned().find_map(|t| {
            let other = self.all.iter().position(|w| *w.key != *key && w.has(&t))?;
            Some((t, other))
        });
        if let Some((session, other)) = taken {
            self.inside(i, cx, |desk, cx| {
                desk.tabs = before;
                desk.shown(cx);
            });
            self.come(&self.all[other].key.clone(), cx);
            self.show(other, session, cx);
        }
    }

    fn inside(&mut self, i: usize, cx: Going, does: impl FnOnce(&mut Desk, &mut Cx<Msg>)) {
        let One { key, desk, .. } = &mut self.all[i];
        let of = key.clone();
        cx.in_window(&**key, |cx| {
            cx.part(&**key, move |m| Happened::In(of.clone(), m), |cx| does(desk, cx));
        });
    }

    fn show(&mut self, i: usize, session: Arc<str>, cx: Going) {
        self.inside(i, cx, |desk, cx| {
            // The main window may be at its chats.
            desk.chats.code = true;
            desk.show(session, cx);
        });
    }

    /// Brings a window to the front.
    fn come(&mut self, key: &Arc<str>, cx: Going) {
        self.front = key.clone();
        cx.in_window(&**key, Cx::show);
    }

    fn all_told(&mut self, msg: &Msg, cx: Going) {
        for key in self.all.iter().map(|w| w.key.clone()).collect::<Vec<_>>() {
            self.tell(&key, msg.clone(), cx);
        }
    }

    fn happened(&mut self, key: &Arc<str>, msg: Msg, cx: Going) {
        let by_user = cx.window().is_some();
        match msg {
            // What the host says is for all of them.
            Msg::View(_)
            | Msg::State(_)
            | Msg::Notice(..)
            | Msg::EnginePage(..)
            | Msg::EngineFetch(_)
            | Msg::OwnPages(_)
            | Msg::OwnPage(..) => self.all_told(&msg, cx),
            Msg::Reply(Tag::Of(of, tag), reply) => self.happened(&of, Msg::Reply(*tag, reply), cx),
            // What one of them read again is news to the others.
            Msg::Reply(Tag::Projects | Tag::Models | Tag::Settings | Tag::Editors, _) => self.all_told(&msg, cx),
            Msg::Asked(id, Ask::ShowWindow { session }) => {
                let to = session.as_deref().and_then(|s| self.holding(s));
                let to = to.unwrap_or_else(|| if session.is_some() { "".into() } else { self.seen() });
                self.front = to.clone();
                self.tell(&to, Msg::Asked(id, Ask::ShowWindow { session }), cx);
            }
            Msg::Asked(..) => self.tell(&self.seen(), msg, cx),
            Msg::Address(Address::Session(ref session)) => {
                let to = self.holding(session).unwrap_or_default();
                self.front = to.clone();
                self.tell(&to, msg, cx);
            }
            Msg::Come => self.come(&self.seen(), cx),
            Msg::TryPage(report) => self.trial = Some(report),
            Msg::Back if cx.window().is_none_or(str::is_empty) => {
                self.away = false;
                self.front = "".into();
            }
            Msg::Back => {}
            Msg::Zoom(to) => {
                let zoom = match to {
                    Zoom::In => self.zoom + 1,
                    Zoom::Out => self.zoom - 1,
                    Zoom::Usual => 0,
                };
                self.zoom = zoom.clamp(*ZOOMS.start(), *ZOOMS.end());
            }
            Msg::Windows(Go::New(session)) => self.open(key, session, cx),
            Msg::Windows(Go::To(session, to)) => self.take(key, &session, &to, cx),
            Msg::Away | Msg::CloseWindow if key.is_empty() => {
                if self.all.len() == 1 && self.all[0].desk.life.ends_with_window() {
                    return cx.quit();
                }
                self.away = true;
                cx.in_window("", Cx::hide);
            }
            Msg::Away | Msg::CloseWindow => self.close(key, cx),
            // Only the main window has chats and Settings.
            _ if by_user && !key.is_empty() && of_main(&msg) => {
                self.come(&"".into(), cx);
                self.tell("", msg, cx);
            }
            // The answer of a file window whose own window is closed: the host waits for it.
            Msg::Files(..) | Msg::Write(..) if self.at(key).is_none() => self.tell("", msg, cx),
            msg => self.tell(key, msg, cx),
        }
    }

    fn open(&mut self, from: &str, session: Option<Arc<str>>, cx: Going) {
        if self.all.len() >= MOST {
            let from = self.at(from).unwrap_or_default();
            return self.inside(from, cx, |desk, cx| {
                desk.tell(desk.words.t("code.codeWorkspace.tooManyWindows"), cx)
            });
        }
        // Beside the one it came from, so that both are seen.
        let from_place = self.at(from).and_then(|i| self.all[i].is).filter(|p| !p.maximized);
        let mut kept = Kept {
            tabs: Some(Vec::new()),
            ..Kept::default()
        };
        if let Some(p) = from_place {
            kept.at = p.at.map(|p| (p.x + 28.0, p.y + 28.0));
            kept.size = Some((p.size.width, p.size.height));
        }
        let key = self.add(&kept);
        self.front = key.clone();
        self.connect(&key, cx);
        if let Some(session) = session {
            self.take(from, &session, &key, cx);
        }
    }

    /// Gives a new window its way to the host, and what the host has said so far.
    fn connect(&mut self, key: &Arc<str>, cx: Going) {
        let (Some(link), Some(i)) = (self.link.clone(), self.at(key)) else {
            return;
        };
        let of = key.clone();
        let main = &self.all[0].desk;
        // The chats' state at once, so that it has the user's own keys from the start.
        let (view, state, chats) = (main.view.clone(), main.state.clone(), main.chats.state.clone());
        let (pages, engine_pages, engine_fetch) = (main.pages_elsewhere(), main.engine_pages.clone(), main.engine_fetch);
        self.all[i].desk.shower.as_in(&main.shower);
        let desk = &mut self.all[i].desk;
        desk.chats.state = chats;
        desk.pages = pages;
        desk.engine_pages = engine_pages;
        desk.engine_fetch = engine_fetch;
        desk.link = Some(Box::new(move |out| link(out.of(&of))));
        self.tell(key, Msg::View(view), cx);
        self.tell(key, Msg::State(state), cx);
    }

    /// Takes a session from one window to another; what is typed for it follows in [`settle`](Self::settle).
    fn take(&mut self, from: &str, session: &Arc<str>, to: &str, cx: Going) {
        let (Some(a), Some(b)) = (self.at(from), self.at(to)) else { return };
        if a == b || !self.all[a].has(session) {
            return;
        }
        let known = self.all[a].desk.view.sessions.get(session).cloned();
        self.inside(a, cx, |desk, cx| {
            desk.tab(TabsEvent::Close(session.clone()), cx);
            desk.tabs.closed.retain(|c| c.0 != *session);
        });
        self.inside(b, cx, |desk, _| {
            // One made a moment ago, which the host's view doesn't have yet.
            if let Some(s) = known.filter(|s| !desk.view.sessions.contains_key(&s.id)) {
                Arc::make_mut(&mut desk.view).sessions.insert(s.id.clone(), s);
            }
        });
        self.show(b, session.clone(), cx);
        self.come(&self.all[b].key.clone(), cx);
        if a > 0 && self.all[a].desk.tabs.tabs.is_empty() {
            self.close(&from.into(), cx);
        }
    }

    fn close(&mut self, key: &Arc<str>, cx: Going) {
        let Some(i) = self.at(key).filter(|i| *i > 0) else { return };
        let mut gone = self.all.remove(i);
        // Its pages go on in the main window, where they were.
        for page in gone.desk.pages.drain(..).filter(|p| p.mine) {
            if let Some(there) = self.all[0].desk.page_mut(&page.id) {
                *there = page;
                there.again();
            }
        }
        cx.stop_part(key);
        // Its sessions stay in the sidebar, with what was typed for them, and the host's questions still need an answer.
        for session in gone.desk.unsent() {
            gone.desk.give_unsent(&session, &mut self.all[0].desk);
        }
        let asked = std::mem::take(&mut gone.desk.asked);
        if !asked.is_empty() {
            let to = self.seen();
            let at = self.at(&to).unwrap_or_default();
            let desk = &mut self.all[at].desk;
            if desk.asked.is_empty() {
                desk.asked_since = cx.now();
            }
            desk.asked.extend(asked);
            self.come(&to, cx);
        } else if self.away && self.all.len() == 1 && self.all[0].desk.life.ends_with_window() {
            cx.quit();
        }
    }

    /// What is typed for a session is in the window that has it, also when it was opened again somewhere else.
    fn typed_follows(&mut self, cx: Going) {
        for i in 0..self.all.len() {
            for session in self.all[i].desk.unsent() {
                let Some(to) = self.holding(&session).and_then(|key| self.at(&key)).filter(|to| *to != i) else {
                    continue;
                };
                if let Ok([from, to]) = self.all.get_disjoint_mut([i, to]) {
                    from.desk.give_unsent(&session, &mut to.desk);
                }
                self.inside(to, cx, |desk, cx| desk.draw_unsent(&session, cx));
            }
        }
    }

    /// Each page of the built-in browser is in one window: the one that shows it, else the one that had it last. In another
    /// window it begins anew where it was, since the system can't move it.
    fn share_pages(&mut self) {
        for i in 0..self.all[0].desk.pages.len() {
            let id = self.all[0].desk.pages[i].id.clone();
            let has = |w: &One| w.desk.pages.iter().any(|p| p.id == id && p.mine);
            let shows = |w: &One| w.desk.browser_shows() == Some(&*id);
            let from = self.all.iter().position(has);
            if from.is_some_and(|i| shows(&self.all[i])) {
                continue;
            }
            let to = self.all.iter().position(shows).or(from).unwrap_or_default();
            if from == Some(to) {
                continue;
            }
            let mut page = match from.and_then(|i| self.all[i].desk.page_mut(&id)) {
                Some(page) => {
                    page.mine = false;
                    page.clone()
                }
                None => self.all[0].desk.pages[i].clone(),
            };
            page.mine = true;
            page.again();
            match self.all[to].desk.page_mut(&id) {
                Some(there) => *there = page,
                None => self.all[to].desk.pages.push(page),
            }
        }
    }

    /// Each page of the browser engine is seen in one window at most: the one that has it, else the first that shows it. The rest
    /// are hidden, as Chromium keeps the pictures of few.
    fn see_engine_pages(&mut self) {
        let from = usize::from(self.away);
        let shows = |w: &One, id: &Arc<str>| w.desk.browser_shows() == Some(&**id);
        let had: Vec<_> = self.all.iter().map(|w| w.desk.engine_here.clone()).collect();
        let place = |id: &Arc<str>| had.iter().position(|h| h.as_ref() == Some(id));
        let mut has = vec![None; had.len()];
        for (id, page) in &self.all[0].desk.engine_pages {
            let was = place(id);
            let stays = was.filter(|i| *i >= from && shows(&self.all[*i], id));
            let to = stays.or_else(|| (from..self.all.len()).find(|i| shows(&self.all[*i], id)));
            page.seen(to.is_some());
            if let Some(i) = to {
                has[i] = Some(id.clone());
            }
        }
        for (w, id) in self.all.iter_mut().zip(has) {
            w.desk.page_typed_in &= w.desk.engine_here == id;
            w.desk.engine_here = id;
        }
    }

    /// Tells the host whose browser is in sight: only a page the user sees may ask for something.
    fn browsers_seen(&mut self, away: bool) {
        let mut now: Vec<String> = Vec::new();
        for project in self.all[usize::from(away)..].iter().filter_map(|w| w.desk.browser_in_sight()) {
            if !now.iter().any(|p| p == project) {
                now.push(project.to_owned());
            }
        }
        if now == self.browsing {
            return;
        }
        let tell = |project: &str, mut op: Value| {
            op["project"] = project.into();
            self.all[0].desk.out(Out::Call(Tag::Page, "code:browser-view", Some(op)));
        };
        for project in self.browsing.iter().filter(|p| !now.contains(p)) {
            tell(project, json!({ "op": "undock" }));
        }
        // Where it is on screen is the window's own.
        for project in now.iter().filter(|p| !self.browsing.contains(p)) {
            tell(
                project,
                json!({ "op": "dock", "rect": { "x": 0, "y": 0, "width": 1, "height": 1 } }),
            );
        }
        self.browsing = now;
    }

    /// After everything that happened: what the windows know of each other, and what is kept for the next start.
    fn settle(&mut self, cx: Going) {
        self.share_pages();
        self.see_engine_pages();
        let away = self.away && self.all.len() == 1;
        self.all[0].desk.life.window(!away);
        self.browsers_seen(self.away);
        self.typed_follows(cx);
        let shown: Vec<Other> = self
            .all
            .iter()
            .map(|w| Other {
                key: w.key.clone(),
                shows: w.desk.tabs.active.clone(),
            })
            .collect();
        for w in &mut self.all {
            let others = shown.iter().filter(|o| o.key != w.key);
            if !others.clone().eq(w.desk.others.iter()) {
                w.desk.others = others.cloned().collect();
            }
        }
        let now = Saved {
            windows: self.all.iter().map(One::kept).collect(),
            zoom: self.zoom,
        };
        if now != self.saved {
            (self.save)(&now);
            self.saved = now;
        }
    }
}

/// Whether a window says this without the user being in it: the pointer goes over it, a list tells which rows are in sight, a
/// terminal how much room it has, a page what became of it.
fn by_itself(msg: &Msg) -> bool {
    match msg {
        Msg::Over(..) | Msg::Page(..) | Msg::PdfRows(..) => true,
        Msg::Chat(act) => matches!(act, Act::Over(..) | Act::Seen(_) | Act::Played(..)),
        Msg::Frame(f) => matches!(f, Framing::Seen(_) | Framing::Page(..)),
        Msg::Shell(act) => matches!(act, terminal::Act::Room(..)),
        Msg::Visual(v) => matches!(v, Visual::Over(..)),
        Msg::Gather(g) => matches!(g, Gather::Over(_)),
        Msg::Diagram(d) => matches!(d, Heard::Page(_)),
        Msg::Python(p) => matches!(p, Pythoning::Page(_)),
        Msg::Peek(p) => matches!(p, Peek::Page(..)),
        _ => false,
    }
}

/// Whether this is about chats or Settings, which only the main window shows.
fn of_main(msg: &Msg) -> bool {
    match msg {
        Msg::InChats(_) | Msg::CheckUpdates => true,
        Msg::Chat(Act::Do(command)) => matches!(
            command,
            ChatCommand::Open { .. } | ChatCommand::New { .. } | ChatCommand::Private { .. }
        ),
        Msg::Chat(act) => matches!(act, Act::Show(true) | Act::Setting(_) | Act::SignIn(_) | Act::First(_)),
        _ => false,
    }
}

fn menu(m: Menu<Msg>, key: &Arc<str>) -> Menu<Happened> {
    Menu {
        title: m.title,
        items: items(m.items, key),
    }
}

fn items(all: Vec<Item<Msg>>, key: &Arc<str>) -> Vec<Item<Happened>> {
    let one = |i| match i {
        Item::Choice {
            label,
            keys,
            message,
            enabled,
            checked,
        } => Item::Choice {
            label,
            keys,
            message: Happened::Chosen(key.clone(), message),
            enabled,
            checked,
        },
        Item::Line => Item::Line,
        Item::More(m) => Item::More(menu(m, key)),
        Item::Does { what, label } => Item::Does { what, label },
    };
    all.into_iter().map(one).collect()
}

impl App for Windows {
    type Msg = Happened;

    fn start(&mut self, cx: &mut Cx<Happened>) {
        self.inside(0, cx, App::start);
        // The main window's way to the host is everybody's.
        let link: Option<Rc<dyn Fn(Out)>> = self.all[0].desk.link.take().map(Rc::from);
        self.link.clone_from(&link);
        self.all[0].desk.link = link.map(|link| Box::new(move |out| link(out)) as Box<dyn Fn(Out)>);
        for key in self.all[1..].iter().map(|w| w.key.clone()).collect::<Vec<_>>() {
            self.connect(&key, cx);
        }
        self.settle(cx);
    }

    fn update(&mut self, msg: Happened, cx: &mut Cx<Happened>) {
        let passing = match &msg {
            Happened::In(_, msg) => by_itself(msg),
            Happened::Placed(..) | Happened::Tried(_) => true,
            Happened::Chosen(..) | Happened::Closed(_) => false,
        };
        if let Some(key) = cx.window().filter(|k| !passing && self.at(k).is_some()) {
            self.front = key.into();
        }
        match msg {
            Happened::In(key, msg) => self.happened(&key, msg, cx),
            Happened::Chosen(key, msg) => {
                // Nothing else in a closed window is the user's: a list there still tells which rows are in sight while a reply is written.
                if key.is_empty() && self.away && cx.window().is_some() && !matches!(msg, Msg::Away | Msg::CloseWindow | Msg::Windows(_)) {
                    self.come(&key, cx);
                }
                self.happened(&key, msg, cx);
            }
            Happened::Closed(key) => self.close(&key, cx),
            Happened::Tried(event) => {
                let came = match event {
                    WebEvent::Message { text, .. } if text == HERE => Ok(()),
                    WebEvent::Failed(why) => Err(why),
                    _ => return,
                };
                if let Some(report) = self.trial.take() {
                    report(came);
                }
            }
            Happened::Placed(key, place) => {
                if let Some(i) = self.at(&key) {
                    self.all[i].is = Some(place);
                }
            }
        }
        self.settle(cx);
    }

    fn view(&self, env: &Env) -> El<Happened> {
        let Some(i) = self.at(&env.window) else { return row() };
        let of = self.all[i].key.clone();
        let trial = self.trial.as_ref().filter(|_| i == 0).map(|_| {
            let page = format!("<script>window.ipc.postMessage('{HERE}')</script>");
            let page = web(Web::html(page).messages()).key("trial").on_web(Happened::Tried).size(1.0, 1.0);
            row().layer().absolute(None, Some(0.0), Some(0.0), None).child(page)
        });
        self.all[i].desk.view(env).map(move |m| Happened::In(of.clone(), m)).maybe(trial)
    }

    fn first_window(&self) -> Window {
        self.all[0].window("")
    }

    fn windows(&self) -> Vec<Window> {
        let title = |w: &One| w.desk.session().map(|s| w.desk.title(&s.title)).unwrap_or_default();
        self.all[1..].iter().map(|w| w.window(&title(w))).collect()
    }

    fn closed(&self, window: &str) -> Option<Happened> {
        Some(Happened::Closed(window.into()))
    }

    fn placed(&self, window: &str, place: Place) -> Option<Happened> {
        Some(Happened::Placed(window.into(), place))
    }

    fn key_in(&self, window: &str, key: &Key, mods: Mods) -> Option<Happened> {
        let w = &self.all[self.at(window)?];
        Some(Happened::In(w.key.clone(), w.desk.key(key, mods)?))
    }

    fn menus_in(&self, window: &str) -> Vec<Menu<Happened>> {
        let w = &self.all[self.at(window).unwrap_or_default()];
        w.desk.menus().into_iter().map(|m| menu(m, &w.key)).collect()
    }

    fn menus(&self) -> Vec<Menu<Happened>> {
        self.menus_in("")
    }

    fn app_menu(&self) -> AppMenu<Happened> {
        let own = self.all[0].desk.app_menu();
        AppMenu {
            title: own.title,
            items: items(own.items, &"".into()),
            version: own.version,
            about: own.about,
            services: own.services,
            hide: own.hide,
            hide_others: own.hide_others,
            show_all: own.show_all,
            quit: own.quit,
        }
    }

    fn tray(&self) -> Option<Tray<Happened>> {
        let t = self.all[0].desk.tray()?;
        Some(Tray {
            icon: t.icon,
            tooltip: t.tooltip,
            menu: menu(t.menu, &"".into()),
            shape: t.shape,
        })
    }

    fn closing(&self) -> Option<Happened> {
        let stays = self.all.len() > 1 || self.all[0].desk.closing().is_some();
        stays.then(|| Happened::In("".into(), Msg::Away))
    }

    fn came_back(&self) -> Option<Happened> {
        self.all[0].desk.came_back().map(|m| Happened::In("".into(), m))
    }

    fn opened(&self, words: &[String]) -> Option<Happened> {
        self.all[0].desk.opened(words).map(|m| Happened::In("".into(), m))
    }

    /// Quitting is what a user asks for on purpose, whatever is open.
    fn leaving(&self) -> Option<Happened> {
        None
    }

    fn theme(&self, dark: bool) -> Theme {
        self.all[0].desk.theme(dark)
    }

    fn prefers_x11(&self) -> bool {
        self.all[0].desk.prefers_x11()
    }

    fn fonts(&self) -> Vec<(FontUse, Vec<u8>)> {
        self.all[0].desk.fonts()
    }

    fn merged_title_bar(&self) -> bool {
        self.all[0].desk.merged_title_bar()
    }

    fn title_bar_height(&self) -> Option<f64> {
        self.all[0].desk.title_bar_height()
    }

    fn window_buttons(&self, env: &Env) -> WindowButtons {
        self.all[0].desk.window_buttons(env)
    }

    fn menu_bar_waits(&self) -> bool {
        self.all[0].desk.menu_bar_waits()
    }

    fn zoom(&self) -> f64 {
        1.2_f64.powf(f64::from(self.zoom) / 2.0)
    }

    fn text_menu(&self, env: &Env) -> TextMenu {
        self.all[0].desk.text_menu(env)
    }

    fn badge(&self) -> Option<String> {
        self.all[0].desk.badge()
    }
}
