//! Files on their way into a message: picked, dropped or pasted, read by the host one lot at a time, shown above the text
//! and named in it (`web/src/hooks/use-image-mentions.ts`, `attachment-chip.tsx`). [`Lots`] and [`Writing`] are for the
//! chats' message box too.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use everglass::prelude::*;
use ngtr_protocol::{Attachment, Item as Said, Session};
use ngtr_text::mentions;
use serde_json::Value;

use crate::desk::{Desk, Msg, Out};
use crate::style::{self, Pic, pic};
use crate::words::Words;

/// Something to attach, before it is read.
#[derive(Debug, Clone)]
pub enum Handed {
    File(PathBuf),
    /// A copied picture.
    Picture(Image),
}

/// How many pixels a small picture has on its longer side: enough for 80 points on a sharp screen.
const SMALL: u32 = 320;
/// How many pixels a picture that a step looked at has on its longer side: a card's width on a sharp screen.
const LOOKED_AT: u32 = 1280;

/// Files handed over together, for the message box of one session or chat.
pub(crate) struct Lot<K> {
    pub to: K,
    pub files: Vec<Handed>,
    /// What the pictures already sent there are called.
    said: Vec<String>,
}

impl<K> Lot<K> {
    /// The names its pictures can't have.
    pub(crate) fn taken(&self, attached: &[Attachment]) -> Vec<String> {
        self.said.iter().chain(attached.iter().map(|a| &a.name)).cloned().collect()
    }
}

/// What is being read, the first one now; the names of a lot depend on the one before.
pub(crate) struct Lots<K>(VecDeque<Lot<K>>);

impl<K> Default for Lots<K> {
    fn default() -> Self {
        Lots(VecDeque::new())
    }
}

impl<K: PartialEq> Lots<K> {
    /// True when nothing is read before it.
    pub(crate) fn add(&mut self, to: K, files: Vec<Handed>, said: Vec<String>) -> bool {
        self.0.push_back(Lot { to, files, said });
        self.0.len() == 1
    }

    pub(crate) fn first(&self) -> Option<&Lot<K>> {
        self.0.front()
    }

    /// The first one was read, or couldn't be: whose it was.
    pub(crate) fn done(&mut self) -> Option<K> {
        self.0.pop_front().map(|l| l.to)
    }

    /// How many files are on their way there.
    pub(crate) fn reading(&self, to: &K) -> usize {
        self.0.iter().filter(|l| l.to == *to).map(|l| l.files.len()).sum()
    }
}

/// What the host made of a lot.
pub(crate) struct Come {
    pub files: Vec<Attachment>,
    /// The pictures to name in the text.
    names: Vec<String>,
    pub trouble: Option<String>,
}

impl Come {
    pub(crate) fn of(mut read: Value) -> Come {
        Come {
            files: serde_json::from_value(read["attachments"].take()).unwrap_or_default(),
            names: serde_json::from_value(read["mention"].take()).unwrap_or_default(),
            trouble: read["error"].as_str().map(str::to_owned),
        }
    }
}

/// Whether the message box that files were read for is on screen.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Seen {
    No,
    /// With a dialog in front of it.
    Beneath,
    Front,
}

/// A message being written: its text, and what is attached to it.
pub(crate) struct Writing<'a> {
    pub text: &'a mut String,
    pub files: &'a mut Vec<Attachment>,
    /// Pictures whose name was deleted from the text. Naming one again, by undoing that or pasting it, brings it back.
    pub gone: &'a mut Vec<Attachment>,
}

impl Writing<'_> {
    /// Files were read. Pictures are named where the caret is, or at the end of a text that isn't on screen.
    pub(crate) fn gets(self, come: Come, seen: Seen, cx: &mut Cx<Msg>) {
        self.files.extend(come.files);
        if come.names.is_empty() {
        } else if seen != Seen::No {
            put(come.names, cx);
            // The keyboard stays in a dialog that was opened meanwhile.
            if seen == Seen::Front {
                cx.focus("message");
            }
        } else {
            let names = mentions::put(self.text, "", &come.names);
            self.text.push_str(&names);
        }
    }

    /// Takes a file out, and a picture's name with it.
    pub(crate) fn loses(self, file: &str) {
        let Some(at) = self.files.iter().position(|a| a.id == file) else {
            return;
        };
        let gone = self.files.remove(at);
        if gone.kind == "image" {
            *self.text = mentions::remove(self.text, &gone.name);
        }
    }

    /// The text changed; gives what it was. A picture that it no longer names goes, and one that it names again comes back
    /// (`picturesAfterEdit` in `image-mentions.ts`).
    pub(crate) fn typed(self, new: String) -> String {
        let old = std::mem::replace(self.text, new);
        let here: Vec<&str> = pictures(self.files).collect();
        let away: Vec<&str> = pictures(self.gone).filter(|n| !here.contains(n)).collect();
        let owned = |names: Vec<&str>| names.into_iter().map(str::to_owned).collect::<Vec<_>>();
        let lost = owned(mentions::lost(&old, self.text, &here));
        let back = owned(mentions::said(self.text, &away));
        if lost.is_empty() && back.is_empty() {
            return old;
        }
        let is = |names: &[String], a: &Attachment| a.kind == "image" && names.contains(&a.name);
        let back: Vec<Attachment> = self.gone.extract_if(.., |a| is(&back, a)).collect();
        self.gone.retain(|a| !is(&lost, a));
        self.gone.extend(self.files.extract_if(.., |a| is(&lost, a)));
        self.files.extend(back);
        old
    }
}

/// Writes the pictures' names where the caret is in the message box.
pub(crate) fn name(names: Vec<String>, cx: &mut Cx<Msg>) {
    put(names, cx);
    cx.focus("message");
}

fn put(names: Vec<String>, cx: &mut Cx<Msg>) {
    cx.insert("message", move |before, after| mentions::put(before, after, &names));
}

#[derive(Default)]
pub(crate) struct Attached {
    files: HashMap<Arc<str>, Vec<Attachment>>,
    /// See [`Writing::gone`].
    gone: HashMap<Arc<str>, Vec<Attachment>>,
    lots: Lots<Arc<str>>,
    /// Small pictures to show, by their attachment. None: not drawn yet, or nothing that can be.
    pub(crate) small: Rc<HashMap<String, Option<Image>>>,
    /// Files are held over the session.
    pub(crate) held: bool,
    /// Why something wasn't attached, or didn't go out.
    pub(crate) trouble: Option<String>,
}

impl Attached {
    pub(crate) fn of(&self, id: Option<&Arc<str>>) -> &[Attachment] {
        id.and_then(|id| self.files.get(id)).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn sessions(&self) -> impl Iterator<Item = &Arc<str>> {
        self.files.keys()
    }

    /// Gives the files of a session to another window's.
    pub(crate) fn give(&mut self, id: &Arc<str>, to: &mut Attached) {
        let Some(files) = self.files.remove(id) else { return };
        let small = Rc::make_mut(&mut to.small);
        small.extend(self.small.iter().filter(|p| p.1.is_some()).map(|(of, p)| (of.clone(), p.clone())));
        to.files.entry(id.clone()).or_default().extend(files);
    }

    /// How many files of this session are still being read.
    pub(crate) fn reading(&self, id: Option<&Arc<str>>) -> usize {
        id.map_or(0, |id| self.lots.reading(id))
    }

    /// A new session starts with these.
    pub(crate) fn start_with(&mut self, id: &Arc<str>, files: Vec<Attachment>) {
        self.files.insert(id.clone(), files);
    }

    pub(crate) fn sent(&mut self, id: &Arc<str>) {
        self.files.remove(id);
        self.gone.remove(id);
        self.trouble = None;
    }
}

pub(crate) fn pictures(files: &[Attachment]) -> impl Iterator<Item = &str> {
    files.iter().filter(|a| a.kind == "image").map(|a| a.name.as_str())
}

/// The text cut at each `@name` of a picture, with a box behind those (`mention-backdrop.tsx`).
pub(crate) fn marked(t: &Theme, words: &str, names: &[&str], ink: f32) -> Vec<Span> {
    let behind = Chip {
        radius: 6.0,
        pad: (0.0, 0.0),
        ..Chip::new(t.accent.with_alpha(ink))
    };
    let span = |(piece, is_name)| {
        let span = Span::new(piece);
        if is_name { span.chip_like(behind) } else { span }
    };
    mentions::parts(words, names).into_iter().map(span).collect()
}

/// Marks the names of the attached pictures in a message field.
pub(crate) fn naming(field: El<Msg>, t: &Theme, files: &[Attachment]) -> El<Msg> {
    let names: Vec<String> = pictures(files).map(str::to_owned).collect();
    if names.is_empty() {
        return field;
    }
    let t = *t;
    field
        .whole_words(names.iter().map(|n| format!("@{n}")))
        .parts(move |words| marked(&t, words, &names.iter().map(String::as_str).collect::<Vec<_>>(), 0.2))
}

impl Desk {
    pub(crate) fn hand(&mut self, all: Vec<Handed>) {
        let Some(id) = self.open.clone().filter(|_| !all.is_empty()) else {
            return;
        };
        self.attached.trouble = None;
        let session = self.view.sessions.get(&id);
        let sent = session.into_iter().flat_map(|s| &s.items).filter_map(|i| match &**i {
            Said::User(u) => Some(&u.attachments),
            _ => None,
        });
        let said = sent.flatten().map(|a| a.name.clone()).collect();
        if self.attached.lots.add(id, all, said) {
            self.read_next();
        }
    }

    fn read_next(&mut self) {
        let Some(lot) = self.attached.lots.first() else { return };
        self.out(Out::Read {
            files: lot.files.clone(),
            images: self.model_of(self.view.sessions.get(&lot.to)).is_some_and(|m| m.sees()),
            videos: false,
            taken: lot.taken(self.attached.of(Some(&lot.to))),
            to: crate::desk::Tag::Read,
        });
    }

    /// The host read a lot, or couldn't.
    pub(crate) fn have_read(&mut self, read: Result<Value, String>, cx: &mut Cx<Msg>) {
        let Some(id) = self.attached.lots.done() else { return };
        // The chats' message box is another one.
        let here = self.open.as_ref() == Some(&id) && !self.chats.shown();
        let trouble = match read {
            Ok(value) => {
                let come = Come::of(value);
                let trouble = come.trouble.clone();
                self.draw(&come.files, cx);
                let writing = Writing {
                    files: self.attached.files.entry(id.clone()).or_default(),
                    gone: self.attached.gone.entry(id.clone()).or_default(),
                    text: self.drafts.entry(id).or_default(),
                };
                writing.gets(come, self.chats.seen(here), cx);
                trouble
            }
            Err(error) => Some(error),
        };
        if here && trouble.is_some() {
            self.attached.trouble = trouble;
        }
        self.read_next();
    }

    pub(crate) fn take_away(&mut self, file: &str) {
        let Some(id) = &self.open else { return };
        let Some(files) = self.attached.files.get_mut(id) else { return };
        let text = self.drafts.entry(id.clone()).or_default();
        let gone = self.attached.gone.entry(id.clone()).or_default();
        Writing { text, files, gone }.loses(file);
    }

    pub(crate) fn typed(&mut self, new: String) {
        let Some(id) = &self.open else { return };
        let text = self.drafts.entry(id.clone()).or_default();
        let files = self.attached.files.get_mut(id);
        Writing {
            text,
            files: files.unwrap_or(&mut Vec::new()),
            gone: self.attached.gone.entry(id.clone()).or_default(),
        }
        .typed(new);
    }

    /// Makes the small pictures that aren't there yet, on another thread.
    pub(crate) fn draw(&mut self, files: &[Attachment], cx: &mut Cx<Msg>) {
        for a in files.iter().filter(|a| a.kind == "image") {
            let Some(url) = a.data_url.as_ref().filter(|_| !self.attached.small.contains_key(&a.id)) else {
                continue;
            };
            Rc::make_mut(&mut self.attached.small).insert(a.id.clone(), None);
            let (id, url) = (a.id.clone(), url.clone());
            cx.spawn(move || Msg::Drawn(id, small(&url)));
        }
    }

    /// The same for what isn't sent yet of a session.
    pub(crate) fn draw_unsent(&mut self, id: &Arc<str>, cx: &mut Cx<Msg>) {
        let files = self.attached.of(Some(id)).to_vec();
        self.draw(&files, cx);
    }

    pub(crate) fn draw_all(&mut self, session: &Session, cx: &mut Cx<Msg>) {
        for item in &session.items {
            if let Said::User(u) = &**item {
                self.draw(&u.attachments, cx);
            }
        }
        self.draw_looked_at(session, cx);
    }

    /// The pictures that steps looked at, which are as large as a screen: only those of the cards that are open.
    pub(crate) fn draw_looked_at(&mut self, session: &Session, cx: &mut Cx<Msg>) {
        for item in &session.items {
            let Said::Tool(tool) = &**item else { continue };
            let Some(url) = &tool.image else { continue };
            let open = self.unfolded.contains(&crate::rows::card(&tool.id));
            let there = self.attached.small.contains_key(&tool.id);
            if open == there {
                continue;
            }
            let all = Rc::make_mut(&mut self.attached.small);
            if there {
                all.remove(&tool.id);
                continue;
            }
            all.insert(tool.id.clone(), None);
            let (id, url) = (tool.id.clone(), url.clone());
            cx.spawn(move || Msg::Drawn(id, picture(&url, LOOKED_AT)));
        }
    }

    /// Another session is shown: only the pictures of messages not sent yet are kept.
    pub(crate) fn forget_pictures(&mut self) {
        let kept: Vec<&String> = self
            .attached
            .files
            .values()
            .chain(self.attached.gone.values())
            .flatten()
            .map(|a| &a.id)
            .collect();
        let small = self.attached.small.iter().filter(|(id, _)| kept.contains(id));
        self.attached.small = Rc::new(small.map(|(id, p)| (id.clone(), p.clone())).collect());
        self.attached.trouble = None;
        self.attached.held = false;
    }

    /// What is attached, above the text.
    pub(crate) fn chips(&self, t: &Theme) -> Option<El<Msg>> {
        let files = self.attached.of(self.open.as_ref());
        let reading = self.attached.reading(self.open.as_ref());
        let words = (reading > 0).then(|| {
            text(self.words.say("code.codeWorkspace.reading", &[("reading", reading.into())]))
                .font_size(12.0)
                .line_height(4.0 / 3.0)
                .color(t.muted)
                .role(Role::Status)
        });
        let small = &self.attached.small;
        let chip = |a: &Attachment| {
            chip(
                t,
                &self.words,
                a,
                small.get(&a.id).and_then(Option::as_ref),
                Some((&Msg::Remove, &Msg::Mention)),
            )
            .key(format!("file-{}", a.id))
        };
        (!files.is_empty() || reading > 0).then(|| {
            row()
                .key("attached")
                .wrap()
                .align(Align::Stretch)
                .gap(8.0)
                .px(6.0)
                .py(6.0)
                .children(files.iter().map(chip))
                .maybe(words)
        })
    }
}

pub(crate) fn small(url: &str) -> Option<Image> {
    picture(url, SMALL)
}

/// The picture in a `data:` address, its longer side at most `side` pixels.
pub(crate) fn picture(url: &str, side: u32) -> Option<Image> {
    let data = STANDARD.decode(url.split_once("base64,")?.1).ok()?;
    let (w, h, pixels) = ngtr_pictures::small(&data, side).ok()?;
    Image::from_rgba(w, h, pixels)
}

/// `formatBytes` in `web/src/lib/chat/attachments.ts`.
pub(crate) fn size(n: u64) -> String {
    const K: f64 = 1024.0;
    match n as f64 {
        b if b < K => format!("{n} B"),
        b if b < K * K => format!("{:.0} KB", b / K),
        b => format!("{:.1} MB", b / K / K),
    }
}

/// What taking a file out of the message box and naming a picture in it send, with the file's id and its name.
pub(crate) type Mine<'a> = (&'a dyn Fn(String) -> Msg, &'a dyn Fn(String) -> Msg);

/// One attached file. `mine`: in the message box, where it can be taken out and a picture named.
pub(crate) fn chip(t: &Theme, w: &Words, a: &Attachment, small: Option<&Image>, mine: Option<Mine>) -> El<Msg> {
    let name = [("name", (&a.name).into())];
    let away = mine.map(|(remove, _)| {
        let words = w.say("chat.attachmentChip.remove", &name);
        let dot = row()
            .center()
            .size(20.0, 20.0)
            .radius(10.0)
            .fill(t.background)
            .border(1.0, t.border)
            .color(t.muted)
            .group_hover_color(t.text)
            .child(pic(Pic::Close, 11.0));
        row()
            .key(format!("away-{}", a.id))
            .absolute(Some(-8.0), Some(-8.0), None, None)
            .min_w(24.0)
            .min_h(24.0)
            .p(2.0)
            .align(Align::Start)
            .justify(Justify::End)
            .target()
            .role(Role::Button)
            .label(words.clone())
            .tooltip(words)
            .on_press(remove(a.id.clone()))
            .child(dot)
    });
    if a.kind == "image" {
        let wide = if mine.is_some() { 80.0 } else { 64.0 };
        let shown = match small {
            Some(p) => image(p).fit(Fit::Cover),
            None => row().fill(t.surface),
        };
        let shown = shown.size(wide, 64.0).fixed().radius(16.0).border(1.0, t.border);
        let Some((_, mention)) = mine else {
            return shown.role(Role::Image).label(a.name.clone()).tooltip(a.name.clone());
        };
        let under = text(a.name.clone())
            .font_size(11.0)
            .line_height(1.25)
            .color(t.muted)
            .text_center()
            .truncate();
        return col()
            .fixed()
            .w(wide)
            .gap(4.0)
            .role(Role::Button)
            .label(w.say("chat.attachmentChip.mention", &name))
            .tooltip(w.say("chat.attachmentChip.mention", &name))
            .on_press(mention(a.name.clone()))
            .child(shown)
            .child(col().align(Align::Stretch).w(wide).child(under))
            .maybe(away);
    }
    let ending = a.name.rsplit('.').next().unwrap_or_default().to_uppercase();
    let video = a.kind == "video";
    let kind = if video {
        let length = a.extra.get("duration").and_then(Value::as_u64).filter(|s| *s > 0);
        let length = length.map_or("none".to_owned(), |s| format!("{}:{:02}", s / 60, s % 60));
        w.say("chat.attachmentChip.video", &[("length", (&length).into())])
    } else if a.kind == "pdf" {
        "PDF".to_owned()
    } else {
        ending.chars().take(4).collect()
    };
    let cut = if a.truncated && a.extra.get("full") != Some(&Value::Bool(true)) {
        w.t("chat.attachmentChip.truncated")
    } else {
        String::new()
    };
    let (behind, ink) = if video || a.kind == "pdf" {
        style::soft(t)
    } else {
        (t.surface, t.muted)
    };
    row()
        .max_w(256.0)
        .p(6.0)
        .radius(16.0)
        .fill(t.background)
        .border(1.0, t.border)
        .child(
            row()
                .fixed()
                .center()
                .size(32.0, 32.0)
                .radius(12.0)
                .fill(behind)
                .color(ink)
                .child(pic(if video { Pic::Video } else { Pic::File }, 16.0)),
        )
        .child(row().fixed().w(10.0))
        .child(
            col()
                .align(Align::Stretch)
                .child(text(a.name.clone()).font_size(13.0).line_height(1.25).weight(500.0).truncate())
                .child(
                    text(format!("{kind} · {}{cut}", size(a.size)))
                        .font_size(11.0)
                        .line_height(1.25)
                        .color(t.muted)
                        .truncate(),
                ),
        )
        .child(row().fixed().w(8.0))
        .maybe(away)
}
