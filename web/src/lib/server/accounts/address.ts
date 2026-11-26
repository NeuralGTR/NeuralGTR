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
