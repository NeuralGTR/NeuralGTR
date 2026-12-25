//! Settings, Models, Providers: signing in with a ChatGPT plan instead of an API key
//! (`web/src/components/chat/chatgpt-plan-settings.tsx`; docs/product/providers.md#chatgpt-plan). The main process signs in
//! and keeps the tokens; none of them comes here.

use everglass::prelude::*;
use ngtr_chat::ChatCommand;
use serde::Deserialize;
use serde_json::Value;

use crate::chats::Asked;
use crate::chats_settings::ask;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::{Join, JoinAsk, call, go as join, read};
use crate::local_models_view::{small, title};
use crate::models_settings::Part;
use crate::project_dialog::Frame;
use crate::style;

/// The reasons it says in words of their own; any other is `planFailed`.
const REASONS: [&str; 6] = [
    "planDeclined",
    "planStateMismatch",
    "planTimedOut",
    "planUnreachable",
    "planExpired",
    "planRefused",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Status {
    Waiting,
    SignedIn,
    #[default]
    #[serde(other)]
    SignedOut,
}

/// How the sign-in is (`PlanView` in `desktop/src/chatgpt-plan-rules.ts`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct View {
    status: Status,
    email: String,
    plan_usage: bool,
    welcomed: bool,
    error: Option<String>,
    usage_url: String,
    keychain: Option<bool>,
}

impl View {
    fn usable(&self) -> bool {
        self.status == Status::SignedIn && self.plan_usage
    }
}

#[derive(Default)]
pub(crate) struct Plan {
    now: Option<View>,
    error: Option<String>,
}

impl Plan {
    pub fn load(out: &dyn Fn(Out)) {
        call(JoinAsk::Plan, "plan:status", Value::Null, out);
    }

    /// The plan's models come and go with the sign-in, so the list of models is read again. `told`: the main process said
    /// it on its own, which may be after Settings closed, with nothing to compare it to.
    fn show(&mut self, view: View, told: bool, out: &dyn Fn(Out)) {
        let changed = match &self.now {
            Some(was) => was.usable() != view.usable(),
            None => told && view.status != Status::Waiting,
        };
        if changed {
            ask(Asked::Done, ChatCommand::ModelsRefresh, out);
        }
        self.now = Some(view);
    }

    pub fn told(&mut self, data: Value, out: &dyn Fn(Out)) {
        if let Ok(view) = serde_json::from_value(data) {
            self.show(view, true, out);
        }
    }

    pub fn act(&mut self, channel: &'static str, out: &dyn Fn(Out)) {
        self.error = None;
        call(JoinAsk::Plan, channel, Value::Null, out);
    }

    pub fn replied(&mut self, reply: Result<Value, String>, out: &dyn Fn(Out)) {
        match read(reply) {
            Ok(view) => self.show(view, false, out),
            Err(error) => self.error = Some(error),
        }
    }
}

impl Page<'_> {
    fn plan_word(&self, key: &str) -> String {
        self.word(&format!("settings.models.chatgptPlan.{key}"))
    }

    fn plan_button(&self, key: &str, press: Msg) -> El<Msg> {
        let t = self.t;
        style::pill(self.plan_word(key), 500.0, press)
            .key(format!("plan-{key}"))
            .min_h(34.0)
            .px(14.0)
            .border(1.0, t.border)
            .fill(t.background)
            .hover_fill(t.surface)
    }

    pub(crate) fn plan(&self) -> Option<El<Msg>> {
        let t = self.t;
        let Plan { now, error } = &self.joins().plan;
        let Some(now) = now else {
            return error.as_ref().map(|e| say(e.clone()).color(t.danger).role(Role::Alert));
        };
        let does = |key: &str, channel: &'static str| self.plan_button(key, join(Join::Plan(channel)));
        let quiet = |key: &str| say(self.plan_word(key)).color(t.muted);
        let buttons = || row().wrap().gap(8.0);
        let card = col()
            .key("chatgpt-plan")
            .align(Align::Stretch)
            .gap(12.0)
            .p(16.0)
            .radius(16.0)
            .border(1.0, t.border)
            .child(title(self.plan_word("title")));
        let card = match now.status {
            Status::SignedIn => {
                let how = say(self.plan_word(if now.plan_usage { "using" } else { "noPlanUsage" })).weight(500.0);
                let who = self
                    .w
                    .say("settings.models.chatgptPlan.signedInAs", &[("email", now.email.as_str().into())]);
                let who = (!now.email.is_empty()).then(|| say(format!("· {who}")).color(t.muted));
                let all = buttons()
                    .child(self.plan_button("manageUsage", Msg::Link(now.usage_url.clone())))
                    .maybe((!now.plan_usage).then(|| does("continue", "plan:sign-in")))
                    .child(does("signOut", "plan:sign-out"));
                let no_keychain = (now.keychain == Some(false)).then(|| small(t, self.plan_word("noKeychain")));
                card.child(row().wrap().gap(4.0).child(how).maybe(who))
                    .child(all)
                    .maybe(no_keychain)
            }
            Status::Waiting => card.child(quiet("waiting")).child(
                buttons()
                    .child(does("openAgain", "plan:reopen"))
                    .child(does("cancel", "plan:cancel")),
            ),
            Status::SignedOut => {
                let go = style::ink_button(t, self.plan_word("continue"), join(Join::Plan("plan:sign-in")))
                    .hover_fill(t.text.with_alpha(0.9))
                    .key("plan-continue")
                    .min_h(34.0)
                    .px(14.0);
                card.child(quiet("intro")).child(row().child(go))
            }
        };
        let why = now.error.as_deref().map(|e| {
            let known = REASONS.iter().find(|r| **r == e).unwrap_or(&"planFailed");
            self.plan_word(&format!("errors.{known}"))
        });
        let why = why.or_else(|| error.clone());
        Some(card.maybe(why.map(|e| say(e).color(t.danger).role(Role::Alert))))
    }

    /// Said once, the first time chats count toward the plan.
    pub(crate) fn plan_welcome(&self) -> Option<El<Msg>> {
        let now = self.joins().plan.now.as_ref()?;
        if !now.usable() || now.welcomed || self.models_setup().part != Part::Providers {
            return None;
        }
        let seen = join(Join::Plan("plan:welcomed"));
        let frame = Frame {
            key: "plan-welcome",
            title: self.plan_word("welcomeTitle"),
            wide: 512.0,
            close: seen.clone(),
            size: self.size,
            t: self.t,
            w: self.w,
        };
        let words = say(self.plan_word("welcomeText")).color(self.t.muted);
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .px(24.0)
            .pt(8.0)
            .pb(24.0)
            .child(words)
            .child(row().justify(Justify::End).child(self.plan_button("gotIt", seen)));
        Some(frame.around(inside, None))
    }
}
