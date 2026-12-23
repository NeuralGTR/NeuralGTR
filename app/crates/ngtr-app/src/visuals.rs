//! Visual answers (`docs/product/web.md#visual-answers`): charts and questions a model writes into a reply, drawn as in
//! `web/src/components/chat/visuals/`. The host reads them with the web app's own code (`app:visual`) and gives a chart as
//! shapes on a sheet of 640 by 300, so nothing about a chart is worked out twice.

use std::collections::HashMap;
use std::panic::catch_unwind;
use std::rc::Rc;

use everglass::kurbo::{Affine, BezPath, Point, Stroke, StrokeOpts, stroke};
use everglass::prelude::*;
use everglass::{Color, Image, Pen, Track};
use ngtr_text::markdown::{Block, Inline, parse};
use ngtr_text::table;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::desk::{Desk, Msg, Out, Tag};
use crate::markdown::Paper;
use crate::quiz::{Answering, Deck, Flashcards, Quiz, REPLY, Sitting, Turning};
use crate::style::{self, Pic, hover, pic};

const WIDE: f64 = 640.0;
const TALL: f64 = 300.0;
/// How wide an illustration is drawn that takes all the room there is.
const ROOM: f32 = 740.0;
/// `SERIES_COLORS` in `web/src/lib/visuals/chart.ts`.
const LIGHT: [u32; 8] = [
    0x2a_78_d6, 0xeb_68_34, 0x1b_af_7a, 0xed_a1_00, 0xe8_7b_a4, 0x00_83_00, 0x62_50_d6, 0xe3_49_48,
];
const DARK: [u32; 8] = [
    0x39_87_e5, 0xd9_59_26, 0x19_9e_70, 0xc9_85_00, 0xd5_51_81, 0x0c_a3_0c, 0x90_85_e9, 0xe6_67_67,
];

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(untagged)]
enum Ink {
    Series(usize),
    Named(String),
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Shape {
    Path {
        d: String,
        fill: Option<Ink>,
        stroke: Option<Ink>,
        width: Option<f64>,
        #[serde(default)]
        dashed: bool,
        opacity: Option<f32>,
        /// `d`, once it is read.
        #[serde(skip)]
        path: BezPath,
    },
    Words {
        x: f64,
        y: f64,
        size: f32,
        ink: Ink,
        align: String,
        words: String,
        #[serde(default)]
        turned: bool,
    },
}

#[derive(Debug, PartialEq, Deserialize)]
struct Legend {
    name: String,
    ink: Ink,
    extra: Option<String>,
}

#[derive(Debug, PartialEq, Deserialize)]
struct Spot {
    #[serde(rename = "box")]
    place: Place,
    /// The label it is for; none in charts without any.
    at: Option<usize>,
    tip: Tip,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
struct Place {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Debug, PartialEq, Deserialize)]
struct Tip {
    title: String,
    rows: Vec<TipRow>,
}

#[derive(Debug, PartialEq, Deserialize)]
struct TipRow {
    name: String,
    value: String,
}

#[derive(Debug, PartialEq, Deserialize)]
struct Numbers {
    head: Vec<String>,
    rows: Vec<Vec<String>>,
}

/// `ChartToDraw` in `web/src/lib/visuals/chart-drawing.ts`.
#[derive(Debug, PartialEq, Deserialize)]
pub struct Chart {
    label: String,
    title: Option<String>,
    says: String,
    /// Its labels are side by side, not one below the other.
    across: bool,
    file: String,
    csv: String,
    svg: String,
    table: Numbers,
    legend: Vec<Legend>,
    shapes: Vec<Shape>,
    areas: Vec<Spot>,
}

#[derive(Debug, PartialEq, Deserialize)]
struct Choice {
    label: String,
    description: Option<String>,
}

#[derive(Debug, PartialEq, Deserialize)]
pub struct Choices {
    question: String,
    options: Vec<Choice>,
    multi: bool,
    other: bool,
}

/// An illustration, drawn for the light and the dark theme when it takes the colour of the text around it.
#[derive(Debug, Clone, PartialEq)]
pub struct Illustration {
    light: Image,
    dark: Option<Image>,
    /// How wide it asks to be; none when it takes all there is.
    wide: Option<f32>,
    /// How wide and high a formula is, in ems of its letters.
    ems: Option<(f32, f32)>,
}

impl Illustration {
    /// Takes a while; a drawing may also stop its reader halfway.
    fn draw(source: &str, room: f32) -> Result<Self, String> {
        // `inlineDocument` in `web/src/lib/visuals/preview.ts`.
        let one = |ink| {
            let d =
                catch_unwind(|| ngtr_pictures::svg(source, room, ink)).unwrap_or_else(|_| Err(ngtr_pictures::Unreadable.to_string()))?;
            let image = Image::from_rgba(d.width, d.height, d.pixels).ok_or_else(|| ngtr_pictures::Unreadable.to_string())?;
            Ok::<_, String>((image, d.wide))
        };
        let (light, wide) = one("#0d0d0d")?;
        let follows = source.to_ascii_lowercase().contains("currentcolor");
        let dark = if follows { Some(one("#ececec")?.0) } else { None };
        Ok(Self {
            light,
            dark,
            wide,
            ems: None,
        })
    }
}

/// `Formula` in `desktop/src/app-host/formula.ts`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Shapes {
    svg: String,
    width: f32,
    height: f32,
}

/// KaTeX's letters are this much larger than the text around them.
const LETTERS: f32 = 1.21;

/// What came of asking the host for one.
#[derive(Debug, Clone, PartialEq)]
pub enum Drawn {
    Asked,
    Chart(Rc<Chart>),
    Choices(Rc<Choices>),
    Quiz(Rc<Quiz>),
    Flashcards(Rc<Flashcards>),
    /// A whole reply, once a quiz in it is a block of its own.
    Reply(Rc<Vec<Block>>),
    Svg(Illustration),
    /// A formula the host read, which isn't drawn yet.
    Shapes(Shapes),
    /// It can't be drawn, and why.
    Wrong(String),
}

impl Drawn {
    fn read(answer: Result<Value, String>) -> Drawn {
        #[derive(Deserialize)]
        #[serde(tag = "kind", rename_all = "lowercase")]
        enum Answer {
            Chart { chart: Box<Chart> },
            Choices { choices: Choices },
            Quiz { quiz: Quiz },
            Flashcards { flashcards: Flashcards },
            Reply { text: String },
            Math { formula: Shapes },
            Wrong { error: String },
        }
        match answer.and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string())) {
            Ok(Answer::Chart { mut chart }) => {
                for s in &mut chart.shapes {
                    if let Shape::Path { d, path, .. } = s {
                        *path = BezPath::from_svg(d).unwrap_or_default();
                    }
                }
                Drawn::Chart(Rc::from(chart))
            }
            Ok(Answer::Math { formula }) => Drawn::Shapes(formula),
            Ok(Answer::Choices { choices }) => Drawn::Choices(Rc::new(choices)),
            Ok(Answer::Quiz { quiz }) => Drawn::Quiz(Rc::new(quiz)),
            Ok(Answer::Flashcards { flashcards }) => Drawn::Flashcards(Rc::new(flashcards)),
            Ok(Answer::Reply { text }) => Drawn::Reply(Rc::new(parse(&text))),
            Ok(Answer::Wrong { error }) | Err(error) => Drawn::Wrong(error),
        }
    }
}

/// What the user does with one, by its key.
#[derive(Debug, Clone)]
pub enum Visual {
    /// A chart's numbers as a table, or the chart again.
    Flip(String),
    /// Which rows of a table show.
    Filter(String, String),
    /// A column of a table as a chart, or the table again.
    Column(String, Option<Column>),
    /// One of several answers, picked or not.
    Pick(String, String),
    /// The user's own answer, as it is typed.
    Own(String, String),
    Quiz(String, Answering),
    /// With how many cards there are.
    Deck(String, Turning, usize),
}

#[derive(Debug, Clone)]
pub struct Column {
    pub at: usize,
    pub head: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

/// What was drawn so far, and what the user did with it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Visuals {
    drawn: HashMap<String, Drawn>,
    as_table: std::collections::HashSet<String>,
    pub(crate) filters: HashMap<String, String>,
    /// The column a table is drawn by.
    pub(crate) columns: HashMap<String, usize>,
    picked: HashMap<String, Vec<String>>,
    own: HashMap<String, String>,
    quizzes: HashMap<String, Sitting>,
    decks: HashMap<String, Deck>,
    /// Illustrations nobody began to draw yet.
    waiting: Vec<(String, Option<Shapes>)>,
}

fn key(kind: &str, source: &str) -> String {
    format!("{kind}\0{source}")
}

pub(crate) fn column_key(table: &str, at: usize) -> String {
    format!("column\0{at}\0{table}")
}

fn math_key(tex: &str, display: bool) -> String {
    key(if display { "math-block" } else { "math" }, tex)
}

/// The formula a line is, when there is nothing else in it.
pub(crate) fn lone_formula(line: &[Inline]) -> Option<&str> {
    match line {
        [Inline::Math { tex, .. }] => Some(tex),
        _ => None,
    }
}

/// Fences that are drawn here once they are whole.
fn kind(language: Option<&str>, source: &str) -> Option<&'static str> {
    let l = language.unwrap_or_default();
    // `previewLang` in `web/src/lib/visuals/preview.ts`.
    let marked = || {
        let start = source.trim_start().get(..5).map(str::to_ascii_lowercase);
        start.is_some_and(|s| s.starts_with("<svg") && s.ends_with(|c: char| c == '>' || c.is_whitespace()))
    };
    if l.eq_ignore_ascii_case("svg") || ((l.is_empty() || l.eq_ignore_ascii_case("xml")) && marked()) {
        return Some("svg");
    }
    let known = ["chart", "choices", "quiz", "flashcards"].into_iter();
    known.chain([REPLY]).find(|k| l.eq_ignore_ascii_case(k))
}

/// The columns a table can be drawn by (`chartableColumns` in `web/src/lib/visuals/visuals.ts`).
pub(crate) fn columns(names: usize, rows: &[Vec<String>]) -> Vec<usize> {
    let (numbers, words): (Vec<usize>, Vec<usize>) = (0..names).partition(|&i| table::is_numeric(rows, i));
    if (2..=60).contains(&rows.len()) && !words.is_empty() {
        numbers
    } else {
        Vec::new()
    }
}

impl Desk {
    /// Asks the host for what these blocks have to draw and nobody asked for yet.
    pub(crate) fn draw_visuals(&mut self, blocks: &[Block]) {
        for b in blocks {
            match b {
                Block::Code {
                    language,
                    text,
                    closed: true,
                } => {
                    let source = text.trim_end_matches('\n');
                    if let Some(kind) = kind(language.as_deref(), source) {
                        let ask = || json!({ "kind": kind.trim_start_matches('\0'), "source": source });
                        self.draw_visual(key(kind, source), ask);
                    }
                }
                Block::Math { tex, closed: true } => self.draw_formula(tex, true),
                Block::Paragraph(line) => {
                    if let Some(tex) = lone_formula(line) {
                        self.draw_formula(tex, false);
                    }
                }
                Block::Quote(inside) | Block::Callout { blocks: inside, .. } | Block::Footnote { blocks: inside, .. } => {
                    self.draw_visuals(inside)
                }
                Block::List { items, .. } => items.iter().for_each(|i| self.draw_visuals(&i.blocks)),
                _ => {}
            }
        }
    }

    fn draw_formula(&mut self, tex: &str, display: bool) {
        let ask = || json!({ "kind": "math", "source": tex, "display": display });
        self.draw_visual(math_key(tex, display), ask);
    }

    fn draw_visual(&mut self, key: String, ask: impl FnOnce() -> Value) {
        if self.reading.visuals.drawn.contains_key(&key) {
            return;
        }
        let mine = &mut Rc::make_mut(&mut self.reading).visuals;
        mine.drawn.insert(key.clone(), Drawn::Asked);
        if key.starts_with("svg\0") {
            return mine.waiting.push((key, None));
        }
        self.out(Out::Call(Tag::Visual(key), "app:visual", Some(ask())));
    }

    /// Draws what waits for it, away from the window's thread.
    pub(crate) fn illustrate(&mut self, cx: &mut Cx<Msg>) {
        if self.reading.visuals.waiting.is_empty() {
            return;
        }
        for (key, formula) in std::mem::take(&mut Rc::make_mut(&mut self.reading).visuals.waiting) {
            cx.spawn(move || {
                let drawn = match formula {
                    // Sharp up to half as large again as usual.
                    Some(f) => Illustration::draw(&f.svg, f.width * LETTERS * 16.0 * 1.5).map(|of| Illustration {
                        ems: Some((f.width, f.height)),
                        ..of
                    }),
                    None => Illustration::draw(&key[4..], ROOM),
                };
                Msg::Illustrated(key, drawn)
            });
        }
    }

    pub(crate) fn illustrated(&mut self, key: String, drawn: Result<Illustration, String>) {
        let drawn = drawn.map_or_else(Drawn::Wrong, Drawn::Svg);
        Rc::make_mut(&mut self.reading).visuals.drawn.insert(key, drawn);
    }

    pub(crate) fn visual_drawn(&mut self, key: String, answer: Result<Value, String>) {
        let mut drawn = Drawn::read(answer);
        if let Drawn::Shapes(f) = &drawn {
            let mine = &mut Rc::make_mut(&mut self.reading).visuals;
            mine.waiting.push((key.clone(), Some(f.clone())));
        }
        if key.starts_with(REPLY) {
            // What the host couldn't read is shown as it was written.
            if let Drawn::Wrong(_) = drawn {
                drawn = Drawn::Reply(Rc::new(parse(&key[REPLY.len() + 1..])));
            }
            if let Drawn::Reply(blocks) = &drawn {
                self.draw_visuals(blocks);
            }
        }
        Rc::make_mut(&mut self.reading).visuals.drawn.insert(key, drawn);
    }

    pub(crate) fn visual(&mut self, what: Visual) {
        let mine = &mut Rc::make_mut(&mut self.reading).visuals;
        match what {
            Visual::Flip(key) => {
                if !mine.as_table.remove(&key) {
                    mine.as_table.insert(key);
                }
            }
            Visual::Filter(table, words) => {
                mine.filters.insert(table, words);
            }
            Visual::Column(table, None) => {
                mine.columns.remove(&table);
            }
            Visual::Column(table, Some(c)) => {
                mine.columns.insert(table.clone(), c.at);
                self.draw_visual(
                    column_key(&table, c.at),
                    || json!({ "kind": "table", "head": c.head, "rows": c.rows, "column": c.at }),
                );
            }
            Visual::Pick(key, label) => {
                let picked = mine.picked.entry(key).or_default();
                match picked.iter().position(|p| *p == label) {
                    Some(at) => drop(picked.remove(at)),
                    None => picked.push(label),
                }
            }
            Visual::Own(key, words) => {
                mine.own.insert(key, words);
            }
            Visual::Quiz(key, what) => mine.quizzes.entry(key).or_default().go(what),
            Visual::Deck(key, what, count) => mine.decks.entry(key).or_default().go(what, count),
        }
    }
}

/// The message several picks send (`answerText` in `web/src/lib/visuals/choices.ts`): read by the model, so in English.
fn answer(picked: &[String], own: &str) -> String {
    let mut all: Vec<&str> = picked.iter().map(String::as_str).collect();
    all.extend(Some(own.trim()).filter(|o| !o.is_empty()));
    match all.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        Some((last, _)) => (*last).to_owned(),
        None => String::new(),
    }
}

fn series(t: &Theme, at: usize) -> Color {
    let of = if t.dark { DARK } else { LIGHT };
    style::rgb(of[at % of.len()])
}

fn colour(t: &Theme, ink: &Ink) -> Color {
    match ink {
        Ink::Series(at) => series(t, *at),
        Ink::Named(n) => match n.as_str() {
            "border" => t.border,
            "muted" => t.muted,
            "background" => t.background,
            _ => t.text,
        },
    }
}

fn hex(c: Color) -> String {
    let [r, g, b, _] = c.to_rgba8().to_u8_array();
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// The file to save, in the colours it is seen in.
fn svg(t: &Theme, of: &str) -> String {
    let named = [
        ("border", t.border),
        ("muted", t.muted),
        ("foreground", t.text),
        ("background", t.background),
    ];
    let named = named.into_iter().map(|(n, c)| (n.to_owned(), c));
    let all = named.chain((0..LIGHT.len()).map(|i| (format!("series-{i}"), series(t, i))));
    all.fold(of.to_owned(), |s, (n, c)| {
        s.replace(&format!("\"var(--{n})\""), &format!("\"{}\"", hex(c)))
    })
}

fn sheet(p: &mut Pen<'_>, chart: &Chart) {
    let (t, by) = (p.theme, p.size.width / WIDE);
    // The words are part of the drawing: they grow with it, not with the user's text size, as in the web app.
    let scale = p.text_scale;
    for s in &chart.shapes {
        match s {
            Shape::Path {
                path,
                fill,
                stroke: line,
                width,
                dashed,
                opacity,
                ..
            } => {
                let faint = |c: Color| c.multiply_alpha(opacity.unwrap_or(1.0));
                let path = Affine::scale(by) * path.clone();
                if let Some(ink) = fill {
                    p.fill(&path, faint(colour(&t, ink)));
                }
                if let Some(ink) = line {
                    let (wide, ink) = (width.unwrap_or(1.0) * by, faint(colour(&t, ink)));
                    if *dashed {
                        let dashes = Stroke::new(wide).with_dashes(0.0, [3.0 * by, 3.0 * by]);
                        p.fill(&stroke(path, &dashes, &StrokeOpts::default(), 0.1), ink);
                    } else {
                        p.stroke(&path, wide, ink);
                    }
                }
            }
            Shape::Words {
                x,
                y,
                size,
                ink,
                align,
                words,
                turned,
            } => {
                let align = match align.as_str() {
                    "start" => Align::Start,
                    "end" => Align::End,
                    _ => Align::Center,
                };
                #[expect(clippy::cast_possible_truncation, reason = "a size in pixels")]
                let letters = size * by as f32 / scale;
                let ink = colour(&t, ink);
                // Given by its baseline; placed by its middle.
                let up = f64::from(*size) * 0.36;
                if *turned {
                    let turn = Affine::translate((x * by, y * by)) * Affine::rotate(-std::f64::consts::FRAC_PI_2);
                    p.moved(turn, |p| {
                        p.words(Point::new(0.0, -up * by), align, letters, ink, words);
                    });
                } else {
                    p.words(Point::new(x * by, (y - up) * by), align, letters, ink, words);
                }
            }
        }
    }
}

/// The places that say what is drawn there, over the sheet: a pointer, a screen reader and an agent read the same.
fn spots(chart: &Chart) -> Option<El<Msg>> {
    let along = |p: Place| {
        if chart.across {
            (p.x, p.x + p.width)
        } else {
            (p.y, p.y + p.height)
        }
    };
    let all = if chart.across { WIDE } else { TALL };
    let mut at = 0.0;
    #[expect(clippy::cast_possible_truncation, reason = "at most 640")]
    let part = |of: f64| of.max(0.0) as f32;
    let mut cells: Vec<El<Msg>> = Vec::new();
    for s in chart.areas.iter().filter(|s| s.at.is_some()) {
        let (from, to) = along(s.place);
        if from > at {
            cells.push(row().share(part(from - at)));
            at = from;
        }
        let to = to.min(all);
        let rows = s.tip.rows.iter().map(|r| format!("{} {}", r.name, r.value));
        let says = std::iter::once(s.tip.title.clone())
            .filter(|t| !t.is_empty())
            .chain(rows)
            .collect::<Vec<_>>()
            .join("\n");
        cells.push(row().share(part(to - at)).label(says.replace('\n', ", ")).tooltip(says));
        at = to;
    }
    if cells.is_empty() {
        return None;
    }
    cells.push(row().share(part(all - at)));
    let line = if chart.across { row() } else { col() };
    Some(
        line.align(Align::Stretch)
            .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .children(cells),
    )
}

impl Paper<'_> {
    /// A fence that is drawn, or none for ordinary code. `closed`: it is all there.
    pub(crate) fn visual(&self, language: Option<&str>, source: &str, closed: bool) -> Option<El<Msg>> {
        let kind = kind(language, source).filter(|_| !self.bare)?;
        let key = key(kind, source);
        let visuals = &self.how.visuals;
        let drawn = visuals.drawn.get(&key).filter(|_| closed);
        Some(match (drawn, kind) {
            (Some(Drawn::Quiz(q)), _) => self.quiz(&key, q, visuals.quizzes.get(&key).unwrap_or(&Sitting::default())),
            (Some(Drawn::Flashcards(c)), _) => self.flashcards(&key, c, visuals.decks.get(&key).unwrap_or(&Deck::default())),
            (Some(Drawn::Reply(blocks)), _) => self.blocks(blocks),
            (drawn, "svg") => self.illustration(&key, drawn, source),
            (_, REPLY) => self.no_quiz("quiz", None, source),
            (Some(Drawn::Chart(c)), _) => self.chart(&key, c),
            (Some(Drawn::Choices(c)), _) => self.choices(&key, c),
            (Some(Drawn::Wrong(why)), "chart") => self.not_a_chart(Some(why), source),
            (None | Some(Drawn::Asked), "chart") => self.not_a_chart(None, source),
            // A question may come as a quiz of one.
            (other, "quiz" | "flashcards") => {
                let why = match other {
                    Some(Drawn::Wrong(why)) => Some(why.as_str()),
                    _ => None,
                };
                self.no_quiz(kind, why, source)
            }
            (other, _) => {
                let words = match other {
                    Some(Drawn::Wrong(why)) => why.clone(),
                    _ => self.w.t("chat.choicesBlock.writingAQuestion"),
                };
                let words = self.quiet(words);
                col()
                    .align(Align::Stretch)
                    .radius(16.0)
                    .border(1.0, self.t.border)
                    .px(16.0)
                    .py(12.0)
                    .child(words)
            }
        })
    }

    /// A formula on lines of its own. Until it is drawn, and when it can't be, it stands there as it was written.
    pub(crate) fn formula(&self, tex: &str, display: bool) -> El<Msg> {
        let t = self.t;
        let drawn = self.how.visuals.drawn.get(&math_key(tex, display)).filter(|_| !self.bare);
        let line = |inside: El<Msg>| {
            let inside = row().fixed().child(inside);
            let line = row().scroll_x().py(self.size * 0.25);
            line.justify(if display { Justify::Center } else { Justify::Start }).child(inside)
        };
        match drawn {
            Some(Drawn::Svg(f)) => {
                let (wide, high) = f.ems.unwrap_or_default();
                let em = self.size * LETTERS * self.how.scale.get();
                let image = f.dark.as_ref().filter(|_| t.dark).unwrap_or(&f.light);
                line(everglass::image(image).size(wide * em, high * em).label(tex.to_owned()))
            }
            other => {
                let words = text(tex.to_owned()).mono().font_size(13.5).selectable(true);
                match other {
                    Some(Drawn::Wrong(why)) => words.color(t.danger).tooltip(why.clone()),
                    _ => words,
                }
            }
        }
    }

    pub(crate) fn quiet(&self, words: String) -> El<Msg> {
        text(words).font_size(14.0).line_height(10.0 / 7.0).color(self.t.muted)
    }

    fn not_a_chart(&self, why: Option<&String>, source: &str) -> El<Msg> {
        let words = why.cloned().unwrap_or_else(|| self.w.t("chat.chartBlock.drawingChart"));
        let code = why.map(|_| {
            let code = text(source.to_owned())
                .mono()
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .selectable(true)
                .fixed();
            row().scroll_x().fill(style::code(self.t)).px(16.0).py(12.0).child(code)
        });
        let inside = col()
            .align(Align::Stretch)
            .child(row().px(16.0).py(12.0).child(self.quiet(words)))
            .maybe(code);
        self.frame(
            self.w.t("chat.chartBlock.chart"),
            None,
            [self.copy(source.to_owned(), false)],
            inside,
        )
    }

    /// `diagram-block.tsx`.
    fn illustration(&self, key: &str, drawn: Option<&Drawn>, source: &str) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let say = |k: &str| w.t(&format!("chat.diagramBlock.{k}"));
        let quiet = |s: String| row().px(16.0).py(12.0).child(self.quiet(s));
        let open = self.how.visuals.as_table.contains(key);
        let mut wrong = false;
        let inside = match drawn {
            Some(Drawn::Svg(d)) => {
                let image = d.dark.as_ref().filter(|_| t.dark).unwrap_or(&d.light);
                let shown = everglass::image(image).label(say("illustration2"));
                let shown = match d.wide {
                    Some(wide) => row().justify(Justify::Center).child(shown.max_w(wide)),
                    None => col().align(Align::Stretch).child(shown),
                };
                col().align(Align::Stretch).scroll().max_h(1200.0).child(shown.p(16.0))
            }
            Some(Drawn::Wrong(why)) => {
                wrong = true;
                let why = why.lines().next().unwrap_or_default();
                let words = w.say("chat.diagramBlock.diagramError", &[("value", why.into())]);
                row().px(16.0).py(12.0).child(self.quiet(words).color(t.danger))
            }
            _ => quiet(format!("{} {}…", say("drawing"), say("illustration"))),
        };
        let done = matches!(drawn, Some(Drawn::Svg(_)));
        let code = (wrong || (open && done)).then(|| {
            let code = text(source.to_owned()).mono().font_size(12.0).line_height(4.0 / 3.0);
            let code = row().scroll_x().px(16.0).py(12.0).child(code.selectable(true).fixed());
            let code = col().align(Align::Stretch).scroll().max_h(320.0).fill(style::code(t)).child(code);
            col().align(Align::Stretch).child(ui::divider(t)).child(code)
        });
        let save = done.then(|| {
            self.tool(
                None,
                Some(say("svg")),
                say("downloadSvg"),
                Msg::Save("diagram.svg".to_owned(), source.to_owned()),
            )
        });
        let tools = std::iter::once(self.turned(say("code"), open, Visual::Flip(key.to_owned())))
            .chain(save)
            .chain([self.copy(source.to_owned(), false)]);
        let inside = col().align(Align::Stretch).child(inside).maybe(code);
        self.frame(say("illustration"), None, tools, inside)
    }

    /// The chart of a table's column, inside the table's frame.
    pub(crate) fn column_chart(&self, table: &str, at: usize) -> El<Msg> {
        let key = column_key(table, at);
        match self.how.visuals.drawn.get(&key) {
            Some(Drawn::Chart(c)) => self.chart(&key, c).radius(0.0).border(0.0, Color::TRANSPARENT).p(0.0),
            Some(Drawn::Wrong(why)) => row().px(16.0).py(12.0).child(self.quiet(why.clone())),
            _ => row().px(16.0).py(12.0).child(self.quiet(self.w.t("chat.chartBlock.drawingChart"))),
        }
    }

    fn chart(&self, key: &str, chart: &Rc<Chart>) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let say = |k: &str| w.t(&format!("chat.chartBlock.{k}"));
        let as_table = self.how.visuals.as_table.contains(key);
        let copied = self.how.copied.as_ref() == Some(&chart.csv);
        let name = if copied { w.t("ui.copyButton.copied") } else { say("copyCsv") };
        let copy = self.tool(
            Some(if copied { Pic::Check } else { Pic::Copy }),
            None,
            name,
            Msg::Copy(chart.csv.clone()),
        );
        let save = |end: &str, words: String| Msg::Save(format!("{}.{end}", chart.file), words);
        let mut tools = vec![
            self.turned(say("table"), as_table, Visual::Flip(key.to_owned())),
            copy,
            self.tool(None, Some(say("csv")), say("downloadCsv"), save("csv", chart.csv.clone())),
        ];
        if !as_table {
            tools.push(self.tool(None, Some(say("svg")), say("downloadSvg"), save("svg", svg(t, &chart.svg))));
        }
        let inside = if as_table { self.numbers(&chart.table) } else { self.sheet(chart) };
        self.frame(chart.label.clone(), chart.title.as_deref(), tools, inside)
    }

    /// A button of a frame that stays pressed.
    pub(crate) fn turned(&self, name: String, on: bool, what: Visual) -> El<Msg> {
        let b = self.tool(None, Some(name.clone()), name, Msg::Visual(what)).checked(on);
        if on { b.fill(hover(self.t)).color(self.t.text) } else { b }
    }

    fn sheet(&self, chart: &Rc<Chart>) -> El<Msg> {
        let t = self.t;
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0);
        let legend = (!chart.legend.is_empty()).then(|| {
            row().wrap().gap(16.0).px(16.0).pt(12.0).children(chart.legend.iter().map(|l| {
                row()
                    .gap(6.0)
                    .child(row().fixed().size(10.0, 10.0).radius(4.0).fill(colour(t, &l.ink)))
                    .child(small(l.name.clone()))
                    .maybe(l.extra.clone().map(|e| small(e).color(t.muted)))
            }))
        });
        let drawn = chart.clone();
        #[expect(clippy::cast_possible_truncation, reason = "a ratio")]
        let paper = canvas(move |p| sheet(p, &drawn))
            .ratio((WIDE / TALL) as f32)
            .role(Role::Image)
            .label(chart.says.clone());
        let paper = stack().align(Align::Stretch).child(paper).maybe(spots(chart));
        col()
            .align(Align::Stretch)
            .maybe(legend)
            .child(col().align(Align::Stretch).px(8.0).pt(4.0).pb(8.0).child(paper))
    }

    fn numbers(&self, all: &Numbers) -> El<Msg> {
        let t = self.t;
        let cell = |s: &String, i: usize| {
            row()
                .justify(if i > 0 { Justify::End } else { Justify::Start })
                .px(12.0)
                .py(6.0)
                .fill(t.background)
                .child(text(s.clone()).font_size(14.0).line_height(10.0 / 7.0).selectable(true))
        };
        let heads = all.head.iter().enumerate().map(|(i, h)| cell(h, i).weight(600.0).fill(t.surface));
        let line = |r: Vec<El<Msg>>| grid_of(&vec![Track::Share(1.0); all.head.len()]).align(Align::Stretch).children(r);
        let rows = all
            .rows
            .iter()
            .map(|r| line(r.iter().enumerate().map(|(i, c)| cell(c, i)).collect()));
        let lines = std::iter::once(line(heads.collect())).chain(rows);
        let inside = col().align(Align::Stretch).gap(1.0).fill(t.border).children(lines);
        col().align(Align::Stretch).scroll().max_h(384.0).child(inside)
    }

    fn choices(&self, key: &str, c: &Choices) -> El<Msg> {
        let (t, w, live) = (self.t, self.w, self.live);
        let say = |k: &str| w.t(&format!("chat.choicesBlock.{k}"));
        let nothing = Vec::new();
        let picked = self.how.visuals.picked.get(key).unwrap_or(&nothing);
        let own = self.how.visuals.own.get(key).filter(|_| live);
        let words = |s: String| text(s).font_size(14.0).line_height(10.0 / 7.0);
        let line = || {
            row()
                .align(Align::Start)
                .gap(12.0)
                .px(14.0)
                .py(12.0)
                .radius(12.0)
                .border(1.0, t.border)
        };
        let option = |(i, o): (usize, &Choice)| {
            let on = picked.contains(&o.label);
            let mark = row().fixed().min_w(20.0).min_h(20.0).margin(2.0, 0.0, 0.0, 0.0).center();
            let mark = match (c.multi, on) {
                (true, true) => mark.radius(6.0).fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 13.0)),
                (true, false) => mark.radius(6.0).border(1.0, t.border),
                (false, _) => mark
                    .radius(10.0)
                    .border(1.0, t.border)
                    .child(text((i + 1).to_string()).font_size(11.0).color(t.muted)),
            };
            let press = if c.multi {
                Msg::Visual(Visual::Pick(key.to_owned(), o.label.clone()))
            } else {
                Msg::Choose(o.label.clone())
            };
            let b = line().role(Role::Button).label(o.label.clone()).child(mark).child(
                col()
                    .align(Align::Stretch)
                    .grow()
                    .gap(2.0)
                    .child(words(o.label.clone()).weight(500.0))
                    .maybe(o.description.clone().map(|d| words(d).color(t.muted))),
            );
            let b = if c.multi { b.checked(on) } else { b };
            let b = if on {
                b.border(1.0, t.accent).fill(t.accent.multiply_alpha(0.08))
            } else {
                b
            };
            if live {
                b.hover_fill(hover(t)).target().on_press(press)
            } else {
                b.opacity(0.7)
            }
        };
        let more = (c.other && live && own.is_none()).then(|| {
            line()
                .role(Role::Button)
                .label(say("somethingElse"))
                .hover_fill(hover(t))
                .target()
                .on_press(Msg::Visual(Visual::Own(key.to_owned(), String::new())))
                .child(row().fixed().size(20.0, 20.0))
                .child(words(say("somethingElse")).color(t.muted))
        });
        let all = answer(picked, own.map_or("", String::as_str));
        let send = Msg::Choose(all.clone());
        let typed = own.map(|own| {
            let to = key.to_owned();
            let field = input(own.clone())
                .key("own-answer")
                .label(say("yourOwnAnswer"))
                .placeholder(say("typeYourAnswer"))
                .font_size(14.0)
                .grow()
                .py(6.0)
                .on_input(move |s| Msg::Visual(Visual::Own(to.clone(), s)));
            let field = if all.is_empty() { field } else { field.on_submit(send.clone()) };
            let go = (!c.multi).then(|| {
                row()
                    .fixed()
                    .size(36.0, 36.0)
                    .center()
                    .radius(18.0)
                    .fill(t.accent)
                    .color(t.on_accent)
                    .role(Role::Button)
                    .label(say("sendAnswer"))
                    .target()
                    .disabled(own.trim().is_empty())
                    .on_press(send.clone())
                    .child(pic(Pic::Up, 16.0))
            });
            row()
                .gap(8.0)
                .radius(12.0)
                .border(1.0, t.border)
                .py(6.0)
                .ps(14.0)
                .pe(6.0)
                .child(field)
                .maybe(go)
        });
        let foot = (c.multi && live).then(|| {
            let count = if picked.is_empty() {
                say("pickAnyThatFit")
            } else {
                w.say("chat.choicesBlock.selected", &[("length", picked.len().into())])
            };
            row()
                .justify(Justify::Between)
                .gap(8.0)
                .px(4.0)
                .margin(12.0, 0.0, 0.0, 0.0)
                .child(text(count).font_size(12.0).color(t.muted))
                .child(
                    style::main_button(t, say("send"), send.clone())
                        .min_h(36.0)
                        .radius(18.0)
                        .px(16.0)
                        .disabled(all.is_empty()),
                )
        });
        let question = (!c.question.is_empty()).then(|| {
            text(c.question.clone())
                .font_size(15.0)
                .weight(500.0)
                .line_height(1.6)
                .selectable(true)
                .margin(0.0, 4.0, 12.0, 4.0)
        });
        col()
            .align(Align::Stretch)
            .p(16.0)
            .radius(16.0)
            .border(1.0, t.border)
            .role(Role::Group)
            .label(if c.question.is_empty() {
                say("question")
            } else {
                c.question.clone()
            })
            .maybe(question)
            .child(
                col()
                    .align(Align::Stretch)
                    .gap(8.0)
                    .children(c.options.iter().enumerate().map(option))
                    .maybe(more)
                    .maybe(typed),
            )
            .maybe(foot)
    }
}
