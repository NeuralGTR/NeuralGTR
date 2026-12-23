//! Settings, Models: the user's own providers, and how models are used. What is typed and chosen here, and what it tells the
//! host; `models_settings_view.rs` draws it. A key goes to the host once and is dropped here.

use std::collections::HashMap;
use std::path::PathBuf;

use everglass::prelude::*;
use ngtr_chat::{
    COMMAND, ChatCommand, ChatState, Connection, Kept, Key as Secret, ProviderDraft, ProviderKind, ProviderList, ProviderTest,
};
use serde_json::{Map, Value, json};

use crate::chats::{Act, Asked};
use crate::chats_settings::{Setting, Typed};
use crate::desk::{Msg, Out, Tag};
use crate::local_models::{Here, OnComputer};
use crate::presets_settings::{Presets, Saved};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Part {
    /// On this computer.
    #[default]
    Local,
    /// The user's other computers, whose models are used here.
    Computers,
    Providers,
    /// Connections shared with other accounts, where the service has them.
    Shared,
    Presets,
    Preferences,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Slot {
    /// What is looked for in the providers.
    Query,
    Address,
    Key,
    Name,
    Models,
    Headers,
    /// Spending limits.
    Chat,
    Day,
    /// Of the model being set up: the text ones are saved as they are typed, the numbers when they are done.
    Alias,
    Prompt,
    /// Raw request fields, as JSON.
    Extra,
    Temperature,
    TopP,
    Length,
}

impl Slot {
    /// The option of a model it is, by its name in `ModelOptions`.
    fn option(self) -> Option<&'static str> {
        Some(match self {
            Slot::Alias => "alias",
            Slot::Prompt => "systemPrompt",
            Slot::Extra => "extra",
            Slot::Temperature => "temperature",
            Slot::TopP => "topP",
            Slot::Length => "maxTokens",
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub enum Models {
    Part(Part),
    Type(Slot, Typed),
    /// Done typing.
    Keep(Slot),
    /// A form for this kind of provider, or for changing a connection.
    Add(ProviderKind),
    Change(Connection),
    Cancel,
    Advanced,
    /// Whether the account keeps it.
    InAccount(bool),
    Test,
    Save,
    Remove(String, Kept),
    Helper(String),
    /// The model being set up; empty is none.
    SetUp(String),
    Effort(Option<String>),
    Clear,
    /// The setup file: whether the keys go in it, asking where, and the place picked.
    WithKeys(bool),
    Export,
    ExportTo(Vec<PathBuf>),
    Import,
    ImportFrom(Vec<PathBuf>),
    /// On this computer.
    Here(Here),
    Preset(Saved),
}

/// The form of a connection.
pub(crate) struct Form {
    pub kind: ProviderKind,
    /// The one being changed.
    pub was: Option<Connection>,
    pub place: Kept,
    pub advanced: bool,
    pub test: Option<ProviderTest>,
    pub trouble: Option<String>,
    /// A test or a save is on its way.
    pub busy: bool,
}

#[derive(Default)]
pub(crate) struct ModelsSetup {
    pub part: Part,
    pub list: Option<ProviderList>,
    pub form: Option<Form>,
    pub trouble: Option<String>,
    pub model: String,
    /// What is wrong with its raw request fields.
    pub extra: Option<String>,
    pub with_keys: bool,
    /// What came of the setup file; whether it went well.
    pub file: Option<(bool, String)>,
    pub local: OnComputer,
    pub presets: Presets,
    typed: HashMap<Slot, Typed>,
}

fn ask(asked: Asked, command: ChatCommand, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
}

/// The two settings a piece of is changed here, as they are, and whether the account can keep connections.
pub(crate) struct Was {
    pub options: Value,
    pub limits: Value,
    pub account: bool,
    /// How many characters the name and the instructions of a local model of the user's own can have.
    pub own: (usize, usize),
}

/// Changes one setting, as [`Setting::Set`] does.
pub(crate) type Set<'a> = &'a mut dyn FnMut(&'static str, Value);

impl ModelsSetup {
    pub fn typed(&self, b: Slot) -> Option<&str> {
        self.typed.get(&b).map(|t| t.0.as_str())
    }

    pub fn load(&self, out: &dyn Fn(Out)) {
        ask(Asked::Providers, ChatCommand::Providers, out);
    }

    fn close_form(&mut self) {
        self.form = None;
        for b in [Slot::Address, Slot::Key, Slot::Name, Slot::Models, Slot::Headers] {
            self.typed.remove(&b);
        }
    }

    fn draft(&self) -> Option<ProviderDraft> {
        let form = self.form.as_ref()?;
        let text = |b| self.typed(b).unwrap_or_default().to_owned();
        Some(ProviderDraft {
            id: form.was.as_ref().map(|c| c.id.clone()),
            kind: form.kind.kind.clone(),
            label: text(Slot::Name),
            base_url: text(Slot::Address),
            key: Secret(text(Slot::Key)),
            models: text(Slot::Models),
            headers: Secret(text(Slot::Headers)),
            place: form.place,
            was: form.was.as_ref().map(|c| c.place),
        })
    }

    pub fn replied(&mut self, asked: &Asked, reply: Result<Value, String>, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match (asked, reply) {
            (Asked::Providers, reply) => match reply.and_then(|v| serde_json::from_value::<ProviderList>(v).map_err(|e| e.to_string())) {
                Ok(list) => {
                    self.trouble = list.error.clone();
                    self.list = Some(list);
                }
                Err(error) => self.trouble = Some(error),
            },
            (Asked::Tested, reply) => {
                if let Some(form) = &mut self.form {
                    form.busy = false;
                    let read = |v| serde_json::from_value(v).map_err(|e| e.to_string());
                    form.test = Some(reply.and_then(read).unwrap_or_else(|error| ProviderTest {
                        ok: false,
                        models: Vec::new(),
                        error: Some(error),
                    }));
                }
            }
            (Asked::ProviderSaved, Ok(_)) => {
                self.close_form();
                self.load(out);
            }
            (Asked::ProviderSaved, Err(error)) => match &mut self.form {
                Some(form) => (form.busy, form.trouble) = (false, Some(error)),
                None => self.trouble = Some(error),
            },
            (Asked::Extra(text), reply) => {
                // Not what is typed by now: its own answer is on its way.
                if self.typed(Slot::Extra).is_none_or(|now| now == text) {
                    self.extra = reply.unwrap_or_else(|e| json!(e)).as_str().map(str::to_owned);
                }
            }
            (Asked::SetupFile, Ok(said)) => {
                self.file = said.as_str().map(|s| (true, s.to_owned()));
                self.load(out);
            }
            (Asked::SetupFile, Err(error)) => self.file = Some((false, error)),
            (asked, reply) => self.local.replied(asked, reply, out, cx),
        }
    }

    /// What was typed and not saved yet, as leaving a field on the website saves it.
    pub fn keep_typed(&mut self, was: &Was, set: Set) {
        for b in [Slot::Chat, Slot::Day, Slot::Temperature, Slot::TopP, Slot::Length] {
            self.keep(b, was, set);
        }
    }

    fn keep(&mut self, b: Slot, was: &Was, set: Set) {
        let Some(Typed(text)) = self.typed.remove(&b) else { return };
        if let Some(name) = b.option() {
            let number = text.trim().parse::<f64>().ok().filter(|n| n.is_finite());
            let whole = b == Slot::Length;
            return self.option(
                name,
                number.map(|n| if whole { json!(n.round() as i64) } else { json!(n) }),
                &was.options,
                set,
            );
        }
        let name = if b == Slot::Chat { "chat" } else { "day" };
        let amount = text.trim().trim_start_matches('$').parse::<f64>().ok();
        let amount = amount.filter(|n| n.is_finite() && *n > 0.0).map(|n| (n * 100.0).round() / 100.0);
        let mut all = was.limits.as_object().cloned().unwrap_or_default();
        put(&mut all, name, amount.map(|a| json!(a)));
        set("spendLimits", if all.is_empty() { Value::Null } else { Value::Object(all) });
    }

    /// One option of the model being set up; none takes it off.
    fn option(&self, name: &str, value: Option<Value>, options: &Value, set: Set) {
        if self.model.is_empty() {
            return;
        }
        let mut all = options.as_object().cloned().unwrap_or_default();
        let mut one = all.get(&self.model).and_then(Value::as_object).cloned().unwrap_or_default();
        put(&mut one, name, value);
        put(&mut all, &self.model, (!one.is_empty()).then_some(Value::Object(one)));
        set("modelOptions", Value::Object(all));
    }

    pub fn act(&mut self, what: Models, was: &Was, out: &dyn Fn(Out), cx: &mut Cx<Msg>, set: Set) {
        let options = &was.options;
        match what {
            Models::Part(part) => {
                self.keep_typed(was, set);
                self.part = part;
            }
            Models::Type(b, Typed(text)) => {
                if let Some(form) = self.form.as_mut().filter(|_| b != Slot::Query) {
                    form.trouble = None;
                }
                if let (Some(name), Slot::Alias | Slot::Prompt | Slot::Extra) = (b.option(), b) {
                    self.option(name, (!text.is_empty()).then(|| json!(text)), options, set);
                }
                if b == Slot::Extra {
                    self.check(text.clone(), out);
                }
                self.typed.insert(b, Typed(text));
            }
            Models::Keep(b) => self.keep(b, was, set),
            Models::Add(kind) => {
                self.close_form();
                self.trouble = None;
                self.typed.insert(Slot::Address, Typed(kind.base_url.clone()));
                let first = if kind.editable_url { "provider-address" } else { "provider-key" };
                self.form = Some(Form {
                    kind,
                    was: None,
                    place: if was.account { Kept::Account } else { Kept::Device },
                    advanced: false,
                    test: None,
                    trouble: None,
                    busy: false,
                });
                cx.focus(first);
            }
            Models::Change(c) => {
                let kinds = self.list.as_ref().map(|l| l.kinds.as_slice()).unwrap_or_default();
                let Some(kind) = kinds.iter().find(|k| k.kind == c.kind).cloned() else {
                    return;
                };
                self.close_form();
                let texts = [
                    (Slot::Address, c.base_url.clone()),
                    (Slot::Name, c.label.clone()),
                    (Slot::Models, c.models.join(", ")),
                ];
                self.typed.extend(texts.map(|(b, t)| (b, Typed(t))));
                self.form = Some(Form {
                    kind,
                    place: c.place,
                    was: Some(c),
                    advanced: false,
                    test: None,
                    trouble: None,
                    busy: false,
                });
                cx.focus("provider-key");
            }
            Models::Cancel => self.close_form(),
            Models::Advanced => {
                if let Some(form) = &mut self.form {
                    form.advanced = !form.advanced;
                }
            }
            Models::InAccount(on) => {
                if let Some(form) = &mut self.form {
                    form.place = if on { Kept::Account } else { Kept::Device };
                }
            }
            Models::Test | Models::Save => {
                let Some(draft) = self.draft() else { return };
                let Some(form) = self.form.as_mut().filter(|f| !f.busy) else {
                    return;
                };
                (form.busy, form.test, form.trouble) = (true, None, None);
                if matches!(what, Models::Test) {
                    ask(Asked::Tested, ChatCommand::ProviderTest(draft), out);
                } else {
                    ask(Asked::ProviderSaved, ChatCommand::ProviderSave(draft), out);
                }
            }
            Models::Remove(id, place) => {
                self.trouble = None;
                ask(Asked::ProviderSaved, ChatCommand::ProviderRemove { id, place }, out);
            }
            // Its own part has it (`Setup::act`).
            Models::Preset(_) => {}
            Models::Here(what) => self.local.act(what, was.own, out, cx),
            Models::Helper(id) => set("helperModel", json!(id)),
            Models::SetUp(id) => {
                self.keep_typed(was, set);
                self.forget_options();
                let kept = options[&id]["extra"].as_str().unwrap_or_default().to_owned();
                self.model = id;
                self.check(kept, out);
            }
            Models::WithKeys(on) => self.with_keys = on,
            Models::Export => {
                let ask = FileAsk {
                    title: String::new(),
                    what: FileKind::Save("neuralgtr-models.json".to_owned()),
                    endings: vec!["json".to_owned()],
                    folder: None,
                };
                cx.ask_files(ask, |paths| go(Models::ExportTo(paths)));
            }
            Models::Import => {
                let ask = FileAsk {
                    title: String::new(),
                    what: FileKind::One,
                    endings: vec!["json".to_owned()],
                    folder: None,
                };
                cx.ask_files(ask, |paths| go(Models::ImportFrom(paths)));
            }
            Models::ExportTo(paths) | Models::ImportFrom(paths) if paths.is_empty() => {}
            Models::ExportTo(paths) => {
                self.file = None;
                let path = paths[0].to_string_lossy().into_owned();
                let keys = self.with_keys;
                ask(Asked::SetupFile, ChatCommand::ModelsSetupExport { keys, path }, out);
            }
            Models::ImportFrom(paths) => {
                self.file = None;
                let path = paths[0].to_string_lossy().into_owned();
                ask(Asked::SetupFile, ChatCommand::ModelsSetupImport { path }, out);
            }
            Models::Effort(level) => self.option("reasoningEffort", level.map(|l| json!(l)), options, set),
            Models::Clear => {
                self.forget_options();
                let mut all = options.as_object().cloned().unwrap_or_default();
                all.remove(&self.model);
                set("modelOptions", Value::Object(all));
            }
        }
    }

    fn check(&mut self, text: String, out: &dyn Fn(Out)) {
        self.extra = None;
        if !text.trim().is_empty() {
            ask(Asked::Extra(text.clone()), ChatCommand::ModelsExtraCheck { text }, out);
        }
    }

    fn forget_options(&mut self) {
        self.extra = None;
        self.typed.retain(|b, _| b.option().is_none());
    }
}

/// Connections can be kept in the account: signed in, and not turned off in Your data.
pub(crate) fn keeps(state: &ChatState) -> bool {
    state.account.status == ngtr_chat::AccountStatus::SignedIn && !state.account.off.iter().any(|o| o == "providers")
}

fn put(all: &mut Map<String, Value>, name: &str, value: Option<Value>) {
    match value {
        Some(v) => {
            all.insert(name.to_owned(), v);
        }
        None => {
            all.remove(name);
        }
    }
}

pub(crate) fn go(what: Models) -> Msg {
    Msg::Chat(Act::Setting(Setting::Models(what)))
}
