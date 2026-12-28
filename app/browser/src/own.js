// What a page of the app's own has besides what every page has, before any script of its own: a way to tell the app something, and the
// event `everglass` with what the app tells it. `tell` takes a text out, and what is returned here hears those that come in.
((tell) => {
  "use strict";
  const { apply, defineProperty } = Reflect, { dispatchEvent, addEventListener } = EventTarget.prototype, { push } = Array.prototype;
  const E = CustomEvent, page = window, later = setTimeout.bind(window);
  const ipc = { __proto__: null, postMessage: (text) => tell(`${text}`) };
  defineProperty(page, "ipc", { __proto__: null, value: Object.freeze(ipc) });
  const say = (detail) => { apply(dispatchEvent, page, [new E("everglass", { detail })]); };
  // Its scripts listen once the page is read.
  let waits = document.readyState === "loading" ? [] : null;
  if (waits) apply(addEventListener, document, ["DOMContentLoaded", () => {
    // Those that begin to listen just now hear it too.
    later(() => {
      const all = waits;
      waits = null;
      for (let i = 0; i < all.length; i++) say(all[i]);
    }, 0);
  }, { __proto__: null, once: true }]);
  return (text) => { waits ? apply(push, waits, [text]) : say(text); };
})
