/**
 * Corporate networks for the desktop app's main process (docs/operations/corporate-networks.md): the same settings
 * as web/src/lib/network/corporate.ts (it can't import the web app's code, so the file format and the checks are
 * kept the same here; network.test.ts holds both to one table), read from `~/.neuralgtr/network.json` and the
 * `NEURALGTR_*` variables.
 *
 * The main process:
 *  - applies them to its own Node requests (remote MCP servers and their sign-ins, model downloads);
 *  - sets the proxy of the app's Chromium session (sign-in, updates), where "system" keeps the OS's own settings;
 *  - hands them to the bundled server and the agent host as `NEURALGTR_*` variables (`networkEnv`), where the web
 *    module applies them. With "system", a proxy the OS resolves (its settings or a PAC file) is passed on as the
 *    proxy, since Node doesn't read the OS's settings.
 */

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

import { Agent, EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

export interface NetworkSettings {
  proxy: "system" | "none" | string;
  noProxy: string[];
  caFiles: string[];
  systemCa: boolean;
  clientCert: { pfx?: string; cert?: string; key?: string; passphrase?: string } | null;
}

export const NETWORK_ENV = {
  proxy: "NEURALGTR_PROXY",
  noProxy: "NEURALGTR_NO_PROXY",
  caFiles: "NEURALGTR_CA_CERTS",
  systemCa: "NEURALGTR_SYSTEM_CA",
  pfx: "NEURALGTR_CLIENT_PFX",
  cert: "NEURALGTR_CLIENT_CERT",
  key: "NEURALGTR_CLIENT_KEY",
  passphrase: "NEURALGTR_CLIENT_CERT_PASSPHRASE",
} as const;

export class NetworkError extends Error {}

export const networkFile = (home = os.homedir()) => path.join(home, ".neuralgtr", "network.json");

const LOOPBACK = ["localhost", "127.0.0.1", "::1", ".localhost"];
const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,;\n]/) : []).map((x) => x.trim()).filter(Boolean);
const files = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(path.delimiter === ";" ? /[;\n]/ : /[:;\n]/) : []).map((x) => x.trim()).filter(Boolean);

function proxyValue(raw: string): string {
  const t = raw.trim();
  if (t === "" || t === "system") return "system";
  if (t === "none" || t === "direct") return "none";
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`);
  } catch {
    throw new NetworkError("The proxy isn't a URL (use http://host:port).");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new NetworkError(`The proxy must be http:// or https:// (got ${u.protocol}//); SOCKS proxies aren't supported.`);
  if (!u.hostname) throw new NetworkError("The proxy URL has no host.");
  return u.toString().replace(/\/$/, "");
}

/** The settings from the file's JSON and the environment (which wins); the same rules as the web module. */
export function parseNetworkSettings(file: unknown, env: Record<string, string | undefined>): NetworkSettings {
  const f = file && typeof file === "object" && !Array.isArray(file) ? (file as Record<string, unknown>) : {};
  const e = (k: keyof typeof NETWORK_ENV) => (env[NETWORK_ENV[k]]?.trim() ? env[NETWORK_ENV[k]]!.trim() : undefined);
  const cert = f.clientCert && typeof f.clientCert === "object" ? (f.clientCert as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const pfx = e("pfx") ?? str(cert.pfx);
  const pem = e("cert") ?? str(cert.cert);
  const key = e("key") ?? str(cert.key);
  if (pfx && (pem || key)) throw new NetworkError("Give the client certificate as a PKCS#12 file (pfx) or as PEM cert and key, not both.");
  if (!pfx && !!pem !== !!key) throw new NetworkError("A PEM client certificate needs both cert and key.");
  const systemCa = e("systemCa");
  const passphrase = e("passphrase") ?? str(cert.passphrase);
  return {
    proxy: proxyValue(e("proxy") ?? (typeof f.proxy === "string" ? f.proxy : "system")),
    noProxy: list(e("noProxy") ?? f.noProxy),
    caFiles: files(e("caFiles") ?? f.caFiles),
    systemCa: systemCa !== undefined ? !/^(0|false|off|no)$/i.test(systemCa) : typeof f.systemCa === "boolean" ? f.systemCa : true,
    clientCert: pfx || pem ? { ...(pfx ? { pfx } : { cert: pem, key }), ...(passphrase ? { passphrase } : {}) } : null,
  };
}

export function networkEnv(s: NetworkSettings): Record<string, string> {
  const out: Record<string, string> = { [NETWORK_ENV.proxy]: s.proxy, [NETWORK_ENV.systemCa]: s.systemCa ? "1" : "0" };
  if (s.noProxy.length) out[NETWORK_ENV.noProxy] = s.noProxy.join(",");
  if (s.caFiles.length) out[NETWORK_ENV.caFiles] = s.caFiles.join(path.delimiter);
  if (s.clientCert?.pfx) out[NETWORK_ENV.pfx] = s.clientCert.pfx;
  if (s.clientCert?.cert) out[NETWORK_ENV.cert] = s.clientCert.cert;
  if (s.clientCert?.key) out[NETWORK_ENV.key] = s.clientCert.key;
  if (s.clientCert?.passphrase) out[NETWORK_ENV.passphrase] = s.clientCert.passphrase;
  return out;
}

/** Reads the shared file (missing is fine) and the environment. */
export function loadNetworkSettings(env: Record<string, string | undefined> = process.env, home?: string): NetworkSettings {
  const file = networkFile(home);
  let json: unknown = null;
  try {
    json = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new NetworkError(`${file} couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  return parseNetworkSettings(json, env);
}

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

const read = (file: string, what: string) => {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    throw new NetworkError(`The ${what} ${file} couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** Installs the settings for the main process's own Node requests. Throws before changing anything if a file is bad. */
export function applyNetwork(s: NetworkSettings, env: Record<string, string | undefined> = process.env): void {
  const extra = s.caFiles.map((f) => read(f, "certificate authority file").toString("utf8"));
  for (const [i, pem] of extra.entries()) if (!/-----BEGIN CERTIFICATE-----/.test(pem)) throw new NetworkError(`${s.caFiles[i]} has no PEM certificate in it.`);
  const client = s.clientCert
    ? s.clientCert.pfx
      ? { pfx: read(s.clientCert.pfx, "client certificate"), passphrase: s.clientCert.passphrase }
      : { cert: read(s.clientCert.cert!, "client certificate"), key: read(s.clientCert.key!, "client key"), passphrase: s.clientCert.passphrase }
    : null;
  if (client) {
    try {
      tls.createSecureContext(client);
    } catch (e) {
      throw new NetworkError(`The client certificate couldn't be loaded (${e instanceof Error ? e.message : String(e)}). Check the file and its passphrase.`);
    }
  }
  if (s.systemCa || extra.length) {
    const system = s.systemCa ? tls.getCACertificates("system") : [];
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("bundled"), ...system, ...tls.getCACertificates("extra"), ...extra])]);
  }
  const noProxy = [...LOOPBACK, ...s.noProxy, ...(s.proxy === "system" ? list(env.NO_PROXY ?? env.no_proxy) : [])].join(",");
  const proxy = s.proxy === "none" ? undefined : s.proxy === "system" ? (env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy) : s.proxy;
  http.setGlobalProxyFromEnv(proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: noProxy } : { NO_PROXY: noProxy });
  if (client) Object.assign(https.globalAgent.options, client);
  setGlobalDispatcher(
    proxy
      ? new EnvHttpProxyAgent({ httpProxy: proxy, httpsProxy: proxy, noProxy, ...(client ? { connect: client, requestTls: client } : {}) })
      : new Agent(client ? { connect: client } : {}),
  );
}
