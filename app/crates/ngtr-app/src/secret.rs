//! A key or token the agent's commands need (`request_secret`, `docs/product/code.md#secrets`): the card with its masked
//! box, `SecretCard` in `web/src/components/code/tool-card.tsx`. What is typed goes from here to the process that runs
//! commands and is kept nowhere: not in the session, a draft, a log or an error.

use everglass::prelude::*;
use ngtr_chat::Key;
use ngtr_protocol::{Approval, HostCommand, Item, ToolItem, ToolStatus};

use crate::chats_settings::Typed;
use crate::chats_view::say;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::projects_view::{filled, quiet};
use crate::words::Words;

/// A value on its way to the host, for one call: its `Debug` never shows it.
#[derive(Debug, Clone)]
pub struct Offer {
    pub session: String,
    pub call: String,
    pub name: String,
    pub value: Key,
}

/// What is typed for the call that waits.
#[derive(Default)]
pub(crate) struct Secret {
    /// The call's id in the transcript: another one starts empty.
    of: String,
    typed: String,
    error: Option<String>,
    /// The host is being given it.
    busy: bool,
}

pub(crate) fn asks(tool: &ToolItem) -> bool {
    tool.name == "request_secret" && tool.status == ToolStatus::Waiting
}

impl Desk {
    /// The session and the call in it that waits for a secret now.
    fn secret_asked(&self) -> Option<(String, ToolItem, Option<String>)> {
        let session = self.session()?;
        let pending = self.view.running.get(&session.id)?.pending.as_ref()?;
        session.items.iter().rev().find_map(|i| match &**i {
            Item::Tool(t) if t.id == pending.tool_id && asks(t) => Some((session.id.to_string(), (**t).clone(), pending.ask.clone())),
            _ => None,
        })
    }

    /// What was typed is gone as soon as nothing asks for it: answered elsewhere, stopped, another session shown.
    pub(crate) fn secret_changed(&mut self) {
        if !self.secret.of.is_empty() && self.secret_asked().is_none_or(|(_, t, _)| t.id != self.secret.of) {
            self.secret = Default::default();
        }
    }

    pub(crate) fn secret_typed(&mut self, Typed(typed): Typed) {
        let Some((_, tool, _)) = self.secret_asked().filter(|_| !self.secret.busy) else {
            return;
        };
        self.secret = Secret {
            of: tool.id,
            typed,
            error: None,
            busy: false,
        }
        .into();
    }

    pub(crate) fn give_secret(&mut self) {
        let Some((session, tool, _)) = self.secret_asked() else { return };
        if self.secret.busy || self.secret.of != tool.id || self.secret.typed.trim().is_empty() {
            return;
        }
        let offer = Offer {
            session,
            call: tool.call_id,
            name: tool.args.get("name").and_then(|n| n.as_str()).unwrap_or_default().to_owned(),
            value: Key(self.secret.typed.clone()),
        };
        self.secret = Secret {
            of: tool.id.clone(),
            typed: self.secret.typed.clone(),
            error: None,
            busy: true,
        }
        .into();
        self.out(Out::Offer(Tag::Secret(tool.id), offer));
    }

    /// The host has it, or says why not. The call is answered only while it is still the one that waits: the same yes
    /// for whatever came after it would allow something the user never saw.
    pub(crate) fn secret_given(&mut self, of: &str, answer: Result<(), String>) {
        if self.secret.of != of || !self.secret.busy {
            return;
        }
        match answer {
            Ok(()) => {
                self.secret = Default::default();
                if let Some((session, tool, ask)) = self.secret_asked()
                    && tool.id == of
                {
                    let approval = Approval::Once;
                    self.out(Out::Command(HostCommand::Answer {
                        id: session.into(),
                        ask,
                        approval,
                        whole: None,
                    }));
                }
            }
            Err(why) => {
                let typed = self.secret.typed.clone();
                self.secret = Secret {
                    of: of.to_owned(),
                    typed,
                    error: Some(why),
                    busy: false,
                }
                .into();
            }
        }
    }
}

pub(crate) fn card(t: &Theme, w: &Words, tool: &ToolItem, question: Option<&str>, mine: &Secret) -> El<Msg> {
    let word = |key: &str| w.t(&format!("code.toolCard.{key}"));
    let arg = |name: &str| tool.args.get(name).and_then(|v| v.as_str()).unwrap_or_default().to_owned();
    let name = arg("name");
    let nothing = Secret::default();
    let mine = if mine.of == tool.id { mine } else { &nothing };
    let ask = text(w.say("code.toolCard.secretAsk", &[("name", (&name).into())]))
        .font_size(15.0)
        .line_height(24.0 / 15.0)
        .weight(500.0);
    let reason = arg("reason");
    let reason = (!reason.is_empty()).then(|| say(reason).color(t.muted).margin(4.0, 0.0, 0.0, 0.0));
    let field = input(&mine.typed)
        .key("secret")
        .label(name)
        .placeholder(word("secretPlaceholder"))
        .placeholder_color(t.text.with_alpha(0.5))
        .secret()
        .mono()
        .font_size(14.0)
        .line_height(20.0 / 14.0)
        .min_h(44.0)
        .px(12.0)
        .py(11.0)
        .radius(12.0)
        .border(1.0, t.border)
        .focus_border(t.accent)
        .fill(t.background)
        .target()
        .on_input(|s| Msg::Secret(Typed(s)))
        .on_submit(Msg::GiveSecret);
    let error = mine.error.clone().map(|e| say(e).color(t.danger).role(Role::Alert));
    let decline = quiet(t, word("decline"), Msg::Answer(question.map(str::to_owned), Approval::Deny))
        .key("decline")
        .min_h(40.0)
        .px(16.0);
    let give = filled(t, word("secretGive"), Msg::GiveSecret)
        .key("give-secret")
        .min_h(40.0)
        .px(16.0)
        .disabled(mine.busy || mine.typed.trim().is_empty());
    col()
        .align(Align::Stretch)
        .gap(12.0)
        .p(16.0)
        .radius(16.0)
        .border(1.0, t.accent)
        .role(Role::Group)
        .label(w.t("code.activity.waitingOk"))
        .child(col().align(Align::Stretch).child(ask).maybe(reason))
        .child(field)
        .child(small(t, word("secretHint")).line_height(16.0 / 12.0))
        .maybe(error)
        .child(row().wrap().justify(Justify::End).gap(8.0).child(decline).child(give))
}
