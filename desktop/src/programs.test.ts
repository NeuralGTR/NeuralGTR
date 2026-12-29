import { afterEach, describe, expect, it, vi } from "vitest";

import { inputEnv } from "./programs";

const all = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland", HOME: "/home/a", PATH: "/usr/bin", OPENAI_API_KEY: "k", LD_PRELOAD: "x.so" };

describe("what ngtr-input gets of the environment", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["linux", { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland", HOME: "/home/a" }],
    ["darwin", {}],
    ["win32", {}],
  ])("on %s only where the screen is, never a key or what loads other code", (platform, given) => {
    vi.stubGlobal("process", { ...process, platform });
    expect(inputEnv(all)).toEqual(given);
  });
});
