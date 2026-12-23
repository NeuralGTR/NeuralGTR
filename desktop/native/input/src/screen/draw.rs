//! What is drawn over the screen, as pictures in memory: the glow along the edges, NeuralGTR's cursor with the ripple of a
//! click, and the bar. The Electron app draws the same with HTML (desktop/src/code/screen-system.ts, the bar's words too):
//! change them together.

use ab_glyph::{Font, FontRef, PxScale, ScaleFont, point};

/// Premultiplied, 0xAARRGGBB.
pub struct Pic {
    pub width: u32,
    pub height: u32,
    pub px: Vec<u32>,
}

type Color = (f64, f64, f64);
const BLUE: Color = (47.0, 107.0, 255.0);
const ORANGE: Color = (240.0, 160.0, 40.0);
const WHITE: Color = (255.0, 255.0, 255.0);

/// The app's own font (SIL Open Font License 1.1, app/crates/ngtr-app/fonts/OFL.txt).
const GEIST: &[u8] = include_bytes!("../../../../../app/crates/ngtr-app/fonts/Geist.ttf");

/// The tip of the cursor from the top left of its picture, so the ripple around it fits.
pub const TIP: f64 = 26.0;
const BAR: (f64, f64) = (420.0, 40.0);
/// Pause (or Resume) and Stop: where each starts, and its width.
pub const BUTTONS: [(f64, f64); 2] = [(250.0, 74.0), (330.0, 50.0)];

impl Pic {
    fn new(width: f64, height: f64, scale: f64) -> Pic {
        let (w, h) = ((width * scale).ceil() as u32, (height * scale).ceil() as u32);
        Pic {
            width: w,
            height: h,
            px: vec![0; w as usize * h as usize],
        }
    }

    fn over(&mut self, x: i64, y: i64, (r, g, b): Color, alpha: f64) {
        if x < 0 || y < 0 || x >= i64::from(self.width) || y >= i64::from(self.height) || alpha <= 0.0 {
            return;
        }
        let i = y as usize * self.width as usize + x as usize;
        let (alpha, was) = (alpha.min(1.0), self.px[i]);
        let mix = |shift: u32, c: f64| ((c * alpha + f64::from(was >> shift & 255) * (1.0 - alpha)).round() as u32) << shift;
        self.px[i] = mix(24, 255.0) | mix(16, r) | mix(8, g) | mix(0, b);
    }

    /// Fills where `far` (how far outside the shape a point is, in our own pixels) is below zero, with a smooth edge.
    fn fill(&mut self, scale: f64, color: Color, alpha: f64, far: impl Fn(f64, f64) -> f64) {
        for y in 0..self.height {
            for x in 0..self.width {
                let d = far((f64::from(x) + 0.5) / scale, (f64::from(y) + 0.5) / scale) * scale;
                self.over(x.into(), y.into(), color, alpha * (0.5 - d).clamp(0.0, 1.0));
            }
        }
    }

    /// Text from `x` on, its middle at `y`.
    fn text(&mut self, scale: f64, words: &str, size: f64, (x, y): (f64, f64), alpha: f64) {
        let Ok(font) = FontRef::try_from_slice(GEIST) else { return };
        let px = PxScale::from((size * scale * 1.3) as f32);
        let font = font.as_scaled(px);
        let base = (y * scale) as f32 + (font.ascent() + font.descent()) / 2.0;
        let mut at = (x * scale) as f32;
        for c in words.chars() {
            let id = font.glyph_id(c);
            if let Some(o) = font.outline_glyph(id.with_scale_and_position(px, point(at, base))) {
                let b = o.px_bounds();
                o.draw(|gx, gy, cover| {
                    self.over(
                        b.min.x as i64 + i64::from(gx),
                        b.min.y as i64 + i64::from(gy),
                        WHITE,
                        alpha * f64::from(cover),
                    )
                });
            }
            at += font.h_advance(id);
        }
    }
}

fn round_box(x: f64, y: f64, (left, top, width, height): (f64, f64, f64, f64), radius: f64) -> f64 {
    let dx = (x - left - width / 2.0).abs() - width / 2.0 + radius;
    let dy = (y - top - height / 2.0).abs() - height / 2.0 + radius;
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius
}

/// A line along the edges and a soft light inside it, in the picture's own pixels.
pub fn glow(width: u32, height: u32, scale: f64, paused: bool) -> Pic {
    let mut pic = Pic::new(width.into(), height.into(), 1.0);
    let (color, reach, soft) = if paused { (ORANGE, 40.0, 0.3) } else { (BLUE, 50.0, 0.38) };
    let band = ((reach * scale).ceil() as u32).min(width / 2 + 1).min(height / 2 + 1);
    for y in 0..height {
        let edge = y < band || y >= height - band;
        let mut x = 0;
        while x < width {
            if !edge && x == band {
                x = width - band;
            }
            let d = f64::from(x.min(width - 1 - x).min(y).min(height - 1 - y)) / scale;
            let light = if d < 3.0 { 0.9 } else { soft * (1.0 - d / reach).max(0.0).powi(2) };
            pic.over(x.into(), y.into(), color, light);
            x += 1;
        }
    }
    pic
}

/// `ripple`: how far the ripple of a click is, from 0 to 1.
pub fn cursor(scale: f64, ripple: Option<f64>) -> Pic {
    /// The arrow of the web app's own cursor, from its tip, in its 24 by 24 box.
    const ARROW: [(f64, f64); 7] = [
        (0.0, 0.0),
        (15.5, 9.5),
        (8.9, 11.1),
        (12.8, 18.1),
        (9.9, 19.6),
        (6.1, 12.5),
        (1.0, 16.9),
    ];
    let mut pic = Pic::new(130.0, 66.0, scale);
    if let Some(t) = ripple {
        let radius = 17.0 * (0.3 + 1.1 * t);
        pic.fill(scale, BLUE, 0.9 * (1.0 - t), |x, y| ((x - TIP).hypot(y - TIP) - radius).abs() - 1.0);
    }
    let arrow = |x: f64, y: f64| {
        let (x, y) = ((x - TIP) * 24.0 / 22.0, (y - TIP) * 24.0 / 22.0);
        let (mut inside, mut near) = (false, f64::MAX);
        for (i, &(ax, ay)) in ARROW.iter().enumerate() {
            let (bx, by) = ARROW[(i + 1) % ARROW.len()];
            if (ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax {
                inside = !inside;
            }
            let along = (((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax).powi(2) + (by - ay).powi(2))).clamp(0.0, 1.0);
            near = near.min((x - ax - along * (bx - ax)).hypot(y - ay - along * (by - ay)));
        }
        if inside { -near } else { near }
    };
    pic.fill(scale, WHITE, 1.0, |x, y| arrow(x, y) - 0.8);
    pic.fill(scale, BLUE, 1.0, |x, y| arrow(x, y) + 0.8);
    let label = (TIP + 22.0, TIP + 13.0, 72.0, 19.0);
    pic.fill(scale, BLUE, 1.0, |x, y| round_box(x, y, label, 9.5));
    pic.text(scale, "NeuralGTR", 11.0, (label.0 + 8.0, label.1 + 9.5), 1.0);
    pic
}

pub fn bar(scale: f64, paused: bool) -> Pic {
    let mut pic = Pic::new(BAR.0, BAR.1, scale);
    pic.fill(scale, (20.0, 24.0, 36.0), 0.92, |x, y| {
        round_box(x, y, (0.0, 0.0, BAR.0, BAR.1), 12.0)
    });
    pic.fill(scale, if paused { ORANGE } else { BLUE }, 1.0, |x, y| {
        (x - 18.0).hypot(y - 20.0) - 4.0
    });
    pic.text(
        scale,
        if paused {
            "Screen control paused"
        } else {
            "NeuralGTR is using your screen"
        },
        13.0,
        (32.0, 20.0),
        1.0,
    );
    let words = [if paused { "Resume" } else { "Pause" }, "Stop"];
    for (i, (word, (left, width))) in words.into_iter().zip(BUTTONS).enumerate() {
        let (color, alpha) = if i == 1 { ((214.0, 69.0, 69.0), 1.0) } else { (WHITE, 0.14) };
        pic.fill(scale, color, alpha, |x, y| round_box(x, y, (left, 7.0, width, 26.0), 7.0));
        pic.text(scale, word, 13.0, (left + 11.0, 20.0), 1.0);
    }
    pic.text(scale, "Esc", 11.0, (390.0, 20.0), 0.6);
    pic
}

/// What a click on the bar means, in our own pixels from its top left.
pub fn pressed(x: f64, y: f64, paused: bool) -> Option<&'static str> {
    if !(7.0..33.0).contains(&y) {
        return None;
    }
    let i = BUTTONS.iter().position(|(left, width)| (*left..left + width).contains(&x))?;
    Some(match (i, paused) {
        (0, false) => "pause",
        (0, true) => "resume",
        _ => "stop",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_glow_is_only_along_the_edges() {
        let p = glow(400, 300, 1.0, false);
        let at = |x: usize, y: usize| p.px[y * 400 + x];
        assert_eq!((at(0, 150) >> 24, at(399, 299) >> 24, at(200, 1) >> 24), (230, 230, 230));
        assert_eq!((at(200, 150), at(60, 60)), (0, 0));
        // A screen smaller than the glow is still drawn.
        assert_eq!(glow(5, 3, 2.0, true).px.len(), 15);
    }

    #[test]
    fn a_color_is_never_brighter_than_its_alpha() {
        for p in [bar(1.0, false), bar(2.0, true), cursor(1.5, Some(0.4)), glow(90, 90, 1.0, true)] {
            assert!(p.px.iter().all(|c| (0..3).all(|i| c >> (8 * i) & 255 <= c >> 24)));
        }
    }
}
