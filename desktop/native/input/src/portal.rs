//! Linux on Wayland: the RemoteDesktop portal (org.freedesktop.portal.RemoteDesktop) over D-Bus. Wayland gives no
//! program the list of other apps' windows, so this backend can't say which app is where: the main process asks the
//! user about every action instead (docs/product/code.md#screen-control-on-linux). The portal itself asks the user
//! once when screen control starts, and the pointer is placed within the screen they picked there.

use std::collections::HashMap;

use zbus::blocking::{Connection, MessageIterator, Proxy};
use zbus::zvariant::{ObjectPath, OwnedValue, Value};

use crate::keys::{Combo, Key, Mod, char_keysym, keysym, mod_keysym};
use crate::{AppInfo, Backend, Button, Point};

const DEST: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
const REMOTE: &str = "org.freedesktop.portal.RemoteDesktop";
const CAST: &str = "org.freedesktop.portal.ScreenCast";
/// evdev button codes.
const BTN_LEFT: i32 = 0x110;
const BTN_RIGHT: i32 = 0x111;
const BTN_MIDDLE: i32 = 0x112;

pub fn is_wayland() -> bool {
    std::env::var("XDG_SESSION_TYPE").is_ok_and(|v| v == "wayland") || std::env::var_os("WAYLAND_DISPLAY").is_some()
}

struct Session {
    handle: String,
    stream: u32,
    width: f64,
    height: f64,
}

pub struct Portal {
    conn: Connection,
    session: Option<Session>,
    seq: u32,
}

fn err(e: impl std::fmt::Display) -> String {
    format!("The desktop portal: {e}")
}

type Results = HashMap<String, OwnedValue>;

fn text(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.to_string()),
        Value::ObjectPath(p) => Some(p.to_string()),
        _ => None,
    }
}

/// "file:///home/a/My%20shot.png" → its path.
fn file_of(uri: &str) -> Option<std::path::PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    let mut rest = uri.strip_prefix("file://")?.bytes();
    let mut path = Vec::new();
    while let Some(b) = rest.next() {
        path.push(if b == b'%' {
            let hex = [rest.next()?, rest.next()?];
            u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?
        } else {
            b
        });
    }
    let path = std::path::PathBuf::from(std::ffi::OsString::from_vec(path));
    path.is_absolute().then_some(path)
}

impl Portal {
    pub fn new() -> Result<Self, String> {
        let conn = Connection::session().map_err(err)?;
        Ok(Portal {
            conn,
            session: None,
            seq: 0,
        })
    }

    fn proxy(&self, iface: &'static str) -> Result<Proxy<'_>, String> {
        Proxy::new(&self.conn, DEST, PATH, iface).map_err(err)
    }

    /// Calls a portal method that answers through a Request object, and waits for the user's answer.
    fn request<B>(&mut self, iface: &'static str, method: &str, body: impl FnOnce(String) -> B) -> Result<Results, String>
    where
        B: serde::Serialize + zbus::zvariant::DynamicType,
    {
        self.seq += 1;
        let token = format!("ngtr{}_{}", std::process::id(), self.seq);
        let sender = self
            .conn
            .unique_name()
            .ok_or("no D-Bus name")?
            .trim_start_matches(':')
            .replace('.', "_");
        let path = format!("{PATH}/request/{sender}/{token}");
        let rule = zbus::MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .interface("org.freedesktop.portal.Request")
            .map_err(err)?
            .member("Response")
            .map_err(err)?
            .path(path.as_str())
            .map_err(err)?
            .build();
        let mut it = MessageIterator::for_match_rule(rule, &self.conn, Some(4)).map_err(err)?;
        self.proxy(iface)?.call_method(method, &body(token)).map_err(err)?;
        let msg = it.next().ok_or("The desktop portal didn't answer.")?.map_err(err)?;
        let (code, results): (u32, Results) = msg.body().deserialize().map_err(err)?;
        match code {
            0 => Ok(results),
            1 => Err("You cancelled the screen-control prompt.".into()),
            _ => Err("The desktop portal refused screen control.".into()),
        }
    }

    /// A picture of every screen, side by side. The desktop asks the user itself the first time.
    pub fn picture(&mut self) -> Result<image::RgbImage, String> {
        let taken = self.request("org.freedesktop.portal.Screenshot", "Screenshot", |token| {
            let opts: HashMap<&str, Value> = HashMap::from([("handle_token", Value::from(token)), ("interactive", Value::from(false))]);
            ("", opts)
        })?;
        let uri = taken.get("uri").and_then(|v| text(v)).ok_or("The portal gave no picture.")?;
        let file = file_of(&uri).ok_or("The portal gave no picture.")?;
        let bytes = std::fs::read(&file);
        // Made for us, in the user's own folder on some desktops: it doesn't stay there.
        let _ = std::fs::remove_file(&file);
        let picture = image::load_from_memory(&bytes.map_err(err)?).map_err(err)?;
        Ok(picture.into_rgb8())
    }

    fn session(&self) -> Result<&Session, String> {
        self.session
            .as_ref()
            .ok_or_else(|| "Screen control hasn't started on this Wayland session.".into())
    }

    fn notify<B: serde::Serialize + zbus::zvariant::DynamicType>(&self, method: &str, body: &B) -> Result<(), String> {
        self.proxy(REMOTE)?.call_method(method, body).map_err(err)?;
        Ok(())
    }

    fn handle(&self) -> Result<ObjectPath<'_>, String> {
        ObjectPath::try_from(self.session()?.handle.as_str()).map_err(err)
    }

    fn keysym_event(&self, sym: u32, down: bool) -> Result<(), String> {
        let opts: HashMap<&str, Value> = HashMap::new();
        self.notify("NotifyKeyboardKeysym", &(self.handle()?, opts, sym as i32, u32::from(down)))
    }

    fn move_to(&self, p: Point) -> Result<(), String> {
        let s = self.session()?;
        let opts: HashMap<&str, Value> = HashMap::new();
        let (x, y) = (p.fx.clamp(0.0, 1.0) * s.width, p.fy.clamp(0.0, 1.0) * s.height);
        self.notify("NotifyPointerMotionAbsolute", &(self.handle()?, opts, s.stream, x, y))
    }
}

impl Backend for Portal {
    fn name(&self) -> &'static str {
        "portal"
    }

    fn trusted(&mut self, _prompt: bool) -> bool {
        true
    }

    fn identifies_apps(&self) -> bool {
        false
    }

    fn at(&mut self, _x: f64, _y: f64, _skip: &[u64]) -> Result<Option<AppInfo>, String> {
        Ok(None)
    }

    fn front(&mut self) -> Result<Option<AppInfo>, String> {
        Ok(None)
    }

    fn start(&mut self) -> Result<(), String> {
        if self.session.is_some() {
            return Ok(());
        }
        let created = self.request(REMOTE, "CreateSession", |token| {
            let opts: HashMap<&str, Value> = HashMap::from([
                ("handle_token", Value::from(token)),
                ("session_handle_token", Value::from("ngtr_session")),
            ]);
            (opts,)
        })?;
        let handle = created
            .get("session_handle")
            .and_then(|v| text(v))
            .ok_or("The portal gave no session.")?;
        let path = ObjectPath::try_from(handle.clone()).map_err(err)?;
        // Keyboard (1) and pointer (2).
        self.request(REMOTE, "SelectDevices", |token| {
            let opts: HashMap<&str, Value> = HashMap::from([("handle_token", Value::from(token)), ("types", Value::from(3u32))]);
            (path.clone(), opts)
        })?;
        // One monitor, for absolute pointer positions within it.
        self.request(CAST, "SelectSources", |token| {
            let opts: HashMap<&str, Value> = HashMap::from([
                ("handle_token", Value::from(token)),
                ("types", Value::from(1u32)),
                ("multiple", Value::from(false)),
            ]);
            (path.clone(), opts)
        })?;
        let started = self.request(REMOTE, "Start", |token| {
            let opts: HashMap<&str, Value> = HashMap::from([("handle_token", Value::from(token))]);
            (path.clone(), "", opts)
        })?;
        let streams: Vec<(u32, HashMap<String, OwnedValue>)> = started
            .get("streams")
            .ok_or("The portal shared no screen.")?
            .try_clone()
            .map_err(err)?
            .try_into()
            .map_err(err)?;
        let (stream, props) = streams.into_iter().next().ok_or("The portal shared no screen.")?;
        let (w, h): (i32, i32) = props
            .get("size")
            .ok_or("The portal gave no screen size.")?
            .try_clone()
            .map_err(err)?
            .try_into()
            .map_err(err)?;
        self.session = Some(Session {
            handle,
            stream,
            width: f64::from(w),
            height: f64::from(h),
        });
        Ok(())
    }

    fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String> {
        self.move_to(p)?;
        let b = match button {
            Button::Left => BTN_LEFT,
            Button::Right => BTN_RIGHT,
            Button::Middle => BTN_MIDDLE,
        };
        for _ in 0..count {
            for state in [1u32, 0] {
                let opts: HashMap<&str, Value> = HashMap::new();
                self.notify("NotifyPointerButton", &(self.handle()?, opts, b, state))?;
            }
        }
        Ok(())
    }

    fn scroll(&mut self, p: Point, dx: i32, dy: i32) -> Result<(), String> {
        self.move_to(p)?;
        // Axis 0 is vertical, 1 horizontal; positive steps scroll down / right, like ours.
        for (axis, steps) in [(0u32, dy), (1u32, dx)] {
            if steps != 0 {
                let opts: HashMap<&str, Value> = HashMap::new();
                self.notify("NotifyPointerAxisDiscrete", &(self.handle()?, opts, axis, steps))?;
            }
        }
        Ok(())
    }

    fn key(&mut self, combo: &Combo) -> Result<(), String> {
        let (sym, shift) = keysym(combo.key);
        let mut mods: Vec<u32> = combo.mods.iter().map(|m| mod_keysym(*m)).collect();
        if shift {
            mods.push(mod_keysym(Mod::Shift));
        }
        mods.dedup();
        for m in &mods {
            self.keysym_event(*m, true)?;
        }
        self.keysym_event(sym, true)?;
        self.keysym_event(sym, false)?;
        for m in mods.iter().rev() {
            self.keysym_event(*m, false)?;
        }
        Ok(())
    }

    fn type_text(&mut self, text: &str) -> Result<(), String> {
        for c in text.chars() {
            let sym = if c == '\n' { keysym(Key::Enter).0 } else { char_keysym(c) };
            self.keysym_event(sym, true)?;
            self.keysym_event(sym, false)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::file_of;

    #[test]
    fn reads_the_picture_s_address() {
        assert_eq!(file_of("file:///home/a/My%20shot.png"), Some("/home/a/My shot.png".into()));
        for wrong in ["https://example.com/a.png", "file://a.png", "file:///a%2", "file:///a%zz"] {
            assert_eq!(file_of(wrong), None, "{wrong}");
        }
    }
}
