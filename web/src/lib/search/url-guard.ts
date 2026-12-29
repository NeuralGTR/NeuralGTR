/**
 * SSRF guard for the page fetcher: only public http(s) addresses may be fetched,
 * never localhost, private networks, link-local or cloud metadata addresses.
 */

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
  // IPv4 inside IPv6: mapped (::ffff:a.b.c.d, or the hex form ::ffff:7f00:1 that URL parsing and
  // DNS answers use), compatible (::a.b.c.d) and NAT64 (64:ff9b::). Judge the IPv4 address inside.
  const dotted = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (dotted) return isPublicIp(dotted[1]);
  const hex = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  // 6to4 (2002:AABB:CCDD::) carries an IPv4 address in its next 32 bits.
  const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(v6);
  if (sixToFour) {
    const [hi, lo] = [parseInt(sixToFour[1], 16), parseInt(sixToFour[2], 16)];
    if (!isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)) return false;
  }
  return !(
    v6 === "::" ||
    v6 === "::1" ||
    /^::ffff:/.test(v6) || // any other mapped spelling: refuse rather than guess
    /^f[cd]/.test(v6) || // unique local
    /^fe[89a-f]/.test(v6) || // link-local and the old site-local
    /^ff/.test(v6) || // multicast
    /^100::/.test(v6) || // discard
    /^2001:db8:/.test(v6) // documentation
  );
}

/**
 * Rejects URLs that are not http(s), that name a local host directly, or that have no real host:
 * a missing one ("http:///go/v1/...", which the URL parser reads as host "go"; SearXNG's Brave
 * engine returns these relative redirect links) or a single-label intranet name. DNS is checked by the caller.
 */
export function checkUrl(raw: string): URL | null {
  if (!/^https?:\/\/[^/\\?#]/i.test(raw.trim())) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return isPublicIp(host) ? url : null;
  if (!host.includes(".")) return null;
  return url;
}
