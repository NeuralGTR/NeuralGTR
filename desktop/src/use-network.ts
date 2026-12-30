/**
 * Corporate networks for the app's host (docs/operations/corporate-networks.md). The settings, their file
 * (`~/.neuralgtr/network.json`), the `NEURALGTR_*` variables and applying them to Node's requests are the web module's
 * (web/src/lib/network/corporate.ts), shared with the bundled server, the agent host and ngtr. The host applies them to its own
 * requests (remote MCP servers and their sign-ins, model downloads) and hands them to the bundled server and the agent host as
 * `NEURALGTR_*` variables (`networkEnv`). With "system", the proxy the OS resolves (its settings or a PAC file) is passed on as
 * the proxy, since Node doesn't read the OS's.
 */

import { dialog, session } from "./app-host/system.js";

import { NetworkError, applyNetwork, loadNetworkSettings, networkEnv, parseNetworkSettings, type NetworkSettings } from "@/lib/network/corporate";

import { proxyFromResolved } from "./network.js";
import { appLocale } from "./app-locale.js";
import { translator } from "./i18n.js";

const t = translator("desktop.network", appLocale);

let childEnv: Record<string, string> = {};

/** The settings as `NEURALGTR_*` variables for a child process whose environment otherwise starts empty. */
export const networkChildEnv = () => ({ ...childEnv });

/**
 * Reads and applies the settings. A broken settings file is shown and the app goes on with the system's
 * settings, so a typo can't lock someone out of the app that would let them see what's wrong.
 */
export async function useNetwork(env: Record<string, string | undefined>): Promise<void> {
  let s: NetworkSettings;
  try {
    s = loadNetworkSettings(env);
    if (s.proxy === "system" && !env.HTTPS_PROXY && !env.https_proxy) {
      // Node doesn't read the OS's proxy settings or PAC files: ask the system what it would use for the internet.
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
