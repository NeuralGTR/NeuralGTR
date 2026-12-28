//! What a page may be, and what its developer tools may do. The app has rules of its own; these hold whatever it says.
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use url::{Host, Url};

/// The world the app's scripts run in, apart from the page's own.
pub const WORLD: &str = "neuralgtr";
/// The world of the agent's own scripts, apart from the app's too: none of them changes what the app sees or covers.
pub const AGENT_WORLD: &str = "neuralgtr-agent";

/// Where the sites of the project's files are, which only the app's proxy has (`engine-pages.ts` in the host). Not under
/// `localhost`, whose names many dev servers trust.
pub const FILES: &str = ".project.invalid";

/// Chromium's own viewer, which it puts into a document that is a PDF. Chromium keeps pages from asking for it by its address.
const PDF: &str = "mhjfbmdgcfjbbpaeojofohoefgiehjai";

/// The number of what the engine asks a page's developer tools by itself. The app's are below it.
pub const OURS: u64 = 1 << 30;

/// What this engine's pages are. One engine has one kind, as each kind has its own way out: a website never shares one with a
/// page that may reach this computer.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Pages {
    /// The user's own servers on this computer, and their project's files, which the proxy gives out.
    Local,
    Web,
    /// The app's own, which it gives as text (`own.rs`). Each stays where it is, and what it asks for goes the way of websites.
    Own,
}

fn here(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost") || name.ends_with(FILES),
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

impl Pages {
    /// Whether a page (`main`), or a frame in one, may go to an address. Where a website may not go on this computer and its
    /// network is the proxy's to say, for pages and for everything else they ask for.
    pub fn open(self, address: &str, main: bool) -> bool {
        let Ok(url) = Url::parse(address) else { return false };
        if self == Self::Own {
            // The page itself goes to its own address once (`own::may_go`).
            return !main && url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc");
        }
        match url.scheme() {
            "http" | "https" => (self == Self::Web || here(&url)) && (!main || (url.username().is_empty() && url.password().is_none())),
            "about" => !main || matches!(address, "about:blank" | "about:blank#blocked"),
            "blob" | "data" => !main,
            "chrome-extension" => !main && url.host_str() == Some(PDF),
            _ => false,
        }
    }

    /// Whether a message may go to a page's developer tools, or why not. `inspected`: the agent uses the page (`Order::Inspect`).
    pub fn tool(self, message: &Value, inspected: bool) -> Result<(), &'static str> {
        const NO: &str = "The browser doesn't do that.";
        // Nobody looks into the app's own pages.
        if self == Self::Own {
            return Err(NO);
        }
        let none = json!({});
        let (method, params) = (
            message["method"].as_str().unwrap_or_default(),
            message.get("params").unwrap_or(&none),
        );
        // Only the page itself, no worker or frame with a session of its own.
        if message.get("sessionId").is_some() || message["id"].as_u64().is_none_or(|id| id >= OURS) {
            return Err(NO);
        }
        let without = |names: &[&str]| {
            names
                .iter()
                .all(|n| matches!(params.get(n), None | Some(Value::Null | Value::Bool(false))))
        };
        let fine = match method {
            "Page.getFrameTree" | "Page.resetNavigationHistory" | "Page.captureScreenshot" | "Input.insertText" => true,
            "Page.createIsolatedWorld" => {
                (params["worldName"] == WORLD || inspected && self == Self::Local && params["worldName"] == AGENT_WORLD)
                    && without(&["grantUniveralAccess", "grantUniversalAccess"])
            }
            // Never in the page's own world, and never with what only a person's press gives a page.
            "Runtime.evaluate" => {
                params["contextId"].is_u64() && without(&["userGesture", "includeCommandLineAPI", "allowUnsafeEvalBlockedByCSP"])
            }
            // The middle button pastes on Linux.
            "Input.dispatchMouseEvent" => {
                params.get("button").is_none_or(|b| b == "left" || b == "none") && params.get("buttons").is_none_or(|b| b == 0 || b == 1)
            }
            // The one key the agent presses: others are shortcuts, which reach the clipboard.
            "Input.dispatchKeyEvent" => {
                params["key"] == "Enter" && params.get("modifiers").is_none_or(|m| m == 0) && params.get("commands").is_none()
            }
            // What the agent sees of the user's own pages, once it uses them. On a website it would show their sign-ins.
            _ => {
                let with: Option<&[&str]> = match method {
                    "Network.enable" => Some(&["maxTotalBufferSize", "maxResourceBufferSize"]),
                    "Network.getResponseBody" => Some(&["requestId"]),
                    "Performance.enable" | "Performance.disable" | "Performance.getMetrics" => Some(&[]),
                    "Profiler.enable" | "Profiler.disable" | "Profiler.start" | "Profiler.stop" => Some(&[]),
                    "Profiler.setSamplingInterval" => Some(&["interval"]),
                    "HeapProfiler.enable" | "HeapProfiler.disable" | "HeapProfiler.collectGarbage" => Some(&[]),
                    // Without the numbers and the insides that it could have more of.
                    "HeapProfiler.takeHeapSnapshot" if without(&["reportProgress", "captureNumericValue"]) => {
                        Some(&["reportProgress", "captureNumericValue"])
                    }
                    "Runtime.getHeapUsage" => Some(&[]),
                    // Both only look, and leave nothing switched on in the page.
                    "Accessibility.getFullAXTree" => Some(&[]),
                    "DOM.describeNode" => Some(&["backendNodeId", "depth", "pierce"]),
                    _ => None,
                };
                let known = |names: &[&str]| params.as_object().is_some_and(|p| p.keys().all(|k| names.contains(&k.as_str())));
                inspected && self == Self::Local && with.is_some_and(known)
            }
        };
        if fine { Ok(()) } else { Err(NO) }
    }
}

/// Whether the app hears this of a page's developer tools: the answer to a question, or news on this list of a page the agent uses.
/// The headers as they were sent and came, cookies among them, are news of their own and not on it.
pub fn heard(message: &[u8], inspected: bool) -> bool {
    const NEWS: [&str; 5] = [
        "Network.requestWillBeSent",
        "Network.responseReceived",
        "Network.loadingFinished",
        "Network.loadingFailed",
        "HeapProfiler.addHeapSnapshotChunk",
    ];
    if message.starts_with(b"{\"id\":") {
        return true;
    }
    // Chromium writes the name first. The rest may be long, and isn't read here.
    let name = message.strip_prefix(b"{\"method\":\"").and_then(|m| m.split(|b| *b == b'"').next());
    inspected && name.is_some_and(|n| NEWS.iter().any(|w| w.as_bytes() == n))
}

/// The parts of Chromium's numbers for what a page wants that the user may be asked about.
pub const SOUND: u32 = 1;
pub const CLIPBOARD: u32 = 1 << 4;
/// Something a website may want of Chromium, by the app's word for it. What isn't here is refused, whatever the app would say: some of
/// it nobody should give, and with some a yes isn't enough. Finding the place asks the system, or Google, in the engine's name, and
/// Chromium shows a website's notifications by itself, where the app couldn't say whose they are. Both are asked for in another way
/// (`Question`). Two things at once are refused too.
pub fn wants(media: bool, what: u32) -> Option<&'static str> {
    match (media, what) {
        (true, SOUND) => Some("microphone"),
        (false, CLIPBOARD) => Some("clipboard"),
        _ => None,
    }
}

/// What a page's own functions ask for (`asks.js`). It comes out of the page's process, so nothing in it is believed: whose page it is
/// says Chromium.
#[derive(Debug, Deserialize)]
pub struct Question {
    /// The page's own number for it, which it gets back.
    pub id: u32,
    #[serde(flatten)]
    pub what: Want,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "what", rename_all = "kebab-case")]
pub enum Want {
    Location,
    Notifications,
    Clipboard,
    /// A notification. Only a page that the user allowed them shows one.
    Show {
        title: String,
        body: String,
        silent: bool,
    },
}
impl Want {
    /// The app's word for what the user is asked. None for what needs no question.
    pub fn word(&self) -> Option<&'static str> {
        Some(match self {
            Self::Location => "location",
            Self::Notifications => "notifications",
            Self::Clipboard => "clipboard",
            Self::Show { .. } => return None,
        })
    }
}
/// The longest question of a page: a notification with a long text.
const QUESTION: usize = 16 << 10;
impl Question {
    pub fn read(line: &str) -> Option<Self> {
        serde_json::from_str(line).ok().filter(|_| line.len() <= QUESTION)
    }
}
/// Whether what a page of `site` hears and says can't be read or changed on its way: what others may ask for either.
pub fn safe(site: &str) -> bool {
    let Ok(url) = Url::parse(site) else { return false };
    match (url.scheme(), url.host()) {
        ("https", Some(_)) => true,
        ("http", Some(Host::Domain(name))) => name == "localhost" || name.ends_with(".localhost"),
        ("http", Some(Host::Ipv4(ip))) => ip.is_loopback(),
        ("http", Some(Host::Ipv6(ip))) => ip.is_loopback(),
        _ => false,
    }
}

/// The worlds that were made in a page, by the numbers its developer tools gave them. Its own world has a number like theirs, so
/// a script runs only in one of these. They go with the page: the next one may give the same number to its own world.
#[derive(Default)]
pub struct Worlds {
    asked: BTreeSet<u64>,
    made: BTreeSet<u64>,
}

impl Worlds {
    /// Whether an allowed message may go, which is then noted.
    pub fn sent(&mut self, message: &Value) -> Result<(), &'static str> {
        match message["method"].as_str() {
            Some("Page.createIsolatedWorld") => {
                self.asked.extend(message["id"].as_u64());
                Ok(())
            }
            Some("Runtime.evaluate") if !message["params"]["contextId"].as_u64().is_some_and(|n| self.made.contains(&n)) => {
                // As Chromium says it of a world that is gone, so the app makes a new one.
                Err("Cannot find context with specified id")
            }
            _ => Ok(()),
        }
    }
    pub fn answered(&mut self, answer: &[u8]) {
        // The answer about a world is short.
        if self.asked.is_empty() || answer.len() > 1000 {
            return;
        }
        let Ok(answer) = serde_json::from_slice::<Value>(answer) else {
            return;
        };
        if answer["id"].as_u64().is_some_and(|id| self.asked.remove(&id)) {
            self.made.extend(answer["result"]["executionContextId"].as_u64());
        }
    }
    /// The page goes somewhere else, or has.
    pub fn left(&mut self) {
        *self = Self::default();
    }
}

/// `http://localhost:3000`, to tell whether a page is still on the site that something was meant for.
pub fn site(address: &str) -> String {
    Url::parse(address).map(|u| u.origin().ascii_serialization()).unwrap_or_default()
}

/// Whether two sites may be parts of one, so that one in a frame of the other has its own real storage: the last two parts of their
/// names are the same. That says yes too often ("a.co.uk" and "b.co.uk"), and never no where it is one.
pub fn related(one: &str, other: &str) -> bool {
    let end = |site: &str| {
        let url = Url::parse(site).ok()?;
        let host = url.host_str()?.trim_end_matches('.').to_owned();
        let numbers = !matches!(url.host(), Some(url::Host::Domain(_)));
        Some(if numbers {
            host
        } else {
            host.rsplit('.').take(2).collect::<Vec<_>>().join(".")
        })
    };
    end(one).is_some_and(|e| end(other) == Some(e))
}

/// The site that a request for a password is in the name of: that of `asked`, the request that got the question, when one of these
/// addresses is on it. How it is reached counts too, or a page could have a password for `https:` sent where everybody can read it.
pub fn site_that_asks(addresses: [&str; 2], asked: &str) -> Option<String> {
    let asked = site(asked);
    let real = asked.starts_with("https://") || asked.starts_with("http://");
    (real && addresses.into_iter().any(|a| site(a) == asked)).then_some(asked)
}

#[cfg(test)]
mod tests {
    use super::*;
    use Pages::{Local, Own, Web};

    #[test]
    fn which_frames_have_the_storage_of_their_site() {
        for (one, other, may) in [
            ("https://a.test", "http://b.a.test:8", true),
            ("https://x.co.uk", "https://y.co.uk", true),
            ("http://localhost:1", "http://localhost:2", true),
            ("http://127.0.0.1:1", "http://127.0.0.1", true),
            ("http://10.0.0.1", "http://11.1.0.1", false),
            ("https://a.test", "https://b.test", false),
            ("https://a.test", "", false),
            ("", "", false),
        ] {
            assert_eq!(related(one, other), may, "{one} {other}");
        }
    }

    #[test]
    fn where_pages_and_frames_go() {
        // The address, then: a local page, a frame in one, a website, a frame in one.
        for (address, may) in [
            ("http://localhost:3000/a", [true, true, true, true]),
            ("http://127.8.0.1/", [true, true, true, true]),
            ("http://2130706433/", [true, true, true, true]),
            ("https://[::1]:8443/", [true, true, true, true]),
            ("http://p-12ab.project.invalid/index.html", [true, true, true, true]),
            ("http://project.invalid.example.com/", [false, false, true, true]),
            ("http://other.invalid/", [false, false, true, true]),
            ("https://example.com/", [false, false, true, true]),
            ("http://localhost.example.com/", [false, false, true, true]),
            ("http://192.168.1.1/", [false, false, true, true]),
            ("http://me:pw@localhost/", [false, true, false, true]),
            ("about:blank", [true, true, true, true]),
            ("about:srcdoc", [false, true, false, true]),
            ("data:text/html,x", [false, true, false, true]),
            ("blob:http://localhost/1", [false, true, false, true]),
            ("file:///etc/passwd", [false; 4]),
            ("chrome://version/", [false; 4]),
            ("chrome-extension://abc/x.html", [false; 4]),
            (&format!("chrome-extension://{PDF}/index.html"), [false, true, false, true]),
            ("devtools://devtools/x", [false; 4]),
            ("view-source:http://localhost/", [false; 4]),
            ("javascript:alert(1)", [false; 4]),
            ("mailto:a@example.com", [false; 4]),
            ("", [false; 4]),
        ] {
            let got = [
                Local.open(address, true),
                Local.open(address, false),
                Web.open(address, true),
                Web.open(address, false),
            ];
            assert_eq!(got, may, "{address}");
            // The app's own go nowhere by an address, and a frame in one is empty or has its text with it.
            let empty = matches!(address, "about:blank" | "about:srcdoc");
            assert_eq!([Own.open(address, true), Own.open(address, false)], [false, empty], "{address}");
        }
        assert!(!Own.open("https://own-1.invalid/", true) && !Own.open("https://own-1.invalid/", false));
    }

    #[test]
    fn who_asks_for_a_password() {
        let (next, here) = ("https://files.example/a", "http://site.example:8080/");
        for (asked, site) in [
            ("https://files.example/", Some("https://files.example")),
            ("https://Files.Example:443/x", Some("https://files.example")),
            ("http://site.example:8080/", Some("http://site.example:8080")),
            // The same server and port, without the lock.
            ("http://files.example:443/", None),
            ("https://site.example:8080/", None),
            // Another server, port, or a part of the name.
            ("https://ads.example/", None),
            ("http://files.example/", None),
            ("http://site.example/", None),
            ("https://example/", None),
            ("", None),
        ] {
            assert_eq!(site_that_asks([next, here], asked).as_deref(), site, "{asked}");
        }
        for nowhere in ["", "about:blank", "data:text/html,x"] {
            assert_eq!(site_that_asks([nowhere, nowhere], nowhere), None, "{nowhere}");
        }
    }

    #[test]
    fn what_a_website_may_ask_the_user_for() {
        for (media, what, word) in [
            (true, 1, Some("microphone")),
            // The camera, both, the computer's sound, its screen.
            (true, 2, None),
            (true, 3, None),
            (true, 4, None),
            (true, 8, None),
            (true, 0, None),
            (false, 1 << 4, Some("clipboard")),
            // The place, the microphone in another way, notifications, and the clipboard with one of them.
            (false, 1 << 8, None),
            (false, 1 << 12, None),
            (false, 1 << 15, None),
            (false, 1 << 4 | 1 << 8, None),
            (false, 0, None),
            (false, u32::MAX, None),
        ] {
            assert_eq!(wants(media, what), word, "{media} {what}");
        }
    }

    #[test]
    fn what_a_page_asks_by_itself() {
        for (line, fine) in [
            (r#"{"id":1,"what":"location"}"#, true),
            (r#"{"id":4294967295,"what":"notifications"}"#, true),
            (r#"{"id":1,"what":"show","title":"a","body":"b","silent":false}"#, true),
            (r#"{"id":1,"what":"show","title":"a"}"#, false),
            (r#"{"id":-1,"what":"location"}"#, false),
            (r#"{"id":1,"what":"microphone"}"#, false),
            (r#"{"what":"location"}"#, false),
            ("", false),
        ] {
            assert_eq!(Question::read(line).is_some(), fine, "{line}");
        }
        let long = "x".repeat(QUESTION);
        assert!(Question::read(&format!(r#"{{"id":1,"what":"show","title":"{long}","body":"","silent":false}}"#)).is_none());
        for (site, fine) in [
            ("https://example.com", true),
            ("http://localhost:3000", true),
            ("http://site.localhost", true),
            ("http://127.0.0.1", true),
            ("http://[::1]:80", true),
            ("http://example.com", false),
            ("http://localhost.example.com", false),
            ("http://192.168.1.1", false),
            ("null", false),
            ("", false),
        ] {
            assert_eq!(safe(site), fine, "{site}");
        }
    }

    #[test]
    fn what_the_developer_tools_do() {
        // The method and its details, then: on a local page the agent uses, on a website.
        for (method, params, may) in [
            ("Page.captureScreenshot", json!({ "format": "jpeg" }), [true, true]),
            ("Page.resetNavigationHistory", json!({}), [true, true]),
            (
                "Page.createIsolatedWorld",
                json!({ "frameId": "f", "worldName": WORLD }),
                [true, true],
            ),
            ("Page.createIsolatedWorld", json!({ "frameId": "f" }), [false; 2]),
            (
                "Page.createIsolatedWorld",
                json!({ "frameId": "f", "worldName": AGENT_WORLD }),
                [true, false],
            ),
            (
                "Page.createIsolatedWorld",
                json!({ "worldName": AGENT_WORLD, "grantUniveralAccess": true }),
                [false; 2],
            ),
            ("Page.createIsolatedWorld", json!({ "worldName": "other" }), [false; 2]),
            ("Accessibility.getFullAXTree", json!({}), [true, false]),
            ("DOM.describeNode", json!({ "backendNodeId": 1, "depth": -1 }), [true, false]),
            ("DOM.enable", json!({}), [false; 2]),
            ("DOM.resolveNode", json!({ "backendNodeId": 1 }), [false; 2]),
            ("DOM.setAttributeValue", json!({}), [false; 2]),
            ("Runtime.callFunctionOn", json!({ "objectId": "1" }), [false; 2]),
            ("Page.addScriptToEvaluateOnNewDocument", json!({ "source": "1" }), [false; 2]),
            (
                "Page.createIsolatedWorld",
                json!({ "worldName": WORLD, "grantUniveralAccess": true }),
                [false; 2],
            ),
            ("Runtime.evaluate", json!({ "contextId": 3, "expression": "1" }), [true, true]),
            ("Runtime.evaluate", json!({ "expression": "1" }), [false; 2]),
            ("Runtime.evaluate", json!({ "contextId": 3, "userGesture": true }), [false; 2]),
            (
                "Runtime.evaluate",
                json!({ "contextId": 3, "includeCommandLineAPI": true }),
                [false; 2],
            ),
            (
                "Input.dispatchMouseEvent",
                json!({ "type": "mousePressed", "button": "left" }),
                [true, true],
            ),
            (
                "Input.dispatchMouseEvent",
                json!({ "type": "mousePressed", "button": "middle" }),
                [false; 2],
            ),
            (
                "Input.dispatchMouseEvent",
                json!({ "type": "mouseMoved", "buttons": 4 }),
                [false; 2],
            ),
            ("Input.dispatchKeyEvent", json!({ "type": "keyDown", "key": "Enter" }), [true, true]),
            (
                "Input.dispatchKeyEvent",
                json!({ "type": "keyDown", "key": "v", "modifiers": 4 }),
                [false; 2],
            ),
            (
                "Input.dispatchKeyEvent",
                json!({ "type": "keyDown", "key": "Enter", "commands": ["paste"] }),
                [false; 2],
            ),
            ("Network.enable", json!({}), [true, false]),
            ("Network.getResponseBody", json!({ "requestId": "1" }), [true, false]),
            ("Network.enable", json!({ "maxTotalBufferSize": 5 }), [true, false]),
            ("Network.enable", json!({ "reportDirectSocketTraffic": true }), [false; 2]),
            ("Network.enable", json!([1]), [false; 2]),
            (
                "HeapProfiler.takeHeapSnapshot",
                json!({ "reportProgress": false, "captureNumericValue": false }),
                [true, false],
            ),
            ("HeapProfiler.takeHeapSnapshot", json!({ "captureNumericValue": true }), [false; 2]),
            ("HeapProfiler.takeHeapSnapshot", json!({ "exposeInternals": true }), [false; 2]),
            ("HeapProfiler.startTrackingHeapObjects", json!({}), [false; 2]),
            ("Network.getRequestPostData", json!({ "requestId": "1" }), [false; 2]),
            ("Network.getCookies", json!({}), [false; 2]),
            ("Runtime.enable", json!({}), [false; 2]),
            ("Debugger.enable", json!({}), [false; 2]),
            ("Tracing.start", json!({}), [false; 2]),
            ("Network.getAllCookies", json!({}), [false; 2]),
            ("Network.setExtraHTTPHeaders", json!({}), [false; 2]),
            ("HeapProfiler.takeHeapSnapshot", json!({}), [true, false]),
            ("Profiler.start", json!({}), [true, false]),
            ("Page.navigate", json!({ "url": "http://localhost/" }), [false; 2]),
            ("Page.setDownloadBehavior", json!({ "behavior": "allow" }), [false; 2]),
            ("Browser.grantPermissions", json!({}), [false; 2]),
            ("WebAuthn.disable", json!({}), [false; 2]),
            ("Target.createTarget", json!({}), [false; 2]),
            ("Target.setAutoAttach", json!({}), [false; 2]),
            ("Fetch.enable", json!({}), [false; 2]),
            ("Storage.getCookies", json!({}), [false; 2]),
            ("DOM.setFileInputFiles", json!({}), [false; 2]),
            ("Security.setIgnoreCertificateErrors", json!({ "ignore": true }), [false; 2]),
            ("", json!({}), [false; 2]),
        ] {
            let m = json!({ "id": 1, "method": method, "params": params });
            assert_eq!([Local.tool(&m, true).is_ok(), Web.tool(&m, true).is_ok()], may, "{m}");
            // A page the agent doesn't use has what a website has.
            assert_eq!([Local.tool(&m, false).is_ok(), Web.tool(&m, false).is_ok()], [may[1]; 2], "{m}");
        }
        assert!(
            Local
                .tool(&json!({ "id": 1, "method": "Page.captureScreenshot", "sessionId": "s" }), true)
                .is_err()
        );
        assert!(Local.tool(&json!({ "method": "Page.captureScreenshot" }), true).is_err());
        assert!(
            Local
                .tool(&json!({ "id": OURS, "method": "Page.captureScreenshot" }), true)
                .is_err()
        );
    }

    #[test]
    fn what_the_app_hears_of_them() {
        // The message, then: from a page the agent uses, from another.
        for (message, may) in [
            (r#"{"id":4,"result":{}}"#, [true, true]),
            (r#"{"method":"Network.requestWillBeSent","params":{}}"#, [true, false]),
            (
                r#"{"method":"HeapProfiler.addHeapSnapshotChunk","params":{"chunk":"x"}}"#,
                [true, false],
            ),
            // The real headers, with their cookies.
            (r#"{"method":"Network.requestWillBeSentExtraInfo","params":{}}"#, [false; 2]),
            (r#"{"method":"Network.responseReceivedExtraInfo","params":{}}"#, [false; 2]),
            (r#"{"method":"Network.webSocketFrameReceived","params":{}}"#, [false; 2]),
            (r#"{"method":"Runtime.consoleAPICalled","params":{}}"#, [false; 2]),
            (r#"{"params":{},"method":"Network.loadingFinished"}"#, [false; 2]),
            ("", [false; 2]),
        ] {
            assert_eq!(
                [heard(message.as_bytes(), true), heard(message.as_bytes(), false)],
                may,
                "{message}"
            );
        }
    }

    #[test]
    fn a_script_runs_only_in_a_world_that_was_made_for_the_page_that_is_there() {
        let run = |n: u64| json!({ "id": 9, "method": "Runtime.evaluate", "params": { "contextId": n } });
        let make = json!({ "id": 5, "method": "Page.createIsolatedWorld" });
        let mut worlds = Worlds::default();
        assert!(worlds.sent(&run(2)).is_err(), "the page's own");
        worlds.sent(&make).unwrap();
        // Another answer, news, one that failed.
        for other in [
            r#"{"id":6,"result":{"executionContextId":2}}"#,
            r#"{"method":"x","params":{"executionContextId":2}}"#,
            "{",
        ] {
            worlds.answered(other.as_bytes());
        }
        assert!(worlds.sent(&run(2)).is_err());
        worlds.answered(br#"{"id":5,"result":{"executionContextId":3}}"#);
        assert_eq!([2, 3, 4].map(|n| worlds.sent(&run(n)).is_ok()), [false, true, false]);
        worlds.answered(br#"{"id":5,"result":{"executionContextId":2}}"#);
        assert!(worlds.sent(&run(2)).is_err(), "one answer for each");
        worlds.sent(&make).unwrap();
        worlds.left();
        worlds.answered(br#"{"id":5,"result":{"executionContextId":2}}"#);
        assert_eq!([2, 3].map(|n| worlds.sent(&run(n)).is_ok()), [false, false], "gone with the page");
    }

    #[test]
    fn a_site_is_the_whole_origin() {
        assert_eq!(site("http://localhost:3000/a?b#c"), "http://localhost:3000");
        assert_ne!(site("http://localhost:3000/"), site("http://localhost:3001/"));
        assert_ne!(site("http://a.example/"), site("https://a.example/"));
    }
}
