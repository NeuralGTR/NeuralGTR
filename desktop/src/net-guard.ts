/**
 * Fetching from addresses the main process didn't choose itself (a skill catalog, a team's settings URL): HTTPS
 * only, no user name or password in the URL, a size cap and a time limit. With `publicOnly` (the default), the host
 * must resolve only to public addresses, checked in the connection's own DNS lookup, so a name can't resolve to a
 * public address for a check and a private one for the request. Redirects are followed only to URLs that pass the
 * same rules. The same address rules as the web app's SSRF guard (web/src/lib/search/url-guard.ts), which the
 * desktop main process can't import. docs/operations/security.md
 */

import { lookup } from "node:dns";
import { request } from "node:https";
import type { LookupFunction } from "node:net";

export class NetError extends Error {}

/** Whether `ip` is a public unicast address (not loopback, private, link-local, carrier NAT, multicast, ...). */
export function isPublicIp(ip: string): boolean {
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (!v6.includes(":")) return false;
  const dotted = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (dotted) return isPublicIp(dotted[1]);
  const hex = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(v6);
  if (sixToFour) {
    const [hi, lo] = [parseInt(sixToFour[1], 16), parseInt(sixToFour[2], 16)];
    if (!isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)) return false;
  }
  return !(
    v6 === "::" ||
    v6 === "::1" ||
    /^::ffff:/.test(v6) ||
    /^f[cd]/.test(v6) ||
    /^fe[89a-f]/.test(v6) ||
    /^ff/.test(v6) ||
    /^100::/.test(v6) ||
    /^2001:db8:/.test(v6)
  );
}

/** The URL if it may be fetched: https, a real host, no credentials; with `publicOnly`, no local names or private IPs. */
export function httpsUrl(raw: string, publicOnly = true): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname) return null;
  if (!publicOnly) return u;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return isPublicIp(host) ? u : null;
  return host.includes(".") ? u : null;
}

/** A DNS lookup that fails when any address the name resolves to isn't public. */
const publicLookup: LookupFunction = (hostname, options, cb) => {
  lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, "", 0);
    const list = addrs as unknown as { address: string; family: number }[];
    if (!list.length || !list.every((a) => isPublicIp(a.address))) return cb(new NetError(`${hostname} resolves to a private or local address.`), "", 0);
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

export interface GetOptions {
  maxBytes: number;
  timeoutMs?: number;
  publicOnly?: boolean;
  /** Sent as If-None-Match; a 304 answer returns `notModified`. */
  etag?: string;
  signal?: AbortSignal;
}

export type GetResult = { notModified: true } | { notModified: false; body: Buffer; etag?: string; url: string };

/** GETs `raw` under the rules above. Throws NetError with a plain message on any refusal or failure. */
export async function guardedGet(raw: string, o: GetOptions): Promise<GetResult> {
  let url = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = httpsUrl(url, o.publicOnly !== false);
    if (!u) throw new NetError(`Not fetched: ${url.slice(0, 200)} isn't an https:// address${o.publicOnly !== false ? " on the public internet" : ""}.`);
    const r = await getOnce(u, o);
    if ("redirect" in r) {
      url = new URL(r.redirect, u).toString();
      continue;
    }
    return r;
  }
  throw new NetError("Too many redirects.");
}

function getOnce(u: URL, o: GetOptions): Promise<GetResult | { redirect: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      u,
      {
        method: "GET",
        headers: { "user-agent": "NeuralGTR", accept: "*/*", ...(o.etag ? { "if-none-match": o.etag } : {}) },
        lookup: o.publicOnly === false ? undefined : publicLookup,
        timeout: o.timeoutMs ?? 20_000,
        signal: o.signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && status !== 304) {
          res.resume();
          const loc = res.headers.location;
          return loc ? resolve({ redirect: loc }) : reject(new NetError(`${u.host} answered ${status} without a location.`));
        }
        if (status === 304) {
          res.resume();
          return resolve({ notModified: true });
        }
        if (status !== 200) {
          res.resume();
          return reject(new NetError(`${u.host} answered ${status}.`));
        }
        const parts: Buffer[] = [];
        let n = 0;
        res.on("data", (c: Buffer) => {
          n += c.length;
          if (n > o.maxBytes) {
            req.destroy(new NetError(`${u.host} sent more than ${Math.round(o.maxBytes / 1_000_000)} MB.`));
            return;
          }
          parts.push(c);
        });
        res.on("end", () => resolve({ notModified: false, body: Buffer.concat(parts), etag: typeof res.headers.etag === "string" ? res.headers.etag : undefined, url: u.toString() }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new NetError(`${u.host} didn't answer in time.`)));
    req.on("error", (e) => reject(e instanceof NetError ? e : new NetError(`Couldn't reach ${u.host}: ${e.message}`)));
    req.end();
  });
}
