//! NeuralGTR's look (docs/product/web.md#design): plain black and white with neutral greys, hairlines instead of boxes,
//! round buttons, Geist. The colours and icons are the web app's (`globals.css`, `icons.tsx`).

use std::sync::OnceLock;

use everglass::prelude::*;
use everglass::{Color, FontUse};

const fn rgb(hex: u32) -> Color {
    Color::from_rgba8((hex >> 16) as u8, (hex >> 8) as u8, hex as u8, 255)
}

/// The corners of round buttons, also as tall as a finger needs them.
pub const ROUND: f64 = 22.0;

pub fn theme(dark: bool) -> Theme {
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
            selection: rgb(0x4a_4a_4a),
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
            selection: rgb(0xd3_d3_d3),
        }
    }
}

pub fn sidebar(t: &Theme) -> Color {
    rgb(if t.dark { 0x17_17_17 } else { 0xf9_f9_f9 })
}

/// Behind what is under the pointer or chosen.
pub fn hover(t: &Theme) -> Color {
    rgb(if t.dark { 0x30_30_30 } else { 0xec_ec_ec })
}

pub fn code(t: &Theme) -> Color {
    rgb(if t.dark { 0x17_17_17 } else { 0xf7_f7_f7 })
}

/// Behind a document's icon, and the icon on it.
pub fn soft(t: &Theme) -> (Color, Color) {
    if t.dark {
        (rgb(0x30_30_30), rgb(0xff_ff_ff))
    } else {
        (rgb(0xf1_f1_f1), rgb(0x0d_0d_0d))
    }
}

/// For what waits for the user.
pub fn waiting(t: &Theme) -> Color {
    rgb(if t.dark { 0xfb_bf_24 } else { 0x92_40_0e })
}

/// The ink of added and removed lines, for the counts.
pub fn change(t: &Theme) -> (Color, Color) {
    (rgb(if t.dark { 0x4a_de_80 } else { 0x15_80_3d }), t.danger)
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
    Next,
    Sidebar,
    Globe,
    Dots,
    Close,
    Panel,
}

pub fn pic(p: Pic, size: f32) -> El<crate::Msg> {
    static ALL: OnceLock<Vec<Icon>> = OnceLock::new();
    const PATHS: [(&str, f64); 14] = [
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
        ("M9 6l6 6-6 6", 2.0),
        (
            "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 4v16",
            1.8,
        ),
        (
            "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z",
            1.8,
        ),
        ("M5 12h.01M12 12h.01M19 12h.01", 2.4),
        ("M6 6l12 12M18 6L6 18", 1.8),
        (
            "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM15 4v16",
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

/// The filled button, one to a place.
pub fn main_button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    ui::primary(t, words, press).radius(ROUND).px(16.0).weight(500.0)
}

/// A button with an edge.
pub fn button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    ui::button(t, words, press)
        .radius(ROUND)
        .px(16.0)
        .fill(t.background)
        .hover_fill(hover(t))
}

/// A button that is only words.
pub fn plain_button(t: &Theme, words: String, press: crate::Msg) -> El<crate::Msg> {
    button(t, words, press).border(0.0, t.border).color(t.muted)
}

/// A choice that is only words until the pointer is on it, for the composer.
pub fn quiet_select(t: &Theme, name: String, choices: Vec<(String, crate::Msg)>, on: usize) -> El<crate::Msg> {
    ui::select(t, name, choices, on)
        .radius(ROUND)
        .px(10.0)
        .gap(4.0)
        .border(0.0, t.border)
        .fill(t.background)
        .hover_fill(hover(t))
        .color(t.muted)
}
