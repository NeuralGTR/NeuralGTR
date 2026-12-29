//! Keeping the computer awake. However many ask, one lock is held: the strongest that is wanted.

use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    /// The screen may still turn off.
    System,
    Screen,
}

/// Who wants the computer awake. The system lets it sleep again when this is dropped, or the app ends in any way.
pub struct Awake {
    wanted: HashMap<u64, Level>,
    last: u64,
    keeper: Sender<Option<Level>>,
}

impl Awake {
    /// `name`: the app's, as the system may show it.
    pub fn new(name: &'static str) -> Self {
        let (keeper, orders) = channel();
        // One thread of its own: Windows ties the lock to the thread that asked for it.
        thread::spawn(move || keep(&orders, |level| system::hold(name, level)));
        Self {
            wanted: HashMap::new(),
            last: 0,
            keeper,
        }
    }

    /// Until [`Awake::stop`] with the same id. A host counts its ids up, so one that isn't higher comes from a new host, and
    /// what the one before it wanted is over.
    pub fn start(&mut self, id: u64, level: Level) {
        if id <= self.last {
            self.wanted.clear();
        }
        self.last = id;
        self.wanted.insert(id, level);
        self.tell();
    }

    pub fn stop(&mut self, id: u64) {
        self.wanted.remove(&id);
        self.tell();
    }

    /// The host has gone.
    pub fn stop_all(&mut self) {
        self.wanted.clear();
        self.tell();
    }

    fn tell(&self) {
        let _ = self.keeper.send(self.wanted.values().max().copied());
    }
}

fn keep<L>(orders: &Receiver<Option<Level>>, hold: impl Fn(Level) -> Result<L, String>) {
    let mut held: Option<(Level, L)> = None;
    for want in orders {
        if want == held.as_ref().map(|(level, _)| *level) {
            continue;
        }
        drop(held.take());
        held = want.and_then(|level| match hold(level) {
            Ok(lock) => Some((level, lock)),
            Err(e) => {
                eprintln!("The computer may go to sleep: {e}");
                None
            }
        });
    }
}

#[cfg(target_os = "macos")]
mod system {
    use std::process::{Child, Command, Stdio};

    use super::Level;

    pub struct Lock(Child);

    pub fn hold(_name: &str, level: Level) -> Result<Lock, String> {
        let mut caffeinate = Command::new("/usr/bin/caffeinate");
        caffeinate.arg("-i");
        if level == Level::Screen {
            caffeinate.arg("-d");
        }
        // It ends with this app, however that ends.
        caffeinate.args(["-w", &std::process::id().to_string()]);
        caffeinate.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        caffeinate.spawn().map(Lock).map_err(|e| e.to_string())
    }

    impl Drop for Lock {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(windows)]
mod system {
    use keepawake::{Builder, KeepAwake};

    use super::Level;

    pub fn hold(name: &str, level: Level) -> Result<KeepAwake, String> {
        Builder::default()
            .idle(true)
            .display(level == Level::Screen)
            .reason(name)
            .app_name(name)
            .create()
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "linux")]
mod system {
    use std::collections::HashMap;

    use zbus::blocking::Connection;
    use zbus::zvariant::Value;

    use super::Level;
    use crate::bus;

    /// The desktop lets go when the connection that asked has closed.
    pub struct Lock(Connection);

    impl Drop for Lock {
        fn drop(&mut self) {
            let _ = self.0.clone().close();
        }
    }

    pub fn hold(name: &str, level: Level) -> Result<Lock, String> {
        let bus = bus::session().map_err(|e| e.to_string())?;
        ask(&bus, name, level).map_err(|e| e.to_string())?;
        Ok(Lock(bus))
    }

    /// GNOME's own way, then KDE's and the others', then the portal, which is what a Flatpak may reach.
    pub fn ask(bus: &Connection, name: &str, level: Level) -> zbus::Result<()> {
        const SUSPEND: u32 = 4;
        const IDLE: u32 = 8;
        let flags = match level {
            Level::System => SUSPEND,
            Level::Screen => SUSPEND | IDLE,
        };
        let gnome = "org.gnome.SessionManager";
        if bus
            .call_method(
                Some(gnome),
                "/org/gnome/SessionManager",
                Some(gnome),
                "Inhibit",
                &(name, 0u32, name, flags),
            )
            .is_ok()
        {
            return Ok(());
        }
        let (service, path, interface) = match level {
            Level::System => (
                "org.freedesktop.PowerManagement",
                "/org/freedesktop/PowerManagement/Inhibit",
                "org.freedesktop.PowerManagement.Inhibit",
            ),
            Level::Screen => (
                "org.freedesktop.ScreenSaver",
                "/org/freedesktop/ScreenSaver",
                "org.freedesktop.ScreenSaver",
            ),
        };
        if bus
            .call_method(Some(service), path, Some(interface), "Inhibit", &(name, name))
            .is_ok()
        {
            return Ok(());
        }
        bus.call_method(
            Some("org.freedesktop.portal.Desktop"),
            "/org/freedesktop/portal/desktop",
            Some("org.freedesktop.portal.Inhibit"),
            "Inhibit",
            &("", flags, HashMap::from([("reason", Value::from(name))])),
        )
        .map(drop)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    /// What was held and let go, in order, for these orders.
    fn held(orders: impl FnOnce(&mut Awake)) -> Vec<(Level, bool)> {
        struct Lock<'a>(Level, &'a RefCell<Vec<(Level, bool)>>);
        impl Drop for Lock<'_> {
            fn drop(&mut self) {
                self.1.borrow_mut().push((self.0, false));
            }
        }
        let (keeper, received) = channel();
        let mut awake = Awake {
            wanted: HashMap::new(),
            last: 0,
            keeper,
        };
        orders(&mut awake);
        drop(awake);
        let log: RefCell<Vec<(Level, bool)>> = RefCell::default();
        keep(&received, |level| {
            log.borrow_mut().push((level, true));
            Ok(Lock(level, &log))
        });
        log.into_inner()
    }

    use Level::{Screen, System};

    #[test]
    fn one_lock_for_all_who_ask() {
        let log = held(|a| {
            a.start(1, System);
            a.start(2, System);
            a.stop(1);
            a.stop(2);
        });
        assert_eq!(log, [(System, true), (System, false)]);
    }

    #[test]
    fn the_strongest_wish_counts() {
        let log = held(|a| {
            a.start(1, System);
            a.start(2, Screen);
            a.stop(2);
        });
        assert_eq!(
            log,
            [
                (System, true),
                (System, false),
                (Screen, true),
                (Screen, false),
                (System, true),
                (System, false)
            ]
        );
    }

    #[test]
    fn a_host_that_ended_keeps_nothing_awake() {
        // The new host never stops what the old one started.
        let log = held(|a| {
            a.start(1, System);
            a.start(2, Screen);
            a.start(1, System);
            a.stop(1);
            a.start(2, System);
            a.stop_all();
        });
        assert_eq!(log.last(), Some(&(System, false)));
        assert_eq!(log.iter().filter(|l| l.0 == Screen).count(), 2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_knows_of_it() {
        let ours = format!("caffeinate asserting on behalf of Process ID {}", std::process::id());
        let there = |what: &str| {
            let said = std::process::Command::new("/usr/bin/pmset")
                .args(["-g", "assertions"])
                .output()
                .unwrap();
            let said = String::from_utf8_lossy(&said.stdout).into_owned();
            said.lines().any(|l| l.contains(what)) && said.contains(&ours)
        };
        let until = |what: &str, want: bool| {
            for _ in 0..100 {
                if there(what) == want {
                    return true;
                }
                thread::sleep(std::time::Duration::from_millis(50));
            }
            false
        };
        let lock = system::hold("Test", Screen).unwrap();
        assert!(until("PreventUserIdleDisplaySleep", true));
        assert!(until("PreventUserIdleSystemSleep", true));
        drop(lock);
        assert!(until("PreventUserIdleDisplaySleep", false));
    }

    #[cfg(windows)]
    #[test]
    fn windows_takes_and_ends_it() {
        for level in [System, Screen] {
            drop(system::hold("Test", level).unwrap());
        }
    }

    #[cfg(target_os = "linux")]
    mod linux {
        use std::sync::mpsc::{Sender, channel};
        use std::time::Duration;

        use zbus::interface;
        use zbus::zvariant::OwnedObjectPath;

        use super::super::{Level, system};
        use crate::test_bus::TestBus;

        struct Gnome(Sender<(String, u32)>);
        #[interface(name = "org.gnome.SessionManager")]
        impl Gnome {
            fn inhibit(&self, app: &str, _window: u32, _reason: &str, flags: u32) -> u32 {
                self.0.send((app.to_owned(), flags)).unwrap();
                7
            }
        }

        struct Portal(Sender<(String, u32)>);
        #[interface(name = "org.freedesktop.portal.Inhibit")]
        impl Portal {
            fn inhibit(
                &self,
                window: &str,
                flags: u32,
                _options: std::collections::HashMap<String, zbus::zvariant::OwnedValue>,
            ) -> OwnedObjectPath {
                self.0.send((window.to_owned(), flags)).unwrap();
                OwnedObjectPath::try_from("/org/freedesktop/portal/desktop/request/1").unwrap()
            }
        }

        #[test]
        fn gnome_is_asked() {
            let bus = TestBus::start();
            let (said, heard) = channel();
            let desktop = bus
                .connect()
                .name("org.gnome.SessionManager")
                .unwrap()
                .serve_at("/org/gnome/SessionManager", Gnome(said))
                .unwrap()
                .build()
                .unwrap();
            let app = bus.connect().build().unwrap();
            system::ask(&app, "Test", Level::System).unwrap();
            system::ask(&app, "Test", Level::Screen).unwrap();
            let wait = Duration::from_secs(5);
            assert_eq!(heard.recv_timeout(wait).unwrap(), ("Test".to_owned(), 4));
            assert_eq!(heard.recv_timeout(wait).unwrap(), ("Test".to_owned(), 12));
            drop(desktop);
        }

        #[test]
        fn the_portal_is_asked_when_nothing_else_answers() {
            let bus = TestBus::start();
            let app = bus.connect().build().unwrap();
            assert!(system::ask(&app, "Test", Level::System).is_err());
            let (said, heard) = channel();
            let desktop = bus
                .connect()
                .name("org.freedesktop.portal.Desktop")
                .unwrap()
                .serve_at("/org/freedesktop/portal/desktop", Portal(said))
                .unwrap()
                .build()
                .unwrap();
            system::ask(&app, "Test", Level::System).unwrap();
            assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), (String::new(), 4));
            drop(desktop);
        }
    }
}
