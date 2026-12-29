//! Bringing what is in the Electron app over (docs/product/desktop-core.md#from-the-electron-app): the offer at the first
//! start, how far it is, and what came of it. The host does all of it (`handover:state`, and a notice of the same name);
//! the user says yes in the other app. It is drawn without the chats' state, which is gone while things are added.

use everglass::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::chats::{Act, Asked, Chats};
use crate::chats_settings_view::Page;
use crate::chats_view::{act, say, tiny};
use crate::desk::{Msg, Out, Tag};
use crate::local_models_view::track;
use crate::project_dialog::Frame;
use crate::style::{self, GREEN_INK, Pic, pic};
use crate::words::{Arg, Words};

/// The call that says how it is, and the notice when that changes.
pub const STATE: &str = "handover:state";

/// So many of what couldn't come over are named; the rest are counted.
const NAMED: usize = 100;

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub(crate) enum Handover {
    /// There is no other app, or it can't.
    #[default]
    Off,
    /// `offer` until the user answered it once; `before` when something was copied already.
    Ready {
        #[serde(default)]
        offer: bool,
        #[serde(default)]
        before: bool,
        /// NeuralGTR Code's files can be read without the other app.
        #[serde(default)]
        code: bool,
        /// Where the data comes in a file, and not from the other app itself: the one that waits, if there is one.
        #[serde(default, deserialize_with = "by_file")]
        file: Option<Option<Waiting>>,
        /// The other app's data is on this computer, and this is where to get that app.
        #[serde(default)]
        earlier: Option<String>,
    },
    /// For the yes in the other app.
    Waiting,
    Receiving {
        kind: String,
        items: f64,
        of: f64,
    },
    /// `waits` for a reply that is being written; only then can it still be stopped.
    Adding {
        #[serde(default)]
        waits: bool,
    },
    Done {
        result: Brought,
    },
    /// Nothing changed here.
    Failed {
        why: String,
    },
}

/// A copy that the other app has written.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub(crate) struct Waiting {
    /// When, in milliseconds, with the time zone in it already.
    at: f64,
    chats: Option<usize>,
}

/// `null` says that there is no copy, which is not the same as saying nothing.
fn by_file<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<Waiting>>, D::Error> {
    Option::deserialize(d).map(Some)
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub(crate) struct Brought {
    added: Vec<Counted>,
    already: Vec<Counted>,
    #[serde(alias = "missed")]
    skipped: Vec<Skipped>,
    again: Vec<Again>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
struct Counted {
    kind: String,
    count: usize,
    /// Which ones, where the user should look at them: MCP servers with their address.
    #[serde(default)]
    names: Vec<String>,
}

/// One by its name, or so many of a kind.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
struct Skipped {
    kind: String,
    name: Option<String>,
    count: Option<usize>,
    why: String,
}

/// What the user sets up again: an account, a plan, a provider's key, a search engine's or an MCP server.
#[derive(Debug, Clone, PartialEq, Deserialize)]
struct Again {
    what: String,
    name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hand {
    /// From Settings.
    Open,
    /// Out of sight; what is being done goes on.
    Hide,
    Later,
    Start,
    /// Only NeuralGTR Code's files, without the other app.
    StartCode,
    /// The copy in the file goes.
    Drop,
    Stop,
    Seen,
}

#[derive(Default)]
pub(crate) struct Handing {
    pub state: Handover,
    open: bool,
}

impl Handing {
    /// Its dialog is in front.
    pub fn shown(&self) -> bool {
        self.open
    }

    pub fn told(&mut self, data: Value) {
        let was = std::mem::take(&mut self.state);
        self.state = serde_json::from_value(data).unwrap_or_default();
        match self.state {
            Handover::Off => self.open = false,
            Handover::Ready { offer: true, .. } => self.open = true,
            // Stopped, or put away.
            Handover::Ready { .. } if !matches!(was, Handover::Off | Handover::Ready { .. }) => self.open = false,
            // How it ended is said once, wherever the user is by then.
            Handover::Done { .. } | Handover::Failed { .. } => self.open = true,
            _ => {}
        }
    }

    /// To the first question, and to what was pressed. A host from before this doesn't know the call.
    pub fn replied(&mut self, reply: Result<Value, String>) {
        match reply {
            Ok(Value::Null) => {}
            Ok(state) => self.told(state),
            Err(_) if self.state == Handover::Off => {}
            Err(_) => self.state = Handover::Failed { why: "other".into() },
        }
    }

    pub fn press(&mut self, what: Hand, out: &dyn Fn(Out)) {
        let ask = |channel, arg| out(Out::Call(Tag::Chat(Asked::Handover), channel, arg));
        let call = |channel| ask(channel, None);
        match what {
            Hand::Open => self.open = true,
            Hand::Hide => self.open = false,
            Hand::Later => {
                self.open = false;
                call("handover:later");
            }
            Hand::Start => call("handover:start"),
            Hand::StartCode => ask("handover:start", Some(json!({ "code": true }))),
            Hand::Drop => {
                self.open = false;
                call("handover:drop");
            }
            Hand::Stop => call("handover:stop"),
            Hand::Seen => {
                self.open = false;
                call("handover:seen");
            }
        }
    }
}

fn go(what: Hand) -> Msg {
    act(Act::Handover(what))
}

/// "12 chats", in the user's language.
fn counted(w: &Words, kind: &str, count: usize) -> String {
    w.say("desktop.handover.counted", &[("kind", kind.into()), ("count", count.into())])
}

/// A picture, and words that wrap beside it.
fn point(t: &Theme, p: Pic, ink: Color, words: String) -> El<Msg> {
    row()
        .align(Align::Start)
        .gap(8.0)
        .child(row().fixed().pt(3.0).child(pic(p, 14.0).color(ink)))
        .child(say(words).grow().color(t.text))
}

fn heading(words: String) -> El<Msg> {
    say(words).weight(500.0).role(Role::Heading)
}

/// How far it is: what is being done, a bar and, once it is known, how many. `more` while the app can be used meanwhile.
fn going(t: &Theme, words: String, share: Option<f64>, part: Option<String>, more: Option<String>) -> El<Msg> {
    let line = row()
        .gap(12.0)
        .justify(Justify::Between)
        .child(say(words.clone()).weight(500.0).grow())
        .maybe(part.map(|p| tiny(t, p).fixed()));
    col()
        .align(Align::Stretch)
        .gap(10.0)
        .child(line)
        .child(track(t, share, words, 6.0))
        .maybe(more.map(|m| tiny(t, m)))
}

/// Those with a name one by one, and the rest by how many of a kind there are.
fn told_apart(all: &[Skipped]) -> Vec<Skipped> {
    let (mut named, mut rest) = (Vec::new(), Vec::<Skipped>::new());
    for s in all {
        if s.name.as_ref().is_some_and(|n| !n.trim().is_empty()) && named.len() < NAMED {
            named.push(s.clone());
            continue;
        }
        let more = s.count.unwrap_or(1);
        match rest.iter_mut().find(|r| r.kind == s.kind && r.why == s.why) {
            Some(r) => r.count = r.count.map(|n| n + more),
            None => rest.push(Skipped {
                name: None,
                count: Some(more),
                ..s.clone()
            }),
        }
    }
    named.append(&mut rest);
    named
}

impl Brought {
    fn draw(&self, t: &Theme, w: &Words) -> El<Msg> {
        let head = match (self.added.is_empty(), self.skipped.is_empty()) {
            (true, true) => "desktop.handover.nothingNew",
            (_, true) => "desktop.handover.copied",
            _ => "desktop.handover.copiedSome",
        };
        let all = |of: &[Counted]| of.iter().map(|c| counted(w, &c.kind, c.count)).collect::<Vec<_>>();
        let added = self.added.iter().flat_map(|c| {
            let names = c.names.iter().map(|n| tiny(t, n.clone()).ps(22.0));
            std::iter::once(point(t, Pic::Check, GREEN_INK, counted(w, &c.kind, c.count))).chain(names)
        });
        let already = all(&self.already).join(" · ");
        let already = (!already.is_empty()).then(|| tiny(t, w.say("desktop.handover.already", &[("things", Arg::from(&already))])));

        let skipped = told_apart(&self.skipped).into_iter().map(|s| {
            let name = s.name.unwrap_or_else(|| counted(w, &s.kind, s.count.unwrap_or(1)));
            let why = w.say("desktop.handover.why", &[("why", s.why.as_str().into())]);
            point(t, Pic::Close, t.muted, format!("{name}: {why}"))
        });
        let skipped = part_of(w.t("desktop.handover.skipped"), skipped.collect());
        let again = self.again.iter().map(|a| {
            let name = a.name.clone().unwrap_or_default();
            let args = [("what", a.what.as_str().into()), ("name", Arg::from(&name))];
            point(t, Pic::Settings, t.muted, w.say("desktop.handover.toDoItem", &args))
        });
        let again = part_of(w.t("desktop.handover.toDo"), again.collect());
        col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(heading(w.t(head)).role(Role::Status))
            .child(col().align(Align::Stretch).gap(6.0).children(added).maybe(already))
            .maybe(skipped)
            .maybe(again)
    }
}

impl Waiting {
    #[expect(clippy::cast_possible_truncation, reason = "a time in milliseconds")]
    fn draw(&self, w: &Words) -> El<Msg> {
        let day = w.medium_date(self.at as i64);
        let date = ("date", Arg::from(&day));
        heading(match self.chats {
            Some(n) => w.say("desktop.handover.file", &[date, ("chats", n.into())]),
            None => w.say("desktop.handover.fileUncounted", &[date]),
        })
    }
}

fn part_of(title: String, lines: Vec<El<Msg>>) -> Option<El<Msg>> {
    (!lines.is_empty()).then(|| col().align(Align::Stretch).gap(6.0).child(heading(title)).children(lines))
}

impl Chats {
    /// The offer, how far it is, or what came of it, while that is shown.
    pub(crate) fn handover_dialog(&self, t: &Theme, w: &Words, size: (f64, f64)) -> Option<El<Msg>> {
        let word = |key: &str| w.t(key);
        let quiet = |key: &str, what| style::plain_button(t, word(key), go(what)).color(t.text).key("handover-no");
        let main = |key: &str, what| style::main_button(t, word(key), go(what)).px(20.0).key("handover-yes");
        if !self.handing.open {
            return None;
        }
        let words = |key: &str| say(word(key)).color(t.muted);
        let (inside, no, yes, away) = match &self.handing.state {
            Handover::Off => return None,
            Handover::Ready {
                offer,
                before,
                code,
                file,
                earlier,
            } => {
                let later = if *offer { Hand::Later } else { Hand::Hide };
                let first = if *before {
                    "desktop.handover.before"
                } else {
                    "desktop.handover.intro"
                };
                // With a copy at hand the other app isn't needed, and Code's files are in it.
                let at_hand = matches!(file, Some(Some(_)));
                let earlier = earlier.as_ref().filter(|_| !at_hand);
                let get = earlier.map(|url| {
                    let get = style::plain_button(t, word("desktop.handover.getEarlier"), Msg::Link(url.clone())).key("handover-earlier");
                    let from_downloads = file.is_some().then(|| words("desktop.handover.earlierOnMac"));
                    col()
                        .align(Align::Start)
                        .gap(8.0)
                        .child(words("desktop.handover.earlierGone"))
                        .maybe(from_downloads)
                        .child(get.border(1.0, t.border).color(t.text))
                });
                let inside = col()
                    .align(Align::Stretch)
                    .gap(12.0)
                    .maybe((earlier.is_some() && !before).then(|| heading(word("desktop.handover.stillHere"))))
                    .maybe(file.as_ref().and_then(Option::as_ref).map(|f| f.draw(w)))
                    .child(words(first))
                    .child(words("desktop.handover.signIns"))
                    .maybe(matches!(file, Some(None)).then(|| words("desktop.handover.confirmHint")))
                    .maybe(get)
                    .maybe((*code && !at_hand).then(|| {
                        let copy = style::plain_button(t, word("desktop.handover.copyCode"), go(Hand::StartCode)).key("handover-code");
                        col()
                            .align(Align::Start)
                            .gap(8.0)
                            .child(words("desktop.handover.withoutIt"))
                            .child(copy.border(1.0, t.border).color(t.text))
                    }));
                let inside = match file {
                    Some(Some(_)) => {
                        let gone = style::plain_button(t, word("desktop.handover.deleteCopy"), go(Hand::Drop)).key("handover-drop");
                        inside
                            .child(words("desktop.handover.fileThen"))
                            .child(row().child(gone.border(1.0, t.border).color(t.text)))
                    }
                    _ => inside,
                };
                let yes = match file {
                    None => Some(main("desktop.handover.copy", Hand::Start)),
                    Some(Some(_)) => Some(main("desktop.handover.add", Hand::Start)),
                    // Only the other app can write one.
                    Some(None) => None,
                };
                (inside, Some(quiet("desktop.handover.notNow", later)), yes, later)
            }
            Handover::Waiting => {
                let inside = col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .live()
                    .child(heading(word("desktop.handover.confirm")))
                    .child(words("desktop.handover.confirmHint"));
                (inside, Some(quiet("desktop.handover.stop", Hand::Stop)), None, Hand::Hide)
            }
            Handover::Receiving { kind, items, of } => {
                let doing = w.say("desktop.handover.copying", &[("kind", kind.as_str().into())]);
                let share = (*of > 0.0).then(|| (items / of).clamp(0.0, 1.0));
                let part = share.map(|_| w.say("desktop.handover.part", &[("items", whole(w, *items)), ("all", whole(w, *of))]));
                (
                    going(t, doing, share, part, Some(word("desktop.handover.goOn"))),
                    Some(quiet("desktop.handover.stop", Hand::Stop)),
                    None,
                    Hand::Hide,
                )
            }
            Handover::Adding { waits } => {
                let doing = word(if *waits {
                    "desktop.handover.addingWaits"
                } else {
                    "desktop.handover.adding"
                });
                let stop = waits.then(|| quiet("desktop.handover.stop", Hand::Stop));
                (
                    going(t, doing, None, None, waits.then(|| word("desktop.handover.goOn"))),
                    stop,
                    None,
                    Hand::Hide,
                )
            }
            Handover::Done { result } => (result.draw(t, w), None, Some(main("desktop.handover.done", Hand::Seen)), Hand::Seen),
            Handover::Failed { why } => {
                let said = w.say("desktop.handover.failedWhy", &[("why", why.as_str().into())]);
                let inside = col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .role(Role::Alert)
                    .child(heading(word("desktop.handover.failed")))
                    .child(say(said).color(t.muted));
                (
                    inside,
                    Some(quiet("desktop.handover.close", Hand::Seen)),
                    Some(main("desktop.handover.again", Hand::Start)),
                    Hand::Seen,
                )
            }
        };
        let foot = (no.is_some() || yes.is_some()).then(|| {
            let buttons = row()
                .fixed()
                .wrap()
                .gap(8.0)
                .px(24.0)
                .py(16.0)
                .justify(Justify::End)
                .maybe(no)
                .maybe(yes);
            col().fixed().align(Align::Stretch).child(ui::divider(t)).child(buttons)
        });
        let frame = Frame {
            key: "handover",
            title: word("desktop.handover.dialog"),
            wide: 480.0,
            close: go(away),
            size,
            t,
            w,
        };
        Some(frame.around(inside.px(24.0).pt(12.0).pb(24.0), foot))
    }
}

/// A whole number as it is written in the user's language.
#[expect(clippy::cast_possible_truncation, reason = "a count of things")]
fn whole(w: &Words, n: f64) -> Arg {
    Arg::from(&w.number(n as i64))
}

impl Page<'_> {
    /// Settings, Your data: the way to it later.
    pub(crate) fn handover(&self) -> Option<El<Msg>> {
        let key = match self.c.handing.state {
            Handover::Off => return None,
            Handover::Ready { .. } => "desktop.handover.copyMore",
            _ => "desktop.handover.show",
        };
        let open = self.press(self.word(key), go(Hand::Open)).key("handover-open");
        Some(self.line(
            self.word("desktop.handover.title"),
            Some(self.word("desktop.handover.rowHint")),
            open,
        ))
    }
}
