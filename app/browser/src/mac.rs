//! Chromium asks for an application of its own kind on macOS. This one has no icon in the Dock, no menu and no window.
use cef::application_mac::{CefAppProtocol, CrAppControlProtocol, CrAppProtocol};
use objc2::{ClassType, DefinedClass, define_class, msg_send, rc::Retained, runtime::Bool};
use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy, NSEvent};
use std::cell::Cell;

define_class!(
    // SAFETY: NSApplication may be subclassed, and nothing here implements Drop.
    #[unsafe(super(NSApplication))]
    #[ivars = Cell<Bool>]
    struct Application;

    impl Application {
        // Chromium asks whether an event is being handled, to know when it may tear things down.
        #[unsafe(method(sendEvent:))]
        fn send_event(&self, event: &NSEvent) {
            let was = self.ivars().replace(Bool::YES);
            // SAFETY: NSApplication has this method, with this argument.
            let _: () = unsafe { msg_send![super(self), sendEvent: event] };
            self.ivars().set(was);
        }
    }
    // SAFETY: the three protocols ask for these two methods only, with these types.
    unsafe impl CrAppControlProtocol for Application {
        #[unsafe(method(setHandlingSendEvent:))]
        unsafe fn set_handling(&self, on: Bool) {
            self.ivars().set(on);
        }
    }
    unsafe impl CrAppProtocol for Application {
        #[unsafe(method(isHandlingSendEvent))]
        unsafe fn is_handling(&self) -> Bool {
            self.ivars().get()
        }
    }
    unsafe impl CefAppProtocol for Application {}
);

/// Before anything else asks for the application, as the first to ask decides its kind.
pub fn application() {
    // SAFETY: `sharedApplication` makes the one application of the class it is asked of, on the main thread, where `main` is.
    let app: Retained<Application> = unsafe { msg_send![Application::class(), sharedApplication] };
    app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
}
