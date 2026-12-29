//! Pictures and scanned PDF pages, made ready for a model (docs/product/desktop-core.md#attachments): what a canvas does in
//! the web app (`web/src/lib/chat/attachment-drawing.ts`). Each of these takes a while; none belongs on a window's thread.

mod svg;

pub use svg::{Drawing, svg};

use std::io::Cursor;
use std::sync::Arc;

use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::page::Page;
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings, render};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageReader, Rgb, RgbImage, RgbaImage};

/// The quality the web app's canvas is asked for (0.85).
const QUALITY: u8 = 85;

/// The bytes are no picture, or no PDF, that this can read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unreadable;

impl std::fmt::Display for Unreadable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("The file can't be read.")
    }
}
impl std::error::Error for Unreadable {}

/// The picture upright, as its camera noted it, and no larger than `side`.
fn open(data: &[u8], side: u32) -> Result<DynamicImage, Unreadable> {
    let reader = ImageReader::new(Cursor::new(data)).with_guessed_format().map_err(|_| Unreadable)?;
    // Its limits refuse a small file that would unpack to gigabytes.
    let mut decoder = reader.into_decoder().map_err(|_| Unreadable)?;
    let turn = decoder.orientation().map_err(|_| Unreadable)?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|_| Unreadable)?;
    picture.apply_orientation(turn);
    Ok(fitted(picture, side))
}

fn fitted(picture: DynamicImage, side: u32) -> DynamicImage {
    if picture.width().max(picture.height()) <= side {
        picture
    } else {
        picture.resize(side, side, FilterType::Triangle)
    }
}

fn jpeg(picture: &RgbImage) -> Result<Vec<u8>, Unreadable> {
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, QUALITY)
        .encode_image(picture)
        .map_err(|_| Unreadable)?;
    Ok(out)
}

/// A PNG, JPEG, GIF (its first picture), WebP, BMP, ICO or TIFF as a JPEG, its longer side at most `side`. What was clear is white.
pub fn fit(data: &[u8], side: u32) -> Result<Vec<u8>, Unreadable> {
    let picture = open(data, side)?.into_rgba8();
    let mut flat = RgbImage::new(picture.width(), picture.height());
    for (to, from) in flat.pixels_mut().zip(picture.pixels()) {
        let [r, g, b, a] = from.0;
        let on_white = |c: u8| ((u16::from(c) * u16::from(a) + 255 * (255 - u16::from(a)) + 127) / 255) as u8;
        *to = Rgb([on_white(r), on_white(g), on_white(b)]);
    }
    jpeg(&flat)
}

/// Pixels to show, no larger than `side`: width, height, and red, green, blue and alpha.
pub fn small(data: &[u8], side: u32) -> Result<(u32, u32, Vec<u8>), Unreadable> {
    let picture = open(data, side)?.into_rgba8();
    Ok((picture.width(), picture.height(), picture.into_raw()))
}

/// A copied picture as a PNG no larger than `side`. Its colours are multiplied by alpha, as everglass keeps them.
pub fn png(width: u32, height: u32, multiplied: &[u8], side: u32) -> Result<Vec<u8>, Unreadable> {
    let mut picture = RgbaImage::from_raw(width, height, multiplied.to_vec()).ok_or(Unreadable)?;
    for p in picture.pixels_mut() {
        let a = u16::from(p.0[3]);
        if a != 0 && a != 255 {
            for c in &mut p.0[..3] {
                *c = (u16::from(*c) * 255 / a).min(255) as u8;
            }
        }
    }
    let mut out = Cursor::new(Vec::new());
    fitted(DynamicImage::ImageRgba8(picture), side)
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|_| Unreadable)?;
    Ok(out.into_inner())
}

/// A PDF's first `most` pages as JPEGs, each with its longer side `side`.
pub fn pages(data: &[u8], most: usize, side: u32) -> Result<Vec<Vec<u8>>, Unreadable> {
    let pdf = Pdf::new(Arc::new(data.to_vec())).map_err(|_| Unreadable)?;
    let cache = RenderCache::new();
    pdf.pages()
        .iter()
        .take(most)
        .map(|page| {
            let (w, h, pixels) = drawn(page, &cache, side)?;
            let rgb = pixels.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
            jpeg(&RgbImage::from_raw(w, h, rgb).ok_or(Unreadable)?)
        })
        .collect()
}

/// A page on white, so that nothing is clear: its width, height and pixels.
fn drawn<'a>(page: &'a Page<'a>, cache: &RenderCache<'a>, side: u32) -> Result<(u32, u32, Vec<u8>), Unreadable> {
    let (w, h) = page.render_dimensions();
    if !(w > 0.0 && h > 0.0) {
        return Err(Unreadable);
    }
    let scale = side as f32 / w.max(h);
    let settings = PixmapSettings {
        x_scale: scale,
        y_scale: scale,
        bg_color: WHITE,
    };
    let sheet = render(page, cache, &InterpreterSettings::default(), &RenderSettings::default(), &settings);
    let pixels = sheet.data().iter().flat_map(|p| [p.r, p.g, p.b, 255]).collect();
    Ok((u32::from(sheet.width()), u32::from(sheet.height()), pixels))
}

/// Why a PDF isn't shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shut {
    /// It wants a password.
    Locked,
    Unreadable,
}

/// A PDF to draw page by page.
#[derive(Clone)]
pub struct Document(Arc<Pdf>);

impl Document {
    pub fn open(data: Vec<u8>) -> Result<Self, Shut> {
        match Pdf::new(Arc::new(data)) {
            Ok(pdf) => Ok(Self(Arc::new(pdf))),
            Err(LoadPdfError::Decryption(DecryptionError::PasswordProtected)) => Err(Shut::Locked),
            Err(_) => Err(Shut::Unreadable),
        }
    }

    /// How tall each page is for its width.
    pub fn shapes(&self) -> Vec<f32> {
        let shape = |p: &Page<'_>| {
            let (w, h) = p.render_dimensions();
            if w > 0.0 && h > 0.0 { (h / w).clamp(0.1, 10.0) } else { 1.414 }
        };
        self.0.pages().iter().map(shape).collect()
    }

    /// One page, its longer side `side`: width, height, and red, green, blue and alpha.
    pub fn page(&self, at: usize, side: u32) -> Result<(u32, u32, Vec<u8>), Unreadable> {
        drawn(self.0.pages().get(at).ok_or(Unreadable)?, &RenderCache::new(), side)
    }
}
