//! Signing in from the chats, and the account at the foot of their sidebar: `account-menu.tsx` and `desktop-sign-in.tsx`
//! in `web/src/components/account`. The sign-in itself is the main process's own (`desktop/src/account.ts`), in the browser.

use everglass::prelude::*;
use everglass::{Color, Image};
use ngtr_chat::{Account, AccountStatus, Blend, ChatCommand, User};
use serde_json::json;

use crate::chats::{Act, Asked, Chats};
use crate::chats_view::{menu, menu_line, say, tiny};
use crate::desk::{Msg, Out, Tag};
use crate::style::{self, Pic, hover};
use crate::view::round;
use crate::words::Words;

/// The dialog, while it is open.
#[derive(Debug, Clone, Default)]
pub(crate) struct Signing {
    /// The address being typed; None signs in to the one the app has.
    pub server: Option<String>,
    pub error: Option<String>,
    /// The browser was asked for, and the account may not say so yet.
    asked: bool,
}

#[derive(Debug, Clone)]
pub enum SignIn {
    /// Opens the browser at once when the app knows where.
    Start,
    Close,
    Server(Option<String>),
    Go,
    /// The browser's page again.
    Reopen,
}

impl Chats {
    pub(crate) fn sign_in(&mut self, what: SignIn, out: &dyn Fn(Out)) {
        let call = |channel, arg| out(Out::Call(Tag::Chat(Asked::SignIn), channel, arg));
        let Some(account) = self.state.as_ref().map(|s| &s.account) else {
            return;
        };
        let waiting = account.status == AccountStatus::Waiting;
        match what {
            SignIn::Start => {
                let asked = !waiting && !account.host.is_empty();
                if asked {
                    call("account:sign-in", Some(json!({})));
                }
                self.signing = Some(Signing {
                    asked,
                    ..Signing::default()
                });
            }
            SignIn::Close => {
                if waiting || self.signing.take().is_some_and(|s| s.asked) {
                    call("account:cancel", None);
                }
                self.signing = None;
            }
            SignIn::Server(server) => {
                if let Some(s) = &mut self.signing {
                    (s.server, s.error) = (server, None);
                }
            }
            SignIn::Go => {
                if let Some(s) = &mut self.signing {
                    (s.error, s.asked) = (None, true);
                    let arg = s.server.as_ref().map_or_else(|| json!({}), |a| json!({ "server": a.trim() }));
                    call("account:sign-in", Some(arg));
                }
            }
            SignIn::Reopen => call("account:reopen", None),
        }
    }

    pub(crate) fn signing_answered(&mut self, error: Option<String>) {
        let Some(s) = &mut self.signing else { return };
        match error {
            Some(error) => (s.error, s.asked) = (Some(error), false),
            None => s.server = None,
        }
    }
}

/// The picture of whoever is signed in now: the one there is, when it is still theirs.
pub(crate) fn kept(old: Option<(String, Image)>, account: &Account) -> Option<(String, Image)> {
    let user = account.user.as_ref()?;
    old.filter(|f| f.0 == user.id)
        .or_else(|| Some((user.id.clone(), face(user.picture.as_ref()?)?)))
}

/// The address to start from when another server is wanted.
fn address(host: &str) -> String {
    let near = ["localhost", "127.0.0.1", "[::1]"].iter().any(|h| host.starts_with(h));
    format!("{}://{host}", if near { "http" } else { "https" })
}

/// `avatarBackground` in `web/src/lib/accounts/avatar.ts`: two soft lights over a colour.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "colours and places in a small picture"
)]
pub(crate) fn face(blend: &Blend) -> Option<Image> {
    const SIDE: u32 = 96;
    let read = |c: &String| style::hex(Some(c)).map(|c| c.components.map(f64::from));
    let [base, light, deep] = [0, 1, 2].map(|i| read(&blend.colors[i]));
    let (base, light, deep) = (base?, light?, deep?);
    let (sin, cos) = f64::from(blend.angle).to_radians().sin_cos();
    let (x, y) = (0.375 * cos, 0.375 * sin);
    let mut pixels = Vec::with_capacity((SIDE * SIDE * 4) as usize);
    for at in 0..SIDE * SIDE {
        let place = |n: u32| (f64::from(n) + 0.5) / f64::from(SIDE) - 0.5;
        let (px, py) = (place(at % SIDE), place(at / SIDE));
        let glow = |dx: f64, dy: f64, radius: f64| (1.0 - (px - dx).hypot(py - dy) / radius).clamp(0.0, 1.0);
        let (far, near) = (glow(-x, -y, 0.7), glow(x, y, 0.725));
        for i in 0..3 {
            let under = base[i] + (deep[i] - base[i]) * far;
            pixels.push(((under + (light[i] - under) * near) * 255.0).round() as u8);
        }
        pixels.push(255);
    }
    Image::from_rgba(SIDE, SIDE, pixels)
}

fn go(what: SignIn) -> Msg {
    Msg::Chat(Act::SignIn(what))
}

/// The last row of the sidebar.
pub(crate) fn row_of(t: &Theme, w: &Words, a: &Account, face: Option<&Image>) -> Option<El<Msg>> {
    let word = |key: &str| w.t(key);
    let pill = |words: String, press: Msg| {
        row()
            .center()
            .min_h(38.0)
            .radius(style::ROUND)
            .border(1.0, t.border)
            .hover_fill(hover(t))
            .target()
            .on_press(press)
            .child(say(words))
    };
    let foot = || col().fixed().align(Align::Stretch).px(4.0).pb(4.0);
    if let Some(email) = &a.unanswered {
        let args = [("email", email.into()), ("host", (&a.host).into())];
        let mut words = w.say("account.accountMenu.serviceUnavailable", &args);
        if let Some(error) = &a.error {
            words = format!("{words} {error}");
        }
        let again = pill(
            word("account.accountMenu.tryAgain"),
            Msg::Chat(Act::Do(ChatCommand::AccountRefresh)),
        );
        return Some(
            foot()
                .role(Role::Status)
                .child(tiny(t, words).px(8.0).pb(8.0))
                .child(again.key("ask-again")),
        );
    }
    match (a.status, &a.user) {
        (AccountStatus::SignedIn, Some(user)) => Some(person(t, w, user, face)),
        (AccountStatus::SignedOut | AccountStatus::Waiting, _) => {
            Some(foot().child(pill(word("account.accountMenu.signIn"), go(SignIn::Start)).key("sign-in")))
        }
        _ => None,
    }
}

fn person(t: &Theme, w: &Words, user: &User, face: Option<&Image>) -> El<Msg> {
    let name = if user.name.is_empty() { &user.email } else { &user.name };
    let picture = match face {
        Some(f) => image(f),
        None => row().fill(t.border),
    };
    let (theme, email, out) = (*t, user.email.clone(), w.t("account.accountMenu.signOut"));
    row()
        .key("account")
        .fixed()
        .gap(12.0)
        .px(12.0)
        .min_h(40.0)
        .radius(8.0)
        .hover_fill(hover(t))
        .target()
        .role(Role::Button)
        .label(name.clone())
        .child(picture.fixed().size(24.0, 24.0).radius(12.0).clip())
        .child(say(name.clone()).truncate().grow())
        .popup(Side::Above, move || {
            let t = &theme;
            menu(t, email.clone(), 255.0)
                .px(0.0)
                .py(4.0)
                .child(tiny(t, email.clone()).truncate().px(12.0).pt(6.0).pb(8.0))
                .child(ui::divider(t))
                .child(menu_line(t, Pic::SignOut, out.clone(), Msg::Chat(Act::Do(ChatCommand::AccountSignOut))).color(t.danger))
        })
}

/// The dialog that says to finish in the browser, or asks where to sign in.
pub(crate) fn dialog(t: &Theme, w: &Words, a: &Account, s: &Signing, wide: f64) -> Option<El<Msg>> {
    let word = |key: &str| w.t(key);
    let waiting = a.status == AccountStatus::Waiting;
    if a.status == AccountStatus::SignedIn {
        return None;
    }
    let ghost = |key: &str, press| style::plain_button(t, w.t(key), go(press));
    let trouble = s.error.as_ref().or(a.error.as_ref()).filter(|_| !waiting).map(|e| {
        let words = say(e.clone()).color(t.danger);
        row()
            .role(Role::Alert)
            .px(14.0)
            .py(10.0)
            .radius(8.0)
            .border(1.0, t.danger)
            .child(words.grow())
    });
    let body = |words: El<Msg>| words.font_size(14.0).line_height(24.0 / 14.0).color(t.muted);
    let ends = || row().gap(8.0).wrap().justify(Justify::End);
    let signs = word("account.desktopSignIn.signInWithBrowser");
    let inside = col().align(Align::Stretch).gap(16.0);
    let inside = if waiting {
        // Between the tags is what is said strongly.
        let rest = word("account.desktopSignIn.inYourBrowserSign");
        let (before, rest) = rest.split_once("<strong>").unwrap_or((&rest, ""));
        let (strong, after) = rest.split_once("</strong>").unwrap_or((rest, ""));
        let words = rich(vec![
            Span::new(format!("{} ", word("account.desktopSignIn.weOpened"))),
            Span::new(a.host.clone()).color(t.text),
            Span::new(format!(" {before}")),
            Span::new(strong).bold().color(t.text),
            Span::new(after),
        ]);
        let dot = row().fixed().size(8.0, 8.0).radius(4.0).fill(t.muted).pulse(2.0, 0.0);
        let waits = say(word("account.desktopSignIn.waitingForYourBrowser")).color(t.muted);
        inside.child(body(words)).child(row().gap(8.0).child(dot).child(waits)).child(
            ends()
                .child(ghost("account.desktopSignIn.openThePageAgain", SignIn::Reopen).key("reopen"))
                .child(style::button(t, word("account.desktopSignIn.cancel"), go(SignIn::Close)).key("cancel-sign-in")),
        )
    } else if s.server.is_some() || a.host.is_empty() {
        let typed = s.server.clone().unwrap_or_default();
        let ready = !typed.trim().is_empty();
        let name = word("account.desktopSignIn.serverAddress");
        let field = input(typed)
            .key("server")
            .label(name.clone())
            .placeholder(word("account.desktopSignIn.https"))
            .font_size(14.0)
            .line_height(20.0 / 14.0)
            .px(14.0)
            .py(10.0)
            .radius(8.0)
            .border(1.0, t.border)
            .fill(t.background)
            .on_input(|s| go(SignIn::Server(Some(s))));
        let field = if ready { field.on_submit(go(SignIn::Go)) } else { field };
        let asks = col()
            .align(Align::Stretch)
            .gap(6.0)
            .child(say(name).weight(500.0))
            .child(field)
            .child(tiny(t, word("account.desktopSignIn.theNeuralgtrSiteWhere")));
        let back = if a.host.is_empty() {
            ghost("account.desktopSignIn.cancel", SignIn::Close)
        } else {
            ghost("account.desktopSignIn.back", SignIn::Server(None))
        };
        let yes = style::main_button(t, signs, go(SignIn::Go)).key("sign-in-go").disabled(!ready);
        inside.child(asks).maybe(trouble).child(ends().child(back).child(yes))
    } else {
        let other = row()
            .key("another-server")
            .fixed()
            .min_h(36.0)
            .target()
            .on_press(go(SignIn::Server(Some(address(&a.host)))))
            .child(say(word("account.desktopSignIn.useAnotherServer")).color(t.muted));
        let yes = style::main_button(t, signs, go(SignIn::Go)).key("sign-in-go");
        inside
            .child(body(text(word("account.desktopSignIn.signInToSync"))))
            .maybe(trouble)
            .child(
                row().gap(8.0).wrap().justify(Justify::Between).child(other).child(
                    row()
                        .fixed()
                        .gap(8.0)
                        .child(ghost("account.desktopSignIn.cancel", SignIn::Close).key("cancel-sign-in"))
                        .child(yes),
                ),
            )
    };
    let inside = inside.maybe((!a.keychain).then(|| tiny(t, word("account.desktopSignIn.thisComputerSKeychain"))));
    let title = word(if waiting {
        "account.desktopSignIn.finishSigningInIn"
    } else {
        "account.desktopSignIn.signInToNeuralgtr"
    });
    let close = w.say("ui.modal.close", &[("value", (&title.to_lowercase()).into())]);
    let head = row()
        .fixed()
        .gap(8.0)
        .ps(24.0)
        .pe(20.0)
        .pt(20.0)
        .pb(4.0)
        .child(
            text(title.clone())
                .font_size(18.0)
                .line_height(28.0 / 18.0)
                .weight(600.0)
                .role(Role::Heading)
                .grow(),
        )
        .child(round(t, Pic::Close, 16.0, close, go(SignIn::Close)).size(32.0, 32.0));
    let card = col()
        .key("sign-in-dialog")
        .role(Role::Dialog)
        .label(title)
        .fixed()
        .w((wide - 32.0).min(512.0) as f32)
        .align(Align::Stretch)
        .radius(16.0)
        .border(1.0, t.border)
        .fill(t.background)
        .shadow(8.0, 24.0, Color::BLACK.with_alpha(if t.dark { 0.4 } else { 0.08 }))
        .on_dismiss(go(SignIn::Close))
        .child(head)
        .child(inside.px(24.0).pt(8.0).pb(24.0));
    Some(
        row()
            .key("sign-in-behind")
            .layer()
            .absolute(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
            .center()
            .fill(Color::BLACK.with_alpha(if t.dark { 0.6 } else { 0.35 }))
            .child(card),
    )
}
