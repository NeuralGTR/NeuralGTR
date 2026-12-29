//! A list of permission rules with a field to add one (`web/src/components/code/rules-editor.tsx`): a project's in the
//! Inspector, the user's own in Settings, Code. The last rule that matches a call decides it. The host alone knows what a
//! rule is.

use everglass::prelude::*;
use ngtr_chat::{CodeRule, Effect};

use crate::chats_view::say;
use crate::desk::Msg;
use crate::local_models_view::small;
use crate::style::{self, Pic};
use crate::view::round;
use crate::words::Words;

#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Effect(Effect),
    Type(String),
    Add,
    Remove(String),
}

/// The rule being typed, and why the host didn't take it.
#[derive(Default)]
pub(crate) struct Draft {
    effect: Effect,
    text: String,
    error: Option<String>,
}

impl Draft {
    /// Gives back the rule to add when there is one.
    pub fn change(&mut self, what: Change) -> Option<(Effect, String)> {
        match what {
            Change::Effect(effect) => self.effect = effect,
            Change::Type(text) => (self.text, self.error) = (text, None),
            Change::Add if !self.text.trim().is_empty() => return Some((self.effect, self.text.clone())),
            Change::Add | Change::Remove(_) => {}
        }
        None
    }
    pub fn added(&mut self) {
        self.text.clear();
        self.error = None;
    }
    pub fn refused(&mut self, why: String) {
        self.error = Some(why);
    }
}

/// `empty`: what is said when there are none.
pub(crate) fn editor(t: &Theme, w: &Words, rules: &[CodeRule], draft: &Draft, empty: String, go: fn(Change) -> Msg) -> El<Msg> {
    let word = |key: &str| w.t(&format!("code.rulesEditor.{key}"));
    let line = |r: &CodeRule| {
        let (words, ink) = match r.effect {
            Effect::Deny => (word("deny"), t.danger),
            Effect::Allow => (word("allow"), t.muted),
        };
        let effect = text(words).font_size(12.0).line_height(16.0 / 12.0).weight(500.0).color(ink);
        let target = text(r.target.clone()).mono().font_size(13.0).line_height(20.0 / 13.0).truncate();
        let name = w.say("code.rulesEditor.remove", &[("r", (&r.rule).into())]);
        let remove = round(t, Pic::Close, 13.0, name, go(Change::Remove(r.rule.clone())))
            .key(format!("unrule-{}", r.rule))
            .size(32.0, 32.0);
        row()
            .min_h(32.0)
            .gap(8.0)
            .child(row().fixed().min_w(48.0).child(effect))
            .child(row().grow().child(target))
            .child(remove)
    };
    let list = if rules.is_empty() {
        say(empty).color(t.muted)
    } else {
        col().align(Align::Stretch).gap(4.0).children(rules.iter().map(line))
    };
    let effects = [Effect::Allow, Effect::Deny].map(|e| {
        let key = if e == Effect::Deny { "deny" } else { "allow" };
        (word(key), go(Change::Effect(e)))
    });
    let effect = style::pick(t, word("allowOrDeny"), effects.into(), usize::from(draft.effect == Effect::Deny))
        .key("rule-effect")
        .px(8.0)
        .min_h(36.0)
        .fixed();
    let field = style::blank(t, &draft.text, word("ruleToAdd"), word("npmTestGitPush"))
        .key("rule-to-add")
        .mono()
        .font_size(13.0)
        .line_height(1.5)
        .px(12.0)
        .py(8.0)
        .focus_border(t.text.with_alpha(0.4))
        .when(draft.error.is_some(), |f| f.border(1.0, t.danger))
        .on_input(move |s| go(Change::Type(s)))
        .on_submit(go(Change::Add));
    let add = style::plain_button(t, word("add"), go(Change::Add))
        .key("add-rule")
        .min_h(36.0)
        .px(12.0)
        .fixed();
    let add = style::off(add, draft.text.trim().is_empty(), 0.4);
    let form = row().gap(8.0).child(effect).child(field.grow()).child(add);
    let error = draft.error.clone().map(|e| small(t, e).color(t.danger).role(Role::Alert));
    let form = col().align(Align::Stretch).gap(4.0).child(form).maybe(error);
    col().align(Align::Stretch).gap(6.0).child(list).child(form)
}
