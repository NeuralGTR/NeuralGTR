/**
 * Where an address leads from this computer as it is connected now, for the built-in browser on websites
 * (docs/operations/security.md#the-built-in-browser). With IPv6 a computer and its neighbours have public addresses. A
 * site learns them from the visit, could point a name at them, and no router stops a request that starts inside.
 */

import { BlockList, isIP, isIPv6 } from "node:net";
import os from "node:os";

import { carriedV4, nearest, reachOfHost, reachOfIp, type Reach } from "./browser-web-rules.js";

/** `reachOfIp`, with this computer's own addresses, which are this computer also when they are private, and the networks it is on. */
export function reachOfAddress(raw: string): Reach {
  const ip = raw.replace(/%.*$/, "");
  const reach = reachOfIp(ip);
  if (reach === "loopback") return reach;
  const [own, near] = [new BlockList(), new BlockList()];
  // Read each time, as networks come and go.
  for (const a of Object.values(os.networkInterfaces()).flatMap((all) => all ?? [])) {
    const family = a.family === "IPv6" ? "ipv6" : "ipv4";
    const bits = Number(a.cidr?.split("/")[1]);
    own.addAddress(a.address, family);
    // A tunnel for everything has no neighbours to speak of.
    if (bits > 0) near.addSubnet(a.address, bits, family);
  }
  // Also when it is written inside an IPv6 one.
  return nearest(
    [ip, carriedV4(ip)].map((at) => {
      if (!at) return reach;
      const family = isIPv6(at) ? "ipv6" : "ipv4";
      return own.check(at, family) ? "loopback" : near.check(at, family) ? "private" : reach;
    }),
  );
}

/** `reachOfHost`, with the same for a host that is an address, and this computer's own name: a company's proxy that doesn't know it isn't asked. */
export function reachOfName(hostname: string): Reach | null {
  if (hostname.toLowerCase().replace(/\.$/, "") === os.hostname().toLowerCase()) return "loopback";
  const ip = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return isIP(ip) ? reachOfAddress(ip) : reachOfHost(hostname);
}

/**
 * Where a host leads, with `find` for the addresses of a name. A near name is looked up too: `my-laptop.local` can be this
 * computer. One that nobody answers for goes to the proxy or fails.
 */
export async function reachOfNamed(hostname: string, find: (hostname: string) => Promise<string[]>): Promise<Reach> {
  const known = reachOfName(hostname);
  if (known === "public" || known === "loopback") return known;
  const all = await find(hostname).catch(() => []);
  return nearest([known ?? "public", ...all.map(reachOfAddress)]);
}
