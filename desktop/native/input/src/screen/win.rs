//! Windows: layered windows above everything that never take the keyboard, and GDI for pictures.

use std::cell::RefCell;
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};

use image::RgbImage;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION, BitBlt, CAPTUREBLT, CreateCompatibleDC,
    CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, EnumDisplayMonitors, GetDC, GetMonitorInfoW, HBITMAP, HDC, HMONITOR,
    MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint, ReleaseDC, SRCCOPY, SelectObject,
};
use windows_sys::Win32::Storage::Xps::PrintWindow;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, MDT_EFFECTIVE_DPI, SetProcessDpiAwarenessContext,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetWindowRect, IsIconic, IsWindow, MA_NOACTIVATE, MSG, PM_REMOVE,
    PW_RENDERFULLCONTENT, PeekMessageW, RegisterClassW, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    SetWindowDisplayAffinity, SetWindowPos, ShowWindow, TranslateMessage, ULW_ALPHA, UpdateLayeredWindow, WDA_EXCLUDEFROMCAPTURE,
    WM_LBUTTONUP, WM_MOUSEACTIVATE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_POPUP,
};

use super::draw::Pic;
use super::{Esc, Layer, Rect, Screen, Size, Stage};

thread_local! {
    /// Clicks on the bar since the last look: the only window of ours that gets the mouse.
    static CLICKS: RefCell<Vec<(f64, f64)>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "system" fn window(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_LBUTTONUP => {
            let at = (f64::from(l as i16), f64::from((l >> 16) as i16));
            CLICKS.with(|c| c.borrow_mut().push(at));
            0
        }
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        _ => unsafe { DefWindowProcW(hwnd, msg, w, l) },
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// A 32-bit picture in memory that GDI can draw into, top row first.
struct Canvas {
    dc: HDC,
    bitmap: HBITMAP,
    was: *mut std::ffi::c_void,
    bits: *mut u32,
    width: i32,
    height: i32,
}

impl Canvas {
    fn new(width: i32, height: i32) -> Result<Canvas, String> {
        if !(1..=32_768).contains(&width) || !(1..=32_768).contains(&height) {
            return Err("There's nothing to picture.".into());
        }
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            let mut info: BITMAPINFO = zeroed();
            info.bmiHeader = BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..zeroed()
            };
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if dc.is_null() || bitmap.is_null() || bits.is_null() {
                DeleteDC(dc);
                return Err("Windows gave no memory for a picture.".into());
            }
            let was = SelectObject(dc, bitmap);
            Ok(Canvas {
                dc,
                bitmap,
                was,
                bits: bits.cast(),
                width,
                height,
            })
        }
    }

    fn pixels(&mut self) -> &mut [u32] {
        // The section is width * height * 4 bytes and lives as long as this does.
        unsafe { std::slice::from_raw_parts_mut(self.bits, self.width as usize * self.height as usize) }
    }

    fn picture(mut self) -> RgbImage {
        let (w, h) = (self.width as u32, self.height as u32);
        let px = self.pixels();
        RgbImage::from_fn(w, h, |x, y| {
            let [b, g, r, _] = px[y as usize * w as usize + x as usize].to_le_bytes();
            image::Rgb([r, g, b])
        })
    }
}

impl Drop for Canvas {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.was);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}

fn rect(r: RECT) -> Rect {
    Rect {
        x: r.left.into(),
        y: r.top.into(),
        width: (r.right - r.left).into(),
        height: (r.bottom - r.top).into(),
    }
}

unsafe extern "system" fn monitor(m: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> windows_sys::core::BOOL {
    unsafe { &mut *(list as *mut Vec<HMONITOR>) }.push(m);
    1
}

pub struct Desktop {
    windows: [Option<HWND>; 3],
    esc: Esc,
}

impl Desktop {
    pub fn new() -> Result<Self, String> {
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let name = wide("NeuralGTRScreen");
            let class = WNDCLASSW {
                lpfnWndProc: Some(window),
                hInstance: GetModuleHandleW(null()),
                lpszClassName: name.as_ptr(),
                ..zeroed()
            };
            if RegisterClassW(&class) == 0 {
                return Err("Windows gave no window.".into());
            }
        }
        Ok(Desktop {
            windows: [None; 3],
            esc: Esc::default(),
        })
    }

    fn window(&mut self, layer: Layer) -> Result<HWND, String> {
        if let Some(w) = self.windows[layer as usize] {
            // A program could have closed it.
            if unsafe { IsWindow(w) } != 0 {
                return Ok(w);
            }
        }
        let through = if layer == Layer::Bar { 0 } else { WS_EX_TRANSPARENT };
        let style = WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | through;
        let (class, title) = (wide("NeuralGTRScreen"), wide("NeuralGTR"));
        let w = unsafe {
            CreateWindowExW(
                style,
                class.as_ptr(),
                title.as_ptr(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                GetModuleHandleW(null()),
                null(),
            )
        };
        if w.is_null() {
            return Err("Windows gave no window.".into());
        }
        // Kept out of pictures, from Windows 10 2004 on. Older ones refuse it; the host hides us for a picture anyway.
        unsafe { SetWindowDisplayAffinity(w, WDA_EXCLUDEFROMCAPTURE) };
        self.windows[layer as usize] = Some(w);
        Ok(w)
    }
}

impl Stage for Desktop {
    fn screens(&mut self) -> Result<Vec<Screen>, String> {
        let mut found: Vec<HMONITOR> = Vec::new();
        unsafe { EnumDisplayMonitors(null_mut(), null(), Some(monitor), &mut found as *mut _ as LPARAM) };
        let mut screens = Vec::new();
        for m in found {
            let mut info: MONITORINFO = unsafe { zeroed() };
            info.cbSize = size_of::<MONITORINFO>() as u32;
            if unsafe { GetMonitorInfoW(m, &mut info) } != 0 {
                let screen = Screen {
                    id: m as usize as u64,
                    bounds: rect(info.rcMonitor),
                    work: rect(info.rcWork),
                };
                // MONITORINFOF_PRIMARY
                screens.push((info.dwFlags & 1 == 0, screen));
            }
        }
        screens.sort_by_key(|s| s.0);
        Ok(screens.into_iter().map(|s| s.1).collect())
    }

    fn shoot_screen(&mut self, screen: &Screen) -> Result<RgbImage, String> {
        let b = screen.bounds;
        let canvas = Canvas::new(b.width as i32, b.height as i32)?;
        let done = unsafe {
            let dc = GetDC(null_mut());
            let done = BitBlt(
                canvas.dc,
                0,
                0,
                canvas.width,
                canvas.height,
                dc,
                b.x as i32,
                b.y as i32,
                SRCCOPY | CAPTUREBLT,
            );
            ReleaseDC(null_mut(), dc);
            done
        };
        // The lock screen and administrator prompts are on a desktop of their own, which isn't shared.
        if done == 0 {
            return Err("Windows didn't share the screen.".into());
        }
        Ok(canvas.picture())
    }

    fn shoot_window(&mut self, id: u64) -> Result<RgbImage, String> {
        let w = id as usize as HWND;
        let mut r: RECT = unsafe { zeroed() };
        if unsafe { IsWindow(w) == 0 || IsIconic(w) != 0 || GetWindowRect(w, &mut r) == 0 } {
            return Err("That window isn't there any more.".into());
        }
        let canvas = Canvas::new(r.right - r.left, r.bottom - r.top)?;
        if unsafe { PrintWindow(w, canvas.dc, PW_RENDERFULLCONTENT) } == 0 {
            return Err("Windows didn't share the window.".into());
        }
        Ok(canvas.picture())
    }

    fn size(&mut self, screen: &Screen) -> Size {
        let at = POINT {
            x: (screen.bounds.x + screen.bounds.width / 2.0) as i32,
            y: (screen.bounds.y + screen.bounds.height / 2.0) as i32,
        };
        let (mut x, mut y) = (96, 96);
        unsafe { GetDpiForMonitor(MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST), MDT_EFFECTIVE_DPI, &mut x, &mut y) };
        Size {
            zoom: f64::from(x.max(96)) / 96.0,
            density: 1.0,
        }
    }

    fn show(&mut self, layer: Layer, x: f64, y: f64, pic: &Pic) -> Result<u64, String> {
        let w = self.window(layer)?;
        let mut canvas = Canvas::new(pic.width as i32, pic.height as i32)?;
        canvas.pixels().copy_from_slice(&pic.px);
        let at = POINT { x: x as i32, y: y as i32 };
        let size = SIZE {
            cx: canvas.width,
            cy: canvas.height,
        };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let from = POINT { x: 0, y: 0 };
        unsafe {
            if UpdateLayeredWindow(w, null_mut(), &at, &size, canvas.dc, &from, 0, &blend, ULW_ALPHA) == 0 {
                return Err("Windows didn't show the window.".into());
            }
            ShowWindow(w, SW_SHOWNOACTIVATE);
        }
        Ok(w as usize as u64)
    }

    fn place(&mut self, layer: Layer, x: f64, y: f64) {
        if let Some(w) = self.windows[layer as usize] {
            unsafe { SetWindowPos(w, null_mut(), x as i32, y as i32, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE) };
        }
    }

    fn hide(&mut self, on: bool) {
        for w in self.windows.iter().flatten() {
            unsafe { ShowWindow(*w, if on { SW_HIDE } else { SW_SHOWNOACTIVATE }) };
        }
    }

    fn close(&mut self) {
        for w in self.windows.iter_mut().filter_map(Option::take) {
            unsafe { DestroyWindow(w) };
        }
        CLICKS.with(|c| c.borrow_mut().clear());
    }

    fn pump(&mut self) -> Vec<(f64, f64)> {
        unsafe {
            let mut msg: MSG = zeroed();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        CLICKS.with(|c| std::mem::take(&mut *c.borrow_mut()))
    }

    fn stop_key(&mut self, on: bool) -> Result<(), String> {
        self.esc.set(on)
    }

    fn stop_pressed(&mut self) -> bool {
        self.esc.pressed()
    }
}
