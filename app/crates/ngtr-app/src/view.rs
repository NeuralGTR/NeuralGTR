//! What the window looks like.

use everglass::prelude::*;
use ngtr_client::State;
use ngtr_protocol::{Mode, Project, Session};
use ngtr_session::{TabsEvent, display_path};

use crate::attach::pictures;
use crate::desk::{Desk, Msg};
use crate::markdown::{COLUMN, SIZE};
use crate::sidebar::{Do, WIDTH, missing};
use crate::style::{self, Pic, ROUND, hover, pic};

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

    fn foot(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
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
                .gap(8.0)
                .maybe(self.redo_line(t))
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

impl Desk {
    /// Above the message field after a rewind: **Redo** puts back what it took.
    fn redo_line(&self, t: &Theme) -> Option<El<Msg>> {
        let count = usize::try_from(self.session()?.redo?).ok().filter(|n| *n > 0)?;
        let name = self.words.t("code.rewindMenu.redo");
        let redo = row()
            .fixed()
            .gap(4.0)
            .min_h(32.0)
            .px(12.0)
            .radius(16.0)
            .target()
            .hover_fill(hover(t))
            .role(Role::Button)
            .label(name.clone())
            .disabled(self.running())
            .on_press(Msg::Redo)
            .child(pic(Pic::Redo, 13.0))
            .child(text(name).font_size(14.0).weight(500.0));
        let said = self.words.say("code.rewindMenu.redoLine", &[("count", count.into())]);
        Some(
            row()
                .gap(12.0)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, t.border)
                .child(text(said).font_size(14.0).line_height(10.0 / 7.0).color(t.muted).grow())
                .child(redo),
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
