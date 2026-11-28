//! `ngtr-input`: the input half of NeuralGTR's screen control (docs/product/desktop.md#screen-control). The app's main
//! process starts it while screen control runs and sends it one JSON request per line on stdin; it answers one JSON
//! line each on stdout. It clicks, types, scrolls and presses keys with the system's own input APIs (Quartz events on
//! macOS, SendInput on Windows, XTest on X11, the RemoteDesktop portal on Wayland), and says which app owns the window
//! at a point or has the keyboard.
//!
//! The main process decides what is allowed (it asks the user per app); this helper is the last check before an event
//! is posted: every click, scroll, key and typing names the process id the main process approved, and the helper
//! looks again right before posting. If another app is there now, or the window is NeuralGTR's own (its approval
//! dialogs), nothing is posted.

mod keys;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
mod portal;
#[cfg(target_os = "windows")]
mod win;
#[cfg(target_os = "linux")]
mod x11;

use std::io::{BufRead, Write};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// The app that owns a window, as the backend sees it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppInfo {
    pub pid: u32,
    /// The app's name (macOS bundle name, the program's file name, or X11's WM_CLASS).
    pub name: String,
    /// The program's full path, when the system tells it.
    pub path: String,
    /// The window's id (CGWindowID, HWND, X11 window), 0 for "the focused app".
    pub window: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Button {
    Left,
    Right,
    Middle,
}

pub trait Backend {
    fn name(&self) -> &'static str;
    /// Whether the app may post input (macOS: Accessibility granted). `prompt` asks the system to show its prompt.
    fn trusted(&mut self, prompt: bool) -> bool;
    /// Whether the app may take screenshots (macOS: Screen Recording). `prompt` asks the system, which also lists the
    /// app in System Settings → Screen Recording (without it there is nothing there to switch on). Elsewhere, yes.
    fn may_record(&mut self, _prompt: bool) -> bool {
        true
    }
    /// False where the system doesn't say which app is where (Wayland): the main process then asks per action.
    fn identifies_apps(&self) -> bool {
        true
    }
    /// The topmost window containing the point, skipping the given windows (the app's own glow overlay).
    fn at(&mut self, x: f64, y: f64, skip: &[u64]) -> Result<Option<AppInfo>, String>;
    /// The app that has the keyboard.
    fn front(&mut self) -> Result<Option<AppInfo>, String>;
    /// Starts the input session where the system asks first (the Wayland portal); a no-op elsewhere.
    fn start(&mut self) -> Result<(), String> {
        Ok(())
    }
    /// `fx`, `fy`: the same point as a fraction of its screen, for backends that place by screen (the portal).
    fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String>;
    fn scroll(&mut self, p: Point, dx: i32, dy: i32) -> Result<(), String>;
    fn key(&mut self, combo: &keys::Combo) -> Result<(), String>;
    fn type_text(&mut self, text: &str) -> Result<(), String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub fx: f64,
    #[serde(default)]
    pub fy: f64,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum Request {
    Hello {
        #[serde(default)]
        prompt: bool,
    },
    Record {
        #[serde(default)]
        prompt: bool,
    },
    Start,
    At {
        x: f64,
        y: f64,
        #[serde(default)]
        skip: Vec<u64>,
    },
    Front,
    Click {
        #[serde(flatten)]
        at: Point,
        button: Button,
        #[serde(default = "one")]
        count: u32,
        pid: Option<u32>,
        #[serde(default)]
        skip: Vec<u64>,
    },
    Scroll {
        #[serde(flatten)]
        at: Point,
        #[serde(default)]
        dx: i32,
        #[serde(default)]
        dy: i32,
        pid: Option<u32>,
        #[serde(default)]
        skip: Vec<u64>,
    },
    Key {
        keys: String,
        pid: Option<u32>,
    },
    Type {
        text: String,
        pid: Option<u32>,
    },
}

fn one() -> u32 {
    1
}

/// A request line longer than this is refused (typing is capped well below it by the app).
const MAX_LINE: usize = 100_000;
/// Scroll steps per call, either way.
const MAX_SCROLL: i32 = 50;

/// The app a point action or a key action would reach must be the one the main process approved.
fn check(b: &mut dyn Backend, found: Option<AppInfo>, pid: Option<u32>, parent: u32) -> Result<(), String> {
    if !b.identifies_apps() {
        // The main process asked the user about this very action (it can't know the app here).
        return Ok(());
    }
    let pid = pid.ok_or("No approved app was named for this action.")?;
    let found = found.ok_or("There's no app window there.")?;
    if found.pid == parent || found.pid == std::process::id() {
        return Err("That's NeuralGTR's own window: screen control can't click or type there.".into());
    }
    if found.pid != pid {
        return Err(format!(
            "{} is there now, not the app that was approved. Take a new screenshot.",
            found.name
        ));
    }
    Ok(())
}

fn handle(b: &mut dyn Backend, req: Request, parent: u32) -> Result<Value, String> {
    match req {
        Request::Hello { prompt } => Ok(json!({ "backend": b.name(), "trusted": b.trusted(prompt), "identifies": b.identifies_apps() })),
        Request::Record { prompt } => Ok(json!({ "allowed": b.may_record(prompt) })),
        Request::Start => b.start().map(|_| json!({})),
        Request::At { x, y, skip } => Ok(json!({ "app": b.at(x, y, &skip)? })),
        Request::Front => Ok(json!({ "app": b.front()? })),
        Request::Click {
            at,
            button,
            count,
            pid,
            skip,
        } => {
            if !(1..=3).contains(&count) {
                return Err("count must be 1, 2 or 3.".into());
            }
            let found = if b.identifies_apps() { b.at(at.x, at.y, &skip)? } else { None };
            check(b, found, pid, parent)?;
            b.click(at, button, count).map(|_| json!({}))
        }
        Request::Scroll { at, dx, dy, pid, skip } => {
            let found = if b.identifies_apps() { b.at(at.x, at.y, &skip)? } else { None };
            check(b, found, pid, parent)?;
            b.scroll(at, dx.clamp(-MAX_SCROLL, MAX_SCROLL), dy.clamp(-MAX_SCROLL, MAX_SCROLL))
                .map(|_| json!({}))
        }
        Request::Key { keys, pid } => {
            let combo = keys::parse(&keys)?;
            let found = if b.identifies_apps() { b.front()? } else { None };
            check(b, found, pid, parent)?;
            b.key(&combo).map(|_| json!({}))
        }
        Request::Type { text, pid } => {
            let found = if b.identifies_apps() { b.front()? } else { None };
            check(b, found, pid, parent)?;
            b.type_text(&text).map(|_| json!({}))
        }
    }
}

fn answer(b: &mut dyn Backend, line: &str, parent: u32) -> Value {
    if line.len() > MAX_LINE {
        return json!({ "ok": false, "error": "Request too long." });
    }
    match serde_json::from_str::<Request>(line)
        .map_err(|e| format!("Bad request: {e}"))
        .and_then(|r| handle(b, r, parent))
    {
        Ok(Value::Object(mut m)) => {
            m.insert("ok".into(), Value::Bool(true));
            Value::Object(m)
        }
        Ok(v) => json!({ "ok": true, "value": v }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

fn backend() -> Result<Box<dyn Backend>, String> {
    #[cfg(target_os = "macos")]
    return Ok(Box::new(mac::Quartz::new()));
    #[cfg(target_os = "windows")]
    return Ok(Box::new(win::Win32::new()));
    #[cfg(target_os = "linux")]
    return if portal::is_wayland() {
        Ok(Box::new(portal::Portal::new()?))
    } else {
        Ok(Box::new(x11::X11::new()?))
    };
    #[allow(unreachable_code)]
    Err("Screen control isn't available on this system.".into())
}

#[cfg(unix)]
fn parent_pid() -> u32 {
    std::os::unix::process::parent_id()
}

#[cfg(windows)]
fn parent_pid() -> u32 {
    win::parent_pid()
}

fn main() {
    let mut b = match backend() {
        Ok(b) => b,
        Err(e) => {
            println!("{}", json!({ "ok": false, "error": e }));
            std::process::exit(1);
        }
    };
    let parent = parent_pid();
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = answer(b.as_mut(), &line, parent);
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A screen with two windows: TextEdit (pid 10) on the left half, NeuralGTR (pid 1, the parent) on the right.
    #[derive(Default)]
    struct Fake {
        front: u32,
        posted: Vec<String>,
        wayland: bool,
    }

    impl Backend for Fake {
        fn name(&self) -> &'static str {
            "fake"
        }
        fn trusted(&mut self, _prompt: bool) -> bool {
            true
        }
        fn identifies_apps(&self) -> bool {
            !self.wayland
        }
        fn at(&mut self, x: f64, _y: f64, skip: &[u64]) -> Result<Option<AppInfo>, String> {
            // Window 99 is the glow overlay over everything.
            if !skip.contains(&99) {
                return Ok(Some(AppInfo {
                    pid: 1,
                    name: "NeuralGTR".into(),
                    path: String::new(),
                    window: 99,
                }));
            }
            Ok(Some(if x < 500.0 {
                AppInfo {
                    pid: 10,
                    name: "TextEdit".into(),
                    path: String::new(),
                    window: 5,
                }
            } else {
                AppInfo {
                    pid: 1,
                    name: "NeuralGTR".into(),
                    path: String::new(),
                    window: 6,
                }
            }))
        }
        fn front(&mut self) -> Result<Option<AppInfo>, String> {
            Ok(Some(AppInfo {
                pid: self.front,
                name: format!("app {}", self.front),
                path: String::new(),
                window: 0,
            }))
        }
        fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String> {
            self.posted.push(format!("click {} {} {button:?} {count}", p.x, p.y));
            Ok(())
        }
        fn scroll(&mut self, _p: Point, dx: i32, dy: i32) -> Result<(), String> {
            self.posted.push(format!("scroll {dx} {dy}"));
            Ok(())
        }
        fn key(&mut self, combo: &keys::Combo) -> Result<(), String> {
            self.posted.push(format!("key {combo:?}"));
            Ok(())
        }
        fn type_text(&mut self, text: &str) -> Result<(), String> {
            self.posted.push(format!("type {text}"));
            Ok(())
        }
    }

    #[test]
    fn posts_only_into_the_approved_app() {
        // (request, front app, posted?)
        let cases: &[(&str, u32, bool)] = &[
            (r#"{"op":"click","x":100,"y":100,"button":"left","pid":10,"skip":[99]}"#, 10, true),
            // Another app is there now.
            (r#"{"op":"click","x":100,"y":100,"button":"left","pid":11,"skip":[99]}"#, 10, false),
            // NeuralGTR's own window (its approval dialog), even if the main process named it.
            (r#"{"op":"click","x":700,"y":100,"button":"left","pid":1,"skip":[99]}"#, 10, false),
            // The overlay wasn't skipped, so the topmost window is NeuralGTR's.
            (r#"{"op":"click","x":100,"y":100,"button":"left","pid":10}"#, 10, false),
            // No approved app named.
            (r#"{"op":"click","x":100,"y":100,"button":"left","skip":[99]}"#, 10, false),
            (
                r#"{"op":"click","x":100,"y":100,"button":"left","count":4,"pid":10,"skip":[99]}"#,
                10,
                false,
            ),
            (r#"{"op":"scroll","x":100,"y":100,"dy":-3,"pid":10,"skip":[99]}"#, 10, true),
            (r#"{"op":"type","text":"hi","pid":10}"#, 10, true),
            // The keyboard moved to another app since the approval.
            (r#"{"op":"type","text":"hi","pid":10}"#, 12, false),
            (r#"{"op":"key","keys":"cmd+s","pid":10}"#, 10, true),
            (r#"{"op":"key","keys":"cmd+banana","pid":10}"#, 10, false),
            (r#"{"op":"key","keys":"cmd+s","pid":1}"#, 1, false),
            (r#"{"op":"drag","x":1}"#, 10, false),
            ("not json", 10, false),
        ];
        for (line, front, posted) in cases {
            let mut b = Fake {
                front: *front,
                ..Default::default()
            };
            let r = answer(&mut b, line, 1);
            assert_eq!(r["ok"], json!(*posted), "{line}: {r}");
            assert_eq!(!b.posted.is_empty(), *posted, "{line}");
            if !posted {
                assert!(r["error"].as_str().is_some_and(|e| !e.is_empty()), "{line}");
            }
        }
    }

    #[test]
    fn wayland_trusts_the_per_action_question() {
        let mut b = Fake {
            wayland: true,
            ..Default::default()
        };
        let r = answer(
            &mut b,
            r#"{"op":"click","x":1,"y":2,"fx":0.1,"fy":0.2,"button":"right","count":2,"pid":null}"#,
            1,
        );
        assert_eq!(r["ok"], json!(true), "{r}");
        assert_eq!(b.posted, vec!["click 1 2 Right 2"]);
    }

    #[test]
    fn scroll_is_capped() {
        let mut b = Fake {
            front: 10,
            ..Default::default()
        };
        answer(
            &mut b,
            r#"{"op":"scroll","x":1,"y":1,"dx":9999,"dy":-9999,"pid":10,"skip":[99]}"#,
            1,
        );
        assert_eq!(b.posted, vec!["scroll 50 -50"]);
    }

    #[test]
    fn tells_where_apps_are() {
        let mut b = Fake {
            front: 10,
            ..Default::default()
        };
        let r = answer(&mut b, r#"{"op":"at","x":10,"y":10,"skip":[99]}"#, 1);
        assert_eq!(r["app"]["name"], json!("TextEdit"));
        let r = answer(&mut b, r#"{"op":"hello"}"#, 1);
        assert_eq!(r, json!({ "ok": true, "backend": "fake", "trusted": true, "identifies": true }));
        // Where the system has no Screen Recording permission, recording is always allowed.
        let r = answer(&mut b, r#"{"op":"record","prompt":true}"#, 1);
        assert_eq!(r, json!({ "ok": true, "allowed": true }));
    }
}
