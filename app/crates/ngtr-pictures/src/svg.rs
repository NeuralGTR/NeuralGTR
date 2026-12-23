//! SVG files and the illustrations models write, as pictures. Nothing in one runs, and nothing it names outside itself is loaded.

use std::sync::{Arc, LazyLock};

use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::fontdb::{Database, Family, Query};
use resvg::usvg::{FontdbResolver, ImageHrefResolver, Options, Resolvers, Tree};

use crate::Unreadable;

/// The longer side of what is drawn, in pixels.
const MOST: f32 = 3000.0;
/// What a browser takes for the system's own font, which has no name to find it by.
const SYSTEM: [&str; 4] = ["-apple-system", "BlinkMacSystemFont", "ui-sans-serif", "system-ui"];

pub struct Drawing {
    pub width: u32,
    pub height: u32,
    /// Red, green, blue and alpha.
    pub pixels: Vec<u8>,
    /// How wide it asks to be; none when it takes all there is.
    pub wide: Option<f32>,
}

/// Read once, and only when something has words.
static FONTS: LazyLock<(Arc<Database>, String)> = LazyLock::new(|| {
    let mut db = Database::new();
    db.load_system_fonts();
    let there = |names: &[&str]| {
        let named = |n: &&&str| {
            let families = &[Family::Name(n)];
            db.query(&Query {
                families,
                ..Query::default()
            })
            .is_some()
        };
        names.iter().find(named).map(|n| (*n).to_owned())
    };
    // The generic names mean Arial, Times New Roman and Courier New, which not every computer has.
    let sans = there(&["Helvetica Neue", "Segoe UI", "Arial", "Noto Sans", "DejaVu Sans", "Liberation Sans"]);
    let serif = there(&["Times New Roman", "Noto Serif", "DejaVu Serif", "Liberation Serif"]).or_else(|| sans.clone());
    let mono = there(&["Menlo", "Consolas", "Noto Sans Mono", "DejaVu Sans Mono", "Liberation Mono"]);
    let sans = sans.unwrap_or_else(|| "Arial".to_owned());
    db.set_sans_serif_family(sans.clone());
    if let Some(serif) = serif {
        db.set_serif_family(serif);
    }
    if let Some(mono) = mono {
        db.set_monospace_family(mono);
    }
    (Arc::new(db), sans)
});

/// Where the first `<svg ...` starts and ends, without its `>`.
fn root(source: &str) -> Option<(usize, usize)> {
    let from = source
        .match_indices("<svg")
        .find(|(i, _)| source[i + 4..].starts_with(|c: char| c.is_whitespace() || c == '>'))?
        .0;
    let mut quote = None;
    for (i, c) in source[from..].char_indices() {
        match (quote, c) {
            (None, '"' | '\'') => quote = Some(c),
            (Some(q), c) if q == c => quote = None,
            (None, '>') => return Some((from, from + i)),
            _ => {}
        }
    }
    None
}

/// As a page reads it: the names of what it uses may be left out, and the system's font has a name.
fn mended(source: &str) -> Option<(String, bool)> {
    let (from, to) = root(source)?;
    let tag = &source[from..to];
    let mut names = String::new();
    if !tag.contains("xmlns=") {
        names.push_str(" xmlns=\"http://www.w3.org/2000/svg\"");
    }
    if source.contains("xlink:") && !source.contains("xmlns:xlink=") {
        names.push_str(" xmlns:xlink=\"http://www.w3.org/1999/xlink\"");
    }
    let sized = tag.split_whitespace().any(|a| a.starts_with("width=") && !a.contains('%'));
    let whole = format!("{}{names}{}", &source[..from + 4], &source[from + 4..]);
    let mut parts = whole.split("font-family");
    let mut out = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let end = part.find([';', '>', '}']).unwrap_or(part.len());
        let named = SYSTEM.iter().fold(part[..end].to_owned(), |s, n| s.replace(n, "sans-serif"));
        out.push_str("font-family");
        out.push_str(&named);
        out.push_str(&part[end..]);
    }
    Some((out.replace("&nbsp;", "&#160;"), sized))
}

/// Draws one with two pixels for each of its own, as `room` wide when it doesn't say how wide it is. `ink` is the colour
/// of what is drawn in the colour of the text around it, as `#rrggbb`. The error says what is wrong with it.
pub fn svg(source: &str, room: f32, ink: &str) -> Result<Drawing, String> {
    let unreadable = || Unreadable.to_string();
    let (source, sized) = mended(source).ok_or_else(unreadable)?;
    let words = source.contains("<text");
    let options = Options {
        font_family: if words { FONTS.1.clone() } else { String::new() },
        font_size: 16.0,
        style_sheet: Some(format!("svg {{ color: {ink} }}")),
        ..Options::default()
    };
    // Only a picture that is written into the file itself.
    let image_href = ImageHrefResolver {
        resolve_string: Box::new(|_, _, _| None),
        ..ImageHrefResolver::default()
    };
    let font = FontdbResolver::new(|| FONTS.0.clone());
    let tree = Tree::from_str(&source, &options, &Resolvers { image_href, font: &font }).map_err(|e| e.to_string())?;
    let size = tree.size();
    let wide = if sized { size.width() } else { room };
    let by = (wide * 2.0 / size.width()).min(MOST / size.width().max(size.height()));
    #[expect(clippy::cast_possible_truncation, clippy::cast_sign_loss, reason = "from 1 to MOST")]
    let side = |of: f32| (of * by).round().clamp(1.0, MOST) as u32;
    let mut sheet = Pixmap::new(side(size.width()), side(size.height())).ok_or_else(unreadable)?;
    resvg::render(&tree, Transform::from_scale(by, by), &mut sheet.as_mut());
    Ok(Drawing {
        width: sheet.width(),
        height: sheet.height(),
        pixels: sheet.take_demultiplied(),
        wide: sized.then_some(wide),
    })
}
