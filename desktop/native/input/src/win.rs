//! Windows: SendInput for input, the top-level window list (EnumWindows, front to back) for which app is where, and
//! GetForegroundWindow for which app has the keyboard. The helper is per-monitor DPI aware, so coordinates are physical
//! pixels; the main process converts from its own (screen.dipToScreenPoint). Windows of apps running as administrator
//! don't take input from it (UIPI), which is the system failing closed.
//!
//! Background control of one app (docs/product/desktop.md#background-app-control) posts window messages to that
//! window (the child control under the point, or the one with the app's focus) instead of SendInput, so the user's
//! pointer and keyboard stay theirs. Apps that read the keyboard's state directly (some games, some shortcut handlers)
//! may not see posted modifier keys; the screen tools remain for those.

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::thread::sleep;
use std::time::Duration;

use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows_sys::Win32::Graphics::Gdi::ScreenToClient;
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC,
    MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN,
    MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, MapVirtualKeyW, SendInput,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CWP_SKIPDISABLED, CWP_SKIPINVISIBLE, CWP_SKIPTRANSPARENT, ChildWindowFromPointEx, EnumWindows, GUITHREADINFO, GW_OWNER, GWL_EXSTYLE,
    GetForegroundWindow, GetGUIThreadInfo, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, PostMessageW, SW_RESTORE, SetCursorPos, SetForegroundWindow, ShowWindow, WM_CHAR, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDBLCLK, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDBLCLK, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE,
    WM_MOUSEWHEEL, WM_RBUTTONDBLCLK, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP, WS_EX_TOOLWINDOW,
};

use crate::keys::{Combo, Key, Mod, unshifted};
use crate::{AppInfo, Backend, Button, Point, WinInfo};

const STEP: Duration = Duration::from_millis(12);
const WHEEL_DELTA: i32 = 120;

pub struct Win32;

impl Win32 {
    pub fn new() -> Self {
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        Win32
    }
}

/// The app that started this helper (NeuralGTR), whose windows are never clicked or typed into.
pub fn parent_pid() -> u32 {
    let me = std::process::id();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap.is_null() || snap as isize == -1 {
            return 0;
        }
        let mut e: PROCESSENTRY32W = zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut parent = 0;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        while ok {
            if e.th32ProcessID == me {
                parent = e.th32ParentProcessID;
                break;
            }
            ok = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
        parent
    }
}

/// "C:\\Windows\\System32\\notepad.exe" → "notepad".
pub fn program_name(path: &str) -> String {
    let file = path.rsplit(['\\', '/']).next().unwrap_or(path);
    file.strip_suffix(".exe")
        .or_else(|| file.strip_suffix(".EXE"))
        .unwrap_or(file)
        .to_string()
}

fn app_of(hwnd: HWND) -> Option<AppInfo> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 {
        return None;
    }
    let mut path = String::new();
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if !h.is_null() {
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) != 0 {
                path = String::from_utf16_lossy(&buf[..len as usize]);
            }
            CloseHandle(h);
        }
    }
    Some(AppInfo {
        pid,
        name: program_name(&path),
        path,
        window: hwnd as usize as u64,
    })
}

struct Search<'a> {
    x: i32,
    y: i32,
    skip: &'a [u64],
    found: HWND,
}

unsafe extern "system" fn visit(hwnd: HWND, l: LPARAM) -> windows_sys::core::BOOL {
    let s = unsafe { &mut *(l as *mut Search) };
    if s.skip.contains(&(hwnd as usize as u64)) || unsafe { IsWindowVisible(hwnd) } == 0 {
        return 1;
    }
    // Windows on another virtual desktop are "visible" but cloaked.
    let mut cloaked = 0u32;
    unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast::<c_void>(), 4) };
    if cloaked != 0 {
        return 1;
    }
    let mut r: RECT = unsafe { zeroed() };
    if unsafe { GetWindowRect(hwnd, &mut r) } == 0 || !(s.x >= r.left && s.x < r.right && s.y >= r.top && s.y < r.bottom) {
        return 1;
    }
    s.found = hwnd;
    0
}

fn cloaked(hwnd: HWND) -> bool {
    let mut cloaked = 0u32;
    unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast::<c_void>(), 4) };
    cloaked != 0
}

/// The apps' normal windows: visible, not minimized, not on another virtual desktop, not tool windows or owned popups.
unsafe extern "system" fn collect(hwnd: HWND, l: LPARAM) -> windows_sys::core::BOOL {
    let list = unsafe { &mut *(l as *mut Vec<WinInfo>) };
    unsafe {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 || cloaked(hwnd) || !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        if GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0 {
            return 1;
        }
    }
    // The visible frame, as a picture of the window shows it (GetWindowRect adds the invisible resize borders).
    let mut r: RECT = unsafe { zeroed() };
    let framed = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut r as *mut RECT).cast::<c_void>(),
            size_of::<RECT>() as u32,
        )
    } == 0;
    if (!framed && unsafe { GetWindowRect(hwnd, &mut r) } == 0) || r.right - r.left < 40 || r.bottom - r.top < 40 {
        return 1;
    }
    let mut buf = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if let Some(app) = app_of(hwnd) {
        list.push(WinInfo {
            app,
            title: String::from_utf16_lossy(&buf[..n.max(0) as usize]),
            x: r.left.into(),
            y: r.top.into(),
            width: (r.right - r.left).into(),
            height: (r.bottom - r.top).into(),
        });
    }
    1
}

/// Two 16-bit values in one LPARAM, as window messages carry a point.
pub fn make_lparam(lo: i32, hi: i32) -> LPARAM {
    (((hi as u32 & 0xFFFF) << 16) | (lo as u32 & 0xFFFF)) as i32 as LPARAM
}

fn hwnd_of(w: &WinInfo) -> HWND {
    w.app.window as usize as HWND
}

/// The deepest child control of the window under a screen point, and the point in its client coordinates.
fn child_at(top: HWND, x: i32, y: i32) -> (HWND, i32, i32) {
    let mut h = top;
    loop {
        let mut p = POINT { x, y };
        unsafe { ScreenToClient(h, &mut p) };
        let c = unsafe { ChildWindowFromPointEx(h, p, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT) };
        if c.is_null() || c == h {
            return (h, p.x, p.y);
        }
        h = c;
    }
}

/// The control that has the keyboard focus inside the window's thread (posted keys go there), else the window.
fn focus_of(top: HWND) -> HWND {
    let tid = unsafe { GetWindowThreadProcessId(top, std::ptr::null_mut()) };
    let mut info: GUITHREADINFO = unsafe { zeroed() };
    info.cbSize = size_of::<GUITHREADINFO>() as u32;
    if unsafe { GetGUIThreadInfo(tid, &mut info) } != 0 && !info.hwndFocus.is_null() {
        info.hwndFocus
    } else {
        top
    }
}

fn post(h: HWND, msg: u32, w: WPARAM, l: LPARAM) -> Result<(), String> {
    if unsafe { PostMessageW(h, msg, w, l) } == 0 {
        Err("Windows didn't take the message (the app may be running as administrator).".into())
    } else {
        Ok(())
    }
}

/// A key's WM_KEYDOWN / WM_KEYUP LPARAM: repeat count 1, its scan code, extended, and for key-up the previous state and
/// transition bits.
pub fn key_lparam(scan: u32, extended: bool, up: bool) -> LPARAM {
    let mut l = 1u32 | ((scan & 0xFF) << 16);
    if extended {
        l |= 1 << 24;
    }
    if up {
        l |= 0xC000_0000;
    }
    l as i32 as LPARAM
}

fn send(inputs: &[INPUT]) -> Result<(), String> {
    let n = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32) };
    if n as usize != inputs.len() {
        Err("Windows didn't take the input (the app may be running as administrator).".into())
    } else {
        Ok(())
    }
}

fn mouse(flags: u32, data: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: data as u32,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn keyboard(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// The virtual-key code, whether it is an extended key, and whether it needs Shift (US layout).
fn vk(k: Key) -> (u16, bool, bool) {
    match k {
        Key::Enter => (0x0D, false, false),
        Key::Tab => (0x09, false, false),
        Key::Escape => (0x1B, false, false),
        Key::Backspace => (0x08, false, false),
        Key::Space => (0x20, false, false),
        Key::Delete => (0x2E, true, false),
        Key::PageUp => (0x21, true, false),
        Key::PageDown => (0x22, true, false),
        Key::End => (0x23, true, false),
        Key::Home => (0x24, true, false),
        Key::Left => (0x25, true, false),
        Key::Up => (0x26, true, false),
        Key::Right => (0x27, true, false),
        Key::Down => (0x28, true, false),
        Key::F(n) => (0x6F + n as u16, false, false),
        Key::Char(c) => {
            let (base, shift) = unshifted(c);
            let code = match base {
                'a'..='z' => base.to_ascii_uppercase() as u16,
                '0'..='9' => base as u16,
                ';' => 0xBA,
                '=' => 0xBB,
                ',' => 0xBC,
                '-' => 0xBD,
                '.' => 0xBE,
                '/' => 0xBF,
                '`' => 0xC0,
                '[' => 0xDB,
                '\\' => 0xDC,
                ']' => 0xDD,
                _ => 0xDE, // '\''
            };
            (code, false, shift)
        }
    }
}

impl Backend for Win32 {
    fn name(&self) -> &'static str {
        "win32"
    }

    fn trusted(&mut self, _prompt: bool) -> bool {
        true
    }

    fn at(&mut self, x: f64, y: f64, skip: &[u64]) -> Result<Option<AppInfo>, String> {
        let mut s = Search {
            x: x.round() as i32,
            y: y.round() as i32,
            skip,
            found: std::ptr::null_mut(),
        };
        unsafe { EnumWindows(Some(visit), &mut s as *mut Search as LPARAM) };
        Ok(if s.found.is_null() { None } else { app_of(s.found) })
    }

    fn front(&mut self) -> Result<Option<AppInfo>, String> {
        let hwnd = unsafe { GetForegroundWindow() };
        Ok(if hwnd.is_null() { None } else { app_of(hwnd) })
    }

    fn click(&mut self, p: Point, button: Button, count: u32) -> Result<(), String> {
        if unsafe { SetCursorPos(p.x.round() as i32, p.y.round() as i32) } == 0 {
            return Err("Couldn't move the pointer there.".into());
        }
        sleep(STEP);
        let (down, up) = match button {
            Button::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            Button::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            Button::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        };
        for _ in 0..count {
            send(&[mouse(down, 0), mouse(up, 0)])?;
            sleep(STEP);
        }
        Ok(())
    }

    fn scroll(&mut self, p: Point, dx: i32, dy: i32) -> Result<(), String> {
        if unsafe { SetCursorPos(p.x.round() as i32, p.y.round() as i32) } == 0 {
            return Err("Couldn't move the pointer there.".into());
        }
        sleep(STEP);
        // A positive wheel value scrolls up; ours scrolls down. A positive horizontal value scrolls right, like ours.
        if dy != 0 {
            send(&[mouse(MOUSEEVENTF_WHEEL, -dy * WHEEL_DELTA)])?;
        }
        if dx != 0 {
            send(&[mouse(MOUSEEVENTF_HWHEEL, dx * WHEEL_DELTA)])?;
        }
        Ok(())
    }

    fn key(&mut self, combo: &Combo) -> Result<(), String> {
        let (code, extended, shift) = vk(combo.key);
        let mut mods: Vec<u16> = combo
            .mods
            .iter()
            .map(|m| match m {
                Mod::Cmd | Mod::Ctrl => 0x11,
                Mod::Alt => 0x12,
                Mod::Shift => 0x10,
                Mod::Meta => 0x5B,
            })
            .collect();
        if shift && !mods.contains(&0x10) {
            mods.push(0x10);
        }
        mods.dedup();
        let ext = if extended { KEYEVENTF_EXTENDEDKEY } else { 0 };
        let mut inputs: Vec<INPUT> = mods.iter().map(|m| keyboard(*m, 0, 0)).collect();
        inputs.push(keyboard(code, 0, ext));
        inputs.push(keyboard(code, 0, ext | KEYEVENTF_KEYUP));
        inputs.extend(mods.iter().rev().map(|m| keyboard(*m, 0, KEYEVENTF_KEYUP)));
        send(&inputs)
    }

    fn type_text(&mut self, text: &str) -> Result<(), String> {
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                send(&[keyboard(0x0D, 0, 0), keyboard(0x0D, 0, KEYEVENTF_KEYUP)])?;
            }
            for chunk in line.encode_utf16().collect::<Vec<_>>().chunks(32) {
                let inputs: Vec<INPUT> = chunk
                    .iter()
                    .flat_map(|u| {
                        [
                            keyboard(0, *u, KEYEVENTF_UNICODE),
                            keyboard(0, *u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                        ]
                    })
                    .collect();
                send(&inputs)?;
                sleep(STEP);
            }
        }
        Ok(())
    }

    fn background(&self) -> bool {
        true
    }

    fn windows(&mut self) -> Result<Vec<WinInfo>, String> {
        let mut list: Vec<WinInfo> = Vec::new();
        unsafe { EnumWindows(Some(collect), &mut list as *mut Vec<WinInfo> as LPARAM) };
        Ok(list)
    }

    fn app_click(&mut self, w: &WinInfo, x: f64, y: f64, button: Button, count: u32) -> Result<String, String> {
        let (h, cx, cy) = child_at(hwnd_of(w), x.round() as i32, y.round() as i32);
        let at = make_lparam(cx, cy);
        let (down, up, dbl, mk) = match button {
            Button::Left => (WM_LBUTTONDOWN, WM_LBUTTONUP, WM_LBUTTONDBLCLK, 0x0001),
            Button::Right => (WM_RBUTTONDOWN, WM_RBUTTONUP, WM_RBUTTONDBLCLK, 0x0002),
            Button::Middle => (WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MBUTTONDBLCLK, 0x0010),
        };
        post(h, WM_MOUSEMOVE, 0, at)?;
        for n in 0..count {
            // The second press of a double click arrives as the double-click message, as Windows itself sends it.
            post(h, if n == 1 { dbl } else { down }, mk, at)?;
            post(h, up, 0, at)?;
            sleep(STEP);
        }
        Ok("clicked".into())
    }

    fn show(&mut self, w: &WinInfo) -> Result<(), String> {
        let h = hwnd_of(w);
        unsafe {
            if IsIconic(h) != 0 {
                ShowWindow(h, SW_RESTORE);
            }
            // Windows may refuse the switch and flash the app in the taskbar instead, which still points the user to it.
            SetForegroundWindow(h);
        }
        Ok(())
    }

    fn app_scroll(&mut self, w: &WinInfo, x: f64, y: f64, dx: i32, dy: i32) -> Result<(), String> {
        let (px, py) = (x.round() as i32, y.round() as i32);
        let (h, _, _) = child_at(hwnd_of(w), px, py);
        // Wheel messages carry screen coordinates; the delta is in the high word.
        let at = make_lparam(px, py);
        if dy != 0 {
            post(h, WM_MOUSEWHEEL, (((-dy * WHEEL_DELTA) as u16 as usize) << 16) as WPARAM, at)?;
        }
        if dx != 0 {
            post(h, WM_MOUSEHWHEEL, (((dx * WHEEL_DELTA) as u16 as usize) << 16) as WPARAM, at)?;
        }
        Ok(())
    }

    fn app_key(&mut self, w: &WinInfo, combo: &Combo) -> Result<(), String> {
        let h = focus_of(hwnd_of(w));
        let (code, extended, shift) = vk(combo.key);
        let mut mods: Vec<u16> = combo
            .mods
            .iter()
            .map(|m| match m {
                Mod::Cmd | Mod::Ctrl => 0x11,
                Mod::Alt => 0x12,
                Mod::Shift => 0x10,
                Mod::Meta => 0x5B,
            })
            .collect();
        if shift && !mods.contains(&0x10) {
            mods.push(0x10);
        }
        mods.dedup();
        // With Alt held, Windows sends the system-key messages.
        let alt = mods.contains(&0x12);
        let (kd, ku) = if alt {
            (WM_SYSKEYDOWN, WM_SYSKEYUP)
        } else {
            (WM_KEYDOWN, WM_KEYUP)
        };
        let scan = |v: u16| unsafe { MapVirtualKeyW(v as u32, MAPVK_VK_TO_VSC) };
        for m in &mods {
            post(h, kd, *m as WPARAM, key_lparam(scan(*m), false, false))?;
        }
        post(h, kd, code as WPARAM, key_lparam(scan(code), extended, false))?;
        post(h, ku, code as WPARAM, key_lparam(scan(code), extended, true))?;
        for m in mods.iter().rev() {
            post(h, ku, *m as WPARAM, key_lparam(scan(*m), false, true))?;
        }
        Ok(())
    }

    fn app_type(&mut self, w: &WinInfo, text: &str) -> Result<(), String> {
        let h = focus_of(hwnd_of(w));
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
            for u in line.encode_utf16() {
                post(h, WM_CHAR, u as WPARAM, 1)?;
            }
            sleep(STEP);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_programs() {
        assert_eq!(program_name(r"C:\Windows\System32\notepad.exe"), "notepad");
        assert_eq!(program_name(r"C:\Program Files\1Password\app\8\1Password.EXE"), "1Password");
    }

    #[test]
    fn packs_message_parameters() {
        assert_eq!(make_lparam(10, 20), (20 << 16) | 10);
        // Negative screen coordinates (a screen left of the main one) keep their 16 bits.
        assert_eq!(make_lparam(-1, 5) as u32 & 0xFFFF, 0xFFFF);
        assert_eq!(key_lparam(0x1C, false, false), 0x001C_0001);
        assert_eq!(key_lparam(0x4B, true, true) as u32, 0xC14B_0001);
    }

    #[test]
    fn maps_us_keys() {
        assert_eq!(vk(Key::Char('a')), (0x41, false, false));
        assert_eq!(vk(Key::Char('?')), (0xBF, false, true));
        assert_eq!(vk(Key::Left), (0x25, true, false));
        assert_eq!(vk(Key::F(1)), (0x70, false, false));
        assert_eq!(vk(Key::Char('\'')), (0xDE, false, false));
    }
}
