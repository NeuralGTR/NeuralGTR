//! Quizzes and flashcards in a reply (`web/src/components/chat/visuals/quiz-block.tsx`). The host reads what a model wrote
//! (`web/src/lib/visuals/quiz.ts`), a quiz in lettered text too; here they are answered.

use std::collections::BTreeSet;
use std::hash::{BuildHasher, RandomState};

use everglass::Color;
use everglass::prelude::*;
use ngtr_text::markdown::{Block, parse, parse_streaming};
use serde::Deserialize;

use crate::desk::Msg;
use crate::markdown::Paper;
use crate::style::{self, Pic, hover, pic};
use crate::visuals::Visual;

/// `--color-…` of a right answer in `quiz-block.tsx`.
const RIGHT: u32 = 0x1b_af_7a;

#[derive(Debug, PartialEq, Deserialize)]
struct Question {
    question: String,
    options: Vec<String>,
    answers: Vec<usize>,
    explanation: Option<String>,
}

#[derive(Debug, PartialEq, Deserialize)]
pub struct Quiz {
    title: Option<String>,
    questions: Vec<Question>,
}

#[derive(Debug, PartialEq, Deserialize)]
struct Card {
    front: String,
    back: String,
}

#[derive(Debug, PartialEq, Deserialize)]
pub struct Flashcards {
    title: Option<String>,
    cards: Vec<Card>,
}

/// How far the user is in a quiz.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sitting {
    at: usize,
    picked: BTreeSet<usize>,
    checked: bool,
    /// What was picked in each question that is behind.
    given: Vec<BTreeSet<usize>>,
}

#[derive(Debug, Clone)]
pub enum Answering {
    /// This option; with `true` beside others.
    Pick(usize, bool),
    Check,
    Next,
    Again,
}

impl Sitting {
    pub fn go(&mut self, what: Answering) {
        match what {
            Answering::Pick(..) if self.checked => {}
            Answering::Pick(i, beside) => {
                if beside && self.picked.remove(&i) {
                    return;
                }
                if !beside {
                    self.picked.clear();
                }
                self.picked.insert(i);
            }
            Answering::Check if !self.checked && !self.picked.is_empty() => {
                self.checked = true;
                self.given.push(self.picked.clone());
            }
            Answering::Next if self.checked => {
                (self.at, self.checked) = (self.at + 1, false);
                self.picked.clear();
            }
            Answering::Check | Answering::Next => {}
            Answering::Again => *self = Sitting::default(),
        }
    }

    fn correct(&self, quiz: &Quiz) -> usize {
        self.given.iter().zip(&quiz.questions).filter(|(g, q)| right(q, g)).count()
    }
}

fn right(q: &Question, picked: &BTreeSet<usize>) -> bool {
    picked.iter().eq(&q.answers)
}

/// How far the user is in a deck of cards.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Deck {
    /// The cards to go through, when they aren't all of them in their own order.
    order: Option<Vec<usize>>,
    at: usize,
    flipped: bool,
    known: BTreeSet<usize>,
}

#[derive(Debug, Clone)]
pub enum Turning {
    Flip,
    Back,
    /// Whether this card is known; the next one follows.
    Known(bool),
    Shuffle,
    /// From the start, with only what isn't known yet.
    Rest,
    Again,
}

impl Deck {
    fn order(&self, count: usize) -> Vec<usize> {
        self.order.clone().unwrap_or_else(|| (0..count).collect())
    }

    pub fn go(&mut self, what: Turning, count: usize) {
        let mut order = self.order(count);
        match what {
            Turning::Flip => return self.flipped = !self.flipped,
            Turning::Back => self.at = self.at.saturating_sub(1),
            Turning::Known(yes) => {
                let Some(card) = order.get(self.at) else { return };
                if yes {
                    self.known.insert(*card);
                } else {
                    self.known.remove(card);
                }
                self.at += 1;
            }
            Turning::Shuffle => {
                let chance = RandomState::new();
                order.sort_by_cached_key(|i| chance.hash_one(i));
                (self.order, self.at) = (Some(order), 0);
            }
            Turning::Rest => {
                let rest: Vec<usize> = (0..count).filter(|i| !self.known.contains(i)).collect();
                (self.order, self.at) = (Some(rest).filter(|r| !r.is_empty()), 0);
            }
            Turning::Again => *self = Deck::default(),
        }
        self.flipped = false;
    }
}

/// The two buttons of `quiz-block.tsx`, lower than the window's others.
fn main(t: &Theme, words: String, press: Msg) -> El<Msg> {
    style::main_button(t, words, press).min_h(32.0)
}
fn plain(t: &Theme, words: String, press: Msg) -> El<Msg> {
    style::button(t, words, press).min_h(32.0)
}

/// A whole reply that the host reads first: the language of the one block it is in until then. No model can write it.
pub(crate) const REPLY: &str = "\0reply";

/// A reply as blocks. One with a quiz or cards written as lettered text shows that they are being written until they are
/// whole, so that no answer is seen early, and then goes to the host (`splitTextQuiz` and `splitTextFlashcards`).
pub(crate) fn read(reply: &str, live: bool) -> Vec<Block> {
    let plain = || if live { parse_streaming(reply) } else { parse(reply) };
    if reply.contains("```quiz") || reply.contains("```flashcards") {
        return plain();
    }
    let Some((at, count, kind)) = lettered(reply) else {
        return plain();
    };
    let block = |language: &str, text: &str, closed| Block::Code {
        language: Some(language.to_owned()),
        text: text.to_owned(),
        closed,
    };
    if live {
        let mut blocks = parse(&reply[..at]);
        blocks.push(block(kind, "", false));
        return blocks;
    }
    // One question alone is an example, and two cards aren't a deck.
    if count < if kind == "quiz" { 2 } else { 3 } {
        return plain();
    }
    vec![block(REPLY, reply, true)]
}

/// Without the marks of a list and of bold words before it.
fn bare(line: &str) -> &str {
    let l = line.trim_start();
    let l = ["- ", "* "].iter().find_map(|m| l.strip_prefix(m)).unwrap_or(l).trim_start();
    l.strip_prefix("**").unwrap_or(l)
}

/// The letter of an option: `B) 12`, `(b) 12`, `**B.** 12`.
fn letter(line: &str) -> Option<char> {
    let l = bare(line);
    let mut rest = l.strip_prefix('(').unwrap_or(l).chars();
    let letter = rest.next().filter(|c| matches!(c.to_ascii_uppercase(), 'A'..='H'))?;
    let rest = rest.as_str();
    let rest = rest.strip_prefix(' ').unwrap_or(rest).strip_prefix([')', '.', ':', ']'])?;
    let rest = rest.strip_prefix("**").unwrap_or(rest);
    (rest.starts_with(char::is_whitespace) && !rest.trim().is_empty()).then(|| letter.to_ascii_uppercase())
}

/// Whether the line gives one of these: `Front: France`, `**Term:** France`.
fn names(line: &str, any: &[&str]) -> bool {
    let Some((name, rest)) = bare(line).split_once([':', '：']) else {
        return false;
    };
    let name = name.trim().trim_end_matches("**").to_lowercase();
    any.contains(&name.as_str()) && !rest.trim_matches(['*', ' ']).is_empty()
}

/// Where a quiz or cards written as text begin, how many there are, and which of the two.
fn lettered(text: &str) -> Option<(usize, usize, &'static str)> {
    let mut lines = Vec::new();
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        if !line.trim().is_empty() {
            lines.push((at, line.trim_end()));
        }
        at += line.len();
    }
    let options: Vec<usize> = (1..lines.len())
        .filter(|&i| letter(lines[i - 1].1) == Some('A') && letter(lines[i].1) == Some('B'))
        .collect();
    if let Some(first) = options.first() {
        // The question is above its first option.
        return Some((lines[first.saturating_sub(2)].0, options.len(), "quiz"));
    }
    let cards: Vec<usize> = (1..lines.len())
        .filter(|&i| {
            names(lines[i - 1].1, &["front", "term", "q", "question"])
                && names(lines[i].1, &["back", "definition", "meaning", "a", "answer"])
        })
        .collect();
    cards.first().map(|&first| (lines[first - 1].0, cards.len(), "flashcards"))
}

impl Paper<'_> {
    fn quiz_word(&self, key: &str) -> String {
        self.w.t(&format!("chat.quizBlock.{key}"))
    }

    /// One that is still being written, or why it can't be shown.
    pub(crate) fn no_quiz(&self, kind: &str, why: Option<&str>, source: &str) -> El<Msg> {
        let name = self.quiz_word(kind);
        let words = match why {
            Some(why) => why.to_owned(),
            None => self.w.say("chat.quizBlock.writing", &[("label", name.as_str().into())]),
        };
        let inside = row().px(16.0).py(12.0).child(self.quiet(words));
        self.frame(name, None, why.map(|_| self.copy(source.to_owned(), false)), inside)
    }

    fn progress(&self, at: usize, total: usize) -> El<Msg> {
        #[expect(clippy::cast_precision_loss, reason = "at most 50")]
        let (at, rest) = (at as f32, total.saturating_sub(at) as f32);
        row()
            .align(Align::Stretch)
            .h(4.0)
            .fill(self.t.surface)
            .child(row().share(at).fill(self.t.accent))
            .child(row().share(rest))
    }

    fn words14(&self, s: String) -> El<Msg> {
        text(s).font_size(14.0).line_height(10.0 / 7.0).selectable(true)
    }

    fn score(&self, s: String) -> El<Msg> {
        text(s)
            .font_size(24.0)
            .line_height(4.0 / 3.0)
            .weight(600.0)
            .even_figures()
            .selectable(true)
            .role(Role::Status)
    }

    pub(crate) fn quiz(&self, key: &str, quiz: &Quiz, now: &Sitting) -> El<Msg> {
        let (t, w, total) = (self.t, self.w, quiz.questions.len());
        let say = |k: &str| self.quiz_word(k);
        let go = |what| Msg::Visual(Visual::Quiz(key.to_owned(), what));
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
        let options = |q: &Question, which: &mut dyn Iterator<Item = usize>| {
            which
                .filter_map(|i| q.options.get(i).map(String::as_str))
                .collect::<Vec<_>>()
                .join(", ")
        };
        let correct = now.correct(quiz);
        let Some(q) = quiz.questions.get(now.at) else {
            let missed: Vec<_> = quiz
                .questions
                .iter()
                .zip(&now.given)
                .enumerate()
                .filter(|(_, (q, g))| !right(q, g))
                .collect();
            #[expect(
                clippy::cast_precision_loss,
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a share of at most 50"
            )]
            let share = (correct as f64 / total.max(1) as f64 * 100.0).round() as usize;
            let line = [("correct", correct.into()), ("total", total.into()), ("pct", share.into())];
            let under = if missed.is_empty() {
                say("perfectScore")
            } else {
                w.say("chat.quizBlock.reviewTheYouMissed", &[("missed", missed.len().into())])
            };
            let review = missed.iter().map(|(i, (q, given))| {
                let given = if given.is_empty() {
                    say("none")
                } else {
                    options(q, &mut given.iter().copied())
                };
                let is = options(q, &mut q.answers.iter().copied());
                let is = w.say("chat.quizBlock.correct", &[("join", is.as_str().into())]);
                col()
                    .align(Align::Stretch)
                    .gap(4.0)
                    .px(12.0)
                    .py(8.0)
                    .radius(12.0)
                    .fill(t.surface)
                    .role(Role::ListItem)
                    .child(self.words14(format!("{}. {}", i + 1, q.question)).weight(500.0))
                    .child(self.words14(format!("{} {given} {is}", say("yourAnswer"))).color(t.muted))
                    .maybe(q.explanation.clone().map(|e| self.words14(e)))
            });
            let list = (!missed.is_empty()).then(|| col().align(Align::Stretch).gap(12.0).pt(12.0).role(Role::List).children(review));
            let again = plain(t, say("tryAgain"), go(Answering::Again));
            let inside = col()
                .align(Align::Stretch)
                .gap(4.0)
                .p(20.0)
                .child(self.score(w.say("chat.quizBlock.scoreLine", &line)))
                .child(self.words14(under).color(t.muted))
                .maybe(list)
                .child(row().pt(12.0).child(again));
            let count = small(w.say("chat.quizBlock.questions", &[("total", total.into())]));
            return self.frame(say("quiz"), quiz.title.as_deref(), [count], inside);
        };
        let several = q.answers.len() > 1;
        let option = |(i, o): (usize, &String)| {
            let (on, is) = (now.picked.contains(&i), q.answers.contains(&i));
            let green = style::rgb(RIGHT);
            let mark = match (now.checked, is, on) {
                (true, true, _) => pic(Pic::Check, 12.0),
                (true, false, true) => pic(Pic::Close, 12.0),
                _ => {
                    let letter = u8::try_from(i).map_or('?', |i| char::from(b'A' + i));
                    text(letter.to_string()).font_size(11.0).weight(500.0)
                }
            };
            let mark = row()
                .fixed()
                .center()
                .min_w(20.0)
                .min_h(20.0)
                .margin(1.0, 0.0, 0.0, 0.0)
                .radius(10.0)
                .border(1.0, t.border)
                .child(mark);
            let line = row()
                .key(format!("option-{i}"))
                .align(Align::Start)
                .gap(12.0)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .role(if several { Role::CheckBox } else { Role::RadioButton })
                .label(o.clone())
                .checked(on)
                .child(mark)
                .child(text(o.clone()).font_size(14.0).line_height(10.0 / 7.0).grow());
            let edge = |c: Color, inside: f32| (c, c.multiply_alpha(inside));
            let (edge, fill) = match (now.checked, is, on) {
                (true, true, _) => edge(green, 0.1),
                (true, false, true) => edge(t.danger, 0.1),
                (false, _, true) => (crate::style::soft(t).1, crate::style::soft(t).0),
                _ => (t.border, Color::TRANSPARENT),
            };
            let line = line.border(1.0, edge).fill(fill);
            match (now.checked, is || on) {
                (false, _) => line
                    .when(!on, |l| l.hover_fill(hover(t)))
                    .target()
                    .on_press(go(Answering::Pick(i, several))),
                (true, true) => line,
                (true, false) => line.opacity(0.6),
            }
        };
        let list = col()
            .align(Align::Stretch)
            .gap(8.0)
            .pt(12.0)
            .role(if several { Role::Group } else { Role::RadioGroup })
            .label(q.question.clone())
            .children(q.options.iter().enumerate().map(option));
        let told = now.checked.then(|| {
            let yes = right(q, &now.picked);
            let why = q.explanation.clone().or_else(|| {
                let is = options(q, &mut q.answers.iter().copied());
                (!yes).then(|| w.say("chat.quizBlock.theAnswerIs", &[("join", is.as_str().into())]))
            });
            let words = vec![
                Span::new(say(if yes { "correct2" } else { "notQuite" })).bold(),
                Span::new(why.map(|s| format!(" {s}")).unwrap_or_default()),
            ];
            let words = rich(words).font_size(14.0).line_height(10.0 / 7.0).selectable(true);
            row()
                .margin(12.0, 0.0, 0.0, 0.0)
                .px(12.0)
                .py(8.0)
                .radius(12.0)
                .fill(t.surface)
                .role(Role::Status)
                .child(words.grow())
        });
        let last = now.at + 1 == total;
        let next = if now.checked {
            main(t, say(if last { "seeScore" } else { "next" }), go(Answering::Next))
        } else {
            let check = main(t, say("check"), go(Answering::Check));
            style::off(check, now.picked.is_empty(), 0.4)
        };
        let foot = row()
            .gap(8.0)
            .pt(16.0)
            .justify(Justify::Between)
            .child(next.key("quiz-next"))
            .child(small(w.say("chat.quizBlock.correctSoFar", &[("correct", correct.into())])).even_figures());
        let inside = col()
            .align(Align::Stretch)
            .child(self.progress(now.at + usize::from(now.checked), total))
            .child(
                col()
                    .align(Align::Stretch)
                    .px(20.0)
                    .py(16.0)
                    .child(
                        text(q.question.clone())
                            .font_size(15.0)
                            .weight(500.0)
                            .line_height(1.625)
                            .selectable(true),
                    )
                    .maybe(several.then(|| small(say("selectAllThatApply")).pt(2.0)))
                    .child(list)
                    .maybe(told)
                    .child(foot),
            );
        let count = small(format!("{} / {total}", now.at + 1)).even_figures();
        self.frame(say("quiz"), quiz.title.as_deref(), [count], inside)
    }

    pub(crate) fn flashcards(&self, key: &str, set: &Flashcards, now: &Deck) -> El<Msg> {
        let (t, w, count) = (self.t, self.w, set.cards.len());
        let say = |k: &str| self.quiz_word(k);
        let go = |what| Msg::Visual(Visual::Deck(key.to_owned(), what, count));
        let small = |s: String| text(s).font_size(12.0).line_height(4.0 / 3.0).color(t.muted);
        let order = now.order(count);
        let of = order.len();
        let tools = [
            small(format!("{} / {of}", (now.at + 1).min(of))).even_figures(),
            self.tool(Some(Pic::Shuffle), None, say("shuffle"), go(Turning::Shuffle)),
        ];
        let inside = if let Some(card) = order.get(now.at).and_then(|i| set.cards.get(*i)) {
            let (name, words) = if now.flipped {
                ("answer", &card.back)
            } else {
                ("card", &card.front)
            };
            // The words come first: a label takes the place of what is inside.
            let label = format!("{words}. {}", say(if now.flipped { "showFront" } else { "showAnswer" }));
            let words = text(words.clone());
            let words = if now.flipped {
                words.font_size(15.0).line_height(1.625)
            } else {
                words.font_size(18.0).line_height(14.0 / 9.0).weight(600.0)
            };
            let hint = (!now.flipped).then(|| small(say("clickToFlip")).pt(12.0));
            let face = col()
                .key("card")
                .center()
                .min_h(160.0)
                .p(24.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.surface)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .label(label)
                .on_press(go(Turning::Flip))
                .child(small(say(name).to_uppercase()).weight(500.0).pb(8.0))
                .child(words)
                .maybe(hint);
            let back = plain(t, say("back"), go(Turning::Back)).key("card-back");
            let foot = row()
                .wrap()
                .gap(8.0)
                .pt(16.0)
                .child(style::off(back, now.at == 0, 0.4))
                .child(spacer());
            let foot = if now.flipped {
                foot.child(plain(t, say("stillLearning"), go(Turning::Known(false))))
                    .child(main(t, say("gotIt"), go(Turning::Known(true))))
            } else {
                foot.child(main(t, say("showAnswer"), go(Turning::Flip)).key("card-show"))
            };
            col().align(Align::Stretch).px(20.0).py(16.0).child(face).child(foot)
        } else {
            let left = count - now.known.len();
            let line = [("size", now.known.len().into()), ("length", count.into())];
            let rest = (left > 0).then(|| {
                let words = format!("{} {left} {}", say("reviewThe"), say("left"));
                main(t, words, go(Turning::Rest)).key("cards-rest")
            });
            let again = plain(t, say("startOver"), go(Turning::Again));
            col()
                .align(Align::Stretch)
                .p(20.0)
                .child(self.score(w.say("chat.quizBlock.ofKnown", &line)))
                .child(row().wrap().gap(8.0).pt(16.0).maybe(rest).child(again))
        };
        let inside = col().align(Align::Stretch).child(self.progress(now.at.min(of), of)).child(inside);
        self.frame(say("flashcards"), set.title.as_deref(), tools, inside)
    }
}
