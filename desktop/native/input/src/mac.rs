//! macOS: Quartz events (CGEvent) for input, the Accessibility API's hit test for which app is at a point, and
//! NSWorkspace for which app has the keyboard. Posting events and the hit test need the Accessibility permission.

use std::ffi::c_void;
use std::thread::sleep;
use std::time::Duration;

use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::runloop::{CFRunLoopRunInMode, kCFRunLoopDefaultMode};
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGKeyCode, CGMouseButton, EventField, ScrollEventUnit};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::CGPoint;
use objc2::rc::autoreleasepool;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};

use crate::keys::{Combo, Key, Mod, unshifted};
use crate::{AppInfo, Backend, Button, Point};

type AXUIElementRef = *const c_void;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
    static kAXTrustedCheckOptionPrompt: CFStringRef;
    fn AXUIElementCreateSystemWide() -> AXUIElementRef;
    fn AXUIElementCopyElementAtPosition(element: AXUIElementRef, x: f32, y: f32, out: *mut AXUIElementRef) -> i32;
    fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: *const c_void);
}

#[link(name = "AppKit", kind = "framework")]
unsafe extern "C" {}

const AX_API_DISABLED: i32 = -25211;
const NO_AX: &str =
    "Screen control needs the Accessibility permission: allow NeuralGTR under System Settings → Privacy & Security → Accessibility.";

/// Time between the steps of one action, so apps see a real press and release.
const STEP: Duration = Duration::from_millis(12);

pub struct Quartz;

impl Quartz {
    pub fn new() -> Self {
        Quartz
    }
}

fn source() -> Result<CGEventSource, String> {
    CGEventSource::new(CGEventSourceStateID::HIDSystemState).map_err(|_| "Couldn't make an input event.".to_string())
}

fn app_of(pid: u32) -> AppInfo {
    let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let n = unsafe { libc::proc_pidpath(pid as i32, buf.as_mut_ptr().cast(), buf.len() as u32) };
    let path = if n > 0 {
        String::from_utf8_lossy(&buf[..n as usize]).into_owned()
    } else {
        String::new()
    };
    AppInfo {
        pid,
        name: bundle_name(&path),
        path,
        window: 0,
    }
}

/// "/Applications/TextEdit.app/Contents/MacOS/TextEdit" → "TextEdit"; a plain program → its file name.
pub fn bundle_name(path: &str) -> String {
    if let Some(i) = path.find(".app/") {
        let head = &path[..i];
        return head.rsplit('/').next().unwrap_or(head).to_string();
    }
    path.rsplit('/').next().unwrap_or(path).to_string()
}

fn keycode(k: Key) -> Option<(CGKeyCode, bool)> {
    let code = match k {
        Key::Enter => 0x24,
        Key::Tab => 0x30,
        Key::Space => 0x31,
        Key::Backspace => 0x33,
        Key::Escape => 0x35,
        Key::Delete => 0x75,
        Key::Home => 0x73,
        Key::End => 0x77,
        Key::PageUp => 0x74,
        Key::PageDown => 0x79,
        Key::Left => 0x7B,
        Key::Right => 0x7C,
        Key::Down => 0x7D,
        Key::Up => 0x7E,
        Key::F(n) => [0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F][(n - 1) as usize],
        Key::Char(c) => {
            let (base, shift) = unshifted(c);
            const ANSI: &str = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.";
            let i = ANSI.find(base).or(if base == '`' { Some(0x32) } else { None })?;
            return Some((i as CGKeyCode, shift));
        }
    };
    Some((code, false))
}

impl Backend for Quartz {
    fn name(&self) -> &'static str {
        "quartz"
    }

    fn trusted(&mut self, prompt: bool) -> bool {
        let key = unsafe { CFString::wrap_under_get_rule(kAXTrustedCheckOptionPrompt) };
        let opts = CFDictionary::from_CFType_pairs(&[(key, CFBoolean::from(prompt))]);
        unsafe { AXIsProcessTrustedWithOptions(opts.as_concrete_TypeRef()) }
    }

    fn may_record(&mut self, prompt: bool) -> bool {
        // Asked from this helper, macOS counts the request as NeuralGTR's (the app that started it) and lists the app.
        unsafe {
            if prompt {
                CGRequestScreenCaptureAccess()
            } else {
                CGPreflightScreenCaptureAccess()
            }
        }
    }

    fn at(&mut self, x: f64, y: f64, _skip: &[u64]) -> Result<Option<AppInfo>, String> {
        // The system's own hit test: transparent parts of windows and windows that ignore the mouse (the glow overlay)
        // are passed through, as a real click would be.
        unsafe {
            let system = AXUIElementCreateSystemWide();
            if system.is_null() {
                return Err(NO_AX.into());
            }
            let mut el: AXUIElementRef = std::ptr::null();
            let err = AXUIElementCopyElementAtPosition(system, x as f32, y as f32, &mut el);
            CFRelease(system);
            if err == AX_API_DISABLED {
                return Err(NO_AX.into());
            }
            if err != 0 || el.is_null() {
                return Ok(None);
            }
            let mut pid = 0i32;
            let err = AXUIElementGetPid(el, &mut pid);
            CFRelease(el);
            Ok(if err == 0 && pid > 0 { Some(app_of(pid as u32)) } else { None })
        }
    }

    fn front(&mut self) -> Result<Option<AppInfo>, String> {
        autoreleasepool(|_| unsafe {
            // NSWorkspace learns of app switches through run-loop notifications; this helper has no running loop.
            CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.0, 1);
            let ws: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
            if ws.is_null() {
                return Ok(None);
            }
            let app: *mut AnyObject = msg_send![ws, frontmostApplication];
            if app.is_null() {
                return Ok(None);
            }
            let pid: i32 = msg_send![app, processIdentifier];
            Ok((pid > 0).then(|| app_of(pid as u32)))
        })
    }

    fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String> {
        let at = CGPoint::new(p.x, p.y);
        let (down, up, b) = match button {
            Button::Left => (CGEventType::LeftMouseDown, CGEventType::LeftMouseUp, CGMouseButton::Left),
            Button::Right => (CGEventType::RightMouseDown, CGEventType::RightMouseUp, CGMouseButton::Right),
            Button::Middle => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, CGMouseButton::Center),
        };
        let fail = |_| "Couldn't make a mouse event.".to_string();
        CGEvent::new_mouse_event(source()?, CGEventType::MouseMoved, at, b)
            .map_err(fail)?
            .post(CGEventTapLocation::HID);
        sleep(STEP);
        for n in 1..=count {
            for kind in [down, up] {
                let e = CGEvent::new_mouse_event(source()?, kind, at, b).map_err(fail)?;
                e.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, n as i64);
                e.post(CGEventTapLocation::HID);
                sleep(STEP);
            }
        }
        Ok(())
    }

    fn scroll(&mut self, p: Point, dx: i32, dy: i32) -> Result<(), String> {
        let at = CGPoint::new(p.x, p.y);
        CGEvent::new_mouse_event(source()?, CGEventType::MouseMoved, at, CGMouseButton::Left)
            .map_err(|_| "Couldn't make a mouse event.".to_string())?
            .post(CGEventTapLocation::HID);
        sleep(STEP);
        // Quartz: a positive wheel value scrolls up / left; ours scrolls down / right.
        let e = CGEvent::new_scroll_event(source()?, ScrollEventUnit::LINE, 2, -dy, -dx, 0)
            .map_err(|_| "Couldn't make a scroll event.".to_string())?;
        e.post(CGEventTapLocation::HID);
        Ok(())
    }

    fn key(&mut self, combo: &Combo) -> Result<(), String> {
        let (code, shift) = keycode(combo.key).ok_or("That key isn't on this keyboard.")?;
        let mut flags = CGEventFlags::empty();
        for m in &combo.mods {
            flags |= match m {
                Mod::Cmd | Mod::Meta => CGEventFlags::CGEventFlagCommand,
                Mod::Ctrl => CGEventFlags::CGEventFlagControl,
                Mod::Alt => CGEventFlags::CGEventFlagAlternate,
                Mod::Shift => CGEventFlags::CGEventFlagShift,
            };
        }
        if shift {
            flags |= CGEventFlags::CGEventFlagShift;
        }
        for down in [true, false] {
            let e = CGEvent::new_keyboard_event(source()?, code, down).map_err(|_| "Couldn't make a key event.".to_string())?;
            e.set_flags(flags);
            e.post(CGEventTapLocation::HID);
            sleep(STEP);
        }
        Ok(())
    }

    fn type_text(&mut self, text: &str) -> Result<(), String> {
        // Quartz takes up to 20 UTF-16 units per event; newlines go as Return so every app sees a line break.
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                self.key(&Combo {
                    mods: vec![],
                    key: Key::Enter,
                })?;
            }
            let units: Vec<u16> = line.encode_utf16().collect();
            for chunk in units.chunks(20) {
                let s = String::from_utf16_lossy(chunk);
                for down in [true, false] {
                    let e = CGEvent::new_keyboard_event(source()?, 0, down).map_err(|_| "Couldn't make a key event.".to_string())?;
                    e.set_string(&s);
                    e.post(CGEventTapLocation::HID);
                }
                sleep(STEP);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_apps_by_bundle() {
        assert_eq!(bundle_name("/System/Applications/TextEdit.app/Contents/MacOS/TextEdit"), "TextEdit");
        assert_eq!(bundle_name("/Applications/1Password.app/Contents/MacOS/1Password"), "1Password");
        assert_eq!(bundle_name("/usr/bin/python3"), "python3");
    }

    #[test]
    fn maps_us_keys() {
        assert_eq!(keycode(Key::Char('a')), Some((0x00, false)));
        assert_eq!(keycode(Key::Char('t')), Some((0x11, false)));
        assert_eq!(keycode(Key::Char('+')), Some((0x18, true)));
        assert_eq!(keycode(Key::Char('/')), Some((0x2C, false)));
        assert_eq!(keycode(Key::Char('.')), Some((0x2F, false)));
        assert_eq!(keycode(Key::Char('`')), Some((0x32, false)));
        assert_eq!(keycode(Key::F(12)), Some((0x6F, false)));
    }
}
