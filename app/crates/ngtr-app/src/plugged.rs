//! What turned-on plugins add to Code (`PluginSections` in `inspector.tsx`, docs/product/code.md#plugins): their text in the
//! overview, the project's own with whether they are on, and the buttons over the message field. Turning one on is asked
//! about by the host. Their own pages are in frames (`frames.rs`).

use everglass::prelude::*;
use ngtr_text::markdown::{Block, parse};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::frames::Who;
use crate::markdown::Paper;
use crate::overview::{About, body, section, small};
use crate::style::hover;

/// `PluginInfo` in `web/src/lib/agent/plugins.ts`.
#[derive(Deserialize)]
struct Plugin {
    id: String,
    scope: String,
    name: String,
    approved: bool,
    error: Option<String>,
    #[serde(default)]
    slots: Vec<Slot>,
}

#[derive(Deserialize)]
#[serde(tag = "slot", rename_all = "lowercase")]
enum Slot {
    Composer {
        label: String,
        prompt: String,
    },
    Inspector {
        title: String,
        markdown: String,
        /// `markdown`, once it is read.
        #[serde(skip)]
        blocks: Vec<Block>,
    },
    Panel {
        id: String,
        title: String,
        /// `inspector`, or `settings`.
        place: String,
    },
    #[serde(other)]
    Other,
}

#[derive(Default)]
pub(crate) struct Plugged {
    /// Whose list this is.
    project: Option<String>,
    /// Whether a turn was running when it was read: one asks about the project's plugins.
    running: bool,
    all: Vec<Plugin>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Plug {
    /// Asks about each of the project's that isn't on yet.
    Review,
    Off(String),
}

impl Plugged {
    /// The pages for the overview, with the plugin and the panel each is of.
    pub fn panels(&self) -> impl Iterator<Item = (Who, &str, &str)> {
        let place = self.project.as_deref().unwrap_or_default();
        self.all.iter().flat_map(move |p| {
            p.slots.iter().filter_map(move |slot| match slot {
                Slot::Panel { id, title, place: at } if at == "inspector" => {
                    Some((Who::of_panel(place, &p.id, id, title, &p.name), &*p.id, &**id))
                }
                _ => None,
            })
        })
    }
}

impl Desk {
    /// Reads them when the open session's project is another one than before, and when a turn starts or ends.
    pub(crate) fn plugins_changed(&mut self) {
        let project = self.work_project();
        let running = self.running();
        if self.plugged.project != project {
            self.plugged = Plugged {
                project,
                running,
                all: Vec::new(),
            };
            self.read_plugins(false);
        } else if std::mem::replace(&mut self.plugged.running, running) != running {
            self.read_plugins(false);
        }
    }

    /// Reads them again: one may have been turned on or off, here or in Settings.
    pub(crate) fn read_plugins(&self, ask: bool) {
        if let Some(project) = &self.plugged.project {
            let arg = json!({ "project": project, "ask": ask });
            self.out(Out::Call(Tag::Plugins(project.clone()), "code:plugins", Some(arg)));
        }
    }

    pub(crate) fn have_plugins(&mut self, project: &str, value: Value) {
        if self.plugged.project.as_deref() != Some(project) {
            return;
        }
        #[derive(Deserialize)]
        struct List {
            plugins: Vec<Plugin>,
        }
        let mut all = serde_json::from_value(value).map_or_else(|_| Vec::new(), |l: List| l.plugins);
        for slot in all.iter_mut().flat_map(|p| &mut p.slots) {
            if let Slot::Inspector { markdown, blocks, .. } = slot {
                *blocks = parse(markdown);
                self.draw_visuals(blocks);
            }
        }
        self.plugged.all = all;
    }

    pub(crate) fn plug(&self, what: Plug) {
        match (what, &self.plugged.project) {
            (Plug::Review, _) => self.read_plugins(true),
            (Plug::Off(id), Some(project)) => {
                let arg = json!({ "project": project, "id": id });
                self.out(Out::Call(Tag::PluginOff, "code:plugin-forget", Some(arg)));
            }
            _ => {}
        }
    }

    /// The overview's sections of them.
    pub(crate) fn plugin_sections(&self, t: &Theme) -> Vec<El<Msg>> {
        let say = |key: &str| self.words.t(&format!("code.inspector.{key}"));
        let mut all = Vec::new();
        for (i, slot) in self.plugged.all.iter().flat_map(|p| &p.slots).enumerate() {
            if let Slot::Inspector { title, blocks, .. } = slot {
                let id = format!("plugin-{i}");
                let paper = Paper {
                    t,
                    w: &self.words,
                    id: &id,
                    how: &self.reading,
                    size: 14.0,
                    bare: false,
                    canvas: !self.beside_main,
                    live: false,
                };
                all.push(section(t, title.clone(), [paper.blocks(blocks)]));
            }
        }
        for (who, ..) in self.plugged.panels() {
            let shown = crate::frames::frame(t, &self.words, &self.reading, &who);
            all.push(
                col()
                    .fixed()
                    .align(Align::Stretch)
                    .child(row().px(16.0).py(16.0).child(shown.grow().min_w(0.0)))
                    .child(ui::divider(t)),
            );
        }
        let own: Vec<&Plugin> = self.plugged.all.iter().filter(|p| p.scope == "project").collect();
        if own.is_empty() {
            return all;
        }
        let line = |p: &&Plugin| {
            let state = match &p.error {
                Some(error) => {
                    let error = [("error", error.into())];
                    small(self.words.say("code.inspector.canTBeUsed", &error)).color(t.danger)
                }
                None => small(say(if p.approved { "on" } else { "notTurnedOn" })).color(t.muted),
            };
            let off = p.approved.then(|| {
                self.link(t, "turnOff", About::Plugin(Plug::Off(p.id.clone())))
                    .key(format!("plugin-off-{}", p.id))
            });
            col()
                .align(Align::Stretch)
                .child(body(p.name.clone()).weight(500.0))
                .child(state)
                .maybe(off)
        };
        let list = col().align(Align::Stretch).gap(6.0).children(own.iter().map(line));
        let review = own.iter().any(|p| !p.approved && p.error.is_none()).then(|| {
            let link = self.link(t, "reviewAndTurnOn", About::Plugin(Plug::Review)).key("plugins-review");
            row().pt(8.0).child(link)
        });
        all.push(section(t, say("projectPlugins"), [Some(list), review].into_iter().flatten()));
        all
    }

    /// Their buttons over an empty message field: each fills in its prompt.
    pub(crate) fn plugin_prompts(&self, t: &Theme) -> Option<El<Msg>> {
        if !self.draft().is_empty() {
            return None;
        }
        let button = |p: &Plugin, s: &Slot| {
            let Slot::Composer { label, prompt } = s else { return None };
            let from = [("plugin", p.name.as_str().into())];
            Some(
                row()
                    .fixed()
                    .center()
                    .min_h(30.0)
                    .px(12.0)
                    .radius(18.0)
                    .border(1.0, t.border)
                    .color(t.muted)
                    .hover_color(t.text)
                    .hover_fill(hover(t))
                    .target()
                    .role(Role::Button)
                    .label(label.clone())
                    .tooltip(self.words.say("code.codeWorkspace.fromThePlugin", &from))
                    .on_press(Msg::About(About::Prompt(prompt.clone())))
                    .child(small(label.clone()).no_wrap()),
            )
        };
        let all = &self.plugged.all;
        let buttons: Vec<El<Msg>> = all.iter().flat_map(|p| p.slots.iter().filter_map(move |s| button(p, s))).collect();
        // One row that scrolls sideways, so the buttons never wrap over the field.
        (!buttons.is_empty()).then(|| {
            row()
                .key("plugin-prompts")
                .scroll_x()
                .margin(0.0, 0.0, 6.0, 0.0)
                .child(row().fixed().gap(6.0).children(buttons))
        })
    }
}
