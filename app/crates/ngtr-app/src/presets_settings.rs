//! Settings, Models, Presets (`web/src/components/chat/presets-settings.tsx`): models saved under a name of their own. The
//! host keeps them, by the rules of `web/src/lib/models/presets.ts`.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Extra, KnowledgeBase, Preset};
use serde_json::{Value, json};

use crate::chats::Asked;
use crate::chats_settings::ask;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::knowledge_settings::small;
use crate::models_settings::{Models, go as models};
use crate::style::{self, Pic, pic};
use crate::view::round;

/// `MAX_PRESETS`, `MAX_PRESET_NAME` and `MAX_PRESET_INSTRUCTIONS`
const MOST: usize = 50;
const NAME: usize = 40;
const WORDS: usize = 8_000;

#[derive(Debug, Clone)]
pub enum Saved {
    /// A form for a new one with this model, or for this one.
    New(String),
    Edit(String),
    Remove(String),
    Name(String),
    Model(String),
    Instructions(String),
    Temperature(String),
    Length(String),
    /// Of the options and switches, by its name in `ModelPreset`; null leaves it as the model or the composer has it.
    Set(&'static str, Value),
    /// Searches this knowledge base, or not.
    Base(String),
    Cancel,
    Save,
}

/// The form of a preset.
#[derive(Default)]
struct Form {
    preset: Preset,
    /// The two numbers as they are typed.
    temperature: String,
    length: String,
}

#[derive(Default)]
pub(crate) struct Presets {
    form: Option<Form>,
}

fn go(what: Saved) -> Msg {
    models(Models::Preset(what))
}

fn cut(text: &str, most: usize) -> String {
    text.chars().take(most).collect()
}

fn put(all: &mut Extra, name: &str, value: Value) {
    if value.is_null() || value == json!("") || value == json!([]) {
        all.remove(name);
    } else {
        all.insert(name.to_owned(), value);
    }
}

fn number(typed: &str) -> Value {
    let n = typed.trim().parse::<f64>().ok().filter(|n| n.is_finite());
    n.map_or(Value::Null, |n| if n.fract() == 0.0 { json!(n as i64) } else { json!(n) })
}

impl Presets {
    pub fn act(&mut self, what: Saved, known: &[Preset], out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let run = |command| ask(Asked::Done, command, out);
        match what {
            Saved::New(model) => {
                let preset = Preset {
                    model,
                    ..Preset::default()
                };
                self.form = Some(Form { preset, ..Form::default() });
                cx.focus("preset-name");
            }
            Saved::Edit(id) => {
                let Some(preset) = known.iter().find(|p| p.id == id).cloned() else {
                    return;
                };
                let typed = |name: &str| {
                    preset
                        .extra
                        .get(name)
                        .filter(|v| v.is_number())
                        .map(Value::to_string)
                        .unwrap_or_default()
                };
                self.form = Some(Form {
                    temperature: typed("temperature"),
                    length: typed("maxTokens"),
                    preset,
                });
                cx.focus("preset-name");
            }
            Saved::Remove(id) => {
                self.form.take_if(|f| f.preset.id == id);
                run(ChatCommand::PresetRemove { id });
            }
            Saved::Cancel => self.form = None,
            Saved::Save => {
                let Some(form) = self.form.take_if(|f| f.ready()) else { return };
                let Preset { id, name, model, extra } = form.preset;
                let mut preset = extra;
                put(&mut preset, "id", json!(id));
                put(&mut preset, "name", json!(name));
                put(&mut preset, "model", json!(model));
                put(&mut preset, "temperature", number(&form.temperature));
                put(&mut preset, "maxTokens", number(&form.length));
                run(ChatCommand::PresetSave { preset });
            }
            what => {
                if let Some(form) = &mut self.form {
                    form.change(what);
                }
            }
        }
    }
}

impl Form {
    fn ready(&self) -> bool {
        !self.preset.name.trim().is_empty() && !self.preset.model.is_empty()
    }

    fn change(&mut self, what: Saved) {
        let all = &mut self.preset.extra;
        match what {
            Saved::Name(name) => self.preset.name = cut(&name, NAME),
            Saved::Model(model) => {
                // Another model has other levels.
                all.remove("reasoningEffort");
                self.preset.model = model;
            }
            Saved::Instructions(words) => put(all, "instructions", json!(cut(&words, WORDS))),
            Saved::Temperature(n) => self.temperature = n,
            Saved::Length(n) => self.length = n,
            Saved::Set(name, value) => put(all, name, value),
            Saved::Base(id) => {
                let mut bases = self.bases();
                match bases.iter().position(|b| *b == id) {
                    Some(at) => drop(bases.remove(at)),
                    None => bases.push(id),
                }
                put(&mut self.preset.extra, "knowledge", json!(bases));
            }
            _ => {}
        }
    }

    fn bases(&self) -> Vec<String> {
        let bases = self.preset.extra.get("knowledge").and_then(Value::as_array).into_iter().flatten();
        bases.filter_map(|b| b.as_str().map(str::to_owned)).collect()
    }
}

impl Page<'_> {
    /// A model by its name, and whether it is there.
    fn preset_model(&self, id: &str) -> (String, bool) {
        let there = self.s.models.iter().any(|m| m.id == id);
        let name = self.s.model_names.get(id).map_or(id, |n| &n.title);
        if there {
            (name.to_owned(), true)
        } else {
            (self.w.say("settings.models.presets.modelGone", &[("model", name.into())]), false)
        }
    }

    pub(crate) fn presets(&self) -> El<Msg> {
        let t = self.t;
        let known = self.s.settings.presets.as_deref().unwrap_or_default();
        let form = self.setup().models.presets.form.as_ref();
        let intro = say(self.word("settings.models.presets.intro")).color(t.muted);
        let none = (known.is_empty() && form.is_none()).then(|| {
            let none = say(self.word("settings.models.presets.none")).color(t.muted);
            row().py(16.0).child(none)
        });
        let rows = known.iter().enumerate().map(|(i, p)| {
            let edge = (i > 0).then(|| ui::divider(t));
            col().align(Align::Stretch).role(Role::ListItem).maybe(edge).child(self.preset(p))
        });
        let list = (!known.is_empty()).then(|| col().align(Align::Stretch).role(Role::List).children(rows));
        let new = form.is_none().then(|| {
            let press = go(Saved::New(self.s.settings.model.clone()));
            let new = self
                .pictured(Pic::Plus, "settings.models.presets.new", 6.0, press)
                .key("new-preset")
                .disabled(known.len() >= MOST || self.s.models.is_empty());
            row().py(12.0).child(new)
        });
        let card = col()
            .align(Align::Stretch)
            .px(if self.narrow { 16.0 } else { 20.0 })
            .radius(16.0)
            .border(1.0, t.border)
            .maybe(none)
            .maybe(list)
            .maybe(new);
        // Nothing in it while the first one is made.
        let card = (!known.is_empty() || form.is_none()).then_some(card);
        col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(intro)
            .maybe(card)
            .maybe(form.map(|f| self.preset_form(f)))
    }

    fn preset(&self, p: &Preset) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let icon = |picture, key: &str, press| {
            let name = w.say(key, &[("name", (&p.name).into())]);
            round(t, picture, 16.0, name, go(press)).size(40.0, 40.0)
        };
        let edit = icon(Pic::Edit, "settings.models.presets.edit", Saved::Edit(p.id.clone()));
        let delete = icon(Pic::Trash, "settings.models.presets.delete", Saved::Remove(p.id.clone())).hover_color(t.danger);
        row()
            .key(format!("preset-{}", p.id))
            .min_h(56.0)
            .gap(12.0)
            .py(8.0)
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(say(p.name.clone()).weight(500.0).truncate())
                    .child(small(t, self.preset_model(&p.model).0).truncate()),
            )
            .child(edit)
            .child(delete)
    }

    fn preset_form(&self, f: &Form) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| self.word(&format!("settings.models.presets.{key}"));
        let named = |key: &str, field: El<Msg>| {
            col()
                .align(Align::Stretch)
                .gap(4.0)
                .child(small(t, word(key)).weight(500.0))
                .child(field)
        };
        let field = |key: &str, value: &str, hint: &str, to: fn(String) -> Saved| {
            self.blank(value, word(key), word(hint))
                .key(format!("preset-{key}"))
                .on_input(move |s| go(to(s)))
        };

        let (model, there) = self.preset_model(&f.preset.model);
        let mut choices: Vec<(String, Msg)> = Vec::new();
        if !there {
            let words = if f.preset.model.is_empty() { word("chooseModel") } else { model };
            choices.push((words, go(Saved::Model(f.preset.model.clone()))));
        }
        let first = choices.len();
        choices.extend(self.s.models.iter().map(|m| {
            let name = self.preset_model(&m.id).0;
            let whose = self.s.model_names.get(&m.id).and_then(|n| n.provider.as_ref());
            let words = match whose {
                Some(p) => w.say(
                    "settings.models.presets.modelVia",
                    &[("model", (&name).into()), ("provider", p.into())],
                ),
                None => name,
            };
            (words, go(Saved::Model(m.id.clone())))
        }));
        let on = self.s.models.iter().position(|m| m.id == f.preset.model).map_or(0, |i| i + first);

        let set = |name: &str| f.preset.extra.get(name).cloned().unwrap_or_default();
        let pick = |key: &'static str, name: &'static str, offers: Vec<(String, Value)>| {
            let now = set(name);
            let on = offers.iter().position(|o| o.1 == now).unwrap_or(0);
            let offers = offers.into_iter().map(|(words, v)| (words, go(Saved::Set(name, v)))).collect();
            named(
                key,
                self.select(word(key), offers, on).key(format!("preset-{key}")).min_h(42.0).w_full(),
            )
        };
        let switch = |key, name, yes: &str, no: &str| {
            let offers = vec![(word("leaveAsIs"), Value::Null), (word(yes), json!(true)), (word(no), json!(false))];
            pick(key, name, offers)
        };
        let efforts = self
            .s
            .model_names
            .get(&f.preset.model)
            .map(|n| n.efforts.as_slice())
            .unwrap_or_default();
        let effort = (!efforts.is_empty()).then(|| {
            let mut offers = vec![(word("asTheModel"), Value::Null)];
            offers.extend(efforts.iter().map(|l| (l.clone(), json!(l))));
            pick("effort", "reasoningEffort", offers)
        });

        let model = self.select(word("model"), choices, on).key("preset-model").min_h(42.0).w_full();
        let first = vec![
            named("name", field("name", &f.preset.name, "namePlaceholder", Saved::Name)),
            named("model", model),
        ];
        let mut options = vec![
            named(
                "temperature",
                field("temperature", &f.temperature, "asTheModel", Saved::Temperature),
            ),
            named("maxTokens", field("maxTokens", &f.length, "asTheModel", Saved::Length)),
        ];
        options.extend(effort);
        options.push(switch("think", "think", "on", "off"));
        options.push(switch("search", "webSearch", "searchOn", "searchOff"));
        let words = set("instructions");
        let words = field(
            "instructions",
            words.as_str().unwrap_or_default(),
            "instructionsPlaceholder",
            Saved::Instructions,
        )
        .multiline()
        .spelled()
        .min_h(122.0)
        .max_h(320.0);

        let bases = &self.s.knowledge.bases;
        let chosen = f.bases();
        let knowledge = (!bases.is_empty()).then(|| {
            let on = |id: &str| chosen.iter().any(|c| c == id);
            let rows = bases.iter().map(|b| Choice::of(b, on(&b.id), false));
            named("knowledge", self.knowledge_choices(rows.collect(), &|id| go(Saved::Base(id))))
        });

        let ends = row()
            .gap(8.0)
            .pt(4.0)
            .justify(Justify::End)
            .child(self.press(word("cancel"), go(Saved::Cancel)).key("preset-cancel"))
            .child(
                style::main_button(t, word("save"), go(Saved::Save))
                    .key("preset-save")
                    .disabled(!f.ready()),
            );
        let inside = col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(self.pairs(first))
            .child(named("instructions", words))
            .child(self.pairs(options))
            .maybe(knowledge)
            .child(ends);
        let known = self.s.settings.presets.as_deref().unwrap_or_default();
        let title = if known.iter().any(|p| p.id == f.preset.id) {
            "settings.models.presets.editTitle"
        } else {
            "settings.models.presets.newTitle"
        };
        self.group(Some(title), false, vec![inside])
    }

    /// Fields two a row, or one under the other on a phone.
    fn pairs(&self, fields: Vec<El<Msg>>) -> El<Msg> {
        grid(if self.narrow { 1 } else { 2 }).gap(12.0).children(fields)
    }

    /// The user's knowledge bases to tick (`KnowledgeChoices`): each one's id, name, documents, and whether it is ticked.
    pub(crate) fn knowledge_choices(&self, bases: Vec<Choice>, press: &dyn Fn(String) -> Msg) -> El<Msg> {
        let t = self.t;
        let rows = bases.into_iter().enumerate().map(
            |(
                i,
                Choice {
                    id,
                    name,
                    documents,
                    on,
                    locked,
                },
            )| {
                let edge = (i > 0).then(|| ui::divider(t));
                let documents = if locked {
                    self.w.t("chat.knowledge.fromProject")
                } else {
                    self.w.say("chat.knowledge.documents", &[("count", documents.into())])
                };
                let tick = row()
                    .fixed()
                    .center()
                    .size(16.0, 16.0)
                    .radius(3.0)
                    .border(1.0, if on { t.accent } else { t.muted })
                    .when(on, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0)));
                let line = row()
                    .key(format!("choose-{id}"))
                    .min_h(48.0)
                    .gap(12.0)
                    .px(12.0)
                    .py(8.0)
                    .role(Role::CheckBox)
                    .label(format!("{name} {documents}"))
                    .checked(on)
                    .on_press(press(id.to_owned()))
                    .disabled(locked)
                    .child(tick)
                    .child(
                        col()
                            .grow()
                            .align(Align::Stretch)
                            .child(say(name.to_owned()).truncate())
                            .child(small(t, documents)),
                    );
                col().align(Align::Stretch).maybe(edge).child(line)
            },
        );
        col().align(Align::Stretch).radius(12.0).border(1.0, t.border).children(rows)
    }
}

/// A knowledge base to tick. `locked`: the project of the chat adds it already.
pub(crate) struct Choice<'a> {
    id: &'a str,
    name: &'a str,
    documents: usize,
    on: bool,
    locked: bool,
}

impl<'a> Choice<'a> {
    pub fn of(b: &'a KnowledgeBase, on: bool, locked: bool) -> Self {
        let documents = b.sources.len();
        Choice {
            id: &b.id,
            name: &b.name,
            documents,
            on: on || locked,
            locked,
        }
    }
}
