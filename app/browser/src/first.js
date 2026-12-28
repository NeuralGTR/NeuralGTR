// Runs before anything of an extension's background (`extensions.rs`). Chrome's windows and tabs aren't there: one that an extension
// opened would be a window of Chromium's own, which none of the engine's rules see. When this fails, nothing of the background runs.
(() => {
  const no = () => Promise.reject(new Error("There are no such windows here."));
  const put = (of, name, value) => of && Object.defineProperty(of, name, { value, enumerable: true, configurable: false, writable: false });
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
  const ask = fetch, later = setTimeout, file = new URL("/ngtr-signed-in", location.href).href;
  const signed = (async () => {
    for (let n = 0; n < 200; n++) {
      if (await ask(file).then((a) => a.ok, () => false)) return;
      await new Promise((done) => later(done, 50));
    }
  })();
  globalThis.fetch = async function fetch(...all) {
    await signed;
    return ask(...all);
  };
})();
