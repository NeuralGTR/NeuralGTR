//! The **Share link** dialog of a Code session (`web/src/components/share/code-share-dialog.tsx`, with the states of
//! `code-share-machine.ts`): a read-only link made from the session's stripped copy, which the account's service keeps.
//! The host strips and sends it (`web/src/lib/workspace/session-link-commands.ts`).

use std::sync::Arc;

use everglass::prelude::*;
use ngtr_chat::{Account, AccountStatus, COMMAND, ChatCommand, SessionLink};
use serde_json::{Value, json};

use crate::chats::Act;
use crate::chats_account::SignIn;
use crate::chats_view::{act, say};
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::{Frame, trouble};
use crate::projects_view::{filled, heading, quiet};
use crate::share_view::{blocked, copy_link, notes};
use crate::sidebar::{Question, Sure};
use crate::style::{self, Pic, hover, pic};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Linking {
    Open,
    Close,
    /// Whether the changed lines go too.
    Diffs(bool),
    Notes(bool),
    /// Makes the link, or sends the session as it is now.
    Share,
    /// Another address in place of the one it has.
    New,
    /// Asks whether to delete it.
    Delete,
}

#[derive(PartialEq, Eq)]
enum Now {
    /// Not looked up: nobody is signed in who could have one.
    Idle,
    Loading,
    /// The lookup failed: whether there is a link isn't known, so nothing can be done to one.
    Failed,
    Ready,
    /// One change at a time; with whether it is the session that is being sent.
    Working(bool),
}

pub(crate) struct Link {
    session: Arc<str>,
    now: Now,
    link: Option<SessionLink>,
    diffs: bool,
    error: Option<String>,
    /// The notes opened or folded by hand.
    notes: Option<bool>,
}

/// Why this account can't have a link now: the words, and whether signing in would help. No words while it is asked.
fn closed(a: &Account) -> Option<(Option<&'static str>, bool)> {
    match a.status {
        AccountStatus::Waiting => Some((Some("waitingForSignIn"), false)),
        AccountStatus::SignedOut => Some((Some("signInToShare"), true)),
        _ if a.off.iter().any(|o| o == "sharing") => Some((Some("sharingOff"), false)),
        AccountStatus::Loading => Some((None, false)),
        _ if a.mode.as_deref() == Some("off") => Some((Some("accountsOff"), false)),
        AccountStatus::SignedIn => None,
    }
}

impl Desk {
    pub(crate) fn linking(&mut self, what: Linking) {
        if what == Linking::Open {
            self.linked = self.open.clone().map(|session| Link {
                session,
                now: Now::Idle,
                link: None,
                diffs: false,
                error: None,
                notes: None,
            });
            return self.look_up_link();
        }
        let Some(mine) = &mut self.linked else { return };
        let ready = mine.now == Now::Ready;
        match what {
            Linking::Close => self.linked = None,
            Linking::Notes(open) => mine.notes = Some(open),
            Linking::Diffs(on) if ready => mine.diffs = on,
            Linking::Share if ready => {
                let (id, diffs) = (mine.session.to_string(), mine.diffs);
                self.change_link(&ChatCommand::SessionLinkShare { id, diffs });
            }
            Linking::New if ready => {
                if let Some(link) = mine.link.as_ref().map(|l| l.id.clone()) {
                    self.change_link(&ChatCommand::SessionLinkNew { link });
                }
            }
            Linking::Delete if ready => {
                self.question = Some(Question {
                    words: self.words.t("share.codeShare.confirmDelete"),
                    yes: self.words.t("share.codeShare.deleteLink"),
                    sure: Sure::Link,
                });
            }
            _ => {}
        }
    }

    /// After the user's yes.
    pub(crate) fn delete_link(&mut self) {
        let mine = self.linked.as_ref().filter(|m| m.now == Now::Ready);
        if let Some(link) = mine.and_then(|m| m.link.as_ref()).map(|l| l.id.clone()) {
            self.change_link(&ChatCommand::SessionLinkDelete { link });
        }
    }

    /// Asks which link the session has, once there is someone signed in to have one.
    pub(crate) fn look_up_link(&mut self) {
        let able = self.chats.state.as_ref().is_some_and(|s| closed(&s.account).is_none());
        let Some(mine) = &mut self.linked else { return };
        if !able {
            // Whoever signs in next is asked about anew.
            mine.now = Now::Idle;
        } else if mine.now == Now::Idle {
            mine.now = Now::Loading;
            let id = mine.session.to_string();
            self.ask_link(&ChatCommand::SessionLink { id });
        }
    }

    fn change_link(&mut self, command: &ChatCommand) {
        if let Some(mine) = &mut self.linked {
            mine.now = Now::Working(matches!(command, ChatCommand::SessionLinkShare { .. }));
            mine.error = None;
        }
        self.ask_link(command);
    }

    /// An answer to a dialog closed since is for nobody: each opening has its own number.
    fn ask_link(&mut self, command: &ChatCommand) {
        self.link_asks += 1;
        self.out(Out::Call(Tag::Link(self.link_asks), COMMAND, Some(json!(command))));
    }

    pub(crate) fn link_answered(&mut self, at: u32, answer: Result<Value, String>) {
        let Some(mine) = self.linked.as_mut().filter(|_| at == self.link_asks) else {
            return;
        };
        let looked = match mine.now {
            Now::Loading => true,
            Now::Working(_) => false,
            _ => return,
        };
        match answer.and_then(|v| serde_json::from_value::<Option<SessionLink>>(v).map_err(|e| e.to_string())) {
            Ok(link) => {
                // A link that is gone leaves the choice as it was made.
                if looked || link.is_some() {
                    mine.diffs = link.as_ref().is_some_and(|l| l.diffs);
                }
                mine.link = link;
                mine.now = Now::Ready;
            }
            Err(why) => {
                mine.error = Some(why);
                mine.now = if looked { Now::Failed } else { Now::Ready };
            }
        }
    }

    pub(crate) fn link_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let mine = self.linked.as_ref()?;
        let session = self.view.sessions.get(&mine.session)?;
        let (t, w) = (&env.theme, &*self.words);
        let word = |key: &str| w.t(&format!("share.codeShare.{key}"));
        let frame = Frame {
            key: "link-dialog",
            title: w.say("share.codeShare.title", &[("title", (&session.title).into())]),
            wide: 512.0,
            close: Msg::Linking(Linking::Close),
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let inside = col().align(Align::Stretch).gap(20.0).px(24.0).pt(4.0).pb(20.0);
        let account = self.chats.state.as_ref().map(|s| &s.account);
        let shut = account.map_or(Some((None, false)), |a| closed(a));
        let inside = match shut {
            Some((Some(why), sign_in)) => {
                let button = sign_in.then(|| {
                    filled(t, word("signIn"), act(Act::SignIn(SignIn::Start)))
                        .key("link-sign-in")
                        .min_h(36.0)
                        .px(16.0)
                });
                inside.child(blocked(t, word(why)).maybe(button))
            }
            None if mine.now == Now::Failed => inside.maybe(mine.error.as_ref().map(|e| trouble(t, e))),
            None if matches!(mine.now, Now::Ready | Now::Working(_)) => inside.children(self.link_panel(t, mine, session.updated_at)),
            _ => {
                let loading = say(word("loading")).color(t.muted).role(Role::Status);
                inside.child(row().center().py(24.0).child(loading))
            }
        };
        Some(frame.around(inside, None))
    }

    fn link_panel(&self, t: &Theme, mine: &Link, updated: i64) -> Vec<El<Msg>> {
        let w = &*self.words;
        let word = |key: &str| w.t(&format!("share.codeShare.{key}"));
        let busy = matches!(mine.now, Now::Working(_));
        let removed = mine.link.as_ref().and_then(|l| l.removed.as_deref());
        let tall = |words: String| text(words).font_size(14.0).line_height(24.0 / 14.0).color(t.muted);

        let on = mine.diffs;
        let tick = row()
            .fixed()
            .center()
            .size(16.0, 16.0)
            .radius(3.0)
            .margin(4.0, 0.0, 0.0, 0.0)
            .border(1.0, if on { t.accent } else { t.muted })
            .when(on, |r| r.fill(t.accent).color(t.on_accent).child(pic(Pic::Check, 12.0)));
        let about = col()
            .grow()
            .min_w(0.0)
            .align(Align::Stretch)
            .child(say(word("includeChanges")).weight(500.0))
            .child(small(t, word("includeChangesHint")).line_height(20.0 / 12.0));
        let choice = row()
            .key("link-diffs")
            .align(Align::Start)
            .gap(12.0)
            .px(16.0)
            .py(12.0)
            .radius(16.0)
            .border(1.0, t.border)
            .role(Role::CheckBox)
            .label(word("includeChanges"))
            .checked(on)
            .disabled(busy || removed.is_some())
            .on_press(Msg::Linking(Linking::Diffs(!on)))
            .child(tick)
            .child(about);

        let gone = removed.map(|why| trouble(t, &w.say("share.codeShare.removed", &[("reason", why.into())])));
        let link = mine.link.as_ref().and_then(|l| Some((l, l.url.as_ref()?)));
        let link = link.map(|(l, url)| {
            let copied = self.reading.copied.as_ref() == Some(url);
            let words = if copied { w.t("ui.copyButton.copied") } else { word("copyLink") };
            let line = row()
                .gap(8.0)
                .p(6.0)
                .ps(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.surface)
                .child(pic(Pic::Link, 15.0).color(t.muted))
                .child(small(t, url.clone()).mono().selectable(true).truncate().grow())
                .child(copy_link(t, words, copied, Msg::Copy(url.clone())));
            let stale = updated > l.session_updated_at || mine.diffs != l.diffs;
            col()
                .align(Align::Stretch)
                .gap(8.0)
                .child(heading(t, &word("link")).px(8.0))
                .child(line)
                .maybe(stale.then(|| small(t, word("stale")).px(8.0)))
        });
        let open = mine.notes.unwrap_or(mine.link.is_none());
        let said = ["shows", "removed", "changes", "stored", "report"].map(|n| word(&format!("notes.{n}")));
        let notes = notes(t, w, open, Msg::Linking(Linking::Notes(!open)), said.into_iter());
        let error = mine.error.as_ref().map(|e| trouble(t, e));
        let mut all = vec![tall(word("intro")), choice];
        all.extend(gone);
        all.extend(link);
        all.push(notes);
        all.extend(error);
        all.push(self.link_foot(t, mine, busy, removed.is_some()));
        all
    }

    fn link_foot(&self, t: &Theme, mine: &Link, busy: bool, removed: bool) -> El<Msg> {
        let word = |key: &str| self.words.t(&format!("share.codeShare.{key}"));
        let low = |key: &'static str, words: &str, what| quiet(t, word(words), Msg::Linking(what)).key(key).min_h(40.0);
        let phone = self.phone.get();
        let ends = (mine.link.is_some() && !removed).then(|| {
            let ends = if phone { col().align(Align::Stretch) } else { row() };
            ends.gap(8.0)
                .child(low("delete-link", "deleteLink", Linking::Delete).color(t.danger).disabled(busy))
                .child(low("new-link", "newLink", Linking::New).disabled(busy))
        });
        let send = if mine.now == Now::Working(true) {
            "sharing"
        } else if mine.link.is_some() {
            "update"
        } else {
            "create"
        };
        let send = (!removed).then(|| {
            filled(t, word(send), Msg::Linking(Linking::Share))
                .key("share-session")
                .min_h(40.0)
                .px(20.0)
                .disabled(busy)
        });
        let done = row()
            .key("link-done")
            .fixed()
            .center()
            .min_h(40.0)
            .px(20.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .role(Role::Button)
            .on_press(Msg::Linking(Linking::Close))
            .child(say(word("done")));
        let last = row().gap(8.0);
        let last = if phone {
            last.maybe(send.map(|b| b.grow().min_h(40.0))).child(done.grow().min_h(40.0))
        } else {
            last.maybe(send).child(done)
        };
        let line = if phone {
            col().align(Align::Stretch).gap(8.0).maybe(ends).child(last)
        } else {
            row().wrap().gap(8.0).maybe(ends).child(spacer()).child(last)
        };
        col().align(Align::Stretch).gap(16.0).child(ui::divider(t)).child(line)
    }
}
