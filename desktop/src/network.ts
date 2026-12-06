/**
 * Corporate networks for the desktop app's main process (docs/operations/corporate-networks.md). The settings, their
 * file (`~/.neuralgtr/network.json`), the `NEURALGTR_*` variables and applying them to Node's requests are the web
 * module's (web/src/lib/network/corporate.ts), shared with the bundled server, the agent host and ngtr. This file adds
 * only what Electron needs: the app's Chromium session's proxy, and a proxy the OS resolved, passed on to Node.
 *
 * The main process (network-electron.ts):
 *  - applies the settings to its own Node requests (remote MCP servers and their sign-ins, model downloads);
 *  - sets the proxy of the app's Chromium session (sign-in, updates), where "system" keeps the OS's own settings;
 *  - hands them to the bundled server and the agent host as `NEURALGTR_*` variables (`networkEnv`). With "system", a
 *    proxy the OS resolves (its settings or a PAC file) is passed on as the proxy, since Node doesn't read the OS's.
 */

import { LOOPBACK, type NetworkSettings } from "@/lib/network/corporate";

/**
 * The app's Chromium session's proxy: "system" keeps the OS's settings (Electron's default), "none" goes direct, a
 * URL is used for every scheme. Loopback always goes direct.
 */
export function chromiumProxy(s: NetworkSettings): { mode: "system" } | { mode: "direct" } | { mode: "fixed_servers"; proxyRules: string; proxyBypassRules: string } {
  if (s.proxy === "system") return { mode: "system" };
  if (s.proxy === "none") return { mode: "direct" };
  const u = new URL(s.proxy);
  // Chromium takes credentials from the login event, never from the rule.
  const rule = `${u.protocol === "https:" ? "https" : "http"}://${u.host}`;
  return { mode: "fixed_servers", proxyRules: rule, proxyBypassRules: ["<local>", ...LOOPBACK, ...s.noProxy].join(",") };
}

/**
 * What Chromium's `resolveProxy` answered ("PROXY host:port; DIRECT", "HTTPS host:port", "DIRECT", "SOCKS5 …") as a
 * proxy URL for Node, or null for direct or a kind Node can't use.
 */
export function proxyFromResolved(answer: string): string | null {
  for (const part of answer.split(";").map((x) => x.trim())) {
    const m = /^(PROXY|HTTPS)\s+(\S+)$/i.exec(part);
    if (m) return `${m[1].toUpperCase() === "HTTPS" ? "https" : "http"}://${m[2]}`;
    if (/^DIRECT$/i.test(part)) return null;
  }
  return null;
}
