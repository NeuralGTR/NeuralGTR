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
    /// The Mac's own number for the place on the keyboard.
    pub mac: i32,
    /// The letter the Mac gives with it when it writes none, or an American keyboard's. None for one that is only held:
    /// Chromium takes a Mac's key without a letter for that.
    pub sign: u16,
    pub flags: u32,
}

/// Name, Windows' number, the Mac's, and the Mac's letter for it.
const NAMED: [(&str, i32, i32, u16); 63] = [
    ("Enter", 0x0D, 0x24, 0x0D),
    ("NumpadEnter", 0x0D, 0x4C, 0x03),
    ("Tab", 0x09, 0x30, 0x09),
    ("Space", 0x20, 0x31, 0x20),
    ("Backspace", 0x08, 0x33, 0x7F),
    ("Escape", 0x1B, 0x35, 0x1B),
    ("Delete", 0x2E, 0x75, 0xF728),
    ("Insert", 0x2D, 0x72, 0xF746),
    ("Home", 0x24, 0x73, 0xF729),
    ("End", 0x23, 0x77, 0xF72B),
    ("PageUp", 0x21, 0x74, 0xF72C),
    ("PageDown", 0x22, 0x79, 0xF72D),
    ("ArrowLeft", 0x25, 0x7B, 0xF702),
    ("ArrowUp", 0x26, 0x7E, 0xF700),
    ("ArrowRight", 0x27, 0x7C, 0xF703),
    ("ArrowDown", 0x28, 0x7D, 0xF701),
    ("ShiftLeft", 0x10, 0x38, 0),
    ("ShiftRight", 0x10, 0x3C, 0),
    ("ControlLeft", 0x11, 0x3B, 0),
    ("ControlRight", 0x11, 0x3E, 0),
    ("AltLeft", 0x12, 0x3A, 0),
    ("AltRight", 0x12, 0x3D, 0),
    ("MetaLeft", 0x5B, 0x37, 0),
    ("MetaRight", 0x5C, 0x36, 0),
    ("CapsLock", 0x14, 0x39, 0),
    ("Semicolon", 0xBA, 0x29, 0x3B),
    ("Equal", 0xBB, 0x18, 0x3D),
    ("Comma", 0xBC, 0x2B, 0x2C),
    ("Minus", 0xBD, 0x1B, 0x2D),
    ("Period", 0xBE, 0x2F, 0x2E),
    ("Slash", 0xBF, 0x2C, 0x2F),
    ("Backquote", 0xC0, 0x32, 0x60),
    ("BracketLeft", 0xDB, 0x21, 0x5B),
    ("Backslash", 0xDC, 0x2A, 0x5C),
    ("BracketRight", 0xDD, 0x1E, 0x5D),
    ("Quote", 0xDE, 0x27, 0x27),
    ("IntlBackslash", 0xE2, 0x0A, 0x60),
    ("NumpadMultiply", 0x6A, 0x43, 0x2A),
    ("NumpadAdd", 0x6B, 0x45, 0x2B),
    ("NumpadSubtract", 0x6D, 0x4E, 0x2D),
    ("NumpadDecimal", 0x6E, 0x41, 0x2E),
    ("NumpadDivide", 0x6F, 0x4B, 0x2F),
    ("NumpadEqual", 0xBB, 0x51, 0x3D),
    ("NumLock", 0x90, 0x47, 0xF739),
    ("F1", 0x70, 0x7A, 0xF704),
    ("F2", 0x71, 0x78, 0xF705),
    ("F3", 0x72, 0x63, 0xF706),
    ("F4", 0x73, 0x76, 0xF707),
    ("F5", 0x74, 0x60, 0xF708),
    ("F6", 0x75, 0x61, 0xF709),
    ("F7", 0x76, 0x62, 0xF70A),
    ("F8", 0x77, 0x64, 0xF70B),
    ("F9", 0x78, 0x65, 0xF70C),
    ("F10", 0x79, 0x6D, 0xF70D),
    ("F11", 0x7A, 0x67, 0xF70E),
    ("F12", 0x7B, 0x6F, 0xF70F),
    ("F13", 0x7C, 0x69, 0xF710),
    ("F14", 0x7D, 0x6B, 0xF711),
    ("F15", 0x7E, 0x71, 0xF712),
    ("F16", 0x7F, 0x6A, 0xF713),
    ("F17", 0x80, 0x40, 0xF714),
    ("F18", 0x81, 0x4F, 0xF715),
    ("F19", 0x82, 0x50, 0xF716),
];
/// The Mac's numbers for A to Z, for 0 to 9, and for those at the side.
const LETTERS: [i32; 26] = [
    0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6,
];
const DIGITS: [i32; 10] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
const SIDE: [i32; 10] = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92];

/// The key at a place on the keyboard. None for one that Chromium has no use for.
pub fn key(code: &str, mods: Mods, again: bool) -> Option<Key> {
    let one = |rest: &str| (rest.len() == 1).then(|| rest.as_bytes()[0]);
    let letter = code.strip_prefix("Key").and_then(one).filter(u8::is_ascii_uppercase);
    let digit = code.strip_prefix("Digit").and_then(one).filter(u8::is_ascii_digit);
    let side = code.strip_prefix("Numpad").and_then(one).filter(u8::is_ascii_digit);
    let (windows, mac, sign) = match (letter, digit, side) {
        (Some(l), ..) => (l.into(), LETTERS[usize::from(l - b'A')], l.to_ascii_lowercase().into()),
        (_, Some(d), _) => (d.into(), DIGITS[usize::from(d - b'0')], d.into()),
        (.., Some(n)) => (0x60 + i32::from(n - b'0'), SIDE[usize::from(n - b'0')], n.into()),
        _ => NAMED.iter().find(|n| n.0 == code).map(|n| (n.1, n.2, n.3))?,
    };
    let flags = mods.flags() | if code.starts_with("Numpad") { KEYPAD } else { 0 } | if again { AGAIN } else { 0 };
    Some(Key { windows, mac, sign, flags })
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
        for (code, windows, mac) in [
            ("KeyA", 65, 0),
            ("KeyZ", 90, 6),
            ("Digit0", 48, 29),
            ("Digit9", 57, 25),
            ("Numpad8", 0x68, 91),
            ("Enter", 13, 36),
            ("ArrowDown", 40, 125),
            ("F12", 123, 111),
        ] {
            let k = key(code, none, false).unwrap();
            assert_eq!((k.windows, k.mac), (windows, mac), "{code}");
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
            assert_eq!(named.3 == 0, held, "{}", named.0);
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
