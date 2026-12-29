import { beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_PANEL_STATE, forgetPanels, panelCall, panelStart } from "./plugin-panels";

// The browser's storage as a plain object with the same two methods; its keys are the stored names.
beforeEach(() => {
  const store: Record<string, string> = Object.create({
    getItem(this: Record<string, string>, k: string) {
      return this[k] ?? null;
    },
    setItem(this: Record<string, string>, k: string, v: string) {
      this[k] = v;
    },
    removeItem(this: Record<string, string>, k: string) {
      delete this[k];
    },
  });
  vi.stubGlobal("localStorage", store);
});

const at = (plugin: string, project?: string) => ({ plugin, panel: "notes", ...(project ? { project: { id: project, name: project } } : {}) });
const kept = (r: ReturnType<typeof at>) => (panelStart(r).result!.structuredContent as { state: unknown }).state;

describe("what a panel keeps", () => {
  it("comes back to the same panel in the same place, and nowhere else", async () => {
    await panelCall(at("user:night", "a"), "save_state", { state: { done: [1] } });
    expect(kept(at("user:night", "a"))).toEqual({ done: [1] });
    expect(kept(at("user:night", "b"))).toBeNull();
    expect(kept(at("user:night"))).toBeNull();
    expect(kept(at("project:night", "a"))).toBeNull();
  });

  it("refuses any other tool and a value that is too long", async () => {
    await expect(panelCall(at("user:night"), "run_command", { command: "ls" })).rejects.toThrow("no tool run_command");
    await expect(panelCall(at("user:night"), "save_state", { state: "x".repeat(MAX_PANEL_STATE) })).rejects.toThrow("can keep");
    expect(kept(at("user:night"))).toBeNull();
  });

  it("goes with the plugin, leaving others with a similar name", async () => {
    for (const p of ["user:night", "user:night-2"]) await panelCall(at(p, "a"), "save_state", { state: 1 });
    forgetPanels("user:night");
    expect(kept(at("user:night", "a"))).toBeNull();
    expect(kept(at("user:night-2", "a"))).toBe(1);
  });
});
