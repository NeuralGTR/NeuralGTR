/**
 * Counting this copy without identifying it (docs/product/analytics.md#app-installs): at most once a day it tells the
 * update feed's server that it was used, with its version, the days since it last said so and the version it was on
 * then. No id exists, here or there. Only packaged builds with an update feed count; **Share usage statistics** in
 * Settings → Your data turns it off, kept here so the page can't get around it.
 */

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, ipcMain, net, type IpcMainInvokeEvent } from "./app-host/system.js";

import { dayOf, nextPing, parseLastPing, type LastPing } from "@/lib/analytics/installs";

import { isAppUrl } from "./policy.js";

const HOUR = 60 * 60 * 1000;

interface Saved {
  last: LastPing | null;
  off: boolean;
  /** Whether the app was here before it first tried to report, so a first report that fails still says the same later. */
  used: boolean;
}

const FILE = "install-count.json";
const file = () => path.join(app.getPath("userData"), FILE);

function load(): Saved {
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as { last?: unknown; off?: unknown; used?: unknown };
    return { last: parseLastPing(raw.last), off: raw.off === true, used: raw.used === true };
  } catch {
    return { last: null, off: false, used: usedBefore() };
  }
}

/** Throws when the data folder can't be written. */
const save = (s: Saved) => writeFileSync(file(), JSON.stringify(s));

/** Whether the app ran here before today's first start: its data folder is older than that. */
function usedBefore(): boolean {
  try {
    return Date.now() - statSync(app.getPath("userData")).birthtimeMs > HOUR;
  } catch {
    return false;
  }
}

/**
 * A no said in the Electron app, which this one followed, holds here too. That app's folder is beside this one's; it is only
 * read, and only until something was chosen here.
 */
function keepTheNo(data: string): void {
  if (existsSync(file()) || !/^NeuralGTR (Desktop|Native)$/.test(path.basename(data))) return;
  const folder = path.join(path.dirname(data), "NeuralGTR");
  try {
    const { off } = JSON.parse(readFileSync(path.join(folder, FILE), "utf8")) as { off?: unknown };
    if (off === true) save({ ...load(), off });
  } catch {
    // It never counted there.
  }
}

let sending = false;

async function report(url: string): Promise<void> {
  const saved = load();
  const today = dayOf(Date.now());
  const ping = saved.off || sending ? null : nextPing(saved.last, today, app.getVersion(), saved.used);
  if (!ping) return;
  sending = true;
  try {
    // Written first: a copy that can't remember would otherwise count as a new one at every check.
    save(saved);
    const res = await net.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ping),
      credentials: "omit",
      signal: AbortSignal.timeout(30_000),
    });
    // Turned off while it was on its way stays off.
    if (res.ok) save({ ...load(), last: { day: today, version: ping.version } });
  } catch {
    // Offline, or the folder is read-only: the next check tries again.
  } finally {
    sending = false;
  }
}

/**
 * The switch in Settings, and the daily report to `url` (null when this build has no update feed). `data`: this
 * app's data folder.
 */
export function installCounting(url: string | null, data: string | null = null): void {
  if (data) keepTheNo(data);
  const handle = (channel: string, fn: (arg: unknown) => { ok: true; value: unknown } | { ok: false; error: string }) =>
    ipcMain.handle(channel, (e: IpcMainInvokeEvent, arg: unknown) => {
      if (!isAppUrl(e.senderFrame?.url ?? "")) throw new Error("Only NeuralGTR's own page can do this.");
      return fn(arg);
    });
  handle("counting:get", () => ({ ok: true, value: !load().off }));
  handle("counting:set", (arg) => {
    const on = (arg as { on?: unknown } | null)?.on;
    if (typeof on !== "boolean") return { ok: false, error: "Send on: true or false." };
    try {
      save({ ...load(), off: !on });
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true, value: on };
  });
  if (!url) return;
  const run = () => void report(url);
  setTimeout(run, 10_000);
  setInterval(run, 4 * HOUR).unref();
}
