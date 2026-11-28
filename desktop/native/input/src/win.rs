//! Windows: SendInput for input, the top-level window list (EnumWindows, front to back) for which app is where, and
//! GetForegroundWindow for which app has the keyboard. The helper is per-monitor DPI aware, so coordinates are physical
//! pixels; the main process converts from its own (screen.dipToScreenPoint). Windows of apps running as administrator
//! don't take input from it (UIPI), which is the system failing closed.

use std::ffi::c_void;
use std::mem::{size_of, zeroed};
use std::thread::sleep;
use std::time::Duration;

use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
use windows_sys::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_HWHEEL,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT, SendInput,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible, SetCursorPos,
};

use crate::keys::{Combo, Key, Mod, unshifted};
use crate::{AppInfo, Backend, Button, Point};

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
    fn maps_us_keys() {
        assert_eq!(vk(Key::Char('a')), (0x41, false, false));
        assert_eq!(vk(Key::Char('?')), (0xBF, false, true));
        assert_eq!(vk(Key::Left), (0x25, true, false));
        assert_eq!(vk(Key::F(1)), (0x70, false, false));
        assert_eq!(vk(Key::Char('\'')), (0xDE, false, false));
    }
}
