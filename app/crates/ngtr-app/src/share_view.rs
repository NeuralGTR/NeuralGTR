//! The dialogs that share a chat or a project and report one, `share-dialog.tsx`, `project-share-dialog.tsx`,
//! `share-panel.tsx` and `report-dialog.tsx` in `web/src/components/share`, piece by piece.

use everglass::Color;
use everglass::prelude::*;
use ngtr_chat::Blend;

use crate::chats::Act;
use crate::chats_account::SignIn;
use crate::chats_view::{Look, act, say};
use crate::desk::Msg;
use crate::knowledge_settings::small;
use crate::project_dialog::{Frame, trouble};
use crate::projects_view::{avatar, filled, heading, quiet};
use crate::share::{Report, Share, Sharing, What};
use crate::style::{self, Pic, hover, pic, soft};
use crate::view::round;
use crate::words::Words;

/// `REPORT_REASONS` in `web/src/lib/sharing/types.ts`.
const REASONS: [&str; 5] = ["illegal", "harassment", "privacy", "spam", "other"];

fn go(what: Share) -> Msg {
    act(Act::Share(what))
}

/// What sharing something means and what ends it, by the names of its words.
struct Said {
    of: &'static str,
    notes: &'static [&'static str],
    email: &'static str,
    people: &'static str,
    /// The button, the button that means it, and what then happens: for the owner, and for anyone else.
    stop: [&'static str; 3],
    leave: [&'static str; 3],
}

const CHAT: Said = Said {
    of: "share.shareDialog",
    notes: &[
        "everyoneYouAddSees",
        "eachMessageIsAnswered",
        "theChatIsStored",
        "memoryIsNotUsed",
        "peopleCanReportThe",
    ],
    email: "emailOfThePerson",
    people: "peopleWithAccess",
    stop: ["stopSharing", "deleteItForEveryone", "theChatIsDeleted"],
    leave: ["leaveChat", "leaveAndRemoveMy", "youLeaveTheChat"],
};
const PROJECT: Said = Said {
    of: "share.projectShare",
    notes: &["notes.shared", "notes.private", "notes.chats", "notes.stored"],
    email: "email",
    people: "people",
    stop: ["stop", "stopConfirm", "stopNote"],
    leave: ["leave", "leaveConfirm", "leaveNote"],
};

impl Look<'_> {
    pub(crate) fn share_dialog(&self, size: (f64, f64)) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let mine = self.c.sharing.as_ref()?;
        if let Some(report) = &mine.report {
            return Some(self.report_dialog(mine, report, size));
        }
        // Its name, and whose it is when it is shared: "owner" or "member", and the owner's name.
        let (said, name, shared) = match &mine.what {
            What::Chat(id) => {
                let c = self.s.chats.get(id)?;
                let shared = c.shared.as_ref().map(|s| (s.role.as_str(), s.owner_name.as_str()));
                (&CHAT, &c.title, shared)
            }
            What::Project(id) => {
                let p = self.s.projects.iter().find(|p| p.id == *id)?;
                let shared = p.shared.as_ref().map(|s| (s.role.as_str(), s.owner_name.as_str()));
                (&PROJECT, &p.name, shared)
            }
        };
        let word = |key: &str| w.t(&format!("{}.{key}", said.of));
        let owner = shared.is_none_or(|s| s.0 == "owner");
        let title = match shared.filter(|_| !owner) {
            Some((_, by)) => w.say(&format!("{}.titleSharedBy", said.of), &[("name", by.into())]),
            None => {
                let arg = if said.of == CHAT.of { "title" } else { "name" };
                w.say(&format!("{}.title", said.of), &[(arg, name.into())])
            }
        };
        let frame = Frame {
            key: "share-dialog",
            title,
            wide: 512.0,
            close: go(Share::Close),
            size,
            t,
            w,
        };
        let inside = col().align(Align::Stretch).gap(20.0).px(24.0).pt(4.0).pb(20.0);
        let Some(me) = &self.s.account.user else {
            let (why, button) = if said.of == CHAT.of {
                ("signInToShare", "signIn")
            } else {
                ("signIn", "signInButton")
            };
            let sign_in = filled(t, word(button), act(Act::SignIn(SignIn::Start)))
                .key("share-sign-in")
                .min_h(36.0);
            return Some(frame.around(inside.child(blocked(t, word(why)).child(sign_in)), None));
        };

        let invite = owner.then(|| self.invite(mine, word(said.email)));
        let with_project = self.with_project(mine).filter(|_| owner && shared.is_none());
        // Before the host has said who they are: yourself.
        let name = if me.name.is_empty() {
            me.email.split('@').next().unwrap_or_default()
        } else {
            &me.name
        };
        let people: Vec<El<Msg>> = match mine.people.as_ref().filter(|p| !p.members.is_empty()) {
            Some(p) => p
                .members
                .iter()
                .map(|m| self.person(mine, (&m.id, &m.name, &m.email), &m.role, Some(&m.picture), owner))
                .collect(),
            None => vec![self.person(mine, (&me.id, name, ""), "owner", me.picture.as_ref(), owner)],
        };
        let people = col()
            .align(Align::Stretch)
            .gap(4.0)
            .child(heading(t, &word(said.people)).px(8.0))
            .child(col().align(Align::Stretch).role(Role::List).children(people));
        let access = matches!(mine.what, What::Chat(_)).then(|| self.access(mine, owner));
        let open = mine.notes.unwrap_or(shared.is_none());
        let notes = notes(t, w, open, go(Share::Notes(!open)), said.notes.iter().map(|n| word(n)));
        let ends = if owner { said.stop } else { said.leave };
        let ends = shared.map(|_| ends.map(word));
        let report = shared.is_some() && said.of == CHAT.of;
        let inside = inside
            .maybe(invite)
            .maybe(with_project)
            .child(people)
            .maybe(access)
            .child(notes)
            .maybe(mine.error.as_ref().map(|e| trouble(t, e)))
            .child(self.share_foot(mine, report, ends));
        Some(frame.around(inside, None))
    }

    /// `InviteForm`
    fn invite(&self, mine: &Sharing, name: String) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let off = mine.busy || mine.email.trim().is_empty();
        let field = input(&mine.email)
            .key("invite-email")
            .label(name)
            .placeholder(w.t("share.panel.invitePlaceholder"))
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .py(6.0)
            .target()
            .grow()
            .on_input(|s| go(Share::Email(s)))
            .on_submit(go(Share::Invite));
        let button = filled(t, w.t("share.panel.invite"), go(Share::Invite))
            .key("invite")
            .min_h(36.0)
            .px(16.0)
            .radius(12.0)
            .disabled(off);
        row()
            .gap(8.0)
            .p(6.0)
            .ps(16.0)
            .radius(16.0)
            .border(1.0, t.border)
            .fill(t.background)
            .child(field)
            .child(button)
    }

    /// One press for everyone in the chat's project, when that is shared itself.
    fn with_project(&self, mine: &Sharing) -> Option<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let What::Chat(id) = &mine.what else { return None };
        let project = self.s.chats.get(id)?.project_id.as_ref()?;
        let p = self.s.projects.iter().find(|p| p.id == *project)?;
        let members = p.shared.as_ref()?.members as usize;
        let name = w.say("share.shareDialog.shareWithProject", &[("project", (&p.name).into())]);
        let hint = w.say("share.shareDialog.shareWithProjectHint", &[("members", members.into())]);
        Some(
            row()
                .key("share-with-project")
                .gap(12.0)
                .px(16.0)
                .py(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .hover_fill(t.surface)
                .target()
                .role(Role::Button)
                .label(name.clone())
                .on_press(go(Share::WithProject))
                .disabled(mine.busy)
                .child(pic(Pic::Users, 18.0).color(t.muted))
                .child(
                    col()
                        .grow()
                        .min_w(0.0)
                        .align(Align::Stretch)
                        .child(say(name).weight(500.0).truncate())
                        .child(small(t, hint)),
                ),
        )
    }

    /// A line of `PeopleList`: who by id, name and email.
    fn person(&self, mine: &Sharing, who: (&str, &str, &str), role: &str, picture: Option<&Blend>, manages: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let (id, name, email) = who;
        let you = self.s.account.user.as_ref().is_some_and(|u| u.id == id);
        let line = |words: String| text(words).font_size(14.0).line_height(20.0 / 14.0);
        let you = you.then(|| line(w.t("share.panel.you")).color(t.muted).fixed());
        let shown = row().gap(4.0).child(line(name.to_owned()).weight(500.0).truncate()).maybe(you);
        let over = self.narrow || self.c.over.as_deref() == Some(id);
        let end = if role == "owner" {
            small(t, w.t("share.panel.owner")).fixed()
        } else if manages {
            let away = w.say("share.panel.remove", &[("name", name.into())]);
            round(t, Pic::Close, 15.0, away, go(Share::Uninvite(id.to_owned())))
                .key(format!("uninvite-{id}"))
                .size(32.0, 32.0)
                .disabled(mine.busy)
                .opacity(if over { 1.0 } else { 0.0 })
        } else {
            small(t, w.t("share.panel.member")).fixed()
        };
        let key = id.to_owned();
        row()
            .key(format!("person-{id}"))
            .gap(12.0)
            .p(8.0)
            .radius(12.0)
            .hover_fill(t.surface)
            .role(Role::ListItem)
            .label(name)
            .on_hover(move |on| act(Act::Over(key.clone(), on)))
            .child(avatar(t, name, picture, 32.0))
            .child(
                col()
                    .grow()
                    .min_w(0.0)
                    .align(Align::Stretch)
                    .child(shown)
                    .maybe((!email.is_empty()).then(|| small(t, email).truncate())),
            )
            .child(end)
    }

    /// `GeneralAccess`: only the people added, or anyone with the read-only link.
    fn access(&self, mine: &Sharing, owner: bool) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("share.panel.{key}"));
        let url = mine.people.as_ref().and_then(|p| p.url.as_ref());
        let on = mine.people.as_ref().is_some_and(|p| match owner {
            true => p.url.is_some(),
            false => p.extra.get("linkOn").is_some_and(|v| *v == true),
        });
        let mark = row()
            .fixed()
            .center()
            .size(32.0, 32.0)
            .radius(16.0)
            .child(pic(if on { Pic::Globe } else { Pic::Shield }, 16.0));
        let mark = if on {
            mark.fill(soft(t).0).color(soft(t).1)
        } else {
            mark.fill(t.surface).color(t.muted)
        };
        let who = if owner {
            let choices = vec![
                (word("onlyPeople"), go(Share::Link(false))),
                (word("anyoneWithLink"), go(Share::Link(true))),
            ];
            let select = style::quiet_select(t, word("generalAccess"), choices, usize::from(on))
                .key("general-access")
                .px(0.0)
                .font_size(14.0)
                .weight(500.0)
                .disabled(mine.busy);
            row().child(select)
        } else {
            say(word(if on { "anyoneWithLink" } else { "onlyPeople" })).weight(500.0)
        };
        let hint = if on {
            w.t("share.shareDialog.anyoneWithThisLink")
        } else {
            word("onlyPeopleHint")
        };
        let line = row().gap(12.0).px(8.0).child(mark).child(
            col()
                .grow()
                .min_w(0.0)
                .align(Align::Stretch)
                .child(who)
                .child(small(t, hint).line_height(20.0 / 12.0)),
        );
        let link = url.filter(|_| owner && on).map(|url| {
            let copied = self.c.copied.as_deref() == Some("share-link");
            let words = if copied { w.t("ui.copyButton.copied") } else { word("copyLink") };
            let copy = copy_link(t, words, copied, act(Act::Copy("share-link".to_owned(), url.clone())));
            let new = row()
                .key("new-link")
                .fixed()
                .center()
                .min_h(28.0)
                .px(10.0)
                .radius(12.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::Button)
                .on_press(go(Share::Link(true)))
                .disabled(mine.busy)
                .child(small(t, word("newLink")));
            row()
                .gap(8.0)
                .p(6.0)
                .ps(12.0)
                .radius(16.0)
                .border(1.0, t.border)
                .fill(t.surface)
                .child(pic(Pic::Link, 15.0).color(t.muted))
                .child(small(t, url.clone()).mono().selectable(true).label(word("link")).truncate().grow())
                .child(new)
                .child(copy)
        });
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(heading(t, &w.t("share.shareDialog.generalAccess")).px(8.0))
            .child(col().align(Align::Stretch).gap(12.0).child(line).maybe(link))
    }

    /// `PanelFooter`: Report and what ends it at the left, the latter asked about in place, and Done.
    fn share_foot(&self, mine: &Sharing, report: bool, ends: Option<[String; 3]>) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("share.panel.{key}"));
        let note = ends.as_ref().filter(|_| mine.sure);
        let note = note.map(|e| small(t, e[2].clone()).line_height(20.0 / 12.0));
        let report = report.then(|| quiet(t, word("report"), go(Share::Report)).key("report"));
        let mut line = row().wrap().gap(4.0).maybe(report);
        if let Some([name, yes, _]) = ends {
            line = if mine.sure {
                let yes = filled(t, yes, go(Share::End))
                    .key("end-sharing-yes")
                    .min_h(36.0)
                    .fill(t.danger)
                    .color(Color::WHITE)
                    .disabled(mine.busy);
                line.child(yes).child(quiet(t, word("cancel"), go(Share::Sure(false))))
            } else {
                line.child(quiet(t, name, go(Share::Sure(true))).key("end-sharing").color(t.danger))
            };
        }
        let done = filled(t, word("done"), go(Share::Close))
            .key("share-done")
            .min_h(36.0)
            .px(20.0)
            .fill(t.text)
            .color(t.background);
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .child(ui::divider(t))
            .child(row().fixed().h(0.0))
            .maybe(note)
            .child(line.child(spacer()).child(done))
    }

    fn report_dialog(&self, mine: &Sharing, report: &Report, size: (f64, f64)) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let word = |key: &str| w.t(&format!("share.reportDialog.{key}"));
        let one = report.message.is_some();
        let frame = Frame {
            key: "report-dialog",
            title: word(if one { "reportMessage" } else { "reportChat" }),
            wide: 512.0,
            close: go(Share::Close),
            size,
            t,
            w,
        };
        let inside = col().align(Align::Stretch).gap(16.0).px(24.0).pt(8.0).pb(24.0);
        let ends = |button: El<Msg>| row().gap(8.0).justify(Justify::End).child(button);
        let tall = |words: String| text(words).font_size(14.0).line_height(24.0 / 14.0);
        if report.sent {
            let done = style::main_button(t, word("done"), go(Share::Close)).key("report-done");
            let thanks = tall(word("thanksTheAdminsOf")).role(Role::Status);
            return frame.around(inside.child(thanks).child(ends(done)), None);
        }
        let asks = format!(
            "{} {}{}",
            word("whatIsWrongWith"),
            word(if one { "thisMessage" } else { "thisChat" }),
            word("adminsSeeTheReported")
        );
        let reason = |id: &'static str| {
            let on = report.reason == Some(id);
            let name = w.say("share.reportReason", &[("reason", id.into())]);
            let dot = row()
                .fixed()
                .center()
                .size(13.0, 13.0)
                .radius(6.5)
                .border(1.0, if on { t.accent } else { t.muted })
                .maybe(on.then(|| row().fixed().size(7.0, 7.0).radius(3.5).fill(t.accent)));
            row()
                .key(format!("reason-{id}"))
                .gap(12.0)
                .p(8.0)
                .radius(8.0)
                .hover_fill(hover(t))
                .target()
                .role(Role::RadioButton)
                .label(name.clone())
                .checked(on)
                .on_press(go(Share::Reason(id)))
                .child(dot)
                .child(say(name))
        };
        let reasons = col()
            .align(Align::Stretch)
            .gap(4.0)
            .role(Role::RadioGroup)
            .label(word("reason"))
            .children(REASONS.map(reason));
        let details = style::blank(t, &report.details, word("details"), word("anythingTheAdminsShould"))
            .key("report-details")
            .multiline()
            .min_h(82.0)
            .max_h(200.0)
            .on_input(|s| go(Share::Details(s)));
        let send = style::main_button(t, word("sendReport"), go(Share::SendReport))
            .key("send-report")
            .disabled(mine.busy || report.reason.is_none());
        let cancel = style::plain_button(t, word("cancel"), go(Share::Close)).color(t.text);
        let inside = inside
            .child(tall(asks).color(t.muted))
            .child(reasons)
            .child(details)
            .maybe(mine.error.as_ref().map(|e| trouble(t, e)))
            .child(row().gap(8.0).justify(Justify::End).child(cancel).child(send));
        frame.around(inside, None)
    }
}

/// `SharingNotes`: what sharing means, folded once something is shared.
pub(crate) fn notes(t: &Theme, w: &Words, open: bool, press: Msg, items: impl Iterator<Item = String>) -> El<Msg> {
    let head = row()
        .key("sharing-notes")
        .min_h(24.0)
        .margin(-2.0, 0.0, -2.0, 0.0)
        .gap(8.0)
        .color(t.muted)
        .target()
        .role(Role::Button)
        .label(w.t("share.panel.howItWorks"))
        .expanded(open)
        .on_press(press)
        .child(pic(Pic::Shield, 15.0))
        .child(say(w.t("share.panel.howItWorks")).grow())
        .child(pic(if open { Pic::Less } else { Pic::Down }, 14.0));
    let line = |words: String| {
        let line = |words: String| text(words).font_size(13.0).line_height(20.0 / 13.0).color(t.muted);
        row()
            .align(Align::Start)
            .role(Role::ListItem)
            .child(line("•".to_owned()).fixed().w(16.0))
            .child(line(words).grow().min_w(0.0))
    };
    let list = open.then(|| {
        col()
            .align(Align::Stretch)
            .gap(6.0)
            .pt(10.0)
            .ps(4.0)
            .role(Role::List)
            .children(items.map(line))
    });
    col()
        .align(Align::Stretch)
        .px(16.0)
        .py(12.0)
        .radius(16.0)
        .fill(t.surface)
        .child(head)
        .maybe(list)
}

/// The button beside a link, said to be done once it is.
pub(crate) fn copy_link(t: &Theme, words: String, copied: bool, press: Msg) -> El<Msg> {
    row()
        .key("copy-link")
        .fixed()
        .center()
        .gap(6.0)
        .min_h(28.0)
        .px(12.0)
        .radius(12.0)
        .fill(t.accent)
        .color(t.on_accent)
        .target()
        .role(Role::Button)
        .label(words.clone())
        .on_press(press)
        .child(pic(if copied { Pic::Check } else { Pic::Copy }, 15.0))
        .child(text(words).font_size(12.0).weight(500.0))
}

/// Why it can't be shared here, with what to do instead under it.
pub(crate) fn blocked(t: &Theme, words: String) -> El<Msg> {
    let mark = row()
        .fixed()
        .center()
        .size(48.0, 48.0)
        .radius(24.0)
        .fill(t.surface)
        .color(t.muted)
        .child(pic(Pic::Users, 20.0));
    let words = text(words)
        .font_size(14.0)
        .line_height(24.0 / 14.0)
        .color(t.muted)
        .text_center()
        .max_w(320.0);
    col().align(Align::Center).gap(12.0).py(24.0).child(mark).child(words)
}
