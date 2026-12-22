/**
 * NeuralGTR Desktop, main process (docs/product/desktop.md).
 *
 * Starts the bundled web app (the Next.js standalone server from web/) in an Electron utility process on a
 * random loopback port, then shows it in a locked-down window at `neuralgtr://app`, a fixed origin so the
 * page's storage (chats, settings) survives restarts. Every request from the window is forwarded to the
 * server with this launch's secret header added here; the server (`NEURALGTR_SURFACE=desktop`) refuses
 * anything without it, so other programs and web pages on the machine can't use it, and the page never
 * sees the secret. Signed in to a NeuralGTR service, the window's account requests go to that service instead
 * (src/account.ts).
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  dialog,
  nativeImage,
  nativeTheme,
  net,
  protocol,
  screen,
  session,
  shell,
  utilityProcess,
  type UtilityProcess,
} from "electron";

import { DESKTOP_HEADER, DESKTOP_LANGUAGE_HEADER } from "@/lib/surface";

import { accountForward, installAccount, relayForward, startRelay } from "./account.js";
import { installPlan } from "./chatgpt-plan.js";
import { installAgentHost } from "./code/agent-host.js";
import { startKeychain } from "./keychain.js";
import { installElsewhere } from "./code/elsewhere-ipc.js";
import { installFilePreview } from "./code/file-preview.js";
import { installCodeHost, project, stopAllCommands } from "./code/host.js";
import { useScreenControl } from "./code/screen.js";
import { useTerminalService } from "./code/terminal-service.js";
import { useRipgrep, useSandboxHelper } from "./code/tools.js";
import { dockBadge, startLife, trayLabel, transition, type Life, type LifeEvent } from "./lifecycle.js";
import { installLocalModels, stopLocalModels } from "./local-models.js";
import { installKeepAwake, setWorking } from "./keep-awake.js";
import { managedPolicy, syncRemotePolicy } from "./managed-policy.js";
import { logConsole } from "./log-file.js";
import { installAppMenu, installContextMenu } from "./menu.js";
import { mainLogFile } from "./troubleshooting.js";
import { networkChildEnv, useNetwork } from "./network-electron.js";
import { offerMoveToApplications } from "./install-place.js";
import { installShortcuts } from "./shortcuts.js";
import { installUpdates } from "./updates.js";
import { appWindows, type AppWindows } from "./windows.js";
import { parseSaved, placeOn, toSave, type WindowRecord, type Windows } from "./windows-machine.js";

import { APP_ORIGIN, APP_SCHEME, isAppUrl, opensExternally, parseEnvFile, permissionAllowed, rewriteLocation, serverEnv, squirrelEvent, WEB_ENV_SKIPPED } from "./policy.js";
import { appLocale, chosenLanguage, followLanguage } from "./app-locale.js";
import { translator } from "./i18n.js";

const t = translator("desktop.app", appLocale);

/** The managed policy for the bundled server (docs/product/code.md#managed-policy): read at its start. */
const currentPolicyJson = () => {
  const p = managedPolicy();
  return p ? JSON.stringify(p) : "";
};


// neuralgtr://app behaves like an https origin: secure context (mic, storage), fetch, streaming replies.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } },
]);
const here = path.dirname(fileURLToPath(import.meta.url));

// The menu bar and About panel say NeuralGTR, also while developing (the packaged app has it in its bundle).
app.setName("NeuralGTR");

let server: UtilityProcess | null = null;
let agentHost: { stop: () => void } | null = null;
let quitting = false;
/** Once the app menu is up, a language change rebuilds it (src/app-locale.ts). */
let menuInstalled = false;

// Whether the app keeps running with no window (src/lifecycle.ts): this is its driver.
let life: Life = startLife(process.platform === "darwin");
let tray: Tray | null = null;
/** The app's windows (src/windows.ts), once the first is made. */
let windows: AppWindows | null = null;

function trayIcon() {
  const dir = app.isPackaged ? process.resourcesPath : path.join(here, "..", "assets");
  // macOS: a black-on-clear template (with its @2x beside it) that the menu bar tints to match, like other apps' icons.
  if (process.platform === "darwin") {
    const image = nativeImage.createFromPath(path.join(dir, "trayTemplate.png"));
    image.setTemplateImage(true);
    return image;
  }
  return nativeImage.createFromPath(path.join(dir, "icon.png")).resize({ width: 18, height: 18 });
}

function lifeEvent(ev: LifeEvent): void {
  const r = transition(life, ev);
  life = r.state;
  if (r.effects.includes("quit")) app.quit();
  const label = trayLabel(life);
  if (process.platform === "darwin") app.dock?.setBadge(dockBadge(life));
  if (!label) {
    tray?.destroy();
    tray = null;
    return;
  }
  tray ??= new Tray(trayIcon());
  tray.setToolTip(t("trayTooltip", { label }));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label, enabled: false },
      { type: "separator" },
      { label: t("open"), click: () => windows?.show() },
      { label: life.status !== "quitting" && life.running > 0 ? t("quitStopping") : t("quit"), click: () => lifeEvent({ type: "quit" }) },
    ]),
  );
}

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

/**
 * Waits until the bundled server answers. It asks the smallest route there is (`/api/version`, the build id) and asks
 * again every 25 ms: the launch waits on this, and a refused loopback connection costs next to nothing.
 */
async function waitForServer(origin: string, token: string, timeoutMs = 30_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!server) throw new Error(t("serverStopped"));
    try {
      const res = await fetch(`${origin}/api/version`, { headers: { [DESKTOP_HEADER]: token } });
      if (res.status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(t("serverSlow"));
}

/**
 * Settings for the local server: `<userData>/neuralgtr.env`, and while developing web/.env.local too, without its
 * model servers (WEB_ENV_SKIPPED: hosted models come through the dev server). Values from the shell win.
 */
function envFileSettings(): Record<string, string> {
  const read = (f: string): Record<string, string> => {
    try {
      return parseEnvFile(readFileSync(f, "utf8"));
    } catch {
      return {}; // no such file
    }
  };
  const web = app.isPackaged ? {} : read(path.join(here, "..", "..", "web", ".env.local"));
  for (const k of WEB_ENV_SKIPPED) delete web[k];
  return { ...web, ...read(path.join(app.getPath("userData"), "neuralgtr.env")) };
}

function startServer(port: number, token: string, relay: { url: string; secret: string }): UtilityProcess {
  const script = serverScript();
  if (!existsSync(script)) throw new Error(`The web app isn't built (${script}). Run \`npm run web\` in desktop/.`);
  const dataDir = path.join(app.getPath("userData"), "data");
  mkdirSync(dataDir, { recursive: true });
  const child = utilityProcess.fork(script, [], {
    cwd: path.dirname(script),
    env: serverEnv({ port, token, dataDir, inherited: { ...envFileSettings(), ...process.env, ...networkChildEnv() }, managedPolicy: currentPolicyJson(), relay }),
    serviceName: "NeuralGTR web server",
    stdio: "pipe",
  });
  child.stdout?.on("data", (d: Buffer) => process.stdout.write(`[web] ${d}`));
  child.stderr?.on("data", (d: Buffer) => process.stderr.write(`[web] ${d}`));
  child.on("exit", (code) => {
    server = null;
    if (!quitting) {
      dialog.showErrorBox(t("stopped"), t("stoppedDetail", { code: String(code) }));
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

/** The windows as they were last time: where, how big, and each one's session tabs (src/windows-machine.ts). */
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadWindows(): Windows {
  try {
    return parseSaved(JSON.parse(readFileSync(stateFile(), "utf8")));
  } catch {
    return parseSaved(null);
  }
}
function saveWindows(s: Windows): void {
  try {
    // Written beside it and moved over it: a crash halfway never loses the tabs.
    writeFileSync(`${stateFile()}.new`, JSON.stringify(toSave(s)));
    renameSync(`${stateFile()}.new`, stateFile());
  } catch {
    // not worth bothering the user about
  }
}

/** Serves neuralgtr://app from the local server, adding the secret header (the page never has it). */
function serveApp(serverOrigin: string, token: string): void {
  const ses = session.fromPartition("persist:neuralgtr");
  ses.protocol.handle(APP_SCHEME, async (req) => {
    const url = new URL(req.url);
    if (url.host !== "app") return new Response("Not found", { status: 404 });
    // Signed in to a NeuralGTR service: account requests go there instead (src/account.ts); the phone relay is the
    // service's, signed in or not (Local Anywhere on another computer, docs/product/local-anywhere.md#on-the-other-device).
    const forwarded = (await relayForward(req, url)) ?? (await accountForward(req, url));
    if (forwarded) return forwarded;
    const headers = new Headers(req.headers);
    // Browser-managed headers make net.fetch apply CORS (fonts failed); the window is the only client
    // here, and the secret header below is the check that matters.
    for (const h of [...headers.keys()]) if (h === "origin" || h === "referer" || h.startsWith("sec-fetch-")) headers.delete(h);
    headers.set("x-forwarded-host", url.host);
    // The page's language, which its custom scheme can't keep as a cookie (app-locale.ts).
    headers.set(DESKTOP_LANGUAGE_HEADER, chosenLanguage() ?? "auto");
    headers.set(DESKTOP_HEADER, token);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    let res: Response;
    try {
      res = await net.fetch(`${serverOrigin}${url.pathname}${url.search}`, {
        method: req.method,
        headers,
        body: hasBody ? req.body : undefined,
        redirect: "manual",
        // Streams the request body (uploads) instead of buffering it.
        ...(hasBody ? { duplex: "half" } : {}),
      } as RequestInit);
    } catch (err) {
      // The page cancelled the request, or the server is restarting.
      if (!app.isPackaged) console.warn(`[app] ${req.method} ${url.pathname} failed: ${err instanceof Error ? err.message : err}`);
      return new Response("Bad gateway", { status: 502 });
    }
    const location = res.headers.get("location");
    if (!location) return res;
    const out = new Headers(res.headers);
    out.set("location", rewriteLocation(location, serverOrigin));
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  });
}

const looks = (dark: boolean) => ({
  titleBarOverlay: { color: "#00000000", symbolColor: dark ? "#ececec" : "#1f1f1f", height: 50 },
  backgroundColor: dark ? "#212121" : "#ffffff",
});

/** Windows and Linux: the system's window buttons in the colour of the page's theme (a Mac draws its own). */
function dress(win: BrowserWindow, dark: boolean): void {
  if (process.platform === "darwin") return;
  const { titleBarOverlay, backgroundColor } = looks(dark);
  win.setTitleBarOverlay(titleBarOverlay);
  win.setBackgroundColor(backgroundColor);
}

/**
 * Opens a window at once and shows its page when `ready` settles (at launch: once the bundled server answers), so a
 * click on the app gets a window right away. The background colour (or the Mac's sidebar material) fills it meanwhile.
 * Every window is made here, so all have the same lockdown; a Code window's page is told what it is by the preload.
 */
function createWindow(origin: string, ready: Promise<void>, record: WindowRecord): BrowserWindow {
  const ses = session.fromPartition("persist:neuralgtr");

  const at = placeOn(record.bounds, screen.getAllDisplays().map((d) => d.workArea));
  const mac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: at.width ?? 1280,
    height: at.height ?? 840,
    x: at.x,
    y: at.y,
    minWidth: 380,
    minHeight: 500,
    title: "NeuralGTR",
    // A native Mac window: the traffic lights sit in the sidebar's top row (the page leaves room for
    // them, web/src/app/globals.css) and the sidebar shows the desktop through it (vibrancy).
    ...(mac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 20, y: 25 }, vibrancy: "sidebar" as const, visualEffectState: "followWindow" as const, backgroundColor: "#00000000" }
      : {
          // Windows and Linux: the page draws the title bar; the system draws the window buttons over its right end.
          titleBarStyle: "hidden" as const,
          // The system's light or dark until the page says which theme it shows (`dress`).
          ...looks(nativeTheme.shouldUseDarkColors),
          icon: path.join(here, "..", "assets", "icon.png"),
        }),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      additionalArguments: [`--neuralgtr-window=${record.kind}`],
    },
  });
  if (record.maximized) win.maximize();
  lifeEvent({ type: "window-opened" });
  // Pinch-zoom is a web page thing; View -> Zoom still works.
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  installContextMenu(win.webContents);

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

  // The chat; the web app's / is its website (docs/product/web.md#addresses).
  void ready
    .then(() => (win.isDestroyed() ? undefined : win.loadURL(record.kind === "code" ? `${origin}/app/code` : `${origin}/app`)))
    .catch((err: unknown) => console.warn(`[app] A window didn't load: ${err instanceof Error ? err.message : err}`));
  return win;
}

async function start(): Promise<void> {
  // The log file Help → Troubleshooting shows and bug reports read (docs/operations/troubleshooting.md#logs).
  logConsole(mainLogFile());
  // Opened from Downloads on a Mac: offer to move to Applications first (it quits and opens again from there).
  if (await offerMoveToApplications()) return;
  // While developing, the Dock shows Electron's icon unless we set ours (the packaged app has it in its bundle).
  if (!app.isPackaged && process.platform === "darwin") app.dock?.setIcon(path.join(here, "..", "assets", "icon.png"));
  const token = randomBytes(32).toString("base64url");
  const port = await freePort();
  const serverOrigin = `http://127.0.0.1:${port}`;
  const origin = APP_ORIGIN;
  // The window opens now and shows the chat once everything below is ready (docs/product/desktop.md#startup).
  lockDown(origin);
  // The Language setting (src/app-locale.ts): read before anything shows words; the menu is rebuilt when it changes.
  await followLanguage(() => {
    if (menuInstalled) installAppMenu(appWins);
  });
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const appWins = appWindows(loadWindows(), { create: (record) => createWindow(origin, ready, record), save: saveWindows, look: dress });
  windows = appWins;
  appWins.restore();
  // Corporate networks (docs/operations/corporate-networks.md): before anything goes out.
  await useNetwork({ ...envFileSettings(), ...process.env });
  // Team settings from a URL (docs/product/code.md#team-settings-from-a-url): fetched before the server starts, which
  // reads the policy once; waited on for a few seconds at most, then checked hourly.
  await Promise.race([syncRemotePolicy(), new Promise((r) => setTimeout(r, 5_000))]);
  setInterval(() => void syncRemotePolicy(), 60 * 60 * 1000).unref();
  // The bundled server's way to the account's providers (src/account.ts), listening before the server starts.
  server = startServer(port, token, await startRelay());
  await waitForServer(serverOrigin, token);
  serveApp(serverOrigin, token);
  installAppMenu(appWins);
  menuInstalled = true;
  installShortcuts(() => installAppMenu(appWins));
  // The Windows command sandbox (docs/product/code.md#the-sandbox-on-windows), shipped in the app's resources.
  useSandboxHelper(app.isPackaged ? path.join(process.resourcesPath, "bin", "ngtr-sandbox.exe") : path.join(here, "..", "build", "bin", "ngtr-sandbox.exe"));
  // ripgrep for the agent's grep tool (docs/product/code.md#search), fetched by scripts/fetch-ripgrep.mjs.
  const rgExe = process.platform === "win32" ? "rg.exe" : "rg";
  useRipgrep(app.isPackaged ? path.join(process.resourcesPath, "bin", rgExe) : path.join(here, "..", "build", "bin", rgExe));
  // The terminal service (desktop/native/terminal, docs/product/code.md#terminal), built by scripts/build-terminal.mjs.
  const terminalExe = process.platform === "win32" ? "ngtr-terminal.exe" : "ngtr-terminal";
  useTerminalService(app.isPackaged ? path.join(process.resourcesPath, "bin", terminalExe) : path.join(here, "..", "build", "bin", terminalExe));
  // Screen control (docs/product/code.md#screen-control); its input helper (desktop/native/input) is built by
  // scripts/build-input.mjs.
  const inputExe = process.platform === "win32" ? "ngtr-input.exe" : "ngtr-input";
  useScreenControl(app.isPackaged ? path.join(process.resourcesPath, "bin", inputExe) : path.join(here, "..", "build", "bin", inputExe));
  installCodeHost();
  installFilePreview(project);
  installElsewhere();
  await startKeychain();
  await installAccount(() => appWins.showMain());
  await installPlan();
  // Before the agent host, which gets the local models' address with its first message.
  installKeepAwake();
  await installLocalModels(() => appWins.showMain());
  agentHost = await installAgentHost(
    { origin: serverOrigin, token },
    (w) => {
      setWorking("code", w.running > 0);
      lifeEvent({ type: "work", ...w });
    },
    (session) => (session ? appWins.showSession(session) : appWins.show()),
  );
  installUpdates();
  markReady();
  app.on("activate", () => appWins.restore());
}

const squirrel = squirrelEvent(process.platform, process.argv, process.execPath);
if (squirrel) {
  // Started by the Windows installer: shortcuts only, no window.
  if (squirrel !== "quit") spawn(squirrel.update, squirrel.args, { detached: true, stdio: "ignore" }).unref();
  app.quit();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => windows?.show());

  // Every web contents: no <webview>, no navigation away, no new windows (the handlers above add the details).
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.on("before-quit", () => {
    quitting = true;
    // The windows closing now all come back at the next start.
    windows?.quit();
    // Quitting from the menu, the Dock or the tray stops running turns (decision 2 in docs/product/agent-host.md).
    if (life.status !== "quitting") lifeEvent({ type: "quit" });
    agentHost?.stop();
    stopAllCommands();
    stopLocalModels();
    server?.kill();
  });
  // Running turns and automations keep the app going in the tray (src/lifecycle.ts decides).
  app.on("window-all-closed", () => lifeEvent({ type: "windows-closed" }));

  app
    .whenReady()
    .then(start)
    .catch((err: unknown) => {
      dialog.showErrorBox(t("cantStart"), err instanceof Error ? err.message : String(err));
      quitting = true;
      server?.kill();
      app.quit();
    });
}
