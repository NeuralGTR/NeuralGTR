//! What the window looks like.

use std::collections::HashMap;
use std::rc::Rc;

use everglass::prelude::*;
use ngtr_client::State;
use ngtr_protocol::{Approval, Attachment, Item as Said, Mode, PlanStatus, Project, Session, ToolItem, ToolStatus};
use ngtr_session::{TabsEvent, display_path, quiet_run};
use ngtr_text::diff::{CONTEXT, Diff, LineKind, diff};
use ngtr_text::mentions;
use serde_json::Value;

use crate::attach::{chip, pictures};
use crate::desk::{Desk, Msg};
use crate::markdown::{COLUMN, SIZE, blocks};
use crate::sidebar::{Do, WIDTH, missing};
use crate::style::{self, Pic, ROUND, change, hover, pic};
use crate::talk::{Line, Read, about, call};
use crate::words::Words;

/// The most lines of a diff or an output that are drawn; the rest is named, never dropped without a word.
const MOST: usize = 400;

impl Desk {
    pub(crate) fn window(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        let phone = env.class() == SizeClass::Compact;
        // Beside the session where there is room for both, over it where there isn't.
        let docked = env.size.width >= 1024.0;
        self.phone.set(phone);
        let page = row()
            .w_full()
            .h_full()
            .align(Align::Stretch)
            .when(!phone && self.beside, |r| r.child(self.sidebar(env, false)))
            .child(self.main(env, phone))
            .maybe(self.side(env).filter(|_| docked).map(|p| p.w(380.0)));
        let over = self.side(env).filter(|_| !docked).map(|p| {
            row()
                .key("over")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Stretch)
                .justify(Justify::End)
                .fill(everglass::Color::BLACK.with_alpha(0.4))
                .child(
                    p.w((env.size.width as f32).min(448.0))
                        .motion(Spring::smooth())
                        .enter(Enter::from(448.0, 0.0))
                        .on_dismiss(Msg::Panel(false)),
                )
        });
        let drawer = (phone && self.drawer).then(|| {
            row()
                .key("drawer")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Stretch)
                .fill(everglass::Color::BLACK.with_alpha(0.4))
                .child(
                    self.sidebar(env, true)
                        .motion(Spring::smooth())
                        .enter(Enter::from(-f64::from(WIDTH), 0.0))
                        .on_dismiss(Msg::Sidebar(false)),
                )
        });
        stack()
            .w_full()
            .h_full()
            .fill(t.background)
            .child(page)
            .maybe(drawer)
            .maybe(over)
            .maybe(self.sure_dialog(t))
            .maybe(self.asked.front().map(|_| self.dialog(t)))
            .maybe(self.said.as_ref().map(|s| ui::toast(t, s.clone())))
    }

    /// A question of the host's, as the system's own dialog would show it. Enter presses nothing by itself: a key typed
    /// for the composer a moment too late must not allow a command.
    fn dialog(&self, t: &Theme) -> El<Msg> {
        let Some((id, m, ticked)) = self.asked.front() else { return row() };
        let buttons = m.buttons.iter().enumerate().map(|(i, name)| {
            if i == m.default && Some(i) != m.cancel {
                style::main_button(t, name.clone(), Msg::Press(Some(i)))
            } else {
                style::button(t, name.clone(), Msg::Press(Some(i)))
            }
        });
        let inside = col()
            .align(Align::Stretch)
            .gap(14.0)
            .maybe((!m.detail.is_empty()).then(|| {
                col()
                    .align(Align::Stretch)
                    .max_h(320.0)
                    .scroll()
                    .child(text(m.detail.clone()).font_size(14.0).line_height(1.5).selectable(true))
            }))
            .maybe(m.checkbox.as_ref().map(|c| ui::checkbox(t, *ticked, c.label.clone(), Msg::Tick)))
            .child(row().wrap().justify(Justify::End).gap(8.0).children(buttons));
        ui::dialog(t, m.message.clone(), Msg::Press(None), inside).key(format!("asked-{id}"))
    }

    fn main(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let page = col()
            .key("main")
            .grow()
            .h_full()
            .align(Align::Stretch)
            .child(match self.session() {
                Some(_) => self.strip(env, phone),
                None => self.bare(env, phone),
            })
            .maybe(self.session().map(|s| self.head(env, s, phone)))
            .maybe(self.trouble(t));
        let Some(session) = self.session() else {
            return page.child(self.welcome(t));
        };
        let empty = self.talk.rows.is_empty();
        let project = self.project_of(session);
        page.child(if empty {
            self.first(t, session, project, phone)
        } else {
            self.transcript(env)
        })
        .child(self.foot(env, phone))
        .on_drop(Msg::Handed)
        .on_files_over(Msg::Held)
    }

    /// The panel at the right: the terminal so far.
    fn side(&self, env: &Env) -> Option<El<Msg>> {
        let t = &env.theme;
        let terminal = self.terminal(t).filter(|_| self.panel)?;
        let w = &self.words;
        let name = w.say("code.inspector.tabs", &[("tab", "terminal".into())]);
        let tab = row()
            .gap(6.0)
            .h(36.0)
            .px(12.0)
            .radius(ROUND)
            .fill(hover(t))
            .child(pic(Pic::Terminal, 16.0))
            .child(text(name.clone()).font_size(14.0).weight(500.0).truncate().role(Role::Heading));
        let close = round(t, Pic::Close, 17.0, w.t("code.inspector.closeInspector"), Msg::Panel(false))
            .key("close-panel")
            .size(36.0, 36.0);
        let head = row()
            .fixed()
            .h(TOP)
            .px(12.0)
            .gap(4.0)
            .moves_window()
            .child(tab)
            .child(spacer())
            .child(close);
        let inside = col().grow().align(Align::Stretch).child(head).child(ui::divider(t)).child(terminal);
        let edge = row().fixed().w(1.0).fill(t.border);
        Some(
            row()
                .key("panel")
                .fixed()
                .align(Align::Stretch)
                .fill(t.background)
                .role(Role::Group)
                .label(name)
                .child(edge)
                .child(inside),
        )
    }

    /// The top edge with no tabs under it.
    fn bare(&self, env: &Env, phone: bool) -> El<Msg> {
        if !phone && self.beside {
            return row().fixed().h(64.0).moves_window();
        }
        let words = self.words.t("code.codeWorkspace.openSidebar");
        let open = round(&env.theme, Pic::Sidebar, 18.0, words, Msg::Sidebar(true))
            .key("open-sidebar")
            .size(36.0, 36.0);
        top(env, 64.0).px(12.0).child(open)
    }

    fn head(&self, env: &Env, session: &Session, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let pill = |words: String| {
            let words = text(words).font_size(12.0).color(t.muted).truncate();
            row().px(8.0).py(2.0).radius(10.0).fill(hover(t)).child(words)
        };
        let lead = session.lead.as_deref().and_then(|id| self.view.sessions.get(id)).map(|lead| {
            let words = w.say("code.codeWorkspace.helperOf", &[("title", (&lead.title).into())]);
            pill(words.clone())
                .max_w(160.0)
                .target()
                .role(Role::Button)
                .label(words)
                .tooltip(say("aHelperSessionIts"))
                .on_press(Msg::Open(lead.id.clone()))
        });
        let helpers = self
            .view
            .sessions
            .values()
            .filter(|s| s.lead.as_deref() == Some(&*session.id))
            .count();
        let helpers = (helpers > 0).then(|| {
            pill(w.say("code.codeWorkspace.lead", &[("helpers", helpers.into())]))
                .fixed()
                .tooltip(say("thisSessionLeadsHelper"))
        });
        let project = self.project_of(session);
        let branch = project
            .filter(|p| p.extra.contains_key("worktreeOf"))
            .and_then(|p| p.extra.get("branch")?.as_str())
            .map(|b| {
                row()
                    .px(8.0)
                    .min_h(28.0)
                    .gap(4.0)
                    .radius(14.0)
                    .fill(hover(t))
                    .color(t.muted)
                    .tooltip(w.say("code.worktreeMenu.thisSessionWorksIn", &[("branch", b.into())]))
                    .child(pic(Pic::Branch, 12.0))
                    .child(text(b).mono().font_size(12.0).truncate())
            });
        let gone = (session.work_project_id.is_some() && project.is_none()).then(|| {
            let kept = [("value", session.branch.as_deref().unwrap_or_default().into())];
            pill(say("worktreeRemoved"))
                .fixed()
                .tooltip(w.say("code.codeWorkspace.itsBranchIsKept", &kept))
        });
        let waits = self.view.running.get(&session.id).is_some_and(|r| r.pending.is_some());
        let status = self.running().then(|| {
            let (key, fill, ink) = if waits {
                ("status.waiting", style::WAITS.with_alpha(0.15), style::pill_ink(t))
            } else {
                ("status.working", style::soft(t).0, style::soft(t).1)
            };
            let dot = row().fixed().size(6.0, 6.0).radius(3.0);
            let dot = if waits {
                dot.fill(style::WAITS)
            } else {
                dot.fill(t.accent).pulse(2.0, 0.0)
            };
            row()
                .fixed()
                .gap(6.0)
                .px(8.0)
                .py(2.0)
                .radius(10.0)
                .fill(fill)
                .role(Role::Status)
                .child(dot)
                .child(
                    text(say(key))
                        .font_size(12.0)
                        .color(ink)
                        .allow(everglass::Rule::Contrast, "the web app's colours for this pill"),
                )
        });
        let root = project.map(|p| {
            let how = match (self.sandboxed(p), p.network) {
                (true, true) => "sandboxNetworkOn",
                (true, false) => "sandboxNoNetwork",
                _ => "noSandbox",
            };
            let path = display_path(&p.root);
            row()
                .key("reveal")
                .align_self(Align::Start)
                .gap(4.0)
                .color(t.muted)
                .role(Role::Button)
                .label(format!("{}: {path}", say("showInFinder")))
                .tooltip(say("showInFinder"))
                .on_press(Msg::Project(p.id.clone(), Do::Reveal))
                .allow(everglass::Rule::SmallTarget, "a line of text, also in the project's menu")
                .child(pic(Pic::Folder, 12.0))
                .child(text(path).mono().font_size(12.0).line_height(16.0 / 12.0).truncate())
                .when(!phone, |r| r.child(text(say(how)).font_size(12.0).line_height(16.0 / 12.0).fixed()))
        });
        let line = row()
            .gap(8.0)
            .child(
                text(self.title(&session.title))
                    .font_size(14.0)
                    .weight(500.0)
                    .line_height(20.0 / 14.0)
                    .truncate()
                    .role(Role::Heading),
            )
            .maybe(lead)
            .maybe(helpers)
            .maybe(branch)
            .maybe(gone)
            .maybe(status);
        let panel = project.map(|_| {
            let words = if self.panel { "closeInspector" } else { "openInspector" };
            round(t, Pic::Panel, 18.0, say(words), Msg::Panel(!self.panel))
                .key("toggle-panel")
                .size(36.0, 36.0)
                .when(self.panel, |b| b.fill(hover(t)).color(t.text))
        });
        let warnings = self
            .projects
            .iter()
            .filter(|p| p.id == session.project_id)
            .flat_map(|p| missing(p).map(move |folder| (p, folder)))
            .map(|(p, folder)| {
                let words = w.say("code.codeWorkspace.folderMissing", &[("path", (&display_path(folder)).into())]);
                let find = style::main_button(t, say("findFolder"), Msg::Project(p.id.clone(), Do::Find(folder.to_owned())));
                let bar = row()
                    .role(Role::Alert)
                    .wrap()
                    .grow()
                    .max_w(768.0)
                    .gap(12.0)
                    .px(16.0)
                    .py(8.0)
                    .radius(12.0)
                    .border(1.0, style::WAITS.with_alpha(0.4))
                    .fill(style::WAITS.with_alpha(0.1))
                    .child(text(words).font_size(14.0).grow())
                    .child(find);
                row()
                    .fixed()
                    .justify(Justify::Center)
                    .px(if phone { 16.0 } else { 24.0 })
                    .pt(8.0)
                    .child(bar)
            });
        col()
            .fixed()
            .align(Align::Stretch)
            .child(
                row()
                    .fixed()
                    .h(TOP)
                    .ps(16.0)
                    .pe(12.0)
                    .gap(8.0)
                    .child(col().grow().align(Align::Stretch).child(line).maybe(root))
                    .maybe(panel),
            )
            .child(ui::divider(t))
            .children(warnings)
    }

    /// The connection, when it isn't there.
    fn trouble(&self, t: &Theme) -> Option<El<Msg>> {
        let line = || row().fixed().gap(10.0).w_full().px(16.0).py(8.0).fill(t.surface).role(Role::Status);
        match &self.state {
            State::Live { .. } | State::Closed => None,
            State::Connecting { .. } => Some(
                line()
                    .child(ui::spinner(t, self.words.t("code.toolCard.starting")))
                    .child(text(self.words.t("code.toolCard.starting")).color(t.muted)),
            ),
            State::Lost { error, .. } | State::Failed { error } => {
                Some(line().child(text(error.to_string()).grow().selectable(true)).child(style::button(
                    t,
                    self.words.t("chat.chatApp.retry"),
                    Msg::Retry,
                )))
            }
        }
    }

    /// No session is open: the project the user is in, or what there is to start with.
    fn welcome(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let page = || col().grow().center().gap(16.0).px(24.0);
        let project = self.project.as_ref().and_then(|id| self.projects.iter().find(|p| p.id == *id));
        if let Some(p) = project {
            let reopen = (!self.tabs.closed.is_empty()).then(|| {
                let keys = ui::keys_shown("primary+shift+t");
                let words = w.say("code.codeWorkspace.reopenTab", &[("keys", (&keys).into())]);
                tall(style::plain_button(t, words, Msg::Tab(TabsEvent::Reopen)))
            });
            return page()
                .child(heading(p.name.clone()))
                .child(tall(style::main_button(t, say("newSession"), Msg::New(p.id.clone()))).key("new-session"))
                .maybe(reopen);
        }
        let mark = row()
            .fixed()
            .center()
            .size(48.0, 48.0)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .child(pic(Pic::Code, 24.0));
        let title = if self.projects.is_empty() {
            "whatDoYouWant"
        } else {
            "pickAProject"
        };
        page()
            .child(mark)
            .child(heading(say(title)))
            .child(
                text(say("openAFolderYou"))
                    .font_size(14.0)
                    .color(t.muted)
                    .line_height(20.0 / 14.0)
                    .text_center()
                    .max_w(448.0),
            )
            .child(
                row()
                    .wrap()
                    .justify(Justify::Center)
                    .gap(8.0)
                    .child(tall(style::main_button(t, say("startWithoutAFolder"), Msg::Scratch)).tooltip(say("startWithoutAFolderHint")))
                    .child(
                        tall(style::button(t, say("openFolder"), Msg::OpenFolder))
                            .key("open-folder")
                            .tooltip(say("openFoldersHint")),
                    ),
            )
    }

    /// A session without messages: where it works and with what.
    fn first(&self, t: &Theme, session: &Session, project: Option<&Project>, phone: bool) -> El<Msg> {
        let w = &self.words;
        let name = project.map(|p| p.name.clone()).unwrap_or_default();
        let mode = MODES.iter().find(|m| m.0 == session.mode).map(|m| w.t(m.1)).unwrap_or_default();
        let model = self
            .model()
            .map_or_else(|| w.t("code.codeWorkspace.summary.pickModel"), |m| m.id.clone());
        let facts = [
            ("code.codeWorkspace.summary.model", model),
            ("code.codeWorkspace.summary.permissions", mode),
        ];
        let facts = facts.map(|(what, value)| {
            col()
                .align(Align::Stretch)
                .gap(2.0)
                .px(12.0)
                .py(9.0)
                .radius(12.0)
                .border(1.0, t.border)
                .child(text(w.t(what)).font_size(12.0).color(t.muted).truncate())
                .child(text(value).truncate())
        });
        col()
            .grow()
            .center()
            .scroll()
            .gap(10.0)
            .p(24.0)
            .child(heading(w.say("code.codeWorkspace.whatShouldWeWork", &[("name", (&name).into())])))
            .child(
                text(w.t("code.codeWorkspace.fixABugAdd"))
                    .color(t.muted)
                    .line_height(1.55)
                    .text_center()
                    .max_w(460.0),
            )
            .maybe(project.map(|p| {
                row()
                    .gap(8.0)
                    .px(14.0)
                    .min_h(34.0)
                    .max_w(460.0)
                    .radius(17.0)
                    .border(1.0, t.border)
                    .child(pic(Pic::Folder, 15.0).color(t.muted))
                    .child(text(p.root.clone()).mono().font_size(12.5).truncate())
            }))
            .child(
                row().w_full().justify(Justify::Center).py(16.0).child(
                    grid(if phone { 1 } else { 2 })
                        .align(Align::Stretch)
                        .grow()
                        .max_w(420.0)
                        .gap(8.0)
                        .children(facts),
                ),
            )
    }

    fn transcript(&self, env: &Env) -> El<Msg> {
        let (talk, words, open, theme) = (self.talk.clone(), self.words.clone(), self.unfolded.clone(), env.theme);
        let approve = self.plan_waits();
        let small = self.attached.small.clone();
        let last = talk.rows.len();
        feed(last, 80.0, move |i| {
            let line = &talk.rows[i];
            let look = Look {
                t: &theme,
                w: &words,
                turned: open.contains(line.id()),
                approve: approve && i + 1 == last,
                small: &small,
            };
            row()
                .key(line.id())
                .fixed()
                .justify(Justify::Center)
                .px(20.0)
                .py(if i == 0 { 14.0 } else { 7.0 })
                .child(col().align(Align::Stretch).grow().max_w(COLUMN).child(look.line(line)))
        })
        .key("transcript")
        .role(Role::Log)
        .grow()
        .stick_to_end()
    }

    fn foot(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let question = self
            .open
            .as_ref()
            .and_then(|id| self.view.question(id))
            .map(|tool| approval(t, w, tool));
        let mode = self.session().map_or(Mode::Ask, |s| s.mode.clone());
        let hint = match (self.running(), &mode) {
            (true, _) => "code.codeWorkspace.addToTheTask",
            (false, Mode::Plan) => "code.codeWorkspace.describeTheTaskIt",
            (false, _) => "code.codeWorkspace.whatShouldWeBuild",
        };
        let on = MODES.iter().position(|m| m.0 == mode).unwrap_or(MODES.len());
        let modes = MODES.iter().map(|(m, name)| (w.t(name), Msg::Mode(m.clone()))).collect();
        let models: Vec<(String, Msg)> = self.models.iter().map(|m| (m.id.clone(), Msg::Model(m.id.clone()))).collect();
        let picked = self.model().and_then(|m| self.models.iter().position(|x| x.id == m.id));
        let model = if models.is_empty() {
            text(w.t("code.codeWorkspace.noModel")).color(t.muted).truncate()
        } else if let Some(on) = picked {
            style::quiet_select(t, w.t("code.codeWorkspace.summary.model"), models, on)
                .key("model")
                .max_w(if phone { 170.0 } else { 260.0 })
        } else {
            // The session's own model isn't offered now: say so, and let another be picked.
            let gone = self.session().and_then(|s| s.model.clone()).unwrap_or_default();
            let gone = w.say("code.codeWorkspace.missing", &[("agent", (&gone).into())]);
            let mut all = models;
            all.push((gone, Msg::Model(String::new())));
            let on = all.len() - 1;
            style::quiet_select(t, w.t("code.codeWorkspace.summary.model"), all, on)
                .key("model")
                .max_w(if phone { 170.0 } else { 260.0 })
        };
        let send = self.can_send();
        let files = self.attached.of(self.open.as_ref());
        let sees = self.model().is_some_and(|m| m.sees());
        let attach = w.t(if sees {
            "code.codeWorkspace.attachImagesTextCode"
        } else {
            "code.codeWorkspace.attachTextCodePdf"
        });
        let attach = round(t, Pic::Plus, 18.0, w.t("code.codeWorkspace.attachFiles"), Msg::Attach)
            .key("attach")
            .size(36.0, 36.0)
            .tooltip(attach);
        let go = if self.running() && !send {
            circle(t, w.t("code.codeWorkspace.stop"), Msg::Stop)
                .key("stop")
                .child(row().fixed().size(11.0, 11.0).radius(2.5).fill(t.on_accent))
        } else {
            circle(t, w.t("code.codeWorkspace.send"), Msg::Send)
                .key("send")
                .disabled(!send)
                .child(pic(Pic::Up, 18.0))
        };
        let composer = col()
            .align(Align::Stretch)
            .gap(4.0)
            .px(10.0)
            .py(8.0)
            .radius(24.0)
            .fill(t.background)
            .border(1.0, if self.attached.held { t.accent } else { t.border })
            .on_paste(Msg::Pasted)
            .shadow(1.0, 4.0, everglass::Color::BLACK.with_alpha(if t.dark { 0.3 } else { 0.06 }))
            .maybe(self.chips(t))
            .child(
                input(self.draft())
                    .key("message")
                    .multiline()
                    .placeholder(w.t(hint))
                    .label(w.t(hint))
                    .whole_words(pictures(files).map(|n| format!("@{n}")))
                    .on_input(Msg::Draft)
                    .on_submit(Msg::Send)
                    .font_size(SIZE)
                    .min_h(44.0)
                    .max_h(220.0)
                    .px(8.0)
                    .py(6.0)
                    .radius(12.0),
            )
            .child(
                row()
                    .gap(4.0)
                    .child(attach)
                    .child(style::quiet_select(t, w.t("code.codeWorkspace.permissions"), modes, on).key("mode"))
                    .child(spacer())
                    .child(model)
                    .child(go),
            );
        row().fixed().justify(Justify::Center).px(20.0).py(14.0).child(
            col()
                .grow()
                .max_w(COLUMN + 24.0)
                .align(Align::Stretch)
                .gap(10.0)
                .maybe(question)
                .child(composer)
                .maybe(
                    self.attached
                        .trouble
                        .as_ref()
                        .map(|s| text(s.clone()).font_size(12.0).color(t.danger).text_center().role(Role::Alert)),
                ),
        )
    }
}

const MODES: [(Mode, &str); 4] = [
    (Mode::Ask, "code.modes.ask"),
    (Mode::AutoEdit, "code.modes.autoEdit"),
    (Mode::FullAuto, "code.modes.fullAuto"),
    (Mode::Plan, "code.modes.plan"),
];

/// How tall the top edge is, as tall as a title bar with the window's buttons in it.
const TOP: f32 = 52.0;

/// The buttons of a page with nothing else on it.
fn tall(button: El<Msg>) -> El<Msg> {
    button.min_h(44.0).px(20.0).font_size(14.0).weight(500.0)
}

/// The top edge at the window's start, clear of the window's own buttons.
pub(crate) fn top(env: &Env, height: f32) -> El<Msg> {
    let room = env.title_room.width as f32;
    row()
        .fixed()
        .h(height)
        .moves_window()
        .when(room > 0.0, |r| r.child(row().fixed().w(room)))
}

fn heading(words: String) -> El<Msg> {
    text(words)
        .font_size(24.0)
        .weight(600.0)
        .line_height(1.3)
        .text_center()
        .role(Role::Heading)
}

/// A button that is an icon, with its name in a tooltip.
pub(crate) fn round(t: &Theme, p: Pic, size: f32, name: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .radius(ROUND)
        .color(t.muted)
        .hover_fill(hover(t))
        .target()
        .role(Role::Button)
        .label(name.clone())
        .tooltip(name)
        .on_press(press)
        .child(pic(p, size))
}

/// The composer's one filled button.
fn circle(t: &Theme, name: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .size(36.0, 36.0)
        .radius(ROUND)
        .fill(t.accent)
        .color(t.on_accent)
        .target()
        .role(Role::Button)
        .label(name.clone())
        .tooltip(name)
        .on_press(press)
}

/// The call that waits for the user's OK, with all of what it would do.
fn approval(t: &Theme, w: &Words, tool: &ToolItem) -> El<Msg> {
    let arg = |k: &str| tool.args.get(k).and_then(Value::as_str);
    let command = matches!(tool.name.as_str(), "run_command" | "start_background");
    let ask = match tool.name.as_str() {
        "run_command" | "start_background" => "code.toolCard.ask.command",
        "write_file" => "code.toolCard.ask.writeFile",
        "delete_file" => "code.toolCard.ask.deleteFile",
        "move_file" => "code.toolCard.ask.moveFile",
        "git_commit" => "code.toolCard.ask.commit",
        "git_branch" => "code.toolCard.ask.branch",
        "generate_image" => "code.toolCard.ask.image",
        "generate_video" => "code.toolCard.ask.video",
        "task" => "code.toolCard.ask.task",
        _ => "code.toolCard.ask.edit",
    };
    let shown = match (tool.name.as_str(), arg("command"), arg("old_string"), arg("content")) {
        (_, Some(c), _, _) if command => code(t, c),
        ("edit_file", _, Some(before), _) => changes(t, w, &diff(before, arg("new_string").unwrap_or_default(), CONTEXT)),
        ("write_file", _, _, Some(after)) => changes(t, w, &diff("", after, CONTEXT)),
        // Everything it was given: what isn't known here must be seen before it is allowed.
        _ => code(t, &serde_json::to_string_pretty(&tool.args).unwrap_or_default()),
    };
    let edits = matches!(tool.name.as_str(), "edit_file" | "write_file" | "multi_edit" | "move_file");
    col()
        .key("approval")
        .align(Align::Stretch)
        .gap(10.0)
        .p(16.0)
        .radius(20.0)
        .fill(t.background)
        .border(1.0, t.accent)
        .role(Role::Group)
        .label(w.t("code.activity.waitingOk"))
        .child(text(w.t(ask)).font_size(SIZE).weight(500.0))
        .when(!command, |c| c.child(text(call(w, tool)).color(t.muted).font_size(13.5)))
        .child(col().align(Align::Stretch).max_h(260.0).scroll().child(shown))
        .maybe(tool.notice.as_ref().map(|n| text(n.clone()).color(t.muted).font_size(13.5)))
        .child(
            row()
                .wrap()
                .justify(Justify::End)
                .gap(8.0)
                .child(style::plain_button(t, w.t("code.toolCard.decline"), Msg::Answer(Approval::Deny)).key("decline"))
                .when(edits && !tool.once_only, |r| {
                    r.child(
                        style::button(t, w.t("code.toolCard.allowAllEdits"), Msg::Answer(Approval::Always))
                            .tooltip(w.t("code.toolCard.switchThisSessionTo")),
                    )
                })
                .child(
                    style::main_button(
                        t,
                        w.t(if command { "code.toolCard.run" } else { "code.toolCard.allow" }),
                        Msg::Answer(Approval::Once),
                    )
                    .key("allow"),
                ),
        )
}

fn code(t: &Theme, s: &str) -> El<Msg> {
    let lines = s.lines().count();
    let shown = if lines > MOST {
        s.lines().take(MOST).collect::<Vec<_>>().join("\n") + "\n…"
    } else {
        s.trim_end().to_owned()
    };
    col()
        .align(Align::Stretch)
        .px(12.0)
        .py(10.0)
        .radius(10.0)
        .fill(style::code(t))
        .child(text(shown).mono().font_size(12.5).line_height(1.6).selectable(true))
}

fn changes(t: &Theme, w: &Words, d: &Diff) -> El<Msg> {
    let (added, removed) = style::changed(t);
    let mut all: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).collect();
    // The end of a file that ends in a new line.
    if all.last().is_some_and(|l| matches!(l.kind, LineKind::Same) && l.text.is_empty()) {
        all.pop();
    }
    let left = all.len().saturating_sub(MOST);
    let mono = |s: String| text(s).mono().font_size(12.5).line_height(1.6);
    let lines = all.into_iter().take(MOST).map(|l| {
        let (sign, behind) = match l.kind {
            LineKind::Added => ("+", Some(added)),
            LineKind::Removed => ("-", Some(removed)),
            LineKind::Same => (" ", None),
        };
        let number = l.new.or(l.old).map(|n| n.to_string()).unwrap_or_default();
        row()
            .align(Align::Start)
            .gap(8.0)
            .px(12.0)
            .when(behind.is_some(), |r| r.fill(behind.unwrap_or(t.surface)))
            .child(
                mono(number)
                    .color(if behind.is_some() { t.text } else { t.muted })
                    .fixed()
                    .min_w(28.0),
            )
            .child(mono(format!("{sign} {}", l.text)).grow())
    });
    let none = d
        .hunks
        .is_empty()
        .then(|| text(w.t("code.diffView.noChanges")).color(t.muted).px(12.0));
    let more = (left > 0).then(|| text(w.t("code.diffView.moreChangesNotShown")).color(t.muted).px(12.0));
    col()
        .align(Align::Stretch)
        .py(8.0)
        .fill(style::code(t))
        .children(lines)
        .maybe(none)
        .maybe(more)
}

/// What the rows of a transcript are drawn with.
struct Look<'a> {
    t: &'a Theme,
    w: &'a Rc<Words>,
    /// The user opened it, or closed one that starts open.
    turned: bool,
    approve: bool,
    /// The small pictures, by their attachment.
    small: &'a HashMap<String, Option<Image>>,
}

impl Look<'_> {
    fn line(&self, line: &Line) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        match line {
            Line::Item(read) => self.item(read),
            Line::Quiet { id, calls } => self.quiet(id, calls),
            Line::Queued(words) => said(t, words, &[], Vec::new(), Some(w.t("code.codeWorkspace.addedBeforeTheNext"))),
            Line::Working(doing) => row()
                .role(Role::Status)
                .child(text(doing.clone()).color(t.muted).truncate().pulse(1.6, 0.0)),
        }
    }

    fn item(&self, read: &Read) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        match &*read.item {
            Said::User(u) if u.auto.is_some() => note(t, u.text.lines().next().unwrap_or_default()),
            Said::User(u) => {
                let words = u.command.as_ref().unwrap_or(&u.text);
                let names: Vec<&str> = pictures(&u.attachments).collect();
                let small = |a: &Attachment| self.small.get(&a.id).and_then(Option::as_ref);
                let chips = u.attachments.iter().map(|a| chip(t, w, a, small(a), false)).collect();
                said(t, words, &names, chips, None)
            }
            Said::Assistant(a) => {
                let thought = a.reasoning.as_ref().filter(|r| !r.trim().is_empty()).map(|r| {
                    let inside = self.turned.then(|| {
                        text(r.trim().to_owned())
                            .color(t.muted)
                            .font_size(13.5)
                            .line_height(1.5)
                            .selectable(true)
                    });
                    self.fold(&a.id, None, w.t("code.codeWorkspace.thinking"), None, inside)
                });
                col().align(Align::Stretch).gap(8.0).maybe(thought).child(blocks(t, &read.blocks))
            }
            Said::Tool(tool) => self.tool(tool, read),
            Said::Plan(p) => {
                let mut card = col()
                    .align(Align::Stretch)
                    .gap(12.0)
                    .p(18.0)
                    .radius(18.0)
                    .border(1.0, t.border)
                    .child(
                        text(w.t("code.codeWorkspace.plan"))
                            .font_size(12.5)
                            .weight(500.0)
                            .color(t.muted)
                            .role(Role::Heading),
                    )
                    .child(blocks(t, &read.blocks));
                if self.approve {
                    let approve = style::main_button(t, w.t("code.codeWorkspace.approveAndStart"), Msg::ApprovePlan).key("approve");
                    card = card.child(
                        row()
                            .wrap()
                            .gap(10.0)
                            .child(approve)
                            .child(text(w.t("code.codeWorkspace.orReplyBelowTo")).color(t.muted)),
                    );
                } else if p.status == PlanStatus::Approved {
                    card = card.child(text(w.t("code.codeWorkspace.approved")).color(t.muted));
                }
                card
            }
            Said::Compaction(c) => note(
                t,
                &if c.status == "running" {
                    w.t("code.codeWorkspace.summarizingEarlierWorkTo")
                } else {
                    w.say(
                        "code.codeWorkspace.earlierWorkSummarizedTo",
                        &[("steps", usize::try_from(c.steps).unwrap_or(0).into())],
                    )
                },
            ),
            Said::Error(e) => row()
                .align(Align::Start)
                .px(14.0)
                .py(10.0)
                .radius(12.0)
                .border(1.0, t.danger.with_alpha(0.4))
                .role(Role::Alert)
                .child(text(e.text.clone()).color(t.danger).selectable(true).grow()),
            Said::Checkpoint(_) | Said::Other(_) => row(),
        }
    }

    /// A quiet line that opens to more.
    fn fold(&self, id: &str, what: Option<Pic>, words: String, end: Option<El<Msg>>, inside: Option<El<Msg>>) -> El<Msg> {
        let t = self.t;
        let line = row()
            .key(format!("fold-{id}"))
            .gap(8.0)
            .min_h(28.0)
            .target()
            .role(Role::Button)
            .label(words.clone())
            .checked(self.turned)
            .color(t.muted)
            .on_press(Msg::Toggle(id.to_owned()))
            .maybe(what.map(|p| pic(p, 15.0)))
            .child(text(words).truncate())
            .maybe(end)
            .child(pic(if self.turned { Pic::Down } else { Pic::Next }, 12.0));
        let inside = inside.map(|i| {
            row()
                .align(Align::Stretch)
                .gap(14.0)
                .px(7.0)
                .child(row().fixed().w(1.0).fill(t.border))
                .child(i.grow())
        });
        col().align(Align::Stretch).gap(6.0).child(row().child(line)).maybe(inside)
    }

    fn quiet(&self, id: &str, calls: &[Read]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let items: Vec<_> = calls.iter().map(|r| r.item.clone()).collect();
        let tools: Vec<&ToolItem> = calls
            .iter()
            .filter_map(|r| if let Said::Tool(tool) = &*r.item { Some(&**tool) } else { None })
            .collect();
        let how = quiet_run(&items);
        let words = match (how.running, &tools[..]) {
            (Some(tool), _) => call(w, tool),
            (None, [only]) => about(w, only).0,
            (None, _) => w.say("code.toolCard.stepCount", &[("count", calls.len().into())]),
        };
        let failed = (how.failed > 0).then(|| {
            text(w.say("code.codeWorkspace.failed", &[("failed", how.failed.into())]))
                .color(t.danger)
                .fixed()
        });
        let inside = self.turned.then(|| {
            col().align(Align::Stretch).gap(10.0).children(tools.iter().map(|tool| {
                let (what, exact) = about(w, tool);
                let what = text(what).font_size(if exact { 12.5 } else { 13.5 }).truncate();
                let line = row()
                    .gap(8.0)
                    .color(t.muted)
                    .child(pic(kind(tool), 14.0))
                    .child(if exact { what.mono() } else { what })
                    .label(call(w, tool));
                col().align(Align::Stretch).gap(6.0).child(line).maybe(output(t, tool))
            }))
        });
        let what = match &tools[..] {
            [only] => kind(only),
            _ if tools.iter().any(|t| matches!(kind(t), Pic::Terminal)) => Pic::Terminal,
            _ => Pic::Search,
        };
        self.fold(id, Some(what), words, failed, inside)
    }

    /// A change to a file, or anything else worth a card. Changes start open.
    fn tool(&self, tool: &ToolItem, read: &Read) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let (green, red) = change(t);
        let edits = !read.diffs.is_empty();
        let open = self.turned != edits;
        let state = match tool.status {
            ToolStatus::Waiting => Some(("code.toolCard.status.waiting", style::waiting(t))),
            ToolStatus::Running => Some(("code.toolCard.status.running", t.muted)),
            ToolStatus::Error => Some(("code.toolCard.status.failed", t.danger)),
            ToolStatus::Denied => Some(("code.toolCard.status.declined", t.muted)),
            ToolStatus::Stopped => Some(("code.toolCard.status.stopped", t.muted)),
            ToolStatus::Done | ToolStatus::Other(_) => None,
        };
        let sum = |f: fn(&Diff) -> usize| read.diffs.iter().map(|d| f(&d.1)).sum::<usize>();
        let (added, removed) = (sum(|d| d.added), sum(|d| d.removed));
        let (what, exact) = about(w, tool);
        let what = text(what).font_size(if exact { 13.0 } else { 14.0 }).truncate().grow();
        let line = row()
            .key(format!("fold-{}", tool.id))
            .gap(10.0)
            .min_h(40.0)
            .px(14.0)
            .target()
            .role(Role::Button)
            .label(call(w, tool))
            .checked(open)
            .hover_fill(t.surface)
            .on_press(Msg::Toggle(tool.id.clone()))
            .child(pic(kind(tool), 15.0).color(t.muted))
            .child(if exact { what.mono() } else { what })
            .when(edits, |r| {
                r.child(text(format!("+{added}")).mono().font_size(12.0).color(green).fixed())
                    .child(text(format!("-{removed}")).mono().font_size(12.0).color(red).fixed())
            })
            .maybe(state.map(|(words, ink)| text(w.t(words)).font_size(12.5).color(ink).fixed()))
            .child(pic(if open { Pic::Down } else { Pic::Next }, 13.0).color(t.muted));
        let files = read.diffs.iter().map(|(path, d)| {
            // One file is named above already.
            let name = (read.diffs.len() > 1).then(|| text(path.clone()).mono().font_size(12.0).color(t.muted).px(14.0).py(8.0));
            col().align(Align::Stretch).maybe(name).child(changes(t, w, d))
        });
        let steps = tool.sub.iter().filter_map(|s| match &**s {
            Said::Tool(step) => Some(text(call(w, step)).font_size(13.5).color(t.muted).px(14.0).py(3.0)),
            _ => None,
        });
        col()
            .align(Align::Stretch)
            .radius(12.0)
            .border(1.0, t.border)
            .clip()
            .child(line)
            .when(open, |c| {
                c.child(ui::divider(t))
                    .children(steps)
                    .children(files)
                    .maybe(if edits { None } else { output(t, tool) })
            })
    }
}

fn kind(tool: &ToolItem) -> Pic {
    match tool.name.as_str() {
        "run_command" | "start_background" | "run_terminal" | "read_output" | "read_background" | "read_terminal" => Pic::Terminal,
        "edit_file" | "multi_edit" | "write_file" | "apply_patch" => Pic::Edit,
        "read_file" | "read_files" | "outline" | "delete_file" | "move_file" | "show_artifact" => Pic::File,
        "list_dir" => Pic::Folder,
        "grep" | "glob" | "search_sessions" => Pic::Search,
        "web_search" | "fetch_url" => Pic::Globe,
        _ => Pic::Dots,
    }
}

fn output(t: &Theme, tool: &ToolItem) -> Option<El<Msg>> {
    let script = tool.args.get("command").and_then(Value::as_str).filter(|c| c.contains('\n'));
    let all = [script, Some(tool.output.as_str())]
        .into_iter()
        .flatten()
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    (!all.is_empty()).then(|| code(t, &all))
}

/// A message of the user's, with the pictures it names marked, and its files above it.
fn said(t: &Theme, words: &str, names: &[&str], files: Vec<El<Msg>>, under: Option<String>) -> El<Msg> {
    let spans = mentions::parts(words, names).into_iter().map(|(piece, is_name)| {
        let span = Span::new(piece);
        if is_name { span.behind(t.accent.with_alpha(0.15)) } else { span }
    });
    let bubble = (!words.is_empty()).then(|| {
        col()
            .max_w(COLUMN * 0.85)
            .px(16.0)
            .py(9.0)
            .radius(21.0)
            .fill(t.surface)
            .child(rich(spans.collect()).font_size(SIZE).line_height(1.55).selectable(true))
    });
    let files = (!files.is_empty()).then(|| {
        row()
            .wrap()
            .align(Align::Stretch)
            .justify(Justify::End)
            .gap(8.0)
            .max_w(COLUMN * 0.85)
            .children(files)
    });
    col()
        .align(Align::End)
        .gap(4.0)
        .maybe(files)
        .maybe(bubble)
        .maybe(under.map(|u| text(u).font_size(12.0).color(t.muted)))
}

fn note(t: &Theme, words: &str) -> El<Msg> {
    text(words.to_owned()).font_size(13.5).color(t.muted)
}
