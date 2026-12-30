/**
 * Corporate networks (docs/operations/corporate-networks.md): a proxy, extra certificate authorities (an antivirus or
 * an HTTPS-inspecting gateway that re-signs traffic) and a client certificate, for every Node process of NeuralGTR
 * that talks to the internet: the desktop app's main process, bundled server and agent host, and `ngtr`. The main
 * process (desktop/src/network-electron.ts, Chromium's part in desktop/src/network.ts) hands them to its processes as
 * the `NEURALGTR_*` variables below.
 *
 * Settings come from `~/.neuralgtr/network.json` (one file for the desktop app and `ngtr`), with environment
 * variables over it. Node only: nothing here runs in a browser.
 *
 * Applying them sets, for the whole process: the proxy for `fetch` and `http(s).request`, the trusted certificate
 * authorities (Node's own list, the system's store and any extra files), and a client certificate offered to servers
 * that ask for one.
 */

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

import { Agent, EnvHttpProxyAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from "undici";

export interface NetworkSettings {
  /** "system": the standard HTTPS_PROXY / HTTP_PROXY / NO_PROXY variables; "none": direct; or a proxy URL. */
  proxy: "system" | "none" | string;
  /** Hosts that skip the proxy (`NO_PROXY` syntax: `localhost`, `.corp.example`, `10.0.0.0/8`). Loopback always does. */
  noProxy: string[];
  /** PEM files of extra certificate authorities to trust. */
  caFiles: string[];
  /** Trust the operating system's certificate store too (where IT installs its inspection CA). Default on. */
  systemCa: boolean;
  /** A client certificate for servers that ask for one (mutual TLS): a PKCS#12 file, or PEM certificate and key. */
  clientCert: { pfx?: string; cert?: string; key?: string; passphrase?: string } | null;
}

export const DEFAULT_NETWORK: NetworkSettings = { proxy: "system", noProxy: [], caFiles: [], systemCa: true, clientCert: null };

/** The variables that carry the settings (over the file), and what the desktop app passes to its processes. */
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

/** Where the shared settings file is. */
export const networkFile = (home = os.homedir()) => path.join(home, ".neuralgtr", "network.json");

/** Hosts that never go through a proxy: our own servers and local models are on loopback. */
export const LOOPBACK = ["localhost", "127.0.0.1", "::1", ".localhost"];
const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/[,;\n]/) : []).map((x) => x.trim()).filter(Boolean);
const files = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(path.delimiter === ";" ? /[;\n]/ : /[:;\n]/) : []).map((x) => x.trim()).filter(Boolean);

/** A proxy URL we can use: http or https, with a host. Anything else is an error, never a silent direct connection. */
function proxyValue(raw: string): string {
  const t = raw.trim();
  if (t === "" || t === "system") return "system";
  if (t === "none" || t === "direct") return "none";
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`);
  } catch {
    throw new NetworkError(`The proxy "${redactUrl(t)}" isn't a URL (use http://host:port).`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new NetworkError(`The proxy must be http:// or https:// (got ${u.protocol}//); SOCKS proxies aren't supported.`);
  if (!u.hostname) throw new NetworkError("The proxy URL has no host.");
  return u.toString().replace(/\/$/, "");
}

export class NetworkError extends Error {}

/**
 * The settings from the file's JSON (or nothing) and the environment, each field checked; the environment wins.
 * Throws NetworkError for a value that can't be used, so a typo never quietly sends traffic around the proxy.
 */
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
  return {
    proxy: proxyValue(e("proxy") ?? (typeof f.proxy === "string" ? f.proxy : "system")),
    noProxy: list(e("noProxy") ?? f.noProxy),
    caFiles: files(e("caFiles") ?? f.caFiles),
    systemCa: systemCa !== undefined ? !/^(0|false|off|no)$/i.test(systemCa) : typeof f.systemCa === "boolean" ? f.systemCa : true,
    clientCert: pfx || pem ? { ...(pfx ? { pfx } : { cert: pem, key }), ...((e("passphrase") ?? str(cert.passphrase)) ? { passphrase: e("passphrase") ?? str(cert.passphrase) } : {}) } : null,
  };
}

/** The settings as `NEURALGTR_*` variables, for a child process (the desktop app's bundled server and agent host). */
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

/** A URL with its password (and user name) hidden, for messages and diagnostics. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.username || u.password) {
      u.username = u.username ? "***" : "";
      u.password = u.password ? "***" : "";
    }
    return u.toString().replace(/\/$/, "");
  } catch {
    return raw.replace(/\/\/[^@/]*@/, "//***@");
  }
}

/** The settings in plain words, secrets left out (for `ngtr debug` and the troubleshooting report). */
export function describeNetwork(s: NetworkSettings, env: Record<string, string | undefined> = process.env): string[] {
  const sysProxy = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy;
  return [
    `Proxy: ${s.proxy === "system" ? (sysProxy ? `${redactUrl(sysProxy)} (from HTTPS_PROXY/HTTP_PROXY)` : "none (no HTTPS_PROXY/HTTP_PROXY set)") : s.proxy === "none" ? "none (direct)" : redactUrl(s.proxy)}`,
    `Skips the proxy: ${[...LOOPBACK, ...s.noProxy, ...(s.proxy === "system" ? list(env.NO_PROXY ?? env.no_proxy) : [])].join(", ")}`,
    `Certificate authorities: Node's built-in list${s.systemCa ? ", the system store" : ""}${s.caFiles.length ? `, ${s.caFiles.join(", ")}` : ""}`,
    `Client certificate: ${s.clientCert ? (s.clientCert.pfx ?? s.clientCert.cert) + (s.clientCert.passphrase ? " (with a passphrase)" : "") : "none"}`,
  ];
}

/** Reads the shared file (missing is fine; broken JSON is an error) and the environment. */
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
 * How every `fetch` of ours connects. undici 8 speaks HTTP/2 where the server does, and lets each reply have so little on the
 * way that a big file came at 1 MB/s on a line that gives 25 over HTTP/1.1 (a model from Hugging Face, 2026-12-30).
 */
const CONNECTS = { allowH2: false };

/** Whether the settings change anything from Node's defaults (then only how `fetch` connects is installed). */
export const changesNetwork = (s: NetworkSettings, env: Record<string, string | undefined> = process.env) =>
  s.proxy !== "system" || s.caFiles.length > 0 || s.systemCa || !!s.clientCert || !!(env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy);

const read = (file: string, what: string) => {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    throw new NetworkError(`The ${what} ${file} couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** Has the whole process's `fetch` go through this one; returns a function that puts the previous one back. */
function installFetch(dispatcher: Dispatcher): () => void {
  const previous = getGlobalDispatcher();
  setGlobalDispatcher(dispatcher);
  return () => {
    setGlobalDispatcher(previous);
    void dispatcher.close().catch(() => undefined);
  };
}

/**
 * Installs the settings for this whole process; returns a function that puts the previous ones back. Throws
 * NetworkError when a file can't be read or a certificate can't be loaded, before anything is changed.
 */
export function applyNetwork(s: NetworkSettings, env: Record<string, string | undefined> = process.env): () => void {
  if (!changesNetwork(s, env)) return installFetch(new Agent(CONNECTS));
  // Everything is read and checked first, so a broken file changes nothing.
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

  const undo: (() => void)[] = [];
  // Trusted authorities: Node's list, the system store (where IT installs an inspection CA) and the extra files.
  if (s.systemCa || extra.length) {
    const before = tls.getCACertificates("default");
    const system = s.systemCa ? tls.getCACertificates("system") : [];
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("bundled"), ...system, ...tls.getCACertificates("extra"), ...extra])]);
    undo.push(() => tls.setDefaultCACertificates(before));
  }
  // The proxy for http(s).request (Node's own support), then one undici dispatcher for fetch with the proxy and the
  // client certificate. Loopback never goes through the proxy: our own servers and local models are on it.
  const noProxy = [...LOOPBACK, ...s.noProxy, ...(s.proxy === "system" ? list(env.NO_PROXY ?? env.no_proxy) : [])].join(",");
  const proxy = s.proxy === "none" ? undefined : s.proxy === "system" ? (env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy) : s.proxy;
  // (Cast: Next's types add a required NODE_ENV to every process environment, ProxyEnv's base.)
  const restoreHttp = http.setGlobalProxyFromEnv((proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: noProxy } : { NO_PROXY: noProxy }) as http.ProxyEnv);
  undo.push(restoreHttp);
  if (client) {
    const before = { ...https.globalAgent.options };
    Object.assign(https.globalAgent.options, client);
    undo.push(() => {
      for (const k of ["pfx", "cert", "key", "passphrase"] as const) delete (https.globalAgent.options as Record<string, unknown>)[k];
      Object.assign(https.globalAgent.options, before);
    });
  }
  const connect = client ?? undefined;
  const dispatcher: Dispatcher = proxy
    ? new EnvHttpProxyAgent({ ...CONNECTS, httpProxy: proxy, httpsProxy: proxy, noProxy, ...(connect ? { connect, requestTls: connect } : {}) })
    : new Agent({ ...CONNECTS, ...(connect ? { connect } : {}) });
  undo.push(installFetch(dispatcher));
  return () => {
    for (const fn of undo.reverse()) fn();
  };
}
