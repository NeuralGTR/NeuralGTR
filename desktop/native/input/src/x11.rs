//! Linux on X11: XTest for input, the window manager's stacking list (_NET_CLIENT_LIST_STACKING) for which app is
//! where, and _NET_ACTIVE_WINDOW for which app has the keyboard. Characters the keyboard map lacks are typed through a
//! spare keycode that is mapped for the moment and put back, the way xdotool does it.

use std::thread::sleep;
use std::time::Duration;

use x11rb::connection::Connection;
use x11rb::protocol::xproto::{
    AtomEnum, BUTTON_PRESS_EVENT, BUTTON_RELEASE_EVENT, ConnectionExt as _, KEY_PRESS_EVENT, KEY_RELEASE_EVENT, MOTION_NOTIFY_EVENT,
    MapState, Window,
};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;

use crate::keys::{Combo, Key, char_keysym, keysym, mod_keysym};
use crate::{AppInfo, Backend, Button, Point};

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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_apps_by_class() {
        assert_eq!(wm_class(b"gedit\0Gedit\0").as_deref(), Some("Gedit"));
        assert_eq!(wm_class(b"xterm\0").as_deref(), Some("xterm"));
        assert_eq!(wm_class(b""), None);
    }
}
