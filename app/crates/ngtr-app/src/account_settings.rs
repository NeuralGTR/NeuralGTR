//! Settings, the account's sections (`web/src/components/account/account-settings.tsx`): Profile, Security, Devices and Usage,
//! and what Your data does with the account. The service checks every change (docs/product/accounts.md#in-settings); passwords
//! typed here go to the host once and are dropped when a change is made or the section is left, and the key for an
//! authenticator app and recovery codes are shown once and kept nowhere.

use std::collections::HashMap;
use std::sync::OnceLock;

use everglass::prelude::*;
use ngtr_chat::{AccountChanged, AccountEvent, AccountPage, AccountUsage, AppKey, ChatCommand, Export, Key as Secret, TwoStep};
use serde_json::Value;

use crate::chats::{Act, Asked};
use crate::chats_account::portrait;
use crate::chats_settings::{Section, Setting, Typed, ask, save};
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out};
use crate::joins::read;
use crate::local_models_view::small;
use crate::style::{self, Pic, pic};

/// The longest a name can be.
const NAME: usize = 80;
/// `sm:max-w-md`
const FORM: f32 = 448.0;

/// Google's "G" in its own colors, as its branding rules ask (`GoogleGlyph` in `web/src/components/account/ui.tsx`).
const GOOGLE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="72" height="72"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>"##;

fn google_mark() -> Option<El<Msg>> {
    static ONE: OnceLock<Option<Image>> = OnceLock::new();
    let mark = ONE.get_or_init(|| crate::preview::one(GOOGLE.as_bytes()).map(|d| d.image));
    mark.as_ref().map(|i| image(i).fixed().size(18.0, 18.0))
}

/// `Button` in `web/src/components/account/ui.tsx`: medium words, and its edge is around the room for them.
pub(crate) fn edged(t: &Theme, words: String, press: Msg) -> El<Msg> {
    style::pill(words, 500.0, press)
        .min_h(38.0)
        .border(1.0, t.border)
        .fill(t.background)
        .hover_fill(style::hover(t))
}

/// A field of the account's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Blank {
    Name,
    Email,
    /// The password that confirms: the new email, the passkey to remove, two-step sign-in, deleting the account.
    EmailPassword,
    PasskeyPassword,
    StepPassword,
    DeletePassword,
    Current,
    Next,
    Again,
    Code,
    /// The email typed out to delete the account.
    DeleteEmail,
}

/// Where the answer to a change is said.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Spot {
    Name,
    Email,
    Confirm,
    Passkeys,
    Password,
    TwoStep,
    Devices,
    Delete,
}

#[derive(Debug, Clone)]
pub enum Accounting {
    Type(Blank, Typed),
    Name,
    Email,
    Confirm,
    Password,
    /// The passkey to remove, with its name, before the password is asked; none leaves it.
    Removing(Option<(String, String)>),
    Remove,
    Setup,
    Enable,
    /// The key for the app was not used after all.
    NoSetup,
    Recovery,
    Disable,
    /// The recovery codes are saved.
    Saved,
    SignOut(String),
    SignOutOthers,
    /// The question before every device is signed out, and yes.
    AskEverywhere(bool),
    Everywhere,
    Export,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccountAsk {
    Page,
    Activity,
    Change(Spot),
    Everywhere,
    Export,
}

struct Said {
    words: String,
    bad: bool,
    confirm: bool,
}

#[derive(Default)]
pub(crate) struct Accounts {
    page: Option<AccountPage>,
    trouble: Option<String>,
    events: Option<Vec<AccountEvent>>,
    no_events: Option<String>,
    typed: HashMap<Blank, Typed>,
    busy: Option<Spot>,
    said: HashMap<Spot, Said>,
    removing: Option<(String, String)>,
    key: Option<AppKey>,
    codes: Option<Vec<Secret>>,
    pub everywhere: bool,
    exporting: bool,
}

pub(crate) const fn of_account(section: Section) -> bool {
    matches!(section, Section::Profile | Section::Security | Section::Devices | Section::Usage)
}

fn go(what: Accounting) -> Msg {
    Msg::Chat(Act::Setting(Setting::Account(what)))
}

impl Accounts {
    pub fn load(section: Section, out: &dyn Fn(Out)) {
        if of_account(section) || section == Section::Data {
            ask(Asked::Account(AccountAsk::Page), ChatCommand::AccountPage, out);
        }
        if section == Section::Devices {
            ask(Asked::Account(AccountAsk::Activity), ChatCommand::AccountActivity, out);
        }
    }

    fn typed(&self, blank: Blank) -> &str {
        self.typed.get(&blank).map(|t| t.0.as_str()).unwrap_or_default()
    }
    fn secret(&self, blank: Blank) -> Secret {
        Secret(self.typed(blank).to_owned())
    }
    /// The name and the email as typed, or as they are.
    fn name(&self) -> &str {
        let known = self.page.as_ref().map(|p| p.name.as_str()).unwrap_or_default();
        self.typed.get(&Blank::Name).map_or(known, |t| t.0.as_str())
    }
    fn email(&self) -> &str {
        let known = self.page.as_ref().map(|p| p.email.as_str()).unwrap_or_default();
        self.typed.get(&Blank::Email).map_or(known, |t| t.0.as_str())
    }
    /// The email of the account is typed out, as the field to delete it asks.
    fn named(&self, p: &AccountPage) -> bool {
        self.typed(Blank::DeleteEmail).trim().to_lowercase() == p.email
    }

    fn change(&mut self, spot: Spot, command: ChatCommand, out: &dyn Fn(Out)) {
        if self.busy.is_some() {
            return;
        }
        self.said.remove(&spot);
        self.busy = Some(spot);
        ask(Asked::Account(AccountAsk::Change(spot)), command, out);
    }

    pub fn act(&mut self, what: Accounting, out: &dyn Fn(Out), cx: &mut Cx<Msg>) {
        match what {
            Accounting::Type(blank, Typed(mut text)) => {
                if blank == Blank::Name {
                    text = text.chars().take(NAME).collect();
                }
                self.typed.insert(blank, Typed(text));
            }
            Accounting::Name => {
                let name = self.name().to_owned();
                self.change(Spot::Name, ChatCommand::AccountName { name }, out);
            }
            Accounting::Email => {
                let (email, password) = (self.email().trim().to_owned(), self.secret(Blank::EmailPassword));
                self.change(Spot::Email, ChatCommand::AccountEmail { email, password }, out);
            }
            Accounting::Confirm => self.change(Spot::Confirm, ChatCommand::AccountConfirmEmail, out),
            Accounting::Password => {
                let command = ChatCommand::AccountPassword {
                    password: self.secret(Blank::Current),
                    next: self.secret(Blank::Next),
                    again: self.secret(Blank::Again),
                };
                self.change(Spot::Password, command, out);
            }
            Accounting::Removing(passkey) => {
                self.typed.remove(&Blank::PasskeyPassword);
                self.said.remove(&Spot::Passkeys);
                if passkey.is_some() {
                    cx.focus("passkey-password");
                }
                self.removing = passkey;
            }
            Accounting::Remove => {
                if let Some((id, name)) = self.removing.clone() {
                    let password = self.secret(Blank::PasskeyPassword);
                    self.change(Spot::Passkeys, ChatCommand::AccountRemovePasskey { id, name, password }, out);
                }
            }
            Accounting::Setup => self.step(
                TwoStep::Setup {
                    password: self.secret(Blank::StepPassword),
                },
                out,
            ),
            Accounting::Enable => self.step(
                TwoStep::Enable {
                    code: self.secret(Blank::Code),
                },
                out,
            ),
            Accounting::Recovery => self.step(
                TwoStep::Recovery {
                    password: self.secret(Blank::StepPassword),
                },
                out,
            ),
            Accounting::Disable => self.step(
                TwoStep::Disable {
                    password: self.secret(Blank::StepPassword),
                },
                out,
            ),
            Accounting::NoSetup => {
                self.key = None;
                self.typed.remove(&Blank::Code);
                self.said.remove(&Spot::TwoStep);
            }
            Accounting::Saved => self.codes = None,
            Accounting::SignOut(id) => self.change(Spot::Devices, ChatCommand::AccountSignOutDevice { id }, out),
            Accounting::SignOutOthers => self.change(Spot::Devices, ChatCommand::AccountSignOutOthers, out),
            Accounting::AskEverywhere(on) => self.everywhere = on,
            Accounting::Everywhere => {
                self.everywhere = false;
                self.said.remove(&Spot::Devices);
                self.busy = Some(Spot::Devices);
                ask(Asked::Account(AccountAsk::Everywhere), ChatCommand::AccountSignOutEverywhere, out);
            }
            Accounting::Export => {
                self.exporting = true;
                ask(Asked::Account(AccountAsk::Export), ChatCommand::AccountExport, out);
            }
            Accounting::Delete => {
                if self.page.as_ref().is_some_and(|p| self.named(p)) {
                    let email = self.typed(Blank::DeleteEmail).trim().to_owned();
                    let password = self.secret(Blank::DeletePassword);
                    self.change(Spot::Delete, ChatCommand::AccountDelete { email, password }, out);
                }
            }
        }
    }

    fn step(&mut self, step: TwoStep, out: &dyn Fn(Out)) {
        self.change(Spot::TwoStep, ChatCommand::AccountTwoStep { step }, out);
    }

    /// Whether Settings has nothing left to show: the account is gone from here. What couldn't be saved is in the words.
    pub fn replied(&mut self, asked: &AccountAsk, reply: Result<Value, String>, cx: &mut Cx<Msg>) -> (bool, Option<String>) {
        match asked {
            AccountAsk::Page => match read(reply) {
                Ok(page) => (self.page, self.trouble) = (Some(page), None),
                Err(error) => self.trouble = Some(error),
            },
            AccountAsk::Activity => match read(reply) {
                Ok(events) => self.events = Some(events),
                Err(error) => self.no_events = Some(error),
            },
            AccountAsk::Export => {
                self.exporting = false;
                match read::<Export>(reply) {
                    Ok(file) => save(&file.name, file.text, cx),
                    Err(error) => return (false, Some(error)),
                }
            }
            AccountAsk::Everywhere => match reply {
                Ok(_) => return (true, None),
                Err(error) => self.answered(Spot::Devices, Err(error)),
            },
            AccountAsk::Change(spot) => match read::<Option<AccountChanged>>(reply) {
                Ok(None) => return (true, None),
                Ok(Some(changed)) => self.answered(*spot, Ok(changed)),
                Err(error) => self.answered(*spot, Err(error)),
            },
        }
        (false, None)
    }

    fn answered(&mut self, spot: Spot, answer: Result<AccountChanged, String>) {
        self.busy = None;
        let changed = match answer {
            Ok(changed) => changed,
            Err(words) => {
                let said = Said {
                    words,
                    bad: true,
                    confirm: false,
                };
                self.said.insert(spot, said);
                return;
            }
        };
        if let Some(words) = changed.error {
            let said = Said {
                words,
                bad: true,
                confirm: changed.confirm,
            };
            self.said.insert(spot, said);
            return;
        }
        // Made: what was typed for it goes, the passwords above all.
        let done: &[Blank] = match spot {
            Spot::Name => &[Blank::Name],
            Spot::Email => &[Blank::Email, Blank::EmailPassword],
            Spot::Password => &[Blank::Current, Blank::Next, Blank::Again],
            Spot::Passkeys => &[Blank::PasskeyPassword],
            Spot::TwoStep => &[Blank::StepPassword, Blank::Code],
            Spot::Confirm | Spot::Devices | Spot::Delete => &[],
        };
        for blank in done {
            self.typed.remove(blank);
        }
        if spot == Spot::Passkeys {
            self.removing = None;
        }
        if spot == Spot::TwoStep {
            (self.key, self.codes) = (changed.setup, changed.codes);
        }
        if let Some(words) = changed.said {
            let said = Said {
                words,
                bad: false,
                confirm: false,
            };
            self.said.insert(spot, said);
        }
        if let Some(page) = changed.account {
            self.page = Some(page);
        }
    }
}

impl Page<'_> {
    fn accounts(&self) -> &Accounts {
        &self.setup().account
    }
    fn ours(&self, key: &str) -> String {
        self.word(&format!("account.accountPage.{key}"))
    }

    /// One of the account's sections.
    pub(crate) fn account(&self, section: Section) -> Vec<El<Msg>> {
        let known = self.accounts();
        let trouble = known.trouble.as_ref().map(|e| self.notice(e.clone(), Some(true)));
        let groups = match (&known.page, section) {
            (None, _) if trouble.is_some() => Vec::new(),
            (None, _) => vec![say(self.ours("loading")).color(self.t.muted).role(Role::Status)],
            (Some(p), Section::Profile) => vec![self.profile(p)],
            (Some(p), Section::Security) => vec![self.security(p)],
            (Some(p), Section::Devices) => vec![self.signed_in_devices(p), self.activity()],
            (Some(p), _) => vec![self.usage(&p.usage)],
        };
        trouble.into_iter().chain(groups).collect()
    }

    /// `Notice` in `components/account/ui.tsx`: bad news, good news, or something to know.
    fn notice(&self, words: String, bad: Option<bool>) -> El<Msg> {
        let t = self.t;
        let (edge, ink, role) = match bad {
            Some(true) => (t.danger, t.danger, Role::Alert),
            Some(false) => (t.text, t.text, Role::Status),
            None => (t.border, t.muted, Role::Status),
        };
        col()
            .align(Align::Stretch)
            .px(14.0)
            .py(10.0)
            .radius(8.0)
            .border(1.0, edge)
            .role(role)
            .child(say(words).color(ink))
    }

    /// What a change came to; an account without a password is told where to make it instead.
    fn said(&self, spot: Spot, section: &str) -> Option<El<Msg>> {
        let said = self.accounts().said.get(&spot)?;
        let notice = self.notice(said.words.clone(), Some(said.bad));
        let confirm = said.confirm.then(|| self.confirm_in_browser(section));
        Some(col().align(Align::Stretch).gap(12.0).child(notice).maybe(confirm))
    }

    fn confirm_in_browser(&self, section: &str) -> El<Msg> {
        let hint = say(self.ours("confirmInYourBrowserHint")).color(self.t.muted);
        let press = self.on_the_site(
            None,
            self.ours("confirmInYourBrowser"),
            &format!("/account?section={section}"),
            "confirm-in-browser",
        );
        self.noted().child(hint).child(press)
    }

    fn noted(&self) -> El<Msg> {
        col()
            .align(Align::Stretch)
            .gap(8.0)
            .px(14.0)
            .py(12.0)
            .radius(8.0)
            .border(1.0, self.t.border)
    }

    /// What is done on the service's own site, in the browser: a passkey and a Google sign-in belong to its address.
    fn on_the_site(&self, icon: Option<El<Msg>>, words: String, path: &str, key: &str) -> El<Msg> {
        let site = self.accounts().page.as_ref().map(|p| p.site.clone()).unwrap_or_default();
        let t = self.t;
        // Its words go on to the next line where a phone has no room.
        let link = row()
            .key(key.to_owned())
            .role(Role::Link)
            .label(words.clone())
            .min_h(if self.narrow { 44.0 } else { 40.0 })
            .px(16.0)
            .py(8.0)
            .gap(8.0)
            .radius(20.0)
            .border(1.0, t.border)
            .hover_fill(style::hover(t))
            .on_press(Msg::Link(format!("{site}{path}")))
            .maybe(icon)
            .child(say(words));
        row().child(link)
    }

    fn short(&self) -> El<Msg> {
        col().align(Align::Stretch).gap(12.0).max_w(FORM)
    }

    /// `Field`: its name above, and what it needs below.
    fn entry(&self, blank: Blank, key: &'static str, name: String, value: &str, submit: Option<Accounting>) -> El<Msg> {
        let field = self
            .blank(value, name.clone(), String::new())
            .key(key)
            .on_input(move |s| go(Accounting::Type(blank, Typed(s))));
        let field = match submit {
            Some(what) => field.on_submit(go(what)),
            None => field,
        };
        col().align(Align::Stretch).gap(6.0).child(say(name).weight(500.0)).child(field)
    }

    /// A password, never shown.
    fn password(&self, blank: Blank, key: &'static str, name: String, submit: Option<Accounting>) -> El<Msg> {
        let value = self.accounts().typed(blank);
        let field = self
            .blank(value, name.clone(), String::new())
            .key(key)
            .secret()
            .on_input(move |s| go(Accounting::Type(blank, Typed(s))));
        let field = match submit {
            Some(what) => field.on_submit(go(what)),
            None => field,
        };
        col().align(Align::Stretch).gap(6.0).child(say(name).weight(500.0)).child(field)
    }

    /// `Button`, which says that it works while it does.
    fn change_button(&self, spot: Spot, kind: Kind, words: String, what: Accounting, ready: bool) -> El<Msg> {
        let t = self.t;
        let busy = self.accounts().busy;
        let words = if busy == Some(spot) {
            self.word("account.ui.working")
        } else {
            words
        };
        let button = match kind {
            Kind::Main => style::main_button(t, words, go(what)),
            Kind::Plain => edged(t, words, go(what)),
            Kind::Danger => edged(t, words, go(what)).border(1.0, t.danger).color(t.danger),
        };
        style::off(button.align_self(Align::Start), !ready || busy.is_some(), 0.5)
    }

    fn badge(&self, words: String, strong: bool) -> El<Msg> {
        let t = self.t;
        let word = text(words).font_size(11.0).line_height(16.5 / 11.0).weight(500.0);
        let badge = row().fixed().px(8.0).py(2.0).radius(11.0);
        if strong {
            badge.fill(t.accent).border(1.0, t.accent).color(t.on_accent).child(word)
        } else {
            badge.border(1.0, t.border).color(t.muted).child(word)
        }
    }

    fn profile(&self, p: &AccountPage) -> El<Msg> {
        let known = self.accounts();
        let face = self.s.account.user.as_ref().and_then(|u| portrait(u.picture.as_ref()?));
        let face = face.map(|f| image(&f).fixed().size(40.0, 40.0).radius(20.0).label(p.name.clone()));
        let badges = p.badges.iter().map(|b| self.badge(b.words.clone(), b.strong));
        let badges = row().fixed().gap(6.0).children(badges);
        let you = self.line(self.ours("you"), Some(p.since.clone()), row().gap(12.0).maybe(face).child(badges));

        let name = self.short();
        let name = name
            .child(self.entry(Blank::Name, "account-name", self.ours("name"), known.name(), Some(Accounting::Name)))
            .maybe(self.said(Spot::Name, "profile"))
            .child(
                self.change_button(
                    Spot::Name,
                    Kind::Main,
                    self.ours("saveName"),
                    Accounting::Name,
                    known.name() != p.name,
                )
                .key("save-name"),
            );
        let name = self.tall(self.ours("displayName"), Some(self.ours("howNeuralgtrGreetsYou")), name);

        let changed = known.email().trim().to_lowercase() != p.email;
        let ready = changed && (!p.has_password || !known.typed(Blank::EmailPassword).is_empty());
        let submit = ready.then_some(Accounting::Email);
        let unconfirmed = p.unconfirmed.as_ref().map(|words| {
            self.noted()
                .child(say(words.clone()).color(self.t.muted))
                .maybe(self.said(Spot::Confirm, "profile"))
                .child(
                    self.change_button(Spot::Confirm, Kind::Plain, self.ours("sendConfirmLink"), Accounting::Confirm, true)
                        .key("confirm-email"),
                )
        });
        let password = (changed && p.has_password)
            .then(|| self.password(Blank::EmailPassword, "email-password", self.ours("currentPassword"), submit.clone()));
        let email = self
            .short()
            .maybe(unconfirmed)
            .child(self.entry(Blank::Email, "account-email", self.ours("email"), known.email(), submit))
            .maybe(password)
            .maybe((changed && !p.has_password).then(|| self.confirm_in_browser("profile")))
            .maybe(self.said(Spot::Email, "profile").filter(|_| p.has_password || !changed))
            .child(
                self.change_button(Spot::Email, Kind::Main, self.ours("changeEmail"), Accounting::Email, ready)
                    .key("change-email"),
            );
        let email = self.tall(self.ours("email"), Some(self.ours("youSignInWith")), email);
        self.group(None, false, vec![you, name, email])
    }

    fn security(&self, p: &AccountPage) -> El<Msg> {
        let site = "/account?section=security";
        let (hint, inside) = match &p.google {
            Some(email) => (
                self.w.say("account.accountPage.googleConnected", &[("email", email.into())]),
                self.on_the_site(google_mark(), self.ours("manageGoogleInYourBrowser"), site, "google"),
            ),
            None if !p.has_password => (self.ours("googleHint"), self.notice(self.ours("setPasswordFirst"), None)),
            None => (
                self.ours("googleHint"),
                self.on_the_site(google_mark(), self.ours("connectGoogleInYourBrowser"), site, "google"),
            ),
        };
        let google = self.tall(self.ours("google"), Some(hint), inside);
        self.group(None, false, vec![google, self.passkeys(p), self.new_password(p), self.two_step(p)])
    }

    fn passkeys(&self, p: &AccountPage) -> El<Msg> {
        let (t, known) = (self.t, self.accounts());
        let last = p.passkeys.len().saturating_sub(1);
        let rows = p.passkeys.iter().enumerate().map(|(i, k)| {
            let name = row()
                .gap(8.0)
                .child(pic(Pic::Key, 16.0))
                .child(say(k.name.clone()).weight(500.0).truncate())
                .maybe(k.synced.then(|| self.badge(self.ours("synced"), false)));
            let remove = go(Accounting::Removing(Some((k.id.clone(), k.name.clone()))));
            let remove = style::plain_button(t, self.ours("remove"), remove)
                .key(format!("remove-passkey-{}", k.id))
                .label(format!("{} {}", self.ours("remove"), k.name));
            let words = col()
                .grow()
                .align(Align::Stretch)
                .gap(2.0)
                .child(name)
                .child(small(t, k.line.clone()));
            let line = row().gap(12.0).px(14.0).py(12.0).child(words).child(remove);
            col().align(Align::Stretch).child(line).maybe((i < last).then(|| ui::divider(t)))
        });
        let list = (!p.passkeys.is_empty()).then(|| {
            col()
                .align(Align::Stretch)
                .max_w(FORM)
                .radius(8.0)
                .border(1.0, t.border)
                .children(rows)
        });
        let below = match &known.removing {
            Some((_, name)) => {
                let ready = !p.has_password || !known.typed(Blank::PasskeyPassword).is_empty();
                let asks = self.w.say("account.accountPage.passwordToRemove", &[("name", name.into())]);
                let password = p.has_password.then(|| {
                    self.password(
                        Blank::PasskeyPassword,
                        "passkey-password",
                        asks,
                        ready.then_some(Accounting::Remove),
                    )
                });
                let yes = self
                    .change_button(Spot::Passkeys, Kind::Danger, self.ours("removePasskey"), Accounting::Remove, ready)
                    .key("remove-passkey");
                let no = style::plain_button(t, self.ours("cancel"), go(Accounting::Removing(None)));
                self.short()
                    .maybe(password)
                    .maybe(self.said(Spot::Passkeys, "security"))
                    .child(row().gap(8.0).child(yes).child(no))
            }
            None => {
                let add = if p.passkeys.is_empty() {
                    "addAPasskey"
                } else {
                    "addAnotherPasskey"
                };
                let add = format!("{} {}", self.ours(add), self.ours("inYourBrowser"));
                self.short().maybe(self.said(Spot::Passkeys, "security")).child(self.on_the_site(
                    Some(pic(Pic::Key, 16.0)),
                    add,
                    "/account",
                    "add-passkey",
                ))
            }
        };
        let hint = if p.passkeys.is_empty() {
            "signInWithYour2"
        } else {
            "signInWithYour"
        };
        let inside = col().align(Align::Stretch).gap(12.0).maybe(list).child(below);
        self.tall(self.ours("passkeys"), Some(self.ours(hint)), inside)
    }

    fn new_password(&self, p: &AccountPage) -> El<Msg> {
        let known = self.accounts();
        let ready = (!p.has_password || !known.typed(Blank::Current).is_empty()) && !known.typed(Blank::Next).is_empty();
        let submit = || ready.then_some(Accounting::Password);
        let current = p
            .has_password
            .then(|| self.password(Blank::Current, "current-password", self.ours("currentPassword"), submit()));
        let next = self
            .password(Blank::Next, "new-password", self.ours("newPassword"), submit())
            .child(small(self.t, p.password_rule.clone()));
        let form = self
            .short()
            .maybe(current)
            .child(next)
            .child(self.password(Blank::Again, "again-password", self.ours("confirmNewPassword"), submit()))
            .maybe(self.said(Spot::Password, "security"))
            .child(
                self.change_button(Spot::Password, Kind::Main, self.ours("changePassword"), Accounting::Password, ready)
                    .key("change-password"),
            );
        self.tall(self.ours("password"), Some(p.password.clone()), form)
    }

    fn copies(&self, id: &str, words: String, what: String) -> El<Msg> {
        let done = self.c.copied.as_deref() == Some(id);
        let words = if done { self.word("ui.copyButton.copied") } else { words };
        style::button(self.t, words, Msg::Chat(Act::Copy(id.to_owned(), what)))
            .key(id.to_owned())
            .gap(6.0)
    }

    fn two_step(&self, p: &AccountPage) -> El<Msg> {
        let (t, known) = (self.t, self.accounts());
        if let Some(codes) = &known.codes {
            let pairs = codes.chunks(2).map(|two| {
                let code = |c: &Secret| text(c.0.clone()).mono().font_size(14.0).selectable(true).grow();
                row().gap(24.0).children(two.iter().map(code))
            });
            let list = col()
                .key("recovery-codes")
                .align(Align::Stretch)
                .gap(4.0)
                .max_w(FORM)
                .px(16.0)
                .py(12.0)
                .radius(8.0)
                .border(1.0, t.border)
                .fill(style::code(t))
                .children(pairs);
            let all: Vec<&str> = codes.iter().map(|c| c.0.as_str()).collect();
            let buttons = row()
                .gap(8.0)
                .child(self.copies("copy-codes", self.ours("copyCodes"), all.join("\n")))
                .child(style::main_button(t, self.ours("iSavedThem"), go(Accounting::Saved)).key("codes-saved"));
            let inside = col().align(Align::Stretch).gap(12.0).child(list).child(buttons);
            return self.tall(self.ours("saveYourRecoveryCodes"), Some(self.ours("eachWorksOnceIf")), inside);
        }
        let ready = !p.has_password || !known.typed(Blank::StepPassword).is_empty();
        let password = |words: &str, submit: Option<Accounting>| {
            p.has_password
                .then(|| self.password(Blank::StepPassword, "step-password", self.ours(words), submit))
        };
        let said = self.said(Spot::TwoStep, "security");
        let form = if p.two_factor {
            let buttons = row()
                .wrap()
                .gap(8.0)
                .child(
                    self.change_button(
                        Spot::TwoStep,
                        Kind::Plain,
                        self.ours("newRecoveryCodes"),
                        Accounting::Recovery,
                        ready,
                    )
                    .key("new-codes"),
                )
                .child(
                    self.change_button(Spot::TwoStep, Kind::Danger, self.ours("turnOff"), Accounting::Disable, ready)
                        .key("step-off"),
                );
            self.short().maybe(password("passwordToChangeTwo", None)).maybe(said).child(buttons)
        } else if let Some(key) = &known.key {
            self.app_key(key, said)
        } else {
            let submit = ready.then_some(Accounting::Setup);
            self.short().maybe(password("passwordToSetUp", submit)).maybe(said).child(
                self.change_button(Spot::TwoStep, Kind::Main, self.ours("setUp"), Accounting::Setup, ready)
                    .key("step-setup"),
            )
        };
        self.tall(self.ours("twoStepVerification"), Some(p.two_factor_hint.clone()), form)
    }

    /// The key to add to an authenticator app, and the code it then shows.
    fn app_key(&self, key: &AppKey, said: Option<El<Msg>>) -> El<Msg> {
        let (t, known) = (self.t, self.accounts());
        let first = self.ours("onYourPhoneOpen");
        let words = first.replace("<link>", "").replace("</link>", "");
        let step = |n: usize, words: String| {
            row()
                .align(Align::Start)
                .gap(8.0)
                .color(t.muted)
                .child(say(format!("{n}.")).fixed())
                .child(say(words).grow())
        };
        // In fours, as they are read out.
        let letters: Vec<char> = key.key.0.chars().collect();
        let fours: Vec<String> = letters.chunks(4).map(|c| c.iter().collect()).collect();
        let shown = row()
            .grow()
            .px(12.0)
            .py(8.0)
            .radius(8.0)
            .border(1.0, t.border)
            .fill(style::code(t))
            .child(text(fours.join(" ")).key("app-key").mono().font_size(14.0).selectable(true));
        let copy = self.copies("copy-key", self.ours("copyKey"), key.key.0.clone());
        let ready = known.typed(Blank::Code).chars().filter(|c| !c.is_whitespace()).count() == 6;
        let code = self.entry(
            Blank::Code,
            "step-code",
            self.ours("code"),
            known.typed(Blank::Code),
            ready.then_some(Accounting::Enable),
        );
        let on = self.change_button(Spot::TwoStep, Kind::Main, self.ours("turnOn"), Accounting::Enable, ready);
        let no = style::plain_button(t, self.ours("cancel"), go(Accounting::NoSetup));
        self.short()
            .child(step(1, words))
            .child(row().gap(8.0).child(shown).child(copy))
            .child(step(2, self.ours("enterThe6Digit")))
            .child(code)
            .maybe(said)
            .child(row().gap(8.0).child(on.key("step-on")).child(no))
    }

    fn signed_in_devices(&self, p: &AccountPage) -> El<Msg> {
        let t = self.t;
        let others = p.devices.iter().any(|d| !d.current);
        let buttons = row()
            .wrap()
            .gap(8.0)
            .child(
                self.change_button(
                    Spot::Devices,
                    Kind::Danger,
                    self.ours("signOutAllOthers"),
                    Accounting::SignOutOthers,
                    others,
                )
                .key("sign-out-others"),
            )
            .child(
                self.change_button(
                    Spot::Devices,
                    Kind::Plain,
                    self.ours("signOutEverywhere"),
                    Accounting::AskEverywhere(true),
                    true,
                )
                .key("sign-out-everywhere"),
            );
        let inside = col()
            .align(Align::Stretch)
            .gap(16.0)
            .child(buttons)
            .maybe(self.said(Spot::Devices, "devices"));
        let head = self.tall(self.ours("signedInDevices"), Some(self.ours("aSessionEndsAfter")), inside);
        let rows = p.devices.iter().map(|d| {
            let name = row()
                .gap(8.0)
                .child(
                    text(d.name.clone())
                        .font_size(15.0)
                        .line_height(22.5 / 15.0)
                        .weight(500.0)
                        .truncate(),
                )
                .maybe(d.admin.then(|| self.badge(self.ours("adminConsole"), false)))
                .maybe(d.current.then(|| self.badge(self.ours("thisDevice"), true)));
            let words = col()
                .grow()
                .align(Align::Stretch)
                .gap(2.0)
                .child(name)
                .child(say(d.line.clone()).color(t.muted));
            let out = (!d.current).then(|| {
                self.change_button(
                    Spot::Devices,
                    Kind::Plain,
                    self.ours("signOut"),
                    Accounting::SignOut(d.id.clone()),
                    true,
                )
                .key(format!("sign-out-{}", d.id))
                .label(format!("{}: {}", self.ours("signOut"), d.name))
            });
            if self.narrow {
                col().align(Align::Stretch).gap(8.0).child(words).maybe(out)
            } else {
                row().gap(8.0).child(words).maybe(out)
            }
        });
        self.group(None, false, std::iter::once(head).chain(rows).collect())
    }

    fn activity(&self) -> El<Msg> {
        let (t, known) = (self.t, self.accounts());
        let quiet = |key: &str| say(self.ours(key)).color(t.muted);
        let rows = match (&known.events, &known.no_events) {
            (_, Some(error)) => vec![self.notice(error.clone(), Some(true))],
            (None, None) => vec![quiet("loading")],
            (Some(all), None) if all.is_empty() => vec![quiet("nothingYet")],
            (Some(all), None) => {
                let line = |e: &AccountEvent| {
                    let name = row()
                        .wrap()
                        .gap(8.0)
                        .child(text(e.name.clone()).font_size(15.0).line_height(22.5 / 15.0))
                        .maybe(e.new_device.then(|| self.badge(self.ours("newDevice"), true)))
                        .maybe(e.by_staff.then(|| self.badge(self.ours("byStaff"), false)));
                    col()
                        .align(Align::Stretch)
                        .gap(2.0)
                        .child(name)
                        .child(say(e.line.clone()).color(t.muted))
                };
                all.iter().map(line).collect()
            }
        };
        let last = rows.len().saturating_sub(1);
        let lines = rows.into_iter().enumerate().map(|(i, r)| {
            col()
                .align(Align::Stretch)
                .child(r.py(12.0))
                .maybe((i < last).then(|| ui::divider(t)))
        });
        let head = col()
            .align(Align::Stretch)
            .gap(2.0)
            .px(4.0)
            .child(say(self.ours("recentActivity")).weight(600.0).role(Role::Heading))
            .child(small(t, self.ours("signInsFailedAttempts")));
        let card = col()
            .align(Align::Stretch)
            .px(if self.narrow { 16.0 } else { 20.0 })
            .radius(16.0)
            .border(1.0, t.border)
            .children(lines);
        col().align(Align::Stretch).gap(8.0).child(head).child(card)
    }

    fn usage(&self, u: &AccountUsage) -> El<Msg> {
        let t = self.t;
        let stat = |s: &ngtr_chat::Stat| {
            col()
                .grow()
                .w_part(0.0)
                .align(Align::Stretch)
                .px(16.0)
                .py(14.0)
                .radius(12.0)
                .border(1.0, t.border)
                .fill(t.background)
                .child(small(t, s.label.clone()))
                .child(
                    text(s.value.clone())
                        .font_size(24.0)
                        .letter_spacing(style::tight(24.0))
                        .line_height(32.0 / 24.0)
                        .weight(600.0)
                        .even_figures()
                        .pt(4.0),
                )
                .child(small(t, s.hint.clone()).pt(2.0))
        };
        let across = if self.size.0 >= 1024.0 { 4 } else { 2 };
        let stats = u
            .stats
            .chunks(across)
            .map(|some| row().align(Align::Stretch).gap(12.0).children(some.iter().map(stat)));
        let stats = col().align(Align::Stretch).gap(12.0).children(stats);

        let bar = |part: f32, full: bool| {
            let fill = if full { style::rgb(0xef_44_44) } else { t.text };
            row()
                .w_full()
                .h(8.0)
                .radius(4.0)
                .clip()
                .fill(style::hover(t))
                .child(row().fixed().h(8.0).w_part(part).radius(4.0).fill(fill))
        };
        #[expect(clippy::cast_precision_loss, reason = "percent")]
        let meters = u.allowance.iter().map(|m| {
            let head = row()
                .gap(8.0)
                .justify(Justify::Between)
                .child(say(m.label.clone()).weight(500.0))
                .child(say(m.words.clone()).color(t.muted).even_figures());
            col()
                .grow()
                .align(Align::Stretch)
                .child(head)
                .child(row().pt(6.0).child(bar(m.used.min(100) as f32 / 100.0, m.used >= 100)))
                .child(small(t, m.frees.clone()).pt(4.0))
        });
        let allowance = (!u.allowance.is_empty()).then(|| {
            let meters = if self.narrow {
                col().align(Align::Stretch).gap(16.0).children(meters)
            } else {
                row().align(Align::Start).gap(16.0).children(meters)
            };
            col()
                .align(Align::Stretch)
                .pt(24.0)
                .child(say(self.ours("modelTime")).weight(500.0).role(Role::Heading))
                .child(
                    small(t, self.ours("repliesFromNeuralgtrS"))
                        .line_height(20.0 / 12.0)
                        .pt(4.0)
                        .pb(12.0),
                )
                .child(meters)
        });
        #[expect(clippy::cast_possible_truncation, reason = "percent")]
        let today = u.today.as_ref().and_then(serde_json::Number::as_f64).map(|part| {
            col()
                .align(Align::Stretch)
                .gap(6.0)
                .pt(20.0)
                .child(bar(part as f32 / 100.0, false))
                .child(small(t, self.ours("resetsAtMidnightUtc")))
        });
        col()
            .align(Align::Stretch)
            .child(say(self.ours("countsOnlyHowMany")).color(t.muted).pb(20.0))
            .child(stats)
            .maybe(allowance)
            .maybe(today)
            .child(say(self.ours("requestsPerDay")).weight(500.0).role(Role::Heading).pt(32.0).pb(12.0))
            .child(self.bars(u))
    }

    /// `Bars`: a day each, the oldest first.
    fn bars(&self, u: &AccountUsage) -> El<Msg> {
        let t = self.t;
        let most = u.days.iter().map(|d| d.requests).max().unwrap_or(0).max(1);
        #[expect(clippy::cast_precision_loss, clippy::cast_possible_truncation, reason = "the height of a bar")]
        let bar = |d: &ngtr_chat::UsageDay| {
            let part = (d.requests as f64 / most as f64) as f32;
            let (part, ink) = if d.requests == 0 { (0.01, 0.12) } else { (part.max(0.03), 0.8) };
            col()
                .grow()
                .h_full()
                .justify(Justify::End)
                .align(Align::Stretch)
                .tooltip(d.words.clone())
                .child(row().fixed().h(96.0 * part).radius(3.0).fill(t.text.with_alpha(ink)))
        };
        let edge = |d: Option<&ngtr_chat::UsageDay>| {
            let day = d.and_then(|d| d.day.get(5..)).unwrap_or_default().to_owned();
            text(day).font_size(11.0).line_height(16.5 / 11.0).color(t.muted)
        };
        col()
            .align(Align::Stretch)
            .role(Role::Figure)
            .label(self.ours("requestsPerDayLast"))
            .child(row().h(96.0).align(Align::Stretch).gap(3.0).children(u.days.iter().map(bar)))
            .child(
                row()
                    .justify(Justify::Between)
                    .pt(6.0)
                    .child(edge(u.days.first()))
                    .child(edge(u.days.last())),
            )
    }

    /// Settings, Your data: the account's own export.
    pub(crate) fn export_account(&self) -> El<Msg> {
        let button = self
            .press(self.ours("download"), go(Accounting::Export))
            .key("export-account")
            .disabled(self.accounts().exporting);
        self.line(self.ours("exportAccountData"), Some(self.ours("yourProfileDevicesUsage")), button)
    }

    /// Settings, Your data: deleting the account, with the password and its email typed out.
    pub(crate) fn delete_account(&self) -> Option<El<Msg>> {
        let known = self.accounts();
        let p = known.page.as_ref()?;
        let ready = known.named(p) && (!p.has_password || !known.typed(Blank::DeletePassword).is_empty());
        let password = p
            .has_password
            .then(|| self.password(Blank::DeletePassword, "delete-password", self.ours("password"), None));
        let asks = self.w.say("account.accountPage.typeToConfirm", &[("email", (&p.email).into())]);
        let form = self
            .short()
            .maybe(password)
            .child(self.entry(Blank::DeleteEmail, "delete-email", asks, known.typed(Blank::DeleteEmail), None))
            .maybe(self.said(Spot::Delete, "data"))
            .child(
                self.change_button(Spot::Delete, Kind::Danger, self.ours("deleteMyAccount"), Accounting::Delete, ready)
                    .key("delete-account"),
            );
        Some(self.tall(self.ours("deleteAccount"), Some(self.ours("deletesTheAccountIts")), form))
    }

    /// The question before every device is signed out.
    pub(crate) fn everywhere_question(&self) -> Option<El<Msg>> {
        self.accounts().everywhere.then(|| {
            self.question(
                self.ours("confirmSignOutEverywhere"),
                self.ours("signOutEverywhere"),
                go(Accounting::Everywhere),
                go(Accounting::AskEverywhere(false)),
            )
        })
    }
}

/// `Button`'s variants.
#[derive(Clone, Copy)]
enum Kind {
    Main,
    Plain,
    Danger,
}
