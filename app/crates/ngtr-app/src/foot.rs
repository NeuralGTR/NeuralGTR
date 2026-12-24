//! What is under a session's transcript: its tasks, **Redo**, the message field with its row, and where a task is sent
//! (`components/code/session-view.tsx`).

use everglass::prelude::*;
use ngtr_protocol::{Item, Mode, TodoStatus};

use crate::attach::pictures;
use crate::desk::{Desk, Msg, Panel};
use crate::sidebar;
use crate::slash::Move;
use crate::style::{self, Pic, ROUND, hover, pic};
use crate::view::round;

pub(crate) const MODES: [(Mode, &str); 4] = [
    (Mode::Ask, "code.modes.ask"),
    (Mode::AutoEdit, "code.modes.autoEdit"),
    (Mode::FullAuto, "code.modes.fullAuto"),
    (Mode::Plan, "code.modes.plan"),
];

/// `MODEL_VARIANTS` in `web/src/lib/agent/agents.ts`; none is the model's own settings.
const VARIANTS: [&str; 3] = ["", "fast", "deep"];

/// The panel beside a session; with a file in it, it is as wide as leaves the session [`TALK`], up to [`READING`].
const SIDE: f32 = 380.0;
const READING: f32 = 760.0;
const TALK: f32 = 700.0;

/// The settings get a row of their own in a field narrower than this (`@max-lg`).
const NARROW: f32 = 512.0;

impl Desk {
    /// How wide the transcript's column is, and the message field under it.
    pub(crate) fn column(&self, env: &Env) -> f32 {
        let side = if env.size.width < 640.0 { 16.0 } else { 24.0 };
        let beside = if !self.phone.get() && self.beside { sidebar::WIDTH } else { 0.0 };
        let docked = if self.panel && self.wide.get() == Some(true) && self.side_fits(env) {
            self.side_wide(env)
        } else {
            0.0
        };
        let peek = self.peek_beside(env).unwrap_or(0.0);
        (env.size.width as f32 - beside - docked - peek).min(768.0) - 2.0 * side
    }

    /// How wide the panel beside a session is (`inspector.tsx`).
    pub(crate) fn side_wide(&self, env: &Env) -> f32 {
        if self.tab == Panel::Browser || (self.tab == Panel::Files && self.panes.preview.is_some()) {
            (env.size.width as f32 - TALK).clamp(SIDE, READING)
        } else {
            SIDE
        }
    }

    pub(crate) fn foot(&self, env: &Env, phone: bool) -> El<Msg> {
        let t = &env.theme;
        let side = if env.size.width < 640.0 { 16.0 } else { 24.0 };
        let field = self.column(env);
        let fade = row()
            .absolute(Some(-24.0), Some(0.0), None, Some(0.0))
            .h(24.0)
            .allow(everglass::Rule::Spills, "it fades the end of the transcript above")
            .gradient(90.0, [(0.0, t.background.with_alpha(0.0)), (1.0, t.background)]);
        row().fixed().justify(Justify::Center).px(side).pb(16.0).child(fade).child(
            col()
                .grow()
                .max_w(768.0 - 2.0 * side)
                .align(Align::Stretch)
                .gap(8.0)
                .maybe(self.goal_bar(t))
                .maybe(self.subagents_bar(t))
                .maybe(self.redo_line(t))
                .maybe(self.tasks(t))
                .maybe(self.limit_line(t))
                .maybe(self.switch_note(t))
                .child(self.with_menu(t, self.field(t, field / env.text_scale), phone))
                .child(self.under(t)),
        )
    }

    /// The field with the menu of slash commands or mentions over it, which takes no room.
    fn with_menu(&self, t: &Theme, field: El<Msg>, phone: bool) -> El<Msg> {
        menu_over(self.slash_menu(t, phone).or_else(|| self.mention_menu(t, phone)), field)
    }

    /// The keys the field gives to something else.
    fn keys(&self) -> impl Fn(&Key, Mods) -> Option<Msg> + 'static {
        let menu = self.slash_open() || self.mention_open();
        let (says, runs) = (self.mention_empty(), self.running());
        move |key, mods| match key {
            Key::Down if menu => Some(Msg::Slash(Move::By(1))),
            Key::Up if menu => Some(Msg::Slash(Move::By(-1))),
            Key::Escape if menu || says => Some(Msg::Slash(Move::Close)),
            Key::Tab if menu => Some(Msg::Slash(Move::Fill)),
            Key::Enter if menu && !mods.shift => Some(Msg::Slash(Move::Run)),
            // While a turn runs, Alt+Enter keeps the message for when it ends instead of adding it now.
            Key::Enter if runs && mods.alt => Some(Msg::Later),
            _ => None,
        }
    }

    fn field(&self, t: &Theme, wide: f32) -> El<Msg> {
        let narrow = wide < NARROW;
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let hint = say(match (self.running(), self.session().map(|s| &s.mode)) {
            (true, _) => "addToTheTask",
            (false, Some(Mode::Plan)) => "describeTheTaskIt",
            (false, _) => "describeTheTaskOr",
        });
        let files = self.attached.of(self.open.as_ref());
        let words = input(self.draft())
            .key("message")
            .multiline()
            .spelled()
            .placeholder(hint.clone())
            .label(hint)
            .whole_words(pictures(files).map(|n| format!("@{n}")))
            .on_input(Msg::Draft)
            .on_select(|r| Msg::Caret(r.end))
            .on_submit(Msg::Send)
            .on_key(self.keys())
            .font_size(15.0)
            .line_height(1.5)
            .min_h(48.0)
            .max_h(240.0);
        let attach = say(if self.model().is_some_and(crate::desk::Model::sees) {
            "attachImagesTextCode"
        } else {
            "attachTextCodePdf"
        });
        let attach = round(t, Pic::Plus, 18.0, say("attachFiles"), Msg::Attach)
            .key("attach")
            .size(36.0, 36.0)
            .tooltip(attach);
        let said = self.open.clone().map(crate::dictation::Field::Session);
        let row = row().gap(4.0);
        let row = if narrow {
            row.child(attach)
        } else {
            row.child(attach).children(self.settings(t, false))
        };
        let row = row
            .child(spacer())
            .maybe(self.session_meter(t, narrow))
            .child(self.models_menu(t))
            .maybe(said.as_ref().map(|f| self.chats.dictation.button(t, w, f, 36.0)))
            .children(self.buttons(t));
        col()
            .key("composer")
            .align(Align::Stretch)
            .px(16.0)
            .pt(12.0)
            .pb(8.0)
            .radius(24.0)
            .fill(t.background)
            .border(1.0, if self.attached.held { t.accent } else { t.border })
            .on_paste(Msg::Pasted)
            .shadow(1.0, 3.0, everglass::Color::BLACK.with_alpha(if t.dark { 0.3 } else { 0.05 }))
            .maybe(self.plugin_prompts(t))
            .maybe(self.chips(t))
            .child(words)
            .maybe(said.as_ref().and_then(|f| self.chats.dictation.line(t, w, f)))
            .when(narrow, |c| {
                c.child(
                    everglass::prelude::row()
                        .gap(4.0)
                        .margin(0.0, 0.0, 4.0, 0.0)
                        .children(self.settings(t, true)),
                )
            })
            .child(row)
    }

    /// How the session works: what it may do without asking, and how hard its model thinks.
    fn settings(&self, t: &Theme, narrow: bool) -> Vec<El<Msg>> {
        let w = &self.words;
        let mode = self.session().map_or(Mode::Ask, |s| s.mode.clone());
        let on = MODES.iter().position(|m| m.0 == mode).unwrap_or(MODES.len());
        let modes = MODES.iter().map(|(m, name)| (w.t(name), Msg::Mode(m.clone()))).collect();
        let own = self.session().and_then(|s| s.variant.as_deref()).unwrap_or_default();
        let hard = VARIANTS.iter().position(|v| *v == own).unwrap_or(VARIANTS.len());
        let name = |id: &str| match id {
            "" => w.t("code.codeWorkspace.normal"),
            id => w.say("code.codeWorkspace.variant.label", &[("id", id.into())]),
        };
        let variants = VARIANTS.iter().map(|v| (name(v), Msg::Variant(v))).collect();
        let hint = match own {
            "" => w.t("code.codeWorkspace.theModelSOwn"),
            id => w.say("code.codeWorkspace.variant.hint", &[("id", id.into())]),
        };
        let mode = style::quiet_select(t, w.t("code.codeWorkspace.permissions"), modes, on)
            .key("mode")
            .min_w(64.0);
        let variant = style::quiet_select(t, w.t("code.codeWorkspace.modelVariant"), variants, hard)
            .key("variant")
            .min_w(64.0)
            .tooltip(hint);
        [Some(mode), self.runs_here(t, narrow), self.agents_menu(t), Some(variant)]
            .into_iter()
            .flatten()
            .collect()
    }

    /// The agent the session runs as, where the project or the user has any of their own.
    fn agents_menu(&self, t: &Theme) -> Option<El<Msg>> {
        let session = self.session()?;
        let w = &self.words;
        let own = session.agent.as_deref().unwrap_or_default();
        let known = if self.agents.0 == session.project_id {
            &self.agents.1[..]
        } else {
            &[]
        };
        let now = known.iter().find(|a| a.name == own);
        if known.is_empty() && own.is_empty() {
            return None;
        }
        // One whose file is gone is still what the session has.
        let missing = (!own.is_empty() && now.is_none()).then(|| {
            (
                w.say("code.codeWorkspace.missing", &[("agent", own.into())]),
                Msg::Agent(own.to_owned()),
            )
        });
        let choices: Vec<_> = [(w.t("code.codeWorkspace.defaultAgent"), Msg::Agent(String::new()))]
            .into_iter()
            .chain(missing)
            .chain(known.iter().map(|a| (a.name.clone(), Msg::Agent(a.name.clone()))))
            .collect();
        let on = choices
            .iter()
            .position(|c| matches!(&c.1, Msg::Agent(name) if name == own))
            .unwrap_or_default();
        let hint = now.map_or_else(|| w.t("code.codeWorkspace.theAgentThisSession"), |a| a.description.clone());
        Some(
            style::quiet_select(t, w.t("code.codeWorkspace.agent"), choices, on)
                .key("agent")
                .min_w(64.0)
                .max_w(112.0)
                .tooltip(hint),
        )
    }

    /// Where a started session runs, and why that can't change (`WhereItRuns` in `cloud-session.tsx`). Before its first
    /// message the web app offers a cloud computer here, which this window doesn't have yet.
    fn runs_here(&self, t: &Theme, narrow: bool) -> Option<El<Msg>> {
        let s = self.session()?;
        let started = s.items.iter().any(|i| matches!(&**i, Item::User(_)));
        if !started || s.extra.contains_key("cloud") {
            return None;
        }
        let say = |key: &str| self.words.t(&format!("code.cloudSession.{key}"));
        let (theme, here, fixed) = (*t, say("runsHere"), say("fixed"));
        let line = |s: String, size: f32, height: f32| text(s).font_size(size).line_height(height / size);
        Some(
            row()
                .key("where-it-runs")
                .fixed()
                .h(if narrow { 44.0 } else { 36.0 })
                .gap(6.0)
                .px(8.0)
                .radius(ROUND)
                .color(t.muted)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(say("local"))
                .tooltip(say("where"))
                .popup(Side::Above, move || {
                    ui::menu(&theme)
                        .role(Role::Dialog)
                        .label(here.clone())
                        .w(256.0)
                        .p(12.0)
                        .gap(4.0)
                        .radius(16.0)
                        .fill(theme.background)
                        .child(line(here.clone(), 14.0, 20.0).weight(500.0))
                        .child(line(fixed.clone(), 12.0, 19.5).color(theme.muted))
                })
                .child(pic(Pic::Monitor, 15.0))
                .child(line(say("local"), 14.0, 20.0)),
        )
    }

    fn models_menu(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        if self.models.is_empty() {
            return text(w.t("code.codeWorkspace.noModel")).font_size(14.0).color(t.muted).truncate();
        }
        self.code_models(t)
    }

    /// **Send**; while a turn runs **Stop**, with the two ways to add to it once something is typed.
    fn buttons(&self, t: &Theme) -> Vec<El<Msg>> {
        let say = |key: &str| self.words.t(&format!("code.codeWorkspace.{key}"));
        let send = self.can_send();
        if !self.running() {
            let circle = circle(t, say("send"), Msg::Send).key("send").child(pic(Pic::Up, 17.0));
            let send = style::off(circle, !send, 0.3);
            return vec![send];
        }
        let add = |key: &'static str, p: Pic, size: f32, name: &str, hint: &str, press: Msg| {
            round(t, p, size, say(name), press)
                .key(key)
                .size(36.0, 36.0)
                .color(t.text)
                .border(1.0, t.border)
                .tooltip(say(hint))
        };
        let mut all = Vec::new();
        if send {
            all.push(add("later", Pic::Clock, 16.0, "sendWhenThisTurn", "sendWhenThisTurn2", Msg::Later));
            all.push(add("send", Pic::Up, 17.0, "addToTheTask2", "addToTheTask3", Msg::Send));
        }
        let square = style::stop(5.8).fill(t.on_accent);
        all.push(circle(t, say("stop"), Msg::Stop).key("stop").child(square));
        all
    }

    /// Where a task's messages go, or what keeps one from going.
    fn under(&self, t: &Theme) -> El<Msg> {
        let w = &self.words;
        let line = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted).text_center();
        let line = if let Some(wrong) = &self.attached.trouble {
            line(wrong.clone()).color(t.danger).role(Role::Alert)
        } else if let Some(error) = &self.no_models {
            line(w.say("code.codeWorkspace.modelsUnavailable", &[("modelError", error.into())]))
        } else {
            line(self.destination())
        };
        col().align(Align::Stretch).px(8.0).child(line.key("where"))
    }

    /// Where the task and the code it reads go.
    pub(crate) fn destination(&self) -> String {
        let w = &self.words;
        let say = |key: &str| w.t(&format!("code.codeWorkspace.{key}"));
        let Some(m) = self.model() else { return say("pickAModelTo") };
        match m.place() {
            _ if !m.ready() => say("thisModelIsnT"),
            None => say("destination.ours"),
            Some(place) if is_here(place) => say("destination.local"),
            Some(place) => w.say("code.codeWorkspace.destination.provider", &[("provider", place.into())]),
        }
    }

    /// The agent's own list of what is to do.
    pub(crate) fn task_lines(&self, t: &Theme) -> Option<Vec<El<Msg>>> {
        let all = &self.session()?.todos;
        let tasks = all.iter().map(|task| {
            let dot = row().fixed().size(8.0, 8.0).radius(4.0);
            let span = Span::new(task.content.clone());
            let (dot, span) = match task.status {
                TodoStatus::Completed => (dot.fill(t.muted), span.strike()),
                TodoStatus::InProgress => (dot.fill(t.accent).pulse(2.0, 0.0), span),
                _ => (dot.border(1.0, t.muted), span),
            };
            let words = rich(vec![span]).font_size(14.0).line_height(10.0 / 7.0).grow();
            row().gap(8.0).py(2.0).role(Role::ListItem).child(dot).child(match task.status {
                TodoStatus::Completed => words.color(t.muted),
                TodoStatus::InProgress => words.weight(500.0),
                _ => words,
            })
        });
        (!all.is_empty()).then(|| tasks.collect())
    }

    fn tasks(&self, t: &Theme) -> Option<El<Msg>> {
        self.task_lines(t).map(|tasks| {
            col()
                .align(Align::Stretch)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .border(1.0, t.border)
                .role(Role::List)
                .label(self.words.t("code.codeWorkspace.taskList"))
                .children(tasks)
        })
    }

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

/// Whether a model's place is this computer (`destination` in session-view.tsx).
pub(crate) fn is_here(place: &str) -> bool {
    let place = place.to_lowercase();
    place.starts_with("this mac") || place.starts_with("local")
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

/// The field with a menu over it, which takes no room.
pub(crate) fn menu_over(menu: Option<El<Msg>>, field: El<Msg>) -> El<Msg> {
    let over = menu.map(|menu| {
        let menu = menu
            .layer()
            .absolute(None, Some(0.0), Some(8.0), Some(0.0))
            .allow(everglass::Rule::Spills, "a menu over the field, held by a box without height");
        row().h(0.0).child(menu)
    });
    // Keys, so the keyboard stays in the field when something appears above it.
    col().key("composer").align(Align::Stretch).maybe(over).child(field.key("field"))
}
