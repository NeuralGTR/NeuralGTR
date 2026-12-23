//! Linux on X11: XTest for input, the window manager's stacking list (_NET_CLIENT_LIST_STACKING) for which app is
//! where, and _NET_ACTIVE_WINDOW for which app has the keyboard. Characters the keyboard map lacks are typed through a
//! spare keycode that is mapped for the moment and put back, the way xdotool does it.
//!
//! Background control of one app (docs/product/code.md#background-app-control) sends the events to that window
//! (XSendEvent, as `xdotool --window` does) instead of through XTest, so the pointer and the keyboard stay the user's.
//! Some apps ignore events sent this way (they're marked as sent); the screen tools remain for those. Only characters
//! on the keyboard map can be typed this way, since borrowing a keycode would change the user's own keyboard.

use std::thread::sleep;
use std::time::Duration;

use x11rb::connection::Connection;
use x11rb::protocol::xproto::{
    AtomEnum, BUTTON_PRESS_EVENT, BUTTON_RELEASE_EVENT, ButtonPressEvent, ClientMessageEvent, ConnectionExt as _, EventMask,
    KEY_PRESS_EVENT, KEY_RELEASE_EVENT, KeyButMask, KeyPressEvent, MOTION_NOTIFY_EVENT, MapState, Window,
};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;

use crate::keys::{Combo, Key, Mod, char_keysym, keysym, mod_keysym};
use crate::{AppInfo, Backend, Button, Point, WinInfo};

const STEP: Duration = Duration::from_millis(12);

pub struct X11 {
    conn: RustConnection,
    root: Window,
    min: u8,
    max: u8,
}

fn err(e: impl std::fmt::Display) -> String {
    format!("X11: {e}")
}

impl X11 {
    pub fn new() -> Result<Self, String> {
        let (conn, n) = x11rb::connect(None).map_err(|e| format!("No X11 display: {e}"))?;
        let setup = conn.setup();
        let (root, min, max) = (setup.roots[n].root, setup.min_keycode, setup.max_keycode);
        conn.xtest_get_version(2, 2)
            .map_err(err)?
            .reply()
            .map_err(|_| "The X server has no XTest extension, so input can't be sent.".to_string())?;
        Ok(X11 { conn, root, min, max })
    }

    fn atom(&self, name: &str) -> Result<u32, String> {
        Ok(self
            .conn
            .intern_atom(false, name.as_bytes())
            .map_err(err)?
            .reply()
            .map_err(err)?
            .atom)
    }

    fn windows_prop(&self, win: Window, name: &str) -> Result<Vec<u32>, String> {
        let atom = self.atom(name)?;
        let r = self
            .conn
            .get_property(false, win, atom, AtomEnum::WINDOW, 0, 1 << 16)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        Ok(r.value32().map(|v| v.collect()).unwrap_or_default())
    }

    fn app_of(&self, win: Window) -> Result<Option<AppInfo>, String> {
        let pid_atom = self.atom("_NET_WM_PID")?;
        let r = self
            .conn
            .get_property(false, win, pid_atom, AtomEnum::CARDINAL, 0, 1)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        let Some(pid) = r.value32().and_then(|mut v| v.next()) else {
            return Ok(None);
        };
        let class = self
            .conn
            .get_property(false, win, AtomEnum::WM_CLASS, AtomEnum::STRING, 0, 256)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        let path = std::fs::read_link(format!("/proc/{pid}/exe"))
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        Ok(Some(AppInfo {
            pid,
            name: wm_class(&class.value).unwrap_or_else(|| path.rsplit('/').next().unwrap_or("").to_string()),
            path,
            window: u64::from(win),
        }))
    }

    fn sync(&self) -> Result<(), String> {
        self.conn.get_input_focus().map_err(err)?.reply().map_err(err)?;
        Ok(())
    }

    fn fake(&self, kind: u8, detail: u8, x: i16, y: i16) -> Result<(), String> {
        self.conn.xtest_fake_input(kind, detail, 0, self.root, x, y, 0).map_err(err)?;
        Ok(())
    }

    fn move_to(&self, p: Point) -> Result<(), String> {
        self.fake(MOTION_NOTIFY_EVENT, 0, p.x.round() as i16, p.y.round() as i16)?;
        self.sync()?;
        sleep(STEP);
        Ok(())
    }

    fn mapping(&self) -> Result<(u8, Vec<u32>), String> {
        let r = self
            .conn
            .get_keyboard_mapping(self.min, self.max - self.min + 1)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        Ok((r.keysyms_per_keycode, r.keysyms))
    }

    /// The keycode that makes `sym`, and whether it needs Shift; None when the keyboard map lacks it.
    fn find(&self, map: &(u8, Vec<u32>), sym: u32) -> Option<(u8, bool)> {
        let per = map.0 as usize;
        map.1.chunks(per.max(1)).enumerate().find_map(|(i, syms)| {
            let code = self.min + i as u8;
            if syms.first() == Some(&sym) {
                Some((code, false))
            } else if syms.get(1) == Some(&sym) {
                Some((code, true))
            } else {
                None
            }
        })
    }

    fn tap(&self, code: u8, shift: Option<u8>) -> Result<(), String> {
        if let Some(s) = shift {
            self.fake(KEY_PRESS_EVENT, s, 0, 0)?;
        }
        self.fake(KEY_PRESS_EVENT, code, 0, 0)?;
        self.fake(KEY_RELEASE_EVENT, code, 0, 0)?;
        if let Some(s) = shift {
            self.fake(KEY_RELEASE_EVENT, s, 0, 0)?;
        }
        Ok(())
    }
}

/// The modifier state bits for a combination (Cmd is Ctrl here, as in the rest of screen control).
pub fn mod_state(mods: &[Mod], shift: bool) -> u16 {
    let mut s = if shift { 1 } else { 0 };
    for m in mods {
        s |= match m {
            Mod::Shift => 1,
            Mod::Cmd | Mod::Ctrl => 4,
            Mod::Alt => 8,
            Mod::Meta => 64,
        };
    }
    s
}

impl X11 {
    /// The window's place on the screen and its size, if it is mapped.
    fn frame(&self, win: Window) -> Option<(i32, i32, u32, u32)> {
        let attrs = self.conn.get_window_attributes(win).ok()?.reply().ok()?;
        if attrs.map_state != MapState::VIEWABLE {
            return None;
        }
        let g = self.conn.get_geometry(win).ok()?.reply().ok()?;
        let t = self.conn.translate_coordinates(win, self.root, 0, 0).ok()?.reply().ok()?;
        Some((t.dst_x.into(), t.dst_y.into(), g.width.into(), g.height.into()))
    }

    /// The native app's Pause/Stop bar, if it is at this point: the window manager doesn't know it, so it is in no list, but a
    /// click there would press it.
    fn bar_at(&self, x: i32, y: i32) -> Result<Option<AppInfo>, String> {
        let mark = self.atom(crate::screen::BAR)?;
        for win in self.conn.query_tree(self.root).map_err(err)?.reply().map_err(err)?.children {
            // A window can go at any moment; only the bar has this mark.
            let marked = self.conn.get_property(false, win, mark, AtomEnum::ANY, 0, 1).map_err(err)?.reply();
            if !marked.is_ok_and(|m| m.value_len > 0) {
                continue;
            }
            if let Some((left, top, width, height)) = self.frame(win)
                && (left..left + width as i32).contains(&x)
                && (top..top + height as i32).contains(&y)
            {
                return self.app_of(win);
            }
        }
        Ok(None)
    }

    fn title(&self, win: Window) -> String {
        let (Ok(name), Ok(utf8)) = (self.atom("_NET_WM_NAME"), self.atom("UTF8_STRING")) else {
            return String::new();
        };
        self.conn
            .get_property(false, win, name, utf8, 0, 256)
            .ok()
            .and_then(|c| c.reply().ok())
            .map(|r| String::from_utf8_lossy(&r.value).into_owned())
            .unwrap_or_default()
    }

    /// The deepest child of the window under a screen point, and the point in it.
    fn child_at(&self, top: Window, x: i16, y: i16) -> Result<(Window, i16, i16), String> {
        let mut win = top;
        loop {
            let t = self
                .conn
                .translate_coordinates(self.root, win, x, y)
                .map_err(err)?
                .reply()
                .map_err(err)?;
            if t.child == 0 {
                return Ok((win, t.dst_x, t.dst_y));
            }
            win = t.child;
        }
    }

    fn send_button(&self, win: Window, press: bool, b: u8, at: (i16, i16, i16, i16)) -> Result<(), String> {
        let e = ButtonPressEvent {
            response_type: if press { BUTTON_PRESS_EVENT } else { BUTTON_RELEASE_EVENT },
            detail: b,
            sequence: 0,
            time: x11rb::CURRENT_TIME,
            root: self.root,
            event: win,
            child: 0,
            root_x: at.0,
            root_y: at.1,
            event_x: at.2,
            event_y: at.3,
            state: KeyButMask::default(),
            same_screen: true,
        };
        let mask = if press {
            EventMask::BUTTON_PRESS
        } else {
            EventMask::BUTTON_RELEASE
        };
        self.conn.send_event(true, win, mask, e).map_err(err)?;
        Ok(())
    }

    fn send_key(&self, win: Window, code: u8, state: u16) -> Result<(), String> {
        for press in [true, false] {
            let e = KeyPressEvent {
                response_type: if press { KEY_PRESS_EVENT } else { KEY_RELEASE_EVENT },
                detail: code,
                sequence: 0,
                time: x11rb::CURRENT_TIME,
                root: self.root,
                event: win,
                child: 0,
                root_x: 0,
                root_y: 0,
                event_x: 0,
                event_y: 0,
                state: KeyButMask::from(state),
                same_screen: true,
            };
            let mask = if press { EventMask::KEY_PRESS } else { EventMask::KEY_RELEASE };
            self.conn.send_event(true, win, mask, e).map_err(err)?;
        }
        Ok(())
    }

    /// Where a window's keys go: the toolkit routes them to its focused control from the top-level window.
    fn key_target(&self, w: &WinInfo) -> Window {
        w.app.window as Window
    }
}

/// WM_CLASS is "instance\0Class\0": the class names the app.
pub fn wm_class(raw: &[u8]) -> Option<String> {
    let mut parts = raw.split(|b| *b == 0).filter(|p| !p.is_empty());
    let first = parts.next()?;
    Some(String::from_utf8_lossy(parts.next().unwrap_or(first)).into_owned())
}

impl Backend for X11 {
    fn name(&self) -> &'static str {
        "x11"
    }

    fn trusted(&mut self, _prompt: bool) -> bool {
        true
    }

    fn at(&mut self, x: f64, y: f64, skip: &[u64]) -> Result<Option<AppInfo>, String> {
        let (x, y) = (x.round() as i32, y.round() as i32);
        if let Some(bar) = self.bar_at(x, y)? {
            return Ok(Some(bar));
        }
        // Bottom to top; the topmost window containing the point wins.
        for win in self.windows_prop(self.root, "_NET_CLIENT_LIST_STACKING")?.into_iter().rev() {
            if skip.contains(&u64::from(win)) {
                continue;
            }
            let Ok(attrs) = self.conn.get_window_attributes(win).map_err(err)?.reply() else {
                continue;
            };
            if attrs.map_state != MapState::VIEWABLE {
                continue;
            }
            let Ok(g) = self.conn.get_geometry(win).map_err(err)?.reply() else {
                continue;
            };
            let Ok(t) = self.conn.translate_coordinates(win, self.root, 0, 0).map_err(err)?.reply() else {
                continue;
            };
            let (left, top) = (i32::from(t.dst_x), i32::from(t.dst_y));
            if x >= left && y >= top && x < left + i32::from(g.width) && y < top + i32::from(g.height) {
                return self.app_of(win);
            }
        }
        Ok(None)
    }

    fn front(&mut self) -> Result<Option<AppInfo>, String> {
        match self.windows_prop(self.root, "_NET_ACTIVE_WINDOW")?.first() {
            Some(&w) if w != 0 => self.app_of(w).map(|a| a.map(|a| AppInfo { window: 0, ..a })),
            _ => Ok(None),
        }
    }

    fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String> {
        self.move_to(p)?;
        let b = match button {
            Button::Left => 1,
            Button::Middle => 2,
            Button::Right => 3,
        };
        for _ in 0..count {
            self.fake(BUTTON_PRESS_EVENT, b, 0, 0)?;
            self.fake(BUTTON_RELEASE_EVENT, b, 0, 0)?;
            self.sync()?;
            sleep(STEP);
        }
        Ok(())
    }

    fn scroll(&mut self, p: Point, dx: i32, dy: i32) -> Result<(), String> {
        self.move_to(p)?;
        // Buttons 4/5 scroll up/down, 6/7 left/right.
        for (n, b) in [(dy, if dy > 0 { 5 } else { 4 }), (dx, if dx > 0 { 7 } else { 6 })] {
            for _ in 0..n.unsigned_abs() {
                self.fake(BUTTON_PRESS_EVENT, b, 0, 0)?;
                self.fake(BUTTON_RELEASE_EVENT, b, 0, 0)?;
            }
        }
        self.sync()
    }

    fn key(&mut self, combo: &Combo) -> Result<(), String> {
        let map = self.mapping()?;
        let (sym, shift) = keysym(combo.key);
        let (code, level) = self.find(&map, sym).ok_or("That key isn't on this keyboard.")?;
        let mut mods: Vec<u8> = Vec::new();
        for m in &combo.mods {
            let (c, _) = self.find(&map, mod_keysym(*m)).ok_or("That modifier isn't on this keyboard.")?;
            mods.push(c);
        }
        if shift || level {
            mods.push(self.find(&map, mod_keysym(crate::keys::Mod::Shift)).ok_or("No Shift key.")?.0);
        }
        mods.dedup();
        for m in &mods {
            self.fake(KEY_PRESS_EVENT, *m, 0, 0)?;
        }
        self.tap(code, None)?;
        for m in mods.iter().rev() {
            self.fake(KEY_RELEASE_EVENT, *m, 0, 0)?;
        }
        self.sync()
    }

    fn type_text(&mut self, text: &str) -> Result<(), String> {
        let map = self.mapping()?;
        let shift = self.find(&map, mod_keysym(crate::keys::Mod::Shift)).map(|s| s.0);
        // A keycode with nothing on it, borrowed for characters the map lacks.
        let per = map.0 as usize;
        let spare = map
            .1
            .chunks(per.max(1))
            .rposition(|s| s.iter().all(|k| *k == 0))
            .map(|i| self.min + i as u8);
        let mut borrowed = false;
        for c in text.chars() {
            let sym = if c == '\n' { keysym(Key::Enter).0 } else { char_keysym(c) };
            if let Some((code, level)) = self.find(&map, sym) {
                self.tap(code, if level { shift } else { None })?;
            } else {
                let code = spare.ok_or("The keyboard map has no free key to type this character with.")?;
                self.conn.change_keyboard_mapping(1, code, map.0, &vec![sym; per]).map_err(err)?;
                self.sync()?;
                sleep(Duration::from_millis(20));
                self.tap(code, None)?;
                self.sync()?;
                borrowed = true;
            }
            sleep(Duration::from_millis(4));
        }
        if let (true, Some(code)) = (borrowed, spare) {
            self.conn.change_keyboard_mapping(1, code, map.0, &vec![0; per]).map_err(err)?;
        }
        self.sync()
    }

    fn background(&self) -> bool {
        true
    }

    fn windows(&mut self) -> Result<Vec<WinInfo>, String> {
        let mut list = Vec::new();
        // The stacking list is bottom to top; ours is front to back.
        for win in self.windows_prop(self.root, "_NET_CLIENT_LIST_STACKING")?.into_iter().rev() {
            let Some((x, y, width, height)) = self.frame(win) else { continue };
            if width < 40 || height < 40 {
                continue;
            }
            let Some(app) = self.app_of(win)? else { continue };
            list.push(WinInfo {
                app,
                title: self.title(win),
                x: x.into(),
                y: y.into(),
                width: width.into(),
                height: height.into(),
            });
        }
        Ok(list)
    }

    fn app_click(&mut self, w: &WinInfo, x: f64, y: f64, button: Button, count: u32) -> Result<String, String> {
        let (rx, ry) = (x.round() as i16, y.round() as i16);
        let (win, ex, ey) = self.child_at(w.app.window as Window, rx, ry)?;
        let b = match button {
            Button::Left => 1,
            Button::Middle => 2,
            Button::Right => 3,
        };
        for _ in 0..count {
            self.send_button(win, true, b, (rx, ry, ex, ey))?;
            self.send_button(win, false, b, (rx, ry, ex, ey))?;
        }
        self.sync()?;
        Ok("clicked".into())
    }

    fn show(&mut self, w: &WinInfo) -> Result<(), String> {
        // Ask the window manager to activate it (_NET_ACTIVE_WINDOW, source 2: a pager acting for the user).
        let atom = self.atom("_NET_ACTIVE_WINDOW")?;
        let e = ClientMessageEvent::new(32, w.app.window as Window, atom, [2, x11rb::CURRENT_TIME, 0, 0, 0]);
        self.conn
            .send_event(
                false,
                self.root,
                EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY,
                e,
            )
            .map_err(err)?;
        self.sync()
    }

    fn app_scroll(&mut self, w: &WinInfo, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
        let (rx, ry) = (x.round() as i16, y.round() as i16);
        let (win, ex, ey) = self.child_at(w.app.window as Window, rx, ry)?;
        for (n, b) in [(dy, if dy > 0 { 5 } else { 4 }), (dx, if dx > 0 { 7 } else { 6 })] {
            for _ in 0..n.unsigned_abs() {
                self.send_button(win, true, b, (rx, ry, ex, ey))?;
                self.send_button(win, false, b, (rx, ry, ex, ey))?;
            }
        }
        self.sync()
    }

    fn app_key(&mut self, w: &WinInfo, combo: &Combo) -> Result<(), String> {
        let map = self.mapping()?;
        let (sym, shift) = keysym(combo.key);
        let (code, level) = self.find(&map, sym).ok_or("That key isn't on this keyboard.")?;
        self.send_key(self.key_target(w), code, mod_state(&combo.mods, shift || level))?;
        self.sync()
    }

    fn app_type(&mut self, w: &WinInfo, text: &str) -> Result<(), String> {
        let map = self.mapping()?;
        let target = self.key_target(w);
        // Look every character up first, so nothing is typed when one can't be.
        let mut codes = Vec::new();
        for c in text.chars() {
            let sym = if c == '\n' { keysym(Key::Enter).0 } else { char_keysym(c) };
            let (code, level) = self.find(&map, sym).ok_or_else(|| {
                format!("\"{c}\" isn't on this keyboard, so it can't be typed in the background. Use screen_type for it.")
            })?;
            codes.push((code, if level { 1 } else { 0 }));
        }
        for (code, state) in codes {
            self.send_key(target, code, state)?;
        }
        self.sync()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modifier_state_bits() {
        assert_eq!(mod_state(&[], false), 0);
        assert_eq!(mod_state(&[], true), 1);
        assert_eq!(mod_state(&[Mod::Cmd, Mod::Shift], false), 5);
        assert_eq!(mod_state(&[Mod::Alt, Mod::Meta], false), 72);
    }

    #[test]
    fn names_apps_by_class() {
        assert_eq!(wm_class(b"gedit\0Gedit\0").as_deref(), Some("Gedit"));
        assert_eq!(wm_class(b"xterm\0").as_deref(), Some("xterm"));
        assert_eq!(wm_class(b""), None);
    }
}
