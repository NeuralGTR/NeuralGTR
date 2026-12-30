//! What the window looks like.

use everglass::prelude::*;
use ngtr_client::State;
use ngtr_protocol::{Project, Session, SignInDialog};
use ngtr_session::{TabsEvent, display_path};

use crate::chats_settings::Typed;
use crate::desk::{Asked, Desk, Msg, Panel, Unlocking};
use crate::foot::MODES;
use crate::sidebar::{Do, WIDTH, missing};
use crate::style::{self, Pic, ROUND, hover, pic};

impl Desk {
    pub(crate) fn window(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        self.reading.scale.set(env.text_scale);
        let phone = env.class() == SizeClass::Compact;
        // Beside the session where there is room for both, over it where there isn't.
        let docked = env.size.width >= 1024.0;
        self.phone.set(phone);
        self.painted.set(Some(*t));
        self.wide.set(Some(docked));
        if self.chats.shown() {
            return self
                .whole(
                    env,
                    self.chats_page(env),
                    [self.side_host(env, None), self.screen_dialog(env), self.donate_dialog(env)],
                )
                .maybe(self.server_form(env));
        }
        if self.arrives() {
            return self.whole(env, self.arriving(env), [self.screen_dialog(env)]);
        }
        let (wide, narrow) = (self.panel_beside(env), env.size.width < 768.0);
        let peek = self.peek_panel(env, !phone && self.beside, wide).or_else(|| self.canvas_panel(env));
        let talks = narrow || peek.is_none() || wide.is_some();
        let beside = docked && self.side_fits(env);
        let page = row()
            .w_full()
            .h_full()
            .align(Align::Stretch)
            .when(!phone && self.beside, |r| r.child(self.sidebar(env, false)))
            .maybe(talks.then(|| self.main(env, phone, beside)));
        let (page, peek) = if narrow { (page, peek) } else { (page.maybe(peek), None) };
        let side = if docked { (talks && beside).then_some(true) } else { Some(false) };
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
        let over = [self.side_host(env, side), drawer, peek];
        let dialogs = [
            self.automations_dialog(env),
            self.link_dialog(env),
            self.screen_dialog(env),
            self.donate_dialog(env),
        ];
        let dialogs: Vec<_> = dialogs.into_iter().flatten().chain(self.chats_over(env)).collect();
        let last = [
            self.folders_dialog(env),
            self.elsewhere_dialog(env),
            self.cloud_dialog(env),
            self.server_form(env),
        ];
        let last: Vec<_> = last.into_iter().flatten().collect();
        let some = !dialogs.is_empty() || !last.is_empty();
        let all = self.whole(env, page, over.into_iter().chain(dialogs.into_iter().map(Some)));
        self.covered.set(some || self.covered.get());
        all.children(last)
    }

    /// The host hasn't said its chats yet, so the window can't show them, and Code isn't what the user goes to.
    pub(crate) fn arrives(&self) -> bool {
        self.chats.state.is_none() && !self.chats.code && !self.chats.none
    }

    /// The chats' page before there are any: its sidebar and its room, and nothing to press that can't work yet.
    fn arriving(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        let lost = matches!(self.state, State::Lost { .. } | State::Failed { .. });
        let starting = self.words.t("code.toolCard.starting");
        let said = if self.unlocking == Unlocking::Waits {
            col()
                .gap(8.0)
                .max_w(416.0)
                .child(heading(self.words.t("desktop.start.keychain")).text_center())
                .child(
                    text(self.words.t("desktop.start.keychainWhy"))
                        .font_size(14.0)
                        .line_height(20.0 / 14.0)
                        .color(t.muted)
                        .text_center(),
                )
        } else {
            row()
                .gap(10.0)
                .child(ui::spinner(t, starting.clone()))
                .child(text(starting).font_size(14.0).color(t.muted))
        };
        let side = (env.size.width >= 768.0 && self.beside).then(|| {
            row()
                .fixed()
                .w(280.0)
                .align(Align::Stretch)
                .child(col().grow().align(Align::Stretch).fill(style::sidebar(t)).child(top(env, 64.0)))
                .child(row().fixed().w(1.0).fill(t.border))
        });
        let main = col()
            .grow()
            .align(Align::Stretch)
            .child(row().fixed().h(64.0).moves_window())
            .maybe(self.trouble(t).filter(|_| lost))
            .child(
                col()
                    .grow()
                    .center()
                    .px(24.0)
                    .pb(64.0)
                    .maybe((!lost).then(|| said.role(Role::Status))),
            );
        row().w_full().h_full().align(Align::Stretch).maybe(side).child(main)
    }

    /// The page with what lies over it, whichever page it is. The offer to bring the Electron app's data over may come before
    /// the chats do: it is drawn here for all, or a press on its button would be on one that is gone.
    fn whole(&self, env: &Env, page: El<Msg>, over: impl IntoIterator<Item = Option<El<Msg>>>) -> El<Msg> {
        let t = &env.theme;
        let size = (env.size.width, env.size.height);
        let handover = if self.beside_main {
            None
        } else {
            self.chats.handover_dialog(t, &self.words, size)
        };
        let news = if self.beside_main { None } else { self.news_dialog(t, size) };
        let asked = self.asked.front().map(|_| self.dialog(t));
        let dialogs = [news, handover, self.large_frame(t), self.sure_dialog(t), asked];
        self.covered.set(dialogs.iter().any(Option::is_some));
        stack()
            .w_full()
            .h_full()
            .fill(t.background)
            .child(page)
            .children(over.into_iter().flatten())
            .children(dialogs.into_iter().flatten())
            .maybe(self.said.as_ref().map(|s| ui::toast(t, s.clone())))
    }

    /// A question of the host's, as the system's own dialog would show it. Enter presses nothing by itself: a key typed
    /// for the composer a moment too late must not allow a command.
    fn dialog(&self, t: &Theme) -> El<Msg> {
        let (id, m, ticked) = match self.asked.front() {
            Some((id, Asked::Message(m), ticked)) => (id, m, ticked),
            Some((id, Asked::SignIn(s, name, password), _)) => return sign_in(t, *id, s, name, password),
            None => return row(),
        };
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

    fn main(&self, env: &Env, phone: bool, docked: bool) -> El<Msg> {
        let t = &env.theme;
        let page = col().key("main").grow().h_full().align(Align::Stretch);
        let Some(session) = self.session() else {
            return page.child(self.bare(env, phone)).maybe(self.trouble(t)).child(self.welcome(t));
        };
        let empty = self.talk.rows.is_empty();
        let project = self.shown_project(session);
        let talk = col()
            .key("session")
            .grow()
            .align(Align::Stretch)
            .child(self.head(env, session, phone))
            .maybe(self.trouble(t))
            .child(if empty {
                self.first(t, session, project, phone)
            } else {
                self.transcript(env)
            })
            .child(self.foot(env, phone))
            .on_drop(Msg::Handed)
            .on_files_over(Msg::Held);
        // The panel's room. The panel itself lies over it (`side_host`).
        let side = (docked && self.panel).then(|| row().fixed().w(self.side_wide(env)));
        page.child(self.strip(env, phone))
            .child(row().grow().align(Align::Stretch).child(talk).maybe(side))
    }

    /// The panel at the right with the pages of the built-in browser in it: beside the session (`Some(true)`), over it, or not
    /// in sight. It has the same place in the window's tree wherever it is drawn, also when it is closed and while chats are
    /// shown, since a page is gone as soon as its element is another one.
    fn side_host(&self, env: &Env, beside: Option<bool>) -> Option<El<Msg>> {
        let t = &env.theme;
        let side = beside.and_then(|beside| self.side(env, beside));
        let pages = self.page_views();
        if side.is_none() && pages.is_none() {
            return None;
        }
        let shown = side.is_some();
        let edge = row().fixed().w(1.0).fill(t.border);
        let inside = col()
            .key("panel-inside")
            .grow()
            .align(Align::Stretch)
            .children(side.into_iter().flatten())
            .maybe(pages);
        let panel = row().key("panel").fixed().align(Align::Stretch).child(edge).child(inside);
        let host = row().key("side-host").align(Align::Stretch);
        Some(match beside.filter(|_| shown) {
            None => host
                .absolute(Some(0.0), Some(0.0), None, None)
                .size(0.0, 0.0)
                .child(panel.size(0.0, 0.0)),
            Some(beside) => {
                let panel = panel
                    .fill(t.background)
                    .role(Role::Complementary)
                    .label(self.words.t("code.inspector.inspector"));
                if beside {
                    let end = Some(self.panel_beside(env).unwrap_or(0.0));
                    let (right, left) = if env.right_to_left { (None, end) } else { (end, None) };
                    host.absolute(Some(crate::tabs::STRIP), right, Some(0.0), left)
                        .child(panel.w(self.side_wide(env)))
                } else {
                    host.layer()
                        .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                        .justify(Justify::End)
                        .fill(everglass::Color::BLACK.with_alpha(0.4))
                        .child(
                            panel
                                .w((env.size.width as f32).min(OVER))
                                .motion(Spring::smooth())
                                .enter(Enter::from(f64::from(OVER), 0.0))
                                .on_dismiss(Msg::Panel(false)),
                        )
                }
            }
        })
    }

    /// What is in the panel (`inspector.tsx`), with the tabs this window has so far.
    fn side(&self, env: &Env, beside: bool) -> Option<Vec<El<Msg>>> {
        let t = &env.theme;
        self.session().filter(|_| self.panel)?;
        let inside = match self.tab {
            Panel::Overview => self.overview(t),
            Panel::Files => self.files_pane(env),
            Panel::Changes => Some(self.changes_pane(env)),
            Panel::Terminal => self.terminal(t),
            Panel::Browser => Some(self.browser_pane(env)),
            Panel::Skills => Some(self.skills_pane(env)),
        };
        let w = &self.words;
        let tabs = [
            (Panel::Overview, "overview", Pic::Info),
            (Panel::Files, "files", Pic::Folder),
            (Panel::Changes, "changes", Pic::Branch),
            (Panel::Terminal, "terminal", Pic::Terminal),
            (Panel::Browser, "browser", Pic::Globe),
            (Panel::Skills, "skills", Pic::Sparkle),
        ];
        let there = |tab: &(Panel, &str, Pic)| !self.away() || !crate::elsewhere::only_here(tab.0);
        let tabs = tabs.into_iter().filter(there).map(|(tab, id, icon)| {
            let name = w.say("code.inspector.tabs", &[("tab", id.into())]);
            let on = self.tab == tab;
            row()
                .key(format!("side-{id}"))
                .center()
                .gap(6.0)
                .h(36.0)
                .min_w(36.0)
                .radius(ROUND)
                .role(Role::Tab)
                .checked(on)
                .label(name.clone())
                .tooltip(name.clone())
                .target()
                .on_press(Msg::Tabbed(tab))
                .when(on, |r| r.px(12.0).fill(hover(t)))
                .when(!on, |r| r.fixed().color(t.muted).hover_color(t.text).hover_fill(hover(t)))
                .child(pic(icon, 16.0))
                .maybe(on.then(|| text(name).font_size(14.0).line_height(10.0 / 7.0).weight(500.0).truncate()))
        });
        let name = w.t("code.inspector.inspector");
        let tabs = row().grow().gap(2.0).role(Role::TabList).label(name).children(tabs);
        let close = round(t, Pic::Close, 17.0, w.t("code.inspector.closeInspector"), Msg::Panel(false))
            .key("close-panel")
            .size(36.0, 36.0);
        let head = row()
            .fixed()
            .h(TOP)
            .ps(16.0)
            .pe(12.0)
            .gap(4.0)
            .moves_window()
            .child(tabs)
            .child(close);
        let line = above(env).or_else(|| above_start(env, OVER)).filter(|_| !beside);
        Some(line.into_iter().chain([head, ui::divider(t)]).chain(inside).collect())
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
        // Beside a preview or the canvas there can be as little room as on a phone.
        let tight = self.column(env) < 400.0;
        let pill = |words: String| {
            let words = text(words).font_size(12.0).line_height(4.0 / 3.0).color(t.muted).truncate();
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
        let project = self.shown_project(session);
        let branch = project
            .filter(|p| p.extra.contains_key("worktreeOf"))
            .map(|p| self.branch_menu(env, p));
        let gone = (session.work_project_id.is_some() && self.project_of(session).is_none()).then(|| {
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
                        .line_height(4.0 / 3.0)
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
            let folder = row()
                .key("reveal")
                .min_w(0.0)
                .gap(4.0)
                .color(t.muted)
                .when(!self.away(), |r| {
                    r.role(Role::Button)
                        .label(format!("{}: {path}", say("showInFinder")))
                        .tooltip(say("showInFinder"))
                        .on_press(Msg::Project(p.id.clone(), Do::Reveal))
                        .allow(everglass::Rule::SmallTarget, "a line of text, also in the project's menu")
                })
                .child(pic(Pic::Folder, 12.0))
                .child(text(path).mono().font_size(12.0).line_height(16.0 / 12.0).truncate().min_w(0.0))
                .when(!phone && !tight, |r| {
                    r.child(
                        text(say(how).trim_start().to_owned())
                            .font_size(12.0)
                            .line_height(16.0 / 12.0)
                            .fixed(),
                    )
                });
            row().min_w(0.0).child(folder)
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
                .tooltip(say("inspector"))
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
                    .child(text(words).font_size(14.0).line_height(10.0 / 7.0).grow())
                    .maybe((!self.away()).then_some(find));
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
                    .child(col().min_w(0.0).grow().align(Align::Stretch).child(line).maybe(root))
                    .maybe(self.running_models(env, 56.0 + self.panel_beside(env).unwrap_or(0.0), tight))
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
            let reopen = (!self.tabs.closed.is_empty() && !self.away()).then(|| {
                let keys = self.keys_of("reopenTab", "primary+shift+t");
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
                    // Working on another computer: only its own way to open a folder there.
                    .maybe((!self.away()).then(|| {
                        tall(style::main_button(t, say("startWithoutAFolder"), Msg::Scratch)).tooltip(say("startWithoutAFolderHint"))
                    }))
                    .maybe((!self.away()).then(|| {
                        tall(style::button(t, say("openFolder"), Msg::OpenFolder))
                            .key("open-folder")
                            .tooltip(say("openFoldersHint"))
                    }))
                    .child(tall(self.away_button(t))),
            )
    }

    /// A session without messages: where it works and with what.
    fn first(&self, t: &Theme, session: &Session, project: Option<&Project>, phone: bool) -> El<Msg> {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let mode = MODES.iter().find(|m| m.0 == session.mode).map(|m| w.t(m.1)).unwrap_or_default();
        let model = self.model().map_or_else(|| say("summary.pickModel"), |m| m.title.clone());
        let commands = match project.map(|p| (self.sandboxed(p), p.network)) {
            Some((true, true)) => "summary.sandboxNetwork",
            Some((true, false)) => "summary.sandboxNoNetwork",
            _ => "summary.noSandbox",
        };
        let facts = [
            ("summary.model", model),
            ("summary.permissions", mode),
            ("summary.commands", say(commands)),
        ];
        let facts = facts.map(|(what, value)| {
            col()
                .align(Align::Stretch)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, t.border)
                .tooltip(value.clone())
                .child(small(say(what)).color(t.muted).truncate())
                .child(line(value).truncate())
        });
        let scratch = project.is_some_and(|p| p.extra.get("scratch").is_some_and(|s| s == true));
        let (title, what) = if scratch {
            (say("whatShouldWeBuild"), "aScriptASmall")
        } else {
            let name = project.map(|p| p.name.clone()).unwrap_or_default();
            let title = w.say("code.codeWorkspace.whatShouldWeWork", &[("name", (&name).into())]);
            (title, "fixABugAdd")
        };
        let folder = project.map(|p| {
            let path = display_path(&p.root);
            row()
                .key("first-folder")
                .min_w(0.0)
                .gap(8.0)
                .px(13.0)
                .min_h(36.0)
                .radius(18.0)
                .border(1.0, t.border)
                .when(!self.away(), |r| {
                    r.hover_fill(hover(t))
                        .target()
                        .role(Role::Button)
                        .label(format!("{}: {path}", say("showInFinder")))
                        .tooltip(say("showInFinder"))
                        .on_press(Msg::Project(p.id.clone(), Do::Reveal))
                })
                .child(pic(Pic::Folder, 15.0).color(t.muted))
                .child(text(path).mono().font_size(13.0).line_height(1.5).truncate().min_w(0.0))
        });
        let facts = grid(if phone { 1 } else { 3 })
            .align(Align::Stretch)
            .grow()
            .max_w(576.0)
            .gap(8.0)
            .children(facts);
        let centred = |el: El<Msg>, above: f32| row().w_full().justify(Justify::Center).margin(above, 0.0, 0.0, 0.0).child(el);
        let page = col()
            .fixed()
            .center()
            .grow()
            .max_w(768.0)
            .px(if phone { 16.0 } else { 24.0 })
            .py(72.0)
            .child(heading(title))
            .child(line(say(what)).color(t.muted).text_center().margin(8.0, 0.0, 0.0, 0.0))
            .maybe(folder.map(|f| centred(f, 12.0)))
            .child(centred(facts, 32.0))
            .child(
                small(say("attachFilesOrImages"))
                    .color(t.muted)
                    .text_center()
                    .margin(16.0, 0.0, 0.0, 0.0),
            );
        col()
            .grow()
            .align(Align::Stretch)
            .scroll()
            .child(row().fixed().justify(Justify::Center).child(page))
    }
}

/// `text-xs` and `text-sm`.
fn small(words: String) -> El<Msg> {
    text(words).font_size(12.0).line_height(4.0 / 3.0)
}
fn line(words: String) -> El<Msg> {
    text(words).font_size(14.0).line_height(20.0 / 14.0)
}

/// How tall the top edge is, as tall as a title bar with the window's buttons in it.
const TOP: f32 = 51.0;
/// How wide the panel is over a session, at most.
const OVER: f32 = 448.0;

/// The buttons of a page with nothing else on it.
fn tall(button: El<Msg>) -> El<Msg> {
    button.min_h(44.0).px(20.0).font_size(14.0).line_height(10.0 / 7.0).weight(500.0)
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

/// Room at the window's end for its buttons, where they are drawn over the app: on Windows and Linux.
pub(crate) fn corner(env: &Env) -> Option<El<Msg>> {
    let room = env.title_end.width as f32;
    (room > 0.0).then(|| row().fixed().w(room))
}

/// A line of their own for them, above a top edge that has no such room.
pub(crate) fn above(env: &Env) -> Option<El<Msg>> {
    let room = env.title_end.height as f32;
    (room > 0.0).then(|| row().fixed().h(room).moves_window())
}

/// The same on a Mac, above a panel this wide at the window's end, where the window is so narrow that it reaches under them.
fn above_start(env: &Env, wide: f32) -> Option<El<Msg>> {
    let room = env.title_room;
    let reaches = room.width > 0.0 && env.size.width - f64::from(wide) < room.width;
    reaches.then(|| row().fixed().h(room.height as f32).moves_window())
}

/// The same above a sidebar at the window's start, where the window is so narrow that they reach over it.
pub(crate) fn above_side(env: &Env) -> Option<El<Msg>> {
    let free = env.size.width - env.title_end.width;
    above(env).filter(|_| free < f64::from(crate::sidebar::WIDTH))
}

fn heading(words: String) -> El<Msg> {
    text(words)
        .font_size(24.0)
        .letter_spacing(style::tight(24.0))
        .weight(600.0)
        .line_height(4.0 / 3.0)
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
        .hover_color(t.text)
        .hover_fill(hover(t))
        .target()
        .role(Role::Button)
        .label(name.clone())
        .tooltip(name)
        .on_press(press)
        .child(pic(p, size))
}

/// A website that wants a name and a password. Only what is typed here answers it.
fn sign_in(t: &Theme, id: u64, s: &SignInDialog, name: &Typed, password: &Typed) -> El<Msg> {
    let field = |label: &str, typed: &Typed, secret: bool| {
        input(&typed.0)
            .label(label.to_owned())
            .placeholder(label.to_owned())
            .placeholder_color(t.text.with_alpha(0.5))
            .key(if secret { "sign-in-password" } else { "sign-in-name" })
            .font_size(14.0)
            .min_h(44.0)
            .px(12.0)
            .py(11.0)
            .radius(12.0)
            .border(1.0, t.border)
            .focus_border(t.accent)
            .fill(t.background)
            .target()
            .on_input(move |typed| Msg::Login(id, secret, Typed(typed)))
    };
    let inside = col()
        .align(Align::Stretch)
        .gap(14.0)
        .child(text(s.detail.clone()).font_size(14.0).line_height(1.5))
        .child(field(&s.name, name, false))
        .child(field(&s.password, password, true).secret().on_submit(Msg::Press(Some(0))))
        .child(
            row()
                .wrap()
                .justify(Justify::End)
                .gap(8.0)
                .child(style::button(t, s.cancel.clone(), Msg::Press(None)))
                .child(style::main_button(t, s.give.clone(), Msg::Press(Some(0)))),
        );
    ui::dialog(t, s.message.clone(), Msg::Press(None), inside).key(format!("asked-{id}"))
}
