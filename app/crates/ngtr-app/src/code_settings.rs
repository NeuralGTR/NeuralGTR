//! Settings, Code (`web/src/components/chat/code-settings.tsx`, `web/src/components/code/rules-editor.tsx`,
//! `editor-setup.tsx`): the defaults of new sessions and how the agent works. The hooks and MCP servers in it are in
//! `code_lists_settings.rs`. The host checks and keeps what is set, and alone knows what a rule is.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, CodeSettings, Extra};
use serde_json::{Value, json};

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, ask};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::code_lists_settings::{Listed, Lists};
use crate::desk::{Msg, Out};
use crate::local_api_settings::copy;
use crate::local_models_view::{small, title};
use crate::rules::{self, Change, Draft};
use crate::style::{Pic, hover};
use crate::view::round;

/// The permission modes and what `code.modes` calls them.
const MODES: [(&str, &str); 4] = [
    ("ask", "code.modes.ask"),
    ("auto-edit", "code.modes.autoEdit"),
    ("full-auto", "code.modes.fullAuto"),
    ("plan", "code.modes.plan"),
];

#[derive(Debug, Clone)]
pub enum Coding {
    Set(&'static str, Value),
    Instructions(String),
    /// Done typing: Enter, or the keyboard went on to something else.
    Keep(Blank, String),
    Rule(Change),
    Reset,
    Editor(usize),
    List(Listed),
}

/// What is typed, and saved when the user is done with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blank {
    /// Saved as it is typed.
    Instructions,
    Steps,
    SubagentSteps,
    TurnTokens,
    SessionTokens,
    Dollars,
    Levels,
    Subagents,
    SubagentTokens,
    /// The MCP servers listed one by one in Code mode.
    Direct,
}

/// What the host was asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodingAsk {
    Set,
    Rule,
    Hooks,
    HooksSaved,
    Servers,
    ServersSaved,
    /// Which servers are signed in to, after a sign-in.
    SignIns,
}

#[derive(Default)]
pub(crate) struct Codings {
    typing: Option<(Blank, String)>,
    /// Typed and sent, and not yet said back by the host.
    sent: Vec<(Blank, String)>,
    rule: Draft,
    editor: usize,
    pub lists: Lists,
}

pub(crate) fn go(what: Coding) -> Msg {
    Msg::Chat(Act::Setting(Setting::Code(what)))
}

fn set(name: &'static str, value: Value) -> Msg {
    go(Coding::Set(name, value))
}

pub(crate) fn tell(asked: CodingAsk, command: ChatCommand, out: &dyn Fn(Out)) {
    ask(Asked::Coding(asked), command, out);
}

/// A field for a number takes nothing else, as on the website.
fn digits(text: &str, blank: Blank) -> String {
    let mut point = blank != Blank::Dollars;
    let keep = |c: &char| c.is_ascii_digit() || (*c == '.' && !std::mem::replace(&mut point, true));
    text.chars().filter(keep).collect()
}

/// Nothing is no cap.
fn cap(n: f64) -> String {
    if n > 0.0 { n.to_string() } else { String::new() }
}

/// The setting that changes, with all of what is saved together with it.
fn change(blank: Blank, text: &str, now: &CodeSettings) -> Option<(&'static str, Value)> {
    let n = text.trim().parse::<f64>().ok();
    let most = n.unwrap_or_default();
    let (mut limits, mut tree) = (now.limits.clone(), now.subagent_tree.clone());
    match blank {
        Blank::Instructions => return Some(("instructions", json!(text))),
        Blank::Steps => return Some(("maxSteps", json!(n?))),
        Blank::SubagentSteps => return Some(("subagentSteps", json!(n?))),
        Blank::Direct => {
            let names: Vec<_> = text.split(',').map(str::trim).filter(|n| !n.is_empty()).collect();
            return Some(("mcpDirect", json!(names)));
        }
        Blank::TurnTokens => limits.turn_tokens = most,
        Blank::SessionTokens => limits.session_tokens = most,
        Blank::Dollars => limits.session_cost = most,
        Blank::Levels => tree.depth = most,
        Blank::Subagents => tree.total = most,
        Blank::SubagentTokens => tree.tokens = most,
    }
    Some(match blank {
        Blank::TurnTokens | Blank::SessionTokens | Blank::Dollars => ("limits", json!(limits)),
        _ => ("subagentTree", json!(tree)),
    })
}

fn send(name: &str, value: Value, out: &dyn Fn(Out)) {
    let change = Extra::from_iter([(name.to_owned(), value)]);
    tell(CodingAsk::Set, ChatCommand::CodeSet { change }, out);
}

impl Codings {
    pub fn load(out: &dyn Fn(Out)) {
        tell(CodingAsk::Hooks, ChatCommand::CodeHooks, out);
        tell(CodingAsk::Servers, ChatCommand::CodeMcp, out);
    }

    /// What is typed in a field, or was a moment ago.
    fn typed(&self, blank: Blank) -> Option<&str> {
        let mut all = self.typing.iter().chain(self.sent.iter().rev());
        all.find(|t| t.0 == blank).map(|t| t.1.as_str())
    }

    pub fn act(&mut self, what: Coding, now: &CodeSettings, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Coding::Set(name, value) => send(name, value, out),
            Coding::Instructions(text) => {
                send("instructions", json!(text), out);
                self.typing = Some((Blank::Instructions, text));
            }
            Coding::Keep(blank, text) => {
                let text = if blank == Blank::Direct { text } else { digits(&text, blank) };
                if let Some((name, value)) = change(blank, &text, now) {
                    self.sent.push((blank, text));
                    send(name, value, out);
                }
            }
            Coding::Rule(Change::Remove(rule)) => tell(CodingAsk::Set, ChatCommand::CodeRuleRemove { rule }, out),
            Coding::Rule(what) => {
                if let Some((effect, target)) = self.rule.change(what) {
                    tell(CodingAsk::Rule, ChatCommand::CodeRule { effect, target }, out);
                }
            }
            Coding::Reset => {
                self.typing = None;
                tell(CodingAsk::Set, ChatCommand::CodeReset, out);
            }
            Coding::Editor(at) => self.editor = at,
            Coding::List(what) => self.lists.act(what, out, cx),
        }
    }

    /// Gives back what is to be said at the top of the page.
    pub fn replied(&mut self, asked: CodingAsk, reply: Result<Value, String>) -> Option<String> {
        match (asked, reply) {
            (CodingAsk::Set, reply) => {
                self.sent.clear();
                return reply.err();
            }
            (CodingAsk::Rule, Ok(_)) => self.rule.added(),
            (CodingAsk::Rule, Err(error)) => self.rule.refused(error),
            (asked, reply) => self.lists.replied(asked, reply),
        }
        None
    }
}

impl Page<'_> {
    pub(crate) fn code_word(&self, key: &str) -> String {
        self.word(&format!("settings.code.{key}"))
    }
    fn codings(&self) -> &Codings {
        &self.setup().code
    }

    /// A switch over one of the settings that are only on or off.
    fn turn(&self, name: &'static str, words: &str, hint: &str) -> El<Msg> {
        let on = self.s.code.settings.on(name);
        self.turner(name, on, words, hint, set(name, json!(!on)))
    }
    fn turner(&self, id: &str, on: bool, words: &str, hint: &str, press: Msg) -> El<Msg> {
        let words = self.code_word(words);
        let switch = self.switch(on, words.clone(), press).key(format!("code-{id}"));
        self.line(words, Some(self.code_word(hint)), switch)
    }

    #[track_caller]
    fn typing(&self, blank: Blank, value: String, words: &str, hint: String) -> El<Msg> {
        let shown = self.codings().typed(blank).unwrap_or(&value);
        let field = self.blank(shown, self.code_word(words), hint).key(format!("code-{blank:?}"));
        match blank {
            Blank::Instructions => field.on_input(move |s| go(Coding::Instructions(s))),
            _ => field.on_commit(move |s| go(Coding::Keep(blank, s))),
        }
    }

    /// Three numbers beside each other, each under its name; one under the other on a phone.
    fn numbers(&self, all: [(Blank, f64, &str, String); 3]) -> El<Msg> {
        let one = |(blank, n, words, hint): (Blank, f64, &str, String)| {
            col()
                .grow()
                .align(Align::Stretch)
                .gap(4.0)
                .child(small(self.t, self.code_word(words)))
                .child(self.typing(blank, cap(n), words, hint))
        };
        grid(if self.narrow { 1 } else { 3 }).gap(8.0).children(all.map(one))
    }

    fn steps(&self, blank: Blank, now: u32, words: &str, hint: &str) -> El<Msg> {
        let field = self.typing(blank, now.to_string(), words, String::new());
        let field = field.when(!self.narrow, |f| f.w(112.0));
        self.line(self.code_word(words), Some(self.between(hint, self.s.code.steps)), field)
    }

    /// Words with a smallest and a largest number in them.
    fn between(&self, key: &str, all: ngtr_chat::Between) -> String {
        let (min, max) = (all.min as usize, all.max as usize);
        self.w
            .say(&format!("settings.code.{key}"), &[("min", min.into()), ("max", max.into())])
    }

    pub(crate) fn code(&self) -> Vec<El<Msg>> {
        let (code, now) = (&self.s.code, &self.s.code.settings);
        let modes: Vec<_> = MODES.iter().filter(|m| code.modes.iter().any(|x| x == m.0)).collect();
        let choices = modes.iter().map(|m| (self.word(m.1), set("defaultMode", json!(m.0)))).collect();
        let at = modes.iter().position(|m| m.0 == code.mode).unwrap_or(0);
        let words = self.code_word("permissionsForNewSessions");
        let mode = self.select(words.clone(), choices, at).key("code-mode").px(10.0);
        // As wide as it needs to be, on a phone too.
        let mode = row().child(mode);
        let mode = self.line(words, Some(self.code_word("howMuchTheAgent")), mode);

        let write = self
            .typing(
                Blank::Instructions,
                now.instructions.clone(),
                "instructionsForEveryProject",
                self.code_word("eGWriteCommit"),
            )
            .multiline()
            .min_h(122.0)
            .max_h(320.0);
        let write = self.tall(
            self.code_word("instructionsForEveryProject"),
            Some(self.code_word("yourOwnRulesSent")),
            write,
        );
        let limits = self.numbers([
            (
                Blank::TurnTokens,
                now.limits.turn_tokens,
                "tokensPerTurn",
                self.code_word("eG500000"),
            ),
            (
                Blank::SessionTokens,
                now.limits.session_tokens,
                "tokensPerSession",
                self.code_word("eG5000000"),
            ),
            (Blank::Dollars, now.limits.session_cost, "dollarsPerSession", self.code_word("eG5")),
        ]);
        let (sound, notify) = (now.attention.sound, now.attention.notify);
        let attention = |sound: bool, notify: bool| set("attention", json!({ "sound": sound, "notify": notify }));
        let mut rows = vec![
            mode,
            self.turn("computer", "computerAccessInNew", "terminalCommandsAndFiles"),
            write,
            self.steps(Blank::Steps, now.max_steps, "stepsPerMessage", "modelCallsTheAgent"),
            self.tall(self.code_word("usageLimits"), Some(self.code_word("capsOnWhatThe")), limits),
            self.turner("sound", sound, "soundWhenCodeNeeds", "aShortSoundWhen", attention(!sound, notify)),
            self.turner(
                "notify",
                notify,
                "notificationWhenCodeNeeds",
                "aSystemNotificationWhen",
                attention(sound, !notify),
            ),
            self.tall(
                self.code_word("permissionRules"),
                Some(self.code_word("yourOwnAllowAnd")),
                self.own_rules(),
            ),
            self.turn("subagents", "subagents", "letTheAgentHand"),
        ];
        if now.on("subagents") {
            rows.push(self.steps(Blank::SubagentSteps, now.subagent_steps, "stepsPerSubagent", "howFarOneHelper"));
            let tree = &now.subagent_tree;
            let limits = self.numbers([
                (Blank::Levels, tree.depth, "subagentLevels", code.defaults.depth.to_string()),
                (Blank::Subagents, tree.total, "subagentCount", code.defaults.total.to_string()),
                (Blank::SubagentTokens, tree.tokens, "subagentTokens", self.code_word("eG5000000")),
            ]);
            let hint = self.between("subagentLimitsHint", code.depth);
            rows.push(self.tall(self.code_word("subagentLimits"), Some(hint), limits));
        }
        rows.push(self.turn("team", "sessionsThatWorkTogether", "sessionsInAProject"));
        rows.push(self.turn("codeMode", "codeMode", "letTheAgentWrite"));
        if now.on("codeMode") {
            let words = "mcpServersListedDirectly";
            let names = self.typing(Blank::Direct, now.mcp_direct.join(", "), words, self.code_word("githubDocs"));
            let names = names.when(!self.narrow, |f| f.w(224.0));
            rows.push(self.line(self.code_word(words), Some(self.code_word("inCodeModeMcp")), names));
        }
        rows.push(self.turn("cacheWarming", "keepThePromptCache", "whileASessionWaits"));
        rows.push(self.turn("web", "webSearchInCode", "webSearchAndFetch"));
        let browser = now.on("browser");
        let words = self.code_word("agentBrowser");
        let switch = self.switch(browser, words.clone(), set("browser", json!(!browser)));
        let hint = self.word(if self.setup().web.there() {
            "settings.code.aBrowserTheAgent"
        } else {
            "settings.code.aBrowserForOwnPages"
        });
        rows.push(self.line(words, Some(hint), switch.key("code-browser")));
        let turns = [
            ("checkpoints", "checkpoints", "saveTheProjectBefore"),
            ("nestedInstructions", "subfolderInstructions", "whenTheAgentWorks"),
            ("projectMap", "projectMap", "projectMapHint"),
            ("format", "formatAfterEdits", "runTheProjectS"),
            ("diagnostics", "checkAfterEdits", "afterTheAgentWrites"),
            ("hooks", "hooks", "commandsThatRunBefore"),
        ];
        rows.extend(turns.map(|(name, words, hint)| self.turn(name, words, hint)));
        let lists = &self.codings().lists;
        if now.on("hooks") {
            rows.push(self.tall(
                self.code_word("yourHooks"),
                Some(self.code_word("usedInEveryProject")),
                self.hooks(lists),
            ));
        }
        rows.push(self.turn("mcp", "mcpServers", "toolsFromModelContext"));
        if now.on("mcp") {
            rows.push(self.tall(
                self.code_word("yourMcpServers"),
                Some(self.code_word("usedInEveryProject2")),
                self.servers(lists),
            ));
            rows.push(self.mcp_apps());
        }
        rows.push(self.plugins());
        rows.extend(self.browser_extension());
        rows.extend(self.phones());
        let reset = self.press(self.code_word("reset"), go(Coding::Reset)).key("reset-code");
        // Its own width on a phone, as the button it is.
        let reset = row().child(reset);
        rows.push(self.line(
            self.code_word("resetCodeSettings"),
            Some(self.code_word("putEverySettingOn")),
            reset,
        ));
        vec![self.group(None, false, rows), self.other_editors()]
    }

    /// The user's rules for every project.
    fn own_rules(&self) -> El<Msg> {
        let empty = self.code_word("noneAddOneE");
        rules::editor(self.t, self.w, &self.s.code.rules, &self.codings().rule, empty, |what| {
            go(Coding::Rule(what))
        })
    }

    /// NeuralGTR Code inside another editor, with what to copy.
    fn other_editors(&self) -> El<Msg> {
        let (t, code) = (self.t, &self.s.code);
        let word = |key: &str| self.word(&format!("code.editorSetup.{key}"));
        let at = self.codings().editor;
        let Some(editor) = code.editors.get(at) else {
            return row();
        };
        let tabs = code.editors.iter().enumerate();
        let tabs = tabs.map(|(i, e)| (format!("editor-{}", e.id), e.name.clone(), None, i == at, go(Coding::Editor(i))));
        let step = match editor.id.as_str() {
            "zed" => word("zedStep"),
            _ => self.w.say("code.editorSetup.jetbrainsStep", &[("file", (&editor.file).into())]),
        };
        let code_of = |words: &str| {
            text(words.to_owned())
                .mono()
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .selectable(true)
                .fixed()
        };
        let button = |id: &str, words: &str, label: &str| {
            let done = self.on().api.copied.as_deref() == Some(id);
            let (p, name) = if done {
                (Pic::Check, self.word("ui.copyButton.copied"))
            } else {
                (Pic::Copy, word(label))
            };
            round(t, p, 15.0, name, copy(id, words))
                .key(format!("copy-{id}"))
                .size(36.0, 36.0)
                .radius(8.0)
                .fixed()
        };
        let boxed = |r: El<Msg>| r.radius(12.0).border(1.0, t.border).fill(t.surface);
        let install = boxed(
            row()
                .gap(8.0)
                .py(4.0)
                .pe(4.0)
                .ps(12.0)
                .child(row().scroll_x().grow().child(code_of(&code.install).line_height(16.0 / 12.0)))
                .child(button("install-ngtr", &code.install, "copyCommand")),
        );
        let config = row()
            .key("editor-config")
            .scroll_x()
            .grow()
            .p(12.0)
            .pe(48.0)
            .child(code_of(&editor.text).line_height(20.0 / 12.0));
        let copy_config = button("editor", &editor.text, "copyConfig")
            .fill(t.surface)
            .hover_fill(hover(t))
            .absolute(Some(4.0), Some(4.0), None, None);
        let config = boxed(stack().child(config).child(copy_config));
        let step_of = |words: String, inside: Option<El<Msg>>| col().align(Align::Stretch).gap(8.0).child(say(words)).maybe(inside);
        let start = self.w.say("code.editorSetup.startStep", &[("name", (&editor.name).into())]);
        let steps = col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(step_of(word("installStep"), Some(install)))
            .child(step_of(step, Some(config)))
            .child(step_of(start, None));
        let hint = small(t, word("pathHint")).line_height(20.0 / 12.0);
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .py(16.0)
            .child(self.segments(word("editor"), tabs.collect()))
            .child(steps)
            .child(hint);
        let head = col()
            .align(Align::Stretch)
            .gap(2.0)
            .px(4.0)
            .child(title(word("title")))
            .child(small(t, word("intro")));
        let card = self.boxed().px(if self.narrow { 16.0 } else { 20.0 }).child(inside);
        col().align(Align::Stretch).gap(8.0).child(head).child(card)
    }
}
