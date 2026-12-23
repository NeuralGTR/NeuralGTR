//! macOS: panels above everything that never take the keyboard, and the system's own `screencapture` for pictures (its window
//! and rectangle modes need no private interface, and macOS counts it as NeuralGTR, which started us).

use std::ffi::c_void;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use core_foundation::runloop::{CFRunLoopRunInMode, kCFRunLoopDefaultMode};
use core_graphics::base::{kCGBitmapByteOrder32Little, kCGImageAlphaPremultipliedFirst};
use core_graphics::color_space::CGColorSpace;
use core_graphics::data_provider::CGDataProvider;
use core_graphics::display::CGDisplay;
use core_graphics::geometry::{CGPoint, CGRect};
use core_graphics::image::CGImage;
use foreign_types::ForeignType;
use image::RgbImage;
use objc2::encode::{Encode, Encoding};
use objc2::rc::autoreleasepool;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};

use super::draw::Pic;
use super::{Esc, Layer, Rect, Screen, Size, Stage};
use crate::Backend;

type Id = *mut AnyObject;

/// CGRect and its parts as Objective-C sees them.
#[repr(C)]
#[derive(Clone, Copy)]
struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Place {
    x: f64,
    y: f64,
}
// The same layout and names as the system's.
unsafe impl Encode for Place {
    const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
}
unsafe impl Encode for Frame {
    const ENCODING: Encoding = Encoding::Struct(
        "CGRect",
        &[Place::ENCODING, Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING])],
    );
}

/// A CGImageRef.
#[repr(transparent)]
struct ImageRef(*const c_void);
unsafe impl Encode for ImageRef {
    const ENCODING: Encoding = Encoding::Pointer(&Encoding::Struct("CGImage", &[]));
}

/// NSWindowStyleMaskNonactivatingPanel: a click on it leaves the app in front where it is.
const NONACTIVATING: usize = 1 << 7;
/// Every space, also over full-screen apps, and left out of window cycling: canJoinAllSpaces, stationary, ignoresCycle,
/// fullScreenAuxiliary.
const EVERYWHERE: usize = 1 | 1 << 4 | 1 << 6 | 1 << 8;
const SCREEN_SAVER_LEVEL: isize = 1000;
const LEFT_MOUSE_UP: usize = 2;

pub struct Cocoa {
    app: Id,
    /// The glow, the cursor and the bar. Each is owned here, once.
    panels: [Option<Id>; 3],
    esc: Esc,
}

/// The height of the main screen: Cocoa counts from its bottom left, everything else from its top left.
fn flip(y: f64, height: f64) -> f64 {
    CGDisplay::main().bounds().size.height - y - height
}

/// The backing scale and the area without the menu bar and the Dock.
fn details(id: u64) -> Option<(f64, Rect)> {
    autoreleasepool(|_| unsafe {
        let screens: Id = msg_send![class!(NSScreen), screens];
        let count: usize = msg_send![screens, count];
        (0..count).find_map(|i| {
            let s: Id = msg_send![screens, objectAtIndex: i];
            let about: Id = msg_send![s, deviceDescription];
            let key: Id = msg_send![class!(NSString), stringWithUTF8String: c"NSScreenNumber".as_ptr()];
            let number: Id = msg_send![about, objectForKey: key];
            if number.is_null() {
                return None;
            }
            let number: u32 = msg_send![number, unsignedIntValue];
            if u64::from(number) != id {
                return None;
            }
            let scale: f64 = msg_send![s, backingScaleFactor];
            let work: Frame = msg_send![s, visibleFrame];
            let work = Rect {
                x: work.x,
                y: flip(work.y, work.height),
                width: work.width,
                height: work.height,
            };
            Some((scale, work))
        })
    })
}

fn rect(r: CGRect) -> Rect {
    Rect {
        x: r.origin.x,
        y: r.origin.y,
        width: r.size.width,
        height: r.size.height,
    }
}

/// Runs `screencapture` into a file only this user can read, which is gone right after.
fn capture(args: &[String]) -> Result<RgbImage, String> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    struct Gone(PathBuf);
    impl Drop for Gone {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    use std::os::unix::fs::DirBuilderExt;
    let name = format!("ngtr-screen-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    let dir = std::env::temp_dir().join(name);
    // Fails when it is there already: a folder made by someone else isn't ours to write into.
    std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|e| e.to_string())?;
    let dir = Gone(dir);
    let file = dir.0.join("shot.jpg");
    let done = Command::new("/usr/sbin/screencapture")
        .args(["-x", "-o", "-t", "jpg"])
        .args(args)
        .arg(&file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    if !done.success() {
        return Err("The system took no picture.".into());
    }
    let jpeg = std::fs::read(&file).map_err(|_| "The system took no picture.")?;
    Ok(image::load_from_memory(&jpeg).map_err(|e| e.to_string())?.into_rgb8())
}

impl Cocoa {
    pub fn new() -> Result<Self, String> {
        let app: Id = unsafe { msg_send![class!(NSApplication), sharedApplication] };
        if app.is_null() {
            return Err("There's no screen to draw on.".into());
        }
        Ok(Cocoa {
            app,
            panels: [None; 3],
            esc: Esc::default(),
        })
    }

    fn panel(&mut self, layer: Layer) -> Result<Id, String> {
        if let Some(panel) = self.panels[layer as usize] {
            return Ok(panel);
        }
        let zero = Frame {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        };
        let panel = unsafe {
            // A program without an icon in the Dock; without this it could show no window at all.
            let _: bool = msg_send![self.app, setActivationPolicy: 1isize];
            let p: Id = msg_send![class!(NSPanel), alloc];
            let p: Id = msg_send![p, initWithContentRect: zero, styleMask: NONACTIVATING, backing: 2usize, defer: false];
            if p.is_null() {
                return Err("The system made no window.".into());
            }
            let clear: Id = msg_send![class!(NSColor), clearColor];
            let _: () = msg_send![p, setReleasedWhenClosed: false];
            let _: () = msg_send![p, setOpaque: false];
            let _: () = msg_send![p, setBackgroundColor: clear];
            let _: () = msg_send![p, setHasShadow: false];
            let _: () = msg_send![p, setHidesOnDeactivate: false];
            let _: () = msg_send![p, setLevel: SCREEN_SAVER_LEVEL];
            let _: () = msg_send![p, setCollectionBehavior: EVERYWHERE];
            // Kept out of pictures (NSWindowSharingNone).
            let _: () = msg_send![p, setSharingType: 0usize];
            let _: () = msg_send![p, setIgnoresMouseEvents: layer != Layer::Bar];
            let view: Id = msg_send![p, contentView];
            let _: () = msg_send![view, setWantsLayer: true];
            p
        };
        self.panels[layer as usize] = Some(panel);
        Ok(panel)
    }
}

impl Stage for Cocoa {
    fn screens(&mut self) -> Result<Vec<Screen>, String> {
        // AppKit hears of a screen that came or went through the run loop.
        unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.0, 1) };
        let ids = CGDisplay::active_displays().map_err(|e| format!("The system names no screens ({e})."))?;
        let main = CGDisplay::main().id;
        let mut screens: Vec<Screen> = ids
            .into_iter()
            .map(|id| {
                let bounds = rect(CGDisplay::new(id).bounds());
                let work = details(id.into()).map_or(bounds, |d| d.1);
                Screen {
                    id: id.into(),
                    bounds,
                    work,
                }
            })
            .collect();
        screens.sort_by_key(|s| s.id != u64::from(main));
        Ok(screens)
    }

    fn permissions(&mut self) -> (bool, bool) {
        let mut input = crate::mac::Quartz::new();
        (input.may_record(false), input.trusted(false))
    }

    fn ask_accessibility(&mut self) {
        crate::mac::Quartz::new().trusted(true);
    }

    fn shoot_screen(&mut self, screen: &Screen) -> Result<RgbImage, String> {
        let b = screen.bounds;
        capture(&["-R".into(), format!("{},{},{},{}", b.x, b.y, b.width, b.height)])
    }

    fn shoot_window(&mut self, id: u64) -> Result<RgbImage, String> {
        capture(&["-l".into(), id.to_string()])
    }

    fn size(&mut self, screen: &Screen) -> Size {
        Size {
            zoom: 1.0,
            density: details(screen.id).map_or(1.0, |d| d.0),
        }
    }

    fn show(&mut self, layer: Layer, x: f64, y: f64, pic: &Pic) -> Result<u64, String> {
        let panel = self.panel(layer)?;
        // The screen it is for says how many pixels a point has.
        let density = CGDisplay::displays_with_point(CGPoint::new(x + 1.0, y + 1.0), 1)
            .ok()
            .and_then(|(ids, _)| ids.first().and_then(|id| details(u64::from(*id))))
            .map_or(1.0, |d| d.0);
        let (width, height) = (f64::from(pic.width) / density, f64::from(pic.height) / density);
        let bytes: Vec<u8> = pic.px.iter().flat_map(|p| p.to_le_bytes()).collect();
        let image = CGImage::new(
            pic.width as usize,
            pic.height as usize,
            8,
            32,
            pic.width as usize * 4,
            &CGColorSpace::create_device_rgb(),
            kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst,
            &CGDataProvider::from_buffer(Arc::new(bytes)),
            false,
            0,
        );
        let frame = Frame {
            x,
            y: flip(y, height),
            width,
            height,
        };
        autoreleasepool(|_| unsafe {
            let _: () = msg_send![panel, setFrame: frame, display: true];
            let view: Id = msg_send![panel, contentView];
            let backing: Id = msg_send![view, layer];
            if backing.is_null() {
                return Err("The system gave nothing to draw on.".to_owned());
            }
            let _: () = msg_send![backing, setContentsScale: density];
            let _: () = msg_send![backing, setContents: ImageRef(image.as_ptr() as *const c_void)];
            // Without bringing this program in front.
            let _: () = msg_send![panel, orderFrontRegardless];
            let number: isize = msg_send![panel, windowNumber];
            let visible: bool = msg_send![panel, isVisible];
            if !visible || number <= 0 {
                return Err("The system didn't show the window.".to_owned());
            }
            Ok(number as u64)
        })
    }

    fn place(&mut self, layer: Layer, x: f64, y: f64) {
        if let Some(panel) = self.panels[layer as usize] {
            let at = Place { x, y: flip(y, 0.0) };
            unsafe {
                let _: () = msg_send![panel, setFrameTopLeftPoint: at];
            }
        }
    }

    fn hide(&mut self, on: bool) {
        for panel in self.panels.iter().flatten() {
            unsafe {
                let _: () = msg_send![*panel, setAlphaValue: if on { 0.0f64 } else { 1.0 }];
            }
        }
        self.pump();
    }

    fn close(&mut self) {
        for panel in self.panels.iter_mut().filter_map(Option::take) {
            unsafe {
                let _: () = msg_send![panel, orderOut: std::ptr::null::<AnyObject>()];
                let _: () = msg_send![panel, close];
                let _: () = msg_send![panel, release];
            }
        }
        self.pump();
    }

    fn pump(&mut self) -> Vec<(f64, f64)> {
        let mut clicks = Vec::new();
        autoreleasepool(|_| unsafe {
            let mode: Id = msg_send![class!(NSString), stringWithUTF8String: c"kCFRunLoopDefaultMode".as_ptr()];
            loop {
                let now: Id = std::ptr::null_mut();
                let event: Id = msg_send![self.app, nextEventMatchingMask: usize::MAX, untilDate: now, inMode: mode, dequeue: true];
                if event.is_null() {
                    break;
                }
                let kind: usize = msg_send![event, type];
                let window: Id = msg_send![event, window];
                if kind == LEFT_MOUSE_UP && !window.is_null() && self.panels[Layer::Bar as usize] == Some(window) {
                    let at: Place = msg_send![event, locationInWindow];
                    let frame: Frame = msg_send![window, frame];
                    let density: f64 = msg_send![window, backingScaleFactor];
                    clicks.push((at.x * density, (frame.height - at.y) * density));
                }
                // The key's own event goes to its handler this way too.
                let _: () = msg_send![self.app, sendEvent: event];
            }
            // What was drawn reaches the screen without waiting for a run loop.
            let _: () = msg_send![class!(CATransaction), flush];
        });
        clicks
    }

    fn stop_key(&mut self, on: bool) -> Result<(), String> {
        self.esc.set(on)
    }

    fn stop_pressed(&mut self) -> bool {
        self.esc.pressed()
    }
}

#[link(name = "QuartzCore", kind = "framework")]
unsafe extern "C" {}
