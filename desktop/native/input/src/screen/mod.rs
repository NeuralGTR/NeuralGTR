//! `ngtr-input --screen`: what screen control shows and sees, for the native app, whose host has no windows of its own
//! (docs/product/desktop-core.md#screen-control). It says which screens and permissions there are, takes the pictures, draws
//! the glow, NeuralGTR's cursor and the Pause/Stop bar, and hears Esc. The Electron app does all of this itself.
//!
//! One JSON request a line on stdin, one answer a line on stdout, in order. What the user does comes between them as
//! `{"event":"pause" | "resume" | "stop"}`. Nothing is decided here: the host asks the user, and it never uses the screen when the
//! glow couldn't be shown, which is an error here and never passed over.

mod draw;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "windows")]
mod win;
#[cfg(target_os = "linux")]
mod x11;
#[cfg(target_os = "linux")]
pub use x11::BAR;

use std::io::{BufRead, Write};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use base64::Engine;
use global_hotkey::hotkey::{Code, HotKey};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use image::{RgbImage, codecs::jpeg::JpegEncoder};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use draw::Pic;

/// How long the cursor glides to a point (desktop/src/code/screen-system.ts, GLIDE_MS).
const GLIDE: Duration = Duration::from_millis(420);
const RIPPLE: Duration = Duration::from_millis(500);
/// Between two looks at the bar and Esc, and two steps of the cursor, while either is there.
const FRAME: Duration = Duration::from_millis(15);
/// A picture's sides are at most this, whatever is asked.
const MAX_SIDE: u32 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// In the units the input takes: points on macOS, physical pixels on Windows and Linux.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Screen {
    pub id: u64,
    pub bounds: Rect,
    /// Without the menu bar, the taskbar and the Dock.
    pub work: Rect,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    Facts,
    /// Has macOS list the app under Accessibility and show its own prompt. Only when the user pressed Open Settings.
    AskAccessibility,
    /// Every screen, or only this window as the system has it, even where others cover it; none larger than this.
    Pictures {
        width: u32,
        height: u32,
        window: Option<u64>,
    },
    /// The glow, the cursor and the bar as they should be now; no screen takes them away.
    Overlay {
        screen: Option<Screen>,
        paused: bool,
        hidden: bool,
    },
    /// The cursor glides to a point of the overlay's screen, or shows a click there.
    Pointer {
        x: f64,
        y: f64,
        click: bool,
    },
    /// While on, Esc is `stop`, whichever app is in front.
    StopKey {
        on: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layer {
    Glow,
    Cursor,
    /// The only one that takes the mouse.
    Bar,
}

/// How large things are drawn: `zoom` screen units for one of our own pixels, `density` picture pixels for a screen unit.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Size {
    pub zoom: f64,
    pub density: f64,
}

pub trait Stage {
    /// The main screen first.
    fn screens(&mut self) -> Result<Vec<Screen>, String>;
    /// macOS's Screen Recording and Accessibility permissions. Looking never shows a prompt.
    fn permissions(&mut self) -> (bool, bool) {
        (true, true)
    }
    fn ask_accessibility(&mut self) {}
    fn shoot_screen(&mut self, screen: &Screen) -> Result<RgbImage, String>;
    fn shoot_window(&mut self, id: u64) -> Result<RgbImage, String>;
    fn size(&mut self, screen: &Screen) -> Size;
    /// Shows a layer with this picture, its top left at a point of the screen. Returns the window's id.
    fn show(&mut self, layer: Layer, x: f64, y: f64, pic: &Pic) -> Result<u64, String>;
    fn place(&mut self, layer: Layer, x: f64, y: f64);
    /// Out of the way for a picture, and back.
    fn hide(&mut self, on: bool);
    fn close(&mut self);
    /// Lets the system's messages through; the clicks on the bar, in picture pixels from its top left.
    fn pump(&mut self) -> Vec<(f64, f64)>;
    /// Esc is taken from every app while on.
    fn stop_key(&mut self, on: bool) -> Result<(), String>;
    fn stop_pressed(&mut self) -> bool;
}

/// Esc, on every system.
#[derive(Default)]
pub struct Esc {
    keys: Option<GlobalHotKeyManager>,
    on: bool,
}

impl Esc {
    pub fn set(&mut self, on: bool) -> Result<(), String> {
        if on == self.on {
            return Ok(());
        }
        let esc = HotKey::new(None, Code::Escape);
        if self.keys.is_none() {
            self.keys = Some(GlobalHotKeyManager::new().map_err(|e| e.to_string())?);
        }
        let Some(keys) = &self.keys else { return Ok(()) };
        if on { keys.register(esc) } else { keys.unregister(esc) }.map_err(|e| e.to_string())?;
        self.on = on;
        Ok(())
    }

    pub fn pressed(&self) -> bool {
        let mut pressed = false;
        while let Ok(e) = GlobalHotKeyEvent::receiver().try_recv() {
            pressed |= e.state == HotKeyState::Pressed;
        }
        // One that was still on its way when the key was given back is the model's own.
        pressed && self.on
    }
}

/// From, to, and since when.
type Glide = ((f64, f64), (f64, f64), Instant);

struct Overlay {
    screen: Screen,
    size: Size,
    paused: bool,
    hidden: bool,
    ids: Vec<u64>,
    /// The cursor, in points of the screen.
    at: (f64, f64),
    glide: Option<Glide>,
    ripple: Option<Instant>,
}

struct Theatre<S> {
    stage: S,
    overlay: Option<Overlay>,
    stop_key: bool,
}

impl<S: Stage> Theatre<S> {
    fn new(stage: S) -> Self {
        Theatre {
            stage,
            overlay: None,
            stop_key: false,
        }
    }

    fn handle(&mut self, req: Request) -> Result<Value, String> {
        match req {
            Request::Facts => {
                let (recording, accessibility) = self.stage.permissions();
                Ok(json!({ "screens": self.stage.screens()?, "recording": recording, "accessibility": accessibility }))
            }
            Request::AskAccessibility => {
                self.stage.ask_accessibility();
                Ok(json!({}))
            }
            Request::Pictures { width, height, window } => {
                // Without the permission macOS would show its own prompt, or give a picture of an empty desktop.
                if !self.stage.permissions().0 {
                    return Err("Screen Recording isn't allowed.".into());
                }
                let mut pictures = Vec::new();
                if let Some(id) = window {
                    pictures.push(picture(id, self.stage.shoot_window(id)?, width, height)?);
                } else {
                    for s in self.stage.screens()? {
                        pictures.push(picture(s.id, self.stage.shoot_screen(&s)?, width, height)?);
                    }
                }
                Ok(json!({ "pictures": pictures }))
            }
            Request::Overlay {
                screen: None,
                paused: _,
                hidden: _,
            } => {
                self.close();
                Ok(json!({ "windows": [] }))
            }
            Request::Overlay {
                screen: Some(screen),
                paused,
                hidden,
            } => {
                let shown = self.show(screen, paused, hidden);
                if shown.is_err() {
                    // Never half of it: a glow without a way to stop, or the other way round.
                    self.close();
                }
                Ok(json!({ "windows": shown? }))
            }
            Request::Pointer { x, y, click } => {
                let o = self.overlay.as_mut().ok_or("The glow isn't shown.")?;
                if click {
                    o.at = (x, y);
                    o.glide = None;
                    o.ripple = Some(Instant::now());
                } else {
                    o.glide = Some((o.at, (x, y), Instant::now()));
                }
                Ok(json!({}))
            }
            Request::StopKey { on } => {
                self.stage.stop_key(on)?;
                self.stop_key = on;
                Ok(json!({}))
            }
        }
    }

    fn show(&mut self, screen: Screen, paused: bool, hidden: bool) -> Result<Vec<u64>, String> {
        let b = screen.bounds;
        // The app counts on the glow being where the pictures are taken.
        if !(b.width >= 1.0 && b.height >= 1.0 && b.width <= 32_768.0 && b.height <= 32_768.0) {
            return Err("That isn't a screen.".into());
        }
        let same = self.overlay.as_ref().is_some_and(|o| o.screen == screen && o.paused == paused);
        if !same {
            let size = self.stage.size(&screen);
            let scale = size.zoom * size.density;
            let moved = self.overlay.as_ref().is_none_or(|o| o.screen != screen);
            let at = match &self.overlay {
                Some(o) if !moved => o.at,
                _ => (b.width / 2.0, b.height / 2.0),
            };
            let glow = draw::glow((b.width * size.density) as u32, (b.height * size.density) as u32, scale, paused);
            let bar = draw::bar(scale, paused);
            let bar_x = screen.work.x + (screen.work.width - f64::from(bar.width) / size.density) / 2.0;
            let (cx, cy) = cursor_at(&screen, size, at);
            let ids = vec![
                self.stage.show(Layer::Glow, b.x, b.y, &glow)?,
                self.stage.show(Layer::Cursor, cx, cy, &draw::cursor(scale, None))?,
            ];
            self.stage
                .show(Layer::Bar, bar_x.round(), screen.work.y + (10.0 * size.zoom).round(), &bar)?;
            self.overlay = Some(Overlay {
                screen,
                size,
                paused,
                hidden: false,
                ids,
                at,
                glide: None,
                ripple: None,
            });
        }
        let o = self.overlay.as_mut().ok_or("The glow isn't shown.")?;
        if o.hidden != hidden {
            self.stage.hide(hidden);
            o.hidden = hidden;
        }
        Ok(o.ids.clone())
    }

    fn close(&mut self) {
        self.stage.close();
        self.overlay = None;
    }

    /// What the user did since the last time, and the cursor's next step.
    fn tick(&mut self) -> Vec<&'static str> {
        let clicks = self.stage.pump();
        let mut events = Vec::new();
        if self.stage.stop_pressed() {
            events.push("stop");
        }
        let Some(o) = self.overlay.as_mut() else { return events };
        let scale = o.size.zoom * o.size.density;
        events.extend(
            clicks
                .into_iter()
                .filter_map(|(x, y)| draw::pressed(x / scale, y / scale, o.paused)),
        );
        if let Some((from, to, since)) = o.glide {
            let t = (since.elapsed().as_secs_f64() / GLIDE.as_secs_f64()).min(1.0);
            let eased = 1.0 - (1.0 - t).powi(3);
            o.at = (from.0 + (to.0 - from.0) * eased, from.1 + (to.1 - from.1) * eased);
            if t >= 1.0 {
                o.glide = None;
            }
            let (x, y) = cursor_at(&o.screen, o.size, o.at);
            self.stage.place(Layer::Cursor, x, y);
        }
        if let Some(since) = o.ripple {
            let t = since.elapsed().as_secs_f64() / RIPPLE.as_secs_f64();
            if t >= 1.0 {
                o.ripple = None;
            }
            let (x, y) = cursor_at(&o.screen, o.size, o.at);
            // While hidden nothing may show: a picture is being taken.
            if !o.hidden {
                let _ = self.stage.show(Layer::Cursor, x, y, &draw::cursor(scale, (t < 1.0).then_some(t)));
            }
        }
        events
    }

    fn busy(&self) -> bool {
        self.overlay.is_some() || self.stop_key
    }

    fn run(&mut self, lines: &Receiver<String>, mut say: impl FnMut(Value) -> bool) {
        loop {
            // With nothing to show or hear there is nothing to look at either.
            let wait = if self.busy() { FRAME } else { Duration::from_secs(3600) };
            let line = match lines.recv_timeout(wait) {
                Ok(line) => Some(line),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            };
            if let Some(line) = line {
                let answer = serde_json::from_str::<Request>(&line)
                    .map_err(|e| format!("Bad request: {e}"))
                    .and_then(|r| self.handle(r));
                let answer = match answer {
                    Ok(mut v) => {
                        v["ok"] = Value::Bool(true);
                        v
                    }
                    Err(e) => json!({ "ok": false, "error": e }),
                };
                if !say(answer) {
                    break;
                }
            }
            if self.busy() && !self.tick().into_iter().all(|e| say(json!({ "event": e }))) {
                break;
            }
        }
        // The app is gone, or stopped listening: nothing stays on the screen.
        let _ = self.stage.stop_key(false);
        self.close();
    }
}

/// The cursor's window, for its tip to be at a point of the screen.
fn cursor_at(screen: &Screen, size: Size, at: (f64, f64)) -> (f64, f64) {
    let tip = draw::TIP * size.zoom;
    (screen.bounds.x + at.0 - tip, screen.bounds.y + at.1 - tip)
}

/// A shot as a JPEG that fits the size asked for, keeping its shape.
fn picture(id: u64, image: RgbImage, width: u32, height: u32) -> Result<Value, String> {
    let (w, h) = image.dimensions();
    if w == 0 || h == 0 {
        return Err("The picture is empty.".into());
    }
    let (max_w, max_h) = (width.clamp(1, MAX_SIDE), height.clamp(1, MAX_SIDE));
    let scale = (f64::from(max_w) / f64::from(w)).min(f64::from(max_h) / f64::from(h)).min(1.0);
    let fit = |side: u32| ((f64::from(side) * scale).round() as u32).max(1);
    let image = if scale < 1.0 {
        image::imageops::thumbnail(&image, fit(w), fit(h))
    } else {
        image
    };
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 80)
        .encode_image(&image)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "id": id, "width": image.width(), "height": image.height(), "jpeg": base64::prelude::BASE64_STANDARD.encode(jpeg) }))
}

fn stage() -> Result<impl Stage, String> {
    #[cfg(target_os = "macos")]
    return mac::Cocoa::new();
    #[cfg(target_os = "windows")]
    return win::Desktop::new();
    #[cfg(target_os = "linux")]
    return x11::Display::new();
}

/// Runs until stdin ends. The windows belong to this thread, as every system wants it.
pub fn main() {
    let stage = match stage() {
        Ok(stage) => stage,
        Err(e) => {
            println!("{}", json!({ "ok": false, "error": e }));
            std::process::exit(1);
        }
    };
    let (send, lines) = channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if !line.trim().is_empty() && send.send(line).is_err() {
                break;
            }
        }
    });
    let mut out = std::io::stdout().lock();
    Theatre::new(stage).run(&lines, |v| writeln!(out, "{v}").and_then(|()| out.flush()).is_ok());
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: &str = r#"{"id":1,"bounds":{"x":0,"y":0,"width":800,"height":600},"work":{"x":0,"y":20,"width":800,"height":580}}"#;

    /// A screen in memory: which layers show, and what the user does.
    #[derive(Default)]
    struct Fake {
        shown: Vec<Layer>,
        places: Vec<(f64, f64)>,
        hidden: bool,
        no_recording: bool,
        /// Showing this layer fails.
        broken: Option<Layer>,
        shots: usize,
        clicks: Vec<(f64, f64)>,
        esc: bool,
        pressed: bool,
    }

    impl Stage for Fake {
        fn screens(&mut self) -> Result<Vec<Screen>, String> {
            Ok(vec![serde_json::from_str(SCREEN).unwrap()])
        }
        fn permissions(&mut self) -> (bool, bool) {
            (!self.no_recording, true)
        }
        fn shoot_screen(&mut self, s: &Screen) -> Result<RgbImage, String> {
            self.shots += 1;
            Ok(RgbImage::new(s.bounds.width as u32 * 2, s.bounds.height as u32 * 2))
        }
        fn shoot_window(&mut self, id: u64) -> Result<RgbImage, String> {
            self.shots += 1;
            if id == 5 {
                Ok(RgbImage::new(30, 20))
            } else {
                Err("It's gone.".into())
            }
        }
        fn size(&mut self, _: &Screen) -> Size {
            Size { zoom: 1.0, density: 2.0 }
        }
        fn show(&mut self, layer: Layer, x: f64, y: f64, _: &Pic) -> Result<u64, String> {
            if self.broken == Some(layer) {
                return Err("no window".into());
            }
            if layer == Layer::Cursor {
                self.places.push((x, y));
            }
            if !self.shown.contains(&layer) {
                self.shown.push(layer);
            }
            Ok(70 + layer as u64)
        }
        fn place(&mut self, _: Layer, x: f64, y: f64) {
            self.places.push((x, y));
        }
        fn hide(&mut self, on: bool) {
            self.hidden = on;
        }
        fn close(&mut self) {
            self.shown.clear();
        }
        fn pump(&mut self) -> Vec<(f64, f64)> {
            std::mem::take(&mut self.clicks)
        }
        fn stop_key(&mut self, on: bool) -> Result<(), String> {
            self.esc = on;
            Ok(())
        }
        fn stop_pressed(&mut self) -> bool {
            std::mem::take(&mut self.pressed)
        }
    }

    /// Sends these lines and ends; what came back.
    fn say(t: &mut Theatre<Fake>, lines: &[String]) -> Vec<Value> {
        let (send, receive) = channel();
        for l in lines {
            send.send(l.clone()).unwrap();
        }
        drop(send);
        let mut said = Vec::new();
        t.run(&receive, |v| {
            said.push(v);
            true
        });
        said
    }

    fn overlay(paused: bool, hidden: bool) -> String {
        format!(r#"{{"op":"overlay","screen":{SCREEN},"paused":{paused},"hidden":{hidden}}}"#)
    }

    fn handle(t: &mut Theatre<Fake>, line: &str) -> Result<Value, String> {
        t.handle(serde_json::from_str(line).unwrap())
    }

    #[test]
    fn shows_all_of_it_or_nothing() {
        for broken in [Layer::Glow, Layer::Cursor, Layer::Bar] {
            let mut t = Theatre::new(Fake {
                broken: Some(broken),
                ..Fake::default()
            });
            assert!(handle(&mut t, &overlay(false, false)).is_err(), "{broken:?}");
            assert!(t.stage.shown.is_empty() && t.overlay.is_none(), "{broken:?}");
        }
        let mut t = Theatre::new(Fake::default());
        // The bar isn't among the windows the pointer goes through.
        assert_eq!(handle(&mut t, &overlay(false, false)), Ok(json!({ "windows": [70, 71] })));
        assert_eq!(t.stage.shown.len(), 3);
        for wrong in ["1e9", "0", "-5"] {
            let line = overlay(true, false).replace("\"width\":800,\"height\":600", &format!("\"width\":{wrong},\"height\":600"));
            assert!(handle(&mut t, &line).is_err(), "{wrong}");
            assert!(t.stage.shown.is_empty(), "{wrong}");
        }
    }

    #[test]
    fn takes_no_picture_without_the_permission() {
        let mut t = Theatre::new(Fake {
            no_recording: true,
            ..Fake::default()
        });
        for window in ["null", "5"] {
            assert!(
                handle(
                    &mut t,
                    &format!(r#"{{"op":"pictures","window":{window},"width":100,"height":100}}"#)
                )
                .is_err()
            );
        }
        assert_eq!(t.stage.shots, 0);
        let mut t = Theatre::new(Fake::default());
        let all = handle(&mut t, r#"{"op":"pictures","width":400,"height":400}"#).unwrap();
        let p = &all["pictures"][0];
        assert_eq!((&p["id"], &p["width"], &p["height"]), (&json!(1), &json!(400), &json!(300)));
        let one = handle(&mut t, r#"{"op":"pictures","width":400,"height":400,"window":5}"#).unwrap();
        // Never made larger than it is.
        assert_eq!((&one["pictures"][0]["id"], &one["pictures"][0]["width"]), (&json!(5), &json!(30)));
        assert!(handle(&mut t, r#"{"op":"pictures","width":400,"height":400,"window":6}"#).is_err());
    }

    #[test]
    fn the_bar_and_esc_are_heard() {
        let mut t = Theatre::new(Fake::default());
        handle(&mut t, &overlay(false, false)).unwrap();
        let [pause, stop] = draw::BUTTONS.map(|(x, w)| ((x + w / 2.0) * 2.0, 40.0));
        t.stage.clicks = vec![(4.0, 4.0), pause, stop];
        assert_eq!(t.tick(), ["pause", "stop"]);
        handle(&mut t, &overlay(true, false)).unwrap();
        t.stage.clicks = vec![pause];
        t.stage.pressed = true;
        assert_eq!(t.tick(), ["stop", "resume"]);
    }

    #[test]
    fn the_cursor_glides_and_is_hidden_with_the_rest() {
        let mut t = Theatre::new(Fake::default());
        assert!(handle(&mut t, r#"{"op":"pointer","x":1,"y":1,"click":false}"#).is_err());
        handle(&mut t, &overlay(false, false)).unwrap();
        handle(&mut t, r#"{"op":"pointer","x":100,"y":50,"click":false}"#).unwrap();
        if let Some((_, _, since)) = t.overlay.as_mut().and_then(|o| o.glide.as_mut()) {
            *since -= GLIDE;
        }
        t.tick();
        assert_eq!(t.stage.places.last(), Some(&(100.0 - draw::TIP, 50.0 - draw::TIP)));
        handle(&mut t, &overlay(false, true)).unwrap();
        handle(&mut t, r#"{"op":"pointer","x":100,"y":50,"click":true}"#).unwrap();
        let shown = t.stage.places.len();
        t.tick();
        assert!(t.stage.hidden && t.stage.places.len() == shown);
    }

    #[test]
    fn nothing_stays_when_the_app_is_gone() {
        let mut t = Theatre::new(Fake::default());
        let said = say(
            &mut t,
            &[
                overlay(false, false),
                r#"{"op":"stop-key","on":true}"#.into(),
                "{}".into(),
                r#"{"op":"type","text":"x"}"#.into(),
            ],
        );
        let ok: Vec<bool> = said.iter().map(|v| v["ok"] == true).collect();
        assert_eq!(ok, [true, true, false, false]);
        assert!(t.stage.shown.is_empty() && !t.stage.esc);
    }
}
