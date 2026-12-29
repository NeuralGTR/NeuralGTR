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

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Menu, Tray, app, dialog, nativeImage, nativeTheme, protocol, screen, session, shell } from "electron";

import { spawn } from "./start.js";
import { signedInService } from "./account.js";
import { appLocale, followLanguage } from "./app-locale.js";
import { planConnection } from "./chatgpt-plan.js";
import { deviceKeyNames } from "./code/agent-host.js";
import { installHandover } from "./handover/install.js";
import { translator } from "./i18n.js";
import { offerMoveToApplications } from "./install-place.js";
import { dockBadge, startLife, trayShows, transition, type Life, type LifeEvent } from "./lifecycle.js";
import { logConsole } from "./log-file.js";
import { syncRemotePolicy } from "./managed-policy.js";
import { installAppMenu, installContextMenu } from "./menu.js";
import { windowTitle } from "./new-app.js";
import { useNetwork } from "./network-electron.js";
import { APP_ORIGIN, APP_SCHEME, isAppUrl, opensExternally, permissionAllowed, squirrelEvent } from "./policy.js";
import { startServices, stopServices } from "./services.js";
import { installShortcuts } from "./shortcuts.js";
import { mainLogFile } from "./troubleshooting.js";
import { buildFeed, holdUpdates, installUpdates, movedAway, updating } from "./updates.js";
import { loadsAgainIfStuck } from "./start-again.js";
import { envFileSettings, startWebServer, type WebServer } from "./web-server.js";
import { appWindows, type AppWindows } from "./windows.js";
import { parseSaved, placeOn, toSave, type WindowRecord, type Windows } from "./windows-machine.js";

const t = translator("desktop.app", appLocale);

// neuralgtr://app behaves like an https origin: secure context (mic, storage), fetch, streaming replies.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } },
]);
// No website is given the account of the user's computer: Windows would sign in by itself to those it counts as the user's own
// network. This is a list of who may have it, so it names nobody. A proxy that wants the account still gets it. Electron knows the switch
// by Chromium's earlier name only (computer-account.test.ts).
app.commandLine.appendSwitch("auth-server-whitelist", "nobody.invalid");
const here = path.dirname(fileURLToPath(import.meta.url));

// The menu bar and About panel say NeuralGTR, also while developing (the packaged app has it in its bundle).
app.setName("NeuralGTR");

let server: WebServer | null = null;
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
  const shows = trayShows(life);
  if (process.platform === "darwin") app.dock?.setBadge(dockBadge(life));
  if (!shows) {
    tray?.destroy();
    tray = null;
    return;
  }
  const label = shows.what === "turns" ? t("turnsRunning", { count: shows.count }) : shows.what === "automations" ? t("automationsOn", { count: shows.count }) : t("sharingOn");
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

/** Serves neuralgtr://app from the local server (src/web-server.ts): the page never has the secret header it adds. */
function serveApp(server: WebServer): void {
  session.fromPartition("persist:neuralgtr").protocol.handle(APP_SCHEME, (req) => (new URL(req.url).host === "app" ? server.answer(req) : new Response("Not found", { status: 404 })));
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
    title: windowTitle("NeuralGTR"),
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
  win.on("page-title-updated", (event, title) => {
    event.preventDefault();
    win.setTitle(windowTitle(title));
  });
  installContextMenu(win.webContents);
  loadsAgainIfStuck(win.webContents, (what) => console.warn(what));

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
  server = await startWebServer((code) => {
    if (quitting) return;
    dialog.showErrorBox(t("stopped"), t("stoppedDetail", { code: String(code) }));
    app.quit();
  });
  serveApp(server);
  installAppMenu(appWins);
  menuInstalled = true;
  installShortcuts(() => installAppMenu(appWins));
  await startServices(server, {
    showMain: () => appWins.showMain(),
    showSession: (id) => (id ? appWins.showSession(id) : appWins.show()),
    onWork: (w) => lifeEvent({ type: "work", ...w }),
  }, buildFeed());
  installUpdates();
  installHandover(async () => {
    const typed = deviceKeyNames();
    return [
      ...(signedInService() ? [{ what: "account" as const, name: "" }] : []),
      ...(planConnection() ? [{ what: "plan" as const, name: "" }] : []),
      ...typed.providers.map((name) => ({ what: "provider" as const, name })),
      ...(typed.search ? [{ what: "search" as const, name: "" }] : []),
    ];
  }, { updating, hold: holdUpdates, moved: movedAway });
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

  // Quitting waits for the services: the first quit stops them, and if they haven't when the windows are closed, the app
  // quits again once they have.
  let stopped: Promise<void> | null = null;
  let canQuit = false;
  app.on("before-quit", () => {
    if (stopped) return;
    quitting = true;
    // The windows closing now all come back at the next start.
    windows?.quit();
    // Quitting from the menu, the Dock or the tray stops running turns (decision 2 in docs/product/agent-host.md).
    if (life.status !== "quitting") lifeEvent({ type: "quit" });
    stopped = stopServices().finally(() => (canQuit = true));
    server?.stop();
  });
  app.on("will-quit", (event) => {
    if (canQuit || !stopped) return;
    event.preventDefault();
    void stopped.finally(() => app.quit());
  });
  // Running turns and automations keep the app going in the tray (src/lifecycle.ts decides).
  app.on("window-all-closed", () => lifeEvent({ type: "windows-closed" }));

  app
    .whenReady()
    .then(start)
    .catch((err: unknown) => {
      dialog.showErrorBox(t("cantStart"), err instanceof Error ? err.message : String(err));
      quitting = true;
      server?.stop();
      app.quit();
    });
}
