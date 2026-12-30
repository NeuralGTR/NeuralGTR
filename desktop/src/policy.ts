/**
 * Pure rules the main process applies (kept free of the system's parts so they can be unit tested):
 * which addresses are the app's own, the environment the bundled web server runs with, and the feed's addresses.
 */

import { INSTALL_TARGET } from "@/lib/analytics/installs";

/** The address of the app's own pages: a fixed origin, whom calls are checked against. */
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

/**
 * What a program needs from the system before anything else works: nothing, but on Windows where the system, the user's
 * folders and temp are. Without `SystemRoot` it can't even open a port. Windows' names are case-insensitive (the search
 * path is usually `Path`), so they are looked up that way.
 */
export function systemEnv(inherited: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform): Record<string, string> {
  if (platform !== "win32") return {};
  const env: Record<string, string> = {};
  const lower = new Map(Object.entries(inherited).map(([k, v]) => [k.toLowerCase(), v]));
  for (const k of ["PATH", "SystemRoot", "SystemDrive", "windir", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]) {
    const v = lower.get(k.toLowerCase());
    if (v !== undefined) env[k] = v;
  }
  return env;
}

/**
 * The environment of the bundled web server. It starts from nothing (not the app's own environment,
 * which may hold unrelated secrets), then adds the desktop settings and any `NEURALGTR_*` values the
 * user launched the app with (for example `NEURALGTR_API_URLS` for their own model server).
 *
 * Without model servers of its own, the bundled server's one model server is the service's hosted models, reached
 * through the main process's relay (`/hosted`, docs/product/desktop.md#hosted-models): the relay's secret is its
 * API key, and `NEURALGTR_HOSTED_SERVICE` tells it so, for its messages.
 */
export function serverEnv(opts: {
  port: number;
  token: string;
  dataDir: string;
  inherited: Record<string, string | undefined>;
  /** The managed policy in force (managed-policy.ts), as JSON; "" for none. Set last, so no env file can replace it. */
  managedPolicy: string;
  /** The main process's loopback relay to the account's providers (src/account.ts startRelay). */
  relay: { url: string; secret: string };
  platform?: NodeJS.Platform;
}): Record<string, string> {
  const env = systemEnv(opts.inherited, opts.platform);
  for (const [k, v] of Object.entries(opts.inherited)) {
    if (k.startsWith("NEURALGTR_") && v !== undefined) env[k] = v;
  }
  for (const k of ["PATH", "HOME", "TMPDIR", "LANG"]) {
    const v = opts.inherited[k];
    if (v !== undefined) env[k] = v;
  }
  const ownServers = !!(env.NEURALGTR_API_URLS?.trim() || env.NEURALGTR_API_URL?.trim());
  return {
    ...env,
    ...(ownServers ? {} : { NEURALGTR_API_URLS: `${opts.relay.url}/hosted`, NEURALGTR_API_KEY: opts.relay.secret }),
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
    // Providers the team's policy doesn't allow are dropped by the server (docs/product/code.md#managed-policy).
    NEURALGTR_MANAGED_POLICY: opts.managedPolicy,
    // Signed in, the account's providers are reached through the main process, which adds the session
    // (docs/product/desktop.md#your-accounts-providers). Set last: an env file can't point it elsewhere.
    NEURALGTR_ACCOUNT_RELAY: opts.relay.url,
    NEURALGTR_ACCOUNT_RELAY_SECRET: opts.relay.secret,
    NEURALGTR_HOSTED_SERVICE: ownServers ? "" : "1",
  };
}

/** The page's own files: a script of these that is lost leaves the window at its loading screen for good, as nothing asks for it again. */
const isPageFile = (pathname: string) => pathname.startsWith("/_next/static/");

/**
 * A request of the window to the bundled server. One that only reads is asked again when no answer came, twice at most, and a
 * file of the page also when the answer broke off. Every failure is told, so that the log says why.
 */
export async function askServer(method: string, pathname: string, ask: () => Promise<Response>, failed: (why: string) => void): Promise<Response> {
  const reads = method === "GET" || method === "HEAD";
  for (let left = reads ? 2 : 0; ; left--) {
    try {
      const res = await ask();
      if (!isPageFile(pathname) || !res.ok || !res.body) return res;
      return new Response(await res.arrayBuffer(), { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (err) {
      failed(`${method} ${pathname}: ${err instanceof Error ? err.message : err}${left > 0 ? ", asked again" : ""}`);
      if (left <= 0) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/**
 * `NEURALGTR_*` settings from an env file (KEY=value lines, # comments, optional quotes). The desktop
 * app reads `<userData>/neuralgtr.env`, and while developing also web/.env.local (without its model servers: a run
 * from source reaches the hosted models through the local dev server, as a release does through the service;
 * `WEB_ENV_SKIPPED`, docs/product/desktop.md#hosted-models). Other keys are ignored.
 */
/** Keys of web/.env.local a run from source leaves out: the GPUs' addresses and key belong to the web server. */
export const WEB_ENV_SKIPPED = ["NEURALGTR_API_URLS", "NEURALGTR_API_URL", "NEURALGTR_API_KEY"];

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
 * What the host asks of our server's `/updates/desktop` (docs/product/desktop.md#updates; the app's own updates are Rust's,
 * app/crates/ngtr-update). HTTPS only; null when the build has no feed. The addresses carry only the platform and the
 * version, nothing about the user. `count` is where a copy says once a day that it was used (install-count.ts); null for a
 * system the server doesn't know. `notes` are the releases for What's new (whats-new.ts), and `catalog` is the list of
 * recommended local models (local-catalog.ts), asked for with nothing in the address at all.
 */
export function updateFeedUrl(
  feed: string | null | undefined,
  platform: string,
  arch: string,
  version: string,
): { count: string | null; notes: string; catalog: string } | null {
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
  return {
    count: INSTALL_TARGET.test(`${platform}-${arch}`) ? `${dir}/count` : null,
    notes: `${dir}/notes.json?v=${encodeURIComponent(version)}`,
    // The recommended local models, the same for every system (web/src/lib/models/local-catalog.ts).
    catalog: `${root}/local-models.json`,
  };
}
