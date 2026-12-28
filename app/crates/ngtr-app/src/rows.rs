//! A session's transcript, row by row, as the web app draws it (`components/code/session-view.tsx`, `tool-card.tsx`,
//! `diff-view.tsx`, `note-row.tsx`, `files-panel.tsx`).

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::{Approval, Attachment, Item as Said, PlanStatus, RewindRestore, ToolItem, ToolStatus};
use ngtr_session::{ChangedFile, display_path, quiet_run};
use ngtr_text::diff::{CONTEXT, Diff, LineKind, diff};
use ngtr_text::markdown::Block;
use ngtr_text::visible;
use serde_json::Value;

use crate::attach::{chip, pictures};
use crate::comment::{Piece, bar, let_go, line_height};
use crate::describe::{asks_in_a_dialog, command_rule, describe, summary};
use crate::desk::{Desk, Msg};
use crate::frames::Who;
use crate::markdown::{COLUMN, Paper, Reading, SIZE};
use crate::panes::named;
use crate::secret::{self, Secret};
use crate::style::{self, Pic, change, hover, pic};
use crate::talk::{Line, Read, drafting};
use crate::words::Words;

/// The most lines of a diff or an output that are drawn; the rest is named, never dropped without a word. What waits for a
/// yes is drawn whole.
const MOST: usize = 400;
/// What stands for an output in a session exported fit to share (`REMOVED` in `web/src/lib/agent/session-export.ts`).
const REMOVED: &str = "[removed]";
/// The corners of what fills a card to its edge: the card's 12, less its line, which a square corner would cover.
const WITHIN: f64 = 11.0;
/// How wide one of a machine's letters is at 12 pixels.
pub(crate) const LETTER: f32 = 7.25;
/// The size of the user's own words.
const OWN: f32 = 15.0;
/// Why a line's number may be a little pale.
const FAINT: &str = "the web app's muted color on its red and green, a hair under 4.5 to 1";
/// What the app puts before its own notes to the model.
const APP_NOTE: &str = "(Sent by NeuralGTR Code, not the user.)";

/// What the rows of a transcript are drawn with.
struct Look<'a> {
    t: &'a Theme,
    w: &'a Rc<Words>,
    how: &'a Reading,
    /// The rows the user opened, or closed where they start open.
    turned: &'a HashSet<String>,
    /// The small pictures, by their attachment.
    small: &'a HashMap<String, Option<Image>>,
    /// The call that waits for the user's OK.
    asked: Option<&'a str>,
    /// The question it waits with.
    ask: Option<&'a str>,
    /// The plan that waits for it.
    plan: Option<&'a str>,
    /// The question that can be answered by a press.
    question: Option<&'a str>,
    /// What is said of a reply that hasn't started.
    waits: Option<&'a ngtr_chat::WaitStep>,
    running: bool,
    /// The project's folder, as it is shown.
    root: &'a str,
    /// The user's text size.
    scale: f32,
    /// How wide the lines may be.
    column: f32,
    secret: &'a Secret,
    session: &'a str,
    /// The project is on another computer.
    away: bool,
    /// Code can be opened in the canvas, which only the main window has.
    canvas: bool,
}

impl Desk {
    pub(crate) fn transcript(&self, env: &Env) -> El<Msg> {
        let (talk, words, open, theme) = (self.talk.clone(), self.words.clone(), self.unfolded.clone(), env.theme);
        let (small, how, secret) = (self.attached.small.clone(), self.reading.clone(), self.secret.clone());
        let (session, away, canvas) = (self.session(), self.away(), !self.beside_main && self.chats.state.is_some());
        let last = session.and_then(|s| s.items.last());
        let asked = session
            .and_then(|s| self.view.running.get(&s.id)?.pending.as_ref())
            .map(|p| (p.tool_id.clone(), p.ask.clone()));
        let plan = self.plan_waits().then(|| last.map(|i| i.id().to_owned())).flatten();
        let running = self.running();
        let question = last
            .filter(|i| !running && matches!(&***i, Said::Tool(t) if t.name == "ask_user"))
            .map(|i| i.id().to_owned());
        let root = session
            .and_then(|s| self.project_of(s))
            .map_or_else(String::new, |p| display_path(&p.root));
        let scale = env.text_scale;
        let side = if env.size.width < 640.0 { 16.0 } else { 24.0 };
        let column = self.column(env);
        let count = talk.rows.len();
        let live = self.live.seen().filter(|_| self.running());
        let waits = self.waiting.step().cloned();
        let session_id = session.map_or_else(|| "".into(), |s| s.id.clone());
        let apps = talk.rows.iter().enumerate().filter_map(|(i, line)| match line {
            Line::Item { read, .. } => match &*read.item {
                Said::Tool(tool) => Some((i, Who::of_tool(&session_id, tool)?)),
                _ => None,
            },
            _ => None,
        });
        let kept = how.frames.kept(apps);
        feed(count, 80.0, move |i| {
            let line = &talk.rows[i];
            let look = Look {
                t: &theme,
                w: &words,
                how: &how,
                turned: &open,
                small: &small,
                asked: asked.as_ref().map(|(tool, _)| tool.as_str()),
                ask: asked.as_ref().and_then(|(_, ask)| ask.as_deref()),
                plan: plan.as_deref(),
                question: question.as_deref(),
                waits: waits.as_ref(),
                running,
                root: &root,
                scale,
                column,
                session: &session_id,
                secret: &secret,
                away,
                canvas,
            };
            row()
                .key(line.id())
                .fixed()
                .justify(Justify::Center)
                .px(side)
                .pt(if i == 0 { 24.0 } else { 6.0 })
                .pb(if i + 1 == count { 24.0 } else { 6.0 })
                .child({
                    // Before the line that says the agent works, and after anything else.
                    let live = live.as_ref().filter(|_| i + 1 == count).map(|l| l.view(&theme, &words, column));
                    let (above, below) = if matches!(line, Line::Working) {
                        (live, None)
                    } else {
                        (None, live)
                    };
                    col()
                        .align(Align::Stretch)
                        .grow()
                        .max_w(COLUMN)
                        .gap(12.0)
                        .maybe(above)
                        .child(look.line(line))
                        .maybe(below)
                })
        })
        .key("transcript")
        .role(Role::Log)
        .grow()
        .stick_to_end()
        .keep_rows(kept)
        .on_rows(|rows| Msg::Frame(crate::frames::Framing::Seen(rows)))
    }
}

/// The name of a call's card, for whether it is open.
pub(crate) fn card(tool: &str) -> String {
    format!("card-{tool}")
}

/// Small words: a count, a state, a hint.
fn small(words: String) -> El<Msg> {
    text(words).font_size(12.0).line_height(4.0 / 3.0)
}

/// Words of a line of the transcript.
fn plain(words: String) -> El<Msg> {
    text(words).font_size(14.0).line_height(10.0 / 7.0)
}

/// Letters of a machine, as many to a line as fit.
pub(crate) fn machine(words: String) -> El<Msg> {
    text(words).mono().font_size(12.0).line_height(5.0 / 3.0)
}

/// How many letters wide a line is; those of East Asian scripts and emoji take two.
pub(crate) fn wide(line: &str) -> usize {
    line.chars()
        .map(|c| match c {
            '\t' => 8,
            '\u{1100}'.. => 2,
            _ => 1,
        })
        .sum()
}

/// Words of a machine in the body of a card.
fn printed(words: &str) -> El<Msg> {
    padded(machine(cut(words)).selectable(true))
}
/// The same with nothing left out: what the user is asked to allow.
fn whole(words: &str) -> El<Msg> {
    padded(machine(visible(words.trim_end())).selectable(true))
}

fn padded(inside: El<Msg>) -> El<Msg> {
    col().align(Align::Stretch).px(12.0).py(8.0).child(inside)
}

/// Everything a program said, of which so many lines are drawn.
fn cut(s: &str) -> String {
    if s.lines().count() > MOST {
        s.lines().take(MOST).collect::<Vec<_>>().join("\n") + "\n…"
    } else {
        s.trim_end().to_owned()
    }
}

/// A small button that is only words, at the end of a file's line.
pub(crate) fn small_button(t: &Theme, words: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .min_h(32.0)
        .px(10.0)
        .radius(16.0)
        .target()
        .color(t.muted)
        .hover_color(t.text)
        .hover_fill(hover(t))
        .role(Role::Button)
        .label(words.clone())
        .on_press(press)
        .child(small(words))
}

/// The lines a change adds and takes away, as numbers.
pub(crate) fn counts(t: &Theme, added: usize, removed: usize) -> El<Msg> {
    let (green, red) = change(t);
    let number = |s: String| text(s).mono().font_size(12.0).line_height(4.0 / 3.0).fixed();
    row()
        .fixed()
        .gap(7.0)
        .child(
            number(format!("+{added}"))
                .color(green)
                .allow(everglass::Rule::Contrast, "the web app's green, as everywhere for added lines"),
        )
        .child(number(format!("-{removed}")).color(red))
}

/// Where a diff stands on the screen, and in which file.
struct Place<'a> {
    key: String,
    /// The file whose lines can be commented on; empty when they can't.
    path: &'a str,
}

/// How wide the numbers and the sign before a line are.
const BEFORE: f32 = 96.0;

/// The words around a note of the app's own (`autoNote` in session-view.tsx).
fn auto_note(w: &Words, kind: &str, text: &str) -> String {
    let before = |mark: &str| text.split_once(mark).map_or(text, |(s, _)| s).trim_end().to_owned();
    let key = match kind {
        "step-limit" => "theStepLimitWas",
        "hook" => "aHookReportedA",
        "background" => return before("Read the output with read_background"),
        "files-restored" => "filesWerePutBack",
        "goal" => return before("\nKeep going toward the goal:"),
        "recovery" => "theAppStoppedIn",
        "continue" => "theReplyWasCut",
        _ => "theModelShowedCode",
    };
    w.t(&format!("code.codeWorkspace.{key}"))
}

/// Whether a message is folded to its first lines (`isLongMessage` in `web/src/lib/chat/side-question.ts`).
fn is_long(s: &str) -> bool {
    s.encode_utf16().count() > 1200 || s.matches('\n').count() >= 16
}

/// A message's parts, those quoted from a reply apart from the user's own (`quoteParts`).
fn quoted(s: &str) -> Vec<(bool, String)> {
    let mut parts: Vec<(bool, String)> = Vec::new();
    for line in s.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        let blank = line.len() - line.trim_start_matches(' ').len();
        let quote = line[blank..].strip_prefix('>').filter(|_| blank <= 3);
        let words = quote.map_or(line, |q| q.strip_prefix(' ').unwrap_or(q));
        match parts.last_mut() {
            Some((was, all)) if *was == quote.is_some() => {
                all.push('\n');
                all.push_str(words);
            }
            _ => parts.push((quote.is_some(), words.to_owned())),
        }
    }
    parts
        .into_iter()
        .map(|(q, s)| (q, s.trim().to_owned()))
        .filter(|p| !p.1.is_empty())
        .collect()
}

impl Look<'_> {
    fn paper<'b>(&'b self, id: &'b str, size: f32) -> Paper<'b> {
        Paper {
            t: self.t,
            w: self.w,
            id,
            how: self.how,
            size,
            bare: false,
            canvas: self.canvas,
            live: false,
        }
    }

    fn is_turned(&self, id: &str) -> bool {
        self.turned.contains(id)
    }

    fn line(&self, line: &Line) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        match line {
            Line::Item { read, checkpoint } => self.item(read, *checkpoint),
            Line::Quiet { id, calls } => self.quiet(id, calls),
            Line::Files { end, files, folded, .. } => self.files(end, files, *folded),
            Line::Queued { text: words, later, .. } => {
                let under = if *later { "sentWhenThisTurn" } else { "addedBeforeTheNext" };
                col()
                    .align(Align::End)
                    .gap(4.0)
                    .child(
                        style::dashes(col())
                            .max_w(self.column * 0.85)
                            .px(16.0)
                            .py(10.0)
                            .radius(24.0)
                            .border(1.0, t.border)
                            .child(text(words.clone()).font_size(OWN).line_height(1.5).wrap_wide().color(t.muted)),
                    )
                    .child(small(w.t(&format!("code.codeWorkspace.{under}"))).color(t.muted))
            }
            Line::Working => row()
                .role(Role::Status)
                .child(plain(w.t("code.codeWorkspace.working")).color(t.muted).pulse(2.0, 0.0)),
        }
    }

    fn item(&self, read: &Read, checkpoint: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        match &*read.item {
            Said::User(u) => match &u.auto {
                Some(kind) => {
                    let words = u.text.strip_prefix(APP_NOTE).map_or(&*u.text, str::trim_start);
                    let inside = |mono: bool| {
                        let it = text(words.to_owned()).selectable(true);
                        if mono { it.mono().font_size(13.0).line_height(1.5) } else { it }
                    };
                    match (kind.as_str(), &u.from) {
                        ("team", Some(from)) => {
                            let label = w.say("code.codeWorkspace.noteFrom", &[("title", (&from.title).into())]);
                            self.note(&u.id, Pic::Bubble, label, false, Some(inside(false)))
                        }
                        ("team", None) => self.note(&u.id, Pic::Bubble, say("noteFromAnotherSession"), false, Some(inside(false))),
                        ("instructions", _) => self.note(&u.id, Pic::Book, say("theInstructionsChangedSo"), false, Some(inside(true))),
                        (kind, _) => self.note(&u.id, Pic::Info, auto_note(w, kind, words), false, None),
                    }
                }
                None => self.own(u, checkpoint),
            },
            Said::Assistant(a) => {
                let writes = a.is_streaming();
                let retried = (!writes && !a.retries.is_empty()).then(|| {
                    let label = match a.retries.len() {
                        1 => say("retriedOnce"),
                        n => w.say("code.codeWorkspace.retriedTimes", &[("length", n.into())]),
                    };
                    let all = col().gap(2.0).children(a.retries.iter().map(|r| text(r.clone())));
                    self.note(&format!("{}-retries", a.id), Pic::Refresh, label, false, Some(all))
                });
                let thought = a.reasoning.as_deref().map(str::trim).filter(|r| !r.is_empty());
                let first = writes && a.text.is_empty() && a.drafting.is_none();
                let thinking = thought.map(|r| {
                    let words = text(r.to_owned()).selectable(true);
                    self.note(&a.id, Pic::Bulb, say("thinking"), first, Some(words))
                });
                let waits = (first && thought.is_none()).then(|| crate::waiting::line(t, w, self.waits, a.retry.as_deref()));
                let drafts = a.drafting.as_ref().filter(|_| writes).map(|d| {
                    let (words, letters) = drafting(w, d);
                    row()
                        .gap(8.0)
                        .role(Role::Status)
                        .color(t.muted)
                        .child(row().fixed().size(8.0, 8.0).radius(4.0).fill(t.accent).pulse(2.0, 0.0))
                        .child(plain(words).truncate())
                        .child(plain(letters).even_figures().fixed())
                });
                col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .maybe(retried)
                    .maybe(thinking)
                    .maybe(waits)
                    .maybe((!read.blocks.is_empty()).then(|| self.paper(&a.id, SIZE).blocks(&read.blocks)))
                    .maybe(drafts)
            }
            Said::Tool(tool) if let Some(who) = Who::of_tool(self.session, tool) => col()
                .align(Align::Stretch)
                .gap(8.0)
                .child(self.card(tool, &read.diffs, tool.status.clone(), false))
                .child(crate::frames::frame(t, w, self.how, &who)),
            Said::Tool(tool) if tool.name == "ask_user" && tool.status == ToolStatus::Done => self.ask(tool),
            Said::Tool(tool) if tool.extra.contains_key("artifact") => match crate::peek::Shown::of(tool) {
                Some(shown) => crate::peek::artifact(t, w, shown),
                None => self.card(tool, &read.diffs, tool.status.clone(), false),
            },
            Said::Tool(tool) if self.asked == Some(&tool.id) && secret::asks(tool) => secret::card(t, w, tool, self.ask, self.secret),
            Said::Tool(tool) => {
                // A call inside a script waits: it is what is asked about, on a card of its own.
                match tool.inside() {
                    Some(asks) => col()
                        .align(Align::Stretch)
                        .gap(8.0)
                        .child(self.card(tool, &read.diffs, ToolStatus::Running, false))
                        .child(self.card(asks, &[], ToolStatus::Waiting, self.asked == Some(&tool.id))),
                    _ => self.card(tool, &read.diffs, tool.status.clone(), self.asked == Some(&tool.id)),
                }
            }
            Said::Plan(p) => {
                let end = match p.status {
                    _ if self.plan == Some(&p.id) => Some(
                        row()
                            .wrap()
                            .gap(8.0)
                            .child(
                                style::main_button(t, say("approveAndStart"), Msg::ApprovePlan)
                                    .min_h(40.0)
                                    .radius(20.0)
                                    .key("approve"),
                            )
                            .child(plain(say("orReplyBelowTo")).color(t.muted)),
                    ),
                    PlanStatus::Approved => Some(plain(say("approved")).color(t.muted)),
                    _ => None,
                };
                col()
                    .align(Align::Stretch)
                    .p(16.0)
                    .radius(16.0)
                    .border(1.0, t.border)
                    .child(
                        small(say("plan").to_uppercase())
                            .label(say("plan"))
                            .weight(500.0)
                            .letter_spacing(style::WIDE)
                            .color(t.muted)
                            .role(Role::Heading)
                            .margin(0.0, 0.0, 8.0, 0.0),
                    )
                    .child(self.paper(&p.id, SIZE).blocks(&read.blocks))
                    .maybe(end.map(|e| e.margin(if p.status == PlanStatus::Approved { 8.0 } else { 12.0 }, 0.0, 0.0, 0.0)))
            }
            Said::Compaction(c) if c.status == "running" => self.note(&c.id, Pic::Collapse, say("summarizingEarlierWorkTo"), true, None),
            Said::Compaction(c) => {
                let steps = usize::try_from(c.steps).unwrap_or(0);
                let label = w.say("code.codeWorkspace.earlierWorkSummarizedTo", &[("steps", steps.into())]);
                let inside = self.paper(&c.id, SIZE).blocks(&read.blocks);
                self.note(&c.id, Pic::Collapse, label, false, Some(inside))
            }
            Said::Error(e) => row()
                .align(Align::Start)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, t.danger.with_alpha(0.4))
                .role(Role::Alert)
                .child(plain(e.text.clone()).color(t.danger).selectable(true).grow()),
            Said::Checkpoint(_) | Said::Other(_) => row(),
        }
    }

    /// A message of the user's, with its files above it.
    fn own(&self, u: &ngtr_protocol::UserItem, checkpoint: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let small_of = |a: &Attachment| self.small.get(&a.id).and_then(Option::as_ref);
        let files = (!u.attachments.is_empty()).then(|| {
            row()
                .wrap()
                .align(Align::Stretch)
                .justify(Justify::End)
                .gap(8.0)
                .max_w(self.column * 0.85)
                .children(u.attachments.iter().map(|a| chip(t, w, a, small_of(a), None)))
        });
        let words = u.command.as_ref().unwrap_or(&u.text);
        let names: Vec<&str> = pictures(&u.attachments).collect();
        let line = |s: &str| {
            rich(crate::attach::marked(t, s, &names, 0.15))
                .font_size(OWN)
                .line_height(1.5)
                .selectable(true)
        };
        let inside = if let Some(command) = &u.command {
            text(command.clone()).mono().font_size(14.0).line_height(1.5).selectable(true)
        } else {
            let parts = quoted(words);
            if parts.iter().any(|p| p.0) {
                col().align(Align::Stretch).gap(8.0).children(parts.iter().map(|(quote, s)| {
                    if *quote {
                        row()
                            .align(Align::Stretch)
                            .gap(12.0)
                            .child(row().fixed().w(2.0).fill(t.text.with_alpha(0.3)))
                            .child(text(s.clone()).font_size(OWN).line_height(1.5).color(t.muted).grow())
                    } else {
                        line(s)
                    }
                }))
            } else {
                line(words)
            }
        };
        let long = is_long(words);
        let fold = format!("{}-long", u.id);
        let folded = long && !self.is_turned(&fold);
        let bubble = (!words.is_empty()).then(|| {
            let b = col()
                .max_w(self.column * 0.85)
                .px(16.0)
                .py(10.0)
                .radius(24.0)
                .fill(t.surface)
                .child(inside);
            if folded {
                let fade = row()
                    .absolute(None, Some(0.0), Some(0.0), Some(0.0))
                    .h(90.0)
                    .gradient(90.0, [(0.0, t.background.with_alpha(0.0)), (1.0, t.background)]);
                b.max_h(224.0).clip().child(fade)
            } else {
                b
            }
        });
        let more = long.then(|| {
            let words = w.t(if folded {
                "chat.longText.showMore"
            } else {
                "chat.longText.showLess"
            });
            row()
                .gap(4.0)
                .min_h(36.0)
                .px(12.0)
                .radius(18.0)
                .target()
                .color(t.muted)
                .hover_color(t.text)
                .hover_fill(hover(t))
                .role(Role::Button)
                .label(words.clone())
                .expanded(!folded)
                .on_press(Msg::Toggle(fold))
                .child(text(words).font_size(12.5))
                .child(pic(if folded { Pic::Down } else { Pic::Less }, 12.0))
        });
        let under = |s: String| small(s).color(t.muted);
        let from = u
            .from
            .as_ref()
            .map(|f| under(w.say("code.codeWorkspace.fromTheLeadSession", &[("title", (&f.title).into())])));
        col()
            .align(Align::End)
            .gap(4.0)
            .group()
            .maybe(files)
            .maybe(bubble)
            .maybe(more)
            .maybe(u.steer.then(|| under(w.t("code.codeWorkspace.sentWhileItWorked"))))
            .maybe(from)
            .maybe((!self.running).then(|| rewind_menu(self.t, self.w, &u.id, checkpoint).on_approach()))
    }

    /// One quiet line: a picture and a few words, that opens to `inside` when there is more.
    fn note(&self, id: &str, what: Pic, words: String, now: bool, inside: Option<El<Msg>>) -> El<Msg> {
        let t = self.t;
        let open = self.is_turned(id);
        let line = row()
            .min_h(36.0)
            .px(4.0)
            .gap(8.0)
            .color(t.muted)
            .child(row().fixed().size(14.0, 14.0).center().child(pic(what, 14.0)))
            .child(if now {
                style::shimmer(t, plain(words.clone()))
            } else {
                plain(words.clone())
            });
        let Some(inside) = inside else {
            return if now { line.role(Role::Status) } else { line };
        };
        let line = line
            .key(format!("fold-{id}"))
            .radius(8.0)
            .target()
            .role(Role::Button)
            .label(words)
            .expanded(open)
            .on_press(Msg::Toggle(id.to_owned()))
            .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0));
        let inside = open.then(|| self.under(inside.font_size(14.0).line_height(12.0 / 7.0).color(t.muted)));
        col().align(Align::Stretch).child(row().child(line)).maybe(inside)
    }

    /// What a line opened to, with a rule at its left.
    fn under(&self, inside: El<Msg>) -> El<Msg> {
        row()
            .align(Align::Stretch)
            .gap(12.0)
            .margin(4.0, 0.0, 0.0, 0.0)
            .child(row().fixed().w(1.0).fill(self.t.border))
            .child(inside.grow())
    }

    /// Lookups and commands as one line, that opens to their cards.
    fn quiet(&self, id: &str, calls: &[Read]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let items: Vec<_> = calls.iter().map(|r| r.item.clone()).collect();
        let tools: Vec<&ToolItem> = calls
            .iter()
            .filter_map(|r| if let Said::Tool(tool) = &*r.item { Some(&**tool) } else { None })
            .collect();
        let how = quiet_run(&items);
        let now = how.running.map(|tool| describe(w, &tool.name, &tool.args));
        let runs = now.is_some();
        let words = now.unwrap_or_else(|| summary(w, &tools));
        let failed = (how.failed > 0).then(|| {
            plain(w.say("code.codeWorkspace.failed", &[("failed", how.failed.into())]))
                .color(t.danger)
                .fixed()
        });
        let commands = tools.iter().any(|t| t.name == "run_command");
        let open = self.is_turned(id);
        let said = plain(words.clone()).truncate();
        let line = row()
            .key(format!("fold-{id}"))
            .min_h(36.0)
            .min_w(0.0)
            .px(4.0)
            .gap(8.0)
            .radius(8.0)
            .target()
            .color(t.muted)
            .hover_color(t.text)
            .role(Role::Button)
            .label(words)
            .expanded(open)
            .on_press(Msg::Toggle(id.to_owned()))
            .child(pic(if commands { Pic::Terminal } else { Pic::Search }, 14.0))
            .child(if runs { style::shimmer(t, said) } else { said })
            .maybe(failed)
            .child(pic(if open { Pic::Less } else { Pic::Down }, 12.0));
        let cards = open.then(|| {
            let cards = calls.iter().filter_map(|r| match &*r.item {
                Said::Tool(tool) => Some(self.card(tool, &r.diffs, tool.status.clone(), false)),
                _ => None,
            });
            self.under(col().align(Align::Stretch).gap(8.0).children(cards))
        });
        col().align(Align::Stretch).child(row().child(line)).maybe(cards)
    }

    /// One call: a line that opens to what it did. Changes start open, and so does what waits for the user's OK, with
    /// all of what it would do.
    fn card(&self, tool: &ToolItem, diffs: &[(String, Diff)], status: ToolStatus, asked: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let waits = status == ToolStatus::Waiting;
        let command = matches!(tool.name.as_str(), "run_command" | "run_terminal");
        let starts_open = !diffs.is_empty() || waits;
        // The card of a lone lookup is inside the line that has its id.
        let key = card(&tool.id);
        // Nothing hides what is asked about.
        let open = asked || self.is_turned(&key) != starts_open;
        let what = describe(w, &tool.name, &tool.args);
        let failed = status == ToolStatus::Error
            || tool.background.as_ref().is_some_and(|b| b.status == ToolStatus::Error)
            || command && status == ToolStatus::Done && tool.exit_code.is_some_and(|c| c != 0);
        let state = |key: &str| w.t(&format!("code.toolCard.status.{key}"));
        let state = match (&tool.background, &status) {
            (Some(b), _) => Some(state(match b.status {
                ToolStatus::Running => "background",
                ToolStatus::Done => "ended",
                ToolStatus::Error => "failed",
                _ => "stopped",
            })),
            (None, ToolStatus::Waiting) => Some(state("waiting")),
            (None, ToolStatus::Running) if asks_in_a_dialog(&tool.name) => Some(w.t("code.toolCard.askingYouInA")),
            (None, ToolStatus::Running) => Some(state("running")),
            (None, ToolStatus::Error) => Some(state("failed")),
            (None, ToolStatus::Denied) => Some(state("declined")),
            (None, ToolStatus::Stopped) => Some(state("stopped")),
            (None, ToolStatus::Done) if failed => {
                let code = tool.exit_code.unwrap_or_default().to_string();
                Some(w.say("code.toolCard.exit", &[("exitCode", code.as_str().into())]))
            }
            _ => None,
        };
        let steps: Vec<&ToolItem> = steps(tool).collect();
        let sum = |f: fn(&Diff) -> usize| diffs.iter().map(|d| f(&d.1)).sum::<usize>();
        let title = if command {
            text(what.lines().next().unwrap_or_default().to_owned())
                .mono()
                .font_size(13.0)
                .line_height(10.0 / 7.0)
                .allow(everglass::Rule::CutText, "the whole command shows when the card is open")
        } else {
            plain(what.clone())
        };
        let notice = tool.notice.as_ref().filter(|_| waits);
        let last = notice.is_none() && !asked;
        let under = if last && !open { WITHIN } else { 0.0 };
        let line = row()
            .key(format!("fold-{key}"))
            .gap(10.0)
            .min_h(40.0)
            .px(12.0)
            .py(8.0)
            .corners(WITHIN, WITHIN, under, under)
            // What is asked about can't be folded away, so its line is no button.
            .when(!asked, |l| {
                l.target()
                    .role(Role::Button)
                    .label(what)
                    .expanded(open)
                    .hover_fill(hover(t))
                    .on_press(Msg::Toggle(key))
            })
            .child(pic(kind(&tool.name), 15.0))
            .child(title.truncate().grow())
            .maybe((!diffs.is_empty()).then(|| counts(t, sum(|d| d.added), sum(|d| d.removed))))
            .maybe((!steps.is_empty()).then(|| {
                small(w.say("code.toolCard.stepCount", &[("count", steps.len().into())]))
                    .color(t.muted)
                    .fixed()
            }))
            .maybe(state.map(|s| small(s).color(if failed { t.danger } else { t.muted }).fixed()))
            .maybe((!asked).then(|| pic(if open { Pic::Less } else { Pic::Down }, 14.0).color(t.muted)));
        let under = if last { WITHIN } else { 0.0 };
        let inside = open.then(|| self.inside(tool, diffs, &steps, waits).corners(0.0, 0.0, under, under).clip());
        let notice = notice.map(|n| {
            col()
                .align(Align::Stretch)
                .child(ui::divider(t))
                .child(padded(plain(n.clone()).color(t.muted)))
        });
        let card = col()
            .align(Align::Stretch)
            .radius(12.0)
            .border(1.0, if waits { t.accent } else { t.border })
            .clip()
            .child(line)
            .maybe(inside)
            .maybe(notice);
        if asked {
            card.key("approval").child(ui::divider(t)).child(self.answers(tool, command))
        } else {
            card
        }
    }

    /// An edit with the old and the new number of each line, of which `most` are drawn (`EditDiff` in diff-view.tsx).
    fn changes(&self, place: Place, d: &Diff, most: usize) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        if d.hunks.is_empty() {
            return padded(small(w.t("code.diffView.noChanges")).color(t.muted));
        }
        let (added, removed) = style::changed(t);
        let tall = line_height(self.scale);
        let shown: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).take(most).collect();
        let piece = Arc::new(Piece::new(place.path, shown.iter().map(|l| (l.text.clone(), l.new)), d.returns));
        let fills: Vec<Option<Color>> = shown
            .iter()
            .map(|l| match l.kind {
                LineKind::Added => Some(added),
                LineKind::Removed => Some(removed),
                LineKind::Same => None,
            })
            .collect();
        let faint = |s: String| machine(s).color(t.muted).allow(everglass::Rule::Contrast, FAINT);
        let before = shown.iter().zip(&fills).map(|(l, fill)| {
            let number = |n: Option<usize>| {
                let n = n.map(|n| faint(n.to_string()));
                row().fixed().w(40.0).pe(8.0).justify(Justify::End).maybe(n)
            };
            let sign = match l.kind {
                LineKind::Added => Some("+"),
                LineKind::Removed => Some("-"),
                LineKind::Same => None,
            };
            let sign = row().fixed().w(16.0).maybe(sign.map(|s| faint(s.to_owned())));
            let line = row().fixed().h(tall).child(number(l.old)).child(number(l.new)).child(sign);
            match fill {
                Some(c) => line.fill(*c),
                None => line,
            }
        });
        let before = col().fixed().w(BEFORE).children(before);
        // A line between two parts of the file.
        let mut at = 0;
        let apart = d.hunks.iter().filter_map(|h| {
            let top = at;
            at += h.lines.len();
            (top > 0 && top < shown.len()).then(|| ui::divider(t).absolute(Some(top as f32 * tall), Some(0.0), None, Some(0.0)))
        });
        let apart: Vec<_> = apart.collect();
        let said = w.say(
            "code.diffView.linesAddedRemoved",
            &[("added", d.added.into()), ("removed", d.removed.into())],
        );
        // The longest line makes all of them as long, and the whole is moved sideways. A machine's letters are all as wide.
        let lines = row()
            .align(Align::Stretch)
            .share(1.0)
            .fixed()
            .min_w(BEFORE + 12.0 + piece.widest as f32 * LETTER * self.scale)
            .child(before)
            .child(piece.lines(&place.key, move |i| fills.get(i).copied().flatten()))
            .children(apart);
        let all: usize = d.hunks.iter().map(|h| h.lines.len()).sum();
        let more = (all > most).then(|| machine(w.t("code.diffView.moreChangesNotShown")).color(t.muted).px(12.0).py(4.0));
        // The card's border is around it.
        let room = self.column - 2.0;
        let picked = self.how.picked.as_ref();
        let diff = col()
            .align(Align::Stretch)
            .role(Role::Group)
            .label(said)
            .child(row().scroll_x().child(lines))
            .maybe(more)
            .maybe(bar(t, w, picked, &place.key, BEFORE, room, self.scale));
        let_go(diff, picked, &place.key)
    }

    /// What an open card shows.
    fn inside(&self, tool: &ToolItem, diffs: &[(String, Diff)], steps: &[&ToolItem], waits: bool) -> El<Msg> {
        let t = self.t;
        let arg = |k: &str| tool.args.get(k).and_then(Value::as_str);
        let place = |i: usize, path| Place {
            key: format!("diff-{}-{i}", tool.id),
            path,
        };
        let mut parts: Vec<El<Msg>> = Vec::new();
        if waits {
            // The line above is cut, and what is asked about is seen whole.
            if let ("edit_file" | "write_file", Some(path)) = (tool.name.as_str(), arg("path")) {
                parts.push(whole(path));
            }
            if tool.name == "edit_file" && tool.args.get("replace_all").and_then(Value::as_bool) == Some(true) {
                parts.push(padded(small(self.w.t("code.toolCard.everywhere")).color(t.muted)));
            }
            // What its name and text don't say (`alsoDoes` in web/src/lib/agent/question.ts). The rest shows all it was given.
            if let ("write_file", Some(content)) = (tool.name.as_str(), arg("content")) {
                let what = if content.is_empty() { "emptyFile" } else { "wholeFile" };
                parts.push(padded(small(self.w.t(&format!("code.toolCard.also.{what}"))).color(t.muted)));
            }
            parts.push(match (tool.name.as_str(), arg("old_string"), arg("content")) {
                ("edit_file", Some(before), _) => self.changes(
                    place(0, ""),
                    &diff(before, arg("new_string").unwrap_or_default(), CONTEXT),
                    usize::MAX,
                ),
                ("write_file", _, Some(after)) => {
                    self.changes(place(0, arg("path").unwrap_or_default()), &diff("", after, CONTEXT), usize::MAX)
                }
                ("apply_patch", ..) => whole(arg("patch").unwrap_or_default()),
                ("task", ..) => padded(plain(visible(arg("prompt").unwrap_or_default()))),
                // The whole of a command: its line above may be cut.
                ("run_command" | "start_background" | "run_terminal", ..) => whole(arg("command").unwrap_or_default()),
                ("browser_eval", ..) => whole(arg("script").unwrap_or_default()),
                // Everything it was given: what isn't known here must be seen before it is allowed.
                _ => whole(&serde_json::to_string_pretty(&tool.args).unwrap_or_default()),
            });
        } else if matches!(tool.name.as_str(), "run_script" | "browser_eval") {
            let script = printed(arg("script").unwrap_or_default());
            parts.push(script);
            parts.push(ui::divider(t));
        }
        if !tool.sub.is_empty() || tool.subagent.is_some() {
            parts.push(self.steps(steps));
        }
        if let Some(p) = self.small.get(&tool.id).and_then(Option::as_ref) {
            // As wide as the card, unless it would be too tall.
            #[expect(clippy::cast_precision_loss, reason = "a screen's pixels")]
            let tall = (self.column - 2.0) * p.height() as f32 / p.width() as f32;
            let words = self.w.t("code.toolCard.picture");
            parts.push(image(p).fit(Fit::Contain).h(tall.min(320.0)).role(Role::Image).label(words));
        }
        for (i, (path, d)) in diffs.iter().enumerate() {
            if i > 0 {
                parts.push(ui::divider(t));
            }
            // One file is named in the line above already.
            if diffs.len() > 1 {
                parts.push(
                    text(visible(path))
                        .mono()
                        .font_size(12.0)
                        .line_height(4.0 / 3.0)
                        .color(t.muted)
                        .px(12.0)
                        .pt(8.0),
                );
            }
            parts.push(self.changes(place(i, path), d, MOST));
        }
        let output = tool.background.as_ref().and_then(|b| b.report.as_deref()).unwrap_or(&tool.output);
        if diffs.is_empty() && !waits && tool.output == REMOVED {
            // A session that was exported fit to share, and imported here.
            parts.push(padded(small(self.w.t("code.toolCard.outputNotShared")).color(t.muted)));
        } else if diffs.is_empty() && !waits && !output.trim().is_empty() {
            let report = tool.name != "run_script" && !tool.sub.is_empty() && tool.status == ToolStatus::Done;
            parts.push(if report {
                let blocks: Vec<Block> = ngtr_text::markdown::parse(output);
                col()
                    .align(Align::Stretch)
                    .px(12.0)
                    .py(8.0)
                    .max_h(384.0)
                    .scroll()
                    .child(self.paper(&tool.id, SIZE).blocks(&blocks))
            } else {
                col()
                    .align(Align::Stretch)
                    .max_h(320.0)
                    .scroll()
                    .child(printed(output).color(t.muted))
            });
        }
        col()
            .align(Align::Stretch)
            .fill(t.surface)
            .when(!parts.is_empty(), |c| c.child(ui::divider(t)))
            .children(parts)
    }

    /// The calls of a subagent, one line each; those of one it started, below that one's line.
    fn steps(&self, all: &[&ToolItem]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        if all.is_empty() {
            return padded(small(w.t("code.toolCard.starting")).color(t.muted));
        }
        let list = col()
            .align(Align::Stretch)
            .role(Role::List)
            .children(all.iter().map(|s| self.step(s)));
        col()
            .align(Align::Stretch)
            .child(col().align(Align::Stretch).max_h(224.0).scroll().px(12.0).py(8.0).child(list))
            .child(ui::divider(t))
    }

    fn step(&self, s: &ToolItem) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let state = match s.status {
            ToolStatus::Waiting => Some("waiting"),
            ToolStatus::Running => Some("running"),
            ToolStatus::Error => Some("failed"),
            ToolStatus::Denied => Some("declined"),
            ToolStatus::Stopped => Some("stopped"),
            ToolStatus::Done | ToolStatus::Other(_) => None,
        };
        let ink = if s.status == ToolStatus::Error { t.danger } else { t.muted };
        let line = row()
            .gap(8.0)
            .py(2.0)
            .color(t.muted)
            .child(pic(kind(&s.name), 12.0))
            .child(small(describe(w, &s.name, &s.args)).truncate().grow())
            .maybe(state.map(|key| small(w.t(&format!("code.toolCard.status.{key}"))).color(ink).fixed()));
        let inner: Vec<_> = steps(s).map(|i| self.step(i)).collect();
        let inner = (!inner.is_empty()).then(|| {
            row()
                .align(Align::Stretch)
                .ps(6.0)
                .gap(12.0)
                .child(row().fixed().w(1.0).fill(t.border))
                .child(col().align(Align::Stretch).grow().children(inner))
        });
        col().align(Align::Stretch).role(Role::ListItem).child(line).maybe(inner)
    }

    /// The question under what waits, and its answers.
    fn answers(&self, tool: &ToolItem, command: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let say = |key: &str| w.t(&format!("code.toolCard.{key}"));
        let question = match tool.name.as_str() {
            "run_command" | "run_terminal" | "start_background" => "ask.command",
            "browser_eval" => "ask.script",
            "write_file" => "ask.writeFile",
            "delete_file" => "ask.deleteFile",
            "move_file" => "ask.moveFile",
            "git_commit" => "ask.commit",
            "git_branch" => "ask.branch",
            "generate_image" => "ask.image",
            "generate_video" => "ask.video",
            "task" => "ask.task",
            "edit_file" | "multi_edit" | "apply_patch" => "ask.edit",
            _ => "ask.other",
        };
        // As `alwaysKeeps` in `web/src/lib/agent/tools.ts`.
        let edits = matches!(
            tool.name.as_str(),
            "edit_file" | "write_file" | "multi_edit" | "move_file" | "apply_patch"
        );
        let given = tool.args.get("command").and_then(Value::as_str).unwrap_or_default();
        let rule = (command && !tool.once_only).then(|| command_rule(given)).flatten();
        let always = match rule {
            Some(rule) => {
                let rule = [("rule", (&rule).into())];
                Some((
                    w.say("code.toolCard.alwaysAllow", &rule),
                    w.say("code.toolCard.donTAskAgain", &rule),
                ))
            }
            None if edits && !tool.once_only => Some((say("allowAllEdits"), say("switchThisSessionTo"))),
            None => None,
        };
        let ask = || self.ask.map(str::to_owned);
        let small = |b: El<Msg>| b.min_h(36.0).radius(18.0);
        let run = if command || matches!(tool.name.as_str(), "start_background" | "browser_eval") {
            "run"
        } else {
            "allow"
        };
        row()
            .wrap()
            .gap(8.0)
            .px(12.0)
            .py(10.0)
            .role(Role::Group)
            .label(w.t("code.activity.waitingOk"))
            .child(plain(say(question)).grow().min_w(120.0))
            .child(
                small(style::plain_button(t, say("decline"), Msg::Answer(ask(), Approval::Deny)))
                    .weight(400.0)
                    .px(12.0)
                    .key("decline"),
            )
            .maybe(always.map(|(name, hint)| {
                small(style::button(t, name, Msg::Answer(ask(), Approval::Always)))
                    .px(12.0)
                    .key("always")
                    .tooltip(hint)
            }))
            .child(small(style::main_button(t, say(run), Msg::Answer(ask(), Approval::Once))).key("allow"))
    }

    /// A question of the agent's, with its choices as buttons while it is open.
    fn ask(&self, tool: &ToolItem) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let open = self.question == Some(&tool.id);
        let question = tool.args.get("question").and_then(Value::as_str).unwrap_or_default();
        let choices: Vec<String> = tool
            .args
            .get("choices")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|c| c.as_str().map_or_else(|| c.to_string(), str::to_owned))
            .filter(|c| !c.is_empty())
            .take(6)
            .collect();
        let hint = open.then(|| {
            let key = if choices.is_empty() { "replyBelow" } else { "pickOneOrReply" };
            small(w.t(&format!("code.toolCard.{key}")))
                .color(t.muted)
                .margin(8.0, 0.0, 0.0, 0.0)
        });
        let choices = (!choices.is_empty()).then(|| {
            row()
                .wrap()
                .gap(8.0)
                .margin(12.0, 0.0, 0.0, 0.0)
                .children(choices.into_iter().map(|c| {
                    let b = style::button(t, c.clone(), Msg::Choose(c)).min_h(40.0).radius(20.0);
                    style::off(b, !open, 0.6)
                }))
        });
        col()
            .align(Align::Stretch)
            .p(16.0)
            .radius(16.0)
            .border(1.0, t.border)
            .child(
                text(question.to_owned())
                    .font_size(OWN)
                    .line_height(28.0 / 15.0)
                    .wrap_wide()
                    .selectable(true),
            )
            .maybe(choices)
            .maybe(hint)
    }

    /// The files a turn created or changed, and where they are. Earlier turns show one line that opens to the same.
    fn files(&self, end: &str, files: &[ChangedFile], folded: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let say = |key: &str| w.t(&format!("code.filesPanel.{key}"));
        let count = [("count", files.len().into())];
        let list = || {
            col().align(Align::Stretch).role(Role::List).children(files.iter().map(|f| {
                row()
                    .min_h(40.0)
                    .gap(8.0)
                    .px(12.0)
                    .role(Role::ListItem)
                    .label(f.path.clone())
                    .child(pic(Pic::File, 14.0).color(t.muted))
                    .child(named(
                        &f.path,
                        &f.path,
                        (!self.away).then(|| w.say("code.filesPanel.previewFile", &[("name", (&f.path).into())])),
                    ))
                    .child(small(say(if f.created { "new" } else { "changed2" })).color(t.muted).fixed())
                    .when(can_open(&f.path) && !self.away, |r| {
                        r.child(small_button(t, say("open"), Msg::OpenFile(f.path.clone())))
                    })
                    .when(!self.away, |r| {
                        r.child(small_button(t, say("showInFinder"), Msg::Reveal(Some(f.path.clone()))))
                    })
            }))
        };
        let frame = col().align(Align::Stretch).radius(12.0).border(1.0, t.border).clip();
        if !folded {
            let head = row()
                .gap(8.0)
                .px(12.0)
                .py(8.0)
                .corners(WITHIN, WITHIN, 0.0, 0.0)
                .fill(t.surface)
                .child(pic(Pic::Folder, 15.0).color(t.muted))
                .child(
                    rich(vec![
                        Span::new(w.say("code.filesPanel.filesSavedIn", &count) + " "),
                        Span::new(self.root.to_owned()).mono().chip_like(style::smaller(13.0 / 14.0)),
                    ])
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .truncate()
                    .grow(),
                )
                .when(!self.away, |r| r.child(small_button(t, say("showFolder"), Msg::Reveal(None))));
            return frame.child(head).child(ui::divider(t)).child(list());
        }
        let key = format!("files-{end}");
        let open = self.is_turned(&key);
        let names: Vec<&str> = files.iter().map(|f| f.path.rsplit('/').next().unwrap_or(&f.path)).collect();
        let words = w.say("code.filesPanel.filesChanged", &count);
        let line = row()
            .key(format!("fold-{key}"))
            .min_h(36.0)
            .gap(8.0)
            .px(12.0)
            .target()
            .color(t.muted)
            .hover_color(t.text)
            .role(Role::Button)
            .label(format!("{words} {}", names.join(", ")))
            .expanded(open)
            .on_press(Msg::Toggle(key))
            .child(pic(Pic::File, 14.0))
            .child(
                rich(vec![Span::new(words.clone() + " "), Span::new(names.join(", ")).mono()])
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .truncate()
                    .grow(),
            )
            .child(small(say(if open { "hide" } else { "show" })).fixed());
        frame.child(line).maybe(open.then(list))
    }
}

fn steps(tool: &ToolItem) -> impl Iterator<Item = &ToolItem> {
    tool.sub
        .iter()
        .filter_map(|s| if let Said::Tool(step) = &**s { Some(&**step) } else { None })
}

/// Pages, pictures, PDFs and texts: what **Open** offers, never a script or an app. The host decides again.
pub(crate) fn can_open(path: &str) -> bool {
    let end = path.rsplit_once('.').map_or(String::new(), |(_, e)| e.to_ascii_lowercase());
    matches!(
        end.as_str(),
        "html" | "htm" | "svg" | "png" | "jpg" | "jpeg" | "gif" | "webp" | "pdf" | "txt" | "md"
    )
}

/// `ICON` in tool-card.tsx.
fn kind(name: &str) -> Pic {
    match name {
        "glob" | "grep" | "web_search" | "fetch_url" => Pic::Search,
        "edit_file" | "write_file" | "apply_patch" | "write_computer_file" | "multi_edit" | "move_file" | "delete_file" => Pic::Edit,
        "run_command" | "run_terminal" | "git_commit" | "git_branch" | "start_background" | "read_background" | "read_terminal"
        | "stop_background" => Pic::Terminal,
        "task" | "ask_user" => Pic::Sparkle,
        _ => Pic::File,
    }
}

/// **Rewind**: what to put back, in a small menu.
pub(crate) fn rewind_menu(t: &Theme, w: &Rc<Words>, id: &str, checkpoint: bool) -> El<Msg> {
    let (t, w) = (*t, w.clone());
    let name = w.t("code.rewindMenu.rewind");
    let hint = w.t("code.rewindMenu.goBackToBefore");
    let item = id.to_owned();
    let menu = move || {
        let all = [
            (RewindRestore::All, "all", true),
            (RewindRestore::Conversation, "conversation", false),
            (RewindRestore::Files, "files", true),
        ];
        let say = |key: &str| w.t(&format!("code.rewindMenu.options.{key}"));
        let options = all.into_iter().filter(|o| checkpoint || !o.2).map(|(restore, key, _)| {
            col()
                .align(Align::Start)
                .gap(2.0)
                .px(12.0)
                .py(8.0)
                .radius(8.0)
                .hover_fill(hover(&t))
                .role(Role::MenuItem)
                .label(say(key))
                .on_press(Msg::Rewind(item.clone(), restore))
                .child(plain(say(key)).weight(500.0))
                .child(small(say(&format!("{key}Detail"))).color(t.muted))
        });
        let none = (!checkpoint).then(|| padded(small(w.t("code.rewindMenu.noCheckpointWasSaved")).color(t.muted)));
        style::over(&t, col())
            .align(Align::Stretch)
            .w(288.0)
            .p(4.0)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(t.background)
            .role(Role::Menu)
            .label(w.t("code.rewindMenu.rewind"))
            .children(options)
            .maybe(none)
    };
    row()
        .key(format!("rewind-{id}"))
        .gap(4.0)
        .h(28.0)
        .px(8.0)
        .radius(14.0)
        .target()
        .color(t.muted)
        .hover_color(t.text)
        .hover_fill(hover(&t))
        .role(Role::Button)
        .label(name.clone())
        .tooltip(hint)
        .popup(Side::Below, menu)
        .popup_at_end()
        .child(pic(Pic::Undo, 13.0))
        .child(small(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoted_parts_are_told_from_the_users_own() {
        let parts = quoted("> one\n>two\r\n\nwhy?\n   > three\n    > code");
        let own = |s: &str| (false, s.to_owned());
        let quote = |s: &str| (true, s.to_owned());
        assert_eq!(parts, [quote("one\ntwo"), own("why?"), quote("three"), own("> code")]);
        assert!(is_long(&"a\n".repeat(16)) && !is_long(&"a\n".repeat(15)));
        assert!(is_long(&"a".repeat(1201)) && !is_long(&"a".repeat(1200)));
    }
}
