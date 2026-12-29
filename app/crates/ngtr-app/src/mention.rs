//! The menu over the message field while an `@` mention is typed (`components/code/mention-menu.tsx`): the project's
//! references, folders and files. The host reads what a sent message names.

use std::sync::Arc;

use everglass::prelude::*;
use ngtr_text::paths::{self, Named};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::attach::pictures;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::slash::{Move, menu, option, pill};

/// Which half of the menu's list an answer is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Half {
    Files,
    References,
}

#[derive(Default)]
pub(crate) struct Mention {
    /// The session it is typed in.
    session: Option<Arc<str>>,
    caret: usize,
    /// The word the caret is in: where its `@` is, and what is typed after it.
    word: Option<(usize, String)>,
    project: String,
    /// None until the host has answered.
    files: Option<Vec<String>>,
    references: Option<Vec<(String, String)>>,
    /// What fits the word; None until both halves of the list are here.
    offered: Option<Vec<Named>>,
}

impl Desk {
    fn mention(&self) -> Option<(&Mention, &str, &[Named])> {
        let m = &self.mention;
        let here = m.session.is_some() && m.session == self.open && !self.slash.closed && !self.slash_open();
        let (_, query) = m.word.as_ref().filter(|_| here)?;
        Some((m, query, m.offered.as_deref()?))
    }

    /// Whether there is something to pick.
    pub(crate) fn mention_open(&self) -> bool {
        self.mention().is_some_and(|(_, _, all)| !all.is_empty())
    }

    /// Whether it only says that nothing fits.
    pub(crate) fn mention_empty(&self) -> bool {
        self.mention().is_some_and(|(_, _, all)| all.is_empty())
    }

    /// The caret moved.
    pub(crate) fn mention_at(&mut self, caret: usize) {
        self.mention.caret = caret;
        self.mention_changed();
    }

    /// After every change of the draft or the caret: the list is read again each time the menu opens.
    pub(crate) fn mention_changed(&mut self) {
        let draft = self.draft();
        let word = paths::at(draft.get(..self.mention.caret).unwrap_or(draft));
        // A picture's name is done, not a path being typed.
        let done = |w: &(usize, String)| pictures(self.attached.of(self.open.as_ref())).any(|p| p == w.1);
        let word = word.filter(|w| !done(w));
        let was = self.mention.word.is_some() && self.mention.session == self.open;
        self.mention.session = self.open.clone();
        let opens = word.is_some() && !was;
        self.mention.word = word;
        if opens && let Some(project) = self.work_project() {
            if self.mention.project != project {
                (self.mention.files, self.mention.references) = (None, None);
                self.mention.project.clone_from(&project);
            }
            let arg = json!({ "project": project });
            self.out(Out::Call(
                Tag::Mentionable(Half::Files, project.clone()),
                "code:files",
                Some(arg.clone()),
            ));
            self.out(Out::Call(Tag::Mentionable(Half::References, project), "code:references", Some(arg)));
        }
        self.mention_match();
    }

    fn mention_match(&mut self) {
        let m = &mut self.mention;
        m.offered = match (&m.word, &m.files, &m.references) {
            (Some((_, query)), Some(files), Some(references)) => Some(paths::offered(query, files, references)),
            _ => None,
        };
    }

    /// Half of the list. What couldn't be read is left out, as in the web app.
    pub(crate) fn have_mentionable(&mut self, half: Half, project: &str, value: Value) {
        #[derive(Deserialize)]
        struct All {
            references: Vec<Reference>,
        }
        #[derive(Deserialize)]
        struct Reference {
            name: String,
            source: String,
        }
        if self.mention.project != project {
            return;
        }
        match half {
            Half::Files => self.mention.files = Some(serde_json::from_value(value).unwrap_or_default()),
            Half::References => {
                let all = serde_json::from_value::<All>(value).map(|a| a.references).unwrap_or_default();
                self.mention.references = Some(all.into_iter().map(|r| (r.name, r.source)).collect());
            }
        }
        self.mention_match();
    }

    pub(crate) fn mention_moved(&mut self, by: Move, cx: &mut Cx<Msg>) {
        let Some((m, _, all)) = self.mention() else { return };
        if by == Move::Close {
            self.slash.closed = true;
            return;
        }
        let Some(last) = all.len().checked_sub(1) else { return };
        let picked = match by {
            Move::Fill | Move::Run => self.slash.at.min(last),
            Move::Pick(i) => i.min(last),
            by => return self.slash.go(by, last + 1, "mention", cx),
        };
        let Some((start, _)) = m.word else { return };
        let draft = self.draft();
        let (before, after) = draft.split_at_checked(m.caret).unwrap_or((draft, ""));
        let (text, caret) = paths::complete(before, after, start, all[picked].name());
        if let Some(id) = self.open.clone() {
            self.drafts.insert(id, text);
        }
        self.slash.at = 0;
        cx.focus("message");
        cx.select("message", caret..caret);
        self.mention_at(caret);
    }

    pub(crate) fn mention_menu(&self, t: &Theme, phone: bool) -> Option<El<Msg>> {
        let say = |key: &str| self.words.t(&format!("code.mentionMenu.{key}"));
        let (m, query, all) = self.mention()?;
        let Some(last) = all.len().checked_sub(1) else {
            let none = [&m.files.as_ref().map(Vec::len), &m.references.as_ref().map(Vec::len)]
                .iter()
                .all(|n| **n == Some(0));
            let why = if none {
                say("noFiles")
            } else {
                self.words.say("code.mentionMenu.noMatch", &[("query", query.into())])
            };
            let why = text(why).font_size(14.0).line_height(10.0 / 7.0).color(t.muted);
            return Some(menu(t, "mention-menu").px(16.0).py(12.0).role(Role::Status).child(why));
        };
        let at = self.slash.at.min(last);
        let rows = all.iter().enumerate().map(|(i, named)| {
            let name = named.name();
            let cut = name.trim_end_matches('/').rfind('/').map_or(0, |i| i + 1);
            let (short, place, kind) = match named {
                Named::Reference { name, source } => (name.as_str(), source.as_str(), Some(say("reference"))),
                Named::Folder(_) => (&name[cut..], &name[..cut], Some(say("folder"))),
                Named::File(_) => (&name[cut..], &name[..cut], None),
            };
            let spoken = ["@", name, " ", kind.as_deref().unwrap_or_default()].concat();
            let place = text(place).mono().font_size(12.0).line_height(4.0 / 3.0).color(t.muted).truncate();
            option(t, "mention", i, i == at, spoken.trim_end().to_owned())
                .child(text(format!("@{short}")).mono().font_size(13.0).line_height(10.0 / 7.0).truncate())
                .child(row().grow().when(phone, |r| r.justify(Justify::End)).child(place))
                .maybe(kind.map(|k| pill(t, k)))
        });
        Some(
            menu(t, "mention-menu")
                .p(4.0)
                .role(Role::ListBox)
                .label(say("label"))
                .children(rows),
        )
    }
}
