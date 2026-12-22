//! What the window looks like.

use std::rc::Rc;

use everglass::prelude::*;
use ngtr_client::State;
use ngtr_protocol::{Approval, Item as Said, Mode, PlanStatus, Project, ToolItem, ToolStatus};
use ngtr_session::{ListedSession, quiet_run, session_list};
use ngtr_text::diff::{CONTEXT, Diff, LineKind, diff};
use serde_json::Value;

use crate::desk::{Desk, Msg};
use crate::markdown::{COLUMN, blocks, change};
use crate::talk::{Line, Read, call, doing, names};
use crate::words::Words;

/// The most lines of a diff or an output that are drawn; the rest is named, never dropped without a word.
const MOST: usize = 400;

impl Desk {
    pub(crate) fn window(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        let phone = env.class() == SizeClass::Compact;
        let page = row()
            .w_full()
            .h_full()
            .align(Align::Stretch)
            .when(!phone, |r| r.child(self.sidebar(env)))
            .child(self.main(env, phone));
        let drawer = (phone && self.drawer).then(|| {
            row()
                .key("drawer")
                .layer()
                .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
                .align(Align::Stretch)
                .fill(everglass::Color::BLACK.with_alpha(0.4))
                .child(
                    self.sidebar(env)
                        .motion(Spring::smooth())
                        .enter(Enter::from(-280.0, 0.0))
                        .on_dismiss(Msg::Drawer(false)),
                )
        });
        stack()
            .w_full()
            .h_full()
            .fill(t.background)
            .child(page)
            .maybe(drawer)
            .maybe(self.asked.front().map(|_| self.dialog(t)))
            .maybe(self.said.as_ref().map(|s| ui::toast(t, s.clone())))
    }

    /// A question of the host's, as the system's own dialog would show it. Enter presses nothing by itself: a key typed
    /// for the composer a moment too late must not allow a command.
    fn dialog(&self, t: &Theme) -> El<Msg> {
        let Some((id, m, ticked)) = self.asked.front() else { return row() };
        let buttons = m.buttons.iter().enumerate().map(|(i, name)| {
            if i == m.default && Some(i) != m.cancel {
                ui::primary(t, name.clone(), Msg::Press(Some(i)))
            } else {
                ui::button(t, name.clone(), Msg::Press(Some(i)))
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

    fn sidebar(&self, env: &Env) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let wanted = self.search.trim().to_lowercase();
        let mut list = col()
            .key("sessions")
            .role(Role::List)
            .label(w.t("code.sessionTabs.label"))
            .align(Align::Stretch)
            .grow()
            .scroll()
            .gap(2.0)
            .px(8.0)
            .py(4.0);
        let mut any = false;
        for p in self.projects.iter().filter(|p| !p.extra.contains_key("worktreeOf")) {
            let sessions: Vec<ListedSession> = session_list(&self.view, Some(&p.id), false)
                .into_iter()
                .filter(|s| wanted.is_empty() || s.session.title.to_lowercase().contains(&wanted))
                .collect();
            if !wanted.is_empty() && sessions.is_empty() && !p.name.to_lowercase().contains(&wanted) {
                continue;
            }
            any = true;
            let name = text(p.name.clone())
                .font_size(13.0)
                .weight(600.0)
                .color(t.muted)
                .truncate()
                .grow()
                .role(Role::Heading);
            let new = ui::icon_button(
                t,
                Glyph::Plus.icon(),
                w.say("code.codeWorkspace.newSessionIn", &[("name", (&p.name).into())]),
                Msg::New(p.id.clone()),
            );
            list = list.child(row().key(format!("p-{}", p.id)).fixed().px(8.0).min_h(40.0).child(name).child(new));
            list = list.children(sessions.iter().map(|s| self.listed(t, s)));
        }
        if !any && !wanted.is_empty() {
            list = list.child(text(w.t("code.codeWorkspace.noSessionsMatch")).color(t.muted).px(8.0));
        }
        col()
            .key("sidebar")
            .fixed()
            .w(280.0)
            .align(Align::Stretch)
            .fill(t.surface)
            .child(
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .p(12.0)
                    .child(
                        ui::button(t, w.t("code.codeWorkspace.openFolder"), Msg::OpenFolder)
                            .tooltip(w.t("code.codeWorkspace.openFoldersHint")),
                    )
                    .child(field(t, &self.search, "search", w.t("code.codeWorkspace.searchSessions")).on_input(Msg::Search)),
            )
            .child(list)
    }

    fn listed(&self, t: &Theme, l: &ListedSession) -> El<Msg> {
        let s = &l.session;
        let open = self.open.as_ref() == Some(&s.id);
        let now = (l.running || l.activity.needs_user()).then(|| {
            let words = text(doing(&self.words, &l.activity)).font_size(12.5).truncate();
            if l.activity.needs_user() {
                words.color(t.accent).weight(600.0)
            } else {
                words.color(t.muted)
            }
        });
        let (id, theme) = (s.id.clone(), *t);
        let archive = self.words.t("code.codeWorkspace.archiveOutOfThe");
        row()
            .key(s.id.to_string())
            .fixed()
            .gap(8.0)
            .px(10.0)
            .py(6.0)
            .min_h(36.0)
            .radius(8.0)
            .target()
            .role(Role::ListItem)
            .label(s.title.clone())
            .checked(open)
            .when(l.helper, |r| r.child(row().fixed().w(8.0)))
            .when(open, |r| r.fill(t.raised))
            .hover_fill(t.raised)
            .on_press(Msg::Open(s.id.clone()))
            .context_menu(move || ui::menu(&theme).child(ui::menu_item(&theme, archive.clone(), Msg::Archive(id.clone(), true))))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(1.0)
                    .child(text(self.title(&s.title)).font_size(14.0).truncate())
                    .maybe(now),
            )
            .when(s.unread == Some(true), |r| {
                r.child(row().fixed().size(8.0, 8.0).radius(4.0).fill(t.accent))
            })
    }

    /// The host's word for a session without a name, in the user's language.
    fn title(&self, title: &str) -> String {
        if title == "New session" {
            self.words.t("code.codeWorkspace.newSession")
        } else {
            title.to_owned()
        }
    }

    fn main(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let page = col()
            .key("main")
            .grow()
            .h_full()
            .align(Align::Stretch)
            .child(self.head(env, phone))
            .maybe(self.trouble(t));
        let Some(session) = self.session() else {
            return page.child(self.welcome(t));
        };
        let empty = self.talk.rows.is_empty();
        let project = self.project_of(session);
        page.child(if empty { self.first(t, project) } else { self.transcript(env) })
            .child(self.foot(env, phone))
    }

    fn head(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let w = &self.words;
        let session = self.session();
        let title = session.map_or_else(|| "NeuralGTR Code".to_owned(), |s| self.title(&s.title));
        let under = session
            .and_then(|s| self.project_of(s))
            .map(|p| text(p.name.clone()).font_size(12.5).color(t.muted).truncate());
        let menu = phone.then(|| {
            static BARS: std::sync::OnceLock<Icon> = std::sync::OnceLock::new();
            let bars = BARS.get_or_init(|| Icon::lines("M4 7 H20 M4 12 H20 M4 17 H20", 24.0, 2.0).expect("a path of ours"));
            ui::icon_button(t, bars, w.t("code.codeWorkspace.openSidebar"), Msg::Drawer(true))
        });
        row().fixed().gap(8.0).px(16.0).min_h(56.0).maybe(menu).child(
            col()
                .grow()
                .align(Align::Stretch)
                .child(text(title).font_size(15.0).weight(650.0).truncate().role(Role::Heading))
                .maybe(under),
        )
    }

    /// The connection, when it isn't there.
    fn trouble(&self, t: &Theme) -> Option<El<Msg>> {
        let line = || row().fixed().gap(10.0).w_full().px(16.0).py(8.0).fill(t.surface).role(Role::Status);
        match &self.state {
            State::Live { .. } => None,
            State::Connecting { .. } => Some(
                line()
                    .child(ui::spinner(t, self.words.t("code.toolCard.starting")))
                    .child(text(self.words.t("code.toolCard.starting")).color(t.muted)),
            ),
            State::Lost { error, .. } | State::Failed { error } => {
                Some(line().child(text(error.to_string()).grow().selectable(true)).child(ui::button(
                    t,
                    self.words.t("chat.chatApp.retry"),
                    Msg::Retry,
                )))
            }
            State::Closed => None,
        }
    }

    /// No session is open.
    fn welcome(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        col()
            .grow()
            .center()
            .gap(14.0)
            .p(24.0)
            .child(
                text(w.t("code.codeWorkspace.whatDoYouWant"))
                    .font_size(24.0)
                    .weight(650.0)
                    .text_center()
                    .role(Role::Heading),
            )
            .child(
                text(w.t("code.codeWorkspace.openAFolderYou"))
                    .color(t.muted)
                    .text_center()
                    .max_w(440.0),
            )
            .child(
                row()
                    .wrap()
                    .justify(Justify::Center)
                    .gap(8.0)
                    .child(ui::primary(t, w.t("code.codeWorkspace.openFolder"), Msg::OpenFolder).key("open-folder"))
                    .child(ui::button(t, w.t("code.codeWorkspace.startWithoutAFolder"), Msg::Scratch)),
            )
    }

    /// A session without messages.
    fn first(&self, t: &Theme, project: Option<&Project>) -> El<Msg> {
        let w = &self.words;
        let name = project.map(|p| p.name.clone()).unwrap_or_default();
        col()
            .grow()
            .center()
            .gap(10.0)
            .p(24.0)
            .child(
                text(w.say("code.codeWorkspace.whatShouldWeWork", &[("name", (&name).into())]))
                    .font_size(22.0)
                    .weight(650.0)
                    .text_center()
                    .role(Role::Heading),
            )
            .child(text(w.t("code.codeWorkspace.fixABugAdd")).color(t.muted).text_center().max_w(460.0))
            .maybe(project.map(|p| {
                text(p.root.clone())
                    .mono()
                    .font_size(13.0)
                    .color(t.muted)
                    .text_center()
                    .max_w(460.0)
            }))
    }

    fn transcript(&self, env: &Env) -> El<Msg> {
        let (talk, words, open, theme) = (self.talk.clone(), self.words.clone(), self.unfolded.clone(), env.theme);
        let approve = self.plan_waits();
        let last = talk.rows.len();
        feed(last, 80.0, move |i| {
            let line = &talk.rows[i];
            let look = Look {
                t: &theme,
                w: &words,
                open: open.contains(line.id()),
                approve: approve && i + 1 == last,
            };
            row()
                .key(line.id())
                .fixed()
                .justify(Justify::Center)
                .px(16.0)
                .py(8.0)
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
        let modes = [
            (Mode::Ask, "code.modes.ask"),
            (Mode::AutoEdit, "code.modes.autoEdit"),
            (Mode::FullAuto, "code.modes.fullAuto"),
            (Mode::Plan, "code.modes.plan"),
        ];
        let on = modes.iter().position(|m| m.0 == mode).unwrap_or(modes.len());
        let modes = modes.into_iter().map(|(m, name)| (w.t(name), Msg::Mode(m))).collect();
        let models: Vec<(String, Msg)> = self.models.iter().map(|m| (m.id.clone(), Msg::Model(m.id.clone()))).collect();
        let picked = self.model().and_then(|m| self.models.iter().position(|x| x.id == m.id));
        let model = if models.is_empty() {
            text(w.t("code.codeWorkspace.noModel")).color(t.muted).truncate()
        } else if let Some(on) = picked {
            ui::select(t, w.t("code.codeWorkspace.summary.model"), models, on)
                .key("model")
                .max_w(if phone { 170.0 } else { 260.0 })
        } else {
            // The session's own model isn't offered now: say so, and let another be picked.
            let gone = self.session().and_then(|s| s.model.clone()).unwrap_or_default();
            let gone = w.say("code.codeWorkspace.missing", &[("agent", (&gone).into())]);
            let mut all = models;
            all.push((gone, Msg::Model(String::new())));
            let on = all.len() - 1;
            ui::select(t, w.t("code.codeWorkspace.summary.model"), all, on)
                .key("model")
                .max_w(if phone { 170.0 } else { 260.0 })
        };
        let send = !self.draft().trim().is_empty() && self.state.is_live();
        let go = if self.running() && !send {
            ui::button(t, w.t("code.codeWorkspace.stop"), Msg::Stop).key("stop")
        } else {
            ui::primary(t, w.t("code.codeWorkspace.send"), Msg::Send)
                .key("send")
                .disabled(!send)
        };
        let composer = col()
            .align(Align::Stretch)
            .gap(6.0)
            .p(8.0)
            .radius(16.0)
            .fill(t.raised)
            .border(1.0, t.border)
            .child(
                input(self.draft())
                    .key("message")
                    .multiline()
                    .placeholder(w.t(hint))
                    .label(w.t(hint))
                    .on_input(Msg::Draft)
                    .on_submit(Msg::Send)
                    .min_h(46.0)
                    .max_h(200.0)
                    .px(8.0)
                    .py(10.0)
                    .radius(10.0),
            )
            .child(
                row()
                    .gap(8.0)
                    .wrap()
                    .child(ui::select(t, w.t("code.codeWorkspace.permissions"), modes, on).key("mode"))
                    .child(model)
                    .child(spacer())
                    .child(go),
            );
        row().fixed().justify(Justify::Center).px(12.0).py(12.0).child(
            col()
                .grow()
                .max_w(COLUMN + 24.0)
                .align(Align::Stretch)
                .gap(10.0)
                .maybe(question)
                .child(composer),
        )
    }
}

fn field(t: &Theme, value: &str, key: &str, hint: String) -> El<Msg> {
    input(value)
        .key(key)
        .placeholder(hint.clone())
        .label(hint)
        .min_h(38.0)
        .px(12.0)
        .radius(9.0)
        .fill(t.raised)
        .border(1.0, t.border)
        .target()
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
    let mut card = ui::card(t)
        .key("approval")
        .role(Role::Group)
        .label(w.t("code.activity.waitingOk"))
        .border(1.5, t.accent);
    card = card
        .child(text(w.t(ask)).weight(650.0))
        .child(text(call(w, tool)).color(t.muted).font_size(13.5));
    card.child(col().align(Align::Stretch).max_h(260.0).scroll().child(shown))
        .maybe(tool.notice.as_ref().map(|n| text(n.clone()).color(t.muted).font_size(13.5)))
        .child(
            row()
                .wrap()
                .justify(Justify::End)
                .gap(8.0)
                .child(ui::button(t, w.t("code.toolCard.decline"), Msg::Answer(Approval::Deny)).key("decline"))
                .when(edits && !tool.once_only, |r| {
                    r.child(
                        ui::button(t, w.t("code.toolCard.allowAllEdits"), Msg::Answer(Approval::Always))
                            .tooltip(w.t("code.toolCard.switchThisSessionTo")),
                    )
                })
                .child(
                    ui::primary(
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
        .p(10.0)
        .radius(8.0)
        .fill(t.surface)
        .child(text(shown).mono().font_size(12.5).line_height(1.5).selectable(true))
}

fn changes(t: &Theme, w: &Words, d: &Diff) -> El<Msg> {
    let (green, red) = change(t);
    let all = d.hunks.iter().flat_map(|h| &h.lines);
    let left = all.clone().count().saturating_sub(MOST);
    let lines = all.take(MOST).map(|l| {
        let (sign, ink) = match l.kind {
            LineKind::Added => ("+", Some(green)),
            LineKind::Removed => ("-", Some(red)),
            LineKind::Same => (" ", None),
        };
        let number = l.new.or(l.old).map(|n| n.to_string()).unwrap_or_default();
        let words = text(format!("{sign} {}", l.text)).mono().font_size(12.5).line_height(1.5).grow();
        row()
            .align(Align::Start)
            .gap(10.0)
            .px(10.0)
            .child(
                text(number)
                    .mono()
                    .font_size(12.5)
                    .line_height(1.5)
                    .color(t.muted)
                    .fixed()
                    .min_w(30.0),
            )
            .child(match ink {
                Some(c) => words.color(c),
                None => words,
            })
    });
    let none = d
        .hunks
        .is_empty()
        .then(|| text(w.t("code.diffView.noChanges")).color(t.muted).px(10.0));
    let more = (left > 0).then(|| text(w.t("code.diffView.moreChangesNotShown")).color(t.muted).px(10.0));
    col()
        .align(Align::Stretch)
        .py(8.0)
        .radius(8.0)
        .fill(t.surface)
        .children(lines)
        .maybe(none)
        .maybe(more)
}

/// What the rows of a transcript are drawn with.
struct Look<'a> {
    t: &'a Theme,
    w: &'a Rc<Words>,
    open: bool,
    approve: bool,
}

impl Look<'_> {
    fn line(&self, line: &Line) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        match line {
            Line::Item(read) => self.item(read),
            Line::Quiet { id, calls } => self.quiet(id, calls),
            Line::Queued(words) => said(t, words.clone(), Some(w.t("code.codeWorkspace.addedBeforeTheNext"))),
            Line::Working(doing) => row()
                .gap(10.0)
                .role(Role::Status)
                .child(ui::spinner(t, w.t("code.codeWorkspace.working")))
                .child(text(doing.clone()).color(t.muted).truncate().grow()),
        }
    }

    fn item(&self, read: &Read) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        match &*read.item {
            Said::User(u) if u.auto.is_some() => note(t, u.text.lines().next().unwrap_or_default()),
            Said::User(u) => {
                let words = u.command.as_ref().unwrap_or(&u.text).clone();
                said(t, words, (!u.attachments.is_empty()).then(|| names(&u.attachments)))
            }
            Said::Assistant(a) => {
                let thought = a.reasoning.as_ref().filter(|r| !r.trim().is_empty()).map(|r| {
                    let inside = self.open.then(|| {
                        text(r.trim().to_owned())
                            .color(t.muted)
                            .font_size(13.5)
                            .line_height(1.5)
                            .selectable(true)
                    });
                    self.fold(&a.id, w.t("code.codeWorkspace.thinking"), None, inside)
                });
                col().align(Align::Stretch).gap(8.0).maybe(thought).child(blocks(t, &read.blocks))
            }
            Said::Tool(tool) => self.tool(tool, read),
            Said::Plan(p) => {
                let mut card = ui::card(t)
                    .child(text(w.t("code.codeWorkspace.plan")).weight(650.0).role(Role::Heading))
                    .child(blocks(t, &read.blocks));
                if self.approve {
                    let approve = ui::primary(t, w.t("code.codeWorkspace.approveAndStart"), Msg::ApprovePlan).key("approve");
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
                .p(12.0)
                .radius(10.0)
                .border(1.0, t.danger)
                .role(Role::Alert)
                .child(text(e.text.clone()).color(t.danger).selectable(true).grow()),
            Said::Checkpoint(_) | Said::Other(_) => row(),
        }
    }

    /// A line that opens to more.
    fn fold(&self, id: &str, words: String, end: Option<El<Msg>>, inside: Option<El<Msg>>) -> El<Msg> {
        let t = self.t;
        let mark = if self.open { Glyph::Down } else { Glyph::Next };
        let line = row()
            .key(format!("fold-{id}"))
            .gap(8.0)
            .min_h(32.0)
            .px(8.0)
            .radius(8.0)
            .target()
            .role(Role::Button)
            .label(words.clone())
            .checked(self.open)
            .hover_fill(t.surface)
            .on_press(Msg::Toggle(id.to_owned()))
            .child(icon(mark.icon(), 14.0).color(t.muted))
            .child(text(words).font_size(14.0).color(t.muted).truncate().grow())
            .maybe(end);
        col().align(Align::Stretch).gap(6.0).child(line).maybe(inside)
    }

    fn quiet(&self, id: &str, calls: &[Read]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let items: Vec<_> = calls.iter().map(|r| r.item.clone()).collect();
        let how = quiet_run(&items);
        let words = match (how.running, calls) {
            (Some(tool), _) => call(w, tool),
            (None, [only]) => match &*only.item {
                Said::Tool(tool) => call(w, tool),
                _ => String::new(),
            },
            (None, _) => w.say("code.toolCard.stepCount", &[("count", calls.len().into())]),
        };
        let failed = (how.failed > 0).then(|| {
            text(w.say("code.codeWorkspace.failed", &[("failed", how.failed.into())]))
                .font_size(13.0)
                .color(t.danger)
                .fixed()
        });
        let inside = self.open.then(|| {
            col().align(Align::Stretch).gap(8.0).children(calls.iter().filter_map(|r| {
                match &*r.item {
                    Said::Tool(tool) => Some(
                        col()
                            .align(Align::Stretch)
                            .gap(4.0)
                            .child(text(call(w, tool)).font_size(13.5))
                            .maybe(output(t, tool)),
                    ),
                    _ => None,
                }
            }))
        });
        self.fold(id, words, failed, inside)
    }

    fn tool(&self, tool: &ToolItem, read: &Read) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let (green, red) = change(t);
        let state = match tool.status {
            ToolStatus::Waiting => Some(("code.toolCard.status.waiting", t.accent)),
            ToolStatus::Running => Some(("code.toolCard.status.running", t.muted)),
            ToolStatus::Error => Some(("code.toolCard.status.failed", t.danger)),
            ToolStatus::Denied => Some(("code.toolCard.status.declined", t.muted)),
            ToolStatus::Stopped => Some(("code.toolCard.status.stopped", t.muted)),
            ToolStatus::Done | ToolStatus::Other(_) => None,
        };
        let sum = |f: fn(&Diff) -> usize| read.diffs.iter().map(|d| f(&d.1)).sum::<usize>();
        let (added, removed) = (sum(|d| d.added), sum(|d| d.removed));
        let end = row()
            .fixed()
            .gap(8.0)
            .when(!read.diffs.is_empty(), |r| {
                r.child(text(format!("+{added}")).mono().font_size(12.5).color(green))
                    .child(text(format!("-{removed}")).mono().font_size(12.5).color(red))
            })
            .maybe(state.map(|(words, ink)| text(w.t(words)).font_size(13.0).color(ink)));
        let inside = self.open.then(|| {
            let files = read.diffs.iter().map(|(path, d)| {
                col()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .child(text(path.clone()).mono().font_size(12.5).color(t.muted))
                    .child(changes(t, w, d))
            });
            let steps = tool.sub.iter().filter_map(|s| match &**s {
                Said::Tool(step) => Some(text(call(w, step)).font_size(13.5).color(t.muted)),
                _ => None,
            });
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .children(steps)
                .children(files)
                .maybe(if read.diffs.is_empty() { output(t, tool) } else { None })
        });
        self.fold(&tool.id, call(w, tool), Some(end), inside)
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

fn said(t: &Theme, words: String, under: Option<String>) -> El<Msg> {
    let bubble = col()
        .align(Align::Start)
        .max_w(560.0)
        .px(14.0)
        .py(10.0)
        .radius(14.0)
        .fill(t.surface)
        .child(text(words).line_height(1.5).selectable(true))
        .maybe(under.map(|u| text(u).font_size(12.5).color(t.muted)));
    row().justify(Justify::End).child(bubble)
}

fn note(t: &Theme, words: &str) -> El<Msg> {
    text(words.to_owned()).font_size(13.5).color(t.muted)
}
