//! Whether the app goes on without its window, as `desktop/src/lifecycle.ts` decides it for the Electron app: closing the window
//! leaves running turns, automations and Local Anywhere going, with the app in the tray, and the app ends with the last of them.
//! On macOS an app stays open without a window anyway. Quitting stops what runs.

use std::sync::LazyLock;

use everglass::Image;
use everglass::prelude::*;
use serde::Deserialize;

use crate::desk::Msg;
use crate::words::Words;

/// What the host does by itself, from its `app:work`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub(crate) struct Work {
    running: u32,
    automations: u32,
    /// Another browser may use this computer's models.
    sharing: bool,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Life {
    work: Work,
    /// The app hid its window.
    away: bool,
    /// macOS, where an app stays open without one.
    mac: bool,
    /// The user can bring the window back without the app being told, since it is only made small.
    unsure: bool,
}

/// Whether the app asks for X11 on a Wayland desktop: web pages in a window need it. The program without pages doesn't.
pub(crate) const PREFERS_X11: bool = cfg!(feature = "pages");

/// Whether the app's windows are Wayland's own, which they are where there is no XWayland.
pub(crate) fn on_wayland() -> bool {
    windows_on_wayland(PREFERS_X11)
}

/// Whether this is a Wayland desktop without X11, where no program has the system's web view in its window.
pub fn without_x11() -> bool {
    windows_on_wayland(true)
}

fn windows_on_wayland(prefers_x11: bool) -> bool {
    let set = |name| std::env::var_os(name).is_some_and(|v| !v.is_empty());
    cfg!(target_os = "linux") && wayland(set("WAYLAND_DISPLAY") || set("WAYLAND_SOCKET"), set("DISPLAY"), prefers_x11)
}

fn wayland(there: bool, x11: bool, prefers_x11: bool) -> bool {
    there && !(x11 && prefers_x11)
}

impl Life {
    pub fn new() -> Life {
        Life {
            work: Work::default(),
            away: false,
            mac: cfg!(target_os = "macos"),
            unsure: on_wayland(),
        }
    }

    fn idle(&self) -> bool {
        !self.mac && self.work == Work::default()
    }

    /// Whether the app ends when its window is closed now.
    pub fn ends_with_window(&self) -> bool {
        self.idle()
    }

    pub fn away(&self) -> bool {
        self.away
    }

    pub fn window(&mut self, shown: bool) {
        self.away = !shown;
    }

    /// Whether that was the last thing the app went on for.
    #[must_use]
    pub fn works(&mut self, work: Work) -> bool {
        let before = std::mem::replace(&mut self.work, work);
        self.away && !self.unsure && before != work && self.idle()
    }

    /// The number on the Dock's icon: the turns that run.
    pub fn badge(&self) -> Option<String> {
        (self.work.running > 0).then(|| self.work.running.to_string())
    }

    /// Why there is an icon in the tray; none without a reason.
    fn label(&self, w: &Words) -> Option<String> {
        let count = |key: &str, n: u32| Some(w.say(key, &[("count", (n as usize).into())]));
        match self.work {
            Work { running: 1.., .. } => count("desktop.app.turnsRunning", self.work.running),
            Work { automations: 1.., .. } if self.away => count("desktop.app.automationsOn", self.work.automations),
            Work { sharing: true, .. } if self.away => Some(w.t("desktop.app.sharingOn")),
            _ => None,
        }
    }

    pub fn tray(&self, w: &Words) -> Option<Tray<Msg>> {
        // A shape that macOS colors as its menu bar needs it; the app's icon elsewhere.
        static ICON: LazyLock<Option<Image>> = LazyLock::new(|| {
            let file: &[u8] = if cfg!(target_os = "macos") {
                include_bytes!("../../../../desktop/assets/trayTemplate@2x.png")
            } else {
                include_bytes!("../../../../desktop/assets/icon.png")
            };
            Image::decode(file).ok()
        });
        let label = self.label(w)?;
        let quit = if self.work.running > 0 {
            "desktop.app.quitStopping"
        } else {
            "desktop.app.quit"
        };
        let menu = Menu::new("NeuralGTR")
            .item(Item::new(label.clone(), Msg::Quiet).enabled(false))
            .line()
            .item(Item::new(w.t("desktop.app.open"), Msg::Come))
            .item(Item::new(w.t(quit), Msg::Leave));
        let tip = w.say("desktop.app.trayTooltip", &[("label", (&label).into())]);
        Some(Tray::new(ICON.clone()?, tip, menu).shape())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTHING: Work = Work {
        running: 0,
        automations: 0,
        sharing: false,
    };
    const TURN: Work = Work { running: 1, ..NOTHING };
    const AUTOMATIONS: Work = Work { automations: 2, ..NOTHING };
    const SHARING: Work = Work { sharing: true, ..NOTHING };

    fn life(mac: bool, unsure: bool) -> Life {
        Life {
            work: NOTHING,
            away: false,
            mac,
            unsure,
        }
    }

    /// Told of each in turn with the window closed after the first: whether the app ends at closing, and after which.
    fn closed(mut l: Life, work: &[Work]) -> (bool, Option<usize>) {
        assert!(!l.works(work[0]), "it has its window");
        if l.ends_with_window() {
            return (true, None);
        }
        l.window(false);
        (false, work[1..].iter().position(|w| l.works(*w)))
    }

    #[test]
    fn windows_are_waylands_own_only_without_xwayland() {
        assert!(!wayland(true, true, true), "through XWayland");
        assert!(wayland(true, false, true), "there is none");
        assert!(wayland(true, true, false), "the program without pages");
        assert!(!wayland(false, true, true) && !wayland(false, true, false), "a desktop with X11");
    }

    #[test]
    fn the_app_goes_on_for_what_runs() {
        let l = life(false, false);
        assert_eq!(closed(l, &[NOTHING]), (true, None));
        assert_eq!(closed(l, &[TURN, TURN, NOTHING]), (false, Some(1)));
        assert_eq!(closed(l, &[TURN, AUTOMATIONS, SHARING]), (false, None));
        assert_eq!(closed(l, &[SHARING, NOTHING]), (false, Some(0)));
    }

    #[test]
    fn it_never_ends_by_itself_where_that_may_be_seen() {
        assert_eq!(closed(life(true, false), &[NOTHING, TURN, NOTHING]), (false, None));
        assert_eq!(closed(life(false, true), &[TURN, NOTHING]), (false, None));
        let mut back = life(false, false);
        assert!(!back.works(TURN));
        back.window(false);
        back.window(true);
        assert!(!back.works(NOTHING));
    }

    #[test]
    fn the_tray_says_why_in_every_language() {
        let mut l = life(false, false);
        let en = Words::new("en");
        assert!(l.tray(&en).is_none());
        let _ = l.works(AUTOMATIONS);
        assert!(l.tray(&en).is_none(), "the window is there");
        l.window(false);
        assert_eq!(l.tray(&en).unwrap().tooltip, "NeuralGTR: 2 automations on");
        let _ = l.works(TURN);
        l.window(true);
        assert_eq!(l.tray(&en).unwrap().tooltip, "NeuralGTR: 1 Code turn running");
        for tag in Words::locales() {
            let tray = l.tray(&Words::new(tag)).unwrap();
            let labels = tray
                .menu
                .items
                .iter()
                .filter_map(|i| if let Item::Choice { label, .. } = i { Some(label) } else { None });
            for said in labels.chain([&tray.tooltip]) {
                assert!(!said.contains("desktop.") && !said.contains('{'), "{tag}: {said}");
            }
        }
        assert_eq!((l.badge().as_deref(), life(true, false).badge()), (Some("1"), None));
    }
}
