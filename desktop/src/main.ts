/**
 * NeuralGTR Desktop, main process (docs/desktop.md).
 *
 * Starts the bundled web app (the Next.js standalone server from web/) in an Electron utility process on a
 * random loopback port, then shows it in a locked-down window. The server runs with
 * `NEURALGTR_SURFACE=desktop` and answers only requests carrying this launch's secret cookie, which is set
 * on the window's own session, so other programs and web pages on the machine can't use it.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app, dialog, session, shell, utilityProcess, type UtilityProcess } from "electron";

import { isAppUrl, opensExternally, permissionAllowed, serverEnv } from "./policy.js";

const DESKTOP_COOKIE = "ngtr_desktop"; // web/src/lib/surface.ts
const here = path.dirname(fileURLToPath(import.meta.url));

let server: UtilityProcess | null = null;
let quitting = false;

/** A free loopback port, picked by the OS. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      s.close(() => (addr && typeof addr === "object" ? resolve(addr.port) : reject(new Error("no port"))));
    });
  });
}

/** Where the built web server is: inside the app bundle when packaged, desktop/build/web while developing. */
function serverScript(): string {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(here, "..", "build", "web");
  return path.join(dir, "server.js");
}

async function waitForServer(origin: string, token: string, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!server) throw new Error("The web server stopped while starting.");
    try {
      const res = await fetch(`${origin}/`, { headers: { cookie: `${DESKTOP_COOKIE}=${token}` } });
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("The web server didn't start in time.");
}

function startServer(port: number, token: string): UtilityProcess {
  const script = serverScript();
  if (!existsSync(script)) throw new Error(`The web app isn't built (${script}). Run \`npm run web\` in desktop/.`);
  const dataDir = path.join(app.getPath("userData"), "data");
  mkdirSync(dataDir, { recursive: true });
  const child = utilityProcess.fork(script, [], {
    cwd: path.dirname(script),
    env: serverEnv({ port, token, dataDir, inherited: process.env }),
    serviceName: "NeuralGTR web server",
    stdio: "pipe",
  });
  child.stdout?.on("data", (d: Buffer) => process.stdout.write(`[web] ${d}`));
  child.stderr?.on("data", (d: Buffer) => process.stderr.write(`[web] ${d}`));
  child.on("exit", (code) => {
    server = null;
    if (!quitting) {
      dialog.showErrorBox("NeuralGTR stopped", `The local web server exited (code ${code}). NeuralGTR will close.`);
      app.quit();
    }
  });
  return child;
}

function lockDown(origin: string): void {
  const ses = session.fromPartition("persist:neuralgtr");
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const media = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    callback(permissionAllowed(permission, details.requestingUrl || wc.getURL(), origin, media));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => permissionAllowed(permission, requestingOrigin, origin));
}

async function createWindow(origin: string, token: string): Promise<void> {
  const ses = session.fromPartition("persist:neuralgtr");
  await ses.cookies.set({ url: origin, name: DESKTOP_COOKIE, value: token, httpOnly: true, sameSite: "strict", path: "/" });

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 380,
    minHeight: 500,
    show: false,
    title: "NeuralGTR",
    backgroundColor: "#0b0b0c",
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  });
  win.once("ready-to-show", () => win.show());

  // Links to other sites open in the user's browser; the window only ever shows the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url, origin) && opensExternally(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, origin)) return;
    event.preventDefault();
    if (opensExternally(url)) void shell.openExternal(url);
  });

  await win.loadURL(`${origin}/`);
}

async function start(): Promise<void> {
  // While developing, the Dock shows Electron's icon unless we set ours (the packaged app has it in its bundle).
  if (!app.isPackaged && process.platform === "darwin") app.dock?.setIcon(path.join(here, "..", "assets", "icon.png"));
  const token = randomBytes(32).toString("base64url");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  server = startServer(port, token);
  await waitForServer(origin, token);
  lockDown(origin);
  await createWindow(origin, token);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow(origin, token);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  // Every web contents: no <webview>, no navigation away, no new windows (the handlers above add the details).
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.on("before-quit", () => {
    quitting = true;
    server?.kill();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app
    .whenReady()
    .then(start)
    .catch((err: unknown) => {
      dialog.showErrorBox("NeuralGTR couldn't start", err instanceof Error ? err.message : String(err));
      quitting = true;
      server?.kill();
      app.quit();
    });
}
