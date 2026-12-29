// Opens addresses in each of the app's sessions, for src/computer-account.test.ts:
//   PROBE='{"proxy": "http://…", "addresses": ["http://…"], "main": "dist/main.js"}' electron scripts/sign-in-probe.mjs
// Everything goes to `proxy`, so no name has to exist. Without `main` it is Electron as it comes. Electron on Windows starts with no
// words after an address, so they come this way.
import path from "node:path";
import { pathToFileURL } from "node:url";

import { BrowserWindow, app, dialog, net, session } from "electron";

const { proxy, addresses, main } = JSON.parse(process.env.PROBE);
app.commandLine.appendSwitch("auth-server-allowlist", "nobody.invalid");
const quit = app.exit.bind(app);
app.on("window-all-closed", () => undefined);
setTimeout(() => quit(1), 90_000);
if (main) {
  // The app says that its server isn't there, and would end. Its sessions are what is asked for here.
  dialog.showErrorBox = (title, why) => console.log(title, why);
  app.quit = () => undefined;
  await import(pathToFileURL(path.resolve(main)).href);
}
// Not awaited here: Electron is ready only after this file ran.
app.whenReady().then(async () => {
  if (main) await new Promise((r) => setTimeout(r, 5000));
  for (const name of ["", "persist:neuralgtr", "persist:browser", "agent-browser"]) {
    const ses = name ? session.fromPartition(name) : session.defaultSession;
    await ses.setProxy({ mode: "fixed_servers", proxyRules: proxy, proxyBypassRules: "" });
    const w = new BrowserWindow({ show: false, webPreferences: { session: ses } });
    for (const a of addresses) await w.loadURL(`${a}?${encodeURIComponent(name)}`).catch((e) => console.log(String(e)));
    w.destroy();
  }
  for (const a of addresses) await net.fetch(`${a}?fetch`, { credentials: "include" }).catch((e) => console.log(String(e)));
  quit(0);
});

console.log("early", app.isReady(), app.commandLine.getSwitchValue("auth-server-allowlist"));
