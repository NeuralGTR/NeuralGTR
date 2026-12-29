//! Pages of others that may talk to the app: an MCP server's app under the call that showed it, and a plugin's panel in the
//! overview or in Settings (`web/src/components/chat/app-frame.tsx`, docs/product/desktop-core.md#pages-of-servers-and-plugins).
//! The host decides what a page's words mean (`desktop/src/app-host/frames.ts`). Here each has a frame that always names its maker,
//! and what a page asks for is asked over it, where it can't draw. Nothing it says is believed or run here.

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

use everglass::opens_outside;
use everglass::prelude::*;
use ngtr_chat::ToolRun;
use ngtr_protocol::{HostCommand, Item as Said, ToolItem};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::chats_settings::Section;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::markdown::Reading;
use crate::pages::{self, Shower};
use crate::style::{self, Pic, hover, pic};
use crate::talk::Line;
use crate::words::Words;

/// How tall a page is until it says so.
const TALL: f32 = 240.0;
/// More than this in one message is no message of an app.
const MOST: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone)]
pub enum Framing {
    /// The rows of the session in sight.
    Seen(Range<usize>),
    /// Something of the page of this frame, opened as this one.
    Page(String, u64, WebEvent),
    /// The answer to its first question.
    Answer(String, u64, bool),
    Large(Option<String>),
    Hide(String),
    Again(String),
}

/// Whose page it is.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Who {
    key: String,
    /// `{title}, from the plugin {plugin}`, else the app of a server.
    title: Option<String>,
    by: String,
}

impl Who {
    /// The app that a call in a session showed.
    pub fn of_tool(session: &str, tool: &ToolItem) -> Option<Self> {
        let by = tool.extra.get("app")?.get("server")?.as_str()?.to_owned();
        Some(Self {
            key: format!("tool {session} {}", tool.id),
            title: None,
            by,
        })
    }
    /// The app that a call in a chat showed.
    pub fn of_call(message: &str, run: &ToolRun) -> Option<Self> {
        run.tool.as_ref()?;
        let by = run.extra.get("app")?.get("server")?.as_str()?.to_owned();
        Some(Self {
            key: format!("call {message}"),
            title: None,
            by,
        })
    }
    pub fn of_panel(place: &str, plugin: &str, panel: &str, title: &str, by: &str) -> Self {
        let key = format!("panel {place} {plugin} {panel}");
        Self {
            key,
            title: Some(title.to_owned()),
            by: by.to_owned(),
        }
    }
    fn words(&self, w: &Words) -> String {
        match &self.title {
            Some(title) => w.say("chat.mcpApp.panelFrom", &[("title", title.into()), ("plugin", (&self.by).into())]),
            None => w.say("chat.mcpApp.from", &[("server", (&self.by).into())]),
        }
    }
}

/// A frame that is to be there, and what the host is asked for it.
struct Want {
    who: Who,
    of: Value,
    /// Its page may ask to send a message as the user.
    says: bool,
}

#[derive(Debug, Clone, PartialEq)]
enum Problem {
    Failed(String),
    Stopped,
    /// Its process ended.
    Ended,
    Silent,
    /// This system shows no pages.
    NoPages,
    TooLarge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Link,
    Message,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
struct Question {
    id: u64,
    kind: Kind,
    text: String,
}

#[derive(Debug, Clone, PartialEq)]
struct Frame {
    who: Who,
    of: Value,
    says: bool,
    /// Counts what was opened, so an answer or an event of the one before is known.
    turn: u64,
    /// The host's number for it, once its page is there.
    id: Option<u64>,
    page: Arc<str>,
    reach: Vec<String>,
    ready: bool,
    problem: Option<Problem>,
    hidden: bool,
    height: f32,
    asks: Vec<Question>,
}

/// Those there now, by key.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Frames {
    all: HashMap<String, Frame>,
    large: Option<String>,
    turns: u64,
    /// The colours the host was told.
    colours: Value,
}

/// What the host tells of one (`FrameNotice`).
#[derive(Deserialize)]
struct Told {
    id: u64,
    post: Option<String>,
    ask: Option<Question>,
    height: Option<f32>,
    #[serde(default)]
    ready: bool,
    ended: Option<String>,
}

/// The answer to opening one.
#[derive(Deserialize)]
struct Opened {
    id: u64,
    html: String,
    #[serde(default)]
    reach: Vec<String>,
}

impl Frame {
    /// There is a page to show.
    fn runs(&self) -> bool {
        self.id.is_some() && self.problem.is_none() && !self.hidden
    }
}

impl Frames {
    /// Those of the rows whose page runs. They stay built out of sight, as the page would end with its row.
    pub fn kept(&self, rows: impl IntoIterator<Item = (usize, Who)>) -> Vec<usize> {
        if !self.all.values().any(Frame::runs) {
            return Vec::new();
        }
        let runs = |who: &Who| self.all.get(&who.key).is_some_and(Frame::runs);
        rows.into_iter().filter(|(_, who)| runs(who)).map(|(i, _)| i).collect()
    }
}

fn page_key(key: &str, turn: u64) -> String {
    format!("page {turn} {key}")
}

fn colours(t: &Theme) -> Value {
    let hex = |c: Color| {
        let [r, g, b, a] = c.to_rgba8().to_u8_array();
        let clear = if a == 255 { String::new() } else { format!("{a:02x}") };
        format!("#{r:02x}{g:02x}{b:02x}{clear}")
    };
    json!({
        "dark": t.dark, "background": hex(t.background), "surface": hex(t.surface), "hover": hex(hover(t)),
        "text": hex(t.text), "muted": hex(t.muted), "danger": hex(t.danger), "border": hex(t.border),
    })
}

impl Desk {
    fn framed(&mut self) -> &mut Frames {
        &mut Rc::make_mut(&mut self.reading).frames
    }

    /// The frames of what is on screen; with whose keys stay though they are out of sight.
    fn wanted(&self) -> (Vec<Want>, String) {
        let mut all = Vec::new();
        let setup = &self.chats.setup;
        if setup.open == Some(Section::Code) {
            for (p, panel) in setup.joins.plugins.panels() {
                all.push(Want {
                    who: Who::of_panel("settings", &p.id, &panel.id, &panel.title, &p.name),
                    of: json!({ "kind": "plugin", "plugin": p.id, "panel": panel.id }),
                    says: false,
                });
            }
        }
        if self.chats.shown() {
            let Some(state) = &self.chats.state else {
                return (all, String::new());
            };
            let rows = state.rows.get(self.chats.seen.start..self.chats.seen.end.min(state.rows.len()));
            for m in rows.into_iter().flatten().filter(|r| r.tools.is_none()).flat_map(|r| &r.at) {
                let Some((m, run)) = state.messages.get(*m).and_then(|m| Some((m, m.code_run.as_ref()?))) else {
                    continue;
                };
                let Some(who) = Who::of_call(&m.id, run) else { continue };
                let app = &run.extra["app"];
                all.push(Want {
                    of: json!({ "kind": "server", "name": run.tool, "server": who.by, "args": app.get("args"), "result": app.get("result") }),
                    who,
                    says: true,
                });
            }
            return (all, "call ".to_owned());
        }
        let Some(session) = self.session() else {
            return (all, String::new());
        };
        let project = self.work_project();
        let rows = self.talk.rows.get(self.seen.start..self.seen.end.min(self.talk.rows.len()));
        for line in rows.into_iter().flatten() {
            let Line::Item { read, .. } = line else { continue };
            let Said::Tool(tool) = &*read.item else { continue };
            let Some(who) = Who::of_tool(&session.id, tool) else { continue };
            all.push(Want {
                of: json!({
                    "kind": "server", "name": tool.name, "server": who.by, "args": tool.args, "result": tool.extra["app"].get("result"),
                    "session": session.id, "tool": tool.id, "project": project,
                }),
                who,
                says: true,
            });
        }
        if self.overview_shown() {
            all.extend(self.plugged.panels().map(|(who, plugin, panel)| Want {
                of: json!({ "kind": "plugin", "plugin": plugin, "panel": panel, "project": {
                    "id": project, "name": self.shown_project(session).map(|p| &p.name),
                } }),
                who,
                says: true,
            }));
        }
        (all, format!("tool {} ", session.id))
    }

    /// After every message: opens what came into sight, and ends what is gone from the screen for good.
    pub(crate) fn frame_all(&mut self) {
        if !self.state.is_live() {
            // Its numbers were that host's.
            if !self.reading.frames.all.is_empty() {
                *self.framed() = Frames {
                    turns: self.reading.frames.turns,
                    ..Frames::default()
                };
            }
            return;
        }
        let (wanted, stay) = self.wanted();
        let now = &self.reading.frames;
        let stays = |k: &String| (!stay.is_empty() && k.starts_with(&stay)) || wanted.iter().any(|w| w.who.key == *k);
        let gone: Vec<String> = now.all.keys().filter(|k| !stays(k)).cloned().collect();
        for key in gone {
            self.end_page(&key);
            let frames = self.framed();
            frames.all.remove(&key);
            frames.large.take_if(|l| *l == key);
        }
        for want in wanted {
            if self.reading.frames.all.contains_key(&want.who.key) {
                continue;
            }
            let key = want.who.key.clone();
            let frame = Frame {
                who: want.who,
                of: want.of,
                says: want.says,
                turn: 0,
                id: None,
                page: "".into(),
                reach: Vec::new(),
                ready: false,
                problem: None,
                hidden: false,
                height: TALL,
                asks: Vec::new(),
            };
            self.framed().all.insert(key.clone(), frame);
            self.load_page(&key, false);
        }
        if !self.reading.frames.all.is_empty() {
            let now = self.colours();
            if self.reading.frames.colours != now {
                self.out(Out::Call(Tag::Done, "app:frame-theme", Some(json!({ "theme": now }))));
                self.framed().colours = now;
            }
        }
    }

    fn colours(&self) -> Value {
        colours(&self.painted.get().unwrap_or_else(|| self.theme(false)))
    }

    fn load_page(&mut self, key: &str, retry: bool) {
        let theme = self.colours();
        let frames = self.framed();
        frames.turns += 1;
        let turn = frames.turns;
        frames.colours.clone_from(&theme);
        let Some(f) = frames.all.get_mut(key) else { return };
        (f.turn, f.id, f.ready, f.problem) = (turn, None, false, None);
        f.asks.clear();
        let arg = json!({ "of": f.of, "theme": theme, "says": f.says, "retry": retry });
        self.out(Out::Call(Tag::Frame(key.to_owned(), turn), "app:frame-open", Some(arg)));
    }

    /// The page is gone from here, so the host forgets it too.
    fn end_page(&mut self, key: &str) {
        let Some(f) = self.framed().all.get_mut(key) else { return };
        f.asks.clear();
        // Whatever still comes for it is of none.
        f.turn = 0;
        if let Some(id) = f.id.take() {
            self.close_page(id);
        }
    }

    fn close_page(&self, id: u64) {
        self.out(Out::Call(Tag::Done, "app:frame-close", Some(json!({ "id": id }))));
    }

    pub(crate) fn frame_opened(&mut self, key: &str, turn: u64, reply: Result<Value, String>) {
        let opened = reply.and_then(|v| Opened::deserialize(v).map_err(|e| e.to_string()));
        let Some(f) = self.framed().all.get_mut(key).filter(|f| f.turn == turn) else {
            // Closed while it was opening.
            if let Ok(o) = opened {
                self.close_page(o.id);
            }
            return;
        };
        match opened {
            Ok(o) => {
                f.reach = o.reach;
                if pages::fits(&o.html) {
                    (f.id, f.page) = (Some(o.id), o.html.into());
                } else {
                    f.problem = Some(Problem::TooLarge);
                    self.close_page(o.id);
                }
            }
            Err(e) => f.problem = Some(Problem::Failed(e)),
        }
    }

    /// What the host says of a frame.
    pub(crate) fn frame_told(&mut self, data: Value, cx: &mut Cx<Msg>) {
        let Ok(told) = Told::deserialize(data) else { return };
        let shower = self.shower.clone();
        let mut all = self.framed().all.iter_mut();
        let Some((key, f)) = all.find(|(_, f)| f.id == Some(told.id)) else {
            return;
        };
        if let Some(post) = told.post {
            shower.say(page_key(key, f.turn), post, cx);
        }
        // Nobody is asked about an address that wouldn't open after a yes.
        let (asked, refused) = match told.ask {
            Some(q) if matches!(q.kind, Kind::Link) && !opens_outside(&q.text) => (None, Some(q.id)),
            asked => (asked, None),
        };
        f.asks.extend(asked);
        if let Some(height) = told.height {
            f.height = height;
        }
        f.ready |= told.ready;
        if let Some(why) = told.ended {
            f.problem = Some(if why == "silent" { Problem::Silent } else { Problem::Stopped });
            f.id = None;
            f.asks.clear();
        }
        if let Some(ask) = refused {
            self.out(Out::Call(
                Tag::Done,
                "app:frame-answer",
                Some(json!({ "id": told.id, "ask": ask, "yes": false })),
            ));
        }
    }

    pub(crate) fn frame(&mut self, what: Framing, cx: &mut Cx<Msg>) {
        match what {
            Framing::Seen(rows) => self.seen = rows,
            Framing::Page(key, turn, event) => {
                let Some(f) = self.framed().all.get_mut(&key).filter(|f| f.turn == turn) else {
                    return;
                };
                let Some(id) = f.id else { return };
                match event {
                    // Our own page says it, never the frame in it.
                    WebEvent::Message { from, text } if pages::own(&from) => {
                        if text.len() > MOST {
                            f.problem = Some(Problem::Stopped);
                            return self.end_page(&key);
                        }
                        self.out(Out::Call(Tag::Done, "app:frame-said", Some(json!({ "id": id, "text": text }))));
                    }
                    WebEvent::Failed(_) => {
                        f.problem = Some(Problem::NoPages);
                        self.end_page(&key);
                    }
                    // Its process ended, or it said more than the engine passes on.
                    WebEvent::Gone => {
                        f.problem = Some(Problem::Ended);
                        self.end_page(&key);
                    }
                    // It goes nowhere, opens nothing and loads nothing down.
                    _ => {}
                }
            }
            Framing::Answer(key, ask, yes) => {
                let Some(f) = self.framed().all.get_mut(&key) else { return };
                let Some(id) = f.id else { return };
                // The one that was read, not one that came in its place.
                let Some(at) = f.asks.iter().position(|q| q.id == ask) else {
                    return;
                };
                let q = f.asks.remove(at);
                let done = yes
                    && match q.kind {
                        Kind::Link => {
                            cx.open(q.text);
                            true
                        }
                        Kind::Message => self.say_as_user(q.text, cx),
                    };
                self.out(Out::Call(
                    Tag::Done,
                    "app:frame-answer",
                    Some(json!({ "id": id, "ask": ask, "yes": done })),
                ));
            }
            Framing::Large(key) => self.framed().large = key,
            Framing::Hide(key) => {
                let Entry::Occupied(mut f) = self.framed().all.entry(key.clone()) else {
                    return;
                };
                let hidden = !f.get().hidden;
                f.get_mut().hidden = hidden;
                if hidden {
                    self.end_page(&key);
                } else {
                    self.load_page(&key, false);
                }
            }
            Framing::Again(key) => {
                self.end_page(&key);
                self.load_page(&key, true);
            }
        }
    }

    /// What a page asked to send and the user allowed. A turn may have started since: then nothing is sent, and the page is told so.
    fn say_as_user(&mut self, text: String, cx: &mut Cx<Msg>) -> bool {
        if self.chats.shown() {
            self.choose(text, cx);
            return true;
        }
        let Some((id, ctx)) = self.open.clone().filter(|_| !self.running()).zip(self.context()) else {
            return false;
        };
        self.out(Out::Command(HostCommand::Send {
            id,
            text,
            ctx,
            attachments: Vec::new(),
            command: None,
            goal: false,
            run: None,
        }));
        true
    }

    /// The frame shown over everything.
    pub(crate) fn large_frame(&self, t: &Theme) -> Option<El<Msg>> {
        let frames = &self.reading.frames;
        let f = frames.all.get(frames.large.as_ref()?)?;
        let edge = Some(if self.phone.get() { 8.0 } else { 32.0 });
        Some(
            boxed(t, &self.words, &self.shower, &f.who, Some(f), true)
                .layer()
                .absolute(edge, edge, edge, edge)
                .shadow(8.0, 24.0, style::shade(t))
                .on_dismiss(Msg::Frame(Framing::Large(None))),
        )
    }
}

/// The frame in its place; nothing while it is shown large.
pub(crate) fn frame(t: &Theme, w: &Words, how: &Reading, who: &Who) -> El<Msg> {
    if how.frames.large.as_ref() == Some(&who.key) {
        return row();
    }
    boxed(t, w, &how.shower, who, how.frames.all.get(&who.key), false)
}

fn boxed(t: &Theme, w: &Words, shower: &Shower, who: &Who, f: Option<&Frame>, large: bool) -> El<Msg> {
    let say = |key: &str| w.t(&format!("chat.mcpApp.{key}"));
    let key = &who.key;
    let small = |s: String| text(s).font_size(12.0).line_height(16.0 / 12.0);
    let button = |words: String, press: Framing| {
        row()
            .fixed()
            .center()
            .min_h(36.0)
            .px(12.0)
            .radius(style::ROUND)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .on_press(Msg::Frame(press))
            .child(small(words))
    };
    let title = who.words(w);
    let page = f.filter(|f| f.runs());
    let hidden = f.is_some_and(|f| f.hidden);
    let reach = match f.filter(|f| !f.page.is_empty()) {
        None => say(if who.title.is_some() { "notOursPlugin" } else { "notOurs" }),
        Some(f) => match f.reach.first() {
            Some(first) => w.say("chat.mcpApp.reaches", &[("count", f.reach.len().into()), ("first", first.into())]),
            None => say("reachesNothing"),
        },
    };
    let about = small(reach).color(t.muted);
    let about = match f.filter(|f| !f.reach.is_empty()) {
        Some(f) => about.tooltip(f.reach.join("\n")),
        None => about,
    };
    let resize = page.map(|_| {
        let to = (!large).then(|| key.clone());
        button(say(if large { "smaller" } else { "larger" }), Framing::Large(to)).key(format!("size {key}"))
    });
    let fold = (!large).then(|| {
        button(say(if hidden { "show" } else { "hide" }), Framing::Hide(key.clone()))
            .key(format!("hide {key}"))
            .expanded(!hidden)
    });
    let close = large.then(|| {
        row()
            .key("close-large")
            .fixed()
            .center()
            .size(39.0, 36.0)
            .radius(style::ROUND)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(say("close"))
            .on_press(Msg::Frame(Framing::Large(None)))
            .child(pic(Pic::Close, 15.0))
    });
    let head = row()
        .fixed()
        .min_h(44.0)
        .gap(8.0)
        .py(4.0)
        .ps(12.0)
        .pe(4.0)
        .fill(t.surface)
        .child(
            col()
                .align(Align::Stretch)
                .grow()
                .min_w(0.0)
                .child(text(title.clone()).font_size(14.0).line_height(20.0 / 14.0).weight(500.0))
                .child(about),
        )
        .maybe(resize)
        .maybe(fold)
        .maybe(close);
    let asked = f.and_then(|f| f.asks.first()).map(|q| question(t, w, who, q));
    let line = || ui::divider(t);
    let body = match f {
        Some(f) if f.hidden => None,
        Some(Frame { problem: Some(p), .. }) => Some(trouble(t, w, who, p)),
        _ => {
            let shown = page.map(|f| {
                let (key, turn) = (key.clone(), f.turn);
                // The host made it, and the stranger's page is in a sandboxed frame in it (`frameDocument` in
                // `desktop/src/app-host/frames.ts`).
                let page = pages::Page {
                    html: f.page.clone(),
                    key: page_key(&key, turn),
                    label: title.clone(),
                    talks: true,
                    parts: Some("about:srcdoc#"),
                };
                shower
                    .show(page, move |e| Msg::Frame(Framing::Page(key.clone(), turn, e)))
                    .w_full()
                    .h_full()
            });
            // The system draws a page over all that is ours, so the wait has a line of its own over it.
            let waits = (!f.is_some_and(|f| f.ready)).then(|| {
                row().fixed().center().py(12.0).child(
                    text(say("loading"))
                        .font_size(14.0)
                        .line_height(20.0 / 14.0)
                        .color(t.muted)
                        .role(Role::Status),
                )
            });
            let inside = col().align(Align::Stretch).maybe(waits).child(row().grow().min_h(0.0).maybe(shown));
            Some(if large {
                inside.grow().min_h(0.0)
            } else {
                inside.fixed().h(f.map_or(TALL, |f| f.height))
            })
        }
    };
    col()
        .key(format!("frame {key}"))
        .role(Role::Group)
        .label(title)
        .align(Align::Stretch)
        .radius(12.0)
        .border(1.0, t.border)
        .fill(t.background)
        .clip()
        .child(head)
        .maybe(body.is_some().then(line))
        .maybe(asked.map(|a| col().fixed().align(Align::Stretch).child(a).child(line())))
        .maybe(body)
}

/// What the page asks for, whole, before anything is done.
fn question(t: &Theme, w: &Words, who: &Who, q: &Question) -> El<Msg> {
    let say = |key: &str| w.say(&format!("chat.mcpApp.{key}"), &[("server", (&who.by).into())]);
    let (words, yes) = match q.kind {
        Kind::Link => ("askLink", "openLink"),
        Kind::Message => ("askMessage", "send"),
    };
    let answer = |yes| Msg::Frame(Framing::Answer(who.key.clone(), q.id, yes));
    let no = (format!("no {}", q.id), say("no"), answer(false));
    let yes = (format!("yes {}", q.id), say(yes), answer(true));
    wants(t, say("asks"), say(words), &q.text, no, yes)
}

/// What a stranger's page wants, whole, with a no and a yes: the key of each, its words and what it does.
pub(crate) fn wants(t: &Theme, name: String, words: String, what: &str, no: (String, String, Msg), yes: (String, String, Msg)) -> El<Msg> {
    let line = |s: String| text(s).font_size(14.0).line_height(20.0 / 14.0);
    let no = row()
        .key(no.0)
        .fixed()
        .center()
        .min_h(36.0)
        .px(12.0)
        .radius(style::ROUND)
        .color(t.muted)
        .hover_color(t.text)
        .hover_fill(hover(t))
        .target()
        .on_press(no.2)
        .child(line(no.1));
    let yes = row()
        .key(yes.0)
        .fixed()
        .center()
        .min_h(36.0)
        .px(16.0)
        .radius(style::ROUND)
        .fill(t.accent)
        .color(t.on_accent)
        .target()
        .on_press(yes.2)
        .child(line(yes.1).weight(500.0));
    col()
        .role(Role::Dialog)
        .label(name)
        .align(Align::Stretch)
        .gap(8.0)
        .px(12.0)
        .py(10.0)
        .child(line(words))
        .child(
            col()
                .align(Align::Stretch)
                .max_h(160.0)
                .scroll()
                .radius(8.0)
                .fill(t.surface)
                .px(12.0)
                .py(8.0)
                .child(text(what.to_owned()).font_size(13.0).line_height(19.5 / 13.0).selectable(true)),
        )
        .child(row().wrap().justify(Justify::End).gap(8.0).child(no).child(yes))
}

fn trouble(t: &Theme, w: &Words, who: &Who, p: &Problem) -> El<Msg> {
    let words = match p {
        Problem::Failed(error) => w.say("chat.mcpApp.failed", &[("error", error.into())]),
        Problem::Stopped => w.t("chat.mcpApp.stopped"),
        Problem::Ended => w.t("chat.mcpApp.ended"),
        Problem::Silent => w.t("chat.mcpApp.silent"),
        Problem::NoPages => w.t("chat.mcpApp.noPages"),
        Problem::TooLarge => w.t("chat.mcpApp.tooLarge"),
    };
    let again = !matches!(p, Problem::NoPages | Problem::TooLarge);
    let again = again.then(|| {
        let words = w.t(if who.title.is_some() {
            "chat.mcpApp.tryAgain"
        } else {
            "chat.mcpApp.retry"
        });
        style::outline(t, words, Msg::Frame(Framing::Again(who.key.clone())))
            .key(format!("again {}", who.key))
            .min_h(36.0)
            .px(12.0)
    });
    row()
        .fixed()
        .wrap()
        .gap(8.0)
        .p(12.0)
        .child(
            text(words)
                .font_size(14.0)
                .line_height(20.0 / 14.0)
                .color(t.muted)
                .role(Role::Status)
                .grow()
                .min_w(192.0),
        )
        .maybe(again)
}
