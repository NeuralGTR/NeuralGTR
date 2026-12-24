//! Settings: what is allowed without asking (`web/src/components/chat/remembered-settings.tsx`;
//! docs/product/code.md#remembered-approvals), and what an organization's policy fixes (`ManagedPolicyRow` in
//! `settings-page.tsx`; docs/product/code.md#managed-policy). The host keeps both and decides by them.

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, Policy, Remembered};
use serde_json::Value;

use crate::chats::Asked;
use crate::chats_settings::{Section, Setting, ask};
use crate::chats_settings_view::{Page, set};
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::read;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlAsk {
    Approvals,
    Policy,
}

#[derive(Default)]
pub(crate) struct Controls {
    /// None until the host said so.
    allowed: Option<Vec<Remembered>>,
    policy: Option<Policy>,
    error: Option<String>,
}

impl Controls {
    pub fn load(section: Section, out: &dyn Fn(Out)) {
        match section {
            Section::General => ask(Asked::Control(ControlAsk::Policy), ChatCommand::Policy, out),
            Section::Tools => ask(Asked::Control(ControlAsk::Approvals), ChatCommand::Approvals, out),
            _ => {}
        }
    }

    pub fn forget(&mut self, key: &str, out: &dyn Fn(Out)) {
        self.error = None;
        if let Some(one) = self.allowed.iter().flatten().find(|a| a.key == key) {
            let (kind, value) = (one.kind.clone(), one.value.clone());
            let command = ChatCommand::ApprovalsForget { kind, value };
            ask(Asked::Control(ControlAsk::Approvals), command, out);
        }
    }

    pub fn replied(&mut self, asked: ControlAsk, reply: Result<Value, String>) {
        let failed = match asked {
            ControlAsk::Approvals => read(reply).map(|a| self.allowed = Some(a)),
            ControlAsk::Policy => read(reply).map(|p| self.policy = p),
        };
        self.error = failed.err();
    }
}

impl Page<'_> {
    /// Nothing without a policy.
    pub(crate) fn policy(&self) -> Option<El<Msg>> {
        let (t, mine) = (self.t, &self.setup().control);
        let title = self.word("settings.page.managedByYourOrganization");
        let Some(policy) = &mine.policy else {
            let error = say(mine.error.clone()?).color(t.danger).role(Role::Alert);
            return Some(self.group(None, false, vec![self.tall(title, None, error)]));
        };
        let hint = self
            .w
            .say("settings.page.theseSettingsComeFrom", &[("path", (&policy.path).into())]);
        let ink = if policy.unreadable { t.danger } else { t.muted };
        let line = |l: &String| {
            row()
                .align(Align::Start)
                .child(row().w(20.0).fixed().center().child(say("•").color(ink)))
                .child(say(l.clone()).grow().color(ink))
        };
        let lines = col()
            .align(Align::Stretch)
            .gap(4.0)
            .key("policy")
            .when(policy.unreadable, |c| c.role(Role::Alert))
            .children(policy.lines.iter().map(line));
        Some(self.group(None, false, vec![self.tall(title, Some(hint), lines)]))
    }

    pub(crate) fn allowed(&self) -> El<Msg> {
        let (t, mine) = (self.t, &self.setup().control);
        let error = mine.error.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        let none = mine.allowed.as_ref().is_some_and(Vec::is_empty);
        let none = none.then(|| say(self.word("settings.remembered.none")).color(t.muted));
        let rows = mine.allowed.iter().flatten().map(|a| {
            let words = self.word("settings.remembered.remove");
            let name = format!("{words}: {}", a.label);
            let remove = self.press(words, set(Setting::Forget(a.key.clone())));
            row()
                .gap(12.0)
                .justify(Justify::Between)
                .child(say(a.label.clone()).truncate().grow().tooltip(a.label.clone()))
                .child(remove.key(format!("forget-{}", a.key)).label(name).fixed())
        });
        let list = col().align(Align::Stretch).gap(12.0).maybe(error).maybe(none).children(rows);
        self.tall(
            self.word("settings.remembered.title"),
            Some(self.word("settings.remembered.hint")),
            list,
        )
    }
}
