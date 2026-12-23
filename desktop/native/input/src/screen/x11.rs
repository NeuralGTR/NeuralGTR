//! Linux: X11 windows no window manager touches (on Wayland through XWayland), pictures from the X server, and on Wayland, which
//! shows no program the screen, from the desktop's portal.
//!
//! On Wayland nothing hears Esc while another app has the keyboard, so there only the bar's Stop ends screen control
//! (docs/product/desktop-core.md#screen-control).

use image::RgbImage;
use x11rb::connection::{Connection, RequestConnection};
use x11rb::protocol::Event;
use x11rb::protocol::composite::ConnectionExt as _;
use x11rb::protocol::randr::ConnectionExt as _;
use x11rb::protocol::shape::{ConnectionExt as _, SK, SO};
use x11rb::protocol::xproto::{
    AtomEnum, ChangeWindowAttributesAux, ClipOrdering, ColormapAlloc, ConfigureWindowAux, ConnectionExt as _, CreateGCAux, CreateWindowAux,
    Drawable, EventMask, ImageFormat, PropMode, Rectangle, StackMode, VisualClass, Visualid, Window, WindowClass,
};
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;

use super::draw::Pic;
use super::{Esc, Layer, Rect, Screen, Size, Stage};
use crate::portal::{Portal, is_wayland};

/// Set on the bar, which no window list has: the input side counts it as the window at its place (x11.rs, `at`).
pub const BAR: &str = "_NEURALGTR_SCREEN_BAR";

fn err(e: impl std::fmt::Display) -> String {
    format!("X11: {e}")
}

#[derive(Clone, Copy)]
struct Layered {
    window: Window,
    size: (u32, u32),
}

pub struct Display {
    conn: RustConnection,
    root: Window,
    /// The server's color with alpha, and its colormap.
    visual: Visualid,
    colors: u32,
    number: usize,
    windows: [Option<Layered>; 3],
    esc: Esc,
}

impl Display {
    pub fn new() -> Result<Self, String> {
        let (conn, number) = x11rb::connect(None).map_err(|e| format!("No X11 display: {e}"))?;
        let screen = &conn.setup().roots[number];
        let root = screen.root;
        let visual = screen
            .allowed_depths
            .iter()
            .filter(|d| d.depth == 32)
            .flat_map(|d| &d.visuals)
            .find(|v| v.class == VisualClass::TRUE_COLOR && v.red_mask == 0xff_0000)
            .map(|v| v.visual_id)
            .ok_or("The X server has no colors with transparency.")?;
        let colors = conn.generate_id().map_err(err)?;
        conn.create_colormap(ColormapAlloc::NONE, colors, root, visual).map_err(err)?;
        Ok(Display {
            conn,
            root,
            visual,
            colors,
            number,
            windows: [None; 3],
            esc: Esc::default(),
        })
    }

    fn atom(&self, name: &str) -> Result<u32, String> {
        Ok(self
            .conn
            .intern_atom(false, name.as_bytes())
            .map_err(err)?
            .reply()
            .map_err(err)?
            .atom)
    }

    /// Whether something mixes windows with what is behind them. Without it, transparent is black.
    fn composited(&self) -> Result<bool, String> {
        let owner = self.atom(&format!("_NET_WM_CM_S{}", self.number))?;
        Ok(self.conn.get_selection_owner(owner).map_err(err)?.reply().map_err(err)?.owner != x11rb::NONE)
    }

    fn numbers(&self, window: Window, name: &str) -> Vec<u32> {
        let read = || -> Result<Vec<u32>, String> {
            let atom = self.atom(name)?;
            let r = self
                .conn
                .get_property(false, window, atom, AtomEnum::ANY, 0, 64)
                .map_err(err)?
                .reply()
                .map_err(err)?;
            Ok(r.value32().map(|v| v.collect()).unwrap_or_default())
        };
        read().unwrap_or_default()
    }

    fn window(&mut self, layer: Layer, x: i32, y: i32, size: (u32, u32)) -> Result<Window, String> {
        if let Some(l) = self.windows[layer as usize].filter(|l| l.size == size) {
            return Ok(l.window);
        }
        if let Some(old) = self.windows[layer as usize].take() {
            self.conn.destroy_window(old.window).map_err(err)?;
        }
        let (width, height) = (u16::try_from(size.0).map_err(err)?, u16::try_from(size.1).map_err(err)?);
        let window = self.conn.generate_id().map_err(err)?;
        let look = CreateWindowAux::new()
            .override_redirect(1)
            .background_pixel(0)
            .border_pixel(0)
            .colormap(self.colors)
            .event_mask(EventMask::BUTTON_RELEASE);
        self.conn
            .create_window(
                32,
                window,
                self.root,
                x as i16,
                y as i16,
                width,
                height,
                0,
                WindowClass::INPUT_OUTPUT,
                self.visual,
                &look,
            )
            .map_err(err)?
            .check()
            .map_err(err)?;
        self.windows[layer as usize] = Some(Layered { window, size });
        let pid = self.atom("_NET_WM_PID")?;
        self.conn
            .change_property32(PropMode::REPLACE, window, pid, AtomEnum::CARDINAL, &[std::process::id()])
            .map_err(err)?;
        self.conn
            .change_property8(
                PropMode::REPLACE,
                window,
                AtomEnum::WM_CLASS,
                AtomEnum::STRING,
                b"neuralgtr\0NeuralGTR\0",
            )
            .map_err(err)?;
        if layer == Layer::Bar {
            let bar = self.atom(BAR)?;
            self.conn
                .change_property32(PropMode::REPLACE, window, bar, AtomEnum::CARDINAL, &[1])
                .map_err(err)?;
        } else {
            // The mouse goes through: the window has no place where it could be clicked. One that takes it isn't shown.
            self.conn
                .shape_rectangles(SO::SET, SK::INPUT, ClipOrdering::UNSORTED, window, 0, 0, &[])
                .map_err(err)?
                .check()
                .map_err(err)?;
        }
        Ok(window)
    }

    /// Part of a window or the screen, as it is in the server's memory.
    fn image(&self, of: Drawable, (x, y, width, height): (i32, i32, u32, u32)) -> Result<RgbImage, String> {
        let got = self
            .conn
            .get_image(ImageFormat::Z_PIXMAP, of, x as i16, y as i16, width as u16, height as u16, !0)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        if got.data.len() != width as usize * height as usize * 4 {
            return Err("The X server's pictures aren't in 32 bits.".into());
        }
        let rgb = got.data.as_chunks::<4>().0.iter().flat_map(|p| {
            let c = u32::from_le_bytes(*p);
            [(c >> 16) as u8, (c >> 8) as u8, c as u8]
        });
        RgbImage::from_raw(width, height, rgb.collect()).ok_or_else(|| "The picture is cut off.".into())
    }
}

/// The rows of a picture where it is mostly solid, for a screen that can't mix windows.
fn solid(pic: &Pic) -> Vec<Rectangle> {
    let mut found = Vec::new();
    for (y, row) in pic.px.chunks(pic.width as usize).enumerate() {
        let mut from = None;
        for (x, p) in row.iter().map(|p| p >> 24 >= 128).chain([false]).enumerate() {
            match (p, from) {
                (true, None) => from = Some(x),
                (false, Some(start)) => {
                    found.push(Rectangle {
                        x: start as i16,
                        y: y as i16,
                        width: (x - start) as u16,
                        height: 1,
                    });
                    from = None;
                }
                _ => {}
            }
        }
    }
    found
}

impl Stage for Display {
    fn screens(&mut self) -> Result<Vec<Screen>, String> {
        let all = self.conn.randr_get_monitors(self.root, true).map_err(err)?.reply().map_err(err)?;
        let area = self.numbers(self.root, "_NET_WORKAREA");
        let one = all.monitors.len() == 1;
        let mut screens: Vec<(bool, Screen)> = all
            .monitors
            .iter()
            .map(|m| {
                let bounds = Rect {
                    x: m.x.into(),
                    y: m.y.into(),
                    width: m.width.into(),
                    height: m.height.into(),
                };
                // The area is given for all screens together: with several it says nothing about each.
                let work = match area[..] {
                    [x, y, width, height, ..] if one => Rect {
                        x: x.into(),
                        y: y.into(),
                        width: width.into(),
                        height: height.into(),
                    },
                    _ => bounds,
                };
                (
                    !m.primary,
                    Screen {
                        id: m.name.into(),
                        bounds,
                        work,
                    },
                )
            })
            .collect();
        screens.sort_by_key(|s| s.0);
        Ok(screens.into_iter().map(|s| s.1).collect())
    }

    fn shoot_screen(&mut self, screen: &Screen) -> Result<RgbImage, String> {
        let b = screen.bounds;
        if !is_wayland() {
            return self.image(self.root, (b.x as i32, b.y as i32, b.width as u32, b.height as u32));
        }
        // One picture of every screen side by side, perhaps in more pixels than X11 counts.
        let whole = Portal::new()?.picture()?;
        let all = self.screens()?;
        let edge = |f: fn(&Rect) -> f64| all.iter().map(|s| f(&s.bounds)).fold(0.0, f64::max);
        let scale = f64::from(whole.width()) / edge(|b| b.x + b.width).max(1.0);
        let cut = |v: f64| (v * scale).round() as u32;
        let part = image::imageops::crop_imm(&whole, cut(b.x), cut(b.y), cut(b.width), cut(b.height)).to_image();
        Ok(part)
    }

    fn shoot_window(&mut self, id: u64) -> Result<RgbImage, String> {
        let window = Window::try_from(id).map_err(err)?;
        // The window manager's frame around it is what the compositor keeps a picture of.
        let mut top = window;
        loop {
            let t = self.conn.query_tree(top).map_err(err)?.reply().map_err(err)?;
            if t.parent == self.root || t.parent == x11rb::NONE {
                break;
            }
            top = t.parent;
        }
        let g = self.conn.get_geometry(window).map_err(err)?.reply().map_err(err)?;
        let at = self
            .conn
            .translate_coordinates(window, top, 0, 0)
            .map_err(err)?
            .reply()
            .map_err(err)?;
        let pixmap = self.conn.generate_id().map_err(err)?;
        // Without a compositor there is no such picture, and the screen at its place could show another app: none then.
        self.conn
            .composite_name_window_pixmap(top, pixmap)
            .map_err(err)?
            .check()
            .map_err(|_| "This desktop keeps no picture of a window that others cover.")?;
        let got = self.image(pixmap, (at.dst_x.into(), at.dst_y.into(), g.width.into(), g.height.into()));
        let _ = self.conn.free_pixmap(pixmap);
        got
    }

    fn size(&mut self, _: &Screen) -> Size {
        // The desktop's scale, as every X11 program reads it ("Xft.dpi: 192").
        let read = || -> Option<f64> {
            let r = self
                .conn
                .get_property(false, self.root, AtomEnum::RESOURCE_MANAGER, AtomEnum::STRING, 0, 1 << 16)
                .ok()?
                .reply()
                .ok()?;
            let text = String::from_utf8_lossy(&r.value).into_owned();
            text.lines().find_map(|l| l.strip_prefix("Xft.dpi:"))?.trim().parse().ok()
        };
        Size {
            zoom: (read().unwrap_or(96.0) / 96.0).clamp(1.0, 4.0),
            density: 1.0,
        }
    }

    fn show(&mut self, layer: Layer, x: f64, y: f64, pic: &Pic) -> Result<u64, String> {
        let window = self.window(layer, x as i32, y as i32, (pic.width, pic.height))?;
        if !self.composited()? {
            self.conn
                .shape_rectangles(SO::SET, SK::BOUNDING, ClipOrdering::UNSORTED, window, 0, 0, &solid(pic))
                .map_err(err)?;
        }
        // Drawn as the window's background, which the server puts back by itself whenever the window shows again.
        let gc = self.conn.generate_id().map_err(err)?;
        let drawing = self.conn.generate_id().map_err(err)?;
        self.conn
            .create_pixmap(32, drawing, window, pic.width as u16, pic.height as u16)
            .map_err(err)?;
        self.conn.create_gc(gc, drawing, &CreateGCAux::new()).map_err(err)?;
        // In strips the server takes at once.
        let row = pic.width as usize;
        let rows = (self.conn.maximum_request_bytes().saturating_sub(64) / (row * 4)).clamp(1, pic.height as usize);
        for (i, strip) in pic.px.chunks(row * rows).enumerate() {
            let bytes: Vec<u8> = strip.iter().flat_map(|p| p.to_le_bytes()).collect();
            let height = (strip.len() / row) as u16;
            self.conn
                .put_image(
                    ImageFormat::Z_PIXMAP,
                    drawing,
                    gc,
                    pic.width as u16,
                    height,
                    0,
                    (i * rows) as i16,
                    0,
                    32,
                    &bytes,
                )
                .map_err(err)?;
        }
        let look = ChangeWindowAttributesAux::new().background_pixmap(drawing);
        self.conn.change_window_attributes(window, &look).map_err(err)?;
        self.conn.free_gc(gc).map_err(err)?;
        self.conn.free_pixmap(drawing).map_err(err)?;
        let above = ConfigureWindowAux::new().x(x as i32).y(y as i32).stack_mode(StackMode::ABOVE);
        self.conn.configure_window(window, &above).map_err(err)?;
        self.conn.map_window(window).map_err(err)?;
        self.conn.clear_area(false, window, 0, 0, 0, 0).map_err(err)?;
        let is = self.conn.get_window_attributes(window).map_err(err)?.reply().map_err(err)?;
        if is.map_state != x11rb::protocol::xproto::MapState::VIEWABLE {
            return Err("X11 didn't show the window.".into());
        }
        Ok(window.into())
    }

    fn place(&mut self, layer: Layer, x: f64, y: f64) {
        if let Some(l) = self.windows[layer as usize] {
            let _ = self
                .conn
                .configure_window(l.window, &ConfigureWindowAux::new().x(x as i32).y(y as i32));
            let _ = self.conn.flush();
        }
    }

    fn hide(&mut self, on: bool) {
        for l in self.windows.iter().flatten() {
            let _ = if on {
                self.conn.unmap_window(l.window)
            } else {
                self.conn.map_window(l.window)
            };
        }
        let _ = self.conn.flush();
    }

    fn close(&mut self) {
        for l in self.windows.iter_mut().filter_map(Option::take) {
            let _ = self.conn.destroy_window(l.window);
        }
        let _ = self.conn.flush();
    }

    fn pump(&mut self) -> Vec<(f64, f64)> {
        let mut clicks = Vec::new();
        while let Ok(Some(event)) = self.conn.poll_for_event() {
            if let Event::ButtonRelease(e) = event
                && e.detail == 1
                && self.windows[Layer::Bar as usize].is_some_and(|l| l.window == e.event)
            {
                clicks.push((e.event_x.into(), e.event_y.into()));
            }
        }
        clicks
    }

    fn stop_key(&mut self, on: bool) -> Result<(), String> {
        self.esc.set(on)
    }

    fn stop_pressed(&mut self) -> bool {
        self.esc.pressed()
    }
}
