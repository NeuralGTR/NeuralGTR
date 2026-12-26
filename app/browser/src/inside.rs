//! What happens in the processes that pages run in, before anything of a page's own does.
use cef::*;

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
        fn on_context_created(&self, _browser: Option<&mut Browser>, _frame: Option<&mut Frame>, context: Option<&mut V8Context>) {
            if let Some(c) = context {
                let (mut value, mut error) = (None, None);
                c.eval(Some(&NAMES.into()), None, 0, Some(&mut value), Some(&mut error));
            }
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
