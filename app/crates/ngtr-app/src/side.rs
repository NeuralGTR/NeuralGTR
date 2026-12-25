//! A side question about a Code session (`web/src/components/chat/side-question-panel.tsx`): asked with `/btw` and answered
//! here by the session's model. Neither the question nor the answer is added to the session. How it goes is the host's.

use std::rc::Rc;

use everglass::prelude::*;
use ngtr_chat::{ChatCommand, SideQuestion, SideStatus};
use ngtr_text::markdown::Block;

use crate::chats::{Act, Asked};
use crate::chats_view::{act, run, say};
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::markdown::Paper;
use crate::project_dialog::Frame;
use crate::style::{self, Pic};

impl Desk {
    /// `/btw`, with a question or without one yet.
    pub(crate) fn ask_beside(&mut self, question: String) {
        let (Some(session), Some(model)) = (self.open.clone(), self.model().map(|m| m.id.clone())) else {
            self.attached.trouble = Some(self.no_turn());
            return;
        };
        self.drafts.remove(&session);
        self.chats.beside.0.clear();
        self.beside(ChatCommand::AskBeside {
            session: session.to_string(),
            model,
            quote: None,
            question: Some(question).filter(|q| !q.trim().is_empty()),
        });
    }

    /// The same panel about lines of a diff.
    pub(crate) fn ask_beside_about(&mut self, quote: String) {
        let (Some(session), Some(model)) = (self.open.clone(), self.model().map(|m| m.id.clone())) else {
            self.attached.trouble = Some(self.no_turn());
            return;
        };
        self.chats.beside.0.clear();
        self.beside(ChatCommand::AskBeside {
            session: session.to_string(),
            model,
            quote: Some(quote),
            question: None,
        });
    }

    fn beside(&self, command: ChatCommand) {
        let arg = serde_json::to_value(command).ok();
        self.out(Out::Call(Tag::Chat(Asked::Done), "chat:command", arg));
    }

    fn beside_now(&self) -> Option<&SideQuestion> {
        self.chats.state.as_ref()?.side.as_deref()
    }

    /// Another session is shown: the panel was about the old one.
    pub(crate) fn leave_side(&self) {
        if self.beside_now().is_some_and(|s| self.open.as_deref() != Some(s.session.as_str())) {
            self.beside(ChatCommand::SideClose);
        }
    }

    /// The question goes into the message field, for the agent.
    pub(crate) fn side_to_agent(&mut self, cx: &mut Cx<Msg>) {
        let Some(message) = self.beside_now().map(|s| s.message.clone()) else {
            return;
        };
        self.beside(ChatCommand::SideClose);
        self.add_to_message(&message, cx);
    }

    pub(crate) fn side_panel(&self, env: &Env) -> Option<El<Msg>> {
        let look = self.look(env)?;
        let (t, w) = (look.t, look.w);
        let side = self.beside_now().filter(|s| self.open.as_deref() == Some(s.session.as_str()))?;
        let word = |key: &str| w.t(&format!("chat.sideQuestionPanel.{key}"));
        let session = |key: &str| w.say(&format!("chat.sideQuestionPanel.{key}"), &[("subject", "session".into())]);
        let model = self.model().map_or("", |m| m.title.as_str());
        let by = w.say(
            "chat.sideQuestionPanel.answeredByWithThis",
            &[("model", model.into()), ("subject", "session".into())],
        );
        let by = format!("{by}{}{}", word("withoutTools"), session("notAddedToThe"));
        let quote = (!side.quote.is_empty()).then(|| {
            let words = say(side.quote.clone()).line_height(24.0 / 14.0).color(t.muted).grow();
            let inside = row()
                .align(Align::Stretch)
                .gap(12.0)
                .child(row().fixed().w(2.0).fill(t.border))
                .child(words);
            col()
                .role(Role::Blockquote)
                .align(Align::Stretch)
                .max_h(128.0)
                .scroll()
                .child(inside.fixed())
        });
        let page = col()
            .align(Align::Stretch)
            .gap(12.0)
            .px(24.0)
            .pt(4.0)
            .pb(20.0)
            .child(small(t, by))
            .maybe(quote);
        let page = if side.status == SideStatus::Open {
            let (typed, ask) = (&self.chats.beside.0, act(Act::AskBeside));
            let hint = word(if side.quote.is_empty() {
                "askAQuickQuestion"
            } else {
                "whatDoYouWant"
            });
            let field = style::blank(t, typed, word("sideQuestion"), hint)
                .key("side-question")
                .multiline()
                .spelled()
                .font_size(16.0)
                .line_height(24.0 / 16.0)
                .radius(12.0)
                .focus_border(t.text.with_alpha(0.4))
                .px(12.0)
                .py(8.0)
                .min_h(90.0)
                .max_h(240.0)
                .on_input(|s| act(Act::Beside(s)))
                .on_submit(ask.clone());
            let button = pill(word("ask"), ask).key("side-ask").fill(t.text).color(t.background);
            page.child(field)
                .child(row().justify(Justify::End).child(style::off(button, typed.trim().is_empty(), 0.4)))
        } else {
            page.child(
                col()
                    .align(Align::Stretch)
                    .radius(16.0)
                    .fill(style::soft(t).0)
                    .px(16.0)
                    .py(8.0)
                    .child(say(side.question.clone()).font_size(15.0).line_height(24.0 / 15.0)),
            )
            .child(self.side_answer(&look, side))
            .child(self.side_buttons(&look, side))
        };
        let frame = Frame {
            key: "side",
            title: word("sideQuestion"),
            wide: 576.0,
            close: run(ChatCommand::SideClose),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        Some(frame.around(page, None))
    }

    fn side_answer(&self, look: &crate::chats_view::Look, side: &SideQuestion) -> El<Msg> {
        let (t, w) = (look.t, look.w);
        let word = |key: &str| w.t(&format!("chat.sideQuestionPanel.{key}"));
        let waits = side.status == SideStatus::Asking && side.answer.is_empty();
        let paper = Paper {
            t,
            w,
            id: "side",
            how: look.how,
            size: 16.0,
            bare: false,
            canvas: !self.beside_main,
            live: false,
        };
        col()
            .key("side-answer")
            .role(Role::Status)
            .align(Align::Stretch)
            .gap(4.0)
            .min_h(28.0)
            .maybe(waits.then(|| style::shimmer(t, say(word("thinkingAboutIt")))))
            .maybe((!side.answer.is_empty()).then(|| paper.blocks(&self.chats.beside.1)))
            .maybe(side.stopped.then(|| small(t, word("stopped"))))
            .maybe(side.error.clone().map(|e| say(e).color(style::red(t))))
    }

    fn side_buttons(&self, look: &crate::chats_view::Look, side: &SideQuestion) -> El<Msg> {
        let (t, w) = (look.t, look.w);
        let word = |key: &str| w.t(&format!("chat.sideQuestionPanel.{key}"));
        let buttons = row().wrap().justify(Justify::End).gap(8.0);
        if side.status == SideStatus::Asking {
            let stop = edged(t, word("stop"), run(ChatCommand::SideStop));
            return buttons.child(stop.key("side-stop"));
        }
        let copied = self.chats.copied.as_deref() == Some("side");
        let name = w.t(if copied { "ui.copyButton.copied" } else { "ui.copyButton.copy" });
        let copy = (side.status == SideStatus::Answered).then(|| {
            crate::view::round(
                t,
                if copied { Pic::Check } else { Pic::Copy },
                16.0,
                name,
                act(Act::Copy("side".to_owned(), side.answer.clone())),
            )
            .key("side-copy")
            .size(40.0, 40.0)
        });
        let hint = w.say("chat.sideQuestionPanel.putTheQuestionIn", &[("subject", "session".into())]);
        buttons
            .maybe(copy)
            .child(edged(t, word("askTheAgent"), Msg::SideToAgent).key("side-to-agent").tooltip(hint))
            .child(
                pill(word("askAnother"), run(ChatCommand::SideAgain))
                    .key("side-again")
                    .fill(t.text)
                    .color(t.background),
            )
    }
}

/// The panel's buttons, with the small words of the web app's `label`.
fn pill(words: String, press: Msg) -> El<Msg> {
    row()
        .fixed()
        .center()
        .min_h(40.0)
        .px(16.0)
        .radius(style::ROUND)
        .target()
        .on_press(press)
        .child(text(words).font_size(12.5).line_height(1.4).truncate())
}

fn edged(t: &Theme, words: String, press: Msg) -> El<Msg> {
    pill(words, press).border(1.0, t.border).hover_fill(style::hover(t))
}

/// The answer as it is read so far.
pub(crate) fn read(side: Option<&SideQuestion>) -> Rc<Vec<Block>> {
    let parse = |s: &SideQuestion| crate::quiz::read(&s.answer, s.status == SideStatus::Asking);
    Rc::new(side.map(parse).unwrap_or_default())
}
