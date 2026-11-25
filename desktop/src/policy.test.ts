import { describe, expect, it } from "vitest";

import { isAppUrl, opensExternally, permissionAllowed, serverEnv } from "./policy";

const origin = "http://127.0.0.1:51234";

describe("window rules", () => {
  it("keeps only the app's own pages in the window", () => {
    expect(isAppUrl(`${origin}/`, origin)).toBe(true);
    expect(isAppUrl(`${origin}/share/abc`, origin)).toBe(true);
    expect(isAppUrl("http://127.0.0.1:9999/", origin)).toBe(false);
    expect(isAppUrl("https://example.com/", origin)).toBe(false);
    expect(isAppUrl("not a url", origin)).toBe(false);
  });

  it("opens only web and mail links in the browser", () => {
    expect(opensExternally("https://example.com")).toBe(true);
    expect(opensExternally("mailto:a@example.com")).toBe(true);
    expect(opensExternally("file:///etc/passwd")).toBe(false);
    expect(opensExternally("javascript:alert(1)")).toBe(false);
    expect(opensExternally("smb://server/share")).toBe(false);
  });

  it("grants the mic and location to the app only", () => {
    expect(permissionAllowed("media", `${origin}/`, origin, ["audio"])).toBe(true);
    expect(permissionAllowed("media", `${origin}/`, origin, ["audio", "video"])).toBe(false);
    expect(permissionAllowed("geolocation", `${origin}/`, origin)).toBe(true);
    expect(permissionAllowed("geolocation", "https://example.com/", origin)).toBe(false);
    expect(permissionAllowed("hid", `${origin}/`, origin)).toBe(false);
  });
});

describe("server environment", () => {
  it("passes only NeuralGTR settings and basics, then the desktop settings", () => {
    const env = serverEnv({
      port: 51234,
      token: "t".repeat(43),
      dataDir: "/data",
      inherited: { NEURALGTR_API_URLS: "http://x", AWS_SECRET_ACCESS_KEY: "s", PATH: "/bin", NEURALGTR_SURFACE: "all" },
    });
    expect(env.NEURALGTR_API_URLS).toBe("http://x");
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.PATH).toBe("/bin");
    expect(env.NEURALGTR_SURFACE).toBe("desktop");
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.PORT).toBe("51234");
    expect(env.NEURALGTR_DB).toBe("/data/pglite");
  });
});
