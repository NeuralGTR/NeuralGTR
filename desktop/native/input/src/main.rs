//! `ngtr-input`: the input half of NeuralGTR's screen control (docs/product/code.md#screen-control). The app's main
//! process starts it while screen control runs and sends it one JSON request per line on stdin; it answers one JSON
//! line each on stdout. It clicks, types, scrolls and presses keys with the system's own input APIs (Quartz events on
//! macOS, SendInput on Windows, XTest on X11, the RemoteDesktop portal on Wayland), and says which app owns the window
//! at a point or has the keyboard.
//!
//! The main process decides what is allowed (it asks the user per app); this helper is the last check before an event
//! is posted: every click, scroll, key and typing names the process id the main process approved, and the helper
//! looks again right before posting. If another app is there now, or the window is NeuralGTR's own (its approval
//! dialogs), nothing is posted.
//!
//! It also controls one app in the background (docs/product/code.md#background-app-control): it lists the apps'
//! windows, and clicks, scrolls, types and presses keys in one named window without moving the user's pointer or
//! taking their keyboard (the Accessibility API and events posted to the process on macOS, window messages on Windows,
//! events sent to the window on X11). Each of those names the window and its process, and the helper checks both
//! again right before posting.
//!
//! `ngtr-input --screen` is the other half, for the native app: pictures, the glow, the cursor, the bar and Esc (screen/mod.rs).

mod keys;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
mod portal;
mod screen;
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

/// An app's window, for background control: where it is (in the backend's own units, as `at` takes them) and its title.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WinInfo {
    #[serde(flatten)]
    pub app: AppInfo,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl WinInfo {
    /// A point given as a fraction of the window → the same point on the screen.
    pub fn point(&self, fx: f64, fy: f64) -> (f64, f64) {
        (self.x + fx * self.width, self.y + fy * self.height)
    }
}

/// Where background control isn't possible (Wayland).
pub const NO_BACKGROUND: &str = "Background app control isn't available on this system. Use the screen tools instead.";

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

    // ── Background control of one app's window ──

    /// Whether this backend can use an app's window without the pointer and the keyboard.
    fn background(&self) -> bool {
        false
    }
    /// The apps' normal windows on screen, front to back (also windows covered by others).
    fn windows(&mut self) -> Result<Vec<WinInfo>, String> {
        Err(NO_BACKGROUND.into())
    }
    /// A click at `(x, y)` on the screen, delivered to this window only. Returns how it was done, for the model.
    fn app_click(&mut self, _w: &WinInfo, _x: f64, _y: f64, _button: Button, _count: u32) -> Result<String, String> {
        Err(NO_BACKGROUND.into())
    }
    fn app_scroll(&mut self, _w: &WinInfo, _x: f64, _y: f64, _dx: i32, _dy: i32) -> Result<(), String> {
        Err(NO_BACKGROUND.into())
    }
    fn app_key(&mut self, _w: &WinInfo, _combo: &keys::Combo) -> Result<(), String> {
        Err(NO_BACKGROUND.into())
    }
    fn app_type(&mut self, _w: &WinInfo, _text: &str) -> Result<(), String> {
        Err(NO_BACKGROUND.into())
    }
    /// Brings the window to the front: only when the user asks (the live view's Show window), never for the model.
    fn show(&mut self, _w: &WinInfo) -> Result<(), String> {
        Err(NO_BACKGROUND.into())
    }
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
    Windows,
    #[serde(rename = "app_click")]
    AppClick {
        #[serde(flatten)]
        at: AppAt,
        button: Button,
        #[serde(default = "one")]
        count: u32,
    },
    #[serde(rename = "app_scroll")]
    AppScroll {
        #[serde(flatten)]
        at: AppAt,
        #[serde(default)]
        dx: i32,
        #[serde(default)]
        dy: i32,
    },
    #[serde(rename = "app_key")]
    AppKey {
        #[serde(flatten)]
        to: AppWindow,
        keys: String,
    },
    Show {
        #[serde(flatten)]
        to: AppWindow,
    },
    #[serde(rename = "app_type")]
    AppType {
        #[serde(flatten)]
        to: AppWindow,
        text: String,
    },
}

/// The approved app's process and the window in it.
#[derive(Debug, Clone, Copy, Deserialize)]
struct AppWindow {
    pid: u32,
    window: u64,
}

/// A point in that window, as a fraction of it (the window may have moved since its screenshot).
#[derive(Debug, Clone, Copy, Deserialize)]
struct AppAt {
    pid: u32,
    window: u64,
    fx: f64,
    fy: f64,
}

fn one() -> u32 {
    1
}

/// A request line longer than this is refused (typing is capped well below it by the app).
const MAX_LINE: usize = 100_000;
/// Scroll steps per call, either way.
const MAX_SCROLL: i32 = 50;

/// The app a point action or a key action would reach must be the one the main process approved.
fn check(b: &mut dyn Backend, found: Option<AppInfo>, pid: Option<u32>, own: &[u32]) -> Result<(), String> {
    if !b.identifies_apps() {
        // The main process asked the user about this very action (it can't know the app here).
        return Ok(());
    }
    let pid = pid.ok_or("No approved app was named for this action.")?;
    let found = found.ok_or("There's no app window there.")?;
    if own.contains(&found.pid) {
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

/// The window, as it is now, if it is still there and still the approved app's (and not NeuralGTR's own).
fn window(b: &mut dyn Backend, to: AppWindow, own: &[u32]) -> Result<WinInfo, String> {
    if own.contains(&to.pid) {
        return Err("That's NeuralGTR's own window: it can't be clicked or typed into.".into());
    }
    let w = b
        .windows()?
        .into_iter()
        .find(|w| w.app.window == to.window)
        .ok_or("That window isn't there any more (closed or minimized). Take a new app_screenshot.")?;
    if w.app.pid != to.pid {
        return Err("That window belongs to another app now. Take a new app_screenshot.".into());
    }
    Ok(w)
}

fn window_at(b: &mut dyn Backend, at: AppAt, own: &[u32]) -> Result<(WinInfo, f64, f64), String> {
    if !(0.0..1.0).contains(&at.fx) || !(0.0..1.0).contains(&at.fy) {
        return Err("That point is outside the window.".into());
    }
    let w = window(
        b,
        AppWindow {
            pid: at.pid,
            window: at.window,
        },
        own,
    )?;
    let (x, y) = w.point(at.fx, at.fy);
    Ok((w, x, y))
}

fn handle(b: &mut dyn Backend, req: Request, own: &[u32]) -> Result<Value, String> {
    match req {
        Request::Hello { prompt } => Ok(
            json!({ "backend": b.name(), "trusted": b.trusted(prompt), "identifies": b.identifies_apps(), "background": b.background() }),
        ),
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
            check(b, found, pid, own)?;
            b.click(at, button, count).map(|_| json!({}))
        }
        Request::Scroll { at, dx, dy, pid, skip } => {
            let found = if b.identifies_apps() { b.at(at.x, at.y, &skip)? } else { None };
            check(b, found, pid, own)?;
            b.scroll(at, dx.clamp(-MAX_SCROLL, MAX_SCROLL), dy.clamp(-MAX_SCROLL, MAX_SCROLL))
                .map(|_| json!({}))
        }
        Request::Key { keys, pid } => {
            let combo = keys::parse(&keys)?;
            let found = if b.identifies_apps() { b.front()? } else { None };
            check(b, found, pid, own)?;
            b.key(&combo).map(|_| json!({}))
        }
        Request::Type { text, pid } => {
            let found = if b.identifies_apps() { b.front()? } else { None };
            check(b, found, pid, own)?;
            b.type_text(&text).map(|_| json!({}))
        }
        Request::Windows => {
            let list: Vec<WinInfo> = b.windows()?.into_iter().filter(|w| !own.contains(&w.app.pid)).collect();
            Ok(json!({ "windows": list }))
        }
        Request::AppClick { at, button, count } => {
            if !(1..=3).contains(&count) {
                return Err("count must be 1, 2 or 3.".into());
            }
            let (w, x, y) = window_at(b, at, own)?;
            b.app_click(&w, x, y, button, count).map(|how| json!({ "how": how }))
        }
        Request::AppScroll { at, dx, dy } => {
            let (w, x, y) = window_at(b, at, own)?;
            b.app_scroll(&w, x, y, dx.clamp(-MAX_SCROLL, MAX_SCROLL), dy.clamp(-MAX_SCROLL, MAX_SCROLL))
                .map(|_| json!({}))
        }
        Request::AppKey { to, keys } => {
            let combo = keys::parse(&keys)?;
            let w = window(b, to, own)?;
            b.app_key(&w, &combo).map(|_| json!({}))
        }
        Request::Show { to } => {
            let w = window(b, to, own)?;
            b.show(&w).map(|_| json!({}))
        }
        Request::AppType { to, text } => {
            let w = window(b, to, own)?;
            b.app_type(&w, &text).map(|_| json!({}))
        }
    }
}

fn answer(b: &mut dyn Backend, line: &str, own: &[u32]) -> Value {
    if line.len() > MAX_LINE {
        return json!({ "ok": false, "error": "Request too long." });
    }
    match serde_json::from_str::<Request>(line)
        .map_err(|e| format!("Bad request: {e}"))
        .and_then(|r| handle(b, r, own))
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

/// NeuralGTR's own processes, whose windows are never listed, clicked or typed into: this helper, the program that started
/// it, and others named with `--app <process id>`: the native app, whose windows aren't its host's, and the program that draws
/// the Pause/Stop bar for it.
fn own_pids(mut args: impl Iterator<Item = String>, parent: u32) -> Result<Vec<u32>, String> {
    let mut own = vec![std::process::id(), parent];
    while let Some(arg) = args.next() {
        // Without the app's process this helper couldn't tell its windows from others: better none at all.
        let pid = args.next().filter(|_| arg == "--app").and_then(|pid| pid.parse().ok());
        own.push(pid.ok_or("ngtr-input takes only `--app <process id>`.")?);
    }
    Ok(own)
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--screen") {
        return screen::main();
    }
    let started = own_pids(std::env::args().skip(1), parent_pid()).and_then(|own| Ok((own, backend()?)));
    let (own, mut b) = match started {
        Ok(started) => started,
        Err(e) => {
            println!("{}", json!({ "ok": false, "error": e }));
            std::process::exit(1);
        }
    };
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = answer(b.as_mut(), &line, &own);
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: &[u32] = &[1];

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
        fn background(&self) -> bool {
            !self.wayland
        }
        fn windows(&mut self) -> Result<Vec<WinInfo>, String> {
            if self.wayland {
                return Err(NO_BACKGROUND.into());
            }
            let win = |pid: u32, name: &str, window: u64, x: f64| WinInfo {
                app: AppInfo {
                    pid,
                    name: name.into(),
                    path: String::new(),
                    window,
                },
                title: format!("{name} window"),
                x,
                y: 100.0,
                width: 400.0,
                height: 200.0,
            };
            Ok(vec![
                win(1, "NeuralGTR", 6, 500.0),
                win(10, "TextEdit", 5, 0.0),
                win(11, "Notes", 7, 100.0),
            ])
        }
        fn app_click(&mut self, w: &WinInfo, x: f64, y: f64, button: Button, count: u32) -> Result<String, String> {
            self.posted.push(format!("app_click {} {x} {y} {button:?} {count}", w.app.window));
            Ok("pressed".into())
        }
        fn app_scroll(&mut self, w: &WinInfo, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
            self.posted.push(format!("app_scroll {} {x} {y} {dx} {dy}", w.app.window));
            Ok(())
        }
        fn app_key(&mut self, w: &WinInfo, combo: &keys::Combo) -> Result<(), String> {
            self.posted.push(format!("app_key {} {combo:?}", w.app.window));
            Ok(())
        }
        fn app_type(&mut self, w: &WinInfo, text: &str) -> Result<(), String> {
            self.posted.push(format!("app_type {} {text}", w.app.window));
            Ok(())
        }
        fn show(&mut self, w: &WinInfo) -> Result<(), String> {
            self.posted.push(format!("show {}", w.app.window));
            Ok(())
        }
    }

    #[test]
    fn background_control_reaches_only_the_named_window() {
        // (request, posted)
        let cases: &[(&str, Option<&str>)] = &[
            (
                r#"{"op":"app_click","pid":10,"window":5,"fx":0.5,"fy":0.25,"button":"left"}"#,
                Some("app_click 5 200 150 Left 1"),
            ),
            (
                r#"{"op":"app_click","pid":11,"window":7,"fx":0,"fy":0,"button":"right","count":2}"#,
                Some("app_click 7 100 100 Right 2"),
            ),
            // The window is another app's now.
            (r#"{"op":"app_click","pid":11,"window":5,"fx":0.5,"fy":0.5,"button":"left"}"#, None),
            // The window is gone.
            (r#"{"op":"app_click","pid":10,"window":42,"fx":0.5,"fy":0.5,"button":"left"}"#, None),
            // NeuralGTR's own window, even when named with its own pid.
            (r#"{"op":"app_click","pid":1,"window":6,"fx":0.5,"fy":0.5,"button":"left"}"#, None),
            // Outside the window.
            (r#"{"op":"app_click","pid":10,"window":5,"fx":1,"fy":0.5,"button":"left"}"#, None),
            (r#"{"op":"app_click","pid":10,"window":5,"fx":-0.1,"fy":0.5,"button":"left"}"#, None),
            (
                r#"{"op":"app_click","pid":10,"window":5,"fx":0.5,"fy":0.5,"button":"left","count":4}"#,
                None,
            ),
            // No window named.
            (r#"{"op":"app_click","pid":10,"fx":0.5,"fy":0.5,"button":"left"}"#, None),
            (
                r#"{"op":"app_scroll","pid":10,"window":5,"fx":0.5,"fy":0.5,"dy":999}"#,
                Some("app_scroll 5 200 200 0 50"),
            ),
            (r#"{"op":"app_type","pid":10,"window":5,"text":"hi"}"#, Some("app_type 5 hi")),
            (r#"{"op":"app_type","pid":1,"window":6,"text":"hi"}"#, None),
            (
                r#"{"op":"app_key","pid":11,"window":7,"keys":"cmd+s"}"#,
                Some("app_key 7 Combo { mods: [Cmd], key: Char('s') }"),
            ),
            (r#"{"op":"app_key","pid":11,"window":7,"keys":"cmd+banana"}"#, None),
            (r#"{"op":"app_key","pid":10,"window":7,"keys":"cmd+s"}"#, None),
            (r#"{"op":"show","pid":11,"window":7}"#, Some("show 7")),
            (r#"{"op":"show","pid":1,"window":6}"#, None),
            (r#"{"op":"show","pid":10,"window":7}"#, None),
        ];
        for (line, posted) in cases {
            let mut b = Fake::default();
            let r = answer(&mut b, line, OWN);
            assert_eq!(r["ok"], json!(posted.is_some()), "{line}: {r}");
            assert_eq!(b.posted.first().map(String::as_str), *posted, "{line}");
            if posted.is_none() {
                assert!(r["error"].as_str().is_some_and(|e| !e.is_empty()), "{line}");
            }
        }
    }

    #[test]
    fn lists_windows_without_neuralgtrs_own() {
        let mut b = Fake::default();
        let r = answer(&mut b, r#"{"op":"windows"}"#, OWN);
        let names: Vec<&str> = r["windows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["TextEdit", "Notes"]);
        assert_eq!(r["windows"][0]["window"], json!(5));
        assert_eq!(r["windows"][0]["width"], json!(400.0));
        // Wayland has no background control: it says so, and hello tells the main process not to offer it.
        let mut b = Fake {
            wayland: true,
            ..Default::default()
        };
        assert_eq!(answer(&mut b, r#"{"op":"windows"}"#, OWN)["ok"], json!(false));
        assert_eq!(answer(&mut b, r#"{"op":"hello"}"#, OWN)["background"], json!(false));
    }

    /// The native app starts its host, and the host this helper: the windows are the app's, the parent has none.
    #[test]
    fn the_apps_own_windows_are_refused_when_another_program_started_the_helper() {
        let args = |a: &[&str]| own_pids(a.iter().map(ToString::to_string).collect::<Vec<_>>().into_iter(), 1);
        let own = args(&["--app", "11"]).unwrap();
        let mut b = Fake::default();
        let r = answer(&mut b, r#"{"op":"windows"}"#, &own);
        assert_eq!(r["windows"].as_array().unwrap().len(), 1, "{r}");
        for line in [
            r#"{"op":"app_click","pid":11,"window":7,"fx":0,"fy":0,"button":"left"}"#,
            r#"{"op":"app_type","pid":11,"window":7,"text":"hi"}"#,
        ] {
            assert_eq!(answer(&mut b, line, &own)["ok"], json!(false), "{line}");
        }
        let mut front = Fake {
            front: 11,
            ..Default::default()
        };
        assert_eq!(
            answer(&mut front, r#"{"op":"type","text":"hi","pid":11}"#, &own)["ok"],
            json!(false)
        );
        assert!(b.posted.is_empty() && front.posted.is_empty());
        for bad in [&["--app"][..], &["--app", "me"], &["--other", "11"]] {
            assert!(args(bad).is_err(), "{bad:?}");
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
            let r = answer(&mut b, line, OWN);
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
            OWN,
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
            OWN,
        );
        assert_eq!(b.posted, vec!["scroll 50 -50"]);
    }

    #[test]
    fn tells_where_apps_are() {
        let mut b = Fake {
            front: 10,
            ..Default::default()
        };
        let r = answer(&mut b, r#"{"op":"at","x":10,"y":10,"skip":[99]}"#, OWN);
        assert_eq!(r["app"]["name"], json!("TextEdit"));
        let r = answer(&mut b, r#"{"op":"hello"}"#, OWN);
        assert_eq!(
            r,
            json!({ "ok": true, "backend": "fake", "trusted": true, "identifies": true, "background": true })
        );
        // Where the system has no Screen Recording permission, recording is always allowed.
        let r = answer(&mut b, r#"{"op":"record","prompt":true}"#, OWN);
        assert_eq!(r, json!({ "ok": true, "allowed": true }));
    }
}
