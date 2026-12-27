//! What happens in the processes that pages run in, before anything of a page's own does.
use cef::*;
use std::{cell::RefCell, collections::BTreeMap};

/// The names of the messages between a page's process and the engine: a page's question, and what comes of it.
pub const ASKS: &str = "asks";
pub const ANSWERS: &str = "answers";

thread_local! {
    /// What hears the answers in each page, by its frame's name.
    static HEARS: RefCell<BTreeMap<String, (V8Context, V8Value)>> = const { RefCell::new(BTreeMap::new()) };
}
fn name(frame: &Frame) -> String {
    CefString::from(&frame.identifier()).to_string()
}
/// A line for the other side.
pub fn send(frame: &Frame, to: ProcessId, kind: &str, line: &str) {
    if let Some(mut m) = process_message_create(Some(&kind.into())) {
        if let Some(all) = m.argument_list() {
            all.set_string(0, Some(&line.into()));
        }
        frame.send_process_message(to, Some(&mut m));
    }
}
/// The line of a message, when it is of this kind.
pub fn line(message: Option<&mut ProcessMessage>, kind: &str) -> Option<String> {
    let m = message.filter(|m| CefString::from(&m.name()).to_string() == kind)?;
    Some(CefString::from(&m.argument_list()?.string(0)).to_string())
}

// Takes a page's question to the engine. Whoever breaks into this process can send them too, so the engine believes none of it.
wrap_v8_handler! {
    struct Tell { frame: Frame }
    impl V8Handler {
        fn execute(&self, _name: Option<&CefString>, _object: Option<&mut V8Value>, arguments: Option<&[Option<V8Value>]>, _retval: Option<&mut Option<V8Value>>, _exception: Option<&mut CefString>) -> std::os::raw::c_int {
            if let Some(Some(text)) = arguments.and_then(|a| a.first()) && text.is_string() != 0 {
                send(&self.frame, ProcessId::BROWSER, ASKS, &CefString::from(&text.string_value()).to_string());
            }
            1
        }
    }
}
/// Puts the functions that ask the user into a page. Only the page itself gets them: one inside it may ask for nothing.
fn asks(frame: &Frame, context: &mut V8Context) -> Option<()> {
    let (mut value, mut error) = (None, None);
    context.eval(Some(&include_str!("asks.js").into()), None, 0, Some(&mut value), Some(&mut error));
    // Without a name it is a function that does nothing.
    let tell = v8_value_create_function(Some(&"tell".into()), Some(&mut Tell::new(frame.clone())));
    let copied = v8_value_create_bool(i32::from(cfg!(target_os = "linux")));
    let hears = value?.execute_function(None, Some(&[tell, copied]))?;
    HEARS.with_borrow_mut(|h| h.insert(name(frame), (context.clone(), hears)));
    Some(())
}

/// Chromium asks CEF whether a page may know the names of the microphones and cameras, and CEF says yes to every page. No setting
/// changes that, so the function that gives them is another one in each page and frame, until the user has let it have the
/// microphone. Before that it says what other browsers say then: there is one, without a name.
///
/// The page can't get at the names through it: nothing asks for them before the yes. What it uses it takes before the page can
/// change it, and only Chromium itself calls the function that notes the yes.
const NAMES: &str = r#"(() => {
  // Where a page may use none, there is none. Its class has no name yet at this moment.
  const all = navigator.mediaDevices;
  if (!all) return;
  const { apply, defineProperty } = Reflect, { create, freeze, getPrototypeOf } = Object, { then } = Promise.prototype, P = Promise;
  const its = getPrototypeOf(all), { enumerateDevices, getUserMedia } = its;
  let given = false;
  const yes = () => { given = true; }, no = () => {};
  const unnamed = (kind) => {
    const one = create(MediaDeviceInfo.prototype);
    for (const [name, value] of [["deviceId", ""], ["groupId", ""], ["label", ""], ["kind", kind]]) defineProperty(one, name, { __proto__: null, value, enumerable: true });
    return defineProperty(one, "toJSON", { __proto__: null, value: () => ({ deviceId: "", kind, label: "", groupId: "" }) }), freeze(one);
  };
  const put = (name, value) => defineProperty(its, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
  put("enumerateDevices", { enumerateDevices() {
    return given ? apply(enumerateDevices, this, []) : new P((done) => done([unnamed("audioinput"), unnamed("audiooutput")]));
  } }.enumerateDevices);
  put("getUserMedia", { getUserMedia(wanted) {
    const stream = apply(getUserMedia, this, arguments.length ? [wanted] : []);
    apply(then, stream, [yes, no]);
    return stream;
  } }.getUserMedia);
})()"#;

wrap_render_process_handler! {
    struct Pages;
    impl RenderProcessHandler {
        fn on_context_created(&self, _browser: Option<&mut Browser>, frame: Option<&mut Frame>, context: Option<&mut V8Context>) {
            if let Some(c) = context {
                let (mut value, mut error) = (None, None);
                c.eval(Some(&NAMES.into()), None, 0, Some(&mut value), Some(&mut error));
                // The app's own scripts have a world of their own in the page, which asks for nothing.
                if let Some(f) = frame.filter(|f| f.is_main() != 0 && f.v8_context().is_some_and(|its| its.is_same(Some(c)) != 0)) {
                    asks(f, c);
                }
            }
        }
        fn on_context_released(&self, _browser: Option<&mut Browser>, frame: Option<&mut Frame>, context: Option<&mut V8Context>) {
            if let (Some(f), Some(c)) = (frame, context) {
                HEARS.with_borrow_mut(|h| {
                    let name = name(f);
                    if h.get(&name).is_some_and(|(its, _)| its.is_same(Some(c)) != 0) {
                        h.remove(&name);
                    }
                });
            }
        }
        fn on_process_message_received(&self, _browser: Option<&mut Browser>, frame: Option<&mut Frame>, _source: ProcessId, message: Option<&mut ProcessMessage>) -> std::os::raw::c_int {
            let Some(line) = line(message, ANSWERS) else { return 0 };
            // Let go of before it is called, as the page's own functions may run then.
            if let Some((mut context, hears)) = frame.and_then(|f| HEARS.with_borrow(|h| h.get(&name(f)).cloned())) {
                context.enter();
                let line = v8_value_create_string(Some(&line.as_str().into()));
                hears.execute_function_with_context(Some(&mut context), None, Some(&[line]));
                context.exit();
            }
            1
        }
    }
}

wrap_app! {
    pub struct Inside;
    impl App {
        fn render_process_handler(&self) -> Option<RenderProcessHandler> {
            Some(Pages::new())
        }
    }
}
