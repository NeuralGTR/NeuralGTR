//! Screen control's setup on macOS and its settings (docs/product/code.md#screen-control): `screen-setup-dialog.tsx` with
//! the states of `screen-setup-machine.ts`, and `screen-control-settings.tsx`. The host knows what macOS allows, opens
//! System Settings and keeps what is set. It opens the dialog (`screen:setup`) when a tool finds a permission missing.

use everglass::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Desk, Msg, Out, Tag};
use crate::knowledge_settings::small;
use crate::project_dialog::{Frame, trouble};
use crate::projects_view::filled;
use crate::style::{self, Pic, hover, pic};
use crate::words::Words;

/// How long until macOS is asked again what it allows, while the dialog is open.
const AGAIN: f64 = 1.5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Permission {
    Granted,
    Missing,
    /// Allowed, once the app has started again.
    Restart,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Permissions {
    /// Only macOS asks for these.
    needed: bool,
    accessibility: Permission,
    screen_recording: Permission,
}

impl Permissions {
    fn all(self) -> bool {
        self.accessibility == Permission::Granted && self.screen_recording == Permission::Granted
    }
}

/// A page of System Settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Place {
    Accessibility,
    ScreenRecording,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Access {
    Unset,
    Allowed,
    Denied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    ask: bool,
    access: Access,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Do {
    Show,
    Close,
    /// Time to look again, for this opening of the dialog.
    Again(u32),
    Go(Place),
    Restart,
    Set(Settings),
}

/// What the host was asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asked {
    /// Whether it is installed here.
    Status,
    Settings,
    /// With what was set before.
    Saved(Settings),
    Permissions,
    /// The same, for this opening of the dialog.
    Checked(u32),
    Opened,
    Restarted,
}

#[derive(Default)]
enum Dialog {
    #[default]
    Closed,
    Open {
        /// Screen Recording was opened: a restart is offered even before macOS says it needs one.
        recording: bool,
        error: Option<String>,
    },
    Restarting,
}

#[derive(Default)]
pub(crate) struct Screen {
    installed: bool,
    settings: Option<Settings>,
    unsaved: bool,
    permissions: Option<Permissions>,
    dialog: Dialog,
    openings: u32,
}

impl Screen {
    /// Settings, Tools was opened.
    pub fn load(out: &dyn Fn(Out)) {
        out(Out::Call(Tag::Screen(Asked::Status), "screen:status", None));
    }

    fn open(&self) -> bool {
        matches!(self.dialog, Dialog::Open { .. })
    }

    fn done(&self) -> bool {
        self.permissions.is_some_and(Permissions::all)
    }

    fn failed(&mut self, why: String) {
        if matches!(self.dialog, Dialog::Closed) {
            return;
        }
        let recording = matches!(self.dialog, Dialog::Open { recording: true, .. });
        self.dialog = Dialog::Open {
            recording,
            error: Some(why),
        };
    }
}

impl Desk {
    /// The host found a permission missing.
    pub(crate) fn screen_told(&mut self, permissions: Value) {
        self.chats.screen.permissions = serde_json::from_value(permissions).ok();
        self.screen(Do::Show);
    }

    fn check_screen(&self) {
        let of = Asked::Checked(self.chats.screen.openings);
        self.out(Out::Call(Tag::Screen(of), "screen:permissions", None));
    }

    pub(crate) fn screen(&mut self, what: Do) {
        let mine = &mut self.chats.screen;
        match what {
            Do::Show if matches!(mine.dialog, Dialog::Closed) => {
                mine.dialog = Dialog::Open {
                    recording: false,
                    error: None,
                };
                mine.openings += 1;
                self.check_screen();
            }
            Do::Close if mine.open() => mine.dialog = Dialog::Closed,
            Do::Again(of) if of == mine.openings && mine.open() => self.check_screen(),
            Do::Go(place) => {
                let Dialog::Open { recording, .. } = &mut mine.dialog else { return };
                *recording |= place == Place::ScreenRecording;
                self.out(Out::Call(
                    Tag::Screen(Asked::Opened),
                    "screen:open-settings",
                    Some(json!({ "pane": place })),
                ));
            }
            Do::Restart if mine.open() => {
                mine.dialog = Dialog::Restarting;
                self.out(Out::Call(Tag::Screen(Asked::Restarted), "screen:restart", None));
            }
            Do::Set(settings) => {
                mine.unsaved = false;
                if let Some(was) = mine.settings.replace(settings) {
                    self.out(Out::Call(
                        Tag::Screen(Asked::Saved(was)),
                        "screen:set-settings",
                        Some(json!(settings)),
                    ));
                }
            }
            _ => {}
        }
    }

    pub(crate) fn screen_replied(&mut self, asked: Asked, reply: Result<Value, String>, cx: &mut Cx<Msg>) {
        let unread = self.words.t("chat.screenSetupDialog.readFailed");
        let mine = &mut self.chats.screen;
        match (asked, reply) {
            (Asked::Status, reply) => {
                mine.installed = reply.is_ok_and(|v| v["installed"] == true);
                if mine.installed {
                    self.out(Out::Call(Tag::Screen(Asked::Settings), "screen:settings", None));
                    self.out(Out::Call(Tag::Screen(Asked::Permissions), "screen:permissions", None));
                }
            }
            (Asked::Settings, reply) => mine.settings = reply.ok().and_then(|v| serde_json::from_value(v).ok()),
            (Asked::Saved(_), Ok(saved)) => {
                if let Ok(saved) = serde_json::from_value(saved) {
                    mine.settings = Some(saved);
                }
            }
            (Asked::Saved(was), Err(_)) => (mine.settings, mine.unsaved) = (Some(was), true),
            (Asked::Permissions, Ok(v)) => mine.permissions = serde_json::from_value(v).ok(),
            (Asked::Checked(of), reply) if of == mine.openings && mine.open() => {
                match reply.and_then(|v| serde_json::from_value(v).map_err(|_| unread)) {
                    Ok(now) => {
                        mine.permissions = Some(now);
                        if let Dialog::Open { error, .. } = &mut mine.dialog {
                            *error = None;
                        }
                    }
                    Err(why) => mine.failed(why),
                }
                if !mine.done() {
                    cx.after(AGAIN, Msg::Screen(Do::Again(of)));
                }
            }
            (Asked::Opened | Asked::Restarted, Err(why)) => {
                mine.failed(why);
                // The looking ended with the restart that didn't come.
                if asked == Asked::Restarted {
                    mine.openings += 1;
                    self.check_screen();
                }
            }
            _ => {}
        }
    }

    pub(crate) fn screen_dialog(&self, env: &Env) -> Option<El<Msg>> {
        let mine = &self.chats.screen;
        let (t, w) = (&env.theme, &*self.words);
        let word = |key: &str| w.t(&format!("chat.screenSetupDialog.{key}"));
        let soft = |words: String| say(words).color(t.muted);
        let frame = |title: String, close: Msg| Frame {
            key: "screen-setup",
            title,
            wide: 544.0,
            close,
            size: (env.size.width, env.size.height),
            t,
            w,
        };
        let inside = col().align(Align::Stretch).gap(16.0).px(24.0).pt(8.0).pb(24.0);
        let (recording, error) = match &mine.dialog {
            Dialog::Closed => return None,
            Dialog::Restarting => {
                let words = soft(word("neuralgtrWillOpenAgain")).role(Role::Status);
                return Some(frame(word("restartingNeuralgtr"), Msg::Screen(Do::Close)).around(inside.child(words), None));
            }
            Dialog::Open { recording, error } => (*recording, error),
        };
        let done = mine.done();
        let now = mine.permissions;
        let steps = [
            ("accessibility", Place::Accessibility, now.map(|p| p.accessibility)),
            ("screenRecording", Place::ScreenRecording, now.map(|p| p.screen_recording)),
        ];
        let steps = steps.into_iter().enumerate();
        let steps = steps.map(|(i, (name, place, is))| step(t, w, i + 1, name, place, is));
        let restart = now.is_some_and(|p| match p.screen_recording {
            Permission::Restart => true,
            Permission::Missing => recording,
            Permission::Granted => false,
        });
        let phone = env.size.width < 640.0;
        let restart = restart.then(|| {
            let words = say(word("macosTurnsOnScreen").replace("<b>", "").replace("</b>", ""));
            let button = filled(t, word("restartNeuralgtr"), Msg::Screen(Do::Restart))
                .key("restart-app")
                .min_h(36.0)
                .px(16.0);
            let note = if phone {
                col().align(Align::Stretch).child(words)
            } else {
                row().child(words.grow().min_w(0.0))
            };
            note.gap(12.0)
                .p(16.0)
                .radius(12.0)
                .border(1.0, t.border)
                .fill(hover(t))
                .child(button)
        });
        let close = Msg::Screen(Do::Close);
        let last = if done {
            filled(t, word("done"), close.clone()).min_h(36.0).px(16.0)
        } else {
            style::button(t, word("notNow"), close.clone())
        };
        let (title, about) = if done {
            ("screenControlIsReady", "neuralgtrCanNowSee")
        } else {
            ("setUpScreenControl", "toSeeYourScreen")
        };
        let inside = inside
            .child(soft(word(about)))
            .child(col().align(Align::Stretch).gap(8.0).role(Role::List).children(steps))
            .maybe(restart)
            .maybe(error.as_ref().map(|e| trouble(t, e)))
            .child(row().justify(Justify::End).child(last.key("screen-setup-close")));
        Some(frame(word(title), close).around(inside, None))
    }
}

fn step(t: &Theme, w: &Words, n: usize, name: &str, place: Place, is: Option<Permission>) -> El<Msg> {
    let word = |key: &str| w.t(&format!("chat.screenSetupDialog.{key}"));
    let done = is == Some(Permission::Granted);
    let mark = row().fixed().center().size(32.0, 32.0).radius(16.0);
    let mark = if done {
        mark.fill(hover(t)).child(pic(Pic::Check, 16.0))
    } else {
        mark.border(1.0, t.border).child(say(n.to_string()).weight(600.0).color(t.muted))
    };
    let about = match is {
        Some(Permission::Granted) => word("allowed"),
        Some(Permission::Restart) => word("allowedAppliesAfterA"),
        _ => {
            let why = word(&format!("steps.{name}Why"));
            w.say("chat.screenSetupDialog.inSystemSettingsSwitch", &[("why", (&why).into())])
        }
    };
    let words = col()
        .grow()
        .min_w(0.0)
        .align(Align::Stretch)
        .child(say(word(&format!("steps.{name}"))).weight(500.0))
        .child(small(t, about));
    let button = (!done && is != Some(Permission::Restart)).then(|| {
        style::button(t, word("openSettings"), Msg::Screen(Do::Go(place)))
            .key(format!("allow-{name}"))
            .fixed()
            .disabled(is.is_none())
    });
    row()
        .key(format!("step-{name}"))
        .role(Role::ListItem)
        .gap(12.0)
        .p(16.0)
        .radius(12.0)
        .border(1.0, t.border)
        .child(mark)
        .child(words)
        .maybe(button)
}

impl Page<'_> {
    /// Under **Computer access** while it is on, where screen control is installed.
    pub(crate) fn screen_control(&self) -> Vec<El<Msg>> {
        let mine = &self.c.screen;
        let Some(now) = mine.settings.filter(|_| mine.installed) else {
            return Vec::new();
        };
        let word = |key: &str| self.word(&format!("settings.screenControl.{key}"));
        let on = now.access != Access::Denied;
        let needs = mine.permissions.filter(|p| p.needed);
        let mac = needs.map_or(String::new(), |p| word(if p.all() { "macAllowed" } else { "macNeedsPermission" }));
        let hint = match (on, mine.unsaved) {
            (true, _) => self.w.say("settings.screenControl.whenYouAskThe", &[("value", (&mac).into())]),
            (false, true) => word("couldntSave"),
            (false, false) => word("offYouSaidNo"),
        };
        let set_up = (on && needs.is_some_and(|p| !p.all())).then(|| self.press(word("setUp"), Msg::Screen(Do::Show)).key("screen-set-up"));
        // Turning it on here is the user's yes, as Allow in the first question is.
        let access = if on { Access::Denied } else { Access::Allowed };
        let name = word("screenControl");
        let switch = self
            .switch(on, name.clone(), Msg::Screen(Do::Set(Settings { access, ..now })))
            .key("screen-control");
        let mut rows = vec![self.line(name, Some(hint), row().gap(12.0).maybe(set_up).child(switch))];
        if on {
            let name = word("askBeforeUsingEach");
            let ask = Settings { ask: !now.ask, ..now };
            let switch = self.switch(now.ask, name.clone(), Msg::Screen(Do::Set(ask))).key("screen-ask");
            let hint = word(if mine.unsaved { "couldntSave" } else { "offAskingTheModel" });
            rows.push(self.line(name, Some(hint), switch));
        }
        rows
    }
}
