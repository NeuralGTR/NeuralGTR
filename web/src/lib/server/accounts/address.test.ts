import { describe, expect, it } from "vitest";

import { networkOf, proxyHops, visitorAddress } from "./address";

describe("visitorAddress", () => {
  it("takes the address our proxy added, not one the visitor wrote", () => {
    // The visitor sends their own X-Forwarded-For; the proxy appends the real address on the right.
    expect(visitorAddress("1.2.3.4, 203.0.113.7", null, 1)).toBe("203.0.113.7");
    expect(visitorAddress("203.0.113.7", null, 1)).toBe("203.0.113.7");
  });
  it("counts hops from the right behind more than one proxy", () => {
    expect(visitorAddress("1.2.3.4, 203.0.113.7, 10.0.0.2", null, 2)).toBe("203.0.113.7");
    // A request that reached the app some other way has fewer entries; the one there is the nearest proxy's.
    expect(visitorAddress("203.0.113.7", null, 2)).toBe("203.0.113.7");
    expect(visitorAddress(null, "198.51.100.4", 1)).toBe("198.51.100.4");
  });
  it("ignores the headers with no proxy in front", () => {
    expect(visitorAddress("1.2.3.4", "5.6.7.8", 0)).toBe("");
  });
});

describe("proxyHops", () => {
  it("defaults to one proxy and rejects junk", () => {
    expect(proxyHops(undefined)).toBe(1);
    expect(proxyHops("0")).toBe(0);
    expect(proxyHops("2")).toBe(2);
    expect(proxyHops("-1")).toBe(1);
    expect(proxyHops("lots")).toBe(1);
  });
});

describe("networkOf", () => {
  it("keys IPv6 by its /64, so one home or phone can't rotate through addresses", () => {
    expect(networkOf("2001:db8:1:2:aaaa::1")).toBe(networkOf("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(networkOf("2001:db8:1:2::1")).not.toBe(networkOf("2001:db8:1:3::1"));
    expect(networkOf("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
  });
  it("keeps IPv4 as it is, including IPv4-mapped IPv6", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
});
