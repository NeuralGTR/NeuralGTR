//! Websites in the system's web view (docs/operations/security.md#websites-in-the-native-app). A page has one way out, the
//! proxy of the app's host (`desktop/src/app-host/web-proxy.ts`), which refuses this computer and its network. What the web
//! view asks first is answered here, by the names alone, as `webPageAllowed` in `desktop/src/code/browser-web-rules.ts` does.
//! `examples/websites.mjs` tries both together in a real window.

use everglass::prelude::*;
use everglass::{Through, Web};
use url::{Host, Url};

/// A website in a web view of its own, which loads nothing without `way`.
pub fn page(url: &str, way: Through) -> Web {
    Web::url(url).through(way).allow(allowed)
}

/// The window that a website's page opened, with its number. It has that page's way out.
pub fn opened(window: u64) -> Web {
    Web::opened(window).allow(allowed)
}

fn allowed(ask: &WebAsk) -> bool {
    match ask {
        WebAsk::Go(url) => opens(url),
        // A frame may also be one the page writes itself. What it asks for goes through the proxy like everything else.
        WebAsk::Frame(url) => opens(url) || ["about:", "blob:", "data:"].iter().any(|s| url.starts_with(s)),
        // The host decides whether it gets a tab. A page often opens an empty one first and sends it on, with these rules.
        WebAsk::Window(url) => matches!(url.as_str(), "" | "about:blank") || opens(url),
        _ => false,
    }
}

/// Whether a tab may show this as its page: `http` or `https`, no name or password in it, and not this computer.
pub fn opens(address: &str) -> bool {
    let Ok(url) = Url::parse(address) else { return false };
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host().is_some_and(|h| !this_computer(&h))
}

/// `reachOfHost(…) === "loopback"`, as far as the name tells.
fn this_computer(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(name) => {
            let name = name.strip_suffix('.').unwrap_or(name);
            name.is_empty() || name == "localhost" || name.ends_with(".localhost") || name == "localhost.localdomain"
        }
        Host::Ipv4(ip) => ip.is_loopback() || ip.octets()[0] == 0,
        Host::Ipv6(ip) => {
            let part = ip.segments();
            let inner = |hi: u16, lo: u16| this_computer(&Host::Ipv4((u32::from(hi) << 16 | u32::from(lo)).into()));
            // An IPv4 address in it: `::ffff:a.b.c.d`, `::ffff:0:a.b.c.d`, `::a.b.c.d`, NAT64 and 6to4.
            match part {
                [0, 0, 0, 0, 0, 0, 0, 0 | 1] => true,
                [0, 0, 0, 0, 0, 0 | 0xffff, hi, lo] | [0, 0, 0, 0, 0xffff, 0, hi, lo] | [0x64, 0xff9b, 0, 0, 0, 0, hi, lo] => inner(hi, lo),
                [0x2002, hi, lo, ..] => inner(hi, lo),
                _ => false,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(url: &str) -> bool {
        allowed(&WebAsk::Go(url.into()))
    }
    fn frame(url: &str) -> bool {
        allowed(&WebAsk::Frame(url.into()))
    }

    #[test]
    fn a_website_goes_to_websites() {
        for url in [
            "https://example.com/a?b#c",
            "http://example.com:8080",
            "https://93.184.215.14/",
            "https://localhost.example.com/",
        ] {
            assert!(go(url) && frame(url), "{url}");
        }
    }

    #[test]
    fn nothing_leads_a_page_to_this_computer() {
        let hosts = [
            "localhost",
            "LOCALHOST",
            "localhost.",
            "app.localhost",
            "localhost.localdomain",
            "127.0.0.1",
            "127.9.9.9",
            "127.1",
            "2130706433",
            "0x7f.1",
            "0.0.0.0",
            "[::1]",
            "[::]",
            "[::ffff:127.0.0.1]",
            "[::127.0.0.1]",
            "[64:ff9b::7f00:1]",
            "[2002:7f00:1::]",
            "[::ffff:0:127.0.0.1]",
        ];
        for host in hosts {
            let url = format!("http://{host}:3000/");
            assert!(!go(&url) && !frame(&url), "{url}");
        }
    }

    #[test]
    fn a_tab_shows_no_other_kind_of_address() {
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "neuralgtr://chat",
            "ftp://example.com",
            "https://me:pw@example.com",
            "https://me@example.com",
            "",
            "x",
        ] {
            assert!(!go(url) && !frame(url), "{url}");
        }
        // Only a frame may be one of these: a whole page of them could pretend to be anything.
        for url in ["about:srcdoc", "data:text/html,hi", "blob:https://example.com/1"] {
            assert!(!go(url) && frame(url), "{url}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for ask in [
            WebAsk::Camera,
            WebAsk::Microphone,
            WebAsk::Other("geolocation".into()),
            WebAsk::Download("https://example.com/a.zip".into()),
            WebAsk::Window("http://localhost:3000/".into()),
            WebAsk::Window("data:text/html,hi".into()),
        ] {
            assert!(!allowed(&ask), "{ask:?}");
        }
        for url in ["", "about:blank", "https://login.example/"] {
            assert!(allowed(&WebAsk::Window(url.into())), "{url}");
        }
    }
}
