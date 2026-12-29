//! A local model of the user's own, made on one that is here (`web/src/components/chat/local-custom-editor.tsx`), and
//! trying a model that decides (`TryDecide` in `local-model-try.tsx`).

use std::collections::HashMap;

use everglass::prelude::*;
use ngtr_chat::{Adapter, ChatCommand, CustomDraft, CustomOptions, CustomSave, Decision, Local, LocalModel, OptionLimit, Question, Wanted};
use serde_json::Value;

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::local_models::{Ask, Here, ask, here};
use crate::local_models_view::{lines, small};
use crate::project_dialog::Frame;
use crate::style::{self, GREEN_INK, Pic, hover, pic};
use crate::view::round;

/// The model being made or changed.
#[derive(Debug, Clone, Default)]
pub(crate) struct Editor {
    /// The one being changed, and what it was called.
    id: Option<(String, String)>,
    name: String,
    base: String,
    wants: Option<Wanted>,
    system: String,
    adapter: Option<Adapter>,
    scale: f64,
    /// As typed, so an unfinished number isn't changed under the cursor.
    options: HashMap<String, String>,
    unfolded: bool,
    busy: bool,
    trouble: Option<String>,
}

impl Editor {
    fn new(id: Option<String>, draft: CustomDraft) -> Editor {
        Editor {
            id: id.map(|id| (id, draft.name.clone())),
            name: draft.name,
            base: draft.base.unwrap_or_default(),
            wants: draft.wants,
            system: draft.system,
            adapter: draft.adapter,
            scale: draft.scale,
            unfolded: !draft.options.is_empty(),
            options: draft.options.into_iter().map(|(k, v)| (k, v.to_string())).collect(),
            busy: false,
            trouble: None,
        }
    }

    /// What its base is: the one picked, or a shared model's once it has been downloaded.
    fn base<'a>(&self, l: &'a Local) -> Option<&'a LocalModel> {
        let by = |f: &dyn Fn(&LocalModel) -> bool| bases(l).find(|m| f(m));
        if !self.base.is_empty() {
            return by(&|m| m.id == self.base);
        }
        let repo = self.wants.as_ref()?.repo.as_ref()?;
        by(&|m| m.repo.as_ref() == Some(repo))
    }

    /// The settings as numbers; none when one can't be used (`cleanOptions`).
    fn numbers(&self, limits: &[OptionLimit]) -> Option<CustomOptions> {
        let mut all = CustomOptions::default();
        for limit in limits {
            let typed = self.options.get(&limit.name).map_or("", |s| s.trim());
            if typed.is_empty() {
                continue;
            }
            let n: f64 = typed.replace(',', ".").parse().ok()?;
            if !(limit.min..=limit.max).contains(&n) || (limit.whole && n.fract() != 0.0) {
                return None;
            }
            all.insert(limit.name.clone(), n);
        }
        Some(all)
    }

    /// What **Save** sends, once it can be saved.
    fn ready(&self, l: &Local) -> Option<CustomSave> {
        let name = self.name.trim();
        if self.busy || name.is_empty() {
            return None;
        }
        Some(CustomSave {
            id: self.id.as_ref().map(|i| i.0.clone()),
            name: name.to_owned(),
            base: self.base(l)?.id.clone(),
            system: self.system.clone(),
            options: self.numbers(&l.custom_limits.options)?,
            scale: self.scale,
            // One that was saved with the model has no token: not named, it stays.
            adapter: match &self.adapter {
                None => Some(None),
                Some(a) => a.token.clone().map(Some),
            },
        })
    }
}

/// What a model of the user's own can be made on.
fn bases(l: &Local) -> impl Iterator<Item = &LocalModel> {
    l.models.iter().filter(|m| m.custom.is_none() && m.jobs.iter().any(|j| j == "chat"))
}

/// A model that decides, being tried.
#[derive(Debug, Clone)]
pub struct Trial {
    pub(crate) id: String,
    state: String,
    questions: Vec<(u32, Question)>,
    answers: Vec<(String, Decision)>,
    busy: bool,
    trouble: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Own {
    /// The model to change, and what the fields start with.
    Edit(Option<String>, Box<CustomDraft>),
    /// Asks for a file somebody shared.
    Open,
    Close,
    Name(Typed),
    Base(String),
    /// Downloads this repository, the base of a shared model.
    Get(String),
    System(Typed),
    PickAdapter,
    DropAdapter,
    Scale(f64),
    Unfold,
    Option(String, Typed),
    Save(Box<CustomSave>),
    /// Tries a model, or stops trying it.
    Try(Option<Box<Trial>>),
    State(Typed),
    Add,
    Remove(u32),
    Kind(u32, &'static str),
    Say(u32, Typed),
    Options(u32, Typed),
    Decide,
}

#[derive(Default)]
pub(crate) struct OwnModels {
    pub editor: Option<Editor>,
    pub trial: Option<Trial>,
    /// Which opening of either it is: an answer to an older one is passed over.
    turn: u32,
}

/// At most this many characters of what was typed.
fn cut(Typed(mut text): Typed, most: usize) -> String {
    if let Some((end, _)) = text.char_indices().nth(most) {
        text.truncate(end);
    }
    text
}
/// The labels or levels, one a line.
fn options_of(typed: &str) -> Vec<String> {
    let lines = typed.lines().map(str::trim).filter(|l| !l.is_empty());
    lines.map(str::to_owned).collect()
}

impl OwnModels {
    pub fn act(&mut self, what: Own, limits: (usize, usize), out: &dyn Fn(Out)) {
        match what {
            Own::Edit(id, draft) => {
                self.turn += 1;
                self.editor = Some(Editor::new(id, *draft));
            }
            Own::Open => ask(Ask::Opened, ChatCommand::LocalCustomOpen, out),
            Own::Close => {
                self.turn += 1;
                self.editor = None;
            }
            Own::Try(trial) => {
                self.turn += 1;
                self.trial = trial.map(|t| *t);
            }
            what => {
                self.edit(what.clone(), limits, out);
                self.question(what, out);
            }
        }
    }

    fn edit(&mut self, what: Own, limits: (usize, usize), out: &dyn Fn(Out)) {
        let turn = self.turn;
        let Some(e) = &mut self.editor else { return };
        match what {
            Own::Name(s) => e.name = cut(s, limits.0),
            Own::Base(id) => e.base = id,
            Own::Get(repo) => {
                e.trouble = None;
                let command = ChatCommand::LocalGet {
                    repo,
                    file: None,
                    engine: "llama".to_owned(),
                };
                ask(Ask::Base(turn), command, out);
            }
            Own::System(s) => e.system = cut(s, limits.1),
            Own::PickAdapter if !e.busy => {
                (e.busy, e.trouble) = (true, None);
                ask(Ask::Adapter(turn), ChatCommand::LocalCustomAdapter, out);
            }
            Own::DropAdapter => e.adapter = None,
            Own::Scale(to) => e.scale = to,
            Own::Unfold => e.unfolded = !e.unfolded,
            Own::Option(name, Typed(to)) => {
                e.options.insert(name, to);
            }
            Own::Save(model) if !e.busy => {
                (e.busy, e.trouble) = (true, None);
                ask(Ask::Saved(turn), ChatCommand::LocalCustomSave { model }, out);
            }
            _ => {}
        }
    }

    fn question(&mut self, what: Own, out: &dyn Fn(Out)) {
        let turn = self.turn;
        let Some(trial) = &mut self.trial else { return };
        match what {
            Own::State(s) => trial.state = cut(s, 50_000),
            Own::Add if trial.questions.len() < 20 => {
                let key = trial.questions.iter().map(|q| q.0).max().unwrap_or(0) + 1;
                trial.questions.push((key, blank_question()));
            }
            Own::Remove(key) if trial.questions.len() > 1 => trial.questions.retain(|q| q.0 != key),
            Own::Kind(key, kind) => trial.change(key, |q| q.kind = kind.to_owned()),
            Own::Say(key, s) => trial.change(key, |q| q.ask = cut(s, 2000)),
            Own::Options(key, Typed(s)) => trial.change(key, |q| q.options = s.split('\n').map(str::to_owned).collect()),
            Own::Decide if trial.ready() => {
                (trial.busy, trial.trouble) = (true, None);
                let questions = trial.questions.iter().map(|(_, q)| Question {
                    options: options_of(&q.options.join("\n")),
                    ..q.clone()
                });
                let questions: Vec<Question> = questions.collect();
                let asked = questions.iter().map(|q| q.ask.clone()).collect();
                let (id, state) = (trial.id.clone(), trial.state.clone());
                ask(Ask::Decided(turn, asked), ChatCommand::LocalDecide { id, state, questions }, out);
            }
            _ => {}
        }
    }

    /// What went wrong where neither is open to say it.
    pub fn replied(&mut self, asked: &Ask, reply: Result<Value, String>) -> Option<String> {
        fn read<T: serde::de::DeserializeOwned>(reply: Result<Value, String>) -> Result<T, String> {
            reply.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
        }
        let turn = self.turn;
        match (asked, &mut self.editor, &mut self.trial) {
            (Ask::Opened, _, _) => match read::<Option<CustomDraft>>(reply) {
                Ok(Some(draft)) => {
                    self.turn += 1;
                    self.editor = Some(Editor::new(None, draft));
                }
                Ok(None) => {}
                Err(error) => return Some(error),
            },
            (Ask::Base(at), Some(e), _) if *at == turn => e.trouble = reply.err(),
            (Ask::Adapter(at), Some(e), _) if *at == turn => {
                e.busy = false;
                match read::<Option<Adapter>>(reply) {
                    Ok(Some(adapter)) => e.adapter = Some(adapter),
                    Ok(None) => {}
                    Err(error) => e.trouble = Some(error),
                }
            }
            (Ask::Saved(at), Some(e), _) if *at == turn => match reply {
                Ok(_) => self.editor = None,
                Err(error) => (e.busy, e.trouble) = (false, Some(error)),
            },
            (Ask::Decided(at, asks), _, Some(trial)) if *at == turn => {
                trial.busy = false;
                match read::<Vec<Decision>>(reply) {
                    Ok(answers) => trial.answers = asks.iter().cloned().zip(answers).collect(),
                    Err(error) => trial.trouble = Some(error),
                }
            }
            _ => {}
        }
        None
    }
}

fn blank_question() -> Question {
    Question {
        kind: "noul".to_owned(),
        ask: String::new(),
        options: Vec::new(),
    }
}

impl Trial {
    fn change(&mut self, key: u32, f: impl FnOnce(&mut Question)) {
        if let Some((_, q)) = self.questions.iter_mut().find(|q| q.0 == key) {
            f(q);
        }
    }

    fn ready(&self) -> bool {
        let whole = |q: &Question| {
            let mut options = options_of(&q.options.join("\n"));
            options.sort();
            options.dedup();
            !q.ask.trim().is_empty() && (q.kind == "noul" || options.len() > 1)
        };
        !self.busy && !self.state.trim().is_empty() && self.questions.iter().all(|q| whole(&q.1))
    }
}

fn go(what: Own) -> Msg {
    here(Here::Own(what))
}

impl Page<'_> {
    fn own(&self, key: &str) -> String {
        self.word(&format!("localModels.custom.{key}"))
    }

    /// The two ways to have one, above the list.
    pub(crate) fn own_ways(&self, l: &Local) -> Option<El<Msg>> {
        l.models.iter().any(|m| m.jobs.iter().any(|j| j == "chat")).then(|| {
            let draft = CustomDraft {
                scale: 1.0,
                ..CustomDraft::default()
            };
            let make = go(Own::Edit(None, Box::new(draft)));
            let make = self.quiet(Some(Pic::Plus), self.own("create"), make, false).key("own-create");
            let open = self
                .quiet(Some(Pic::Folder), self.own("open"), go(Own::Open), self.busy())
                .key("own-open");
            lines(8.0, 8.0, vec![make, open]).pb(4.0)
        })
    }

    /// Under one of them, in the list.
    pub(crate) fn own_line(&self, m: &LocalModel) -> Option<El<Msg>> {
        let c = m.custom.as_ref()?;
        let draft = CustomDraft {
            name: m.name.clone(),
            base: Some(c.base.clone()),
            wants: None,
            system: c.system.clone(),
            options: c.options.clone(),
            adapter: c.adapter.clone(),
            scale: c.scale,
        };
        let edit = go(Own::Edit(Some(m.id.clone()), Box::new(draft)));
        let edit = self.worded(self.own("edit"), edit, false).key(format!("edit-{}", m.id));
        let share = here(Here::Do(m.id.clone(), ChatCommand::LocalCustomShare { id: m.id.clone() }));
        let share = self
            .worded(self.own("share"), share, self.busy())
            .tooltip(self.own("shareTip"))
            .key(format!("share-{}", m.id));
        Some(lines(16.0, 0.0, vec![edit, share]).pt(4.0))
    }

    pub(crate) fn own_dialog(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let e = self.on().own.editor.as_ref()?;
        let l = self.s.local.as_ref()?;
        let named = |words: String, field: El<Msg>| col().align(Align::Stretch).gap(6.0).child(say(words).weight(500.0)).child(field);
        let hint = |words: String| text(words).font_size(13.0).line_height(20.0 / 13.0).color(t.muted);
        let ready = e.ready(l);
        let save = ready.clone().map(|m| go(Own::Save(Box::new(m))));

        let name = self
            .blank(&e.name, self.own("name"), self.own("namePlaceholder"))
            .key("own-name")
            .on_input(|s| go(Own::Name(Typed(s))));
        let name = match &save {
            Some(save) => name.on_submit(save.clone()),
            None => name,
        };

        let chosen = e.base(l);
        let mut choices: Vec<(String, Msg)> = Vec::new();
        if chosen.is_none() {
            choices.push((self.own("basePick"), go(Own::Base(String::new()))));
        }
        choices.extend(bases(l).map(|m| {
            let words = m.quant.as_ref().map_or_else(|| m.name.clone(), |q| format!("{} ({q})", m.name));
            (words, go(Own::Base(m.id.clone())))
        }));
        let on = chosen.and_then(|c| bases(l).position(|m| m.id == c.id)).unwrap_or(0);
        let base = self.select(self.own("base"), choices, on).key("own-base").min_h(42.0);
        let wanted = e.wants.as_ref().filter(|_| e.base.is_empty() && chosen.is_none());
        let wanted = wanted.map(|wanted| {
            let name = [("name", (&wanted.name).into())];
            let words = if self.downloading() {
                self.own("baseGetting")
            } else {
                w.say("localModels.custom.baseMissing", &name)
            };
            let get = wanted.repo.as_ref().filter(|_| !self.downloading()).map(|repo| {
                let words = w.say("localModels.custom.baseGet", &name);
                self.quiet(Some(Pic::Download), words, go(Own::Get(repo.clone())), false)
                    .key("own-base-get")
            });
            col()
                .align(Align::Stretch)
                .gap(12.0)
                .px(14.0)
                .py(12.0)
                .radius(12.0)
                .fill(t.surface)
                .child(say(words))
                .maybe(get.map(|g| row().child(g)))
        });
        let base = col().align(Align::Stretch).gap(6.0).child(base).maybe(wanted);

        let system = self
            .blank(&e.system, self.own("system"), self.own("systemPlaceholder"))
            .key("own-system")
            .multiline()
            .spelled()
            .line_height(24.0 / 14.0)
            .min_h(166.0)
            .max_h(320.0)
            .on_input(|s| go(Own::System(Typed(s))));

        let adapter = match &e.adapter {
            Some(a) => {
                let scale = l.custom_limits.scale;
                let drop = round(t, Pic::Close, 14.0, self.own("adapterRemove"), go(Own::DropAdapter))
                    .size(36.0, 36.0)
                    .key("own-adapter-remove");
                let strength = ui::slider(t, self.own("strength"), e.scale, (scale.min, scale.max), scale.step, |v| {
                    go(Own::Scale(v))
                });
                col()
                    .align(Align::Stretch)
                    .gap(12.0)
                    .px(14.0)
                    .py(12.0)
                    .radius(12.0)
                    .border(1.0, t.border)
                    .child(
                        row()
                            .gap(8.0)
                            .child(pic(Pic::Check, 14.0).color(GREEN_INK))
                            .child(say(a.name.clone()).truncate().tooltip(a.name.clone()).grow())
                            .child(drop),
                    )
                    .child(
                        row()
                            .gap(12.0)
                            .child(say(self.own("strength")).fixed())
                            .child(strength.key("own-strength").grow().min_h(24.0))
                            .child(
                                row()
                                    .fixed()
                                    .w(32.0)
                                    .justify(Justify::End)
                                    .child(say(w.amount(e.scale)).even_figures()),
                            ),
                    )
            }
            None => row().child(
                self.pictured(Pic::Plus, "localModels.custom.adapterChoose", 6.0, go(Own::PickAdapter))
                    .when(e.busy, style::pale(1.0))
                    .key("own-adapter"),
            ),
        };
        let adapter = col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(
                col()
                    .align(Align::Stretch)
                    .child(say(self.own("adapter")).weight(500.0))
                    .child(hint(self.own("adapterHint"))),
            )
            .child(adapter);

        let fold = row()
            .key("own-settings")
            .gap(6.0)
            .min_h(36.0)
            .radius(8.0)
            .target()
            .role(Role::Button)
            .label(self.own("settings"))
            .expanded(e.unfolded)
            .on_press(go(Own::Unfold))
            .child(pic(if e.unfolded { Pic::Down } else { Pic::Next }, 12.0))
            .child(say(self.own("settings")).weight(500.0));
        let numbers = e.unfolded.then(|| {
            let cells = l.custom_limits.options.iter().map(|o| {
                let name = w.say("localModels.custom.option", &[("option", (&o.name).into())]);
                let range = [
                    ("min", crate::words::Arg::Text(w.amount(o.min))),
                    ("max", crate::words::Arg::Text(w.amount(o.max))),
                ];
                let typed = e.options.get(&o.name).map_or("", String::as_str);
                let option = o.name.clone();
                let field = self
                    .blank(typed, name.clone(), w.say("localModels.custom.range", &range))
                    .key(format!("own-{}", o.name))
                    .on_input(move |s| go(Own::Option(option.clone(), Typed(s))));
                col()
                    .align(Align::Stretch)
                    .justify(Justify::End)
                    .gap(4.0)
                    .child(text(name).font_size(13.0).line_height(20.0 / 13.0))
                    .child(field)
            });
            let columns = if self.narrow { 2 } else { 3 };
            col()
                .align(Align::Stretch)
                .gap(12.0)
                .child(hint(self.own("settingsHint")))
                .child(grid(columns).gap(12.0).children(cells))
        });

        let intro = say(self.own("intro")).color(t.muted);
        let inside = col()
            .align(Align::Stretch)
            .gap(20.0)
            .px(24.0)
            .pt(4.0)
            .pb(20.0)
            .child(intro)
            .child(named(self.own("name"), name))
            .child(named(self.own("base"), base))
            .child(named(self.own("system"), system))
            .child(adapter)
            .child(col().align(Align::Stretch).child(fold).maybe(numbers))
            .maybe(e.trouble.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert)));
        let done = self.own(if e.id.is_some() { "save" } else { "createDone" });
        let foot = row()
            .fixed()
            .gap(8.0)
            .px(24.0)
            .py(16.0)
            .justify(Justify::End)
            .child(style::outline(t, self.own("cancel"), go(Own::Close)).key("own-cancel"))
            .child(
                style::main_button(t, done, save.unwrap_or(go(Own::Close)))
                    .key("own-save")
                    .px(20.0)
                    .when(ready.is_none(), style::pale(0.4)),
            );
        let title = match &e.id {
            Some((_, name)) => w.say("localModels.custom.editTitle", &[("name", name.into())]),
            None => self.own("create"),
        };
        let frame = Frame {
            key: "own-dialog",
            title,
            wide: 640.0,
            close: go(Own::Close),
            size: self.size,
            t,
            w,
        };
        Some(frame.around(inside, Some(col().fixed().align(Align::Stretch).child(ui::divider(t)).child(foot))))
    }

    fn try_word(&self, key: &str) -> String {
        self.word(&format!("localModels.try.{key}"))
    }

    /// **Try it**, for a model that decides.
    pub(crate) fn try_button(&self, l: &Local, m: &LocalModel) -> Option<El<Msg>> {
        let has = |job: &str| m.jobs.iter().any(|j| j == job);
        if let Some(press) = self.speech_trial(m, &l.settings) {
            let on = self.on().speech.trying(&m.id);
            let words = self.word(if on {
                "localModels.installed.tryClose"
            } else {
                "localModels.installed.try"
            });
            let button = self.quiet(None, words, press, l.server.is_none());
            return Some(button.expanded(on).key(format!("try-{}", m.id)));
        }
        if has("chat") || !has("decide") {
            return None;
        }
        let trying = self.trying(m).is_some();
        let trial = (!trying).then(|| {
            let mut yes = blank_question();
            yes.ask = self.try_word("decideAskYes");
            let choice = Question {
                kind: "choice".to_owned(),
                ask: self.try_word("decideAskChoice"),
                options: self.try_word("decideOptions").lines().map(str::to_owned).collect(),
            };
            Box::new(Trial {
                id: m.id.clone(),
                state: self.try_word("decideSample"),
                questions: vec![(1, yes), (2, choice)],
                answers: Vec::new(),
                busy: false,
                trouble: None,
            })
        });
        let words = self.word(if trying {
            "localModels.installed.tryClose"
        } else {
            "localModels.installed.try"
        });
        Some(
            self.quiet(None, words, go(Own::Try(trial)), l.server.is_none())
                .expanded(trying)
                .key(format!("try-{}", m.id)),
        )
    }
    pub(crate) fn trying(&self, m: &LocalModel) -> Option<&Trial> {
        self.on().own.trial.as_ref().filter(|t| t.id == m.id)
    }

    pub(crate) fn trial(&self, trial: &Trial) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let field = |value: &str, name: String, hint: String| self.blank(value, name, hint).px(12.0).py(8.0).radius(12.0);
        let state = field(&trial.state, self.try_word("decideText"), String::new())
            .key("try-state")
            .multiline()
            .spelled()
            .min_h(78.0)
            .max_h(320.0)
            .on_input(|s| go(Own::State(Typed(s))));
        let alone = trial.questions.len() == 1;
        let questions = trial.questions.iter().enumerate().map(|(i, (key, q))| {
            let key = *key;
            let kinds = ["noul", "choice", "score"];
            let choices = kinds.map(|k| (w.say("localModels.try.kind", &[("kind", k.into())]), go(Own::Kind(key, k))));
            let on = kinds.iter().position(|k| *k == q.kind).unwrap_or(0);
            let kind = self
                .select(self.try_word("decideKind"), choices.to_vec(), on)
                .key(format!("try-kind-{key}"))
                .radius(style::ROUND)
                .px(12.0)
                .min_h(36.0);
            let remove = (!alone).then(|| {
                let words = w.say("localModels.try.decideRemove", &[("number", (i + 1).into())]);
                round(t, Pic::Close, 14.0, words, go(Own::Remove(key)))
                    .size(36.0, 36.0)
                    .key(format!("try-remove-{key}"))
            });
            let ask = field(&q.ask, self.try_word("decideAsk"), self.try_word("decideAsk"))
                .key(format!("try-ask-{key}"))
                .on_input(move |s| go(Own::Say(key, Typed(s))));
            let options = (q.kind != "noul").then(|| {
                let hint = w.say("localModels.try.decideOptionsHint", &[("kind", (&q.kind).into())]);
                field(&q.options.join("\n"), hint.clone(), hint)
                    .key(format!("try-options-{key}"))
                    .multiline()
                    .min_h(78.0)
                    .max_h(240.0)
                    .on_input(move |s| go(Own::Options(key, Typed(s))))
            });
            let top = row().justify(Justify::Between).gap(8.0).child(kind.fixed()).maybe(remove);
            self.boxed().radius(12.0).p(12.0).gap(8.0).child(top).child(ask).maybe(options)
        });
        let words = self.try_word(if trial.busy { "deciding" } else { "decide" });
        let decide = self
            .get_button(None, words, go(Own::Decide), !trial.ready())
            .min_h(40.0)
            .key("try-decide");
        let add = self
            .quiet(
                Some(Pic::Plus),
                self.try_word("decideAdd"),
                go(Own::Add),
                trial.questions.len() >= 20,
            )
            .gap(8.0)
            .min_h(40.0)
            .px(16.0)
            .key("try-add");
        let answers = trial.answers.iter().map(|(ask, a)| self.answer(ask, a));
        col()
            .align(Align::Stretch)
            .gap(12.0)
            .child(ui::divider(t))
            .child(small(t, self.try_word("decideText")).weight(500.0))
            .child(state)
            .children(questions)
            .child(lines(8.0, 8.0, vec![decide, add]))
            .maybe(trial.trouble.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert)))
            .children(answers)
    }

    /// One answer: how likely each is, the likeliest standing out.
    fn answer(&self, ask: &str, answer: &Decision) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let bars: Vec<(String, f64)> = match answer {
            Decision::Noul { noul } => vec![(self.try_word("yes"), *noul), (self.try_word("no"), 1.0 - noul)],
            Decision::Choice { probabilities, .. } => probabilities.iter().map(|(k, p)| (k.clone(), *p)).collect(),
            Decision::Score { probabilities, legend, .. } => {
                let named = |k: &String| legend.get(k).unwrap_or(k).clone();
                probabilities.iter().map(|(k, p)| (named(k), *p)).collect()
            }
        };
        let best = bars.iter().map(|b| b.1).fold(0.0, f64::max);
        let score = match answer {
            Decision::Score { score, .. } => {
                let values = [
                    ("score", crate::words::Arg::Text(w.tenth(*score))),
                    ("max", bars.len().saturating_sub(1).into()),
                ];
                Some(small(t, w.say("localModels.try.score", &values)))
            }
            _ => None,
        };
        let wide = if self.narrow { 112.0 } else { 160.0 };
        let bars = bars.into_iter().map(|(name, p)| {
            let top = p >= best;
            let share = w.say("localModels.try.share", &[("share", crate::words::Arg::Text(w.percent(p)))]);
            let label = small(t, name.clone()).truncate().tooltip(name);
            let label = if top { label.weight(500.0).color(t.text) } else { label };
            let fill = if top { t.accent } else { t.text.with_alpha(0.25) };
            let bar = row().fixed().h(8.0).w_part(p.clamp(0.01, 1.0) as f32).radius(4.0).fill(fill);
            row()
                .gap(12.0)
                .child(row().fixed().w(wide).child(label))
                .child(row().grow().h(8.0).radius(4.0).clip().fill(hover(t)).child(bar))
                .child(
                    row()
                        .fixed()
                        .w(48.0)
                        .justify(Justify::End)
                        .child(small(t, share).color(t.text).even_figures()),
                )
        });
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .p(12.0)
            .radius(12.0)
            .fill(t.surface)
            .child(say(ask).weight(500.0))
            .child(col().align(Align::Stretch).gap(6.0).children(bars))
            .maybe(score)
    }
}
