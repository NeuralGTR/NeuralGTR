/**
 * The Electron side of corporate networks (network.ts, docs/operations/corporate-networks.md): the app's Chromium
 * session gets the proxy, and with "system" the proxy the OS resolves is turned into one Node can use.
 */

import { app, dialog, session } from "electron";

import { NetworkError, applyNetwork, loadNetworkSettings, networkEnv, parseNetworkSettings, type NetworkSettings } from "@/lib/network/corporate";

import { chromiumProxy, proxyFromResolved } from "./network.js";
import { systemLocale, translator } from "./i18n.js";

const t = translator("desktop.network", () => systemLocale(app.getPreferredSystemLanguages()));

let childEnv: Record<string, string> = {};

/** The settings as `NEURALGTR_*` variables for a child process whose environment otherwise starts empty. */
export const networkChildEnv = () => ({ ...childEnv });

/** Answers the proxy's sign-in from the credentials in its URL; Chromium never takes them from the proxy rule. */
function proxyLogin(proxy: string) {
  const u = URL.canParse(proxy) ? new URL(proxy) : null;
  if (!u?.username) return;
  app.on("login", (event, _wc, _details, auth, callback) => {
    if (!auth.isProxy || auth.host !== u.hostname) return;
    event.preventDefault();
    callback(decodeURIComponent(u.username), decodeURIComponent(u.password));
  });
}

/**
 * Reads and applies the settings. A broken settings file is shown and the app goes on with the system's
 * settings, so a typo can't lock someone out of the app that would let them see what's wrong.
 */
export async function useNetwork(env: Record<string, string | undefined>): Promise<void> {
  let s: NetworkSettings;
  try {
    s = loadNetworkSettings(env);
    await session.defaultSession.setProxy(chromiumProxy(s));
    proxyLogin(s.proxy);
    if (s.proxy === "system" && !env.HTTPS_PROXY && !env.https_proxy) {
      // Node doesn't read the OS's proxy settings or PAC files: ask Chromium what it would use for the internet.
      const found = proxyFromResolved(await session.defaultSession.resolveProxy("https://example.com/"));
      if (found) s = { ...s, proxy: found };
    }
    applyNetwork(s, env);
  } catch (e) {
    const msg = e instanceof NetworkError ? e.message : t("unusable", { error: e instanceof Error ? e.message : String(e) });
    dialog.showErrorBox(t("title"), t("fallback", { message: msg }));
    s = parseNetworkSettings(null, {});
  }
  childEnv = networkEnv(s);
}
