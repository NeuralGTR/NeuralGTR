//! What the host asks of the computer and no window is needed for: keeping it awake, opening and showing files, the
//! clipboard's text, a sound, the system's proxy, and starting the app with the computer (docs/product/desktop-core.md#what-the-system-does-for-it).
//!
//! The system's own programs are started by their full path where they have one, never looked up in `PATH`.

#[cfg(any(windows, target_os = "macos"))]
mod ask;
mod awake;
mod clipboard;
mod files;
#[cfg(target_os = "linux")]
mod locked;
mod login;
#[cfg(target_os = "linux")]
mod menu;
mod proxy;
mod saving;
mod tell;

pub use awake::{Awake, Level};
pub use clipboard::copied;
pub use files::{beep, open, reveal};
#[cfg(target_os = "linux")]
pub use locked::{Locked, outside};
pub use login::Login;
#[cfg(target_os = "linux")]
pub use menu::Menu;
pub use proxy::proxy;
pub use saving::{Saving, saving};
pub use tell::tell;

#[cfg(target_os = "linux")]
mod bus {
    use std::time::Duration;

    use zbus::blocking::Connection;
    use zbus::blocking::connection::Builder;

    /// The user's own bus. A desktop that doesn't answer mustn't hold up the app.
    pub fn session() -> zbus::Result<Connection> {
        Builder::session()?.method_timeout(Duration::from_secs(5)).build()
    }
}

/// A private bus for a test, with a stand-in desktop on it.
#[cfg(all(test, target_os = "linux"))]
mod test_bus {
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Command, Stdio};

    use zbus::blocking::connection::Builder;

    pub struct TestBus {
        daemon: Child,
        address: String,
    }

    impl TestBus {
        pub fn start() -> TestBus {
            let mut daemon = Command::new("dbus-daemon")
                .args(["--session", "--nofork", "--print-address"])
                .stdout(Stdio::piped())
                .spawn()
                .expect("dbus-daemon is installed");
            let mut address = String::new();
            BufReader::new(daemon.stdout.take().unwrap()).read_line(&mut address).unwrap();
            TestBus {
                daemon,
                address: address.trim().to_owned(),
            }
        }

        pub fn connect(&self) -> Builder<'_> {
            Builder::address(self.address.as_str()).unwrap()
        }
    }

    impl Drop for TestBus {
        fn drop(&mut self) {
            let _ = self.daemon.kill();
            let _ = self.daemon.wait();
        }
    }
}
