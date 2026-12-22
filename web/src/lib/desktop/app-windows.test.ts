import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("gives a workspace made anew the tabs as they are now, not as the window started with them", async () => {
  const calls: unknown[] = [];
  const start = { id: "main", tabs: ["a"], active: "a", windows: [], commands: [], sessions: [] };
  vi.stubGlobal("window", {
    neuralgtrDesktop: {
      platform: "darwin",
      on: () => () => {},
      call: async (channel: string, arg: unknown) => {
        calls.push([channel, arg]);
        return { ok: true, value: channel === "windows:ready" ? start : null };
      },
    },
  });
  const { saveTabs, windowStart } = await import("./app-windows");
  expect(await windowStart()).toMatchObject({ tabs: ["a"], active: "a" });
  saveTabs(["a", "b"], "b");
  expect(await windowStart()).toMatchObject({ id: "main", tabs: ["a", "b"], active: "b" });
  expect(calls).toEqual([
    ["windows:ready", undefined],
    ["windows:tabs", { tabs: ["a", "b"], active: "b" }],
  ]);
});
