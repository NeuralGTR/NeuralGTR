import { afterEach, describe, expect, it, vi } from "vitest";

import { needsApproval, toolsFor } from "@/lib/agent/tools";
import { agentSystemPrompt } from "@/lib/agent/prompt";
import { chatToolSet, chatToolSpecs, chatToolsPrompt, describeToolCall, offeredTool } from "@/lib/tools/chat-tools";
import { repairToolCall } from "@/lib/tools/repair";

import { isComputerTool } from "./computer";
import { SCREEN_PROMPT, SCREEN_TOOLS } from "./screen";

const names = (tools: readonly unknown[]) => (tools as { function: { name: string } }[]).map((t) => t.function.name);
const SCREEN = ["screen_screenshot", "screen_click", "screen_scroll", "screen_type", "screen_key", "app_list", "app_screenshot", "app_click", "app_scroll", "app_type", "app_key"];

/** A fresh copy of the module, so its cached answer from the desktop app starts unknown. */
async function screenModule() {
  vi.resetModules();
  return import("./screen");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("screen control tools", () => {
  it("are offered to Code only with computer access and screen control both on; plan mode only looks", () => {
    expect(names(toolsFor("ask", { screen: true }))).not.toContain("screen_click");
    expect(names(toolsFor("ask", { computer: true }))).not.toContain("screen_screenshot");
    expect(names(toolsFor("ask", { computer: true, screen: true }))).toEqual(expect.arrayContaining(SCREEN));
    const plan = names(toolsFor("plan", { computer: true, screen: true }));
    expect(plan).toContain("screen_screenshot");
    expect(plan.filter((n) => SCREEN.includes(n)).sort()).toEqual(["app_list", "app_screenshot", "screen_screenshot"]);
  });

  it("replace take_screenshot, so the model can't pick the screenshot that asks every time", () => {
    expect(names(toolsFor("ask", { computer: true }))).toContain("take_screenshot");
    for (const mode of ["ask", "plan"] as const) expect(names(toolsFor(mode, { computer: true, screen: true }))).not.toContain("take_screenshot");
    const set = { ...chatToolSet({ computer: true, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: true }), screen: true };
    expect(names(chatToolSpecs(set))).not.toContain("take_screenshot");
    expect(chatToolsPrompt(set)).not.toContain("take_screenshot");
    expect(offeredTool("take_screenshot", set)).toBe(false);
    expect(names(chatToolSpecs({ ...set, screen: false }))).toContain("take_screenshot");
    expect(chatToolsPrompt({ ...set, screen: false })).toContain("take_screenshot");
    expect(offeredTool("take_screenshot", { ...set, screen: false })).toBe(true);
  });

  it("leave every question to the desktop app's dialogs, in every mode", () => {
    for (const mode of ["ask", "auto-edit", "full-auto"] as const) expect(needsApproval("screen_click", { x: 1, y: 2 }, mode, { allowed: true })).toBe(false);
    expect(needsApproval("app_type", { app: "Notes", text: "hi" }, "ask", { allowed: true })).toBe(false);
    expect(isComputerTool("screen_type")).toBe(true);
    expect(isComputerTool("app_click")).toBe(true);
  });

  it("say in every whole-screen tool's own description that it is the last resort, so a model that skims the prompt still knows", () => {
    for (const t of SCREEN_TOOLS) {
      const d = t.function.description;
      if (t.function.name.startsWith("screen_")) expect(d, t.function.name).toMatch(/^Last resort: takes over the user's whole screen/);
      else expect(d, t.function.name).not.toContain("Last resort");
    }
    expect(SCREEN_PROMPT).toContain("last resort, never a shortcut");
  });

  it("tell the Code agent about the screen only when offered", () => {
    const base = { projectName: "p", root: "/r", platform: "darwin", sandbox: false, network: true, mode: "ask" as const, instructions: null, computer: true };
    expect(agentSystemPrompt({ ...base, screen: true })).toContain("screen_screenshot");
    expect(agentSystemPrompt({ ...base, screen: true })).toContain("Always work in the background with the app_* tools");
    expect(agentSystemPrompt(base)).not.toContain("screen_screenshot");
  });

  it("are offered in a chat only once the desktop app says screen control is on", async () => {
    const call = vi.fn(async (channel: string) => (channel === "screen:status" ? { ok: true, value: { enabled: true } } : { ok: false, error: "no" }));
    vi.stubGlobal("window", { neuralgtrDesktop: { call, on: () => () => {} } });
    const screen = await screenModule();
    const { chatToolSet: set } = await import("@/lib/tools/chat-tools");
    const base = { computer: true, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: true };
    expect(set(base).screen).toBe(false);
    expect(await screen.screenControlOn()).toBe(true);
    expect(await screen.screenControlOn()).toBe(true);
    expect(call).toHaveBeenCalledTimes(1);
    expect(set(base).screen).toBe(true);
    expect(set({ ...base, computer: false }).screen).toBe(false);
    expect(set({ ...base, seesScreen: false }).screen).toBe(false);
  });

  it("follow Settings: turning screen control off or on there applies to the next chat without asking again", async () => {
    let saved = { ask: false, access: "allowed" };
    const call = vi.fn(async (channel: string, arg: unknown) => {
      if (channel === "screen:status") return { ok: true, value: { enabled: true, installed: true } };
      if (channel === "screen:set-settings") return { ok: true, value: (saved = arg as typeof saved) };
      return { ok: false, error: "no" };
    });
    vi.stubGlobal("window", { neuralgtrDesktop: { call, on: () => () => {} } });
    const screen = await screenModule();
    expect(await screen.readScreenStatus()).toEqual({ enabled: true, installed: true });
    await screen.saveScreenSettings({ ask: false, access: "denied" });
    expect(saved.access).toBe("denied");
    expect(await screen.screenControlOn()).toBe(false);
    await screen.saveScreenSettings({ ask: false, access: "allowed" });
    expect(await screen.screenControlOn()).toBe(true);
    expect(call.mock.calls.filter(([c]) => c === "screen:status")).toHaveLength(1);
  });

  it("stay off when the desktop app says off, errors, or isn't there (the web app, ngtr)", async () => {
    for (const bridge of [
      { call: async () => ({ ok: true, value: { enabled: false } }) },
      { call: async () => ({ ok: false, error: "Not allowed" }) },
      { call: async () => { throw new Error("gone"); } },
      undefined,
    ]) {
      vi.stubGlobal("window", bridge ? { neuralgtrDesktop: { ...bridge, on: () => () => {} } } : {});
      const screen = await screenModule();
      expect(await screen.screenControlOn()).toBe(false);
      expect(screen.screenControlKnown()).toBe(false);
    }
  });

  it("are checked, described and prompted through the chat tool set", () => {
    const set = { ...chatToolSet({ computer: true, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: true }), screen: true };
    expect(names(chatToolSpecs(set))).toEqual(expect.arrayContaining(SCREEN));
    expect(chatToolsPrompt(set)).toContain("Screen control is on");
    expect(offeredTool("screen_click", set)).toBe(true);
    expect(offeredTool("screen_click", { ...set, screen: false })).toBe(false);
    expect(offeredTool("run_terminal", { ...set, screen: false })).toBe(true);
    expect(describeToolCall("screen_click", { x: 10, y: 20, clicks: 2 })).toBe("Double-clicked at (10, 20)");
    expect(describeToolCall("screen_key", { keys: "cmd+s" }, true)).toBe("Pressing cmd+s");
    expect(describeToolCall("screen_type", { text: "hello\nworld" })).toBe("Typed: hello world");
  });

  it("have schemas a model's slips are repaired against", () => {
    const set = { ...chatToolSet({ computer: true, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: true }), screen: true };
    const r = repairToolCall({ name: "screen_click", arguments: '{"x":"120","y":"45","clicks":"2"}' }, chatToolSpecs(set) as never);
    expect(r).toMatchObject({ ok: true, args: { x: 120, y: 45, clicks: 2 } });
  });
});

describe("messages that plainly ask for the screen", () => {
  // A text-only model often answers these with "I can't", so the chat switches to a model that sees first; anything
  // less sure is left to the model.
  it.each([
    ["control my desktop and open youtube and open mrbeast", true],
    ["Take a screenshot and tell me what's on it", true],
    ["can you use my computer to open Notes", true],
    ["what's on my screen right now?", true],
    ["look at the screen and click Save", true],
    ["take a screen shot", true],
    ["open youtube and play mrbeast", false],
    ["how do I take control of my finances", false],
    ["my screen is cracked, what should I do", false],
    ["write a screenplay about a desktop computer", false],
  ])("%s → %s", async (text, sure) => {
    const { asksForScreen } = await screenModule();
    expect(asksForScreen(text)).toBe(sure);
  });
});
