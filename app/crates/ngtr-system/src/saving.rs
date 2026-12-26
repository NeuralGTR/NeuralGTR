//! Whether a large download should wait: the computer runs on its battery, or what goes over the line costs or is short.
//!
//! What can't be found out is no reason to wait.

/// Why.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Saving {
    Battery,
    Metered,
}

/// May take a moment, as it asks the system: not on the thread that draws.
pub fn saving() -> Option<Saving> {
    if system::on_battery() {
        return Some(Saving::Battery);
    }
    system::metered().then_some(Saving::Metered)
}

#[cfg(target_os = "macos")]
mod system {
    use std::process::Command;
    use std::time::Duration;

    use crate::ask::ask;

    fn said(program: &str, words: &[&str]) -> String {
        let said = ask(Command::new(program).env_clear().args(words), Vec::new(), Duration::from_secs(5));
        String::from_utf8_lossy(&said.unwrap_or_default()).into_owned()
    }

    pub fn on_battery() -> bool {
        battery(&said("/usr/bin/pmset", &["-g", "batt"])) || low_power(&said("/usr/bin/pmset", &["-g"]))
    }

    /// Of the network that everything goes over. Behind a VPN that is the VPN's own, which says nothing of what is under it.
    pub fn metered() -> bool {
        let route = said("/sbin/route", &["-n", "get", "default"]);
        interface(&route).is_some_and(|i| costs(&said("/sbin/ifconfig", &["-v", i])))
    }

    fn battery(said: &str) -> bool {
        said.lines().next().is_some_and(|l| l.contains("'Battery Power'"))
    }

    fn low_power(said: &str) -> bool {
        said.lines()
            .any(|l| l.split_whitespace().collect::<Vec<_>>() == ["lowpowermode", "1"])
    }

    fn interface(said: &str) -> Option<&str> {
        said.lines().find_map(|l| l.trim().strip_prefix("interface: "))
    }

    /// A phone's hotspot is expensive, and one in Low Data Mode is constrained.
    fn costs(said: &str) -> bool {
        said.lines()
            .filter(|l| l.trim_start().starts_with("eflags=") || l.trim_start().starts_with("xflags="))
            .flat_map(|l| l.split(['<', ',', '>']))
            .any(|flag| matches!(flag, "EXPENSIVE" | "CONSTRAINED" | "ULTRA_CONSTRAINED"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn it_reads_what_the_system_says() {
            assert!(battery(
                "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging"
            ));
            assert!(!battery(
                "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; 'Battery Power'"
            ));
            assert!(low_power(" sleep 1\n lowpowermode         1\n") && !low_power(" lowpowermode         0\n"));
            assert_eq!(interface("   route to: default\n  interface: en0\n      flags: <UP>"), Some("en0"));
            let line = |e: &str, x: &str| {
                format!("en0: flags=8863<UP> mtu 1500\n\teflags=8d0<ACCEPT_RTADV{e}>\n\txflags=1<WOL{x}>\n\ttype: Wi-Fi\n")
            };
            assert!(!costs(&line("", "")));
            assert!(costs(&line(",EXPENSIVE", "")) && costs(&line("", ",CONSTRAINED")));
        }

        #[test]
        fn this_computer_says_something() {
            assert!(said("/usr/bin/pmset", &["-g", "batt"]).starts_with("Now drawing from '"));
        }
    }
}

#[cfg(windows)]
mod system {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
    use windows::System::Power::{EnergySaverStatus, PowerManager, PowerSupplyStatus};

    pub fn on_battery() -> bool {
        PowerManager::PowerSupplyStatus().is_ok_and(|s| s == PowerSupplyStatus::NotPresent)
            || PowerManager::EnergySaverStatus().is_ok_and(|s| s == EnergySaverStatus::On)
    }

    pub fn metered() -> bool {
        let cost = NetworkInformation::GetInternetConnectionProfile().and_then(|p| p.GetConnectionCost());
        cost.is_ok_and(|c| {
            let paid = c
                .NetworkCostType()
                .is_ok_and(|t| t == NetworkCostType::Fixed || t == NetworkCostType::Variable);
            paid || [c.Roaming(), c.OverDataLimit(), c.ApproachingDataLimit()]
                .into_iter()
                .any(|yes| yes.unwrap_or_default())
        })
    }
}

#[cfg(target_os = "linux")]
mod system {
    use std::time::Duration;

    use zbus::blocking::Connection;
    use zbus::blocking::connection::Builder;
    use zbus::zvariant::OwnedValue;

    /// NetworkManager's word for a line that costs, and for one that it guesses does.
    const PAID: [u32; 2] = [1, 3];

    pub fn on_battery() -> bool {
        system_bus().is_some_and(|bus| battery(&bus))
    }

    pub fn metered() -> bool {
        system_bus().is_some_and(|bus| costs(&bus))
    }

    fn system_bus() -> Option<Connection> {
        Builder::system().ok()?.method_timeout(Duration::from_secs(5)).build().ok()
    }

    fn battery(bus: &Connection) -> bool {
        property(bus, "org.freedesktop.UPower", "/org/freedesktop/UPower", "OnBattery")
            .is_some_and(|v| bool::try_from(v).unwrap_or_default())
    }

    fn costs(bus: &Connection) -> bool {
        property(bus, "org.freedesktop.NetworkManager", "/org/freedesktop/NetworkManager", "Metered")
            .and_then(|v| u32::try_from(v).ok())
            .is_some_and(|v| PAID.contains(&v))
    }

    /// The name is also the interface's.
    fn property(bus: &Connection, name: &str, path: &str, what: &str) -> Option<OwnedValue> {
        let answer = bus.call_method(Some(name), path, Some("org.freedesktop.DBus.Properties"), "Get", &(name, what));
        answer.ok()?.body().deserialize().ok()
    }

    #[cfg(test)]
    mod tests {
        use zbus::interface;

        use super::*;
        use crate::test_bus::TestBus;

        struct Power(bool);
        #[interface(name = "org.freedesktop.UPower")]
        impl Power {
            #[zbus(property)]
            fn on_battery(&self) -> bool {
                self.0
            }
        }

        struct Network(u32);
        #[interface(name = "org.freedesktop.NetworkManager")]
        impl Network {
            #[zbus(property)]
            fn metered(&self) -> u32 {
                self.0
            }
        }

        #[test]
        fn it_asks_the_systems_services() {
            let nobody = TestBus::start();
            let alone = nobody.connect().build().unwrap();
            assert!(!battery(&alone) && !costs(&alone));
            // 2 and 4 are no, for sure and as a guess.
            for (on, metered, paid) in [
                (true, 1, true),
                (false, 3, true),
                (false, 4, false),
                (true, 2, false),
                (false, 0, false),
            ] {
                let bus = TestBus::start();
                let _desktop = bus
                    .connect()
                    .name("org.freedesktop.UPower")
                    .unwrap()
                    .serve_at("/org/freedesktop/UPower", Power(on))
                    .unwrap()
                    .name("org.freedesktop.NetworkManager")
                    .unwrap()
                    .serve_at("/org/freedesktop/NetworkManager", Network(metered))
                    .unwrap()
                    .build()
                    .unwrap();
                let asks = bus.connect().build().unwrap();
                assert_eq!((battery(&asks), costs(&asks)), (on, paid), "{on} {metered}");
            }
        }
    }
}
