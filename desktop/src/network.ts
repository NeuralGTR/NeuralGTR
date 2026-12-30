/** What the system says of its proxy, for Node (use-network.ts and app-host/web-view.ts; docs/operations/corporate-networks.md). */

/**
 * What `proxy.resolve` answered ("PROXY host:port; DIRECT", "HTTPS host:port", "DIRECT", "SOCKS5 …") as a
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
