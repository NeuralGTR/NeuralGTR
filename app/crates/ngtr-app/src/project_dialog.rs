//! Making a project, and its look, name, description and instructions later (`web/src/components/chat/project-dialog.tsx`),
//! and the frame every dialog of the chats is in (`web/src/components/ui/modal.tsx`).

use everglass::Color;
use everglass::prelude::*;

use crate::chats::Act;
use crate::chats_view::{Look, act, say};
use crate::desk::Msg;
use crate::knowledge_settings::small;
use crate::projects::{Change, Do, Form};
use crate::projects_view::{COLORS, ICONS, tile};
use crate::share::{Share, What};
use crate::style::{self, Pic, hover, pic};
use crate::view::round;
use crate::words::Words;

/// What a dialog is called, how wide it is, and what closes it.
pub(crate) struct Frame<'a> {
    pub key: &'static str,
    pub title: String,
    pub wide: f64,
    pub close: Msg,
    /// The window's size.
    pub size: (f64, f64),
    pub t: &'a Theme,
    pub w: &'a Words,
}

impl Frame<'_> {
    /// `inside` scrolls when the window is too low for it; `foot` stays.
    pub fn around(self, inside: El<Msg>, foot: Option<El<Msg>>) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let close = w.say("ui.modal.close", &[("value", (&self.title.to_lowercase()).into())]);
        let head = row()
            .fixed()
            .gap(8.0)
            .px(24.0)
            .pt(20.0)
            .pb(4.0)
            .child(
                text(self.title.clone())
                    .font_size(18.0)
                    .letter_spacing(style::tight(18.0))
                    .line_height(28.0 / 18.0)
                    .weight(600.0)
                    .role(Role::Heading)
                    .truncate()
                    .grow(),
            )
            .child(round(t, Pic::Close, 16.0, close, self.close.clone()).size(32.0, 32.0));
        // `max-h-[85dvh]`, less the title and the foot.
        let rest = 58.0 + if foot.is_some() { 70.0 } else { 0.0 };
        let most = (self.size.1 * 0.85 - rest).max(120.0);
        let card = col()
            .key(self.key)
            .role(Role::Dialog)
            .label(self.title)
            .fixed()
            .w((self.size.0 - 32.0).min(self.wide) as f32)
            .align(Align::Stretch)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
            .shadow(8.0, 24.0, Color::BLACK.with_alpha(if t.dark { 0.4 } else { 0.08 }))
            .on_dismiss(self.close)
            .child(head)
            .child(col().align(Align::Stretch).scroll().max_h(most as f32).child(inside.fixed()))
            .maybe(foot);
        row()
            .key(format!("{}-behind", self.key))
            .layer()
            .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .center()
            .fill(Color::BLACK.with_alpha(if t.dark { 0.6 } else { 0.35 }))
            .glass(style::BEHIND)
            .child(card)
    }
}

/// What went wrong, where it was asked for (`Notice` in `web/src/components/account/ui.tsx`).
pub(crate) fn trouble(t: &Theme, words: &str) -> El<Msg> {
    row()
        .role(Role::Alert)
        .px(14.0)
        .py(10.0)
        .radius(8.0)
        .border(1.0, t.danger)
        .child(say(words).color(t.danger).grow())
}

fn go(what: Change) -> Msg {
    act(Act::Project(Do::Form(what)))
}

impl Look<'_> {
    pub(crate) fn project_dialog(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let form = self.c.projects.form.as_ref()?;
        let word = |key: &str| w.t(&format!("chat.projectDialog.{key}"));
        let old = form.id.as_ref().and_then(|id| self.s.projects.iter().find(|p| p.id == *id));
        // A project that is gone meanwhile has nothing to edit.
        if form.id.is_some() && old.is_none() {
            return None;
        }
        let phone = size.0 < 640.0;
        let blank = |value: &str, name: String, hint: String| {
            let field = style::blank(t, value, name, hint).radius(12.0);
            field.placeholder_color(t.muted.with_alpha(0.7))
        };
        let named = |name: &str, end: Option<String>, field: El<Msg>| {
            let name = say(word(name)).weight(500.0);
            // Beside a long hint the name keeps its room.
            let head = row()
                .justify(Justify::Between)
                .gap(12.0)
                .child(name.fixed())
                .maybe(end.map(|e| small(t, e).min_w(0.0)));
            col().align(Align::Stretch).gap(6.0).child(head).child(field)
        };
        let save = go(Change::Save);
        let name = blank(&form.name, word("name"), word("eGThesis"))
            .key("project-name")
            .on_input(|s| go(Change::Name(s)))
            .on_submit(save.clone());
        let about = blank(&form.about, word("description"), word("descriptionPlaceholder"))
            .key("project-about")
            .spelled()
            .on_input(|s| go(Change::About(s)))
            .on_submit(save.clone());
        let told = blank(&form.instructions, word("instructions"), word("instructionsPlaceholder"))
            .key("project-told")
            .multiline()
            .spelled()
            .line_height(24.0 / 14.0)
            .min_h(142.0)
            .max_h(320.0)
            .on_input(|s| go(Change::Instructions(s)));
        let fields = col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(named("name", None, name))
            .child(named("description", None, about))
            .child(named("instructions", Some(word("instructionsHint")), told))
            .maybe(old.is_none().then(|| small(t, word("moreOnThePage")).line_height(20.0 / 12.0)));

        let shared = old.and_then(|p| p.shared.as_ref());
        let owner = shared.is_none_or(|s| s.role == "owner");
        let people = old.filter(|_| self.shares_projects()).map(|p| {
            let who = match shared {
                None => word("onlyYou"),
                Some(s) if owner => {
                    let others = s.members.saturating_sub(1) as usize;
                    w.say("chat.projectDialog.sharedWith", &[("others", others.into())])
                }
                Some(s) => w.say("chat.projectDialog.sharedBy", &[("name", (&s.owner_name).into())]),
            };
            let words = word(match (shared, owner) {
                (None, _) => "invite",
                (_, true) => "managePeople",
                _ => "leaveOrView",
            });
            let open = act(Act::Share(Share::Open(What::Project(p.id.clone()))));
            row()
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .radius(12.0)
                .border(1.0, t.border)
                .child(pic(Pic::Users, 17.0).color(t.muted))
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(say(word("people")).weight(500.0))
                        .child(small(t, who).truncate()),
                )
                .child(style::outline(t, words, open).key("project-people").min_h(34.0).px(14.0))
        });
        let delete = old.filter(|_| owner).map(|_| self.delete_project(form, shared.is_some()));

        let inside = col()
            .align(Align::Stretch)
            .gap(24.0)
            .px(24.0)
            .pt(12.0)
            .pb(24.0)
            .child(self.look_of(form, phone))
            .child(fields)
            .maybe(people)
            .maybe(delete);
        let foot = row()
            .fixed()
            .gap(8.0)
            .px(24.0)
            .py(16.0)
            .justify(Justify::End)
            .child(
                style::plain_button(t, word("cancel"), go(Change::Close))
                    .key("project-cancel")
                    .color(t.text),
            )
            .child(style::off(
                style::main_button(t, word(if old.is_some() { "save" } else { "create" }), save)
                    .key("project-save")
                    .px(20.0),
                form.name.trim().is_empty(),
                0.4,
            ));
        let foot = col().fixed().align(Align::Stretch).child(ui::divider(t)).child(foot);
        let frame = Frame {
            key: "project-dialog",
            title: word(if old.is_some() { "project" } else { "newProject" }),
            wide: 576.0,
            close: go(Change::Close),
            size,
            t,
            w,
        };
        Some(frame.around(inside, Some(foot)))
    }

    /// The tile as it will show, the icons and the colours.
    fn look_of(&self, form: &Form, phone: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("chat.projectDialog.{key}"));
        let named = |key: &str, id: &str| w.say(&format!("chat.projectDialog.{key}"), &[("id", id.into())]);
        let part = |name: &str, inside: El<Msg>| {
            let name = small(t, word(name).to_uppercase()).weight(500.0).letter_spacing(style::WIDE);
            col().align(Align::Stretch).gap(8.0).child(name).child(inside)
        };
        let icon = |(id, p): (&'static str, Pic)| {
            let on = form.icon.as_deref().unwrap_or("folder") == id;
            let cell = row()
                .key(format!("icon-{id}"))
                .center()
                .ratio(1.0)
                .radius(8.0)
                .target()
                .role(Role::RadioButton)
                .label(named("iconName", id))
                .tooltip(named("iconName", id))
                .checked(on)
                .on_press(go(Change::Icon((id != "folder").then_some(id))))
                .child(pic(p, 17.0));
            if on {
                cell.fill(t.text).color(t.background)
            } else {
                cell.color(t.muted).hover_fill(hover(t))
            }
        };
        // On a phone each is as large as a finger needs.
        let (across, gap) = if phone { (6, 4.0) } else { (8, 6.0) };
        let icons = grid(across)
            .gap(gap)
            .role(Role::RadioGroup)
            .label(word("icon"))
            .children(ICONS.map(icon));
        let swatch = |id: Option<&'static str>, ink: Option<Color>| {
            let on = form.color.as_deref() == id;
            let name = named("colourName", id.unwrap_or("none"));
            let dot = row().fixed().center().size(28.0, 28.0).radius(14.0);
            let dot = match ink {
                Some(c) => dot.fill(c).color(Color::WHITE),
                None => dot.fill(t.surface).border(1.0, t.border).color(t.muted),
            };
            // The ring is 2 px wide, 2 px around the dot, so its cell is 4 px more on each side.
            row()
                .key(format!("color-{}", id.unwrap_or("none")))
                .fixed()
                .center()
                .size(36.0, 36.0)
                .radius(18.0)
                .border(2.0, if on { t.text } else { t.text.with_alpha(0.0) })
                .target()
                .role(Role::RadioButton)
                .label(name.clone())
                .tooltip(name)
                .checked(on)
                .on_press(go(Change::Color(id)))
                .child(dot.maybe(on.then(|| pic(Pic::Check, 13.0))))
        };
        let colors = row()
            .wrap()
            .margin(-4.0, -4.0, -4.0, -4.0)
            .role(Role::RadioGroup)
            .label(word("colour"))
            .child(swatch(None, None))
            .children(COLORS.map(|(id, ink)| swatch(Some(id), Some(ink))));
        let name = form.name.trim();
        let name = if name.is_empty() { word("untitled") } else { name.to_owned() };
        let shown = col()
            .fixed()
            .gap(8.0)
            .align(Align::Center)
            .child(tile(t, form.icon.as_deref(), form.color.as_deref(), 76.0, 76.0))
            .child(small(t, name).truncate().max_w(104.0));
        let choices = col()
            .grow()
            .min_w(0.0)
            .align(Align::Stretch)
            .gap(16.0)
            .child(part("icon", icons))
            .child(part("colour", colors));
        if phone {
            col().align(Align::Stretch).gap(16.0).child(shown).child(choices)
        } else {
            row().align(Align::Start).gap(20.0).child(shown.pt(4.0)).child(choices)
        }
    }

    fn delete_project(&self, form: &Form, shared: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("chat.projectDialog.{key}"));
        let button = |words: String, press| style::outline(t, words, press).min_h(34.0).px(14.0);
        let ask = if form.sure {
            row()
                .fixed()
                .gap(6.0)
                .child(button(word("cancel"), go(Change::Sure(false))).border(0.0, t.border).px(12.0))
                .child(
                    button(word("confirmDelete"), go(Change::Delete))
                        .key("project-delete-yes")
                        .border(0.0, t.danger)
                        .fill(t.danger)
                        .hover_fill(t.danger)
                        .color(Color::WHITE)
                        .weight(500.0),
                )
        } else {
            button(word("delete"), go(Change::Sure(true)))
                .key("project-delete")
                .border(1.0, t.danger.with_alpha(0.4))
                .hover_fill(t.danger.with_alpha(0.1))
                .color(t.danger)
                .weight(500.0)
        };
        let hint = word(if shared { "deleteSharedHint" } else { "deleteHint" });
        let words = col()
            .grow()
            .min_w(0.0)
            .align(Align::Stretch)
            .child(say(word("deleteProject")).weight(500.0))
            .child(small(t, hint).line_height(20.0 / 12.0));
        row()
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .radius(12.0)
            .border(1.0, t.danger.with_alpha(0.3))
            .child(words)
            .child(ask)
    }
}
