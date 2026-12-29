//! The project's terminal, in the panel at the right (docs/product/code.md#terminal; `terminal-panel.tsx`): one command a
//! line, and a full-screen program (vim, top) as its screen, which gets every key.

use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::{Project, TerminalEvent, TerminalScreen, TerminalSnapshot};
use ngtr_session::terminal::{Held, KEPT, Row, at_cursor, clean, key_bytes, push_history, rows, short_cwd, trim_output};
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Panel, Tag};
use crate::style::{self, ROUND, hover};

/// What a call to the terminal was for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Does {
    Open,
    /// Closed to be opened again.
    Close,
    Clear,
    Other,
}

/// What is done in the panel.
#[derive(Debug, Clone)]
pub enum Act {
    Line(String),
    Send,
    /// Up (false) or down in what was typed before.
    Before(bool),
    /// Some of the line is selected, so Ctrl+C copies it.
    Selected(bool),
    /// Ctrl+C: the line is dropped, and a running command stopped.
    Break,
    Stop,
    Clear,
    Restart,
    /// For a full-screen program.
    Keys(String),
    /// So many letters fit.
    Room(usize, usize),
}

#[derive(Default)]
struct Shell {
    now: Option<TerminalSnapshot>,
    /// The output as it is shown, for a panel as wide as it is.
    rows: Rc<Vec<Row>>,
    error: Option<String>,
    line: String,
    selected: bool,
    typed: Vec<String>,
    /// Where in `typed` the arrows are.
    at: Option<usize>,
    /// The size the shell was last told.
    told: Option<(usize, usize)>,
    /// Started again: the line gets the keyboard back once there is a shell.
    restarted: bool,
}

#[derive(Default)]
pub(crate) struct Terminals {
    shells: HashMap<Arc<str>, Shell>,
    room: Option<(usize, usize)>,
}

impl Shell {
    fn lay(&mut self, room: Option<(usize, usize)>) {
        let output = self.now.as_ref().map_or("", |n| &n.output);
        self.rows = Rc::new(if output.is_empty() {
            Vec::new()
        } else {
            let real = self.now.as_ref().is_some_and(|n| n.pty);
            let told = self.told.map(|t| t.0).filter(|_| real);
            rows(&clean(output, told), room.map_or(80, |r| r.0.max(1)))
        });
    }
}

impl Desk {
    fn at(&self) -> Option<&Project> {
        self.session().and_then(|s| self.shown_project(s))
    }

    fn call_shell(&self, id: &Arc<str>, does: Does, channel: &'static str, more: Value) {
        let mut arg = more;
        arg["project"] = json!(id);
        self.out(Out::Call(Tag::Terminal(id.clone(), does), channel, Some(arg)));
    }

    /// Starts the shell of the project in front, when its panel is there, or finds it as it is.
    pub(crate) fn open_shell(&mut self) {
        let Some(id) = self
            .at()
            .map(|p| Arc::<str>::from(p.id.as_str()))
            .filter(|_| self.panel && self.tab == Panel::Terminal)
        else {
            return;
        };
        if self.state.is_live() && self.terminals.shells.get(&id).is_none_or(|s| s.now.is_none()) {
            self.terminals.shells.entry(id.clone()).or_default().error = None;
            self.call_shell(&id, Does::Open, "code:terminal-open", json!({}));
        }
    }

    /// The host is another one now, or was away: what it said meanwhile is asked for again.
    pub(crate) fn forget_shells(&mut self) {
        for shell in self.terminals.shells.values_mut() {
            shell.now = None;
            shell.told = None;
        }
        self.open_shell();
        self.forget_facts();
        self.forget_panes();
        self.forget_skills();
    }

    pub(crate) fn shell_replied(&mut self, id: &Arc<str>, does: Does, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let room = self.terminals.room;
        let Some(shell) = self.terminals.shells.get_mut(id) else { return };
        let read = |v| serde_json::from_value::<TerminalSnapshot>(v).map_err(|e| e.to_string());
        match (does, reply) {
            (Does::Open, reply) => match reply.and_then(read) {
                Ok(now) => {
                    shell.now = Some(now);
                    shell.told = None;
                    shell.lay(room);
                    if std::mem::take(&mut shell.restarted) {
                        cx.focus("shell-line");
                    }
                    self.tell_size(id);
                }
                Err(e) => shell.error = Some(e),
            },
            (_, Err(e)) => shell.error = Some(e),
            (Does::Close, Ok(_)) => self.call_shell(id, Does::Open, "code:terminal-open", json!({})),
            (Does::Clear, Ok(_)) => {
                if let Some(now) = &mut shell.now {
                    now.output.clear();
                }
                shell.lay(room);
            }
            (Does::Other, Ok(_)) => {}
        }
    }

    pub(crate) fn shell_said(&mut self, said: TerminalEvent) {
        let room = self.terminals.room;
        let Some(shell) = self.terminals.shells.get_mut(said.project.as_str()) else {
            return;
        };
        let Some(now) = &mut shell.now else { return };
        now.output.push_str(&said.added);
        let kept = trim_output(&now.output, KEPT);
        if kept.len() < now.output.len() {
            now.output = kept.to_owned();
        }
        (now.busy, now.alive, now.cwd, now.screen) = (said.busy, said.alive, said.cwd, said.screen);
        if !said.added.is_empty() {
            shell.lay(room);
        }
    }

    /// A real terminal is told how many letters fit, so programs lay out for it.
    fn tell_size(&mut self, id: &Arc<str>) {
        let Some((cols, rows)) = self.terminals.room else { return };
        let size = (cols.clamp(20, 500), rows.clamp(5, 200));
        let Some(shell) = self.terminals.shells.get_mut(id) else { return };
        if shell.told != Some(size) && shell.now.as_ref().is_some_and(|n| n.pty && n.alive) {
            shell.told = Some(size);
            shell.lay(Some((cols, rows)));
            self.call_shell(id, Does::Other, "code:terminal-resize", json!({ "cols": size.0, "rows": size.1 }));
        }
    }

    pub(crate) fn shell(&mut self, act: Act, cx: &mut Cx<Msg>) {
        let Some(id) = self.at().map(|p| Arc::<str>::from(p.id.as_str())) else {
            return;
        };
        if let Act::Room(cols, rows) = act {
            let wider = self.terminals.room.is_none_or(|r| r.0 != cols);
            self.terminals.room = Some((cols, rows));
            if wider {
                let room = self.terminals.room;
                self.terminals.shells.values_mut().for_each(|s| s.lay(room));
            }
            return self.tell_size(&id);
        }
        let Some(shell) = self.terminals.shells.get_mut(&id) else { return };
        let (alive, busy) = shell.now.as_ref().map_or((false, false), |n| (n.alive, n.busy));
        if !matches!(act, Act::Line(_) | Act::Selected(_) | Act::Before(_)) {
            shell.error = None;
        }
        match act {
            Act::Line(line) => shell.line = line,
            Act::Selected(on) => shell.selected = on,
            Act::Before(down) => {
                let len = shell.typed.len();
                if busy || len == 0 {
                    return;
                }
                let at = shell.at.unwrap_or(len);
                let at = if down { (at + 1).min(len) } else { at.saturating_sub(1) };
                shell.at = Some(at);
                shell.line = shell.typed.get(at).cloned().unwrap_or_default();
            }
            Act::Send if alive => {
                let line = std::mem::take(&mut shell.line);
                shell.at = None;
                if !busy {
                    push_history(&mut shell.typed, &line);
                }
                cx.reveal("shell-end");
                self.call_shell(&id, Does::Other, "code:terminal-input", json!({ "line": line }));
            }
            Act::Break => {
                shell.line.clear();
                if busy {
                    self.call_shell(&id, Does::Other, "code:terminal-interrupt", json!({}));
                }
            }
            Act::Stop => self.call_shell(&id, Does::Other, "code:terminal-interrupt", json!({})),
            Act::Clear if alive => self.call_shell(&id, Does::Clear, "code:terminal-clear", json!({})),
            Act::Restart => {
                shell.restarted = true;
                self.call_shell(&id, Does::Close, "code:terminal-close", json!({}));
            }
            Act::Keys(data) => self.call_shell(&id, Does::Other, "code:terminal-keys", json!({ "data": data })),
            Act::Send | Act::Clear | Act::Room(..) => {}
        }
    }

    pub(crate) fn terminal(&self, t: &Theme) -> Option<El<Msg>> {
        let project = self.at()?;
        let w = &self.words;
        let line = |s: String, c| text(s).font_size(14.0).line_height(1.45).color(c).p(16.0);
        let shell = self.terminals.shells.get(project.id.as_str())?;
        let Some(now) = &shell.now else {
            return Some(match &shell.error {
                Some(e) => line(e.clone(), t.danger).role(Role::Alert),
                None => line(w.t("code.terminalPanel.startingTheTerminal"), t.muted).role(Role::Status),
            });
        };
        let small = |words: String, act: Act| {
            row()
                .fixed()
                .center()
                .min_h(32.0)
                .px(12.0)
                .radius(ROUND)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(Msg::Shell(act))
                .color(t.muted)
                .hover_color(t.text)
                .child(text(words).font_size(12.0).line_height(4.0 / 3.0))
        };
        let bar =
            row()
                .fixed()
                .gap(4.0)
                .px(12.0)
                .py(8.0)
                .child(
                    text(short_cwd(&now.cwd, &project.root).to_owned())
                        .mono()
                        .font_size(12.0)
                        .line_height(4.0 / 3.0)
                        .color(t.muted)
                        .truncate()
                        .tooltip(now.cwd.clone())
                        .grow(),
                )
                .maybe((now.busy && now.alive).then(|| {
                    small(w.t("code.terminalPanel.stopCommand"), Act::Stop).tooltip(w.t("code.terminalPanel.stopTheRunningCommand"))
                }))
                .child(
                    small(w.t("code.terminalPanel.clear"), Act::Clear)
                        .tooltip(w.t("code.terminalPanel.clearCtrlL"))
                        .when(!now.alive, style::pale(0.4)),
                )
                .child(small(
                    w.t(if now.alive {
                        "code.terminalPanel.restart"
                    } else {
                        "code.terminalPanel.startAgain"
                    }),
                    Act::Restart,
                ));
        let network = (now.alive && now.network != project.network).then(|| {
            let on = if project.network {
                "code.terminalPanel.on"
            } else {
                "code.terminalPanel.off"
            };
            let words = ["code.terminalPanel.networkIsNow", on, "code.terminalPanel.forThisProjectRestart"].map(|k| w.t(k));
            col()
                .fixed()
                .align(Align::Stretch)
                .child(
                    text(words.join(" "))
                        .font_size(12.0)
                        .line_height(1.35)
                        .color(t.muted)
                        .px(16.0)
                        .py(8.0)
                        .role(Role::Status),
                )
                .child(ui::divider(t))
        });
        let panel = col().grow().align(Align::Stretch).child(bar).child(ui::divider(t)).maybe(network);
        if let Some(screen) = now.screen.as_ref().filter(|_| now.alive) {
            return Some(panel.child(self.full_screen(t, screen)));
        }
        let error = shell.error.as_ref().map(|e| {
            text(e.clone())
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .color(t.danger)
                .px(16.0)
                .py(4.0)
                .role(Role::Alert)
        });
        Some(
            panel
                .child(self.output(t, shell, project))
                .maybe(error)
                .child(ui::divider(t))
                .child(self.prompt(t, shell, now)),
        )
    }

    fn output(&self, t: &Theme, shell: &Shell, project: &Project) -> El<Msg> {
        let w = &self.words;
        let look = |el: El<Msg>| {
            el.key("shell")
                .grow()
                .px(16.0)
                .py(12.0)
                .font_size(FONT)
                .line_height(LINE)
                .on_letters(|cols, rows| Msg::Shell(Act::Room(cols, rows)))
        };
        if shell.rows.is_empty() {
            let hint = w.say("code.terminalPanel.aShellInRun", &[("name", (&project.name).into())]);
            let hint = text(hint).mono().font_size(FONT).line_height(LINE).color(t.muted);
            return look(col().mono().align(Align::Stretch).child(hint));
        }
        let (all, long) = (shell.rows.clone(), shell.rows.clone());
        look(
            lines(all.len(), move |i| vec![Span::new(all[i].text.clone())])
                .goes_on(move |i| long[i].goes_on)
                .role(Role::Log)
                .label(w.t("code.terminalPanel.terminalOutput"))
                .stick_to_end()
                .allow(
                    Rule::CutText,
                    "wrapped to the panel here; only the test language makes a row longer after that",
                ),
        )
    }

    fn prompt(&self, t: &Theme, shell: &Shell, now: &TerminalSnapshot) -> El<Msg> {
        let w = &self.words;
        let running = w.t("code.terminalPanel.inputForTheRunning");
        let hint = match (now.alive, now.busy) {
            (false, _) => w.t("code.terminalPanel.theShellHasEnded"),
            (true, true) => running.clone(),
            (true, false) => w.t("code.terminalPanel.typeACommand"),
        };
        let selected = shell.selected;
        let field = input(&shell.line)
            .key("shell-line")
            .label(if now.busy { running } else { w.t("code.terminalPanel.command") })
            .placeholder(hint)
            .mono()
            .font_size(14.0)
            .line_height(10.0 / 7.0)
            .grow()
            .min_h(36.0)
            .target()
            .autofocus()
            .when(!now.alive, style::pale(1.0))
            .on_input(|s| Msg::Shell(Act::Line(s)))
            .on_submit(Msg::Shell(Act::Send))
            .on_select(|r| Msg::Shell(Act::Selected(!r.is_empty())))
            .on_key(move |key, held| {
                Some(Msg::Shell(match key {
                    Key::Char('c') if held.ctrl && !selected => Act::Break,
                    Key::Char('l') if held.ctrl => Act::Clear,
                    Key::Up => Act::Before(false),
                    Key::Down => Act::Before(true),
                    _ => return None,
                }))
            });
        row()
            .fixed()
            .gap(8.0)
            .px(16.0)
            .py(10.0)
            .child(
                text(if now.busy { "›" } else { "$" })
                    .mono()
                    .fixed()
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .color(t.muted),
            )
            .child(field)
    }

    fn full_screen(&self, t: &Theme, screen: &TerminalScreen) -> El<Msg> {
        let ((row, col), theme) = (screen.cursor, *t);
        let all = screen.lines.clone();
        lines(all.len(), move |i| {
            if i != row {
                return vec![Span::new(all[i].clone())];
            }
            let (before, under, after) = at_cursor(&all[i], col);
            vec![
                Span::new(before),
                Span::new(under).behind(theme.text).color(theme.background),
                Span::new(after),
            ]
        })
        .key("shell-screen")
        .role(Role::Terminal)
        .label(self.words.t("code.terminalPanel.fullScreenProgramKeys"))
        .grow()
        .px(16.0)
        .py(12.0)
        .font_size(FONT)
        .line_height(LINE)
        .autofocus()
        .on_letters(|cols, rows| Msg::Shell(Act::Room(cols, rows)))
        // Typed or pasted.
        .on_text(|s| Msg::Shell(Act::Keys(s.replace("\r\n", "\r").replace('\n', "\r"))))
        .on_key(|key, held| key_name(key, held).map(|bytes| Msg::Shell(Act::Keys(bytes))))
    }
}

const FONT: f32 = 12.5;
const LINE: f32 = 1.625;

/// What a key sends that writes no letter of its own.
fn key_name(key: &Key, held: Mods) -> Option<String> {
    let name = match key {
        // Letters come as they are written, also those made with Option or AltGr.
        Key::Char(_) if !held.ctrl || held.alt => return None,
        Key::Char(c) => c.to_string(),
        Key::Enter => "Enter".into(),
        Key::Tab => "Tab".into(),
        Key::Escape => "Escape".into(),
        Key::Backspace => "Backspace".into(),
        Key::Delete => "Delete".into(),
        Key::Left => "ArrowLeft".into(),
        Key::Right => "ArrowRight".into(),
        Key::Up => "ArrowUp".into(),
        Key::Down => "ArrowDown".into(),
        Key::Home => "Home".into(),
        Key::End => "End".into(),
        Key::PageUp => "PageUp".into(),
        Key::PageDown => "PageDown".into(),
        Key::Insert => "Insert".into(),
        Key::F(n) => format!("F{n}"),
    };
    let held = Held {
        ctrl: held.ctrl,
        alt: held.alt,
        meta: held.meta,
        shift: held.shift,
    };
    key_bytes(&name, held)
}
