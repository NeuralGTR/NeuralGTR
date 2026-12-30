//! Settings, About (`web/src/components/chat/about-settings.tsx`): which version this is, its updates, where the account is
//! signed in, and the links. The program around the window has the updates (`ngtr-native`): it tells them on [`UPDATES`] as
//! the Electron app does (`UpdateView` in `web/src/lib/desktop/update-status.ts`), and is asked for a check or a restart.

use everglass::prelude::*;
use ngtr_chat::Device;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::chats::Asked;
use crate::chats_settings_view::Page;
use crate::chats_view::say;
use crate::desk::{Msg, Out, Tag};
use crate::style::{self, Pic, hover, pic};

/// The notice that says how the updates are, and the calls the program answers instead of the host.
pub const UPDATES: &str = "chat:updates";
pub const CHECK: &str = "updates:check";
pub const RESTART: &str = "updates:restart";

const SITE: &str = "https://neuralgtr.com";
const SOURCE: &str = "https://github.com/NeuralGTR/NeuralGTR";
/// Of the account's devices, before "and more".
const DEVICES: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateStatus {
    Off,
    Idle,
    Checking,
    Downloading,
    Ready,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    /// The version running.
    pub version: String,
    pub status: UpdateStatus,
    pub error: Option<String>,
    /// When the update server last answered.
    pub checked_at: Option<i64>,
    /// A newer version, and the page of one this copy can't install itself.
    pub newer: Option<Newer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Newer {
    pub version: String,
    pub url: Option<String>,
    /// What brings it, where that isn't the app or the user.
    #[serde(default)]
    pub brought: Option<Brought>,
}

/// What brings a new version to a copy that a store or a Linux repository updates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Brought {
    Store,
    Repository,
}

#[derive(Default)]
pub(crate) struct AboutApp {
    pub update: Option<Update>,
    pub devices: Vec<Device>,
}

impl AboutApp {
    pub fn told(&mut self, data: Value) {
        self.update = serde_json::from_value(data).ok();
    }
}

/// Asks the program around the window.
pub(crate) fn program(call: &'static str, out: &dyn Fn(Out)) {
    out(Out::Call(Tag::Chat(Asked::Done), call, None));
}

fn set(call: &'static str) -> Msg {
    Msg::Chat(crate::chats::Act::Setting(crate::chats_settings::Setting::Program(call)))
}

fn open(section: crate::chats_settings::Section) -> Msg {
    Msg::Chat(crate::chats::Act::Setting(crate::chats_settings::Setting::Open(Some(section))))
}

/// As the catalogs' choices name the systems.
fn platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

impl Page<'_> {
    pub(crate) fn about(&self) -> Vec<El<Msg>> {
        let (t, w) = (self.t, self.w);
        let known = &self.c.about;
        let version = match &known.update {
            Some(u) => w.say(
                "settings.about.desktopVersion",
                &[("version", (&u.version).into()), ("platform", platform().into())],
            ),
            None => w.say("settings.about.desktop", &[("platform", platform().into())]),
        };
        let mark = row()
            .fixed()
            .center()
            .size(56.0, 56.0)
            .radius(16.0)
            .fill(t.surface)
            .child(style::logo(30.0));
        let head = row().gap(16.0).child(mark).child(
            col()
                .grow()
                .align(Align::Stretch)
                .child(
                    text(self.word("settings.about.name"))
                        .font_size(18.0)
                        .letter_spacing(style::tight(18.0))
                        .line_height(28.0 / 18.0)
                        .weight(600.0),
                )
                .child(say(version).color(t.muted)),
        );
        let update = match &known.update {
            Some(u) => self.update(u),
            None => say(self.word("settings.about.olderApp")).color(t.muted),
        };
        let update = col()
            .align(Align::Stretch)
            .pt(24.0)
            .child(ui::divider(t))
            .child(col().align(Align::Stretch).py(20.0).child(update));
        let devices = (self.signed_in() && !known.devices.is_empty()).then(|| self.devices(&known.devices));

        let links = [
            ("changelog", format!("{SITE}/changelog")),
            ("sourceCode", SOURCE.to_owned()),
            ("contributors", format!("{SITE}/contributors")),
            ("privacyPolicy", format!("{SITE}/privacy-policy")),
            ("terms", format!("{SITE}/terms")),
        ];
        let links = links.map(|(id, url)| {
            row()
                .key(format!("about-{id}"))
                .fixed()
                .gap(4.0)
                .min_h(if self.narrow { 44.0 } else { 36.0 })
                .role(Role::Link)
                .label(self.word(&format!("settings.about.{id}")))
                .color(t.muted)
                .hover_color(t.text)
                .on_press(Msg::Link(url))
                .child(say(self.word(&format!("settings.about.{id}"))))
                .child(pic(Pic::Away, 13.0))
                // 20 between two on a line, 4 between the lines.
                .child(row().fixed().w(12.0))
        });
        let links = row()
            .wrap()
            .gap(4.0)
            .role(Role::Navigation)
            .label(self.word("settings.about.links"))
            .children(links);
        let license = text(self.word("settings.about.license"))
            .font_size(12.0)
            .line_height(20.0 / 12.0)
            .color(t.muted);
        let last = col()
            .align(Align::Stretch)
            .child(ui::divider(t))
            .child(links.pt(16.0))
            .child(license.pt(8.0));
        vec![col().align(Align::Stretch).child(head).child(update).maybe(devices).child(last)]
    }

    /// What is happening, in a line and a sentence, and the one thing to do about it.
    fn update(&self, u: &Update) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let next = u.newer.as_ref().map(|n| n.version.as_str()).unwrap_or_default();
        let by_hand = u.newer.as_ref().and_then(|n| n.url.clone());
        let title = |id: &str| w.say(&format!("settings.about.titles.{id}"), &[("version", next.into())]);
        let versioned = |id, with_version| title(if next.is_empty() { id } else { with_version });
        let detail = |id: &str| self.word(&format!("settings.about.details.{id}"));
        let brought = u.newer.as_ref().and_then(|n| n.brought);
        let check = || Some(("settings.about.checkNow", false, set(CHECK)));
        let (icon, title, detail, button) = match (u.status, by_hand) {
            (UpdateStatus::Off, _) => (Pic::Alert, title("off"), detail("off"), None),
            (UpdateStatus::Checking, _) => (Pic::Refresh, title("checking"), detail("checking"), None),
            (UpdateStatus::Downloading, _) => (
                Pic::Refresh,
                versioned("downloading", "downloadingVersion"),
                detail("downloading"),
                None,
            ),
            (UpdateStatus::Ready, _) => {
                let restart = Some(("settings.about.restart", true, set(RESTART)));
                (Pic::Up, versioned("ready", "readyVersion"), detail("ready"), restart)
            }
            (UpdateStatus::Error, _) => (Pic::Alert, title("failed"), u.error.clone().unwrap_or_default(), check()),
            (UpdateStatus::Idle, Some(url)) => {
                let get = Some(("settings.about.download", true, Msg::Link(url)));
                (Pic::Download, title("available"), detail("download"), get)
            }
            (UpdateStatus::Idle, None) if let Some(by) = brought => {
                let words = match by {
                    Brought::Store => "desktop.updates.storeDetail",
                    Brought::Repository => "desktop.updates.repositoryDetail",
                };
                (Pic::Download, title("available"), self.word(words), check())
            }
            (UpdateStatus::Idle, None) => match u.checked_at {
                None => (Pic::Check, title("upToDate"), detail("notChecked"), check()),
                Some(at) => {
                    let when = self.ago(at);
                    let words = w.say("settings.about.details.upToDate", &[("when", (&when).into())]);
                    (Pic::Check, title("upToDate"), words, check())
                }
            },
        };
        let ink = if u.status == UpdateStatus::Error { t.danger } else { t.text };
        let busy = matches!(u.status, UpdateStatus::Checking | UpdateStatus::Downloading);
        let icon = pic(icon, 16.0).color(ink);
        let icon = if busy { icon.pulse(1.6, 0.0) } else { icon };
        let words = col()
            .grow()
            .align(Align::Stretch)
            .gap(2.0)
            .child(say(title).weight(500.0))
            .child(text(detail).font_size(13.0).line_height(20.0 / 13.0).color(t.muted));
        let line = row()
            .align(Align::Start)
            .gap(10.0)
            .role(Role::Status)
            .child(row().fixed().pt(2.0).child(icon))
            .child(words);
        let button = button.map(|(key, main, press)| {
            let button = if main {
                style::main_button(t, self.word(key), press)
            } else {
                self.press(self.word(key), press)
            };
            button.key("update").min_h(if self.narrow { 44.0 } else { 38.0 })
        });
        if self.narrow {
            col().align(Align::Stretch).gap(16.0).child(line).maybe(button)
        } else {
            row().gap(32.0).child(line.grow()).maybe(button)
        }
    }

    fn devices(&self, all: &[Device]) -> El<Msg> {
        let (t, w) = (self.t, self.w);
        let count = |key: &str, n: usize| w.say(key, &[("count", n.into())]);
        let tiny = |words: String| text(words).font_size(13.0).line_height(20.0 / 13.0).color(t.muted);
        let manage = row()
            .key("manage-devices")
            .fixed()
            .min_h(if self.narrow { 44.0 } else { 36.0 })
            .px(8.0)
            .radius(8.0)
            .hover_fill(hover(t))
            .role(Role::Button)
            .on_press(open(crate::chats_settings::Section::Devices))
            .color(t.muted)
            .hover_color(t.text)
            .child(say(self.word("settings.about.manageDevices")));
        let head = row()
            .gap(16.0)
            .justify(Justify::Between)
            .child(
                say(count("settings.about.devices", all.len()))
                    .weight(500.0)
                    .role(Role::Heading)
                    .grow(),
            )
            .child(manage);
        let rows = all.iter().take(DEVICES).map(|d| {
            let name = if d.admin {
                format!("{} · {}", d.name, self.word("settings.about.adminConsole"))
            } else {
                d.name.clone()
            };
            let when = if d.current {
                self.word("settings.about.thisDevice")
            } else {
                w.say("settings.about.lastUsed", &[("ago", (&d.used).into())])
            };
            row()
                .gap(16.0)
                .py(6.0)
                .justify(Justify::Between)
                .role(Role::ListItem)
                .child(say(name).truncate().grow())
                .child(tiny(when).fixed())
        });
        let more = (all.len() > DEVICES).then(|| tiny(count("settings.about.moreDevices", all.len() - DEVICES)).pt(4.0));
        let list = col().align(Align::Stretch).pt(8.0).role(Role::List).children(rows);
        let inside = col().align(Align::Stretch).py(20.0).child(head).child(list).maybe(more);
        col().align(Align::Stretch).child(ui::divider(t)).child(inside)
    }
}
