/**
 * Pure rules the main process applies (kept free of Electron imports so they can be unit tested):
 * which URLs stay in the app window, which open in the user's browser, which permissions the
 * window may get, and the environment the bundled web server runs with. docs/product/desktop.md#security
 */

/** The address the window loads the app from: a fixed origin, so its storage survives restarts (src/main.ts). */
export const APP_SCHEME = "neuralgtr";
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/**
 * True when `url` is a page of the app. Compares scheme and host, not `URL.origin`, which is "null" for
 * custom schemes and would match any of them.
 */
export function isAppUrl(url: string, appOrigin: string = APP_ORIGIN): boolean {
  try {
    const u = new URL(url);
    const a = new URL(appOrigin);
    return u.protocol === a.protocol && u.host === a.host;
  } catch {
    return false;
  }
}

/** A Location header from the local server, pointed back at the app's own address. */
export function rewriteLocation(location: string, serverOrigin: string, appOrigin: string = APP_ORIGIN): string {
  return location.startsWith(serverOrigin) ? appOrigin + location.slice(serverOrigin.length) : location;
}

/** Links leaving the app open in the user's browser, but only web and mail links: never file:, custom schemes or javascript:. */
export function opensExternally(url: string): boolean {
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Permissions the app window may have, and only for its own pages: the microphone (voice input and voice
 * mode), location (Settings -> Location), notifications, and writing to the clipboard (copy buttons).
 * Everything else (camera, USB, HID, serial, MIDI, screen capture, ...) is refused.
 */
const ALLOWED = new Set(["media", "geolocation", "notifications", "clipboard-sanitized-write", "fullscreen"]);

export function permissionAllowed(
  permission: string,
  requestingUrl: string,
  appOrigin: string,
  mediaTypes: readonly string[] = [],
): boolean {
  if (!ALLOWED.has(permission) || !isAppUrl(requestingUrl, appOrigin)) return false;
  // The mic only: the app never asks for the camera.
  if (permission === "media" && mediaTypes.some((t) => t !== "audio")) return false;
  return true;
}

/**
 * The environment of the bundled web server. It starts from nothing (not the app's own environment,
 * which may hold unrelated secrets), then adds the desktop settings and any `NEURALGTR_*` values the
 * user launched the app with (for example `NEURALGTR_API_URLS` for their own GTR server).
 */
export function serverEnv(opts: {
  port: number;
  token: string;
  dataDir: string;
  inherited: Record<string, string | undefined>;
}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.inherited)) {
    if (k.startsWith("NEURALGTR_") && v !== undefined) env[k] = v;
  }
  for (const k of ["PATH", "HOME", "TMPDIR", "LANG"]) {
    const v = opts.inherited[k];
    if (v !== undefined) env[k] = v;
  }
  return {
    ...env,
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(opts.port),
    NEXT_TELEMETRY_DISABLED: "1",
    NEURALGTR_SURFACE: "desktop",
    NEURALGTR_DESKTOP_TOKEN: opts.token,
    // Local model servers (llama-server, Ollama, LM Studio) on this machine are allowed in the desktop app.
    NEURALGTR_LOCAL_PROVIDERS: "1",
    // No accounts on the local server: signed in, account requests go to the service instead (accountForward,
    // docs/product/desktop.md#signing-in).
    NEURALGTR_ACCOUNTS: "off",
    NEURALGTR_DB: `${opts.dataDir}/pglite`,
  };
}

/**
 * `NEURALGTR_*` settings from an env file (KEY=value lines, # comments, optional quotes). The desktop
 * app reads `<userData>/neuralgtr.env`, and while developing also web/.env.local, so it reaches the same
 * model servers as the web app (docs/product/desktop.md#models). Other keys are ignored.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?(NEURALGTR_[A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/**
 * The update feed for this platform (docs/product/desktop.md#updates): `<feed>/<platform>-<arch>/RELEASES.json`
 * on macOS (Squirrel.Mac's JSON format), `<feed>/<platform>-<arch>` elsewhere. HTTPS only; null when the
 * build has no feed. The URL carries only the platform and the version, nothing about the user.
 */
export function updateFeedUrl(feed: string | null | undefined, platform: string, arch: string, version: string): string | null {
  if (!feed) return null;
  let base: URL;
  try {
    base = new URL(feed);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password) return null;
  const root = base.toString().replace(/\/+$/, "");
  const dir = `${root}/${encodeURIComponent(platform)}-${encodeURIComponent(arch)}`;
  return platform === "darwin" ? `${dir}/RELEASES.json?v=${encodeURIComponent(version)}` : dir;
}
