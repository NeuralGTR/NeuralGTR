//! **Continue in Code** (`web/src/components/chat/handoff-dialog.tsx`): the project, the goal and what goes along. How it
//! goes is the host's; the goal is kept here while it is typed. **Start in Code** makes a session with a first message.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Folder, HandedOff, Handoff};
use serde_json::Value;

use crate::chats::Act;
use crate::chats_view::{Look, act, run, say};
use crate::desk::{Desk, Msg};
use crate::knowledge_settings::small;
use crate::project_dialog::Frame;
use crate::style::{self, Pic, hover, pic};

impl Look<'_> {
    pub(crate) fn handoff_dialog(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let (h, goal) = (self.s.handoff.as_deref()?, &self.c.goal.as_ref()?.1);
        let word = |key: &str| w.t(&format!("chat.handoffDialog.{key}"));
        let named = |key: &str| say(word(key)).weight(500.0);
        let task = style::blank(t, goal, word("goal"), word("goalPlaceholder"))
            .key("handoff-goal")
            .multiline()
            .spelled()
            .line_height(20.0 / 14.0)
            .min_h(112.0)
            .max_h(320.0)
            .on_input(|s| act(Act::Goal(s)));
        let projects = col()
            .align(Align::Stretch)
            .gap(4.0)
            .child(named("project").pb(4.0))
            .maybe(h.projects.is_none().then(|| say(word("loading")).color(t.muted)))
            .maybe(h.projects.as_ref().map(|all| self.folders(h, all)));
        let start = act(Act::HandOff);
        let buttons = row()
            .wrap()
            .justify(Justify::End)
            .gap(8.0)
            .pt(4.0)
            .child(style::outline(t, word("cancel"), run(ChatCommand::HandoffCancel)).key("handoff-cancel"))
            .child(style::off(
                style::ink_button(t, word("start"), start).key("handoff-start"),
                h.busy || h.project.is_none() || goal.trim().is_empty(),
                0.5,
            ));
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(8.0)
            .pb(24.0)
            .child(say(w.say("chat.handoffDialog.intro", &[("via", (&h.via).into())])).color(t.muted))
            .child(col().align(Align::Stretch).gap(4.0).child(named("goal")).child(task))
            .child(self.along(h))
            .child(projects)
            .maybe(h.error.clone().map(|e| say(e).role(Role::Alert).color(t.danger)))
            .child(buttons);
        let frame = Frame {
            key: "handoff",
            title: word("title"),
            wide: 544.0,
            close: run(ChatCommand::HandoffCancel),
            size,
            t,
            w,
        };
        Some(frame.around(inside, None))
    }

    /// Whether the chat's latest messages go along.
    fn along(&self, h: &Handoff) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let words = w.say("chat.handoffDialog.include", &[("count", h.messages.into())]);
        let hint = w.say("chat.handoffDialog.includeHint", &[("files", h.files.into())]);
        let on = h.include;
        let tick = row()
            .fixed()
            .center()
            .size(16.0, 16.0)
            .radius(3.0)
            .border(1.0, if on { t.accent } else { t.muted })
            .when(on, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0)));
        row()
            .key("handoff-include")
            .align(Align::Start)
            .gap(8.0)
            .target()
            .role(Role::CheckBox)
            .label(format!("{words} {hint}"))
            .checked(on)
            .on_press(run(ChatCommand::HandoffInclude { on: !on }))
            .child(col().fixed().pt(4.0).child(tick))
            .child(
                col()
                    .grow()
                    .min_w(0.0)
                    .align(Align::Stretch)
                    .child(say(words))
                    .child(small(t, hint)),
            )
    }

    fn folders(&self, h: &Handoff, all: &[Folder]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("chat.handoffDialog.{key}"));
        let one = |p: &Folder| {
            let on = h.project.as_ref() == Some(&p.id);
            let ring = row()
                .fixed()
                .center()
                .size(16.0, 16.0)
                .radius(8.0)
                .border(1.0, if on { t.accent } else { t.muted })
                .when(on, |r| r.child(row().size(10.0, 10.0).radius(5.0).fill(t.accent)));
            row()
                .key(format!("handoff-in-{}", p.id))
                .fixed()
                .min_h(44.0)
                .gap(12.0)
                .px(12.0)
                .radius(12.0)
                .hover_fill(hover(t))
                .when(on, |r| r.fill(hover(t)))
                .role(Role::RadioButton)
                .label(format!("{} {}", p.name, p.root))
                .checked(on)
                .when(h.busy, style::pale(1.0))
                .on_press(run(ChatCommand::HandoffProject { id: p.id.clone() }))
                .child(ring)
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(say(p.name.clone()).weight(500.0).truncate())
                        .child(small(t, p.root.clone()).truncate()),
                )
        };
        let list = (!all.is_empty()).then(|| {
            let rows = col().align(Align::Stretch).gap(4.0).children(all.iter().map(one));
            let rows = rows.role(Role::RadioGroup).label(word("project"));
            col().align(Align::Stretch).max_h(192.0).scroll().child(rows.fixed())
        });
        let open = row()
            .key("handoff-folder")
            .align_self(Align::Start)
            .min_h(38.0)
            .px(16.0)
            .gap(8.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(word("openFolder"))
            .on_press(run(ChatCommand::HandoffFolder))
            .child(pic(Pic::Folder, 15.0))
            .child(say(word("openFolder")));
        col()
            .align(Align::Stretch)
            .gap(4.0)
            .maybe(all.is_empty().then(|| say(word("noProjects")).color(t.muted)))
            .maybe(list)
            .child(style::off(open, h.busy, 1.0))
    }
}

impl Desk {
    /// Makes the session **Start in Code** asked for and sends its first message, or leaves it in the message field when
    /// there is no model to run it.
    pub(crate) fn handed_off(&mut self, answer: Value, cx: &mut Cx<Msg>) {
        let Ok(Some(HandedOff {
            project,
            text,
            attachments,
        })) = serde_json::from_value(answer)
        else {
            return;
        };
        if !self.projects.iter().any(|p| p.id == project) {
            return self.tell(self.words.t("code.codeWorkspace.handoffProjectGone"), cx);
        }
        self.update(Msg::Chat(Act::Show(false)), cx);
        self.start_session(project, None, cx);
        let Some(id) = self.open.clone() else { return };
        let files = attachments.into_iter().filter_map(|a| serde_json::from_value(a).ok()).collect();
        self.attached.start_with(&id, files);
        if self.context().is_some() {
            self.go(&id, text, None, None, false, cx);
        } else {
            self.drafts.insert(id, text);
        }
    }
}
