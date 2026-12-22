//! The proxy the user set in the system's own settings, which Node doesn't read. Automatic configuration (a PAC file) is
//! followed on Linux, where the portal does it.

/// Which proxy the system uses for this address, the way Chromium writes it: `PROXY host:port`, `HTTPS host:port`,
/// `SOCKS5 host:port` or `DIRECT`. An unreadable setting is `DIRECT`.
pub fn proxy(url: &str) -> String {
    system::proxy(url).unwrap_or_else(|| "DIRECT".to_owned())
}

/// `host:port` with an IPv6 address in brackets; nothing for what can't be one.
#[cfg(not(windows))]
fn server(host: &str, port: &str) -> Option<String> {
    let host = host.trim_matches(['[', ']']);
    let fits = !host.is_empty() && host.chars().all(|c| c.is_alphanumeric() || ".-_:%".contains(c));
    let port: u16 = port.parse().ok().filter(|p| *p != 0)?;
    fits.then(|| {
        if host.contains(':') {
            format!("[{host}]:{port}")
        } else {
            format!("{host}:{port}")
        }
    })
}

#[cfg(target_os = "macos")]
mod system {
    use std::collections::HashMap;
    use std::process::Command;

    use super::server;

    pub fn proxy(_url: &str) -> Option<String> {
        let said = Command::new("/usr/sbin/scutil").arg("--proxy").output().ok()?;
        read(&String::from_utf8_lossy(&said.stdout))
    }

    pub fn read(said: &str) -> Option<String> {
        let settings: HashMap<&str, &str> = said
            .lines()
            .filter_map(|l| l.split_once(" : "))
            .map(|(k, v)| (k.trim(), v.trim()))
            .collect();
        [("HTTPS", "PROXY"), ("SOCKS", "SOCKS5")].into_iter().find_map(|(kind, word)| {
            let get = |what: &str| settings.get(format!("{kind}{what}").as_str()).copied();
            (get("Enable")? == "1").then_some(())?;
            Some(format!("{word} {}", server(get("Proxy")?, get("Port")?)?))
        })
    }

    #[cfg(test)]
    mod tests {
        use super::read;

        #[test]
        fn what_scutil_says() {
            let on = "<dictionary> {\n  ExceptionsList : <array> {\n    0 : *.local\n  }\n  HTTPEnable : 1\n  HTTPPort : 1\n  HTTPProxy : no\n  \
                      HTTPSEnable : 1\n  HTTPSPort : 8080\n  HTTPSProxy : proxy.example.com\n}";
            assert_eq!(read(on).unwrap(), "PROXY proxy.example.com:8080");
            assert_eq!(read(&on.replace("HTTPSEnable : 1", "HTTPSEnable : 0")), None);
            let socks = "  SOCKSEnable : 1\n  SOCKSPort : 1080\n  SOCKSProxy : ::1\n";
            assert_eq!(read(socks).unwrap(), "SOCKS5 [::1]:1080");
            assert_eq!(read("<dictionary> {\n  FTPPassive : 1\n}"), None);
        }
    }
}

#[cfg(windows)]
mod system {
    use windows_registry::CURRENT_USER;

    pub fn proxy(_url: &str) -> Option<String> {
        let key = CURRENT_USER
            .open(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
            .ok()?;
        (key.get_u32("ProxyEnable").ok()? == 1).then_some(())?;
        read(&key.get_string("ProxyServer").ok()?)
    }

    /// `host:port` for everything, or `http=host:port;https=host:port;socks=host:port`.
    pub fn read(set: &str) -> Option<String> {
        let set = set.trim();
        let of = |kind: &str| {
            set.split([';', ' '])
                .filter_map(|p| p.split_once('='))
                .find(|(k, _)| k.trim().eq_ignore_ascii_case(kind))
                .map(|(_, v)| v.trim())
        };
        let (word, server) = if set.contains('=') {
            of("https").map(|s| ("PROXY", s)).or_else(|| of("socks").map(|s| ("SOCKS5", s)))?
        } else {
            ("PROXY", set)
        };
        let (word, server) = match server.split_once("://") {
            Some((kind, rest)) if kind.eq_ignore_ascii_case("https") => ("HTTPS", rest),
            Some((kind, rest)) if kind.to_ascii_lowercase().starts_with("socks") => ("SOCKS5", rest),
            Some((_, rest)) => (word, rest),
            None => (word, server),
        };
        let server = server.trim_end_matches('/');
        (!server.is_empty() && !server.contains(char::is_whitespace)).then(|| format!("{word} {server}"))
    }

    #[cfg(test)]
    mod tests {
        use super::read;

        #[test]
        fn what_the_settings_hold() {
            assert_eq!(read("proxy:8080").unwrap(), "PROXY proxy:8080");
            assert_eq!(read("http=a:1;https=b:2").unwrap(), "PROXY b:2");
            assert_eq!(read("https=https://b:2/").unwrap(), "HTTPS b:2");
            assert_eq!(read("socks=c:3").unwrap(), "SOCKS5 c:3");
            assert_eq!(read("http=a:1"), None);
            assert_eq!(read(""), None);
        }
    }
}

#[cfg(target_os = "linux")]
mod system {
    use std::path::PathBuf;

    use zbus::blocking::Connection;

    use super::server;
    use crate::bus;

    pub fn proxy(url: &str) -> Option<String> {
        // The portal reads GNOME's settings and those made like them, not KDE's.
        let kde = std::env::var("XDG_CURRENT_DESKTOP").is_ok_and(|d| d.split(':').any(|d| d.eq_ignore_ascii_case("kde")));
        if kde {
            let config = std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(".config")))?;
            return read_kde(&std::fs::read_to_string(config.join("kioslaverc")).ok()?);
        }
        portal(&bus::session().ok()?, url)
    }

    pub fn portal(bus: &Connection, url: &str) -> Option<String> {
        let reply = bus
            .call_method(
                Some("org.freedesktop.portal.Desktop"),
                "/org/freedesktop/portal/desktop",
                Some("org.freedesktop.portal.ProxyResolver"),
                "Lookup",
                &(url),
            )
            .ok()?;
        reply
            .body()
            .deserialize::<Vec<String>>()
            .ok()?
            .iter()
            .find_map(|found| written(found))
    }

    /// `http://host:port`, as the portal gives it; KDE also writes `http://host port`.
    fn written(found: &str) -> Option<String> {
        let (kind, rest) = found.trim().split_once("://").unwrap_or(("http", found.trim()));
        let word = match kind {
            "http" => "PROXY",
            "https" => "HTTPS",
            k if k.starts_with("socks") => "SOCKS5",
            _ => return None,
        };
        // A name and password in it aren't the proxy's address.
        let rest = rest.rsplit('@').next()?.trim_end_matches('/');
        let (host, port) = rest.rsplit_once([' ', ':'])?;
        Some(format!("{word} {}", server(host, port)?))
    }

    /// KDE's `kioslaverc`, with a proxy set by hand (type 1).
    pub fn read_kde(file: &str) -> Option<String> {
        let mut ours = false;
        let settings: Vec<(&str, &str)> = file
            .lines()
            .filter(|l| {
                if l.starts_with('[') {
                    ours = l.trim() == "[Proxy Settings]";
                }
                ours
            })
            .filter_map(|l| l.split_once('='))
            .collect();
        let get = |key: &str| settings.iter().find(|(k, _)| k.trim() == key).map(|(_, v)| v.trim());
        (get("ProxyType")? == "1").then_some(())?;
        ["httpsProxy", "socksProxy"].into_iter().find_map(|key| written(get(key)?))
    }

    #[cfg(test)]
    mod tests {
        use zbus::interface;

        use super::{portal, read_kde, written};
        use crate::test_bus::TestBus;

        struct Portal;
        #[interface(name = "org.freedesktop.portal.ProxyResolver")]
        impl Portal {
            fn lookup(&self, uri: &str) -> Vec<String> {
                match uri {
                    "https://example.com/" => vec!["http://proxy.example.com:3128".to_owned(), "direct://".to_owned()],
                    _ => vec!["direct://".to_owned()],
                }
            }
        }

        #[test]
        fn what_the_portal_says() {
            let bus = TestBus::start();
            let app = bus.connect().build().unwrap();
            assert_eq!(portal(&app, "https://example.com/"), None);
            let desktop = bus
                .connect()
                .name("org.freedesktop.portal.Desktop")
                .unwrap()
                .serve_at("/org/freedesktop/portal/desktop", Portal)
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(portal(&app, "https://example.com/").unwrap(), "PROXY proxy.example.com:3128");
            assert_eq!(portal(&app, "https://other.example/"), None);
            drop(desktop);
        }

        #[test]
        fn how_a_proxy_is_written() {
            assert_eq!(written("http://user:pass@proxy:3128/").unwrap(), "PROXY proxy:3128");
            assert_eq!(written("socks5://[::1]:1080").unwrap(), "SOCKS5 [::1]:1080");
            assert_eq!(written("direct://"), None);
            assert_eq!(written("http://proxy"), None);
        }

        #[test]
        fn what_kde_keeps() {
            let file = "[$Version]\nProxyType=1\n\n[Proxy Settings]\nProxyType=1\nhttpProxy=http://a 1\nhttpsProxy=http://proxy 8080\n";
            assert_eq!(read_kde(file).unwrap(), "PROXY proxy:8080");
            assert_eq!(read_kde(&file.replace("]\nProxyType=1\nhttp", "]\nProxyType=0\nhttp")), None);
            assert_eq!(read_kde("[Other]\nProxyType=1\nhttpsProxy=http://a 1\n"), None);
        }
    }
}
