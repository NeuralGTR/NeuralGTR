/**
 * Where an address leads from this computer as it is connected now, for the built-in browser on websites
 * (docs/operations/security.md#the-built-in-browser). With IPv6 a computer and its neighbours have public addresses. A
 * site learns them from the visit, could point a name at them, and no router stops a request that starts inside.
 */

import { BlockList, isIPv6 } from "node:net";
import os from "node:os";

import { carriedV4, nearest, reachOfHost, reachOfIp, type Reach } from "./browser-web-rules.js";

/** `reachOfIp`, with this computer's own addresses and the networks it is on. */
export function reachOfAddress(ip: string): Reach {
  const reach = reachOfIp(ip);
  if (reach !== "public") return reach;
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
      if (!at) return "public";
      const family = isIPv6(at) ? "ipv6" : "ipv4";
      return own.check(at, family) ? "loopback" : near.check(at, family) ? "private" : "public";
    }),
  );
}

/** `reachOfHost`, with the same for a host that is an address. */
export function reachOfName(hostname: string): Reach | null {
  const reach = reachOfHost(hostname);
  return reach === "public" ? reachOfAddress(hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "")) : reach;
}
