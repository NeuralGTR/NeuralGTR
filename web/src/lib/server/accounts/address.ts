import { BlockList, isIP } from "node:net";

/**
 * Who a request comes from, for rate limits, guest allowances and the audit log
 * (docs/operations/security.md#client-addresses). Pure, so it is tested.
 */

/**
 * The visitor's address from the proxy headers. A proxy appends the address it saw to `X-Forwarded-For`, so with
 * `hops` proxies in front (Modal's is one) the visitor is the `hops`-th entry from the right. Entries further left
 * were written by the visitor and are never trusted: taking the first one let anyone pick a new address per request
 * and step around every per-IP limit. `hops` 0 means no proxy: the headers are ignored (anyone could write them).
 */
export function visitorAddress(forwardedFor: string | null, realIp: string | null, hops: number): string {
  if (hops <= 0) return "";
  const entries = (forwardedFor ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const ip = entries.length >= hops ? entries[entries.length - hops] : entries.length ? entries[0] : (realIp?.trim() ?? "");
  return ip.slice(0, 64);
}

/** `NEURALGTR_PROXY_HOPS`: proxies in front of the web app that append to X-Forwarded-For (default 1). */
export function proxyHops(value: string | undefined): number {
  const n = Number(value?.trim() || "1");
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1;
}

/**
 * Cloudflare's published edge ranges (https://www.cloudflare.com/ips/, read 2026-11-30). They change rarely; when
 * Cloudflare announces a change, update this list (docs/operations/hosting.md#cloudflare).
 */
export const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [net, bits] = range.split("/");
  cloudflare.addSubnet(net, Number(bits), net.includes(":") ? "ipv6" : "ipv4");
}

/** Whether `ip` is one of Cloudflare's edge addresses (IPv4-mapped IPv6 counts as its IPv4 address). */
export function isCloudflare(ip: string): boolean {
  const addr = ip.trim().replace(/^\[|\]$/g, "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");
  const family = isIP(addr);
  return family !== 0 && cloudflare.check(addr, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The visitor behind Cloudflare's proxy (`NEURALGTR_BEHIND_CLOUDFLARE`). `peer` is the address our own proxy saw
 * (`visitorAddress`). Cloudflare puts the visitor's address in `CF-Connecting-IP` and overwrites any the visitor
 * sent, but the origin (a Heroku app's own herokuapp.com address, say) can also be reached directly, where anyone can
 * write that header. So it is believed only when the request really came from a Cloudflare edge address; otherwise
 * the peer is the visitor, as without Cloudflare. A header that isn't one address is ignored.
 */
export function cloudflareVisitor(peer: string, connectingIp: string | null): string {
  const ip = connectingIp?.trim() ?? "";
  return isCloudflare(peer) && isIP(ip) !== 0 ? ip : peer;
}

/**
 * The visitor's address from a request's headers, as `clientOf` reads it: our proxy's entry in X-Forwarded-For
 * (`hops`), and behind Cloudflare (`cloudflare`) the `CF-Connecting-IP` that a Cloudflare edge vouched for. With
 * `cloudflare` off that header is never read, so nobody can choose their own address by sending it.
 */
export function requestAddress(headers: Headers, opts: { hops: number; cloudflare: boolean }): string {
  const peer = visitorAddress(headers.get("x-forwarded-for"), headers.get("x-real-ip"), opts.hops);
  return opts.cloudflare ? cloudflareVisitor(peer, headers.get("cf-connecting-ip")) : peer;
}

/**
 * Where Cloudflare places a visitor (docs/product/analytics.md#countries): its `CF-IPCountry` header, and with the
 * "Add visitor location headers" transform on, `CF-Region` and `CF-IPCity`. Believed, like `CF-Connecting-IP`, only
 * when `cloudflare` is on and the request came from a Cloudflare edge; otherwise all three are "" (unknown).
 */
export function cloudflareLocation(headers: Headers, opts: { hops: number; cloudflare: boolean }): { country: string; region: string; city: string } {
  const none = { country: "", region: "", city: "" };
  if (!opts.cloudflare || !isCloudflare(visitorAddress(headers.get("x-forwarded-for"), headers.get("x-real-ip"), opts.hops))) return none;
  const country = (headers.get("cf-ipcountry") ?? "").toUpperCase();
  // XX is "no country", T1 is Tor: neither is a place.
  if (!/^[A-Z]{2}$/.test(country) || country === "XX" || country === "T1") return none;
  const text = (v: string | null) => (v ?? "").replace(/[\x00-\x1f]/g, "").trim().slice(0, 80);
  return { country, region: text(headers.get("cf-region")), city: text(headers.get("cf-ipcity")) };
}

/** `NEURALGTR_BEHIND_CLOUDFLARE`: `1` (or `true`, `on`) when the site is proxied by Cloudflare; anything else is off. */
export function behindCloudflare(value: string | undefined): boolean {
  return ["1", "true", "on", "yes"].includes(value?.trim().toLowerCase() ?? "");
}

/**
 * The network a per-address limit counts against: the address itself for IPv4, its /64 for IPv6. One IPv6
 * connection is given a whole /64 (2^64 addresses), so keying on the full address let a guest take a fresh limit
 * per request. IPv4-mapped IPv6 (`::ffff:1.2.3.4`) counts as the IPv4 address. Anything unparsable is used as is.
 */
export function networkOf(ip: string): string {
  const addr = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!addr.includes(":")) return addr;
  const mapped = /^(?:0{0,4}:){0,5}(?:0{0,4}:)?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr) ?? /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (mapped) return mapped[1];
  const halves = addr.split("::");
  if (halves.length > 2) return addr;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return addr;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
