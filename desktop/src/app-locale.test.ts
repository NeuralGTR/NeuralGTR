import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  userData: "",
  handlers: new Map<string, (e: unknown, arg?: unknown) => unknown>(),
}));

vi.mock("./app-host/system", () => ({
  app: { getPath: () => ipc.userData, getPreferredSystemLanguages: () => ["en-US"] },
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, arg?: unknown) => unknown) => ipc.handlers.set(channel, fn),
  },
}));

const { appLocale, chosenLanguage, followLanguage, onAppLocale } = await import("./app-locale");

ipc.userData = mkdtempSync(path.join(tmpdir(), "ngtr-language-"));
afterAll(() => rmSync(ipc.userData, { recursive: true, force: true }));

const APP = "neuralgtr://app/app";
const from = (url: string) => ({ senderFrame: { url } });
const set = (arg: unknown, url = APP) => ipc.handlers.get("language:set")!(from(url), arg);

describe("the desktop app's Language setting", () => {
  it("is kept by the host, and refused to any page but the app's own", async () => {
    const changed = vi.fn();
    const heard: string[] = [];
    onAppLocale(() => heard.push(appLocale()));
    await followLanguage(changed);
    expect(chosenLanguage()).toBeNull();

    await expect(set({ language: "fr" })).resolves.toEqual({ ok: true, value: { language: "fr" } });
    expect(chosenLanguage()).toBe("fr");
    expect(appLocale()).toBe("fr");
    expect(changed).toHaveBeenCalledOnce();
    expect(JSON.parse(readFileSync(path.join(ipc.userData, "language.json"), "utf8"))).toEqual({ language: "fr" });

    for (const bad of [{ language: "xx" }, { language: 3 }, null, "fr"]) {
      await expect(set(bad)).resolves.toEqual({ ok: false, error: "Invalid setting." });
    }
    await expect(set({ language: "de" }, "https://example.com/")).rejects.toThrow("Not allowed.");
    expect(chosenLanguage()).toBe("fr");

    await expect(set({ language: "auto" })).resolves.toEqual({ ok: true, value: { language: "auto" } });
    expect(chosenLanguage()).toBeNull();
    expect(appLocale()).toBe("en");
    // The agent host, which runs in a process of its own, is told each time.
    expect(heard).toEqual(["fr", "en"]);
  });
});
