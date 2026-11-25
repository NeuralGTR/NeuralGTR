/**
 * Pure rules the main process applies (kept free of Electron imports so they can be unit tested):
 * which URLs stay in the app window, which open in the user's browser, which permissions the
 * window may get, and the environment the bundled web server runs with. docs/desktop.md#security
 */

/** True when `url` is a page of the app's own local server. */
export function isAppUrl(url: string, appOrigin: string): boolean {
  try {
    return new URL(url).origin === appOrigin;
  } catch {
    return false;
  }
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
    // No accounts on the local server yet: chats stay on this computer (sign-in to sync comes later, docs/desktop.md).
    NEURALGTR_ACCOUNTS: "off",
    NEURALGTR_DB: `${opts.dataDir}/pglite`,
  };
}
