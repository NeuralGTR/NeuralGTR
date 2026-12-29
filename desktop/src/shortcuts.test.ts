import { expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ handlers: new Map<string, (e: unknown, arg?: unknown) => unknown>() }));
vi.mock("electron", () => ({ ipcMain: { handle: (channel: string, fn: (e: unknown, arg?: unknown) => unknown) => ipc.handlers.set(channel, fn) } }));

const { accelerator, installShortcuts } = await import("./shortcuts");

const changed = vi.fn();
installShortcuts(changed);
const set = (arg: unknown, url = "neuralgtr://app/app") => ipc.handlers.get("shortcuts:set")!({ senderFrame: { url } }, arg);

it("gives the menu the user's keys, and rebuilds it only when they change", () => {
  expect(accelerator("searchChats")).toBe("CmdOrCtrl+K");
  set({ searchChats: "mod+shift+j", sidebar: null });
  expect(accelerator("searchChats")).toBe("CmdOrCtrl+Shift+J");
  expect(accelerator("sidebar")).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(1);
  set({ searchChats: "mod+shift+j", sidebar: null });
  expect(changed).toHaveBeenCalledTimes(1);
});

it("drops what isn't a shortcut the app could have", () => {
  set({ searchChats: "mod+n", sidebar: "Command+Q; rm", newChat: 7, other: "mod+j" });
  expect([accelerator("searchChats"), accelerator("sidebar"), accelerator("newChat")]).toEqual(["CmdOrCtrl+K", "CmdOrCtrl+B", "CmdOrCtrl+O"]);
  for (const junk of [null, "x", [1]]) expect(set(junk)).toEqual({ ok: true, value: null });
});

it("refuses any page but the app's", () => {
  expect(() => set({ searchChats: "mod+j" }, "https://example.com/")).toThrow("Not allowed.");
  expect(accelerator("searchChats")).toBe("CmdOrCtrl+K");
});
