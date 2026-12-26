//! Lines selected in a diff, which go into the message field or a side question (`web/src/lib/agent/code-comment.ts`,
//! `components/chat/selection-toolbar.tsx`; docs/product/code.md#commenting-on-code).

use std::ops::Range;
use std::sync::Arc;

use everglass::prelude::*;
use ngtr_text::visible_line;

use crate::desk::{Desk, Msg};
use crate::rows::{LETTER, wide};
use crate::style::{self, Pic, hover, pic};
use crate::words::Words;

/// A longer selection is cut (`MAX_QUOTE_CHARS`).
const MOST: usize = 1500;
/// How wide the bar with the two buttons is.
const BAR: f32 = 300.0;

/// The lines of a file's diff, what can't be seen in them written out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piece {
    pub path: String,
    pub text: Arc<str>,
    /// Where each line is in the file as it is now; those taken away are nowhere.
    pub numbers: Vec<Option<usize>>,
    /// How wide the longest line is, in letters.
    pub widest: usize,
}

/// What is selected, and in which diff on the screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picked {
    key: String,
    piece: Arc<Piece>,
    range: Range<usize>,
}

/// What the bar's buttons do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WithLines {
    Comment,
    Side,
}

impl Piece {
    /// `returns`: whether it is said which lines end with one (`mixed_returns`).
    pub fn new(path: &str, lines: impl IntoIterator<Item = (String, Option<usize>)>, returns: bool) -> Self {
        let (lines, numbers): (Vec<String>, Vec<_>) = lines.into_iter().map(|(l, n)| (visible_line(&l, returns), n)).unzip();
        Self {
            path: path.to_owned(),
            widest: lines.iter().map(|l| wide(l)).max().unwrap_or(0),
            text: lines.join("\n").into(),
            numbers,
        }
    }

    fn line_of(&self, at: usize) -> usize {
        self.text[..at].matches('\n').count()
    }

    /// The selected code with its place, as Markdown: "`app.ts` lines 12–14:" and a fence long enough for the code.
    pub fn reference(&self, range: Range<usize>) -> String {
        let Some(picked) = self.text.get(range.clone()) else {
            return String::new();
        };
        let picked = picked.replace("\r\n", "\n").replace('\r', "\n");
        let code = picked.trim_start_matches('\n').trim_end();
        if code.is_empty() {
            return String::new();
        }
        let cut = match code.char_indices().nth(MOST) {
            Some((end, _)) => format!("{}\n…", code[..end].trim_end()),
            None => code.to_owned(),
        };
        let mut longest = 2;
        let mut run = 0;
        for c in cut.chars() {
            run = if c == '`' { run + 1 } else { 0 };
            longest = longest.max(run);
        }
        let fence = "`".repeat(longest + 1);
        // Every line it touches, not only its two ends: a removed line there has no number.
        let touched = self.line_of(range.start)..=self.line_of(range.end);
        let known = || self.numbers.get(touched.clone()).unwrap_or_default().iter().flatten();
        let (from, to) = (known().min(), known().max());
        // For the model, so never in the user's language.
        let place = match from.zip(to) {
            None => String::new(),
            Some((a, b)) if a == b => format!(" line {a}"),
            Some((a, b)) => format!(" lines {a}–{b}"),
        };
        format!("`{}`{place}:\n{fence}\n{cut}\n{fence}", self.path)
    }

    /// The lines themselves, as wide as the longest. Those with a path can be commented on.
    pub(crate) fn lines(self: &Arc<Self>, key: &str, fill: impl Fn(usize) -> Option<Color> + 'static) -> El<Msg> {
        let lines = code(self.text.clone())
            .key(key.to_owned())
            .label(self.path.clone())
            .font_size(12.0)
            .line_height(5.0 / 3.0)
            .line_fill(fill)
            .grow();
        if self.path.is_empty() {
            return lines;
        }
        let (key, piece) = (key.to_owned(), self.clone());
        lines.on_select(move |range| {
            Msg::Picked(Picked {
                key: key.clone(),
                piece: piece.clone(),
                range,
            })
        })
    }
}

/// The bar under what is selected in this diff. `before` is what stands left of the code, `room` how wide the diff is.
pub(crate) fn bar(t: &Theme, w: &Words, on: Option<&Picked>, key: &str, before: f32, room: f32, scale: f32) -> Option<El<Msg>> {
    let on = on.filter(|p| p.key == key)?;
    let line = on.piece.line_of(on.range.end);
    let start = on.piece.text[..on.range.end].rfind('\n').map_or(0, |i| i + 1);
    let end = before + wide(&on.piece.text[start..on.range.end]) as f32 * LETTER * scale;
    let say = |key: &str| w.t(&format!("chat.selectionToolbar.{key}"));
    let letters = say("comment").chars().count() + say("sideQuestion").chars().count();
    let wide = (letters as f32 * 8.0 + 118.0).max(BAR) * scale;
    let wide = wide.min(room);
    // Under the end of what is selected, and held by the edge it would go over: longer words make it wider.
    let (left, right) = match end - wide / 2.0 {
        x if x > room - wide => (None, Some(0.0)),
        x => (Some(x.max(0.0)), None),
    };
    let button = |icon: Pic, key: &str, what: WithLines| {
        row()
            .fixed()
            .min_w((wide - 14.0) / 2.0)
            .center()
            .gap(6.0)
            .min_h(40.0)
            .px(12.0)
            .radius(20.0)
            .target()
            .hover_fill(hover(t))
            .role(Role::Button)
            .label(say(key))
            .on_press(Msg::Lines(what))
            .child(pic(icon, 15.0))
            .child(
                text(say(key))
                    .font_size(14.0)
                    .line_height(10.0 / 7.0)
                    .weight(500.0)
                    .no_wrap()
                    .fixed(),
            )
    };
    Some(
        style::over(t, row())
            .key("selection-bar")
            .layer()
            .absolute(Some((line + 1) as f32 * line_height(scale) + 8.0), right, None, left)
            .min_w(wide)
            .gap(4.0)
            .p(4.0)
            .radius(24.0)
            .border(1.0, t.border)
            .fill(t.background)
            .color(t.text)
            .role(Role::Toolbar)
            .label(say("selectedText"))
            .child(button(Pic::Edit, "comment", WithLines::Comment))
            .child(button(Pic::Bubble, "sideQuestion", WithLines::Side)),
    )
}

/// Around a diff and its bar: a press anywhere else puts the bar away, as on a page.
pub(crate) fn let_go(diff: El<Msg>, on: Option<&Picked>, key: &str) -> El<Msg> {
    match on {
        Some(p) if p.key == key => diff.on_press_outside(Msg::Unpick(key.to_owned())),
        _ => diff,
    }
}

/// How tall a line of a diff is; the editor's lines are whole pixels.
pub(crate) fn line_height(scale: f32) -> f32 {
    (20.0 * scale).round()
}

impl Desk {
    pub(crate) fn picked(&mut self, p: Picked, cx: &mut Cx<Msg>) {
        let empty = p.piece.text.get(p.range.clone()).is_none_or(|s| s.trim().is_empty());
        let same = self.reading.picked.as_ref().is_some_and(|was| was.key == p.key);
        if empty {
            if same {
                std::rc::Rc::make_mut(&mut self.reading).picked = None;
            }
            return;
        }
        // One selection at a time, as on a page.
        if !same {
            self.unpick(cx);
        }
        std::rc::Rc::make_mut(&mut self.reading).picked = Some(p);
    }

    /// The one in this diff, unless another was selected meanwhile.
    pub(crate) fn unpick_in(&mut self, key: &str, cx: &mut Cx<Msg>) {
        if self.reading.picked.as_ref().is_some_and(|p| p.key == key) {
            self.unpick(cx);
        }
    }

    /// Nothing is selected any more.
    pub(crate) fn unpick(&mut self, cx: &mut Cx<Msg>) -> Option<Picked> {
        self.reading.picked.as_ref()?;
        let was = std::rc::Rc::make_mut(&mut self.reading).picked.take()?;
        cx.select(was.key.clone(), 0..0);
        Some(was)
    }

    pub(crate) fn with_lines(&mut self, what: WithLines, cx: &mut Cx<Msg>) {
        let Some(p) = self.unpick(cx) else { return };
        let reference = p.piece.reference(p.range);
        match what {
            WithLines::Comment => self.add_to_message(&format!("{reference}\n\n"), cx),
            WithLines::Side => self.ask_beside_about(reference),
        }
    }

    /// Adds to what is in the message field, with the caret after it.
    pub(crate) fn add_to_message(&mut self, words: &str, cx: &mut Cx<Msg>) {
        let Some(id) = self.open.clone() else { return };
        let draft = self.drafts.entry(id).or_default();
        *draft = match draft.trim_end() {
            "" => words.to_owned(),
            before => format!("{before}\n\n{words}"),
        };
        let end = draft.len();
        cx.focus("message");
        cx.select("message", end..end);
    }
}
