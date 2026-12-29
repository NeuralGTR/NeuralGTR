// Runs before anything of an extension's background (`extensions.rs`). Chrome's windows and tabs aren't there: one that an extension
// opened would be a window of Chromium's own, which none of the engine's rules see. When this fails, nothing of the background runs.
(() => {
  const no = () => Promise.reject(new Error("There are no such windows here."));
  const put = (of, name, value) => of && Object.defineProperty(of, name, { value, enumerable: true, configurable: false, writable: false });
  const ask = fetch, later = setTimeout, words = JSON.stringify;
  const file = (name) => ask(new URL("/" + name, location.href).href);
  const { storage, runtime } = chrome;
  const places = ["local", "sync"].filter((name) => storage?.[name]);
  const real = Object.fromEntries(places.map((name) => [name, { get: storage[name].get.bind(storage[name]), set: storage[name].set.bind(storage[name]) }]));

  // ── What it has stored ───────────────────────────────────────────────────────────────────────────────────────────
  // It is gone with the engine, so the app keeps it. It is put back before anything here can read it.
  let there = false, again = false;
  const ran = new Promise((done) => addEventListener("ngtr-ran", () => done(), { once: true }));
  // Nobody hears it before the engine has signed in. One whose own script can't run is none that runs.
  const tell = (all) => Promise.all([signed, ran]).then(() => ask("HEARS", { method: "POST", body: words(all) })).catch(() => 0);
  const back = (async () => {
    // Without the file it has them already: this background has only started again.
    const was = await file("ngtr-kept.json").then((a) => a.json(), () => null);
    again = was?.again !== false;
    for (const name of places) if (was?.kept?.[name]) await real[name].set(was.kept[name]).catch(() => 0);
    there = true;
    // Nothing waits for the end of it: the engine hears it, and lets it fail a little later.
    if (was) void tell(null);
  })();
  // One at a time, and the engine says when the next may come. A timer here won't do: macOS lets those of a process without a page to
  // show wait, on a Mac with Intel for 20 seconds.
  let more = false, tells = false;
  storage?.onChanged.addListener(async (_, place) => {
    if (!there || !places.includes(place)) return;
    more = true;
    if (tells) return;
    tells = true;
    try {
      while (more) {
        more = false;
        const all = {};
        for (const name of places) all[name] = await real[name].get(null);
        await tell(all);
      }
    } finally {
      tells = false;
    }
  });
  /** Until it is back, what reads or changes it waits. */
  const waits = (its) => (...all) => {
    if (there) return its(...all);
    const then = typeof all.at(-1) === "function" ? all.pop() : null;
    const what = back.then(() => its(...all));
    return then ? void what.then(then, () => then()) : what;
  };
  for (const name of places) for (const what of ["get", "set", "remove", "clear", "getBytesInUse", "getKeys"]) if (storage[name][what]) put(storage[name], what, waits(storage[name][what].bind(storage[name])));
  // For Chromium each start is the first. It isn't for the extension: it would put its settings back to how they were.
  const installed = runtime.onInstalled, add = installed.addListener.bind(installed);
  put(installed, "addListener", (its) => add((how) => void back.then(() => its(again ? { reason: "update", previousVersion: runtime.getManifest().version } : how))));

  // ── What isn't there ─────────────────────────────────────────────────────────────────────────────────────────────
  for (const its of ["chrome", "browser"]) {
    const all = globalThis[its];
    if (!all) continue;
    // Nor can any of it be taken away, for Chromium to make it anew.
    put(globalThis, its, all);
    put(all, "windows", undefined);
    put(all, "management", undefined);
    for (const name of ["create", "duplicate"]) put(all.tabs, name, no);
    for (const name of ["reload", "requestUpdateCheck", "setUninstallURL", "openOptionsPage"]) put(all.runtime, name, no);
    for (const name of ["tabs", "runtime"]) put(all, name, all[name]);
  }

  // Chromium may start a background before the engine has signed in to the proxy, and what it asks for by then fails. So its requests
  // wait for the file that the engine writes after that, for ten seconds at most.
  const signed = (async () => {
    for (let n = 0; n < 200; n++) {
      if (await file("ngtr-signed-in").then((a) => a.ok, () => false)) return;
      await new Promise((done) => later(done, 50));
    }
  })();
  globalThis.fetch = async function fetch(...all) {
    await signed;
    return ask(...all);
  };
})();
