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
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return isPublicIp(mapped[1]);
  if (!v6.includes(":")) return false;
  return !(v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6));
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
