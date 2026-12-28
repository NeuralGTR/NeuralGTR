//! The live view (docs/product/code.md#the-live-view): while a reply uses an app in the background, that app's window under
//! the reply, as `app-live-view.tsx` and `live-view.ts` have it. The host sends small pictures of it; one is let go with the next.

use std::sync::OnceLock;

use everglass::prelude::*;
use everglass::{Image, Rule};
use serde::Deserialize;
use serde_json::Value;

use crate::desk::{Desk, Msg, Out, Tag};
use crate::style::{Pic, hover, pic};
use crate::view::round;
use crate::words::Words;

/// Pictures the host sends are smaller than this.
const SIDE: u32 = 2048;
/// `max-h-[26rem]`
const TALL: f32 = 416.0;
const POINTER: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 18 24" width="72" height="96"><path d="M1 1v17l4.5-4.2 3 6.7 3-1.3-3-6.6H15z" fill="white" stroke="black" stroke-width="1.3" stroke-linejoin="round"/></svg>"#;

#[derive(Debug, Clone, Deserialize)]
struct Said {
    app: String,
    #[serde(default)]
    title: String,
    /// A JPEG as a data address.
    image: String,
    point: Option<Point>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
struct Point {
    x: f32,
    y: f32,
}

#[derive(Clone)]
pub struct Frame {
    app: String,
    title: String,
    image: Image,
    /// Where the model last clicked or scrolled, as parts of the picture.
    point: Option<Point>,
}

#[derive(Clone)]
pub enum Living {
    /// A picture was read, the so manyth.
    Came(u64, Option<Frame>),
    /// Folds it to its line, or opens it again.
    Fold,
    /// Brings the app forward.
    Show,
}

#[derive(Default)]
pub(crate) struct Live {
    frame: Option<Frame>,
    folded: bool,
    failed: bool,
    /// How many pictures came, and how many of them count no more.
    came: u64,
    shown: u64,
}

impl Live {
    fn end(&mut self) {
        *self = Self {
            came: self.came,
            shown: self.came,
            ..Self::default()
        };
    }
}

impl Desk {
    /// A reply runs in what the user looks at.
    fn replying(&self) -> bool {
        self.running() || self.chats.state.as_ref().is_some_and(|s| s.busy())
    }

    /// `screen:live`: a picture, or the end. One that comes while nothing runs is of a reply before.
    pub(crate) fn live_told(&mut self, data: Value, cx: &mut Cx<Msg>) {
        if data["ended"] == true {
            return self.live.end();
        }
        let Ok(said) = serde_json::from_value::<Said>(data) else {
            return;
        };
        if !self.replying() || !said.image.starts_with("data:image/jpeg;base64,") {
            return;
        }
        self.live.came += 1;
        let at = self.live.came;
        cx.spawn(move || {
            let inside = |p: &Point| (0.0..=1.0).contains(&p.x) && (0.0..=1.0).contains(&p.y);
            let frame = crate::attach::picture(&said.image, SIDE).map(|image| Frame {
                app: said.app,
                title: said.title,
                image,
                point: said.point.filter(inside),
            });
            Msg::Live(Living::Came(at, frame))
        });
    }

    /// A reply that ended takes it along, and the next one starts without it.
    pub(crate) fn live_checked(&mut self) {
        if (self.live.frame.is_some() || self.live.came > self.live.shown) && !self.replying() {
            self.live.end();
        }
    }

    pub(crate) fn living(&mut self, what: Living) {
        match what {
            Living::Came(at, Some(frame)) if at > self.live.shown => {
                (self.live.shown, self.live.frame) = (at, Some(frame));
            }
            Living::Came(..) => {}
            Living::Fold => self.live.folded = !self.live.folded,
            Living::Show => {
                self.live.failed = false;
                // The host brings forward only the window that is seen now.
                self.out(Out::Call(Tag::Live, "screen:show-app", None));
            }
        }
    }

    pub(crate) fn live_shown(&mut self, reply: &Result<Value, String>) {
        self.live.failed = self.live.frame.is_some() && reply.is_err();
    }
}

/// The view, in a column this wide.
#[derive(Clone)]
pub(crate) struct Seen {
    frame: Frame,
    folded: bool,
    failed: bool,
}

impl Live {
    pub(crate) fn seen(&self) -> Option<Seen> {
        Some(Seen {
            frame: self.frame.clone()?,
            folded: self.folded,
            failed: self.failed,
        })
    }
}

impl Seen {
    pub(crate) fn view(&self, t: &Theme, w: &Words, wide: f32) -> El<Msg> {
        let f = &self.frame;
        let word = |key: &str| w.t(&format!("chat.liveView.{key}"));
        let named = |key: &str| w.say(&format!("chat.liveView.{key}"), &[("app", (&f.app).into())]);
        let dot = row()
            .fixed()
            .size(6.0, 6.0)
            .radius(3.0)
            .fill(t.danger)
            .pulse(2.0, 0.0)
            .role(Role::Image)
            .label(word("live"));
        let show = row()
            .key("live-show")
            .fixed()
            .center()
            .min_h(32.0)
            .px(10.0)
            .radius(8.0)
            .color(t.muted)
            .hover_color(t.text)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .label(word("showWindow"))
            .on_press(Msg::Live(Living::Show))
            .child(text(word("showWindow")).font_size(14.0).line_height(10.0 / 7.0));
        let (icon, says) = if self.folded {
            (Pic::Expand, "expand")
        } else {
            (Pic::Collapse, "collapse")
        };
        let fold = round(t, icon, 16.0, word(says), Msg::Live(Living::Fold))
            .key("live-fold")
            .size(36.0, 36.0)
            .radius(8.0)
            .expanded(!self.folded);
        let app = text(f.app.clone()).font_size(14.0).line_height(10.0 / 7.0).weight(500.0).truncate();
        let head = row()
            .min_h(44.0)
            .gap(8.0)
            .ps(16.0)
            .pe(6.0)
            .child(pic(Pic::Monitor, 16.0).color(t.muted))
            .child(if f.title.is_empty() { app } else { app.tooltip(f.title.clone()) })
            .child(dot)
            .child(spacer())
            .child(show)
            .child(fold);
        let failed = self.failed.then(|| {
            let words = text(named("showFailed")).font_size(12.0).line_height(4.0 / 3.0);
            row().px(16.0).pb(8.0).child(words.color(t.danger).role(Role::Alert))
        });
        let picture = (!self.folded).then(|| {
            let (w, h) = (f.image.width() as f32, f.image.height() as f32);
            let scale = ((wide - 18.0) / w).min(TALL / h).min(1.0);
            let (w, h) = ((w * scale).max(1.0), (h * scale).max(1.0));
            let seen = image(&f.image).size(w, h).radius(8.0).role(Role::Image).label(named("alt"));
            let at = f.point.zip(pointer()).map(|(p, arrow)| {
                image(arrow)
                    .size(18.0, 24.0)
                    .absolute(Some(p.y * h), None, None, Some(p.x * w))
                    .allow(Rule::Spills, "a pointer at the picture's edge, as on a screen")
                    .allow(Rule::NoName, "the picture under it has the name")
            });
            col().align(Align::Stretch).child(ui::divider(t)).child(
                row()
                    .center()
                    .p(8.0)
                    .fill(Color::BLACK.with_alpha(0.4))
                    .child(stack().fixed().size(w, h).child(seen).maybe(at)),
            )
        });
        col()
            .key("live-view")
            .align(Align::Stretch)
            .clip()
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.surface)
            .child(head)
            .maybe(failed)
            .maybe(picture)
    }
}

fn pointer() -> Option<&'static Image> {
    static ONE: OnceLock<Option<Image>> = OnceLock::new();
    ONE.get_or_init(|| crate::preview::one(POINTER.as_bytes()).map(|d| d.image))
        .as_ref()
}
