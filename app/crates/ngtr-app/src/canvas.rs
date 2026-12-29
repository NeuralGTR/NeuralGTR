//! The canvas (docs/product/web.md, `web/src/components/chat/canvas-panel.tsx`): a document or a code file beside the chat, which
//! the user writes in and the model edits when asked, all of it or only what is selected.

use std::ops::Range;
use std::rc::Rc;

use everglass::prelude::*;
use ngtr_chat::{COMMAND, CanvasDoc, ChatCommand, ChatState};
use ngtr_text::markdown::{Block, parse};
use serde_json::{Value, json};

use crate::chats::{Act, Asked, Chats};
use crate::chats_settings::save;
use crate::chats_view::{Look, act};
use crate::desk::{Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::markdown::{Paper, SIZE};
use crate::style::{self, Pic, hover, pic, soft};
use crate::view::{round, top};

#[derive(Debug, Clone)]
pub enum Draw {
    /// Open or closed; a new one, called this, where the chat has none.
    Toggle(String),
    /// This in it, from a reply or its code.
    Put {
        text: String,
        language: Option<String>,
    },
    Close,
    Title(String),
    Write(String),
    /// What is selected, in bytes of the text.
    Selected(Range<usize>),
    /// All of it again.
    Whole,
    /// How it reads, or its text.
    Read(bool),
    Undo,
    Download,
    Asking(String),
    Edit,
    /// One of the edits it offers.
    Quick(String),
}

/// The canvas on the screen, beside what the host has of it.
#[derive(Clone, Default)]
pub(crate) struct Drawing {
    /// The chat it is of.
    chat: String,
    /// Typed, and not back from the host yet.
    text: Option<String>,
    title: Option<String>,
    range: Range<usize>,
    /// It is read, not written, with its text as blocks.
    read: Option<Rc<Vec<Block>>>,
    ask: String,
    error: Option<String>,
}

impl Drawing {
    fn text<'a>(&'a self, state: &'a ChatState) -> &'a str {
        let kept = state.canvas.as_ref().map_or("", |c| &c.content);
        self.text.as_deref().unwrap_or(kept)
    }

    /// What is selected of the text, when that is a part of it.
    fn part<'a>(&self, text: &'a str) -> Option<&'a str> {
        text.get(self.range.clone()).filter(|p| !p.is_empty())
    }

    /// What came from the host: another chat's canvas starts anew, and what was typed is there now.
    pub fn follow(&mut self, state: &ChatState) {
        let open = state.open.clone().unwrap_or_default();
        if self.chat != open || state.canvas.is_none() {
            *self = Drawing {
                chat: open,
                ..Drawing::default()
            };
        }
        let Some(canvas) = &state.canvas else { return };
        // While the model writes, its text is what is shown.
        if state.busy() || self.text.as_ref() == Some(&canvas.content) {
            self.text = None;
        }
        if self.title.as_ref() == Some(&canvas.title) {
            self.title = None;
        }
        if self.read.is_some() {
            self.read = Some(Rc::new(parse(&canvas.content)));
        }
    }
}

impl Chats {
    pub(crate) fn draw_canvas(&mut self, what: Draw, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        let Some(state) = &self.state else { return };
        let chat = state.open.clone();
        let call = |asked, command: ChatCommand| out(Out::Call(Tag::Chat(asked), COMMAND, Some(json!(command))));
        let tell = |command| call(Asked::Done, command);
        let mine = &mut self.drawing;
        let edit = |mine: &mut Drawing, instruction: Option<String>, quick: Option<String>| {
            let text = mine.text(state).to_owned();
            if state.busy() || text.trim().is_empty() && quick.is_some() {
                return;
            }
            // The host counts as JavaScript does.
            let units = |s: &str| s.encode_utf16().count();
            let range = mine.part(&text).map(|p| {
                let start = units(&text[..mine.range.start]);
                ngtr_chat::Range {
                    start,
                    end: start + units(p),
                }
            });
            (mine.error, mine.read) = (None, None);
            let chat = chat.clone();
            call(
                Asked::Drawn(mine.chat.clone()),
                ChatCommand::CanvasEdit {
                    chat,
                    instruction,
                    quick,
                    range,
                },
            );
        };
        match what {
            Draw::Toggle(title) => match &state.canvas {
                Some(c) => tell(ChatCommand::CanvasShow { chat, on: !c.open }),
                None => tell(ChatCommand::Canvas {
                    chat,
                    doc: CanvasDoc {
                        content: String::new(),
                        title: Some(title),
                        language: None,
                    },
                }),
            },
            Draw::Put { text, language } => {
                *mine = Drawing {
                    chat: mine.chat.clone(),
                    ..Drawing::default()
                };
                let doc = CanvasDoc {
                    content: text,
                    title: None,
                    language,
                };
                tell(ChatCommand::Canvas { chat, doc });
            }
            Draw::Close => tell(ChatCommand::CanvasShow { chat, on: false }),
            Draw::Title(title) => {
                mine.title = Some(title.clone());
                tell(ChatCommand::CanvasWrite {
                    chat,
                    content: None,
                    title: Some(title),
                });
            }
            Draw::Write(text) if !state.busy() => {
                mine.text = Some(text.clone());
                tell(ChatCommand::CanvasWrite {
                    chat,
                    content: Some(text),
                    title: None,
                });
            }
            Draw::Write(_) => {}
            Draw::Selected(range) if !state.busy() => mine.range = range,
            Draw::Selected(_) => {}
            Draw::Whole => mine.range = 0..0,
            Draw::Read(on) => mine.read = on.then(|| Rc::new(parse(mine.text(state)))),
            Draw::Undo => {
                (mine.text, mine.range) = (None, 0..0);
                tell(ChatCommand::CanvasUndo { chat });
            }
            Draw::Download => {
                if let Some(c) = &state.canvas {
                    save(&c.file, mine.text(state).to_owned(), cx);
                }
            }
            Draw::Asking(words) => mine.ask = words,
            Draw::Edit => {
                let words = mine.ask.trim().to_owned();
                if !words.is_empty() {
                    edit(mine, Some(words), None);
                }
            }
            Draw::Quick(id) => edit(mine, None, Some(id)),
        }
    }

    pub(crate) fn canvas_answered(&mut self, chat: &str, reply: Result<Value, String>) {
        let mine = &mut self.drawing;
        if mine.chat != chat {
            return;
        }
        match reply {
            Ok(_) => (mine.ask, mine.range) = (String::new(), 0..0),
            Err(error) => mine.error = Some(error),
        }
    }
}

fn go(what: Draw) -> Msg {
    act(Act::Canvas(what))
}

/// The least of the chat that is of use beside it. The web app squeezes it further, until its buttons are cut off.
const CHAT: f32 = 300.0;

impl Look<'_> {
    /// How wide it is beside the chat, `md:w-[50%] md:min-w-[380px]`; None where it is in the chat's place.
    pub(crate) fn canvas_beside(&self, env: &Env) -> Option<f32> {
        let window = env.size.width as f32;
        let wide = (window / 2.0).max(380.0);
        let side = if self.side { 280.0 } else { 0.0 };
        (!self.narrow && window - side - wide >= CHAT).then_some(wide)
    }

    pub(crate) fn peek_beside(&self, env: &Env) -> Option<f32> {
        crate::peek::beside(env.size.width as f32, if self.side { 280.0 } else { 0.0 })
    }

    /// The same of whichever panel is there.
    pub(crate) fn panel_beside(&self, env: &Env) -> Option<f32> {
        if self.peek {
            return self.peek_beside(env);
        }
        self.canvas_beside(env).filter(|_| self.s.canvas.as_ref().is_some_and(|c| c.open))
    }

    pub(crate) fn canvas(&self, env: &Env) -> Option<El<Msg>> {
        let (t, w, mine) = (self.t, self.w, &self.c.drawing);
        let canvas = self.s.canvas.as_ref().filter(|c| c.open && !self.peek)?;
        let (code, busy) = (canvas.language != "markdown", self.s.busy());
        let content = mine.text(self.s);
        let part = mine.part(content).filter(|_| !busy);
        let button = |p, name: String, press| round(t, p, 16.0, name, go(press)).size(32.0, 32.0);

        let title = input(mine.title.as_deref().unwrap_or(&canvas.title))
            .key("canvas-title")
            .label(w.t("chat.canvasPanel.canvasTitle"))
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .weight(500.0)
            .target()
            .py(2.0)
            .min_w(44.0)
            .grow()
            .on_input(|s| go(Draw::Title(s)));
        let kind = if code {
            canvas.language.clone()
        } else {
            w.t("chat.canvasPanel.document")
        };
        // On a phone the title needs its room more than being told that it is a document.
        let kind = (code || !self.narrow).then(|| {
            row()
                .min_w(0.0)
                .px(10.0)
                .py(2.0)
                .radius(style::ROUND)
                .fill(t.surface)
                .child(text(kind).mono().font_size(12.0).line_height(16.0 / 12.0).color(t.muted).truncate())
        });
        let reads = (!code).then(|| {
            let on = mine.read.is_some();
            let name = if on { "chat.canvasPanel.edit" } else { "chat.canvasPanel.preview" };
            row()
                .key("canvas-read")
                .fixed()
                .center()
                .min_h(24.0)
                .px(10.0)
                .radius(style::ROUND)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .checked(on)
                .on_press(go(Draw::Read(!on)))
                .child(small(t, w.t(name)))
        });
        let run = crate::visuals::previewed(Some(&canvas.language), content).map(|lang| {
            row()
                .key("canvas-run")
                .fixed()
                .center()
                .min_h(24.0)
                .px(10.0)
                .radius(style::ROUND)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .on_press(crate::peek::open(lang, content))
                .child(small(t, w.t("chat.canvasPanel.run")))
        });
        let copied = self.c.copied.as_deref() == Some("canvas");
        let (copy, copy_name) = if copied {
            (Pic::Check, "ui.copyButton.copied")
        } else {
            (Pic::Copy, "chat.dataTable.copy")
        };
        let tools = row()
            .fixed()
            .gap(2.0)
            .margin(0.0, 0.0, 0.0, 4.0)
            .maybe(reads)
            .maybe(run)
            .child(
                button(Pic::Undo, w.t("chat.canvasPanel.undoTheModelS"), Draw::Undo)
                    .key("canvas-undo")
                    .tooltip(w.say("chat.canvasPanel.undo", &[("length", canvas.versions.into())]))
                    .when(busy || canvas.versions == 0, style::pale(0.4)),
            )
            .child(
                round(
                    t,
                    copy,
                    16.0,
                    w.t(copy_name),
                    act(Act::Copy("canvas".to_owned(), content.to_owned())),
                )
                .key("canvas-copy")
                .size(32.0, 32.0),
            )
            .child(button(Pic::Download, w.t("chat.canvasPanel.download"), Draw::Download).key("canvas-download"))
            .child(
                button(Pic::Close, w.t("chat.canvasPanel.closeCanvas"), Draw::Close)
                    .key("canvas-close")
                    .tooltip(w.t("chat.canvasPanel.close")),
            );
        let edge = self.narrow || (!self.side && self.canvas_beside(env).is_none());
        let head = if edge { top(env, 63.0) } else { row().fixed().h(63.0) };
        let head = head
            .gap(4.0)
            .px(16.0)
            .child(title)
            .maybe(kind)
            .child(tools)
            .maybe(crate::view::corner(env).filter(|_| !self.narrow));

        let page = if let Some(blocks) = mine.read.as_ref().filter(|_| !code) {
            let paper = Paper {
                t,
                w,
                id: "canvas",
                how: self.how,
                size: SIZE,
                bare: false,
                canvas: true,
                live: false,
            };
            col()
                .key("canvas-page")
                .align(Align::Stretch)
                .grow()
                .scroll()
                .px(24.0)
                .py(16.0)
                .child(paper.blocks(blocks).fixed())
        } else {
            let field = input(content)
                .key("canvas-text")
                .multiline()
                .label(w.t("chat.canvasPanel.canvasContent"))
                .grow()
                .min_h(0.0)
                .px(24.0)
                .py(16.0)
                .on_select(|r| go(Draw::Selected(r)))
                .on_input(|s| go(Draw::Write(s)));
            let field = if code {
                field.mono().font_size(13.0).line_height(24.0 / 13.0)
            } else {
                field.font_size(15.0).line_height(28.0 / 15.0).spelled()
            };
            field.opacity(if busy { 0.8 } else { 1.0 })
        };

        let empty = content.trim().is_empty();
        let quick = canvas.quick.iter().map(|id| {
            row()
                .key(format!("quick-{id}"))
                .fixed()
                .center()
                .min_h(26.0)
                .px(12.0)
                .radius(style::ROUND)
                .border(1.0, t.border)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .on_press(go(Draw::Quick(id.clone())))
                .when(busy || empty, style::pale(0.4))
                .child(small(t, w.say("chat.canvasPanel.quickEdit", &[("id", id.as_str().into())])))
        });
        let selected = part.map(|p| {
            let words = format!(
                "{} {} {}",
                w.t("chat.canvasPanel.selection"),
                p.encode_utf16().count(),
                w.t("chat.canvasPanel.characters")
            );
            // Our font has no such sign: it is drawn.
            let words = words.trim_end_matches(['\u{2715}', ' ']).to_owned();
            row()
                .key("canvas-whole")
                .fixed()
                .center()
                .gap(4.0)
                .min_h(26.0)
                .px(12.0)
                .radius(style::ROUND)
                .fill(soft(t).0)
                .color(soft(t).1)
                .target()
                .role(Role::Button)
                .label(words.clone())
                .tooltip(w.t("chat.canvasPanel.editTheWholeCanvas"))
                .on_press(go(Draw::Whole))
                .child(text(words).font_size(12.0).line_height(16.0 / 12.0))
                .child(pic(Pic::Close, 11.0))
        });
        let hint = if busy {
            "chat.canvasPanel.editing"
        } else if part.is_some() {
            "chat.canvasPanel.howShouldTheSelection"
        } else {
            "chat.canvasPanel.askForAnEdit"
        };
        let ask = input(&mine.ask)
            .key("canvas-ask")
            .multiline()
            .spelled()
            .label(w.t("chat.canvasPanel.editInstruction"))
            .placeholder(w.t(hint))
            .placeholder_color(t.text.with_alpha(0.5))
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .grow()
            .min_w(0.0)
            .min_h(32.0)
            .max_h(128.0)
            .py(6.0)
            .target()
            .on_input(|s| go(Draw::Asking(s)))
            .on_submit(go(Draw::Edit));
        let off = mine.ask.trim().is_empty();
        let send = row().fixed().center().size(32.0, 32.0).radius(16.0).target().role(Role::Button);
        let send = if busy {
            send.key("canvas-stop")
                .fill(t.text)
                .label(w.t("chat.canvasPanel.stopEditing"))
                .on_press(crate::chats_view::run(ChatCommand::Stop { chat: None }))
                .child(style::stop(6.0).fill(t.background))
        } else {
            let send = send
                .key("canvas-edit")
                .fill(if off { hover(t) } else { t.accent })
                .color(if off { t.muted.with_alpha(0.7) } else { t.on_accent })
                .label(w.t("chat.canvasPanel.edit"))
                .on_press(go(Draw::Edit))
                .child(pic(Pic::Up, 16.0));
            style::off(send, off, 1.0)
        };
        let foot = col()
            .fixed()
            .align(Align::Stretch)
            .p(12.0)
            .child(
                row()
                    .wrap()
                    .gap(6.0)
                    .margin(0.0, 0.0, 8.0, 0.0)
                    .children(quick)
                    .maybe(selected.map(|s| row().grow().justify(Justify::End).child(s))),
            )
            .maybe(
                mine.error
                    .as_ref()
                    .map(|e| small(t, e.clone()).color(t.danger).role(Role::Alert).margin(0.0, 0.0, 8.0, 0.0)),
            )
            .child(
                row()
                    .align(Align::End)
                    .gap(8.0)
                    .py(8.0)
                    .pe(8.0)
                    .ps(16.0)
                    .radius(24.0)
                    .border(1.0, t.border)
                    .focus_border(t.muted)
                    .child(ask)
                    .child(send),
            );
        let panel = col()
            .key("canvas")
            .role(Role::Group)
            .label(w.t("chat.canvasPanel.canvas"))
            .align(Align::Stretch)
            .fill(t.background)
            .maybe(crate::view::above(env).filter(|_| self.narrow))
            .child(head)
            .child(ui::divider(t))
            .child(page)
            .child(ui::divider(t))
            .child(foot);
        Some(if self.narrow {
            panel.layer().absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        } else if let Some(wide) = self.canvas_beside(env) {
            row()
                .fixed()
                .w(wide)
                .align(Align::Stretch)
                .child(row().fixed().w(1.0).fill(t.border))
                .child(panel.grow().min_w(0.0))
        } else {
            panel.grow().min_w(0.0)
        })
    }

    /// The line of the message box's menu that opens it: what it is called there, and whether it is open.
    pub(crate) fn canvas_line(&self) -> (Option<String>, bool) {
        let canvas = self.s.canvas.as_ref();
        let name = canvas.filter(|c| !c.content.trim().is_empty() && !c.title.is_empty());
        (name.map(|c| c.title.clone()), canvas.is_some_and(|c| c.open))
    }
}

/// `CanvasIcon` over a reply or on a block of code: this in the canvas.
pub(crate) fn put(text: String, language: Option<String>) -> Msg {
    go(Draw::Put { text, language })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_that_no_longer_fits_the_text_is_none() {
        let mut d = Drawing {
            range: 1..3,
            ..Drawing::default()
        };
        assert_eq!(d.part("abcd"), Some("bc"));
        assert_eq!(d.part("a"), None);
        // Half of a letter.
        assert_eq!(d.part("a\u{20ac}"), None);
        d.range = 2..2;
        assert_eq!(d.part("abcd"), None);
    }
}
