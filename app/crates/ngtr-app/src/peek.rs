//! The preview beside a chat or a Code session (`web/src/components/chat/preview-panel.tsx`): HTML a model wrote, run in a page of its own
//! (`pages.rs`), and drawings, Markdown and pictures, which the window draws itself.

use std::sync::Arc;

use everglass::prelude::*;
use ngtr_protocol::ToolItem;
use ngtr_text::markdown::{Block, parse};
use serde::Deserialize;

use crate::attach::picture;
use crate::desk::{Desk, Msg};
use crate::markdown::{Paper, SIZE};
use crate::pages::{self, Page};
use crate::style::{self, Pic, pic};
use crate::view::{round, top};
use crate::websites::opens;

/// The least of the talk that is of use beside it.
const TALK: f32 = 300.0;
/// The longest address a page may ask for.
const LONGEST: usize = 8192;
/// How many pixels a shared picture has on its longer side.
const SIDE: u32 = 2048;

/// Something to look at: a block of code, the canvas, or a file the agent shared (`artifact` in a call).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Shown {
    /// `html`, `svg`, `mermaid`, `markdown` or `image`.
    pub lang: String,
    /// The source; a data URL for a picture.
    #[serde(rename = "content")]
    pub code: String,
    #[serde(default)]
    pub title: String,
    /// Where a shared file is.
    #[serde(default)]
    pub path: String,
}

impl Shown {
    /// `artifact` of a call of `show_artifact`.
    pub(crate) fn of(tool: &ToolItem) -> Option<Self> {
        Shown::deserialize(tool.extra.get("artifact")?).ok()
    }
}

#[derive(Debug, Clone)]
pub enum Peek {
    Open(Arc<Shown>),
    Again,
    Close,
    /// What the page of that turn says of itself.
    Page(u64, WebEvent),
    /// The answer to the address that the page of that turn wants to open.
    Link(u64, bool),
    Drawn(u64, Option<Image>),
}

enum Inside {
    Page,
    /// This system shows no pages.
    NoPage,
    /// Its process is gone, or there was none for it.
    Ended,
    TooLarge,
    Blocks(Vec<Block>),
    Picture(Option<Image>),
}

/// The preview that is open.
pub(crate) struct Peeked {
    what: Arc<Shown>,
    inside: Inside,
    /// Counts what was opened or loaded again, so each is a new page.
    turn: u64,
    link: Link,
}

/// An address that the page wants. The system's web view can't tell a press on a link from a script, so the user is asked.
enum Link {
    None,
    Asks(String),
    /// The user said no: this page asks for nothing more, or a script could ask without end.
    Never,
}

/// Whether the user may be asked about an address: a website's, and not one within a page of the engine (`https://own-1.invalid`).
fn may_ask(address: &str) -> bool {
    let nowhere = |u: url::Url| u.host_str().is_some_and(|h| h.trim_end_matches('.').ends_with(".invalid"));
    address.len() <= LONGEST && opens(address) && !url::Url::parse(address).is_ok_and(nowhere)
}

/// `previewLang` in `web/src/lib/visuals/preview.ts`, but for what is drawn in the reply itself.
pub(crate) fn is_html(language: Option<&str>) -> bool {
    language.is_some_and(|l| l.eq_ignore_ascii_case("html") || l.eq_ignore_ascii_case("htm"))
}

/// How wide it is in a window with `side` taken by a sidebar, `md:w-[46%] md:min-w-[360px]`; None where the talk beside it would
/// be of no use, so it is in its place.
pub(crate) fn beside(window: f32, side: f32) -> Option<f32> {
    let wide = (window * 0.46).max(360.0);
    (window >= 768.0 && window - side - wide >= TALK).then_some(wide)
}

/// The button of a block of code, or of the canvas.
pub(crate) fn open(lang: &str, code: &str) -> Msg {
    Msg::Peek(Peek::Open(Arc::new(Shown {
        lang: lang.to_owned(),
        code: code.to_owned(),
        title: String::new(),
        path: String::new(),
    })))
}

impl Desk {
    pub(crate) fn peek(&mut self, what: Peek, cx: &mut Cx<Msg>) {
        match (what, &mut self.peeked) {
            (Peek::Open(shown), _) => self.look_at(shown, cx),
            (Peek::Again, Some(now)) => {
                let what = now.what.clone();
                self.look_at(what, cx);
            }
            (Peek::Close, _) => self.peeked = None,
            // Not what one before it still had to say.
            (Peek::Page(turn, event), Some(now)) if turn == now.turn && matches!(now.inside, Inside::Page) => match event {
                WebEvent::Failed(_) => now.inside = Inside::NoPage,
                WebEvent::Gone => now.inside = Inside::Ended,
                WebEvent::Refused(WebAsk::Go(address)) if matches!(now.link, Link::None) && may_ask(&address) => {
                    now.link = Link::Asks(address);
                }
                // A page here goes nowhere itself, and a window is a script's wish.
                _ => {}
            },
            (Peek::Link(turn, yes), Some(now)) if turn == now.turn => {
                let after = if yes { Link::None } else { Link::Never };
                if let Link::Asks(address) = std::mem::replace(&mut now.link, after)
                    && yes
                {
                    cx.open(address);
                }
            }
            (Peek::Drawn(turn, image), Some(now)) if turn == now.turn => now.inside = Inside::Picture(image),
            _ => {}
        }
    }

    fn look_at(&mut self, what: Arc<Shown>, cx: &mut Cx<Msg>) {
        self.peeks += 1;
        let turn = self.peeks;
        let inside = match &*what.lang {
            "html" if pages::fits(&pages::document(&what.code)) => Inside::Page,
            "html" => Inside::TooLarge,
            "image" => {
                let from = what.code.clone();
                cx.spawn(move || Msg::Peek(Peek::Drawn(turn, picture(&from, SIDE))));
                Inside::Picture(None)
            }
            "markdown" => Inside::Blocks(parse(&what.code)),
            drawn => Inside::Blocks(vec![Block::Code {
                language: Some(drawn.to_owned()),
                text: what.code.clone(),
                closed: true,
            }]),
        };
        if let Inside::Blocks(blocks) = &inside {
            self.draw_visuals(blocks);
        }
        self.peeked = Some(Peeked {
            what,
            inside,
            turn,
            link: Link::None,
        });
    }

    /// How wide it is beside a session.
    pub(crate) fn peek_beside(&self, env: &Env) -> Option<f32> {
        self.peeked.as_ref()?;
        beside(env.size.width as f32, if self.beside { crate::sidebar::WIDTH } else { 0.0 })
    }

    /// The canvas, as beside a chat; it is the main window's, as the chats are.
    pub(crate) fn canvas_panel(&self, env: &Env) -> Option<El<Msg>> {
        self.look(env).filter(|_| !self.beside_main)?.canvas(env)
    }

    /// How wide the preview or the canvas is beside a session; None where there is neither, or it is in the session's place.
    pub(crate) fn panel_beside(&self, env: &Env) -> Option<f32> {
        if self.peeked.is_some() {
            return self.peek_beside(env);
        }
        self.look(env).filter(|_| !self.beside_main)?.panel_beside(env)
    }

    /// Whether the session's own panel has room too.
    pub(crate) fn side_fits(&self, env: &Env) -> bool {
        let left = if self.beside { crate::sidebar::WIDTH } else { 0.0 };
        let taken = left + self.side_wide(env);
        let drawn = !self.beside_main && self.chats.state.as_ref().and_then(|s| s.canvas.as_ref()).is_some_and(|c| c.open);
        (self.peeked.is_none() && !drawn)
            || self
                .panel_beside(env)
                .is_some_and(|wide| env.size.width as f32 - taken - wide >= TALK)
    }

    /// The panel: over everything on a phone, else beside the talk, or in its place where `wide` is None. `side`: there is a sidebar.
    pub(crate) fn peek_panel(&self, env: &Env, side: bool, wide: Option<f32>) -> Option<El<Msg>> {
        let (t, w, now) = (&env.theme, &self.words, self.peeked.as_ref()?);
        let narrow = env.size.width < 768.0;
        let edge = narrow || (!side && wide.is_none());
        let say = |key: &str| w.t(&format!("chat.previewPanel.{key}"));
        let name = if now.what.title.is_empty() {
            say("preview")
        } else {
            now.what.title.clone()
        };
        let kind = row().fixed().px(10.0).py(2.0).radius(style::ROUND).fill(t.surface).child(
            text(now.what.lang.clone())
                .mono()
                .font_size(12.0)
                .line_height(16.0 / 12.0)
                .color(t.muted),
        );
        let button = |p, key: &str, tip: &str, press| round(t, p, 16.0, say(key), Msg::Peek(press)).size(32.0, 32.0).tooltip(say(tip));
        let copied = self.reading.copied.as_ref() == Some(&now.what.code);
        let copy = (now.what.lang != "image").then(|| {
            let (p, name) = if copied {
                (Pic::Check, "ui.copyButton.copied")
            } else {
                (Pic::Copy, "chat.dataTable.copy")
            };
            round(t, p, 16.0, w.t(name), Msg::Copy(now.what.code.clone()))
                .key("peek-copy")
                .size(32.0, 32.0)
        });
        let head = if edge { top(env, 63.0) } else { row().fixed().h(63.0) };
        let head = head
            .gap(4.0)
            .px(16.0)
            .child(text(name.clone()).font_size(14.0).line_height(20.0 / 14.0).weight(500.0).truncate())
            .child(kind)
            .child(spacer())
            .child(
                row()
                    .fixed()
                    .gap(2.0)
                    .maybe(copy)
                    .child(button(Pic::Refresh, "reloadPreview", "reload", Peek::Again).key("peek-again"))
                    .child(button(Pic::Close, "closePreview", "close", Peek::Close).key("peek-close")),
            )
            .maybe(crate::view::corner(env).filter(|_| !narrow));
        let body = match &now.inside {
            Inside::Page => {
                // It has no way to talk to the window.
                let page = Page {
                    html: pages::document(&now.what.code).into(),
                    key: format!("peek-page-{}", now.turn),
                    label: name.clone(),
                    talks: false,
                    parts: Some("about:blank#"),
                };
                let turn = now.turn;
                self.shower.show(page, move |e| Msg::Peek(Peek::Page(turn, e))).grow().min_h(0.0)
            }
            Inside::NoPage | Inside::Ended | Inside::TooLarge => {
                let why = w.t(match now.inside {
                    Inside::NoPage => "chat.previewPanel.noPages",
                    Inside::Ended => "chat.previewPanel.ended",
                    _ => "chat.previewPanel.tooLarge",
                });
                let button = if matches!(now.inside, Inside::Ended) {
                    style::outline(t, w.t("chat.previewPanel.reload"), Msg::Peek(Peek::Again)).key("peek-reload")
                } else {
                    let save = Msg::Save("preview.html".to_owned(), now.what.code.clone());
                    style::outline(t, w.t("chat.previewPanel.save"), save).key("peek-save")
                };
                col()
                    .grow()
                    .center()
                    .gap(16.0)
                    .px(24.0)
                    .child(
                        text(why)
                            .font_size(14.0)
                            .line_height(20.0 / 14.0)
                            .color(t.muted)
                            .text_center()
                            .max_w(360.0)
                            .role(Role::Status),
                    )
                    .child(button)
            }
            Inside::Blocks(blocks) => {
                let paper = Paper {
                    t,
                    w,
                    id: "peek",
                    how: &self.reading,
                    size: SIZE,
                    bare: false,
                    canvas: !self.beside_main,
                    live: false,
                };
                col()
                    .key("peek-page")
                    .align(Align::Stretch)
                    .grow()
                    .min_h(0.0)
                    .scroll()
                    .px(20.0)
                    .py(16.0)
                    .child(paper.blocks(blocks).fixed())
            }
            Inside::Picture(None) => col().grow().center().child(ui::spinner(t, name.clone())),
            Inside::Picture(Some(i)) => col()
                .grow()
                .center()
                .p(16.0)
                .child(image(i).fit(Fit::Contain).w_full().h_full().label(name.clone())),
        };
        let asks = match (&now.inside, &now.link) {
            (Inside::Page, Link::Asks(address)) => Some(crate::frames::wants(
                t,
                name.clone(),
                w.t("chat.previewPanel.askLink"),
                address,
                ("peek-no".to_owned(), w.t("chat.mcpApp.no"), Msg::Peek(Peek::Link(now.turn, false))),
                (
                    "peek-yes".to_owned(),
                    w.t("chat.mcpApp.openLink"),
                    Msg::Peek(Peek::Link(now.turn, true)),
                ),
            )),
            _ => None,
        };
        let panel = col()
            .key("peek")
            .role(Role::Group)
            .label(say("preview"))
            .align(Align::Stretch)
            .fill(t.background)
            .maybe(crate::view::above(env).filter(|_| narrow))
            .child(head)
            .child(ui::divider(t))
            .maybe(asks.map(|a| col().fixed().align(Align::Stretch).child(a).child(ui::divider(t))))
            .child(body);
        Some(match wide {
            _ if narrow => panel.layer().absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0)),
            Some(wide) => row()
                .fixed()
                .w(wide)
                .align(Align::Stretch)
                .child(row().fixed().w(1.0).fill(t.border))
                .child(panel.grow().min_w(0.0)),
            None => panel.grow().min_w(0.0),
        })
    }
}

/// `ArtifactCard` in `tool-card.tsx`: a file the agent shared, opened beside the session.
pub(crate) fn artifact(t: &Theme, w: &crate::words::Words, shown: Shown) -> El<Msg> {
    let line = |s: &str| text(s.to_owned()).truncate();
    let (title, path) = (line(&shown.title), line(&shown.path));
    row()
        .min_h(56.0)
        .gap(12.0)
        .px(16.0)
        .py(10.0)
        .radius(16.0)
        .border(1.0, t.border)
        .hover_fill(style::hover(t))
        .target()
        .role(Role::Button)
        .label(format!("{} {}", w.t("code.toolCard.open"), shown.title))
        .on_press(Msg::Peek(Peek::Open(Arc::new(shown))))
        .child(
            row()
                .fixed()
                .center()
                .size(36.0, 36.0)
                .radius(8.0)
                .fill(t.surface)
                .color(t.muted)
                .child(pic(Pic::Image, 16.0)),
        )
        .child(
            col()
                .align(Align::Stretch)
                .grow()
                .min_w(0.0)
                .child(title.font_size(14.0).line_height(20.0 / 14.0).weight(500.0))
                .child(path.mono().font_size(12.0).line_height(16.0 / 12.0).color(t.muted)),
        )
        .child(
            line(&w.t("code.toolCard.open"))
                .font_size(14.0)
                .line_height(10.0 / 7.0)
                .color(t.muted)
                .fixed(),
        )
}
