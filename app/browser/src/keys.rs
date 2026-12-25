//! A person's keys and mouse, from the names that browsers have for them (`KeyboardEvent.code`) to what Chromium takes.
use serde::Deserialize;

/// What is held on the keyboard.
#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Mods {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    /// Command on a Mac, the Windows key elsewhere.
    pub meta: bool,
}

pub const LEFT: u32 = 1 << 4;
pub const MIDDLE: u32 = 1 << 5;
pub const RIGHT: u32 = 1 << 6;
/// A trackpad's, which counts in points.
pub const SMOOTH: u32 = 1 << 14;
const KEYPAD: u32 = 1 << 9;
const AGAIN: u32 = 1 << 13;

impl Mods {
    /// As `cef_event_flags_t` has them.
    pub fn flags(self) -> u32 {
        [(self.shift, 1 << 1), (self.ctrl, 1 << 2), (self.alt, 1 << 3), (self.meta, 1 << 7)]
            .into_iter()
            .filter(|(on, _)| *on)
            .fold(0, |all, (_, flag)| all | flag)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Key {
    /// The number that pages see as `keyCode`, which Windows made up.
    pub windows: i32,
    /// The system's own number for the place on the keyboard.
    pub native: i32,
    /// The letter the system gives with it when it writes none, or an American keyboard's. None for one that is only held:
    /// Chromium takes a Mac's key without a letter for that.
    pub sign: u16,
    pub flags: u32,
}

/// Name, Windows' number, the Mac's, Linux's for the place, and the Mac's letter for it.
const NAMED: [(&str, i32, i32, i32, u16); 63] = [
    ("Enter", 0x0D, 0x24, 28, 0x0D),
    ("NumpadEnter", 0x0D, 0x4C, 96, 0x03),
    ("Tab", 0x09, 0x30, 15, 0x09),
    ("Space", 0x20, 0x31, 57, 0x20),
    ("Backspace", 0x08, 0x33, 14, 0x7F),
    ("Escape", 0x1B, 0x35, 1, 0x1B),
    ("Delete", 0x2E, 0x75, 111, 0xF728),
    ("Insert", 0x2D, 0x72, 110, 0xF746),
    ("Home", 0x24, 0x73, 102, 0xF729),
    ("End", 0x23, 0x77, 107, 0xF72B),
    ("PageUp", 0x21, 0x74, 104, 0xF72C),
    ("PageDown", 0x22, 0x79, 109, 0xF72D),
    ("ArrowLeft", 0x25, 0x7B, 105, 0xF702),
    ("ArrowUp", 0x26, 0x7E, 103, 0xF700),
    ("ArrowRight", 0x27, 0x7C, 106, 0xF703),
    ("ArrowDown", 0x28, 0x7D, 108, 0xF701),
    ("ShiftLeft", 0x10, 0x38, 42, 0),
    ("ShiftRight", 0x10, 0x3C, 54, 0),
    ("ControlLeft", 0x11, 0x3B, 29, 0),
    ("ControlRight", 0x11, 0x3E, 97, 0),
    ("AltLeft", 0x12, 0x3A, 56, 0),
    ("AltRight", 0x12, 0x3D, 100, 0),
    ("MetaLeft", 0x5B, 0x37, 125, 0),
    ("MetaRight", 0x5C, 0x36, 126, 0),
    ("CapsLock", 0x14, 0x39, 58, 0),
    ("Semicolon", 0xBA, 0x29, 39, 0x3B),
    ("Equal", 0xBB, 0x18, 13, 0x3D),
    ("Comma", 0xBC, 0x2B, 51, 0x2C),
    ("Minus", 0xBD, 0x1B, 12, 0x2D),
    ("Period", 0xBE, 0x2F, 52, 0x2E),
    ("Slash", 0xBF, 0x2C, 53, 0x2F),
    ("Backquote", 0xC0, 0x32, 41, 0x60),
    ("BracketLeft", 0xDB, 0x21, 26, 0x5B),
    ("Backslash", 0xDC, 0x2A, 43, 0x5C),
    ("BracketRight", 0xDD, 0x1E, 27, 0x5D),
    ("Quote", 0xDE, 0x27, 40, 0x27),
    ("IntlBackslash", 0xE2, 0x0A, 86, 0x60),
    ("NumpadMultiply", 0x6A, 0x43, 55, 0x2A),
    ("NumpadAdd", 0x6B, 0x45, 78, 0x2B),
    ("NumpadSubtract", 0x6D, 0x4E, 74, 0x2D),
    ("NumpadDecimal", 0x6E, 0x41, 83, 0x2E),
    ("NumpadDivide", 0x6F, 0x4B, 98, 0x2F),
    ("NumpadEqual", 0xBB, 0x51, 117, 0x3D),
    ("NumLock", 0x90, 0x47, 69, 0xF739),
    ("F1", 0x70, 0x7A, 59, 0xF704),
    ("F2", 0x71, 0x78, 60, 0xF705),
    ("F3", 0x72, 0x63, 61, 0xF706),
    ("F4", 0x73, 0x76, 62, 0xF707),
    ("F5", 0x74, 0x60, 63, 0xF708),
    ("F6", 0x75, 0x61, 64, 0xF709),
    ("F7", 0x76, 0x62, 65, 0xF70A),
    ("F8", 0x77, 0x64, 66, 0xF70B),
    ("F9", 0x78, 0x65, 67, 0xF70C),
    ("F10", 0x79, 0x6D, 68, 0xF70D),
    ("F11", 0x7A, 0x67, 87, 0xF70E),
    ("F12", 0x7B, 0x6F, 88, 0xF70F),
    ("F13", 0x7C, 0x69, 183, 0xF710),
    ("F14", 0x7D, 0x6B, 184, 0xF711),
    ("F15", 0x7E, 0x71, 185, 0xF712),
    ("F16", 0x7F, 0x6A, 186, 0xF713),
    ("F17", 0x80, 0x40, 187, 0xF714),
    ("F18", 0x81, 0x4F, 188, 0xF715),
    ("F19", 0x82, 0x50, 189, 0xF716),
];
/// The Mac's numbers for A to Z, for 0 to 9, and for those at the side.
const LETTERS: [i32; 26] = [
    0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6,
];
const DIGITS: [i32; 10] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
const SIDE: [i32; 10] = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92];
/// Linux's.
const LINUX_LETTERS: [i32; 26] = [
    30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38, 50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17, 45, 21, 44,
];
const LINUX_DIGITS: [i32; 10] = [11, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const LINUX_SIDE: [i32; 10] = [82, 79, 80, 81, 75, 76, 77, 71, 72, 73];

/// Where a key is, as a Windows message says it: both count the first PC keyboard's places the same, and Windows marks those
/// that came later.
fn windows_place(linux: i32) -> i32 {
    let (scan, later) = match linux {
        69 => (0x45, true),
        96 => (0x1C, true),
        97 => (0x1D, true),
        98 => (0x35, true),
        100 => (0x38, true),
        102..=104 => (linux - 102 + 0x47, true),
        105 => (0x4B, true),
        106 => (0x4D, true),
        107..=111 => (linux - 107 + 0x4F, true),
        117 => (0x59, false),
        125 | 126 => (linux - 125 + 0x5B, true),
        183..=189 => (linux - 183 + 0x64, false),
        _ => (linux, false),
    };
    1 | scan << 16 | i32::from(later) << 24
}

/// The key at a place on the keyboard. None for one that Chromium has no use for.
pub fn key(code: &str, mods: Mods, again: bool) -> Option<Key> {
    let one = |rest: &str| (rest.len() == 1).then(|| rest.as_bytes()[0]);
    let letter = code.strip_prefix("Key").and_then(one).filter(u8::is_ascii_uppercase);
    let digit = code.strip_prefix("Digit").and_then(one).filter(u8::is_ascii_digit);
    let side = code.strip_prefix("Numpad").and_then(one).filter(u8::is_ascii_digit);
    let (windows, mac, linux, sign) = match (letter, digit, side) {
        (Some(l), ..) => (
            l.into(),
            LETTERS[usize::from(l - b'A')],
            LINUX_LETTERS[usize::from(l - b'A')],
            l.to_ascii_lowercase().into(),
        ),
        (_, Some(d), _) => (
            d.into(),
            DIGITS[usize::from(d - b'0')],
            LINUX_DIGITS[usize::from(d - b'0')],
            d.into(),
        ),
        (.., Some(n)) => (
            0x60 + i32::from(n - b'0'),
            SIDE[usize::from(n - b'0')],
            LINUX_SIDE[usize::from(n - b'0')],
            n.into(),
        ),
        _ => NAMED.iter().find(|n| n.0 == code).map(|n| (n.1, n.2, n.3, n.4))?,
    };
    let flags = mods.flags() | if code.starts_with("Numpad") { KEYPAD } else { 0 } | if again { AGAIN } else { 0 };
    let native = if cfg!(target_os = "macos") {
        mac
    } else if cfg!(windows) {
        windows_place(linux)
    } else {
        // X11 counts from eight, and so does Chromium.
        linux + 8
    };
    // Only a Mac has letters for keys that write none.
    let sign = match sign {
        s if cfg!(target_os = "macos") => s,
        0x03 => 0x0D,
        0x7F => 0x08,
        0xF700.. => 0,
        s => s,
    };
    Some(Key {
        windows,
        native,
        sign,
        flags,
    })
}

/// What a Mac does with these in a text, by Chromium's name for it. The system tells Chrome, and nobody tells an engine without a window.
pub fn moves(code: &str, mods: Mods) -> Option<&'static str> {
    if !cfg!(target_os = "macos") || !mods.meta || mods.ctrl || mods.alt {
        return None;
    }
    Some(match (code, mods.shift) {
        ("ArrowLeft", false) => "moveToLeftEndOfLine",
        ("ArrowLeft", true) => "moveToLeftEndOfLineAndModifySelection",
        ("ArrowRight", false) => "moveToRightEndOfLine",
        ("ArrowRight", true) => "moveToRightEndOfLineAndModifySelection",
        ("ArrowUp", false) => "moveToBeginningOfDocument",
        ("ArrowUp", true) => "moveToBeginningOfDocumentAndModifySelection",
        ("ArrowDown", false) => "moveToEndOfDocument",
        ("ArrowDown", true) => "moveToEndOfDocumentAndModifySelection",
        ("Backspace", false) => "deleteToBeginningOfLine",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_by_their_place() {
        let none = Mods::default();
        // On a Mac, on Linux, and as Windows' messages have it.
        for (code, windows, mac, linux, message) in [
            ("KeyA", 65, 0, 38, 0x001E_0001),
            ("KeyZ", 90, 6, 52, 0x002C_0001),
            ("Digit0", 48, 29, 19, 0x000B_0001),
            ("Digit9", 57, 25, 18, 0x000A_0001),
            ("Numpad8", 0x68, 91, 80, 0x0048_0001),
            ("Enter", 13, 36, 36, 0x001C_0001),
            ("NumpadEnter", 13, 76, 104, 0x011C_0001),
            ("PageUp", 33, 116, 112, 0x0149_0001),
            ("ArrowLeft", 37, 123, 113, 0x014B_0001),
            ("ArrowDown", 40, 125, 116, 0x0150_0001),
            ("Delete", 46, 117, 119, 0x0153_0001),
            ("MetaLeft", 91, 55, 133, 0x015B_0001),
            ("F12", 123, 111, 96, 0x0058_0001),
        ] {
            let k = key(code, none, false).unwrap();
            let native = if cfg!(target_os = "macos") {
                mac
            } else if cfg!(windows) {
                message
            } else {
                linux
            };
            assert_eq!((k.windows, k.native), (windows, native), "{code}");
            assert_eq!(windows_place(linux - 8), message, "{code}");
        }
        for code in ["", "Key", "Keya", "KeyAB", "Key\u{e9}", "Digit", "DigitA", "Fn", "MediaPlayPause"] {
            assert_eq!(key(code, none, false), None, "{code}");
        }
    }

    #[test]
    fn only_a_key_that_is_held_has_no_letter() {
        for named in NAMED {
            let held = ["Shift", "Control", "Alt", "Meta", "CapsLock"]
                .iter()
                .any(|h| named.0.starts_with(h));
            assert_eq!(named.4 == 0, held, "{}", named.0);
        }
        assert_eq!(key("KeyQ", Mods::default(), false).unwrap().sign, u16::from(b'q'));
    }

    #[test]
    fn what_is_held_goes_with_it() {
        let held = Mods {
            shift: true,
            meta: true,
            ..Mods::default()
        };
        assert_eq!(key("Numpad1", held, true).unwrap().flags, 1 << 1 | 1 << 7 | 1 << 9 | 1 << 13);
    }
}
