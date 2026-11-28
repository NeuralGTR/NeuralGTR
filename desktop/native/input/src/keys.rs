//! Key combinations as the model writes them ("cmd+shift+t", "Enter", "ctrl+c"), parsed once into a platform-neutral
//! form that each backend maps to its own codes.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mod {
    /// Command on macOS; Ctrl elsewhere (the shortcut key the user means by "cmd").
    Cmd,
    Ctrl,
    Alt,
    Shift,
    /// The Windows / Super key; Command on macOS.
    Meta,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    /// A printable ASCII character, lowercase for letters ('a', '1', '/').
    Char(char),
    Enter,
    Tab,
    Escape,
    Backspace,
    Delete,
    Space,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
    F(u8),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Combo {
    pub mods: Vec<Mod>,
    pub key: Key,
}

fn modifier(s: &str) -> Option<Mod> {
    Some(match s {
        "cmd" | "command" | "⌘" => Mod::Cmd,
        "ctrl" | "control" | "ctl" => Mod::Ctrl,
        "alt" | "option" | "opt" | "⌥" => Mod::Alt,
        "shift" | "⇧" => Mod::Shift,
        "meta" | "super" | "win" | "windows" => Mod::Meta,
        _ => return None,
    })
}

fn key(s: &str) -> Option<Key> {
    Some(match s {
        "enter" | "return" => Key::Enter,
        "tab" => Key::Tab,
        "escape" | "esc" => Key::Escape,
        "backspace" => Key::Backspace,
        "delete" | "del" | "forwarddelete" => Key::Delete,
        "space" => Key::Space,
        "up" | "arrowup" => Key::Up,
        "down" | "arrowdown" => Key::Down,
        "left" | "arrowleft" => Key::Left,
        "right" | "arrowright" => Key::Right,
        "home" => Key::Home,
        "end" => Key::End,
        "pageup" | "page_up" => Key::PageUp,
        "pagedown" | "page_down" => Key::PageDown,
        "plus" => Key::Char('+'),
        "minus" => Key::Char('-'),
        _ => {
            if let Some(n) = s.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()) {
                return (1..=12).contains(&n).then_some(Key::F(n));
            }
            let mut chars = s.chars();
            let c = chars.next()?;
            if chars.next().is_some() || !c.is_ascii_graphic() {
                return None;
            }
            Key::Char(c.to_ascii_lowercase())
        }
    })
}

/// "cmd+shift+t" → Combo. A lone "+" is the plus key; anything unknown is an error the model can read.
pub fn parse(text: &str) -> Result<Combo, String> {
    let t = text.trim().to_lowercase();
    if t.is_empty() {
        return Err("keys is empty.".into());
    }
    let parts: Vec<&str> = if t == "+" {
        vec!["+"]
    } else if let Some(head) = t.strip_suffix("++") {
        head.split('+').chain(std::iter::once("+")).collect()
    } else {
        t.split('+').map(str::trim).collect()
    };
    let (last, mods) = parts.split_last().ok_or("keys is empty.")?;
    let mut out = Vec::new();
    for m in mods {
        let m = modifier(m).ok_or_else(|| format!("Unknown modifier \"{m}\" in \"{text}\": use cmd, ctrl, alt, shift or meta."))?;
        if !out.contains(&m) {
            out.push(m);
        }
    }
    let key = key(last).ok_or_else(|| format!("Unknown key \"{last}\" in \"{text}\": use a letter, digit, symbol, Enter, Tab, Escape, Backspace, Delete, Space, arrows, Home, End, PageUp, PageDown or F1-F12."))?;
    Ok(Combo { mods: out, key })
}

/// The US-layout character and whether it needs Shift, for a character typed as a key (ASCII only).
pub fn unshifted(c: char) -> (char, bool) {
    const SHIFTED: &str = "~!@#$%^&*()_+{}|:\"<>?";
    const BASE: &str = "`1234567890-=[]\\;',./";
    if c.is_ascii_uppercase() {
        return (c.to_ascii_lowercase(), true);
    }
    match SHIFTED.find(c) {
        Some(i) => (BASE.as_bytes()[i] as char, true),
        None => (c, false),
    }
}

/// The X11 keysym for a key, and whether it needs Shift (US layout); used by the X11 and Wayland backends.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn keysym(k: Key) -> (u32, bool) {
    match k {
        Key::Enter => (0xff0d, false),
        Key::Tab => (0xff09, false),
        Key::Escape => (0xff1b, false),
        Key::Backspace => (0xff08, false),
        Key::Delete => (0xffff, false),
        Key::Space => (0x20, false),
        Key::Home => (0xff50, false),
        Key::Left => (0xff51, false),
        Key::Up => (0xff52, false),
        Key::Right => (0xff53, false),
        Key::Down => (0xff54, false),
        Key::PageUp => (0xff55, false),
        Key::PageDown => (0xff56, false),
        Key::End => (0xff57, false),
        Key::F(n) => (0xffbe + u32::from(n) - 1, false),
        Key::Char(c) => {
            let (base, shift) = unshifted(c);
            (base as u32, shift)
        }
    }
}

/// The X11 keysym of a modifier (Cmd is Ctrl on Linux).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn mod_keysym(m: Mod) -> u32 {
    match m {
        Mod::Cmd | Mod::Ctrl => 0xffe3,
        Mod::Alt => 0xffe9,
        Mod::Shift => 0xffe1,
        Mod::Meta => 0xffeb,
    }
}

/// The keysym that types a character: Latin-1 as itself, anything else as a Unicode keysym.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn char_keysym(c: char) -> u32 {
    let cp = c as u32;
    if (0x20..=0x7e).contains(&cp) || (0xa0..=0xff).contains(&cp) {
        cp
    } else {
        0x0100_0000 + cp
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_combinations() {
        let cases: &[(&str, &[Mod], Key)] = &[
            ("cmd+shift+t", &[Mod::Cmd, Mod::Shift], Key::Char('t')),
            ("Enter", &[], Key::Enter),
            ("ctrl+C", &[Mod::Ctrl], Key::Char('c')),
            ("alt+F4", &[Mod::Alt], Key::F(4)),
            ("cmd++", &[Mod::Cmd], Key::Char('+')),
            ("+", &[], Key::Char('+')),
            ("option + left", &[Mod::Alt], Key::Left),
            ("super+space", &[Mod::Meta], Key::Space),
            ("cmd+cmd+a", &[Mod::Cmd], Key::Char('a')),
            ("esc", &[], Key::Escape),
        ];
        for (text, mods, key) in cases {
            assert_eq!(
                parse(text),
                Ok(Combo {
                    mods: mods.to_vec(),
                    key: *key
                }),
                "{text}"
            );
        }
    }

    #[test]
    fn refuses_unknown_keys() {
        for text in ["", "hyper+a", "cmd+banana", "f13", "cmd+", "é"] {
            assert!(parse(text).is_err(), "{text}");
        }
    }

    #[test]
    fn keysyms() {
        assert_eq!(keysym(Key::Enter), (0xff0d, false));
        assert_eq!(keysym(Key::F(12)), (0xffc9, false));
        assert_eq!(keysym(Key::Char('?')), ('/' as u32, true));
        assert_eq!(char_keysym('A'), 0x41);
        assert_eq!(char_keysym('é'), 0xe9);
        assert_eq!(char_keysym('€'), 0x0100_20ac);
        assert_eq!(mod_keysym(Mod::Cmd), 0xffe3);
    }

    #[test]
    fn shift_for_us_layout() {
        assert_eq!(unshifted('A'), ('a', true));
        assert_eq!(unshifted('?'), ('/', true));
        assert_eq!(unshifted('_'), ('-', true));
        assert_eq!(unshifted('a'), ('a', false));
        assert_eq!(unshifted('5'), ('5', false));
    }
}
