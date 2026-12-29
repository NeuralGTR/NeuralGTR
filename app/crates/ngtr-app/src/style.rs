//! NeuralGTR's look (docs/product/web.md#design): plain black and white with neutral greys, hairlines instead of boxes,
//! round buttons, Geist. The colours and icons are the web app's (`globals.css`, `icons.tsx`).

use std::cell::Cell;
use std::sync::OnceLock;

use everglass::prelude::*;
use everglass::{Color, FontUse};
use ngtr_chat::Palette;

pub(crate) const fn rgb(hex: u32) -> Color {
    Color::from_rgba8((hex >> 16) as u8, (hex >> 8) as u8, hex as u8, 255)
}

/// How much a dialog blurs what is behind it (`backdrop-blur-[3px]`). Glass takes twice the number CSS does.
pub const BEHIND: f64 = 6.0;

/// A line of `border-dashed`, one pixel wide: the pieces and gaps browsers make.
pub fn dashes(b: El<crate::Msg>) -> El<crate::Msg> {
    b.dashed(3.0, 2.0)
}

/// Comes up into its place as it first appears (`animate-fade-up`). At once for people who asked for less motion.
pub fn rise<M>(e: El<M>) -> El<M> {
    e.motion(Spring::snappy()).enter(Enter::from(0.0, 6.0))
}
/// The corners of round buttons, also as tall as a finger needs them.
pub const ROUND: f64 = 22.0;

fn plain(dark: bool) -> Theme {
    if dark {
        Theme {
            dark,
            background: rgb(0x21_21_21),
            surface: rgb(0x2a_2a_2a),
            raised: rgb(0x2a_2a_2a),
            border: rgb(0x38_38_38),
            text: rgb(0xec_ec_ec),
            muted: rgb(0xa3_a3_a3),
            accent: rgb(0xec_ec_ec),
            on_accent: rgb(0x0d_0d_0d),
            danger: rgb(0xff_6b_61),
            selection: selected(rgb(0xec_ec_ec)),
        }
    } else {
        Theme {
            dark,
            background: rgb(0xff_ff_ff),
            surface: rgb(0xf4_f4_f4),
            raised: rgb(0xff_ff_ff),
            border: rgb(0xe5_e5_e5),
            text: rgb(0x0d_0d_0d),
            muted: rgb(0x5d_5d_5d),
            accent: rgb(0x0d_0d_0d),
            on_accent: rgb(0xff_ff_ff),
            danger: rgb(0xd0_34_2c),
            selection: selected(rgb(0x0d_0d_0d)),
        }
    }
}

/// The colours of a theme that [`Theme`] has no place for.
#[derive(Clone, Copy)]
struct More {
    sidebar: Color,
    hover: Color,
    code: Color,
    soft: (Color, Color),
    remark: Color,
}

impl More {
    fn plain(dark: bool) -> More {
        if dark {
            More {
                sidebar: rgb(0x17_17_17),
                hover: rgb(0x30_30_30),
                code: rgb(0x17_17_17),
                soft: (rgb(0x30_30_30), rgb(0xff_ff_ff)),
                remark: rgb(0x8f_8e_89),
            }
        } else {
            More {
                sidebar: rgb(0xf9_f9_f9),
                hover: rgb(0xec_ec_ec),
                code: rgb(0xf7_f7_f7),
                soft: (rgb(0xf1_f1_f1), rgb(0x0d_0d_0d)),
                remark: rgb(0x8a_89_84),
            }
        }
    }
}

thread_local! {
    /// Of the theme the user chose, for the window's thread; none for plain light and dark.
    static CHOSEN: Cell<Option<More>> = const { Cell::new(None) };
}

/// The window's colours: plain light or dark, or a theme on it.
pub fn theme(dark: bool, own: Option<&Palette>) -> Theme {
    let plain = plain(dark);
    let Some(own) = own else {
        CHOSEN.set(None);
        return plain;
    };
    let of = |name: &str, otherwise: Color| hex(own.colors.get(name)).unwrap_or(otherwise);
    let more = More::plain(dark);
    CHOSEN.set(Some(More {
        sidebar: of("sidebar", more.sidebar),
        hover: of("hover", more.hover),
        code: of("code", more.code),
        soft: (of("accent-soft", more.soft.0), of("accent-ink", more.soft.1)),
        remark: of("hl-comment", more.remark),
    }));
    let (background, surface) = (of("background", plain.background), of("surface", plain.surface));
    Theme {
        background,
        surface,
        raised: if dark { surface } else { background },
        border: of("border", plain.border),
        text: of("foreground", plain.text),
        muted: of("muted", plain.muted),
        accent: of("accent", plain.accent),
        on_accent: of("accent-foreground", plain.on_accent),
        danger: of("danger", plain.danger),
        selection: selected(of("foreground", plain.text)),
        ..plain
    }
}

/// Behind selected words: what is there shows through, such as the red and green of a diff.
fn selected(text: Color) -> Color {
    text.with_alpha(0.18)
}

/// `#rrggbb` or `#rrggbbaa`
pub(crate) fn hex(color: Option<&String>) -> Option<Color> {
    let digits = color?.strip_prefix('#')?;
    let n = u32::from_str_radix(digits, 16).ok()?;
    match digits.len() {
        6 => Some(rgb(n)),
        8 => Some(rgb(n >> 8).with_alpha((n & 0xff) as f32 / 255.0)),
        _ => None,
    }
}

fn more(t: &Theme) -> More {
    CHOSEN.get().unwrap_or_else(|| More::plain(t.dark))
}

/// Behind the sections in Settings.
pub fn sections(t: &Theme) -> Color {
    more(t).sidebar
}

/// How much of what is under it one layer of the sidebar's colour lets through, in the web app's desktop window (`html[data-desktop]
/// .bg-sidebar`).
const THROUGH: f32 = 0.38;

/// Behind the session tabs: one layer on the window's background.
pub fn strip(t: &Theme) -> Color {
    everglass::over(more(t).sidebar.with_alpha(1.0 - THROUGH), t.background)
}

/// Behind the sidebar: two layers, as the web app draws it.
pub fn sidebar(t: &Theme) -> Color {
    everglass::over(more(t).sidebar.with_alpha(1.0 - THROUGH), strip(t))
}

/// The same over the desktop, which a Mac shows through it.
pub fn over_desktop(t: &Theme) -> Color {
    more(t).sidebar.with_alpha(1.0 - THROUGH)
}

/// Behind what is under the pointer or chosen.
pub fn hover(t: &Theme) -> Color {
    more(t).hover
}

pub fn code(t: &Theme) -> Color {
    more(t).code
}

/// Behind a document's icon, and the icon on it.
pub fn soft(t: &Theme) -> (Color, Color) {
    more(t).soft
}

/// The dot, and the line, of what waits for the user.
pub const WAITS: Color = rgb(0xd9_77_06);
// Tailwind's emerald and amber: what runs or fits, and what is tight.
pub const GREEN: Color = rgb(0x00_bc_7d);
pub const GREEN_INK: Color = rgb(0x00_99_66);
pub const AMBER: Color = rgb(0xfe_9a_00);
pub const AMBER_INK: Color = rgb(0xe1_71_00);

/// How dark the shadow is of what is over the rest: menus, bars, dialogs (`--shadow` in `globals.css`).
pub fn shade(t: &Theme) -> Color {
    Color::BLACK.with_alpha(if t.dark { 0.55 } else { 0.1 })
}

/// Something over the rest, with that shadow. Its words don't take the colour of the button it opens from.
pub fn over<M>(t: &Theme, e: El<M>) -> El<M> {
    e.shadow(8.0, 24.0, shade(t)).color(t.text)
}

/// A menu with the web app's own shadow.
pub fn menu<M>(t: &Theme) -> El<M> {
    over(t, ui::menu(t))
}

/// The letters of a dialog's or a page's heading this large are a little closer (`tracking-tight`).
pub fn tight(size: f32) -> f32 {
    size * -0.025
}

/// The letters of a small heading in capitals are a little further apart (`tracking-wide` at 12 px).
pub const WIDE: f32 = 0.3;

/// Words that say what is being done or waited for, with a light that sweeps over them (`.shimmer-text`).
pub fn shimmer<M>(t: &Theme, words: El<M>) -> El<M> {
    words.color(t.muted).shimmer(t.text, 2.2)
}

/// The red of a line that says what went wrong, where the web app has Tailwind's instead of the theme's `danger`.
pub fn red(t: &Theme) -> Color {
    if t.dark { rgb(0xff_64_67) } else { rgb(0xe7_00_0b) }
}

/// What a session is doing, as a dot before its name.
pub fn dot(t: &Theme, waits: bool, running: bool, unread: bool) -> Option<El<crate::Msg>> {
    let dot = |c: Color| row().fixed().size(8.0, 8.0).radius(4.0).fill(c);
    match (waits, running, unread) {
        (true, ..) => Some(dot(WAITS)),
        (_, true, _) => Some(dot(t.accent).pulse(2.0, 0.0)),
        (.., true) => Some(dot(t.accent)),
        _ => None,
    }
}

/// For words about what waits for the user.
pub fn waiting(t: &Theme) -> Color {
    rgb(if t.dark { 0xfb_bf_24 } else { 0x92_40_0e })
}

/// On a pill that says something waits.
pub fn pill_ink(t: &Theme) -> Color {
    rgb(if t.dark { 0xfb_bf_24 } else { 0xb4_53_09 })
}

/// The ink of added and removed lines, for the counts.
pub fn change(t: &Theme) -> (Color, Color) {
    (rgb(0x16_a3_4a), t.danger)
}

/// Behind added and removed lines.
pub fn changed(t: &Theme) -> (Color, Color) {
    (rgb(0x22_c5_5e).with_alpha(0.16), t.danger.with_alpha(0.16))
}

/// Geist, in every weight. Letters it doesn't have come from the system.
pub fn fonts() -> Vec<(FontUse, Vec<u8>)> {
    // The last one is asked first.
    vec![
        (FontUse::Text("Geist Ext"), include_bytes!("../fonts/GeistExt.ttf").to_vec()),
        (FontUse::Text("Geist"), include_bytes!("../fonts/Geist.ttf").to_vec()),
        (
            FontUse::Mono("Geist Mono Ext"),
            include_bytes!("../fonts/GeistMonoExt.ttf").to_vec(),
        ),
        (FontUse::Mono("Geist Mono"), include_bytes!("../fonts/GeistMono.ttf").to_vec()),
    ]
}

#[derive(Clone, Copy)]
pub enum Pic {
    Folder,
    File,
    Terminal,
    Search,
    Edit,
    Plus,
    Up,
    Down,
    Sidebar,
    Globe,
    Dots,
    Close,
    Panel,
    Code,
    Branch,
    Shield,
    Trash,
    Archive,
    Undo,
    Back,
    Forward,
    Check,
    Less,
    Copy,
    Bulb,
    Info,
    Refresh,
    Collapse,
    Bubble,
    Book,
    Sparkle,
    Redo,
    Clock,
    Next,
    Clip,
    Before,
    Users,
    Shuffle,
    Incognito,
    Save,
    Pin,
    Download,
    Alert,
    Image,
    Video,
    Bolt,
    Settings,
    Sun,
    Moon,
    Monitor,
    SignOut,
    Models,
    Key,
    Sliders,
    Server,
    Fold,
    Chip,
    Speaker,
    Mic,
    Scale,
    Link,
    Keyboard,
    /// Up and to the right: opens somewhere else.
    Away,
    /// The Tab key, whose sign our font lacks.
    TabKey,
    Chart,
    Canvas,
    Heart,
    Flag,
    Share,
    Lock,
    Upload,
    ArrowDown,
    User,
    Wave,
    Expand,
    Cloud,
    SpeakerOff,
    ZoomIn,
    ZoomOut,
    Calendar,
}

pub fn pic(p: Pic, size: f32) -> El<crate::Msg> {
    static ALL: OnceLock<Vec<Icon>> = OnceLock::new();
    const PATHS: [(&str, f64); 80] = [
        ("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z", 1.8),
        ("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8ZM14 3v5h5", 1.8),
        (
            "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3M13 15h4",
            1.8,
        ),
        ("M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-3.5-3.5", 1.8),
        ("M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z", 1.8),
        ("M12 5v14M5 12h14", 1.8),
        ("M12 19V5M5 12l7-7 7 7", 2.2),
        ("M6 9l6 6 6-6", 2.0),
        (
            "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 4v16",
            1.8,
        ),
        (
            "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z",
            1.8,
        ),
        ("M5 12h.01M12 12h.01M19 12h.01", 3.4),
        ("M6 6l12 12M18 6L6 18", 1.8),
        (
            "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM15 4v16",
            1.8,
        ),
        ("m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16", 1.8),
        (
            "M4 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0M16 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 7v10M18 9c0 5-6 4-11.2 8.4",
            1.8,
        ),
        ("M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6ZM9 12l2 2 4-4", 1.8),
        ("M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3", 1.8),
        ("M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4", 1.8),
        ("M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11", 1.8),
        ("M19 12H5M12 19l-7-7 7-7", 1.8),
        ("M5 12h14M12 5l7 7-7 7", 1.8),
        ("M5 12.5l4.5 4.5L19 7.5", 2.2),
        ("M6 15l6-6 6 6", 2.0),
        (
            "M11.5 9h7a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5h-7a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 11.5 9ZM5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5",
            1.8,
        ),
        (
            "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z",
            1.8,
        ),
        ("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 11v5M12 8h.01", 1.8),
        ("M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4", 1.8),
        ("M14 10l6-6M14 10V5.5M14 10h4.5M10 14l-6 6M10 14v4.5M10 14H5.5", 1.8),
        ("M20 12a8 8 0 0 1-11.8 7L4 20l1-4.2A8 8 0 1 1 20 12ZM8.5 12h7", 1.8),
        (
            "M5 19.5V5.5A2.5 2.5 0 0 1 7.5 3H19v14H7.5A2.5 2.5 0 0 0 5 19.5 1.5 1.5 0 0 0 6.5 21H19v-4",
            1.8,
        ),
        (
            "M11 4.5 12.6 9a2 2 0 0 0 1.2 1.2l4.5 1.6-4.5 1.6a2 2 0 0 0-1.2 1.2L11 19.1l-1.6-4.5a2 2 0 0 0-1.2-1.2l-4.5-1.6 4.5-1.6A2 2 0 0 0 9.4 9ZM19 3v4M17 5h4",
            1.8,
        ),
        ("m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13", 1.8),
        ("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3 2", 1.8),
        ("M9 6l6 6-6 6", 2.0),
        (
            "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48",
            1.8,
        ),
        ("M15 6l-6 6 6 6", 2.0),
        (
            "M5.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8",
            1.8,
        ),
        (
            "M3 7h3.5a4 4 0 0 1 3.3 1.8l4.4 6.4a4 4 0 0 0 3.3 1.8H21M3 17h3.5a4 4 0 0 0 3.3-1.8l.5-.8M21 7h-3.5a4 4 0 0 0-3.3 1.8l-.5.8M18 4l3 3-3 3M18 14l3 3-3 3",
            1.8,
        ),
        (
            "M2.5 11h19M5 11l1.8-5.2a1 1 0 0 1 1.3-.6L12 6.5l3.9-1.3a1 1 0 0 1 1.3.6L19 11M5 16.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M14 16.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M10 16.5c1.2-.8 2.8-.8 4 0",
            1.8,
        ),
        ("M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4-6.5 4v-16a1 1 0 0 1 1-1z", 1.8),
        ("M9 4h6l-1 6 4 3v2H6v-2l4-3ZM12 15v6", 1.8),
        ("M12 4v11M7 10l5 5 5-5M5 20h14", 1.8),
        ("M12 4 2.5 20h19L12 4ZM12 10v4.5M12 17.5v.01", 1.8),
        (
            "M6 4.5h12a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V7A2.5 2.5 0 0 1 6 4.5ZM7.4 10a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0M20.5 16l-4.6-4.6a1.5 1.5 0 0 0-2.1 0L5 20",
            1.8,
        ),
        (
            "M5.5 6h8A2.5 2.5 0 0 1 16 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 3 15.5v-7A2.5 2.5 0 0 1 5.5 6ZM16 10.5l4.2-2.6a.5.5 0 0 1 .8.4v7.4a.5.5 0 0 1-.8.4L16 13.5",
            1.8,
        ),
        ("M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z", 1.8),
        (
            "M4 7h10M18 7h2M4 17h4M12 17h8M14 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
            1.8,
        ),
        (
            "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
            1.8,
        ),
        ("M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z", 1.8),
        (
            "M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 20h8M12 16v4",
            1.8,
        ),
        ("M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10", 1.8),
        (
            "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM14 4v16M17 8h1M17 12h1",
            1.8,
        ),
        ("M4 15a4 4 0 1 0 8 0a4 4 0 1 0-8 0M10.8 12.2l9.2-9.2M17 6l3 3M14.5 8.5l2 2", 1.8),
        (
            "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M16 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
            1.8,
        ),
        (
            "M5 4h14a1.5 1.5 0 0 1 1.5 1.5V9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 9V5.5A1.5 1.5 0 0 1 5 4ZM5 13.5h14a1.5 1.5 0 0 1 1.5 1.5v3.5A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5V15A1.5 1.5 0 0 1 5 13.5ZM7.5 7.25h.01M7.5 16.75h.01",
            1.75,
        ),
        ("m6 15 6-6 6 6", 1.8),
        (
            "M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM10 10h4v4h-4zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4",
            1.8,
        ),
        ("M11 5 6 9H3v6h3l5 4ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13", 1.8),
        (
            "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
            1.8,
        ),
        (
            "M12 4v16M8 20h8M5 7h14M12 4l-1 3h2ZM5 7l-3 6a3 3 0 0 0 6 0ZM19 7l-3 6a3 3 0 0 0 6 0Z",
            1.8,
        ),
        (
            "M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1",
            1.8,
        ),
        (
            "M4.5 6h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10",
            1.8,
        ),
        ("M7 17 17 7M8 7h9v9", 1.8),
        ("M2 12h16M12.5 7l5.5 5-5.5 5M21.5 6.5v11", 1.8),
        ("M5 20v-7M12 20V4M19 20V9", 1.8),
        (
            "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM13 4v16M16 9h2M16 13h2",
            1.8,
        ),
        (
            "M12 20s-7.5-4.6-9.2-9.4A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 9.2 4C19.5 15.4 12 20 12 20Z",
            1.8,
        ),
        ("M5 21V4M5 4h11l-2 4 2 4H5", 1.8),
        ("M12 15V3M7 8l5-5 5 5M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6", 1.8),
        (
            "M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2ZM8 11V8a4 4 0 0 1 8 0v3",
            1.8,
        ),
        ("M12 15V4M7 9l5-5 5 5M5 20h14", 1.8),
        ("M12 5v14M19 12l-7 7-7-7", 1.8),
        ("M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4.5 20.5a7.5 7.5 0 0 1 15 0", 1.8),
        ("M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4", 1.8),
        ("M20 4l-6 6M20 4h-4.5M20 4v4.5M4 20l6-6M4 20h4.5M4 20v-4.5", 1.8),
        (
            "M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.75 5.75 0 0 1 11.1 1.2A3.95 3.95 0 0 1 17.5 18.5H7Z",
            1.8,
        ),
        ("M11 5 6 9H3v6h3l5 4ZM16 9.5l5 5M21 9.5l-5 5", 1.8),
        ("M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-3.5-3.5M8 11h6M11 8v6", 1.8),
        ("M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M20 20l-3.5-3.5M8 11h6", 1.8),
        (
            "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM4 10h16M8 2v4M16 2v4",
            1.8,
        ),
    ];
    let all = ALL.get_or_init(|| {
        PATHS
            .iter()
            .map(|(path, line)| Icon::lines(path, 24.0, *line).expect("a path of ours"))
            .collect()
    });
    icon(&all[p as usize], size)
}

/// Our mark (`LogoMark`), in the ink of what is around it.
pub fn logo(size: f32) -> El<crate::Msg> {
    static MARK: OnceLock<Icon> = OnceLock::new();
    const PATH: &str =
        "M50 0H112L225 188.5V0H250A50 50 0 0 1 300 50V250A50 50 0 0 1 250 300H188L75 111.5V300H50A50 50 0 0 1 0 250V50A50 50 0 0 1 50 0Z";
    icon(MARK.get_or_init(|| Icon::filled(PATH, 300.0).expect("a path of ours")), size)
}

/// The colour of a part of code; none for what stays as it is.
pub fn ink(t: &Theme, kind: ngtr_text::highlight::Kind) -> Option<Color> {
    use ngtr_text::highlight::Kind;
    let (light, dark) = match kind {
        Kind::Plain => return None,
        Kind::Removed => return Some(t.danger),
        Kind::Keyword => (0xc2_18_5b, 0xf4_72_b6),
        Kind::Text | Kind::Added => (0x2e7d32, 0x86efac),
        Kind::Number => (0xb4_53_09, 0xfd_ba_74),
        Kind::Remark => return Some(more(t).remark),
        Kind::Name => (0x1d_4e_d8, 0x93_c5_fd),
        Kind::Type => (0x7c_3a_ed, 0xc4_b5_fd),
        Kind::Field => (0x0e_74_90, 0x67_e8_f9),
    };
    Some(rgb(if t.dark { dark } else { light }))
}

/// Words of another size on a line, as a share of the line's own: a chip nobody sees.
pub(crate) fn smaller(size: f32) -> everglass::Chip {
    everglass::Chip {
        pad: (0.0, 0.0),
        size,
        ..everglass::Chip::new(Color::TRANSPARENT)
    }
}

/// Code in its colours, remarks in italics.
pub fn coloured(t: &Theme, language: Option<&str>, code: &str) -> El<crate::Msg> {
    use ngtr_text::highlight::{Kind, highlight};
    let Some(parts) = language.and_then(|l| highlight(l, code)) else {
        return text(code.to_owned());
    };
    let spans = parts.into_iter().map(|(kind, s)| {
        let s = Span::new(s);
        let s = if kind == Kind::Remark { s.italic() } else { s };
        match ink(t, kind) {
            Some(c) => s.color(c),
            None => s,
        }
    });
    rich(spans.collect())
}

/// A button's shape and words. The web app's are medium when filled and regular when not, unlike the framework's.
pub(crate) fn pill(words: String, weight: f32, press: crate::Msg) -> El<crate::Msg> {
    row()
        .fixed()
        .center()
        .min_h(36.0)
        .px(16.0)
        .radius(ROUND)
        .target()
        .on_press(press)
        .child(text(words).font_size(14.0).line_height(20.0 / 14.0).weight(weight).truncate())
}

/// The filled button, one to a place.
pub fn main_button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    pill(words, 500.0, press)
        .fill(t.accent)
        .hover_fill(t.accent.with_alpha(0.9))
        .color(t.on_accent)
}

/// The filled button in the colour of the text: the web app's `bg-foreground`, which a theme's accent doesn't change.
pub fn ink_button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    pill(words, 500.0, press).fill(t.text).color(t.background)
}

/// A button with an edge.
pub fn button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    pill(words, 400.0, press)
        .border(1.0, t.border)
        .fill(t.background)
        .hover_fill(hover(t))
}

/// Off, and as pale as the web app draws it (its `disabled:opacity-…`): the framework's own is half.
pub fn off(button: El<crate::Msg>, off: bool, opacity: f32) -> El<crate::Msg> {
    button.when(off, pale(opacity))
}

/// The same for the middle of a chain: `.when(busy, pale(0.4))`.
pub fn pale(opacity: f32) -> impl FnOnce(El<crate::Msg>) -> El<crate::Msg> {
    move |b| b.disabled(true).opacity(opacity * 2.0)
}

/// A field to type in (`input` in `web/src/components/chat/settings-controls.tsx`).
pub fn blank(t: &Theme, value: &str, name: String, hint: String) -> El<crate::Msg> {
    input(value)
        .label(name)
        .placeholder(hint)
        // A page's own colour for it: half of the text's.
        .placeholder_color(t.text.with_alpha(0.5))
        .font_size(14.0)
        .line_height(20.0 / 14.0)
        .px(14.0)
        .py(10.0)
        .radius(8.0)
        .border(1.0, t.border)
        .focus_border(t.muted)
        .fill(t.background)
        .target()
}

/// How wide a dialog is in a window this wide: the web app's rule, and what a browser leaves free beside any dialog.
/// Always even: in two columns of half a pixel, a line that just fits can be measured on one line and drawn on two.
pub fn dialog_width(window: f64, most: f64) -> f32 {
    (((window - 38.0) / 2.0).floor() * 2.0).min(most) as f32
}

/// `secondaryBtn`, beside it.
pub fn outline(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    row()
        .fixed()
        .center()
        .min_h(38.0)
        .px(16.0)
        .radius(ROUND)
        .border(1.0, t.border)
        .fill(t.background)
        .hover_fill(hover(t))
        .target()
        .on_press(press)
        .child(text(words).font_size(14.0).line_height(20.0 / 14.0).truncate())
}

/// One of a list, as wide as a field.
pub fn pick(t: &Theme, name: String, choices: Vec<(String, crate::Msg)>, on: usize) -> El<crate::Msg> {
    ui::select(t, name, choices, on)
        .font_size(14.0)
        .radius(8.0)
        .px(14.0)
        .min_h(38.0)
        .fill(t.background)
}

/// The square of **Stop** (`StopIcon`, whose square is 10 of its 24).
pub fn stop(size: f32) -> El<crate::Msg> {
    row().fixed().size(size, size).radius(f64::from(size) / 5.0)
}

/// A switch, 40 by 24 (`Switch` in inspector.tsx), in a box that a finger can hit.
pub fn switch(t: &Theme, on: bool, name: String, press: crate::Msg) -> El<crate::Msg> {
    switch_of(t, on, name, press, 40.0)
}

/// The settings' switch, which an automation has too: a little wider.
pub fn wide_switch(t: &Theme, on: bool, name: String, press: crate::Msg) -> El<crate::Msg> {
    switch_of(t, on, name, press, 44.0)
}

/// The dot before a line of a list, in front of words of 13 or 14 pixels in lines of 20, as a browser draws it.
pub fn bullet(ink: Color, room: f32) -> El<crate::Msg> {
    let dot = row().size(5.0, 5.0).radius(2.5).fill(ink);
    row().fixed().size(room, 20.0).justify(Justify::End).pe(10.5).child(dot)
}

fn switch_of(t: &Theme, on: bool, name: String, press: crate::Msg, wide: f32) -> El<crate::Msg> {
    let knob = row()
        .key("knob")
        .size(20.0, 20.0)
        .radius(10.0)
        .fill(t.background)
        .motion(Spring::snappy());
    let pill = row()
        .fixed()
        .size(wide, 24.0)
        .px(2.0)
        .radius(12.0)
        .fill(if on { t.accent } else { t.border })
        .justify(if on { Justify::End } else { Justify::Start })
        .child(knob);
    row()
        .fixed()
        .center()
        .radius(12.0)
        .target()
        .role(Role::Switch)
        .label(name)
        .checked(on)
        .on_press(press)
        .child(pill)
}

/// A button that is only words.
pub fn plain_button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    button(t, words, press).border(0.0, t.border).color(t.muted)
}

/// A choice that is only words until the pointer is on it, for the composer.
pub fn quiet_select(t: &Theme, name: String, choices: Vec<(String, crate::Msg)>, on: usize) -> El<crate::Msg> {
    quiet_select_of(t, name, choices, on, 14.0, 20.0)
}

/// The same with words of another size, and the height of their line.
pub fn quiet_select_of(t: &Theme, name: String, choices: Vec<(String, crate::Msg)>, on: usize, size: f32, line: f32) -> El<crate::Msg> {
    let shown = text(chosen(&choices, on)).font_size(size).line_height(line / size);
    let head = row()
        .min_h(36.0)
        .radius(ROUND)
        .ps(12.0)
        .gap(4.0)
        .fill(t.background)
        .hover_fill(hover(t))
        .color(t.muted)
        .hover_color(t.text)
        .child(shown.truncate().grow())
        .child(icon(ui::Glyph::Down.icon(), 16.0).color(t.muted));
    choosing(t, head, name, choices, on)
}

/// A choice that stands as a line of a dialog: its words in the dialog's own colour, a small arrow behind them, and
/// nothing around it.
pub fn word_select(t: &Theme, name: String, choices: Vec<(String, crate::Msg)>, on: usize) -> El<crate::Msg> {
    let shown = text(chosen(&choices, on)).font_size(14.0).line_height(20.0 / 14.0).weight(500.0);
    let head = row()
        // The web app's line around a choice is a little taller than its words.
        .min_h(26.0)
        .gap(6.0)
        .child(shown.truncate())
        .child(pic(Pic::Down, 14.0).color(t.muted));
    choosing(t, head, name, choices, on)
}

fn chosen(choices: &[(String, crate::Msg)], on: usize) -> String {
    choices.get(on).map_or_else(String::new, |c| c.0.clone())
}

/// What makes `head` a choice: its name, and the menu a press opens.
fn choosing(t: &Theme, head: El<crate::Msg>, name: String, choices: Vec<(String, crate::Msg)>, on: usize) -> El<crate::Msg> {
    let theme = *t;
    head.target()
        .role(Role::ComboBox)
        .label(format!("{name}: {}", chosen(&choices, on)))
        .popup(Side::Below, move || {
            let lines = choices.iter().enumerate().map(|(i, (words, m))| {
                let tick = if i == on {
                    icon(ui::Glyph::Check.icon(), 16.0)
                } else {
                    row().fixed().size(16.0, 16.0)
                };
                ui::menu_item(&theme, words.clone(), m.clone())
                    .role(Role::ListBoxOption)
                    .checked(i == on)
                    .child(tick)
            });
            menu(&theme).role(Role::ListBox).label(name.clone()).children(lines)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As a browser draws the web app's desktop window: `bg-sidebar` lets 38% through there, once behind the session tabs
    /// and twice behind the sidebar. Behind Settings' sections it is solid.
    #[test]
    fn the_sidebar_lets_the_background_through_as_in_the_web_app() {
        let ember = [("background", "#231b17"), ("sidebar", "#19120f")].map(|(k, v)| (k.to_owned(), v.to_owned()));
        let ember = Palette {
            id: "ember".into(),
            name: None,
            base: "dark".into(),
            colors: ember.into_iter().collect(),
        };
        let seen = |dark, own: Option<&Palette>| {
            let t = theme(dark, own);
            [sidebar(&t), strip(&t), sections(&t)].map(|c| {
                let c = c.to_rgba8();
                [c.r, c.g, c.b]
            })
        };
        let of = |all: [u32; 3]| all.map(|n| [(n >> 16) as u8, (n >> 8) as u8, n as u8]);
        assert_eq!(seen(false, None), of([0xfa_fa_fa, 0xfb_fb_fb, 0xf9_f9_f9]));
        assert_eq!(seen(true, None), of([0x18_18_18, 0x1b_1b_1b, 0x17_17_17]));
        assert_eq!(seen(true, Some(&ember)), of([0x1a_13_10, 0x1d_15_12, 0x19_12_0f]));
    }
}
