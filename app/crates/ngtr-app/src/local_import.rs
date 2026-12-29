//! Importing Safetensors weights (`web/src/components/chat/local-import.tsx`): a model of Hugging Face or a folder
//! becomes one in the list. The host reads, converts and shrinks it; its `local_import` says how far it is.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Checked, Import, ImportDo};

use crate::chats_settings::Typed;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::local_models::{Ask, Here, Question, ask, here};
use crate::local_models_view::{lines, small, title};
use crate::style;
use crate::style::{GREEN_INK, Pic, pic};

const UV: &str = "https://docs.astral.sh/uv/getting-started/installation/";

#[derive(Debug, Clone)]
pub enum Weights {
    Repo(Typed),
    Check,
    /// A folder, another size, the start, or the end of it.
    Do(ImportDo, Option<String>),
    Details,
}

#[derive(Default)]
pub(crate) struct Importing {
    repo: String,
    details: bool,
    pub trouble: Option<String>,
}

impl Importing {
    pub fn act(&mut self, what: Weights, out: &dyn Fn(Out)) {
        let (what, repo, quant) = match what {
            Weights::Repo(Typed(s)) => {
                self.repo = s.chars().take(300).collect();
                return;
            }
            Weights::Details => {
                self.details = !self.details;
                return;
            }
            Weights::Check => {
                let repo = self.repo.trim().to_owned();
                if repo.is_empty() {
                    return;
                }
                (ImportDo::Check, Some(repo), None)
            }
            Weights::Do(what, quant) => (what, None, quant),
        };
        (self.trouble, self.details) = (None, false);
        ask(Ask::Import, ChatCommand::LocalImport { what, repo, quant }, out);
    }
}

fn go(what: Weights) -> Msg {
    here(Here::Weights(what))
}
fn run(what: ImportDo) -> Msg {
    go(Weights::Do(what, None))
}
/// The name of a choice in a message (`selectKey`).
fn select_key(id: &str) -> String {
    let mut parts = id.split('-');
    let mut key = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let mut chars = part.chars();
        key.extend(chars.next().map(|c| c.to_ascii_uppercase()));
        key.push_str(chars.as_str());
    }
    key
}

impl Page<'_> {
    fn import_word(&self, key: &str) -> String {
        self.word(&format!("localModels.import.{key}"))
    }

    pub(crate) fn import(&self) -> El<Msg> {
        let t = self.t;
        let (view, form) = (&self.s.local_import, &self.on().weights);
        let idle = matches!(**view, Import::Idle | Import::Failed { .. } | Import::Done { .. });
        let ways = idle.then(|| {
            let field = self.pill(
                Pic::Upload,
                input(form.repo.clone())
                    .key("import-repo")
                    .label(self.import_word("label"))
                    .placeholder(self.import_word("placeholder"))
                    .placeholder_color(t.text.with_alpha(0.5))
                    .on_input(|s| go(Weights::Repo(Typed(s))))
                    .on_submit(go(Weights::Check)),
            );
            let check = self
                .quiet(None, self.import_word("check"), go(Weights::Check), form.repo.trim().is_empty())
                .key("import-check")
                .min_h(44.0)
                .px(16.0);
            let line = if self.narrow {
                col().align(Align::Stretch).gap(8.0).child(field).child(check)
            } else {
                row().gap(8.0).child(field.grow()).child(check)
            };
            let folder = self
                .quiet(Some(Pic::Folder), self.import_word("folder"), run(ImportDo::Folder), false)
                .key("import-folder")
                .min_h(44.0)
                .px(16.0)
                .align_self(Align::Start);
            col().align(Align::Stretch).gap(8.0).child(line).child(folder)
        });
        let state = match &**view {
            Import::Idle => None,
            Import::Checking { source } => Some(self.checking(source)),
            Import::Checked(c) => Some(self.checked(c)),
            Import::Working {
                source,
                quant,
                step,
                progress,
            } => Some(self.working(source, quant, step, *progress)),
            Import::Done { name, size } => {
                let words = self
                    .w
                    .say("localModels.import.done", &[("name", name.into()), ("size", self.gb(*size))]);
                Some(
                    row()
                        .gap(6.0)
                        .px(16.0)
                        .py(12.0)
                        .radius(16.0)
                        .fill(t.surface)
                        .child(pic(Pic::Check, 14.0).color(GREEN_INK).fixed())
                        .child(say(words).grow().role(Role::Status)),
                )
            }
            Import::Failed { error, detail } => Some(self.failed(error, detail)),
        };
        col()
            .key("import")
            .align(Align::Stretch)
            .gap(8.0)
            .child(title(self.import_word("title")))
            .child(small(t, self.import_word("hint")).px(4.0))
            .maybe(ways)
            .maybe(state)
            .maybe(form.trouble.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert)))
    }

    fn import_box(&self) -> El<Msg> {
        self.boxed().gap(8.0).px(16.0).py(12.0)
    }
    fn import_cancel(&self) -> El<Msg> {
        self.quiet(None, self.import_word("cancel"), run(ImportDo::Cancel), false)
            .key("import-cancel")
    }

    fn checking(&self, source: &str) -> El<Msg> {
        let words = self.w.say("localModels.import.checking", &[("source", source.into())]);
        let words = style::shimmer(self.t, say(words)).truncate().role(Role::Status);
        self.import_box()
            .child(row().gap(12.0).child(words.grow()).child(self.import_cancel()))
    }

    fn no_uv(&self, size: f32) -> El<Msg> {
        let danger = self.t.danger;
        let words = self.import_word("noUv");
        let mut spans = Vec::new();
        for (i, part) in words.split("<link>").enumerate() {
            match part.split_once("</link>") {
                Some((link, after)) if i > 0 => {
                    spans.push(Span::new(link).color(danger).link(UV));
                    spans.push(Span::new(after).color(danger));
                }
                _ => spans.push(Span::new(part).color(danger)),
            }
        }
        let high = if size < 13.0 { 16.0 } else { 20.0 };
        rich(spans).font_size(size).line_height(high / size).on_link(Msg::Link)
    }

    fn checked(&self, c: &Checked) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        // 4.0 billion, 135 million (`paramsOf`).
        let (params, unit) = if c.params >= 1e9 {
            ((c.params / 1e8).round() / 10.0, "billion")
        } else {
            ((c.params / 1e6).round().max(1.0), "million")
        };
        let summary = w.say(
            "localModels.import.summary",
            &[
                ("params", crate::words::Arg::Text(w.amount(params))),
                ("unit", unit.into()),
                ("download", self.gb(c.download)),
                ("folder", if c.remote { "no" } else { "yes" }.into()),
            ],
        );
        let choices = c.quants.iter().map(|q| {
            let words = if q == "F16" { self.import_word("unquantized") } else { q.clone() };
            (words, go(Weights::Do(ImportDo::Quant, Some(q.clone()))))
        });
        let on = c.quants.iter().position(|q| *q == c.quant).unwrap_or(0);
        let size = self
            .select(self.import_word("size"), choices.collect(), on)
            .key("import-size")
            .radius(crate::style::ROUND)
            .px(12.0)
            .min_h(36.0);
        let result = w.say(
            "localModels.import.result",
            &[("size", self.gb(c.result)), ("disk", self.gb(c.disk))],
        );
        let sizes = vec![say(self.import_word("size")), size, small(t, result)];
        let start = self
            .get_button(
                Some(Pic::Upload),
                self.import_word("start"),
                run(ImportDo::Start),
                c.disk_short || !c.uv || c.params <= 0.0,
            )
            .key("import-start");
        let no_uv = (!c.uv).then(|| {
            row()
                .align(Align::Start)
                .gap(6.0)
                .child(pic(Pic::Alert, 13.0).color(t.danger).fixed())
                .child(self.no_uv(12.0).grow())
        });
        self.import_box()
            .child(say(c.source.clone()).weight(500.0))
            .child(small(t, summary))
            .child(lines(8.0, 8.0, sizes))
            .child(lines(8.0, 4.0, self.fit(&c.fit)))
            .maybe(no_uv)
            .child(lines(8.0, 8.0, vec![start, self.import_cancel()]))
    }

    fn working(&self, source: &str, quant: &str, step: &str, progress: Option<f64>) -> El<Msg> {
        let t = self.t;
        let stop = self.import_word("stop");
        let sure = Question(self.import_word("confirmStop"), stop.clone(), run(ImportDo::Cancel));
        let stop = self
            .quiet(None, stop, here(Here::Sure(Some(Box::new(sure)))), false)
            .key("import-stop");
        let what = rich(vec![Span::new(source).bold(), Span::new(" "), Span::new(quant).color(t.muted)]);
        let what = what.font_size(14.0).line_height(20.0 / 14.0);
        let step = self.w.say("localModels.import.step", &[("step", step.into())]);
        let what = col()
            .grow()
            .align(Align::Stretch)
            .child(what)
            .child(small(t, step).role(Role::Status));
        self.import_box()
            .child(row().gap(12.0).child(what).child(stop))
            .child(self.progress(progress, self.import_word("progressLabel")))
    }

    fn failed(&self, error: &str, detail: &str) -> El<Msg> {
        let t = self.t;
        let words = if error == "no-uv" {
            self.no_uv(14.0)
        } else {
            let (key, detail) = (select_key(error), select_key(if error == "source" { detail } else { "" }));
            let values = [("error", (&key).into()), ("detail", (&detail).into())];
            say(self.w.say("localModels.import.errors", &values)).color(t.danger)
        };
        let open = self.on().weights.details;
        let details = (!detail.is_empty() && error != "source").then(|| {
            let words = self.import_word("details");
            let head = row()
                .key("import-details")
                .gap(4.0)
                .min_h(24.0)
                .target()
                .role(Role::Button)
                .label(words.clone())
                .expanded(open)
                .on_press(go(Weights::Details))
                .child(pic(if open { Pic::Down } else { Pic::Next }, 10.0).color(t.muted))
                .child(small(t, words));
            let log = text(detail)
                .mono()
                .font_size(11.0)
                .line_height(16.0 / 11.0)
                .color(t.muted)
                .selectable(true);
            let log = open.then(|| col().align(Align::Stretch).scroll().max_h(160.0).child(log.fixed()));
            col().align(Align::Stretch).gap(4.0).child(head).maybe(log)
        });
        self.boxed()
            .border(1.0, t.danger.with_alpha(0.4))
            .gap(4.0)
            .px(16.0)
            .py(12.0)
            .role(Role::Alert)
            .child(words)
            .maybe(details)
    }
}
