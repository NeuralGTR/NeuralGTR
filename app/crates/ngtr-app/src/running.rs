//! The header's button for the models running on this computer, in chats and in Code (`RunningModels`): each one holds
//! memory until it stops, so it is there while one runs or downloads, and its menu stops them.

use everglass::prelude::*;
use ngtr_chat::{COMMAND, ChatCommand, ChatState, Download, LocalModel};
use serde_json::{Value, json};

use crate::chats::{Act, Asked};
use crate::chats_settings::{Section, Setting};
use crate::chats_view::say;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::local_models_view::{GREEN, runs, track};
use crate::models_settings::{Models, Part, go};
use crate::models_settings_view::tile_of;
use crate::style::{self, hover};
use crate::words::Words;

#[derive(Debug, Clone)]
pub enum Runs {
    Show(bool),
    Stop(Vec<String>),
    /// Settings, Models, On this computer.
    Manage,
}

#[derive(Default)]
pub(crate) struct Running {
    open: bool,
    /// The models that were asked to stop and haven't answered.
    stopping: Vec<String>,
    trouble: Option<String>,
}

/// `max-w-[calc(100vw-1.5rem)]`
const EDGE: f32 = 12.0;

impl Desk {
    pub(crate) fn runs(&mut self, what: Runs, cx: &mut Cx<Msg>) {
        match what {
            Runs::Show(open) => (self.runs.open, self.runs.trouble) = (open, None),
            Runs::Stop(ids) => {
                self.runs.trouble = None;
                for id in ids {
                    if self.runs.stopping.contains(&id) {
                        continue;
                    }
                    self.runs.stopping.push(id.clone());
                    let command = ChatCommand::LocalStop { id: id.clone() };
                    self.out(Out::Call(Tag::Chat(Asked::Stopped(id)), COMMAND, Some(json!(command))));
                }
            }
            Runs::Manage => {
                self.runs.open = false;
                self.update(Msg::Chat(Act::Setting(Setting::Open(Some(Section::Models)))), cx);
                self.update(go(Models::Part(Part::Local)), cx);
            }
        }
    }

    pub(crate) fn run_stopped(&mut self, id: &str, reply: Result<Value, String>) {
        self.runs.stopping.retain(|s| s != id);
        if let Err(error) = reply {
            self.runs.trouble = Some(error);
        }
    }

    pub(crate) fn running_models(&self, env: &Env, after: f32) -> Option<El<Msg>> {
        let state = self.chats.state.as_ref()?;
        self.runs
            .button(&env.theme, &self.words, state, env.size.width as f32, after, false)
    }
}

impl Running {
    /// `after` is how much room there is between the button's end and the window's. With `tight` there is none for words.
    pub(crate) fn button(&self, t: &Theme, w: &Words, s: &ChatState, wide: f32, after: f32, tight: bool) -> Option<El<Msg>> {
        let models = s.local.as_ref().map_or(&[][..], |l| &l.models);
        let running: Vec<&LocalModel> = models.iter().filter(|m| m.running.is_some()).collect();
        let load: &Download = &s.local_download;
        if running.is_empty() && !load.busy() {
            return None;
        }
        // Said to be running only once a message would be answered right away.
        let ready = |m: &&LocalModel| m.reading.is_none() && m.running.as_ref().is_some_and(|r| r.ready);
        let preparing = !running.iter().all(ready);
        let count = w.say("localModels.running.button", &[("count", running.len().into())]);
        let (name, words) = if preparing {
            let words = w.t("localModels.running.preparing");
            (words.clone(), words)
        } else if running.is_empty() {
            (downloading(w, load), w.t("localModels.running.downloadingShort"))
        } else {
            (count.clone(), count)
        };
        let phone = wide < 640.0;
        let on = !running.is_empty() && !preparing;
        let ring = row().fixed().center().size(10.0, 10.0).radius(5.0);
        let dot = row().fixed().size(8.0, 8.0).radius(4.0);
        let dot = if on {
            ring.fill(GREEN.with_alpha(0.25)).child(dot.fill(GREEN))
        } else {
            ring.child(dot.fill(t.accent).pulse(2.0, 0.0))
        };
        let button = row()
            .key("running-models")
            .fixed()
            .center()
            .gap(8.0)
            .border(1.0, t.border)
            .color(t.muted)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(name.clone())
            .expanded(self.open)
            .on_press(Msg::Runs(Runs::Show(!self.open)))
            .child(dot);
        let button = if phone {
            button.size(40.0, 40.0).radius(20.0)
        } else if tight {
            button.size(36.0, 36.0).radius(18.0).tooltip(name)
        } else {
            button.h(36.0).px(12.0).radius(18.0).child(say(words))
        };
        let menu = self.open.then(|| {
            let width = 320.0_f32.min(wide - 2.0 * EDGE);
            // Where it would leave the window on the left it goes on past its button's end.
            let past = (after + width + EDGE - wide).max(0.0).min((after - EDGE).max(0.0));
            self.menu(t, w, s, &running, load)
                .w(width)
                .layer()
                .absolute(Some(if phone { 48.0 } else { 44.0 }), Some(-past), None, None)
                .on_dismiss(Msg::Runs(Runs::Show(false)))
                .allow(everglass::Rule::Spills, "a menu under its button")
        });
        Some(row().fixed().child(button).maybe(menu))
    }

    fn menu(&self, t: &Theme, w: &Words, s: &ChatState, running: &[&LocalModel], load: &Download) -> El<Msg> {
        let small = |words: String| text(words).font_size(12.0).line_height(16.0 / 12.0);
        let tile = |maker: Option<&String>| tile_of(t, "", maker.and_then(|m| s.maker_tiles.get(m)), 32.0);
        let line = || row().gap(12.0).px(8.0).py(8.0);
        let quiet = |words: String, press| {
            row()
                .fixed()
                .h(32.0)
                .px(12.0)
                .radius(16.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(words.clone())
                .on_press(press)
                .child(small(words))
        };
        let head = col()
            .align(Align::Stretch)
            .px(8.0)
            .pt(4.0)
            .pb(8.0)
            .child(say(w.t("localModels.running.title")).weight(600.0).role(Role::Heading))
            .child(small(w.t("localModels.running.hint")).color(t.muted));
        let rows = running.iter().map(|m| {
            let stop = quiet(w.t("localModels.running.stop"), Msg::Runs(Runs::Stop(vec![m.id.clone()])))
                .key("stop")
                .label(w.say("localModels.running.stopName", &[("name", (&m.name).into())]))
                .border(1.0, t.border);
            let what = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .child(say(m.name.clone()).weight(500.0).truncate())
                .child(runs(t, w, m));
            line()
                .key(format!("running-{}", m.id))
                .child(tile(m.maker.as_ref()))
                .child(what)
                .child(style::off(stop, self.stopping.contains(&m.id), 0.5))
        });
        let maker = match load {
            Download::Preparing { maker, .. } | Download::Downloading { maker, .. } => maker.as_ref(),
            _ => None,
        };
        let load = load.busy().then(|| {
            let words = downloading(w, load);
            let what = col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .gap(6.0)
                .child(say(words.clone()).truncate())
                .child(track(t, load.share(), words, 4.0));
            line().key("running-download").child(tile(maker)).child(what)
        });
        let trouble = self.trouble.as_ref().map(|e| {
            row()
                .px(8.0)
                .pb(4.0)
                .role(Role::Alert)
                .child(small(e.clone()).color(t.danger).grow())
        });
        let all = (running.len() > 1).then(|| {
            let ids = running.iter().map(|m| m.id.clone()).collect();
            quiet(w.t("localModels.running.stopAll"), Msg::Runs(Runs::Stop(ids)))
                .key("stop-all")
                .color(t.danger)
        });
        let manage = quiet(w.t("localModels.running.manage"), Msg::Runs(Runs::Manage))
            .key("manage-local")
            .color(t.muted);
        let foot = row().px(4.0).pt(8.0).child(manage).child(spacer()).maybe(all);
        col()
            .align(Align::Stretch)
            .p(8.0)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
            .shadow(8.0, 24.0, everglass::Color::BLACK.with_alpha(if t.dark { 0.4 } else { 0.08 }))
            .role(Role::Dialog)
            .label(w.t("localModels.running.title"))
            .child(head)
            .children(rows)
            .maybe(load)
            .maybe(trouble)
            .child(ui::divider(t))
            .child(foot)
    }
}

fn downloading(w: &Words, load: &Download) -> String {
    let label = match load {
        Download::Preparing { label, .. } | Download::Downloading { label, .. } => label.as_str(),
        _ => "",
    };
    w.say("localModels.running.downloading", &[("name", label.into())])
}
