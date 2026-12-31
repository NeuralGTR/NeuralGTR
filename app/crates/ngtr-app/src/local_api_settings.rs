//! The local API for other apps, and the coding tools `ngtr launch`
//! starts through it. Its key is asked for only to show or copy it.

use everglass::prelude::*;
use ngtr_chat::{ApiKeys, ApiState, ChatCommand, Extra, LocalApi};
use serde_json::{Value, json};

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::local_models::{Ask, Here, Question, ask, here};
use crate::local_models_view::{small, title};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;

/// How many tools show before **Show all**.
const FIRST: usize = 6;

/// One of the three things that have the key in them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Secret {
    Key,
    OpenAi,
    Anthropic,
}

impl Secret {
    fn of(self, keys: &ApiKeys) -> &str {
        match self {
            Secret::Key => &keys.key.0,
            Secret::OpenAi => &keys.openai.0,
            Secret::Anthropic => &keys.anthropic.0,
        }
    }
    fn id(self) -> &'static str {
        match self {
            Secret::Key => "key",
            Secret::OpenAi => "openai",
            Secret::Anthropic => "anthropic",
        }
    }
}

#[derive(Debug, Clone)]
pub enum Api {
    Change(&'static str, Value),
    Port(Typed),
    Pages(Typed),
    /// Shows the key, or covers it.
    Show(bool),
    NewKey,
    CopySecret(Secret),
    Copy(String, String),
    /// Copied long enough ago to stop saying so.
    Copied(u32),
    AllTools,
}

#[derive(Default)]
pub(crate) struct ApiForm {
    /// The key, while it is shown.
    keys: Option<ApiKeys>,
    /// As typed; none shows what is saved.
    port: Option<String>,
    pages: Option<String>,
    trouble: Option<String>,
    all: bool,
    pub copied: Option<String>,
    copies: u32,
}

impl ApiForm {
    pub fn turn(on: bool) -> Msg {
        go(Api::Change("on", json!(on)))
    }

    pub fn act(&mut self, what: Api, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Api::Change(name, to) => {
                self.trouble = None;
                let change = Extra::from_iter([(name.to_owned(), to)]);
                ask(Ask::Api, ChatCommand::LocalApi { change }, out);
            }
            Api::Port(Typed(s)) => self.port = Some(s.chars().filter(char::is_ascii_digit).take(5).collect()),
            Api::Pages(Typed(s)) => self.pages = Some(s),
            Api::Show(true) => ask(Ask::ShowKey, ChatCommand::LocalApiKey, out),
            Api::Show(false) => self.keys = None,
            Api::NewKey => {
                self.trouble = None;
                ask(Ask::Api, ChatCommand::LocalApiNewKey, out);
            }
            Api::CopySecret(what) => ask(Ask::CopyKey(what), ChatCommand::LocalApiKey, out),
            Api::Copy(id, words) => self.copy(id, words, cx),
            Api::Copied(at) if at == self.copies => self.copied = None,
            Api::Copied(_) => {}
            Api::AllTools => self.all = !self.all,
        }
    }

    fn copy(&mut self, id: String, words: String, cx: &mut Cx<Msg>) {
        cx.copy(words);
        self.copied = Some(id);
        self.copies += 1;
        cx.after(1.5, go(Api::Copied(self.copies)));
    }

    pub fn replied(&mut self, asked: &Ask, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let keys = |v| serde_json::from_value::<ApiKeys>(v).map_err(|e| e.to_string());
        match (asked, reply) {
            (Ask::Api, Ok(_)) => {
                (self.port, self.pages) = (None, None);
                // The key shown may be another now, and so may the address beside it.
                if self.keys.is_some() {
                    ask(Ask::ShowKey, ChatCommand::LocalApiKey, out);
                }
            }
            (Ask::ShowKey, Ok(v)) => match keys(v) {
                Ok(keys) => self.keys = Some(keys),
                Err(error) => self.trouble = Some(error),
            },
            (Ask::CopyKey(what), Ok(v)) => match keys(v) {
                Ok(keys) => self.copy(what.id().to_owned(), what.of(&keys).to_owned(), cx),
                Err(error) => self.trouble = Some(error),
            },
            (_, Err(error)) => self.trouble = Some(error),
            _ => {}
        }
    }
}

fn go(what: Api) -> Msg {
    here(Here::Api(what))
}

/// Copies this, and says so at the button of this id.
pub(crate) fn copy(id: &str, words: &str) -> Msg {
    go(Api::Copy(id.to_owned(), words.to_owned()))
}

impl Page<'_> {
    fn api_word(&self, key: &str) -> String {
        self.word(&format!("localModels.api.{key}"))
    }
    fn tools_word(&self, key: &str) -> String {
        self.word(&format!("localModels.launchTools.{key}"))
    }

    /// A value with a button that copies it (`Copyable`).
    fn copyable(&self, id: &str, shown: &str, label: &str, press: Msg) -> El<Msg> {
        let t = self.t;
        let copied = self.on().api.copied.as_deref() == Some(id);
        let name = self.w.say("localModels.api.copy", &[("what", label.into())]);
        let words = text(shown).mono().font_size(13.0).line_height(1.5).selectable(true).fixed();
        row()
            .gap(8.0)
            .py(4.0)
            .pe(4.0)
            .ps(12.0)
            .radius(12.0)
            .border(1.0, t.border)
            .fill(hover(t).with_alpha(0.4))
            .child(row().scroll_x().grow().child(words))
            .child(
                round(t, if copied { Pic::Check } else { Pic::Copy }, 15.0, name, press)
                    .size(36.0, 36.0)
                    .key(format!("copy-{id}")),
            )
    }

    /// A row of the card (`Row`), with a line above it.
    fn api_row(&self, name: &str, below: bool, control: El<Msg>) -> Vec<El<Msg>> {
        let (words, hint) = (self.api_word(name), self.api_word(&format!("{name}Hint")));
        let line = if below {
            self.tall(words, Some(hint), control)
        } else {
            self.line(words, Some(hint), control)
        };
        vec![ui::divider(self.t), line.py(16.0)]
    }

    pub(crate) fn local_api(&self, api: &LocalApi) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let form = &self.on().api;
        let failed = matches!(api.state, ApiState::Failed { .. });
        let note = match &api.state {
            ApiState::On { .. } => w.say("localModels.api.state.on", &[("url", (&api.url).into())]),
            ApiState::Starting { .. } => self.api_word("state.starting"),
            ApiState::Failed { port, error, .. } if error == "in-use" => {
                w.say("localModels.api.state.inUse", &[("port", (&port.to_string()).into())])
            }
            ApiState::Failed { detail, .. } => w.say("localModels.api.state.failed", &[("error", detail.into())]),
            ApiState::Off => self.api_word("state.off"),
        };
        let note = api.on.then(|| {
            let note = text(note).font_size(13.0).line_height(20.0 / 13.0).role(Role::Status);
            col()
                .align(Align::Stretch)
                .pt(2.0)
                .child(note.color(if failed { t.danger } else { t.muted }))
        });
        let what = self.what(self.api_word("title"), Some(self.api_word("hint"))).maybe(note);
        let switch = self
            .switch(api.on, self.api_word("title"), go(Api::Change("on", json!(!api.on))))
            .key("api-on");
        let head = if self.narrow {
            col().align(Align::Stretch).gap(12.0).child(what).child(row().child(switch))
        } else {
            row().justify(Justify::Between).gap(32.0).child(what.grow()).child(switch)
        };
        let mut rows = vec![head.py(16.0)];
        if !api.keychain {
            rows.push(small(t, self.api_word("keychain")).pb(12.0));
        }
        if api.on {
            let shown = form.keys.as_ref().unwrap_or(&api.masked);
            let secret =
                |what: Secret, label: &str| self.copyable(what.id(), what.of(shown), &self.api_word(label), go(Api::CopySecret(what)));
            let copy = go(Api::Copy("address".to_owned(), api.url.clone()));
            let address = self.copyable("address", &api.url, &self.api_word("address"), copy);
            rows.extend(self.api_row("address", true, address));

            let open = form.keys.is_some();
            let show = self.press(self.api_word(if open { "hideKey" } else { "showKey" }), go(Api::Show(!open)));
            let words = self.api_word("newKey");
            let sure = Question(self.api_word("newKeyConfirm"), words.clone(), go(Api::NewKey));
            let new = self.press(words, here(Here::Sure(Some(Box::new(sure)))));
            let buttons = row().wrap().gap(8.0).child(show.key("api-show")).child(new.key("api-new-key"));
            let key = col()
                .align(Align::Stretch)
                .gap(12.0)
                .child(secret(Secret::Key, "key"))
                .child(buttons);
            rows.extend(self.api_row("key", true, key));

            let setup = col()
                .align(Align::Stretch)
                .gap(12.0)
                .child(small(t, self.api_word("openai")))
                .child(secret(Secret::OpenAi, "openai"))
                .child(small(t, self.api_word("anthropic")))
                .child(secret(Secret::Anthropic, "anthropic"))
                .child(small(t, self.api_word("setupModels")));
            rows.extend(self.api_row("setup", true, setup));

            let saved = api.port.to_string();
            let typed = form.port.as_ref().unwrap_or(&saved);
            let port = self
                .blank(typed, self.api_word("port"), String::new())
                .key("api-port")
                .w(96.0)
                .on_input(|s| go(Api::Port(Typed(s))));
            let changed = typed.parse::<u32>().ok().filter(|n| *n != api.port);
            let save = |to: Msg| self.press(self.api_word("save"), to);
            let port = row()
                .gap(8.0)
                .child(port)
                .maybe(changed.map(|n| save(go(Api::Change("port", json!(n)))).key("api-port-save")));
            rows.extend(self.api_row("port", false, port));

            let saved = api.origins.join("\n");
            let typed = form.pages.as_ref().unwrap_or(&saved);
            let pages = self
                .blank(typed, self.api_word("pages"), self.api_word("pagesPlaceholder"))
                .key("api-pages")
                .mono()
                .font_size(13.0)
                .multiline()
                .min_h(62.0)
                .max_h(240.0)
                .on_input(|s| go(Api::Pages(Typed(s))));
            let changed = (typed.trim() != saved).then(|| {
                let to = typed.split('\n').collect::<Vec<_>>();
                row().child(save(go(Api::Change("origins", json!(to)))).key("api-pages-save"))
            });
            let pages = col().align(Align::Stretch).gap(12.0).child(pages).maybe(changed);
            rows.extend(self.api_row("pages", true, pages));
        }
        let trouble = form
            .trouble
            .as_ref()
            .map(|e| say(e.clone()).color(t.danger).role(Role::Alert).pb(16.0));
        let card = self
            .boxed()
            .key("local-api")
            .px(if self.narrow { 16.0 } else { 20.0 })
            .children(rows)
            .maybe(trouble);
        col().align(Align::Stretch).gap(28.0).child(card).child(self.launch_tools(api))
    }

    /// A command to run in a terminal, with a button that copies it.
    fn command(&self, words: &str) -> El<Msg> {
        let t = self.t;
        let id = format!("$ {words}");
        let copied = self.on().api.copied.as_ref() == Some(&id);
        let name = if copied {
            self.word("ui.copyButton.copied")
        } else {
            self.w.say("localModels.launchTools.copy", &[("command", words.into())])
        };
        let size = if self.narrow { 40.0 } else { 36.0 };
        let copy = row()
            .fixed()
            .center()
            .size(size, size)
            .radius(8.0)
            .hover_fill(hover(t))
            .target()
            .label(name)
            .on_press(go(Api::Copy(id.clone(), words.to_owned())))
            .key(id)
            .color(t.muted)
            .hover_color(t.text)
            .child(pic(if copied { Pic::Check } else { Pic::Copy }, 14.0));
        let words = text(words).mono().font_size(13.0).line_height(1.5).selectable(true);
        row()
            .gap(4.0)
            .ps(12.0)
            .radius(8.0)
            .border(1.0, t.border)
            .fill(hover(t).with_alpha(0.4))
            .child(words.py(6.0).grow())
            .child(copy)
    }

    fn launch_tools(&self, api: &LocalApi) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let all = self.on().api.all;
        let said = |words: String| text(words).font_size(13.0).line_height(20.0 / 13.0);
        let first = (!matches!(api.state, ApiState::On { .. })).then(|| {
            let words = said(self.tools_word("turnOnFirst")).color(t.muted).role(Role::Status);
            col().align(Align::Stretch).child(words.py(12.0)).child(ui::divider(t))
        });
        let way = |key: &str, command: &str| {
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .child(said(self.tools_word(key)))
                .child(self.command(command))
        };
        let ways = col()
            .align(Align::Stretch)
            .gap(16.0)
            .py(16.0)
            .child(way("getNgtr", &api.install))
            .child(way("pickInTerminal", &api.picker));
        let tools = api.tools.iter().take(if all { usize::MAX } else { FIRST }).map(|tool| {
            let about = w.say("localModels.launchTools.about", &[("tool", (&tool.id).into())]);
            col()
                .align(Align::Stretch)
                .justify(Justify::Between)
                .gap(8.0)
                .py(12.0)
                .child(
                    col()
                        .align(Align::Stretch)
                        .child(say(tool.name.clone()).weight(500.0))
                        .child(said(about).color(t.muted)),
                )
                .child(self.command(&tool.command))
        });
        let columns = if self.narrow { 1 } else { 2 };
        let mut tools: Vec<El<Msg>> = tools.collect();
        let mut lines = col().align(Align::Stretch);
        while !tools.is_empty() {
            let rest = tools.split_off(columns.min(tools.len()));
            lines = lines.child(grid(columns).gap(24.0).children(tools));
            tools = rest;
        }
        let more = if all {
            self.tools_word("showLess")
        } else {
            w.say("localModels.launchTools.showAll", &[("count", api.tools.len().into())])
        };
        let more = style::outline(t, more, go(Api::AllTools)).expanded(all).key("all-tools");
        let head = col()
            .align(Align::Stretch)
            .gap(2.0)
            .px(4.0)
            .child(title(self.tools_word("title")))
            .child(small(t, self.tools_word("hint")));
        let card = self
            .boxed()
            .px(if self.narrow { 16.0 } else { 20.0 })
            .maybe(first)
            .child(ways)
            .child(ui::divider(t))
            .child(lines)
            .child(row().pt(4.0).pb(16.0).child(more));
        col().align(Align::Stretch).gap(8.0).child(head).child(card)
    }
}
