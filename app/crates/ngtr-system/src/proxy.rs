//! The proxy the user set in the system's own settings, which Node doesn't read. The file an organization's network may set it
//! with (a PAC file) is a program from the network: the system runs it, never this app.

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
    use std::time::Duration;

    use super::server;
    use crate::ask::ask;

    const WAIT: Duration = Duration::from_secs(5);

    pub fn proxy(url: &str) -> Option<String> {
        let said = ask(Command::new("/usr/sbin/scutil").arg("--proxy"), Vec::new(), WAIT)?;
        let said = String::from_utf8_lossy(&said);
        // One that can't be reached or read leaves what is set by hand.
        files(&said)
            .iter()
            .find_map(|file| of_file(fetch(file)?, url))
            .or_else(|| read(&said))
    }

    fn settings(said: &str) -> HashMap<&str, &str> {
        said.lines()
            .filter_map(|l| l.split_once(" : "))
            .map(|(k, v)| (k.trim(), v.trim()))
            .collect()
    }

    /// Where the automatic files are, the one the network offers first.
    fn files(said: &str) -> Vec<String> {
        let settings = settings(said);
        let on = |key: &str| settings.get(key) == Some(&"1");
        let found = on("ProxyAutoDiscoveryEnable").then(|| "http://wpad/wpad.dat".to_owned());
        let set = settings.get("ProxyAutoConfigURLString").filter(|_| on("ProxyAutoConfigEnable"));
        found.into_iter().chain(set.map(|s| (*s).to_owned())).collect()
    }

    fn fetch(file: &str) -> Option<Vec<u8>> {
        let mut curl = Command::new("/usr/bin/curl");
        // -q: the user's own settings for curl may send it elsewhere.
        curl.args(["-q", "--silent", "--fail", "--location", "--noproxy", "*", "--max-time", "4"]);
        curl.args(["--proto", "=http,https,file", "--proto-redir", "=http,https", "--url", file]);
        ask(&mut curl, Vec::new(), WAIT)
    }

    /// What this file says. Nothing when it isn't one.
    fn of_file(file: Vec<u8>, url: &str) -> Option<String> {
        let mut run = Command::new("/usr/bin/osascript");
        run.args(["-l", "JavaScript", "-e", include_str!("script.js"), url]);
        let said = String::from_utf8(ask(&mut run, file, WAIT)?).ok()?;
        let mut said = said.trim_end_matches('\n').split(' ');
        let word = match said.next()? {
            "None" => return Some("DIRECT".to_owned()),
            "HTTP" | "HTTPS" => "PROXY",
            "SOCKS" => "SOCKS5",
            _ => return None,
        };
        Some(format!("{word} {}", server(said.next()?, said.next()?)?))
    }

    /// What is set by hand.
    fn read(said: &str) -> Option<String> {
        let settings = settings(said);
        [("HTTPS", "PROXY"), ("SOCKS", "SOCKS5")].into_iter().find_map(|(kind, word)| {
            let get = |what: &str| settings.get(format!("{kind}{what}").as_str()).copied();
            (get("Enable")? == "1").then_some(())?;
            Some(format!("{word} {}", server(get("Proxy")?, get("Port")?)?))
        })
    }

    #[cfg(test)]
    mod tests {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        use super::{fetch, files, of_file, read};

        const FILE: &str = "function FindProxyForURL(url, host) {
            if (shExpMatch(host, '*.internal')) return 'DIRECT';
            return 'PROXY proxy.example.com:3128; DIRECT';
        }";

        #[test]
        fn what_an_automatic_file_says() {
            let of = |file: &str, url: &str| of_file(file.as_bytes().to_vec(), url);
            assert_eq!(of(FILE, "https://example.com/").unwrap(), "PROXY proxy.example.com:3128");
            assert_eq!(of(FILE, "https://a.internal/").unwrap(), "DIRECT");
            assert_eq!(of("<html>Sign in</html>", "https://example.com/"), None);
            assert_eq!(of("function FindProxyForURL() { while (true) {} }", "https://example.com/"), None);
        }

        #[test]
        fn an_automatic_file_is_fetched() {
            let web = TcpListener::bind("127.0.0.1:0").unwrap();
            let at = web.local_addr().unwrap();
            std::thread::spawn(move || {
                for status in ["200 OK", "404 Not Found"] {
                    let (mut c, _) = web.accept().unwrap();
                    let _ = c.read(&mut [0; 4096]).unwrap();
                    write!(c, "HTTP/1.1 {status}\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfile").unwrap();
                }
            });
            assert_eq!(fetch(&format!("http://{at}/proxy.pac")).unwrap(), b"file");
            assert_eq!(fetch(&format!("http://{at}/proxy.pac")), None);
            assert_eq!(fetch("ftp://127.0.0.1/proxy.pac"), None);
        }

        #[test]
        fn where_the_automatic_files_are() {
            let set = "  ProxyAutoConfigEnable : 1\n  ProxyAutoConfigURLString : http://a.example/p.pac\n";
            assert_eq!(files(set), ["http://a.example/p.pac"]);
            assert_eq!(files(&set.replace("Enable : 1", "Enable : 0")), Vec::<String>::new());
            assert_eq!(
                files(&format!("{set}  ProxyAutoDiscoveryEnable : 1\n")),
                ["http://wpad/wpad.dat", "http://a.example/p.pac"]
            );
        }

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
    use std::net::ToSocketAddrs;
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use windows_registry::{CURRENT_USER, Key};

    use crate::ask::ask;

    const SETTINGS: &str = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    pub fn proxy(url: &str) -> Option<String> {
        let key = CURRENT_USER.open(SETTINGS).ok()?;
        if automatic(&key)
            && let Some(found) = of_windows(url)
        {
            return Some(found);
        }
        (key.get_u32("ProxyEnable").ok()? == 1).then_some(())?;
        read(&key.get_string("ProxyServer").ok()?)
    }

    /// Whether a file decides: one set by its address, or one the network offers.
    fn automatic(key: &Key) -> bool {
        const DETECT: u8 = 8;
        if key.get_string("AutoConfigURL").is_ok_and(|a| !a.trim().is_empty()) {
            return true;
        }
        // Windows looks for one unless told not to, and asking it takes a moment, so it is only asked where there is one.
        let detects = key
            .open("Connections")
            .and_then(|k| k.get_value("DefaultConnectionSettings"))
            .is_ok_and(|v| v.get(8).is_some_and(|flags| flags & DETECT != 0));
        detects && offered()
    }

    fn offered() -> bool {
        let (say, heard) = channel();
        thread::spawn(move || say.send(("wpad", 80).to_socket_addrs().is_ok_and(|mut a| a.next().is_some())));
        heard.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
    }

    /// Windows' own answer, for which it fetches the file and runs it.
    fn of_windows(url: &str) -> Option<String> {
        const ASK: &str = "$u = [Uri]$env:NGTR_URL; $p = [Net.WebRequest]::GetSystemWebProxy().GetProxy($u); \
                           if (!$p -or $p -eq $u) { 'DIRECT' } else { \"$($p.Scheme)://$($p.Host):$($p.Port)\" }";
        let root = PathBuf::from(std::env::var_os("SystemRoot")?);
        let mut run = Command::new(root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
        run.args(["-NoProfile", "-NonInteractive", "-Command", ASK])
            .env("NGTR_URL", url)
            // PowerShell 7, which may have started the app, names its own modules there (desktop/src/start.ts).
            .env_remove("PSModulePath")
            .creation_flags(CREATE_NO_WINDOW);
        let said = String::from_utf8(ask(&mut run, Vec::new(), Duration::from_secs(15))?).ok()?;
        match said.trim() {
            "DIRECT" => Some("DIRECT".to_owned()),
            found => read(found),
        }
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
        use std::io::{Read, Write};
        use std::net::TcpListener;

        use super::{CURRENT_USER, SETTINGS, proxy, read};

        /// Changes this user's own proxy setting for a moment, so only a machine nobody uses runs it (.github/workflows/ci.yml).
        #[test]
        #[ignore = "changes the user's proxy setting"]
        fn an_automatic_file_is_followed() {
            const FILE: &str = "function FindProxyForURL(url, host) {
                return host == 'example.com' ? 'PROXY proxy.example.com:3128' : 'DIRECT'; }";
            let web = TcpListener::bind("127.0.0.1:0").unwrap();
            let at = web.local_addr().unwrap();
            std::thread::spawn(move || {
                for c in web.incoming() {
                    let mut c = c.unwrap();
                    let _ = c.read(&mut [0; 4096]);
                    let kind = "application/x-ns-proxy-autoconfig";
                    let size = FILE.len();
                    let _ = write!(
                        c,
                        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n{FILE}"
                    );
                }
            });
            let key = CURRENT_USER.create(SETTINGS).unwrap();
            key.set_string("AutoConfigURL", format!("http://{at}/proxy.pac")).unwrap();
            let found = (proxy("https://example.com/"), proxy("https://other.example/"));
            key.remove_value("AutoConfigURL").unwrap();
            assert_eq!(found.0.as_deref(), Some("PROXY proxy.example.com:3128"));
            assert_eq!(found.1.as_deref(), Some("DIRECT"));
        }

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
