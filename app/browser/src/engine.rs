//! The pages, and everything Chromium asks about them. All of it runs on the main thread.
//!
//! What a page may not have is refused here, whatever the app or the proxy would say: downloads, devices and permissions, files
//! of the user, windows that nobody pressed for, other programs, passwords of websites and pages with a bad certificate.
use crate::{
    orders::{Order, Proxy, Size},
    out::{Out, Said},
    picture::{Layer, Picture},
};
use cef::*;
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    os::raw::c_int,
    sync::LazyLock,
};

pub static OUT: LazyLock<Out> = LazyLock::new(Out::default);

struct Open {
    browser: Browser,
    size: Size,
    picture: Picture,
    /// Its developer tools are heard as long as this is kept.
    _tools: Option<Registration>,
}

thread_local! {
    static PAGES: RefCell<BTreeMap<i32, Open>> = const { RefCell::new(BTreeMap::new()) };
    /// The page that is being made: who asked, and how large it is.
    static NEXT: Cell<(Option<u32>, Size)> = const { Cell::new((None, Size { width: 1000, height: 700, scale: 1.0 })) };
    static QUITTING: Cell<bool> = const { Cell::new(false) };
    /// Where all pages keep what they store: in memory. Chromium's own first one writes to the disk, so no page opens in it.
    static MEMORY: RefCell<Option<RequestContext>> = const { RefCell::new(None) };
}

wrap_request_context_handler! {
    struct Memory { ready: fn() }
    impl RequestContextHandler {
        fn on_request_context_initialized(&self, _request_context: Option<&mut RequestContext>) {
            (self.ready)();
        }
    }
}

/// `ready` is called once pages can open.
pub fn begin(ready: fn()) {
    // Without a path of its own it stays in memory.
    let made = request_context_create_context(Some(&RequestContextSettings::default()), Some(&mut Memory::new(ready)));
    MEMORY.set(made);
}

/// Chromium answers many calls by asking something back, so nothing of `PAGES` may be held while it is called.
fn host(page: i32) -> Option<BrowserHost> {
    let browser = PAGES.with_borrow(|p| p.get(&page).map(|o| o.browser.clone()));
    browser?.host()
}
fn number(browser: Option<&mut Browser>) -> i32 {
    browser.map_or(0, |b| b.identifier())
}
fn size(page: i32) -> Size {
    PAGES.with_borrow(|p| p.get(&page).map(|o| o.size)).unwrap_or(NEXT.get().1)
}
fn refuse(browser: Option<&mut Browser>, what: &str) {
    OUT.say(number(browser), &Said::Refused { what });
}

/// Everything of Chromium's has to be let go of before it is shut down.
fn end() {
    drop(MEMORY.take());
    quit_message_loop();
}

fn windowless() -> WindowInfo {
    WindowInfo {
        windowless_rendering_enabled: 1,
        ..Default::default()
    }
}
fn settings() -> BrowserSettings {
    // Without a color a page that has none would be see-through.
    BrowserSettings {
        windowless_frame_rate: 60,
        background_color: 0xffff_ffff,
        ..Default::default()
    }
}
fn client(proxy: &Proxy) -> Client {
    Page::new(proxy.clone())
}

pub fn carry_out(order: Order, proxy: &Proxy) {
    match order {
        Order::Open { ask, size } => {
            NEXT.set((Some(ask), size.sound()));
            // Without it Chromium would take the one that writes to the disk.
            let made = MEMORY.with_borrow(Clone::clone).and_then(|mut memory| {
                browser_host_create_browser_sync(
                    Some(&windowless()),
                    Some(&mut client(proxy)),
                    Some(&"about:blank".into()),
                    Some(&settings()),
                    None,
                    Some(&mut memory),
                )
            });
            if made.is_none() {
                OUT.say(0, &Said::Refused { what: "page" });
            }
        }
        Order::Size { page, size } => {
            let size = size.sound();
            let was = PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| std::mem::replace(&mut o.size, size)));
            let (Some(was), Some(host)) = (was, host(page)) else { return };
            if was.scale != size.scale {
                host.notify_screen_info_changed();
            }
            host.was_resized();
        }
        Order::Focus { page, on } => {
            if let Some(h) = host(page) {
                h.set_focus(on.into());
            }
        }
        Order::Hide { page, on } => {
            if let Some(h) = host(page) {
                h.was_hidden(on.into());
            }
        }
        Order::Tools { page, message } => {
            if let Some(h) = host(page) {
                h.send_dev_tools_message(Some(message.get().as_bytes()));
            }
        }
        Order::Compose { page, text, from, to } => {
            let Some(h) = host(page) else { return };
            if text.is_empty() {
                return h.ime_cancel_composition();
            }
            // Chromium's sign for "nothing is replaced".
            let none = Range {
                from: u32::MAX,
                to: u32::MAX,
            };
            h.ime_set_composition(Some(&text.as_str().into()), None, Some(&none), Some(&Range { from, to }));
        }
        Order::Write { page, text } => {
            if let Some(h) = host(page) {
                h.ime_commit_text(
                    Some(&text.as_str().into()),
                    Some(&Range {
                        from: u32::MAX,
                        to: u32::MAX,
                    }),
                    0,
                );
            }
        }
        Order::Close { page } => {
            if let Some(h) = host(page) {
                h.close_browser(1);
            }
        }
        Order::Quit => {
            QUITTING.set(true);
            let all: Vec<i32> = PAGES.with_borrow(|p| p.keys().copied().collect());
            if all.is_empty() {
                end();
            }
            for h in all.into_iter().filter_map(host) {
                h.close_browser(1);
            }
        }
    }
}

wrap_dev_tools_message_observer! {
    struct Tools { page: i32 }
    impl DevToolsMessageObserver {
        fn on_dev_tools_message(&self, _browser: Option<&mut Browser>, message: Option<&[u8]>) -> c_int {
            OUT.tools(self.page, message.unwrap_or_default());
            1
        }
    }
}

wrap_render_handler! {
    struct Render;
    impl RenderHandler {
        fn view_rect(&self, browser: Option<&mut Browser>, rect: Option<&mut Rect>) {
            if let Some(r) = rect {
                (r.width, r.height) = size(number(browser)).points();
            }
        }
        fn screen_info(&self, browser: Option<&mut Browser>, screen_info: Option<&mut ScreenInfo>) -> c_int {
            let Some(info) = screen_info else { return 0 };
            let size = size(number(browser));
            let (width, height) = size.points();
            info.device_scale_factor = size.scale;
            (info.depth, info.depth_per_component) = (24, 8);
            info.rect = Rect { x: 0, y: 0, width, height };
            info.available_rect = info.rect.clone();
            1
        }
        fn on_popup_show(&self, browser: Option<&mut Browser>, show: c_int) {
            let page = number(browser);
            if show == 0 {
                PAGES.with_borrow_mut(|p| p.get_mut(&page).map(|o| o.picture.menu_gone()));
                show_picture(page);
            }
        }
        fn on_popup_size(&self, browser: Option<&mut Browser>, rect: Option<&Rect>) {
            let (page, Some(r)) = (number(browser), rect) else { return };
            PAGES.with_borrow_mut(|p| {
                let Some(o) = p.get_mut(&page) else { return };
                let pixels = |points: i32| (points as f32 * o.size.scale).round() as i32;
                o.picture.menu_at(pixels(r.x), pixels(r.y));
            });
        }
        fn on_paint(&self, browser: Option<&mut Browser>, type_: PaintElementType, _dirty_rects: Option<&[Rect]>, buffer: *const u8, width: c_int, height: c_int) {
            let (page, Ok(width), Ok(height)) = (number(browser), usize::try_from(width), usize::try_from(height)) else { return };
            if buffer.is_null() || width == 0 || height == 0 {
                return;
            }
            // SAFETY: Chromium says that the buffer has width x height x 4 bytes, and keeps it until this returns. It is copied here.
            let rows = unsafe { std::slice::from_raw_parts(buffer, width * height * 4) }.to_vec();
            let layer = Layer { width, height, rows };
            PAGES.with_borrow_mut(|p| {
                let Some(o) = p.get_mut(&page) else { return };
                if type_ == PaintElementType::POPUP { o.picture.menu(layer) } else { o.picture.page(layer) }
            });
            show_picture(page);
        }
        fn on_virtual_keyboard_requested(&self, browser: Option<&mut Browser>, input_mode: TextInputMode) {
            OUT.say(number(browser), &Said::Writes { on: input_mode != TextInputMode::NONE });
        }
        fn on_ime_composition_range_changed(&self, browser: Option<&mut Browser>, _selected_range: Option<&Range>, character_bounds: Option<&[Rect]>) {
            if let Some(r) = character_bounds.and_then(<[Rect]>::last) {
                OUT.say(number(browser), &Said::Caret { x: r.x, y: r.y, width: r.width, height: r.height });
            }
        }
    }
}

fn show_picture(page: i32) {
    if let Some(all) = PAGES.with_borrow(|p| p.get(&page).and_then(|o| o.picture.whole())) {
        OUT.picture(page, all.width as u32, all.height as u32, &all.rows);
    }
}

/// By the names that CSS has for them. What isn't here is an ordinary arrow.
fn shape(of: CursorType) -> &'static str {
    match of {
        CursorType::HAND => "pointer",
        CursorType::IBEAM => "text",
        CursorType::CROSS => "crosshair",
        CursorType::WAIT => "wait",
        CursorType::HELP => "help",
        CursorType::NONE => "none",
        CursorType::MOVE => "move",
        CursorType::GRAB => "grab",
        CursorType::GRABBING => "grabbing",
        CursorType::NOTALLOWED => "not-allowed",
        CursorType::EASTRESIZE | CursorType::WESTRESIZE | CursorType::EASTWESTRESIZE => "ew-resize",
        CursorType::NORTHRESIZE | CursorType::SOUTHRESIZE | CursorType::NORTHSOUTHRESIZE => "ns-resize",
        CursorType::COLUMNRESIZE => "col-resize",
        CursorType::ROWRESIZE => "row-resize",
        _ => "default",
    }
}

wrap_display_handler! {
    struct Display;
    impl DisplayHandler {
        fn on_cursor_change(&self, browser: Option<&mut Browser>, _cursor: *mut u8, type_: CursorType, _custom_cursor_info: Option<&CursorInfo>) -> c_int {
            OUT.say(number(browser), &Said::Pointer { shape: shape(type_) });
            1
        }
    }
}

wrap_life_span_handler! {
    struct Life { proxy: Proxy }
    impl LifeSpanHandler {
        fn on_before_popup(
            &self,
            browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: c_int,
            _target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: WindowOpenDisposition,
            user_gesture: c_int,
            _popup_features: Option<&PopupFeatures>,
            window_info: Option<&mut WindowInfo>,
            new_client: Option<&mut Option<Client>>,
            new_settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<DictionaryValue>>,
            _no_javascript_access: Option<&mut c_int>,
        ) -> c_int {
            let page = browser.as_ref().map_or(0, |b| b.identifier());
            // Without all three it would be a window of Chromium's own.
            let (Some(info), Some(to), Some(how), true) = (window_info, new_client, new_settings, user_gesture != 0) else {
                refuse(browser, "window");
                return 1;
            };
            NEXT.set((None, size(page)));
            (*info, *to, *how) = (windowless(), Some(client(&self.proxy)), settings());
            0
        }
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser.cloned() else { return };
            let (page, Some(host)) = (browser.identifier(), browser.host()) else { return };
            let by = Some(host.opener_identifier()).filter(|by| *by != 0);
            let (ask, size) = NEXT.get();
            let tools = host.add_dev_tools_message_observer(Some(&mut Tools::new(page)));
            PAGES.with_borrow_mut(|p| p.insert(page, Open { browser, size, picture: Picture::default(), _tools: tools }));
            OUT.say(page, &Said::Opened { ask: ask.filter(|_| by.is_none()), by });
            if QUITTING.get() {
                host.close_browser(1);
            }
        }
        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let page = number(browser);
            // Let go of outside the borrow, as Chromium may ask something back.
            let was = PAGES.with_borrow_mut(|p| p.remove(&page));
            drop(was);
            OUT.forget(page);
            OUT.say(page, &Said::Closed);
            if QUITTING.get() && PAGES.with_borrow(BTreeMap::is_empty) {
                end();
            }
        }
    }
}

wrap_request_handler! {
    struct Requests { proxy: Proxy }
    impl RequestHandler {
        fn auth_credentials(
            &self,
            browser: Option<&mut Browser>,
            _origin_url: Option<&CefString>,
            is_proxy: c_int,
            host: Option<&CefString>,
            port: c_int,
            _realm: Option<&CefString>,
            _scheme: Option<&CefString>,
            callback: Option<&mut AuthCallback>,
        ) -> c_int {
            let ours = is_proxy != 0 && port == c_int::from(self.proxy.address.port()) && host.is_some_and(|h| h.to_string() == self.proxy.address.ip().to_string());
            let (true, Some(callback)) = (ours, callback) else {
                refuse(browser, "password");
                return 0;
            };
            callback.cont(Some(&self.proxy.user.as_str().into()), Some(&self.proxy.password.as_str().into()));
            1
        }
        fn on_render_process_terminated(&self, browser: Option<&mut Browser>, _status: TerminationStatus, _error_code: c_int, _error_string: Option<&CefString>) {
            OUT.say(number(browser), &Said::Crashed);
        }
    }
}

wrap_download_handler! {
    struct Downloads;
    impl DownloadHandler {
        fn can_download(&self, browser: Option<&mut Browser>, _url: Option<&CefString>, _request_method: Option<&CefString>) -> c_int {
            refuse(browser, "download");
            0
        }
    }
}

wrap_dialog_handler! {
    struct Dialogs;
    impl DialogHandler {
        fn on_file_dialog(
            &self,
            browser: Option<&mut Browser>,
            _mode: FileDialogMode,
            _title: Option<&CefString>,
            _default_file_path: Option<&CefString>,
            _accept_filters: Option<&mut CefStringList>,
            _accept_extensions: Option<&mut CefStringList>,
            _accept_descriptions: Option<&mut CefStringList>,
            callback: Option<&mut FileDialogCallback>,
        ) -> c_int {
            refuse(browser, "files");
            if let Some(c) = callback {
                c.cancel();
            }
            1
        }
    }
}

wrap_permission_handler! {
    struct Permissions;
    impl PermissionHandler {
        fn on_request_media_access_permission(
            &self,
            browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _requesting_origin: Option<&CefString>,
            _requested_permissions: u32,
            callback: Option<&mut MediaAccessCallback>,
        ) -> c_int {
            refuse(browser, "devices");
            if let Some(c) = callback {
                c.cancel();
            }
            1
        }
        fn on_show_permission_prompt(
            &self,
            browser: Option<&mut Browser>,
            _prompt_id: u64,
            _requesting_origin: Option<&CefString>,
            _requested_permissions: u32,
            callback: Option<&mut PermissionPromptCallback>,
        ) -> c_int {
            refuse(browser, "permission");
            if let Some(c) = callback {
                c.cont(PermissionRequestResult::DENY);
            }
            1
        }
    }
}

wrap_client! {
    struct Page { proxy: Proxy }
    impl Client {
        fn render_handler(&self) -> Option<RenderHandler> {
            Some(Render::new())
        }
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(Display::new())
        }
        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(Life::new(self.proxy.clone()))
        }
        fn request_handler(&self) -> Option<RequestHandler> {
            Some(Requests::new(self.proxy.clone()))
        }
        fn download_handler(&self) -> Option<DownloadHandler> {
            Some(Downloads::new())
        }
        fn dialog_handler(&self) -> Option<DialogHandler> {
            Some(Dialogs::new())
        }
        fn permission_handler(&self) -> Option<PermissionHandler> {
            Some(Permissions::new())
        }
    }
}
