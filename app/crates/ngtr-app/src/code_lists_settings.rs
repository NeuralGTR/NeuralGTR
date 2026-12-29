//! Settings, Code: the user's hooks and MCP servers for every project (`web/src/components/chat/hooks-settings.tsx`,
//! `mcp-settings.tsx`), each a card of fields. The host reads and writes their files, and gives only the names of what is
//! secret in them.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, CodeHooks, CodeServers, HookEvent, HookRow, Key, McpKind, McpRow, RemoteServer};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::code_settings::{Coding, CodingAsk, go, tell};
use crate::desk::{Msg, Out};
use crate::local_models_view::small;
use crate::style::{self, Pic};
use crate::view::round;

const EVENTS: [(HookEvent, &str); 3] = [
    (HookEvent::AfterTool, "settings.hooks.events.afterTool"),
    (HookEvent::BeforeTool, "settings.hooks.events.beforeTool"),
    (HookEvent::TurnEnd, "settings.hooks.events.turnEnd"),
];

#[derive(Debug, Clone)]
pub enum Listed {
    Hook(usize, HookPart),
    /// Empty, or as this example has it.
    AddHook(Option<usize>),
    RemoveHook(usize),
    SaveHooks,
    Server(usize, ServerPart),
    AddServer(Option<usize>),
    RemoveServer(usize),
    SaveServers,
}

#[derive(Debug, Clone)]
pub enum HookPart {
    Event(HookEvent),
    Tools(String),
    Command(String),
    Timeout(String),
}

#[derive(Debug, Clone)]
pub enum ServerPart {
    Name(String),
    Kind(McpKind),
    Command(String),
    Args(Typed),
    Url(Typed),
    Secrets(Typed),
}

/// What the host said: the rows, the examples, and why their file couldn't be read.
type Read<T> = (Vec<T>, Vec<T>, Option<String>);

/// Rows being edited, beside the ones that are saved.
struct Rows<T> {
    /// None until they were read.
    now: Option<Vec<T>>,
    saved: Vec<T>,
    examples: Vec<T>,
    saving: bool,
    /// They are saved, and nothing went wrong since.
    done: bool,
    error: Option<String>,
}

impl<T> Default for Rows<T> {
    fn default() -> Self {
        Self {
            now: None,
            saved: Vec::new(),
            examples: Vec::new(),
            saving: false,
            done: false,
            error: None,
        }
    }
}

impl<T: Clone + PartialEq + Default> Rows<T> {
    fn told(&mut self, rows: Vec<T>, examples: Vec<T>, error: Option<String>) {
        (self.saved, self.now, self.examples, self.error) = (rows.clone(), Some(rows), examples, error);
    }
    fn changed(&self) -> bool {
        self.now.as_ref().is_some_and(|n| *n != self.saved)
    }
    fn at(&mut self, i: usize) -> Option<&mut T> {
        self.now.as_mut()?.get_mut(i)
    }
    /// Gives back which one it is.
    fn add(&mut self, example: Option<usize>) -> Option<usize> {
        let one = example.and_then(|i| self.examples.get(i)).cloned().unwrap_or_default();
        let now = self.now.as_mut()?;
        now.push(one);
        Some(now.len() - 1)
    }
    fn remove(&mut self, i: usize) {
        if let Some(now) = self.now.as_mut().filter(|n| i < n.len()) {
            now.remove(i);
        }
    }
    /// The rows to save, unless that is being done.
    fn save(&mut self) -> Option<Vec<T>> {
        if self.saving || !self.changed() {
            return None;
        }
        (self.saving, self.done, self.error) = (true, false, None);
        self.now.clone()
    }
    fn replied(&mut self, saved: bool, reply: Result<Read<T>, String>) {
        if saved {
            self.saving = false;
        }
        match reply {
            Ok((rows, examples, error)) => {
                self.done = saved && error.is_none();
                self.told(rows, examples, error);
            }
            Err(error) => {
                self.now.get_or_insert_default();
                self.error = Some(error);
            }
        }
    }
}

#[derive(Default)]
pub(crate) struct Lists {
    hooks: Rows<HookRow>,
    servers: Rows<McpRow>,
    remote: Vec<RemoteServer>,
}

fn list(what: Listed) -> Msg {
    go(Coding::List(what))
}

fn read<T: DeserializeOwned>(reply: Result<Value, String>) -> Result<T, String> {
    serde_json::from_value(reply?).map_err(|e| e.to_string())
}

impl Lists {
    pub fn act(&mut self, what: Listed, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Listed::Hook(i, part) => {
                if let Some(row) = self.hooks.at(i) {
                    match part {
                        HookPart::Event(event) => row.event = event,
                        HookPart::Tools(tools) => row.tools = tools,
                        HookPart::Command(command) => row.command = command,
                        HookPart::Timeout(s) => row.timeout = s.chars().filter(char::is_ascii_digit).collect(),
                    }
                }
            }
            Listed::AddHook(example) => {
                if let Some(i) = self.hooks.add(example) {
                    cx.focus(format!("hook-{i}-command"));
                }
            }
            Listed::RemoveHook(i) => self.hooks.remove(i),
            Listed::SaveHooks => {
                if let Some(rows) = self.hooks.save() {
                    tell(CodingAsk::HooksSaved, ChatCommand::CodeHooksSave { rows }, out);
                }
            }
            Listed::Server(i, part) => {
                if let Some(row) = self.servers.at(i) {
                    match part {
                        ServerPart::Name(name) => {
                            let keep = |c: &char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-');
                            row.name = name.chars().filter(keep).collect();
                        }
                        // What was typed for a program's environment isn't a header.
                        ServerPart::Kind(kind) => (row.kind, row.secrets) = (kind, Key::default()),
                        ServerPart::Command(command) => row.command = command,
                        ServerPart::Args(Typed(args)) => row.args = args,
                        ServerPart::Url(Typed(url)) => row.url = Key(url),
                        ServerPart::Secrets(Typed(lines)) => row.secrets = Key(lines),
                    }
                }
            }
            Listed::AddServer(example) => {
                if let Some(i) = self.servers.add(example) {
                    cx.focus(format!("server-{i}-name"));
                }
            }
            Listed::RemoveServer(i) => self.servers.remove(i),
            Listed::SaveServers => {
                if let Some(rows) = self.servers.save() {
                    tell(CodingAsk::ServersSaved, ChatCommand::CodeMcpSave { rows }, out);
                }
            }
        }
    }

    pub fn replied(&mut self, asked: CodingAsk, reply: Result<Value, String>) {
        match asked {
            CodingAsk::Hooks | CodingAsk::HooksSaved => {
                let hooks = read::<CodeHooks>(reply).map(|h| (h.rows, h.examples, h.error));
                self.hooks.replied(asked == CodingAsk::HooksSaved, hooks);
            }
            CodingAsk::Servers | CodingAsk::ServersSaved => {
                let servers = read::<CodeServers>(reply).map(|s| {
                    self.remote = s.remote;
                    (s.rows, s.examples, s.error)
                });
                self.servers.replied(asked == CodingAsk::ServersSaved, servers);
            }
            // What is being edited stays.
            CodingAsk::SignIns => {
                if let Ok(s) = read::<CodeServers>(reply) {
                    self.remote = s.remote;
                }
            }
            CodingAsk::Set | CodingAsk::Rule => {}
        }
    }
}

impl Page<'_> {
    fn card_of(&self, parts: Vec<El<Msg>>) -> El<Msg> {
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .radius(12.0)
            .border(1.0, self.t.border)
            .children(parts)
    }

    fn bin(&self, id: String, name: String, press: Msg) -> El<Msg> {
        round(self.t, Pic::Trash, 15.0, name, press)
            .hover_color(self.t.danger)
            .key(id)
            .size(36.0, 36.0)
            .fixed()
    }

    /// Commands, addresses and the like.
    #[track_caller]
    fn mono(&self, id: String, value: &str, name: String, hint: String) -> El<Msg> {
        self.blank(value, name, hint).key(id).mono().font_size(13.0)
    }

    /// The cards of a list, with what adds and saves one and how it went.
    fn rows_of<T: Clone + PartialEq + Default>(
        &self,
        rows: &Rows<T>,
        at: &str,
        card: impl Fn(usize, &T) -> El<Msg>,
        buttons: Vec<El<Msg>>,
        save: (&str, Listed),
    ) -> El<Msg> {
        let t = self.t;
        let word = |key: &str| self.word(&format!("settings.{at}.{key}"));
        let Some(now) = &rows.now else {
            return say(word("loading")).color(t.muted).role(Role::Status);
        };
        let none = now.is_empty().then(|| say(word("noneYetAddOne")).color(t.muted));
        let save = rows.changed().then(|| {
            let save = style::main_button(t, word(save.0), list(save.1));
            save.key(format!("save-{at}")).min_h(38.0).fixed().disabled(rows.saving)
        });
        let said = match (&rows.error, rows.done) {
            (Some(error), _) => Some(say(error.clone()).color(t.danger).role(Role::Alert)),
            (None, true) => Some(say(word("savedNote")).color(t.muted).role(Role::Status)),
            _ => None,
        };
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .maybe(none)
            .children(now.iter().enumerate().map(|(i, r)| card(i, r)))
            .child(row().wrap().gap(8.0).children(buttons).maybe(save))
            .maybe(said)
    }

    pub(crate) fn hooks(&self, lists: &Lists) -> El<Msg> {
        let mut buttons = vec![
            self.pictured(Pic::Plus, "settings.hooks.addHook", 6.0, list(Listed::AddHook(None)))
                .key("add-hook"),
        ];
        buttons.extend(lists.hooks.examples.iter().enumerate().map(|(i, h)| {
            let key = if h.event == HookEvent::TurnEnd {
                "settings.hooks.exampleRunTheTests"
            } else {
                "settings.hooks.exampleFormatEdits"
            };
            self.press(self.word(key), list(Listed::AddHook(Some(i))))
                .key(format!("example-hook-{i}"))
        }));
        let card = |i: usize, h: &HookRow| self.hook(i, h);
        self.rows_of(&lists.hooks, "hooks", card, buttons, ("saveHooks", Listed::SaveHooks))
    }

    fn hook(&self, i: usize, h: &HookRow) -> El<Msg> {
        let word = |key: &str| self.word(&format!("settings.hooks.{key}"));
        let named = |key: &str| self.w.say(&format!("settings.hooks.{key}"), &[("n", (i + 1).into())]);
        let part = move |p: HookPart| list(Listed::Hook(i, p));
        let id = |what: &str| format!("hook-{i}-{what}");
        let choices = EVENTS.map(|(e, key)| (self.word(key), part(HookPart::Event(e))));
        let at = EVENTS.iter().position(|e| e.0 == h.event).unwrap_or(0);
        let when = self.select(named("hookWhen"), choices.into(), at).key(id("when")).px(10.0);
        let when = col().grow().align(Align::Stretch).child(when);
        let bin = self.bin(id("remove"), named("removeHook"), list(Listed::RemoveHook(i)));
        let tools = (h.event != HookEvent::TurnEnd).then(|| {
            self.mono(id("tools"), &h.tools, named("hookTools"), word("toolsEmptyForAll"))
                .on_input(move |s| part(HookPart::Tools(s)))
        });
        let command = self
            .mono(id("command"), &h.command, named("hookCommand"), word("commandEGNpx"))
            .on_input(move |s| part(HookPart::Command(s)));
        let timeout = self
            .blank(&h.timeout, named("hookTimeoutInSeconds"), word("timeoutInSeconds60"))
            .key(id("timeout"))
            .on_input(move |s| part(HookPart::Timeout(s)));
        let timeout = if self.narrow { timeout } else { row().child(timeout.w(224.0)) };
        let mut parts = vec![row().gap(8.0).child(when).child(bin)];
        parts.extend(tools);
        parts.extend([command, timeout]);
        self.card_of(parts)
    }

    pub(crate) fn servers(&self, lists: &Lists) -> El<Msg> {
        let mut buttons = vec![
            self.pictured(Pic::Plus, "settings.mcp.addServer", 6.0, list(Listed::AddServer(None)))
                .key("add-server"),
        ];
        buttons.extend(lists.servers.examples.iter().enumerate().map(|(i, s)| {
            let key = match s.kind {
                McpKind::Stdio => "settings.mcp.examples.local",
                McpKind::Http => "settings.mcp.examples.remote",
            };
            self.press(self.word(key), list(Listed::AddServer(Some(i))))
                .key(format!("example-server-{i}"))
        }));
        let card = |i: usize, s: &McpRow| {
            // Only a saved server can sign in: the host reads its address from what is saved.
            let same = |r: &&RemoteServer| r.name == s.name && r.url.0 == s.url.0.trim();
            self.server(i, s, lists.remote.iter().find(same))
        };
        self.rows_of(&lists.servers, "mcp", card, buttons, ("saveServers", Listed::SaveServers))
    }

    fn server(&self, i: usize, s: &McpRow, saved: Option<&RemoteServer>) -> El<Msg> {
        let word = |key: &str| self.word(&format!("settings.mcp.{key}"));
        let named = |key: &str| self.w.say(&format!("settings.mcp.{key}"), &[("n", (i + 1).into())]);
        let part = move |p: ServerPart| list(Listed::Server(i, p));
        let id = |what: &str| format!("server-{i}-{what}");
        let local = s.kind == McpKind::Stdio;
        let name = self
            .blank(&s.name, named("mcpServerName"), word("nameEGGithub"))
            .key(id("name"))
            .grow()
            .min_w(0.0)
            .on_input(move |s| part(ServerPart::Name(s)));
        let kinds = [(McpKind::Stdio, "localProgram"), (McpKind::Http, "remoteUrl")];
        let kinds = kinds.map(|(k, key)| (word(key), part(ServerPart::Kind(k))));
        let kind = self
            .select(named("mcpServerKind"), kinds.into(), usize::from(!local))
            .key(id("kind"))
            .px(10.0);
        let bin = self.bin(id("remove"), named("removeMcpServer"), list(Listed::RemoveServer(i)));
        let mut parts = vec![row().gap(8.0).child(name).child(kind).child(bin)];
        if local {
            parts.push(
                self.mono(id("command"), &s.command, named("mcpServerCommand"), word("commandEGNpx"))
                    .on_input(move |s| part(ServerPart::Command(s))),
            );
            parts.push(
                self.mono(id("args"), &s.args, named("mcpServerArguments"), word("argumentsEGY"))
                    .on_input(move |s| part(ServerPart::Args(Typed(s)))),
            );
        } else {
            parts.push(
                self.mono(id("url"), &s.url.0, named("mcpServerUrl"), word("httpsExampleComMcp"))
                    .on_input(move |s| part(ServerPart::Url(Typed(s)))),
            );
            parts.extend(saved.map(|r| self.signing_in(&r.name, r.signed_in, r.needs_sign_in)));
        }
        let (kind, hint) = if local {
            ("stdio", "environmentOnePerLine")
        } else {
            ("http", "headersOnePerLine")
        };
        let what = self
            .w
            .say("settings.mcp.mcpServer", &[("n", (i + 1).into()), ("kind", kind.into())]);
        parts.push(
            self.mono(id("secrets"), &s.secrets.0, what, word(hint))
                .multiline()
                .min_h(59.0)
                .on_input(move |s| part(ServerPart::Secrets(Typed(s)))),
        );
        parts.push(small(self.t, word("valuesAreEncryptedWith")));
        self.card_of(parts)
    }
}
