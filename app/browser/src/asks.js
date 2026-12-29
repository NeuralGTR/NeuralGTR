// What a website may ask the user for that Chromium can't leave to the app: the place, notifications, and on Linux what was copied.
// These take the place of the page's own functions for them, before any script of the page's runs. They only carry the question: the
// engine decides who may ask and the app asks the user. A page that changes them changes them for itself.
// `tell` sends the engine a line, and what is returned here hears its answers. `copied`: whether the clipboard is asked for here too.
((tell, copied) => {
  "use strict";
  const { apply, defineProperty } = Reflect, { create, getPrototypeOf } = Object, { parse, stringify } = JSON;
  const P = Promise, later = setTimeout.bind(self), stop = clearTimeout.bind(self), now = Date.now;
  const E = Event, T = EventTarget, { dispatchEvent, addEventListener, removeEventListener } = T.prototype;
  const { slice } = String.prototype;
  const cut = (text, most) => apply(slice, `${text}`, [0, most]);
  const put = (on, name, value) => defineProperty(on, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
  const fixed = (on, all) => { for (const name in all) defineProperty(on, name, { __proto__: null, value: all[name], enumerable: true }); return on; };
  const no = (name, words) => new DOMException(words, name);

  const waiting = create(null), state = { __proto__: null, geolocation: "prompt", notifications: "default", "clipboard-read": "prompt" };
  let last = 0;
  const ask = (what, heard) => {
    waiting[++last] = heard;
    tell(stringify({ __proto__: null, id: last, ...what }));
    return last;
  };
  /** Asks the user. Only their own no counts as one: the page may ask again when nobody was asked. */
  const wish = (what, name, heard) => ask({ __proto__: null, what }, (a) => {
    if (a.yes) state[name] = "granted";
    else if (a.asked) state[name] = "denied";
    heard(a);
  });
  const call = (f, x) => { if (typeof f === "function") later(() => f(x), 0); };

  // ── The place ──
  const place = navigator.geolocation;
  if (place) {
    const its = getPrototypeOf(place), watched = create(null);
    let watches = 0;
    const missed = (code, message) => fixed(create(GeolocationPositionError.prototype), { code, message });
    const found = ({ latitude, longitude }) => {
      // The system was asked for about a kilometre.
      const at = { latitude, longitude, accuracy: 1000, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
      const coords = fixed(create(GeolocationCoordinates.prototype), { ...at, toJSON: () => ({ ...at }) });
      const timestamp = now();
      return fixed(create(GeolocationPosition.prototype), { coords, timestamp, toJSON: () => ({ coords: { ...at }, timestamp }) });
    };
    // Who asks while another one waits hears the same answer.
    let looking = null;
    const get = (ok, bad) => {
      const mine = { __proto__: null, ok, bad, next: looking };
      const first = !looking;
      looking = mine;
      if (first) wish("location", "geolocation", (a) => {
        let one = looking;
        looking = null;
        for (; one; one = one.next) {
          if (a.yes && a.place) one.ok(found(a.place));
          else one.bad(a.yes ? missed(2, "The place wasn't found") : missed(1, "User denied Geolocation"));
        }
      });
    };
    const wants = (f) => { if (typeof f !== "function") throw new TypeError("The callback provided as parameter 1 is not a function."); };
    put(its, "getCurrentPosition", { getCurrentPosition(ok, bad) {
      wants(ok);
      get((p) => call(ok, p), (e) => call(bad, e));
    } }.getCurrentPosition);
    put(its, "watchPosition", { watchPosition(ok, bad) {
      wants(ok);
      const id = ++watches;
      let before = "";
      const look = () => get((p) => {
        if (!(id in watched)) return;
        const at = `${p.coords.latitude} ${p.coords.longitude}`;
        if (at !== before) call(ok, p);
        before = at;
        watched[id] = later(look, 60_000);
      }, (e) => {
        if (!(id in watched)) return;
        // Once it was found, a later no only means that nobody looks at the page now.
        if (before) watched[id] = later(look, 60_000);
        else call(bad, e);
      });
      watched[id] = 0;
      look();
      return id;
    } }.watchPosition);
    put(its, "clearWatch", { clearWatch(id) {
      stop(watched[id]);
      delete watched[id];
    } }.clearWatch);
  }

  // ── Notifications ──
  const fire = (one, type) => apply(dispatchEvent, one, [new E(type, { cancelable: type === "click" })]);
  const show = (title, body, silent, heard) => ask({ __proto__: null, what: "show", title: cut(title, 200), body: cut(body, 1000), silent: silent === true }, heard);
  class Notification extends T {
    #number = 0;
    constructor(title, options) {
      if (!arguments.length) throw new TypeError("Failed to construct 'Notification': 1 argument required, but only 0 present.");
      super();
      const { body = "", tag = "", icon = "", badge = "", dir = "auto", lang = "", data = null, silent = null, requireInteraction = false } = options ?? {};
      fixed(this, { title: `${title}`, body: `${body}`, tag, icon, badge, dir, lang, data, silent, requireInteraction, timestamp: now() });
      if (state.notifications !== "granted") return void later(() => fire(this, "error"), 0);
      this.#number = show(title, body, silent, (a) => {
        if (a.shown) waiting[a.id] = (then) => fire(this, then.clicked ? "click" : "close");
        fire(this, a.shown ? "show" : "error");
      });
    }
    close() {
      if (!waiting[this.#number]) return;
      delete waiting[this.#number];
      later(() => fire(this, "close"), 0);
    }
    static get permission() { return state.notifications; }
    static get maxActions() { return 0; }
    static requestPermission(done) {
      return new P((tell) => {
        const over = () => (call(done, state.notifications), tell(state.notifications));
        if (state.notifications === "default") wish("notifications", "notifications", over);
        else over();
      });
    }
  }
  for (const type of ["click", "close", "error", "show"]) {
    const set = new WeakMap(), { get, set: keep } = WeakMap.prototype;
    defineProperty(Notification.prototype, `on${type}`, {
      __proto__: null, enumerable: true, configurable: true,
      get() { return apply(get, set, [this]) ?? null; },
      set(f) {
        const before = apply(get, set, [this]);
        if (before) apply(removeEventListener, this, [type, before]);
        apply(keep, set, [this, typeof f === "function" ? f : null]);
        if (typeof f === "function") apply(addEventListener, this, [type, f]);
      },
    });
  }
  // Chromium puts its own there only after this, so it must find this one fixed.
  let its = Notification;
  defineProperty(self, "Notification", { __proto__: null, get: () => its, set: (other) => { its = other; }, enumerable: false, configurable: false });

  // ── What was copied ──
  const board = copied ? navigator.clipboard : undefined;
  if (board) {
    const read = () => new P((done, fail) => {
      const over = (a) => (a.yes && typeof a.text === "string" ? done(a.text) : fail(no("NotAllowedError", "Read permission denied.")));
      if (state["clipboard-read"] === "denied") over({});
      else wish("clipboard", "clipboard-read", over);
    });
    const its = getPrototypeOf(board);
    put(its, "readText", { readText() { return read(); } }.readText);
    put(its, "read", { async read() { return [new ClipboardItem({ "text/plain": new Blob([await read()], { type: "text/plain" }) })]; } }.read);
  }

  // ── What a page is told that it may do ──
  const all = navigator.permissions;
  if (all) {
    const its = getPrototypeOf(all), { query } = its, { then } = P.prototype;
    put(its, "query", { query(what) {
      const answer = apply(query, this, arguments.length ? [what] : []), name = what?.name;
      if (!(name in state) || name === "clipboard-read" && !copied) return answer;
      return apply(then, answer, [(one) => {
        defineProperty(one, "state", { __proto__: null, configurable: true, enumerable: true, get: () => (state[name] === "default" ? "prompt" : state[name]) });
        return one;
      }]);
    } }.query);
  }

  return (line) => {
    const a = parse(line);
    // The page may have become another one while the answer was on its way.
    if (a.site !== location.origin) return;
    if (a.known) return void (state.notifications = "granted");
    const heard = waiting[a.id];
    delete waiting[a.id];
    heard?.(a);
  };
})
