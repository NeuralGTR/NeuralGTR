import { describe, expect, it } from "vitest";

import { behindCloudflare, isCloudflare, networkOf, proxyHops, requestAddress, visitorAddress } from "./address";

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

describe("requestAddress behind Cloudflare", () => {
  // What Heroku's router passes on: Cloudflare wrote the visitor into X-Forwarded-For and CF-Connecting-IP, and the
  // router appended the Cloudflare edge that connected to it.
  const viaCloudflare = (extra: Record<string, string> = {}) =>
    new Headers({ "x-forwarded-for": "203.0.113.7, 172.70.1.2", "cf-connecting-ip": "203.0.113.7", ...extra });
  const on = { hops: 1, cloudflare: true };
  const off = { hops: 1, cloudflare: false };

  it("takes CF-Connecting-IP when a Cloudflare edge sent the request", () => {
    expect(requestAddress(viaCloudflare(), on)).toBe("203.0.113.7");
    expect(requestAddress(new Headers({ "x-forwarded-for": "2606:4700:10::1", "cf-connecting-ip": "2001:db8::5" }), on)).toBe("2001:db8::5");
  });
  it("refuses a forged CF-Connecting-IP sent straight to the origin", () => {
    // Someone calls the app's own herokuapp.com address with a made-up header: the router saw their real address.
    const direct = new Headers({ "x-forwarded-for": "6.6.6.6, 198.51.100.9", "cf-connecting-ip": "6.6.6.6" });
    expect(requestAddress(direct, on)).toBe("198.51.100.9");
    // A Cloudflare address they wrote themselves on the left doesn't help: only the router's entry counts.
    const spoofed = new Headers({ "x-forwarded-for": "172.70.1.2, 198.51.100.9", "cf-connecting-ip": "6.6.6.6" });
    expect(requestAddress(spoofed, on)).toBe("198.51.100.9");
  });
  it("never reads CF-Connecting-IP when the setting is off", () => {
    expect(requestAddress(viaCloudflare(), off)).toBe("172.70.1.2");
    expect(requestAddress(new Headers({ "cf-connecting-ip": "6.6.6.6" }), { hops: 0, cloudflare: false })).toBe("");
  });
  it("ignores a header that isn't one address", () => {
    expect(requestAddress(viaCloudflare({ "cf-connecting-ip": "6.6.6.6, 7.7.7.7" }), on)).toBe("172.70.1.2");
    expect(requestAddress(viaCloudflare({ "cf-connecting-ip": "" }), on)).toBe("172.70.1.2");
    expect(requestAddress(viaCloudflare({ "cf-connecting-ip": "x".repeat(500) }), on)).toBe("172.70.1.2");
  });
  it("keeps per-network limits on the real visitor", () => {
    const a = requestAddress(new Headers({ "x-forwarded-for": "162.158.0.1", "cf-connecting-ip": "2001:db8:1:2::a" }), on);
    const b = requestAddress(new Headers({ "x-forwarded-for": "104.16.0.9", "cf-connecting-ip": "2001:db8:1:2::b" }), on);
    expect(networkOf(a)).toBe(networkOf(b));
  });
});

describe("isCloudflare", () => {
  it("matches Cloudflare's edge ranges and nothing near them", () => {
    expect(isCloudflare("173.245.48.1")).toBe(true);
    expect(isCloudflare("::ffff:104.16.0.1")).toBe(true);
    expect(isCloudflare("2a06:98c7::1")).toBe(true);
    expect(isCloudflare("173.245.64.1")).toBe(false);
    expect(isCloudflare("2a06:98c8::1")).toBe(false);
    expect(isCloudflare("")).toBe(false);
    expect(isCloudflare("not an ip")).toBe(false);
  });
});

describe("behindCloudflare", () => {
  it("is on only when set", () => {
    expect(behindCloudflare("1")).toBe(true);
    expect(behindCloudflare(" true ")).toBe(true);
    expect(behindCloudflare(undefined)).toBe(false);
    expect(behindCloudflare("0")).toBe(false);
    expect(behindCloudflare("")).toBe(false);
  });
});
