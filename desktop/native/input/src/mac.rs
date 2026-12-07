//! macOS: Quartz events (CGEvent) for input, the Accessibility API's hit test for which app is at a point, and
//! NSWorkspace for which app has the keyboard. Posting events and the hit test need the Accessibility permission.
//!
//! Background control of one app (docs/product/desktop.md#background-app-control) never touches the pointer or the
//! app in front: the window list comes from CGWindowListCopyWindowInfo, a click presses or focuses the element under
//! the point through that app's own Accessibility tree (its windows only, even where another window covers them),
//! and what that can't do (and every key and scroll) goes as events posted to the app's process.

use std::ffi::c_void;
use std::thread::sleep;
use std::time::Duration;

use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::runloop::{CFRunLoopRunInMode, kCFRunLoopDefaultMode};
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGKeyCode, CGMouseButton, EventField, ScrollEventUnit};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::CGPoint;
use core_graphics::window::{
    copy_window_info, kCGNullWindowID, kCGWindowBounds, kCGWindowLayer, kCGWindowListExcludeDesktopElements,
    kCGWindowListOptionOnScreenOnly, kCGWindowName, kCGWindowNumber, kCGWindowOwnerPID,
};
use objc2::rc::autoreleasepool;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};

use crate::keys::{Combo, Key, Mod, unshifted};
use crate::{AppInfo, Backend, Button, Point, WinInfo};

type AXUIElementRef = *const c_void;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
    static kAXTrustedCheckOptionPrompt: CFStringRef;
    fn AXUIElementCreateSystemWide() -> AXUIElementRef;
    fn AXUIElementCopyElementAtPosition(element: AXUIElementRef, x: f32, y: f32, out: *mut AXUIElementRef) -> i32;
    fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
    fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
    fn AXUIElementCopyAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: *mut CFTypeRef) -> i32;
    fn AXUIElementSetAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: CFTypeRef) -> i32;
    fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> i32;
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

/// An Accessibility element we own (released when dropped).
struct Ax(AXUIElementRef);

impl Drop for Ax {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

impl Ax {
    fn app(pid: u32) -> Result<Ax, String> {
        let el = unsafe { AXUIElementCreateApplication(pid as i32) };
        if el.is_null() { Err(NO_AX.into()) } else { Ok(Ax(el)) }
    }

    fn attr(&self, name: &str) -> Option<CFType> {
        let mut v: CFTypeRef = std::ptr::null();
        let err = unsafe { AXUIElementCopyAttributeValue(self.0, CFString::new(name).as_concrete_TypeRef(), &mut v) };
        (err == 0 && !v.is_null()).then(|| unsafe { CFType::wrap_under_create_rule(v) })
    }

    fn string(&self, name: &str) -> String {
        self.attr(name)
            .and_then(|v| v.downcast::<CFString>())
            .map(|s| s.to_string())
            .unwrap_or_default()
    }

    fn element(&self, name: &str) -> Option<Ax> {
        let v = self.attr(name)?;
        // An AXUIElement attribute; keep our own reference to it.
        let r = v.as_CFTypeRef();
        unsafe { core_foundation::base::CFRetain(r) };
        Some(Ax(r))
    }

    fn at(&self, x: f64, y: f64) -> Result<Option<Ax>, String> {
        let mut el: AXUIElementRef = std::ptr::null();
        let err = unsafe { AXUIElementCopyElementAtPosition(self.0, x as f32, y as f32, &mut el) };
        if err == AX_API_DISABLED {
            return Err(NO_AX.into());
        }
        Ok((err == 0 && !el.is_null()).then_some(Ax(el)))
    }

    fn pid(&self) -> Option<u32> {
        let mut pid = 0i32;
        (unsafe { AXUIElementGetPid(self.0, &mut pid) } == 0 && pid > 0).then_some(pid as u32)
    }

    fn set(&self, name: &str, value: &CFType) -> bool {
        unsafe { AXUIElementSetAttributeValue(self.0, CFString::new(name).as_concrete_TypeRef(), value.as_CFTypeRef()) == 0 }
    }

    fn press(&self) -> bool {
        unsafe { AXUIElementPerformAction(self.0, CFString::new("AXPress").as_concrete_TypeRef()) == 0 }
    }
}

/// Roles a plain left click presses: the Accessibility "press" does what the click would, without the pointer.
const PRESSABLE: &[&str] = &[
    "AXButton",
    "AXCheckBox",
    "AXRadioButton",
    "AXMenuItem",
    "AXMenuBarItem",
    "AXMenuButton",
    "AXPopUpButton",
    "AXLink",
    "AXDisclosureTriangle",
];
/// Roles a click puts the cursor in.
const EDITABLE: &[&str] = &["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"];

/// What a single left click on an element should do in the background, by its role and its parents' (a label inside
/// a button presses the button). None: post a real click to the process.
pub fn ax_click_kind(roles: &[&str]) -> Option<(&'static str, usize)> {
    for (depth, role) in roles.iter().enumerate() {
        if PRESSABLE.contains(role) {
            return Some(("pressed", depth));
        }
        if EDITABLE.contains(role) {
            return Some(("focused", depth));
        }
        // Past a container, the element is part of something bigger than a button (a list, a table, a web page).
        if matches!(
            *role,
            "AXWindow" | "AXScrollArea" | "AXList" | "AXTable" | "AXOutline" | "AXWebArea" | "AXGroup"
        ) {
            break;
        }
    }
    None
}

fn num(d: &CFDictionary<CFString, CFType>, key: CFStringRef) -> Option<f64> {
    d.find(unsafe { CFString::wrap_under_get_rule(key) })?
        .downcast::<CFNumber>()?
        .to_f64()
}

fn window_info(raw: *const c_void) -> Option<WinInfo> {
    let d: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(raw as CFDictionaryRef) };
    // Layer 0 holds apps' normal windows; menus, the Dock and overlays sit above it.
    if num(&d, unsafe { kCGWindowLayer })? != 0.0 {
        return None;
    }
    let pid = num(&d, unsafe { kCGWindowOwnerPID })? as u32;
    let window = num(&d, unsafe { kCGWindowNumber })? as u64;
    let b = d
        .find(unsafe { CFString::wrap_under_get_rule(kCGWindowBounds) })?
        .downcast::<CFDictionary>()?;
    let b: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(b.as_concrete_TypeRef()) };
    let get = |k: &str| {
        b.find(CFString::new(k))
            .and_then(|v| v.downcast::<CFNumber>())
            .and_then(|n| n.to_f64())
    };
    let (x, y, width, height) = (get("X")?, get("Y")?, get("Width")?, get("Height")?);
    if width < 40.0 || height < 40.0 {
        return None;
    }
    let title = d
        .find(unsafe { CFString::wrap_under_get_rule(kCGWindowName) })
        .and_then(|v| v.downcast::<CFString>())
        .map(|s| s.to_string())
        .unwrap_or_default();
    Some(WinInfo {
        app: AppInfo { window, ..app_of(pid) },
        title,
        x,
        y,
        width,
        height,
    })
}

/// A mouse event for one window of one process: the window server's routing fields name it, so the app handles it as
/// a click in that window wherever the user's pointer is.
fn window_mouse(kind: CGEventType, at: CGPoint, b: CGMouseButton, window: u64, state: i64) -> Result<CGEvent, String> {
    let e = CGEvent::new_mouse_event(source()?, kind, at, b).map_err(|_| "Couldn't make a mouse event.".to_string())?;
    e.set_integer_value_field(EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER, window as i64);
    e.set_integer_value_field(
        EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER_THAT_CAN_HANDLE_THIS_EVENT,
        window as i64,
    );
    if state > 0 {
        e.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, state);
    }
    Ok(e)
}

fn key_flags(combo: &Combo, shift: bool) -> CGEventFlags {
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
    flags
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
        let flags = key_flags(combo, shift);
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

    fn background(&self) -> bool {
        true
    }

    fn windows(&mut self) -> Result<Vec<WinInfo>, String> {
        let list = copy_window_info(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
            kCGNullWindowID,
        )
        .ok_or("macOS didn't list the windows.")?;
        Ok(list.iter().filter_map(|raw| window_info(*raw)).collect())
    }

    fn app_click(&mut self, w: &WinInfo, x: f64, y: f64, button: Button, count: u32) -> Result<String, String> {
        let pid = w.app.pid;
        if button == Button::Left && count == 1 {
            let app = Ax::app(pid)?;
            // The app's own hit test: its windows only, even where another app's window covers this one.
            if let Some(el) = app.at(x, y)?.filter(|e| e.pid() == Some(pid)) {
                let mut chain = vec![el];
                while chain.len() < 6 {
                    let Some(parent) = chain.last().and_then(|e| e.element("AXParent")) else {
                        break;
                    };
                    chain.push(parent);
                }
                let roles: Vec<String> = chain.iter().map(|e| e.string("AXRole")).collect();
                let refs: Vec<&str> = roles.iter().map(String::as_str).collect();
                if let Some((kind, depth)) = ax_click_kind(&refs) {
                    let target = &chain[depth];
                    let done = if kind == "pressed" {
                        target.press()
                    } else {
                        target.set("AXFocused", &CFBoolean::true_value().as_CFType())
                    };
                    if done {
                        return Ok(kind.into());
                    }
                }
            }
        }
        let at = CGPoint::new(x, y);
        let (down, up, b) = match button {
            Button::Left => (CGEventType::LeftMouseDown, CGEventType::LeftMouseUp, CGMouseButton::Left),
            Button::Right => (CGEventType::RightMouseDown, CGEventType::RightMouseUp, CGMouseButton::Right),
            Button::Middle => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, CGMouseButton::Center),
        };
        for n in 1..=count {
            for kind in [down, up] {
                window_mouse(kind, at, b, w.app.window, n as i64)?.post_to_pid(pid as i32);
                sleep(STEP);
            }
        }
        Ok("clicked".into())
    }

    fn show(&mut self, w: &WinInfo) -> Result<(), String> {
        // The app first, then its window with that title raised above the app's others.
        autoreleasepool(|_| unsafe {
            let app: *mut AnyObject = msg_send![class!(NSRunningApplication), runningApplicationWithProcessIdentifier: w.app.pid as i32];
            if app.is_null() {
                return Err("That app isn't running any more.".to_string());
            }
            // NSApplicationActivateAllWindows (1) | NSApplicationActivateIgnoringOtherApps (2)
            let _: bool = msg_send![app, activateWithOptions: 3usize];
            Ok(())
        })?;
        let app = Ax::app(w.app.pid)?;
        if let Some(list) = app.attr("AXWindows").and_then(|v| v.downcast::<core_foundation::array::CFArray>()) {
            for raw in list.iter() {
                let win = unsafe { Ax(core_foundation::base::CFRetain(*raw)) };
                if win.string("AXTitle") == w.title {
                    unsafe { AXUIElementPerformAction(win.0, CFString::new("AXRaise").as_concrete_TypeRef()) };
                    break;
                }
            }
        }
        Ok(())
    }

    fn app_scroll(&mut self, w: &WinInfo, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
        let e = CGEvent::new_scroll_event(source()?, ScrollEventUnit::LINE, 2, -dy, -dx, 0)
            .map_err(|_| "Couldn't make a scroll event.".to_string())?;
        e.set_location(CGPoint::new(x, y));
        e.set_integer_value_field(EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER, w.app.window as i64);
        e.set_integer_value_field(
            EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER_THAT_CAN_HANDLE_THIS_EVENT,
            w.app.window as i64,
        );
        e.post_to_pid(w.app.pid as i32);
        Ok(())
    }

    fn app_key(&mut self, w: &WinInfo, combo: &Combo) -> Result<(), String> {
        let (code, shift) = keycode(combo.key).ok_or("That key isn't on this keyboard.")?;
        let flags = key_flags(combo, shift);
        for down in [true, false] {
            let e = CGEvent::new_keyboard_event(source()?, code, down).map_err(|_| "Couldn't make a key event.".to_string())?;
            e.set_flags(flags);
            e.post_to_pid(w.app.pid as i32);
            sleep(STEP);
        }
        Ok(())
    }

    fn app_type(&mut self, w: &WinInfo, text: &str) -> Result<(), String> {
        let pid = w.app.pid;
        let app = Ax::app(pid)?;
        // Into the field that has the app's own focus: set as its selected text, which inserts at the cursor. Fields
        // that don't take that (web pages, some custom views) get key events posted to the process instead.
        let field = app.element("AXFocusedUIElement");
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                self.app_key(
                    w,
                    &Combo {
                        mods: vec![],
                        key: Key::Enter,
                    },
                )?;
            }
            if line.is_empty() {
                continue;
            }
            if field
                .as_ref()
                .is_some_and(|f| f.set("AXSelectedText", &CFString::new(line).as_CFType()))
            {
                continue;
            }
            let units: Vec<u16> = line.encode_utf16().collect();
            for chunk in units.chunks(20) {
                let s = String::from_utf16_lossy(chunk);
                for down in [true, false] {
                    let e = CGEvent::new_keyboard_event(source()?, 0, down).map_err(|_| "Couldn't make a key event.".to_string())?;
                    e.set_string(&s);
                    e.post_to_pid(pid as i32);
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
    fn background_clicks_press_or_focus_by_role() {
        // (roles from the element up, what a left click does, at which depth)
        type Case<'a> = (&'a [&'a str], Option<(&'a str, usize)>);
        let cases: &[Case] = &[
            (&["AXButton"], Some(("pressed", 0))),
            (&["AXStaticText", "AXButton", "AXWindow"], Some(("pressed", 1))),
            (&["AXImage", "AXCheckBox"], Some(("pressed", 1))),
            (&["AXTextField", "AXWindow"], Some(("focused", 0))),
            (&["AXTextArea", "AXScrollArea"], Some(("focused", 0))),
            // Part of a list or a web page: a real click, which knows which row or link.
            (&["AXStaticText", "AXCell", "AXRow", "AXTable", "AXButton"], None),
            (&["AXStaticText", "AXGroup", "AXWebArea"], None),
            (&["AXWindow", "AXButton"], None),
            (&[], None),
        ];
        for (roles, want) in cases {
            assert_eq!(ax_click_kind(roles), *want, "{roles:?}");
        }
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
