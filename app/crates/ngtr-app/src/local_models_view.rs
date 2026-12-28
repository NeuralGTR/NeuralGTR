//! How Settings, Models, On this computer looks: `web/src/components/chat/local-models-settings.tsx` and
//! `local-setup-card.tsx` beside it.

use everglass::Color;
use everglass::prelude::*;
use ngtr_chat::{
    ChatCommand, Download, EngineDo, Fit, FitLevel, FolderDo, GpuEngines, HubFiles, HubModel, Local, LocalModel, SetupDo, SetupState,
    Suggestion,
};
use serde_json::{Value, json};

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::{say, tiny};
use crate::desk::Msg;
use crate::local_models::{Here, OnComputer, Question, Search, here};
use crate::models_settings_view::tile_of;
use crate::style::{self, AMBER, AMBER_INK, GREEN, GREEN_INK, Pic, ROUND, hover, pic};
use crate::words::{Arg, Words};

/// Gigabytes as Hugging Face shows them, with a tenth under 10 (`gbOf`).
fn gb(bytes: f64) -> f64 {
    if bytes >= 1e10 {
        (bytes / 1e9).round()
    } else {
        (bytes / 1e8).round() / 10.0
    }
}
/// Memory as computers are sold (`memOf`).
fn memory(bytes: f64) -> usize {
    (bytes / 1024f64.powi(3)).round() as usize
}
/// What a model needs, never none.
fn need(fit: &Fit) -> usize {
    (fit.need / 1e9).round().max(1.0) as usize
}
fn ask(name: impl Into<String>, command: ChatCommand) -> Msg {
    here(Here::Do(name.into(), command))
}
fn change(name: &str, to: Value) -> Msg {
    let change = json!({ name: to }).as_object().cloned().unwrap_or_default();
    let change = change.into_iter().collect();
    ask("settings", ChatCommand::LocalSettings { change })
}
fn get(repo: &str, file: Option<&str>, engine: &str) -> Msg {
    here(Here::Tell(ChatCommand::LocalGet {
        repo: repo.to_owned(),
        file: file.map(str::to_owned),
        engine: engine.to_owned(),
    }))
}

/// `text-xs leading-4 text-muted`
pub(crate) fn small(t: &Theme, words: String) -> El<Msg> {
    text(words).font_size(12.0).line_height(16.0 / 12.0).color(t.muted)
}
pub(crate) fn title(words: String) -> El<Msg> {
    say(words).weight(600.0).role(Role::Heading)
}
/// The facts under a model's name, which go on to the next line where there is no room.
#[track_caller]
pub(crate) fn facts(all: Vec<El<Msg>>) -> El<Msg> {
    lines(8.0, 4.0, all)
}
/// A row that wraps, with other room between its lines than along them.
#[track_caller]
pub(crate) fn lines(along: f32, between: f32, all: Vec<El<Msg>>) -> El<Msg> {
    row()
        .wrap()
        .gap(between)
        .align(Align::Center)
        .children(all.into_iter().map(|one| row().pe(along - between).child(one)))
}
/// `rounded-full px-2 py-0.5 text-[11px] font-medium`
fn badge(words: String, ink: Color, behind: Color, picture: Option<Pic>) -> El<Msg> {
    row()
        .gap(4.0)
        .px(8.0)
        .py(2.0)
        .radius(ROUND)
        .fill(behind)
        .color(ink)
        .maybe(picture.map(|p| pic(p, 11.0)))
        .child(text(words).font_size(11.0).line_height(16.0 / 11.0).weight(500.0).truncate().allow(
            Rule::Contrast,
            "a badge in the web app's own colours, with a tooltip that says it at length",
        ))
}

/// Bytes as gigabytes, for a message.
pub(crate) fn gigabytes(w: &Words, bytes: f64) -> Arg {
    Arg::Text(w.amount(gb(bytes)))
}
/// What the messages call this computer.
pub(crate) fn on_device(l: Option<&Local>) -> &'static str {
    match l {
        Some(l) if l.hardware.platform == "darwin" => "mac",
        _ => "other",
    }
}
/// The name of what downloads, and whose it is.
pub(crate) fn downloading(load: &Download) -> (&str, Option<&String>) {
    match load {
        Download::Preparing { label, maker, .. } | Download::Downloading { label, maker, .. } => (label, maker.as_ref()),
        _ => ("", None),
    }
}

/// `FitNote`, in its short form.
pub(crate) fn fit_note(t: &Theme, w: &Words, device: &str, fit: &Fit) -> Vec<El<Msg>> {
    let place = if fit.gpu && device != "mac" { "gpu" } else { device };
    let values = [
        ("need", need(fit).into()),
        ("memory", memory(fit.memory).into()),
        ("where", place.into()),
    ];
    let note = match fit.level {
        FitLevel::Fits => badge(
            w.t("localModels.fit.recommended"),
            GREEN_INK,
            GREEN.with_alpha(0.15),
            Some(Pic::Check),
        )
        .tooltip(w.t("localModels.fit.recommendedTip")),
        FitLevel::Tight => badge(w.t("localModels.fit.tightShort"), AMBER_INK, AMBER.with_alpha(0.15), None)
            .tooltip(w.say("localModels.fit.tight", &values)),
        FitLevel::TooBig => badge(w.t("localModels.fit.tooBigShort"), t.danger, t.danger.with_alpha(0.1), None)
            .tooltip(w.say("localModels.fit.tooBig", &values)),
    };
    let disk = fit.disk_short.then(|| small(t, w.t("localModels.fit.disk")).color(t.danger));
    [Some(note), disk].into_iter().flatten().collect()
}

/// `ModelFacts`
pub(crate) fn takes(t: &Theme, w: &Words, s: &Suggestion) -> Vec<El<Msg>> {
    let needs =
        small(t, w.say("localModels.suggested.memory", &[("need", need(&s.fit).into())])).tooltip(w.t("localModels.suggested.memoryTip"));
    let score = s.score.as_ref().map(|s| {
        let values = [
            ("code", s.code.passed.into()),
            ("codeOf", s.code.of.into()),
            ("chat", s.chat.passed.into()),
            ("chatOf", s.chat.of.into()),
        ];
        small(t, w.say("localModels.suggested.score", &values))
            .tooltip(w.say("localModels.suggested.scoreTip", &[("date", (&s.date).into())]))
    });
    [Some(needs), score].into_iter().flatten().collect()
}

impl Page<'_> {
    pub(crate) fn on(&self) -> &OnComputer {
        &self.setup().models.local
    }
    pub(crate) fn gb(&self, bytes: f64) -> Arg {
        gigabytes(self.w, bytes)
    }
    pub(crate) fn device(&self) -> &'static str {
        on_device(self.s.local.as_deref())
    }
    pub(crate) fn busy(&self) -> bool {
        self.on().busy.is_some()
    }
    pub(crate) fn downloading(&self) -> bool {
        self.s.local_download.busy()
    }

    /// `getBtn`
    pub(crate) fn get_button(&self, picture: Option<Pic>, words: String, press: Msg, off: bool) -> El<Msg> {
        let t = self.t;
        row()
            .fixed()
            .center()
            .gap(6.0)
            .min_h(36.0)
            .px(16.0)
            .radius(ROUND)
            .fill(t.accent)
            .color(t.on_accent)
            .target()
            .when(off, style::pale(0.4))
            .on_press(press)
            .maybe(picture.map(|p| pic(p, 14.0)))
            .child(say(words).weight(500.0))
    }
    /// `quietBtn`
    pub(crate) fn quiet(&self, picture: Option<Pic>, words: String, press: Msg, off: bool) -> El<Msg> {
        let t = self.t;
        row()
            .fixed()
            .center()
            .gap(4.0)
            .min_h(36.0)
            .px(14.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .when(off, style::pale(0.4))
            .on_press(press)
            .maybe(picture.map(|p| pic(p, 14.0)))
            .child(say(words))
    }
    /// Words to press among the small ones.
    pub(crate) fn worded(&self, words: String, press: Msg, off: bool) -> El<Msg> {
        row()
            .fixed()
            .min_h(28.0)
            .min_w(24.0)
            .target()
            .when(off, style::pale(0.4))
            .on_press(press)
            .child(small(self.t, words))
    }
    pub(crate) fn boxed(&self) -> El<Msg> {
        col().align(Align::Stretch).radius(16.0).border(1.0, self.t.border)
    }
    /// Rows in one box, with a line between them.
    fn rows(&self, rows: Vec<El<Msg>>) -> El<Msg> {
        let last = rows.len().saturating_sub(1);
        self.boxed().children(
            rows.into_iter()
                .enumerate()
                .map(|(i, r)| col().align(Align::Stretch).child(r).maybe((i < last).then(|| ui::divider(self.t)))),
        )
    }
    fn maker(&self, maker: Option<&String>, size: f32) -> El<Msg> {
        tile_of(self.t, "", maker.and_then(|m| self.s.maker_tiles.get(m)), size)
    }

    pub(crate) fn progress(&self, share: Option<f64>, name: String) -> El<Msg> {
        track(self.t, share, name, 6.0)
    }

    pub(crate) fn fit(&self, fit: &Fit) -> Vec<El<Msg>> {
        fit_note(self.t, self.w, self.device(), fit)
    }

    fn job(&self, job: &str) -> El<Msg> {
        let picture = match job {
            "speak" => Pic::Speaker,
            "listen" => Pic::Mic,
            "embed" => Pic::Search,
            _ => Pic::Scale,
        };
        let words = self.w.say("localModels.installed.job", &[("job", job.into())]);
        badge(words, self.t.text, hover(self.t), Some(picture)).tooltip(self.w.say("localModels.installed.jobTip", &[("job", job.into())]))
    }

    pub(crate) fn on_this_computer(&self) -> El<Msg> {
        let t = self.t;
        let on = self.on();
        let intro = text(self.word("localModels.intro"))
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .color(t.muted);
        let trouble = on.trouble.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        let page = col().align(Align::Stretch).gap(28.0);
        let top = col().align(Align::Stretch).gap(12.0).child(intro);
        let Some(l) = &self.s.local else {
            return page
                .child(top.maybe(trouble))
                .child(
                    col()
                        .align(Align::Stretch)
                        .gap(8.0)
                        .child(title(self.word("localModels.installed.title"))),
                )
                .child(self.find(None))
                .child(self.more());
        };
        let top = top
            .child(self.hardware(l))
            .maybe(l.engines.as_ref().and_then(|e| self.engines(e)))
            .maybe(l.server.is_none().then(|| self.no_server(l)))
            .maybe(self.setup_card())
            .maybe(self.download())
            .maybe(trouble);
        page.child(top)
            .child(self.yours(l))
            .maybe(self.anywhere(l.models.iter().any(|m| m.offered)))
            .maybe(self.s.local_api.as_deref().map(|api| self.local_api(api)))
            .maybe((!l.found.is_empty()).then(|| self.found(l)))
            .maybe((!l.suggestions.is_empty()).then(|| self.recommended(l)))
            .maybe((!l.specialists.is_empty()).then(|| self.specialists(l)))
            .child(self.find(Some(l)))
            .child(self.import())
            .child(self.more())
    }

    fn hardware(&self, l: &Local) -> El<Msg> {
        let (t, hw) = (self.t, &l.hardware);
        let (gpu, name, vram) = match &hw.gpu {
            None => ("none", String::new(), 0),
            Some(g) => (if g.unified { "unified" } else { "other" }, g.name.clone(), memory(g.vram)),
        };
        let values = [
            ("device", self.device().into()),
            ("memory", memory(hw.memory).into()),
            ("gpu", gpu.into()),
            ("gpuName", (&name).into()),
            ("vram", vram.into()),
        ];
        let free = hw.free_disk.map(|free| {
            let free = (free / 1e9).floor().max(0.0) as usize;
            small(t, self.w.say("localModels.hardware.disk", &[("free", free.into())]))
        });
        row()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .radius(16.0)
            .fill(t.surface)
            .child(
                row()
                    .fixed()
                    .center()
                    .size(36.0, 36.0)
                    .radius(12.0)
                    .fill(t.background)
                    .color(t.muted)
                    .child(pic(Pic::Chip, 18.0)),
            )
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .child(say(self.w.say("localModels.hardware.summary", &values)))
                    .maybe(free),
            )
    }

    fn engines(&self, e: &GpuEngines) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let installed: Vec<_> = e.engines.iter().filter(|e| e.installed).collect();
        let offer = &e.offer;
        let offered = offer.engine.as_ref().and_then(|n| e.engines.iter().find(|e| e.name == *n));
        let reason = offer.reason.as_deref().filter(|_| offer.engine.is_none());
        if installed.is_empty() && offered.is_none() && reason == Some("none") && e.failed.is_none() {
            return None;
        }
        let off = self.busy() || self.downloading();
        let act = |what, name: Option<&str>| {
            ask(
                format!("engine:{}", name.unwrap_or("null")),
                ChatCommand::LocalEngine {
                    what,
                    name: name.map(str::to_owned),
                },
            )
        };
        let now = match &e.using {
            Some(name) => w.say("localModels.engine.using", &[("engine", name.into())]),
            None => self.word("localModels.engine.bundled"),
        };
        let gpu = offer.gpu.clone().unwrap_or_default();
        let driver = offer.driver.clone().unwrap_or_default();
        let why = match reason {
            Some("driver") => Some(w.say(
                "localModels.engine.oldDriver",
                &[("gpu", (&gpu).into()), ("driver", (&driver).into())],
            )),
            Some("rocm") => Some(w.say("localModels.engine.needsRocm", &[("gpu", (&gpu).into())])),
            _ => None,
        };
        let failed = e.failed.as_ref().map(|f| {
            let lines: Vec<&str> = f.log.trim().split('\n').collect();
            let log = lines[lines.len().saturating_sub(2)..].join(" ");
            let values = [("engine", (&f.name).into()), ("log", (&log).into())];
            small(t, w.say("localModels.engine.failed", &values))
                .color(t.danger)
                .role(Role::Alert)
        });
        let new = offered.filter(|o| !o.installed).map(|o| {
            let values = [("engine", (&o.name).into()), ("gpu", (&gpu).into()), ("size", self.gb(o.size))];
            let key = if o.outdated {
                "localModels.engine.update"
            } else {
                "localModels.engine.get"
            };
            self.get_button(Some(Pic::Download), w.say(key, &values), act(EngineDo::Install, Some(&o.name)), off)
                .key("engine-get")
                .tooltip(self.word("localModels.engine.getTip"))
        });
        let switch = installed.iter().map(|i| {
            if e.using.as_ref() == Some(&i.name) {
                self.quiet(None, self.word("localModels.engine.useBundled"), act(EngineDo::Use, None), off)
            } else {
                let words = w.say("localModels.engine.use", &[("engine", (&i.name).into())]);
                self.quiet(None, words, act(EngineDo::Use, Some(&i.name)), off)
            }
        });
        let remove = installed.iter().map(|i| {
            let name = [("engine", (&i.name).into())];
            let label = w.say("localModels.engine.remove", &name);
            let sure = Question(
                w.say("localModels.engine.confirmRemove", &name),
                label.clone(),
                act(EngineDo::Remove, Some(&i.name)),
            );
            row()
                .fixed()
                .center()
                .min_h(36.0)
                .px(14.0)
                .radius(ROUND)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(label)
                .when(off, style::pale(0.4))
                .on_press(here(Here::Sure(Some(Box::new(sure)))))
                .child(pic(Pic::Trash, 14.0))
        });
        let buttons = (new.is_some() || !installed.is_empty()).then(|| row().wrap().gap(8.0).maybe(new).children(switch).children(remove));
        Some(
            self.boxed()
                .gap(8.0)
                .px(16.0)
                .py(12.0)
                .child(col().align(Align::Stretch).child(say(now)).maybe(why.map(|words| tiny(t, words))))
                .maybe(failed)
                .maybe(buttons),
        )
    }

    fn no_server(&self, l: &Local) -> El<Msg> {
        let t = self.t;
        let how = self.word(match l.hardware.platform.as_str() {
            "darwin" => "localModels.server.mac",
            "win32" => "localModels.server.windows",
            _ => "localModels.server.linux",
        });
        let mut spans = vec![Span::new(format!("{} ", self.word("localModels.server.missing"))).color(t.muted)];
        for (i, part) in how.split("<code>").enumerate() {
            match part.split_once("</code>") {
                Some((code, after)) if i > 0 => {
                    spans.push(Span::new(code).mono().color(t.text));
                    spans.push(Span::new(after).color(t.muted));
                }
                _ => spans.push(Span::new(part).color(t.muted)),
            }
        }
        self.boxed()
            .px(16.0)
            .py(12.0)
            .child(rich(spans).font_size(14.0).line_height(20.0 / 14.0).selectable(true))
    }

    /// `LocalSetupCard`
    fn setup_card(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let setup = &self.s.local_setup;
        let act = |what| here(Here::Tell(ChatCommand::LocalSetup { what }));
        if let SetupState::Done { model, speed, .. } = &setup.state {
            let words = match speed {
                Some(s) => w.say(
                    "localModels.setup.done",
                    &[
                        ("name", (&model.name).into()),
                        ("read", Arg::Text(w.amount(s.read))),
                        ("write", Arg::Text(w.amount(s.write))),
                    ],
                ),
                None => w.say("localModels.setup.doneNoSpeed", &[("name", (&model.name).into())]),
            };
            return Some(
                row()
                    .gap(12.0)
                    .px(16.0)
                    .py(12.0)
                    .radius(16.0)
                    .border(1.0, GREEN.with_alpha(0.4))
                    .role(Role::Status)
                    .child(pic(Pic::Check, 16.0).fixed().color(GREEN_INK))
                    .child(say(words).grow())
                    .child(
                        self.quiet(None, self.word("localModels.setup.close"), act(SetupDo::Close), false)
                            .key("setup-close"),
                    ),
            );
        }
        let plan = setup.plan.as_ref();
        let (model, engine) = match &setup.state {
            SetupState::Working { model, engine, .. } => (&**model, engine.as_ref()),
            SetupState::Failed { model, .. } => (&**model, None),
            _ => plan.map(|p| (&p.model, p.engine.as_ref()))?,
        };
        let better = plan.is_some_and(|p| p.kind == "better");
        let mut values = vec![
            ("name", Arg::from(&model.name)),
            ("quant", (&model.quant).into()),
            ("size", self.gb(model.size)),
        ];
        let pick = match engine {
            Some(engine) => {
                values.push(("engine", engine.into()));
                "localModels.setup.pickWithEngine"
            }
            None => "localModels.setup.pick",
        };
        let (head, hint) = if better {
            ("localModels.setup.betterTitle", "localModels.setup.betterHint")
        } else {
            ("localModels.setup.firstTitle", "localModels.setup.firstHint")
        };
        let what = col()
            .grow()
            .align(Align::Stretch)
            .gap(2.0)
            .child(title(self.word(head)))
            .child(say(w.say(pick, &values)))
            .child(facts(takes(self.t, self.w, model)))
            .child(small(t, self.word(hint)));
        let working = matches!(setup.state, SetupState::Working { .. });
        let failed = matches!(setup.state, SetupState::Failed { .. });
        let buttons = (!working && plan.is_some()).then(|| {
            let not_now = better.then(|| {
                self.quiet(None, self.word("localModels.setup.notNow"), act(SetupDo::NotNow), false)
                    .key("setup-not-now")
            });
            let words = self.word(if failed {
                "localModels.setup.tryAgain"
            } else {
                "localModels.setup.setUp"
            });
            let off = self.busy() || self.downloading();
            row()
                .fixed()
                .gap(8.0)
                .maybe(not_now)
                .child(self.get_button(Some(Pic::Download), words, act(SetupDo::Start), off).key("set-up"))
        });
        let top = row().gap(12.0).child(self.maker(model.maker.as_ref(), 36.0)).child(what);
        let top = if self.narrow {
            col().align(Align::Start).gap(12.0).child(top.w_full()).maybe(buttons)
        } else {
            top.maybe(buttons)
        };
        let how = match &setup.state {
            SetupState::Working { step, engine, .. } => {
                let name = [("name", (&model.name).into())];
                let words = match step.as_str() {
                    "engine" => {
                        let engine = engine.clone().unwrap_or_default();
                        w.say("localModels.setup.steps.engine", &[("engine", (&engine).into())])
                    }
                    "download" => w.say("localModels.setup.steps.download", &name),
                    "start" => w.say("localModels.setup.steps.start", &name),
                    _ => self.word("localModels.setup.steps.speed"),
                };
                Some(style::shimmer(t, small(t, words)).role(Role::Status))
            }
            SetupState::Failed { error, .. } => {
                let words = w.say("localModels.setup.failed", &[("error", error.into())]);
                Some(small(t, words).color(t.danger).role(Role::Alert))
            }
            _ => None,
        };
        Some(
            self.boxed()
                .key("setup-card")
                .border(1.0, t.text.with_alpha(0.3))
                .gap(10.0)
                .px(16.0)
                .py(12.0)
                .child(top)
                .maybe(how),
        )
    }

    /// `DownloadPanel`
    fn download(&self) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let tell = |c| here(Here::Tell(c));
        let (words, maker, share) = match &*self.s.local_download {
            Download::Idle => return None,
            Download::Failed { label, error, .. } => {
                let what = col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(2.0)
                    .child(say(w.say("localModels.download.failed", &[("name", label.into())])).weight(500.0))
                    .child(small(t, error.clone()));
                let seen = self.quiet(
                    None,
                    self.word("localModels.download.dismiss"),
                    tell(ChatCommand::LocalDismiss),
                    false,
                );
                return Some(
                    row()
                        .gap(8.0)
                        .align(Align::Start)
                        .px(16.0)
                        .py(12.0)
                        .radius(16.0)
                        .border(1.0, t.danger.with_alpha(0.4))
                        .role(Role::Alert)
                        .child(what)
                        .child(seen.key("download-dismiss")),
                );
            }
            Download::Preparing { label, maker, .. } => (w.say("localModels.download.preparing", &[("name", label.into())]), maker, None),
            Download::Downloading {
                label,
                quant,
                done,
                total,
                maker,
                ..
            } => {
                if *total > 0.0 {
                    let name = quant.as_ref().map_or_else(|| label.clone(), |q| format!("{label} {q}"));
                    let values = [("name", (&name).into()), ("done", self.gb(*done)), ("total", self.gb(*total))];
                    (
                        w.say("localModels.download.progress", &values),
                        maker,
                        Some((done / total).clamp(0.0, 1.0)),
                    )
                } else {
                    let values = [("name", label.into()), ("done", self.gb(*done))];
                    (w.say("localModels.download.progressUnknown", &values), maker, None)
                }
            }
        };
        let track = self.progress(share, self.word("localModels.download.progressLabel"));
        Some(
            self.boxed()
                .key("download")
                .gap(10.0)
                .px(16.0)
                .py(12.0)
                .child(
                    row()
                        .gap(12.0)
                        .child(self.maker(maker.as_ref(), 32.0))
                        .child(say(words).truncate().grow().role(Role::Status))
                        .child(
                            self.quiet(
                                None,
                                self.word("localModels.download.cancel"),
                                tell(ChatCommand::LocalCancel),
                                false,
                            )
                            .key("download-cancel"),
                        ),
                )
                .child(track),
        )
    }

    fn yours(&self, l: &Local) -> El<Msg> {
        let t = self.t;
        let list = if l.models.is_empty() {
            style::dashes(self.boxed())
                .p(16.0)
                .child(say(self.word("localModels.installed.empty")).color(t.muted))
        } else {
            self.rows(l.models.iter().map(|m| self.model(l, m)).collect())
        };
        col()
            .key("your-models")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(self.word("localModels.installed.title")))
            .maybe(self.own_ways(l))
            .child(list)
            .children(self.settings(l))
    }

    fn model(&self, l: &Local, m: &LocalModel) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let off = self.busy();
        let has = |job: &str| m.jobs.iter().any(|j| j == job);
        let word = |key: &str| small(t, self.word(key));
        let mut about: Vec<El<Msg>> = Vec::new();
        if let Some(custom) = &m.custom {
            about.push(badge(self.word("localModels.custom.badge"), t.text, hover(t), None));
            about.push(small(t, w.say("localModels.custom.on", &[("name", (&custom.base_name).into())])));
        } else {
            let size = self.gb(m.size);
            about.push(small(
                t,
                match &m.quant {
                    Some(quant) => w.say("localModels.sizeQuant", &[("quant", quant.into()), ("size", size)]),
                    None => w.say("localModels.size", &[("size", size)]),
                },
            ));
        }
        // A model that only speaks or listens has no chat to read.
        if m.jobs.iter().any(|j| j != "speak" && j != "listen") {
            let tokens = (m.context as f64 / 1024.0).round() as usize;
            let words = w.say("localModels.installed.context", &[("tokens", tokens.into())]);
            about.push(small(t, words).tooltip(self.word("localModels.installed.contextTip")));
        }
        if let Some(app) = &m.app {
            about.push(small(t, w.say("localModels.installed.from", &[("app", app.into())])));
        }
        if !has("chat") {
            about.extend(m.jobs.iter().map(|j| self.job(j)));
        } else if has("listen") {
            let tip = w.say("localModels.installed.jobTip", &[("job", "listen".into())]);
            about.push(word("localModels.installed.hears").tooltip(tip));
        }
        if [&l.settings.speak_with, &l.settings.listen_with].contains(&&Some(m.id.clone())) {
            about.push(word("localModels.installed.inUse"));
        }
        if m.running.is_some() {
            about.push(runs(self.t, self.w, m));
        } else if m.fit.level != FitLevel::Fits {
            about.extend(self.fit(&m.fit));
        }

        let tick = |on: bool, picture: Option<Pic>, words: &str, tip: &str, command: ChatCommand| {
            let mark = row()
                .fixed()
                .center()
                .size(14.0, 14.0)
                .radius(3.0)
                .border(1.0, t.muted)
                .when(on, |r| r.fill(t.muted).color(t.background).child(pic(Pic::Check, 10.0)));
            row()
                .fixed()
                .gap(8.0)
                .min_h(28.0)
                .target()
                .role(Role::CheckBox)
                .label(self.word(words))
                .tooltip(self.word(tip))
                .checked(on)
                .disabled(off)
                .on_press(ask(m.id.clone(), command))
                .child(mark)
                .child(
                    row()
                        .gap(4.0)
                        .color(t.muted)
                        .maybe(picture.map(|p| pic(p, 12.0)))
                        .child(small(t, self.word(words))),
                )
        };
        let can_run = if m.engine == "mlx" { l.mlx.installed } else { l.server.is_some() };
        let mut more: Vec<El<Msg>> = Vec::new();
        // The rest belongs to the model it runs on, and is set there.
        if m.custom.is_none() {
            if let Some(drafts) = &m.drafts {
                let tip = if drafts == "predicts" {
                    "localModels.installed.fastPredicts"
                } else {
                    "localModels.installed.fastRepeats"
                };
                let to = ChatCommand::LocalFast {
                    id: m.id.clone(),
                    on: m.slow,
                };
                more.push(tick(!m.slow, None, "localModels.installed.fast", tip, to).key(format!("fast-{}", m.id)));
            }
            match m.images.as_deref() {
                Some("get") => more.push(
                    row()
                        .fixed()
                        .gap(6.0)
                        .min_h(28.0)
                        .px(10.0)
                        .radius(ROUND)
                        .border(1.0, t.border)
                        .hover_fill(hover(t))
                        .target()
                        .key(format!("get-images-{}", m.id))
                        .tooltip(self.word("localModels.installed.getImagesTip"))
                        .when(off || self.downloading(), style::pale(0.4))
                        .on_press(ask(m.id.clone(), ChatCommand::LocalImagesGet { id: m.id.clone() }))
                        .child(pic(Pic::Image, 12.0))
                        .child(small(t, self.word("localModels.installed.getImages")).weight(500.0).color(t.text)),
                ),
                Some(state) => {
                    let on = state == "on";
                    let to = ChatCommand::LocalImages { id: m.id.clone(), on: !on };
                    let words = "localModels.installed.images";
                    let tip = "localModels.installed.imagesTip";
                    more.push(tick(on, Some(Pic::Image), words, tip, to).key(format!("images-{}", m.id)));
                }
                None => {}
            }
            if let Some(s) = &m.speed {
                let values = [("read", Arg::Text(w.amount(s.read))), ("write", Arg::Text(w.amount(s.write)))];
                let mut words = w.say("localModels.installed.speed", &values);
                let engine = s.engine.as_deref().filter(|e| *e != "mlx");
                if let Some(engine) = engine.filter(|_| l.engines.as_ref().is_some_and(|e| e.engines.iter().any(|e| e.installed))) {
                    words = format!("{words} {}", w.say("localModels.installed.speedOn", &[("engine", engine.into())]));
                }
                let at = w.short_date(s.at.as_deref().unwrap_or_default());
                more.push(
                    small(t, words)
                        .even_figures()
                        .tooltip(w.say("localModels.installed.speedTip", &[("at", (&at).into())])),
                );
            }
            // What the same check measured on the other engines, so a GPU engine's difference shows.
            let now = m.speed.as_ref().and_then(|s| s.engine.as_ref());
            for (engine, s) in m.speeds.iter().filter(|(e, _)| Some(*e) != now && *e != "mlx") {
                let values = [("engine", engine.into()), ("write", Arg::Text(w.amount(s.write)))];
                more.push(small(t, w.say("localModels.installed.speedOther", &values)).even_figures());
            }
            // The speed check writes a reply, which only a chat model can.
            if has("chat") {
                let name = format!("{}:speed", m.id);
                let words = self.word(if self.on().busy.as_ref() == Some(&name) {
                    "localModels.installed.checking"
                } else if m.speed.is_some() {
                    "localModels.installed.checkAgain"
                } else {
                    "localModels.installed.checkSpeed"
                });
                let press = ask(name, ChatCommand::LocalSpeed { id: m.id.clone() });
                more.push(self.worded(words, press, off || !can_run).key(format!("speed-{}", m.id)));
            }
        }

        let id = m.id.clone();
        let (words, press) = if m.running.is_some() {
            ("localModels.installed.stop", ChatCommand::LocalStop { id })
        } else {
            ("localModels.installed.start", ChatCommand::LocalStart { id })
        };
        let words = if self.on().busy.as_ref() == Some(&m.id) {
            "…".to_owned()
        } else {
            self.word(words)
        };
        let press = ask(m.id.clone(), press);
        let run = if m.running.is_some() {
            self.quiet(None, words, press, off || !can_run)
        } else {
            self.get_button(None, words, press, off || !can_run)
        };
        let name = [("name", (&m.name).into())];
        let label = w.say("localModels.installed.remove", &name);
        let sure = w.say(
            if m.custom.is_some() {
                "localModels.custom.confirmDelete"
            } else if m.shared {
                "localModels.installed.confirmDeleteShared"
            } else if m.managed {
                "localModels.installed.confirmDelete"
            } else {
                "localModels.installed.confirmForget"
            },
            &name,
        );
        let sure = Question(
            sure,
            label.clone(),
            ask(m.id.clone(), ChatCommand::LocalRemove { id: m.id.clone() }),
        );
        let remove = crate::view::round(t, Pic::Trash, 15.0, label, here(Here::Sure(Some(Box::new(sure)))))
            .hover_color(t.danger)
            .size(36.0, 36.0)
            .when(off, style::pale(1.0))
            .key(format!("remove-{}", m.id));
        let buttons = row()
            .fixed()
            .gap(12.0)
            .maybe(self.try_button(l, m))
            .child(run.key(format!("run-{}", m.id)))
            .child(remove);

        let what = col()
            .grow()
            .min_w(192.0)
            .align(Align::Stretch)
            .child(say(m.name.clone()).weight(500.0).truncate().tooltip(m.path.clone()))
            .child(facts(about))
            .maybe(self.own_line(m))
            .maybe((!more.is_empty()).then(|| lines(16.0, 0.0, more).pt(4.0)));
        // Without room beside the words, the buttons take a line of their own.
        let line = row()
            .wrap()
            .justify(Justify::End)
            .gap(12.0)
            .child(self.maker(m.maker.as_ref(), 36.0))
            .child(what)
            .child(buttons);
        let trial = self
            .trying(m)
            .map(|trial| self.trial(trial))
            .or_else(|| self.tries_speech(m, &l.settings));
        col()
            .key(format!("model-{}", m.id))
            .align(Align::Stretch)
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .child(line)
            .maybe(trial)
    }

    /// Words at the left and a choice at the right, or under them where they take the whole line.
    fn choice(&self, title: &str, hint: &str, below: bool, control: El<Msg>) -> El<Msg> {
        let what = col()
            .align(Align::Stretch)
            .child(say(self.word(title)))
            .child(small(self.t, self.word(hint)));
        self.beside(what, below, control)
    }
    fn beside(&self, what: El<Msg>, below: bool, control: El<Msg>) -> El<Msg> {
        if below || self.narrow {
            col().align(Align::Stretch).gap(8.0).px(4.0).child(what).child(row().child(control))
        } else {
            row().gap(8.0).px(4.0).child(what.grow()).child(control.fixed())
        }
    }
    fn pick(&self, name: &'static str, label: &str, choices: Vec<(String, Msg)>, on: usize) -> El<Msg> {
        self.select(self.word(label), choices, on)
            .key(name)
            .radius(ROUND)
            .px(12.0)
            .min_h(36.0)
            .when(self.busy(), style::pale(1.0))
    }

    fn settings(&self, l: &Local) -> Vec<El<Msg>> {
        let (t, w, s) = (self.t, self.w, &l.settings);
        let mut all = Vec::new();
        if !l.models.is_empty() {
            let named = |setting: &'static str, key: &'static str, arg: &'static str, values: [&'static str; 3], now: &str| {
                let choices = values.map(|v| (w.say(key, &[(arg, v.into())]), change(setting, json!(v))));
                (choices.to_vec(), values.iter().position(|v| *v == now).unwrap_or(0))
            };
            let (choices, on) = named(
                "loadWhen",
                "localModels.installed.loadWhen",
                "when",
                ["open", "pick", "message"],
                &s.load_when,
            );
            let pick = self.pick("load-when", "localModels.installed.load", choices, on);
            all.push(self.choice("localModels.installed.load", "localModels.installed.loadHint", false, pick));
            if s.load_when != "message" {
                let (choices, on) = named(
                    "loadIn",
                    "localModels.installed.loadIn",
                    "place",
                    ["both", "chat", "code"],
                    &s.load_in,
                );
                let pick = self.pick("load-in", "localModels.installed.loadPlace", choices, on);
                all.push(self.choice(
                    "localModels.installed.loadPlace",
                    "localModels.installed.loadPlaceHint",
                    false,
                    pick,
                ));
            }
            let minutes = [5u32, 15, 30, 60, 0];
            let choices = minutes.map(|n| {
                let words = w.say("localModels.installed.idleAfter", &[("minutes", (n as usize).into())]);
                (words, change("idleMinutes", json!(n)))
            });
            let on = minutes.iter().position(|n| *n == s.idle_minutes).unwrap_or(1);
            let pick = self.pick("idle", "localModels.installed.idle", choices.to_vec(), on);
            all.push(self.choice("localModels.installed.idle", "localModels.installed.idleHint", false, pick));
            let tokens = [0u64, 8_192, 16_384, 32_768, 65_536, 131_072, 262_144];
            let choices = tokens.map(|n| {
                let words = w.say("localModels.installed.contextChoice", &[("tokens", (n as usize / 1024).into())]);
                (words, change("context", json!(n)))
            });
            let on = tokens.iter().position(|n| *n == s.context).unwrap_or(0);
            let pick = self.pick("context", "localModels.installed.contextSetting", choices.to_vec(), on);
            all.push(self.choice(
                "localModels.installed.contextSetting",
                "localModels.installed.contextSettingHint",
                true,
                pick,
            ));
        }
        if l.models.iter().any(|m| m.engine == "mlx") {
            let sizes = [0u32, 5, 10, 20];
            let choices = sizes.map(|n| {
                (
                    w.say("localModels.cache.choice", &[("gb", (n as usize).into())]),
                    change("cacheGb", json!(n)),
                )
            });
            let on = sizes.iter().position(|n| *n == l.cache.gb).unwrap_or(0);
            let clear = (l.cache.size > 0.0).then(|| {
                let size = w.tenth(l.cache.size / 1e9);
                let words = w.say("localModels.cache.clear", &[("size", (&size).into())]);
                self.quiet(None, words, ask("settings", ChatCommand::LocalCacheClear), self.busy())
            });
            let pick = self.pick("mlx-cache", "localModels.cache.title", choices.to_vec(), on);
            let both = row().gap(8.0).maybe(clear).child(pick);
            all.push(self.choice("localModels.cache.title", "localModels.cache.hint", false, both));
        }
        let folder = col()
            .align(Align::Stretch)
            .child(say(self.word("localModels.installed.folder")))
            .child(small(t, self.word("localModels.installed.folderHint")))
            .child(
                col()
                    .align(Align::Stretch)
                    .pt(4.0)
                    .child(small(t, l.folder.path.clone()).mono().color(t.text).selectable(true)),
            );
        let off = self.busy() || self.downloading();
        let to = |name: &str, what| ask(name, ChatCommand::LocalFolder { what });
        let buttons = row()
            .wrap()
            .gap(8.0)
            .child(
                self.quiet(
                    None,
                    self.word("localModels.installed.folderChange"),
                    to("folder", FolderDo::Choose),
                    off,
                )
                .key("folder-change"),
            )
            .child(self.quiet(
                None,
                self.word("localModels.installed.folderShow"),
                to("show-folder", FolderDo::Show),
                false,
            ))
            .maybe(l.folder.custom.then(|| {
                self.quiet(
                    None,
                    self.word("localModels.installed.folderDefault"),
                    to("folder", FolderDo::Default),
                    off,
                )
            }));
        all.push(self.beside(folder, true, buttons));
        all
    }

    fn found(&self, l: &Local) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let rows = l.found.iter().map(|f| {
            let app = [("app", (&f.app).into())];
            let from = w.say(
                if f.engine == "mlx" {
                    "localModels.found.mlx"
                } else {
                    "localModels.installed.from"
                },
                &app,
            );
            let line = vec![small(t, w.say("localModels.size", &[("size", self.gb(f.size))])), small(t, from)];
            let fit = (f.fit.level != FitLevel::Fits).then(|| self.fit(&f.fit));
            let line = facts(line.into_iter().chain(fit.into_iter().flatten()).collect());
            let off = self.busy() || (f.engine == "mlx" && !l.mlx.installed);
            let words = if self.on().busy.as_ref() == Some(&f.id) {
                "…".to_owned()
            } else {
                self.word("localModels.found.use")
            };
            let using = self
                .get_button(None, words, ask(f.id.clone(), ChatCommand::LocalUse { id: f.id.clone() }), off)
                .role(Role::Button)
                .label(w.say("localModels.found.useName", &[("name", (&f.name).into())]));
            self.line_of(f.maker.as_ref(), &f.name, line, using).px(16.0).py(12.0)
        });
        let list = self.rows(rows.collect()).max_h(320.0).scroll();
        col()
            .key("found")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(self.word("localModels.found.title")))
            .child(small(t, self.word("localModels.found.hint")))
            .child(list)
    }

    /// A model's mark, its name over what there is to know of it, and what to do with it.
    fn line_of(&self, maker: Option<&String>, name: &str, about: El<Msg>, button: El<Msg>) -> El<Msg> {
        row()
            .gap(12.0)
            .child(self.maker(maker, 36.0))
            .child(
                col()
                    .grow()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .child(say(name).weight(500.0).truncate().tooltip(name))
                    .child(about),
            )
            .child(button)
    }

    fn get_named(&self, name: &str, press: Msg) -> El<Msg> {
        self.get_button(
            Some(Pic::Download),
            self.word("localModels.suggested.get"),
            press,
            self.downloading(),
        )
        .role(Role::Button)
        .label(self.w.say("localModels.suggested.getName", &[("name", name.into())]))
        .tooltip(self.word("localModels.search.getTip"))
    }

    fn recommended(&self, l: &Local) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let head = w.say("localModels.suggested.title", &[("device", self.device().into())]);
        let none = (!l.suggestions.iter().any(|s| s.recommended)).then(|| tiny(t, self.word("localModels.suggested.none")));
        let cards = l.suggestions.iter().map(|s| {
            let size = w.say("localModels.suggested.download", &[("size", self.gb(s.size))]);
            let about = facts(
                [vec![small(t, size)], takes(self.t, self.w, s), self.fit(&s.fit)]
                    .into_iter()
                    .flatten()
                    .collect(),
            );
            let button = self.get_named(&s.name, get(&s.repo, None, "llama")).key(format!("get-{}", s.repo));
            self.line_of(s.maker.as_ref(), &s.name, about, button)
                .px(14.0)
                .py(12.0)
                .radius(16.0)
                .border(1.0, if s.top { t.text.with_alpha(0.4) } else { t.border })
        });
        col()
            .key("recommended")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(head))
            .maybe(none)
            // Two beside each other leave their words no room in a small window.
            .child(grid(if self.size.0 < 900.0 { 1 } else { 2 }).gap(8.0).children(cards))
    }

    fn specialists(&self, l: &Local) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let rows = l.specialists.iter().map(|s| {
            let size = w.say("localModels.suggested.download", &[("size", self.gb(s.size))]);
            let about = facts(vec![self.job(&s.job), small(t, size), small(t, s.license.clone())]);
            let button = self.get_named(&s.name, get(&s.repo, None, "llama")).key(format!("get-{}", s.repo));
            self.line_of(s.maker.as_ref(), &s.name, about, button).px(16.0).py(12.0)
        });
        col()
            .key("specialists")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(self.word("localModels.specialists.title")))
            .child(small(t, self.word("localModels.specialists.hint")))
            .child(self.rows(rows.collect()))
    }

    fn find(&self, l: Option<&Local>) -> El<Msg> {
        let (t, w, on) = (self.t, self.w, self.on());
        let mlx = l.filter(|l| l.mlx.available);
        let formats = mlx.map(|_| {
            let one = |mlx: bool, name: &'static str, key: &str| {
                let is = on.mlx == mlx;
                row()
                    .key(name)
                    .center()
                    .min_h(32.0)
                    .px(14.0)
                    .radius(ROUND)
                    .target()
                    .checked(is)
                    .role(Role::RadioButton)
                    .label(self.word(key))
                    .on_press(here(Here::Mlx(mlx)))
                    .when(is, |r| r.fill(t.background).shadow(1.0, 3.0, Color::BLACK.with_alpha(0.1)))
                    .child(small(t, self.word(key)).weight(500.0).color(if is { t.text } else { t.muted }))
            };
            row()
                .wrap()
                .align_self(Align::Start)
                .role(Role::RadioGroup)
                .label(self.word("localModels.mlx.format"))
                .gap(4.0)
                .p(4.0)
                .radius(20.0)
                .fill(t.surface)
                .child(one(false, "format-gguf", "localModels.mlx.gguf"))
                .child(one(true, "format-mlx", "localModels.mlx.mlx"))
        });
        let engine = l.filter(|_| on.mlx).map(|l| {
            let (state, words) = if l.mlx.installed {
                ("localModels.mlx.installed", "localModels.mlx.remove")
            } else if l.mlx.outdated {
                ("localModels.mlx.outdated", "localModels.mlx.update")
            } else {
                ("localModels.mlx.missing", "localModels.mlx.install")
            };
            let press = if l.mlx.installed {
                let sure = Question(
                    self.word("localModels.mlx.confirmRemove"),
                    self.word(words),
                    ask("mlx", ChatCommand::LocalMlx { on: false }),
                );
                here(Here::Sure(Some(Box::new(sure))))
            } else {
                ask("mlx", ChatCommand::LocalMlx { on: true })
            };
            let about = small(t, format!("{} {}", self.word("localModels.mlx.about"), self.word(state)));
            let button = self
                .quiet(None, self.word(words), press, self.busy() || self.downloading())
                .key("mlx-engine");
            let inside = if self.narrow {
                col().align(Align::Start).gap(8.0).child(about).child(button)
            } else {
                row().gap(8.0).child(about.grow()).child(button)
            };
            inside.px(16.0).py(12.0).radius(16.0).fill(t.surface)
        });
        // MLX's server only runs chat models.
        let jobs = (!on.mlx).then(|| {
            let chip = |job: &'static str| {
                let is = on.job == job;
                let words = w.say("localModels.search.jobs", &[("job", job.into())]);
                row()
                    .key(format!("job-{job}"))
                    .fixed()
                    .center()
                    .min_h(36.0)
                    .px(14.0)
                    .radius(ROUND)
                    .border(1.0, if is { t.text } else { t.border })
                    .hover_fill(if is { t.text } else { hover(t) })
                    .when(is, |r| r.fill(t.text))
                    .target()
                    .role(Role::RadioButton)
                    .label(words.clone())
                    .checked(is)
                    .on_press(here(Here::Job(job)))
                    .child(small(t, words).weight(500.0).color(if is { t.background } else { t.muted }))
            };
            row()
                .wrap()
                .gap(6.0)
                .role(Role::RadioGroup)
                .label(self.word("localModels.search.job"))
                .children(["chat", "speak", "listen", "embed"].map(chip))
        });
        let field = self.pill(
            Pic::Search,
            input(on.query.clone())
                .key("find-model")
                .label(self.word("localModels.search.label"))
                .placeholder(self.word("localModels.search.placeholder"))
                .on_input(|s| here(Here::Query(Typed(s)))),
        );
        col()
            .key("find")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(self.word("localModels.search.title")))
            .maybe(formats)
            .maybe(engine)
            .maybe(jobs)
            .child(field)
            .child(
                col()
                    .align(Align::Stretch)
                    .px(4.0)
                    .child(small(t, self.word("localModels.search.hint"))),
            )
            .maybe(self.results())
    }

    /// A field with a small picture at its start, 44 high.
    pub(crate) fn pill(&self, picture: Pic, field: El<Msg>) -> El<Msg> {
        let t = self.t;
        row()
            .gap(8.0)
            .min_h(44.0)
            .px(16.0)
            .radius(ROUND)
            .border(1.0, t.border)
            .focus_border(t.text.with_alpha(0.4))
            .child(pic(picture, 15.0).fixed().color(t.muted))
            .child(
                field
                    .placeholder_color(t.text.with_alpha(0.5))
                    .grow()
                    .font_size(14.0)
                    .line_height(20.0 / 14.0)
                    .fill(t.background)
                    .border(0.0, t.border)
                    .px(0.0)
                    .py(12.0),
            )
    }

    fn results(&self) -> Option<El<Msg>> {
        let (t, w, on) = (self.t, self.w, self.on());
        let note = |words: El<Msg>| Some(col().align(Align::Stretch).px(6.0).py(8.0).child(words));
        let found = match &on.search {
            Search::Idle => return None,
            Search::Searching => {
                return note(style::shimmer(t, tiny(t, self.word("localModels.search.searching"))).role(Role::Status));
            }
            Search::Failed(error) => {
                let words = w.say("localModels.search.failed", &[("error", error.into())]);
                return note(say(words).color(t.danger).role(Role::Alert));
            }
            Search::Found(found) if found.is_empty() => {
                let key = if on.mlx || on.job == "chat" {
                    "localModels.search.empty"
                } else {
                    "localModels.search.emptyJob"
                };
                return note(tiny(t, w.say(key, &[("query", (&on.searched).into())])).role(Role::Status));
            }
            Search::Found(found) => found,
        };
        Some(self.rows(found.iter().map(|m| self.result(m)).collect()).key("results"))
    }

    fn result(&self, m: &HubModel) -> El<Msg> {
        let (t, w, on) = (self.t, self.w, self.on());
        let (owner, name) = m.repo.split_once('/').unwrap_or(("", &m.repo));
        let open = on.sizes.as_ref().filter(|s| s.repo == m.repo);
        let mut about = Vec::new();
        if let Some(params) = m.params.filter(|p| *p > 0.0) {
            let params = w.amount((params / 1e8).round() / 10.0);
            about.push(small(t, w.say("localModels.search.params", &[("params", (&params).into())])));
        }
        if let Some(size) = m.size.filter(|s| *s > 0.0) {
            about.push(small(t, w.say("localModels.sizeAbout", &[("size", self.gb(size))])));
        }
        let count = w.compact(m.downloads);
        about.push(small(t, w.say("localModels.search.downloads", &[("count", (&count).into())])));
        if m.gated {
            about.push(small(t, self.word("localModels.search.gated")).color(t.danger));
        } else if let Some(fit) = &m.fit {
            about.extend(self.fit(fit));
        }
        // The name first: what is left of the line is its owner's.
        let title = row()
            .gap(4.0)
            .child(say(name).weight(500.0).truncate().tooltip(m.repo.clone()))
            .child(say(owner).color(t.muted).truncate().grow());
        let words = self.word(if open.is_some() {
            "localModels.search.hideSizes"
        } else {
            "localModels.search.sizes"
        });
        let sizes = self
            .quiet(None, words, here(Here::Sizes(m.repo.clone())), false)
            .key(format!("sizes-{}", m.repo))
            .expanded(open.is_some())
            .child(pic(if open.is_some() { Pic::Less } else { Pic::Down }, 13.0));
        let get_it = self
            .get_button(
                Some(Pic::Download),
                self.word("localModels.search.get"),
                get(&m.repo, None, on.engine()),
                self.downloading() || m.gated,
            )
            .role(Role::Button)
            .label(w.say("localModels.suggested.getName", &[("name", name.into())]))
            .tooltip(self.word("localModels.search.getTip"))
            .key(format!("get-{}", m.repo));
        let top = row()
            .gap(12.0)
            .child(self.maker(m.maker.as_ref(), 36.0))
            .child(col().grow().align(Align::Stretch).gap(2.0).child(title).child(facts(about)))
            .child(sizes)
            .child(get_it);
        let files = open.map(|s| match &s.files {
            None => tiny(t, self.word("localModels.search.loadingSizes")).role(Role::Status),
            Some(Err(error)) => tiny(t, error.clone()).color(t.danger).role(Role::Alert),
            Some(Ok(files)) if files.quants.is_empty() => tiny(t, self.word("localModels.search.noSizes")),
            Some(Ok(files)) => self.files(files),
        });
        col().align(Align::Stretch).gap(8.0).px(16.0).py(12.0).child(top).maybe(files)
    }

    fn files(&self, files: &HubFiles) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let last = files.quants.len().saturating_sub(1);
        let rows = files.quants.iter().enumerate().map(|(i, q)| {
            let size = w.say("localModels.size", &[("size", self.gb(q.size))]);
            let parts = (q.parts > 1).then(|| small(t, w.say("localModels.search.parts", &[("count", q.parts.into())])));
            let best =
                (files.pick.as_ref() == Some(&q.file)).then(|| badge(self.word("localModels.search.pick"), t.background, t.text, None));
            let about = text(q.quant.clone())
                .mono()
                .font_size(13.0)
                .line_height(1.5)
                .tooltip(q.file.clone());
            let about = [Some(about), Some(say(size).color(t.muted)), parts, best];
            let about = facts(about.into_iter().flatten().chain(self.fit(&q.fit)).collect()).grow();
            let press = get(&files.repo, Some(&q.file), self.on().engine());
            let button = self
                .quiet(
                    Some(Pic::Download),
                    self.word("localModels.search.get"),
                    press,
                    self.downloading() || files.gated,
                )
                .key(format!("get-{}", q.file));
            col()
                .align(Align::Stretch)
                .child(row().gap(8.0).py(8.0).child(about).child(button))
                .maybe((i < last).then(|| ui::divider(t)))
        });
        col().align(Align::Stretch).px(12.0).radius(12.0).fill(t.surface).children(rows)
    }

    /// A file or a link.
    fn more(&self) -> El<Msg> {
        let on = self.on();
        let head = row()
            .key("more-ways")
            .justify(Justify::Between)
            .min_h(24.0)
            .radius(8.0)
            .target()
            .role(Role::Button)
            .label(self.word("localModels.more.title"))
            .expanded(on.more)
            .on_press(here(Here::More))
            .child(say(self.word("localModels.more.title")).weight(500.0))
            .child(pic(if on.more { Pic::Less } else { Pic::Down }, 14.0).color(self.t.muted));
        let inside = on.more.then(|| {
            let file = self
                .quiet(
                    Some(Pic::Folder),
                    self.word("localModels.more.addFile"),
                    ask("file", ChatCommand::LocalFile),
                    self.busy(),
                )
                .key("add-file")
                .min_h(44.0)
                .px(16.0)
                .align_self(Align::Start);
            let field = self.pill(
                Pic::Link,
                input(on.link.clone())
                    .key("model-link")
                    .label(self.word("localModels.more.linkLabel"))
                    .placeholder(self.word("localModels.more.linkPlaceholder"))
                    .placeholder_color(self.t.text.with_alpha(0.5))
                    .on_input(|s| here(Here::Link(Typed(s))))
                    .on_submit(here(Here::GetLink)),
            );
            let off = self.downloading() || on.link.trim().is_empty();
            let button = self
                .quiet(
                    Some(Pic::Download),
                    self.word("localModels.more.download"),
                    here(Here::GetLink),
                    off,
                )
                .key("link-get")
                .min_h(44.0)
                .px(16.0);
            let form = if self.narrow {
                col().align(Align::Stretch).gap(8.0).child(field).child(button)
            } else {
                row().gap(8.0).child(field.grow()).child(button)
            };
            col().align(Align::Stretch).gap(8.0).pt(12.0).child(file).child(form)
        });
        self.boxed().px(16.0).py(10.0).child(head).maybe(inside)
    }

    /// The question before something is removed, over the page.
    pub(crate) fn local_question(&self) -> Option<El<Msg>> {
        let Question(words, yes, press) = &**self.on().sure.as_ref()?;
        Some(self.question(words.clone(), yes.clone(), press.clone(), here(Here::Sure(None))))
    }

    pub(crate) fn question(&self, words: String, yes: String, does: Msg, not: Msg) -> El<Msg> {
        let t = self.t;
        let no = style::button(t, self.word("settings.models.cancel"), not.clone());
        let yes = style::main_button(t, yes, does).key("sure");
        let buttons = row().wrap().justify(Justify::End).gap(8.0).child(no).child(yes);
        ui::dialog(t, words, not, buttons).key("local-sure")
    }
}

/// How far something is, of 1; none when it can't be told.
pub(crate) fn track(t: &Theme, share: Option<f64>, name: String, thick: f32) -> El<Msg> {
    let done = share.map_or(0.25, |s| s.max(0.02)) as f32;
    let bar = row().h(thick).w_part(done).fixed().radius(f64::from(thick) / 2.0).fill(t.accent);
    let bar = if share.is_none() { bar.pulse(2.0, 0.0) } else { bar };
    let track = row()
        .w_full()
        .h(thick)
        .radius(f64::from(thick) / 2.0)
        .clip()
        .fill(t.surface)
        .role(Role::ProgressIndicator)
        .label(name)
        .child(bar);
    match share {
        Some(s) => track.range((s * 100.0).round(), 0.0, 100.0),
        None => track,
    }
}

/// `RunState`
pub(crate) fn runs(t: &Theme, w: &Words, m: &LocalModel) -> El<Msg> {
    let ready = m.reading.is_none() && m.running.as_ref().is_some_and(|r| r.ready);
    let words = match &m.reading {
        _ if ready => w.t("localModels.installed.running"),
        Some(ahead) => {
            let share = w.percent(ahead.share.unwrap_or(0.0));
            w.say("localModels.installed.preparing", &[("share", (&share).into())])
        }
        None => w.t("localModels.installed.starting"),
    };
    let dot = row().fixed().size(6.0, 6.0).radius(3.0).fill(GREEN);
    row()
        .fixed()
        .gap(6.0)
        .child(if ready { dot } else { dot.pulse(2.0, 0.0) })
        .child(small(t, words).weight(500.0).color(t.text.with_alpha(0.8)))
}
