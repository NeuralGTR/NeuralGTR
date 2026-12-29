import { afterEach, describe, expect, it, vi } from "vitest";

import { asConversations } from "./chats";
import type { Chat } from "./panel-machine";
import { cleanPreferences, DEFAULT_PREFERENCES, loadPreferences, PREFERENCES_KEY, savePreferences, sendsMessage, useLanguage } from "./preferences";
import { parseBackup } from "@/lib/chat/chat-export";
import { translator } from "@/lib/i18n/core";

/** chrome.storage.local that answers a tick later, as Chrome's does. */
function chromeStorage(held: Record<string, unknown> = {}) {
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: held[key] }),
        set: async (v: Record<string, unknown>) => void Object.assign(held, v),
      },
    },
  });
  return held;
}

afterEach(() => vi.unstubAllGlobals());

describe("the extension's preferences", () => {
  it.each([undefined, null, "x", 3, {}])("gives the defaults for %j", (raw) => {
    expect(cleanPreferences(raw)).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps what is valid, holds numbers to their limits and drops the rest", () => {
    expect(cleanPreferences({ language: "pt-BR", sendKey: "mod-enter", systemPrompt: "Be brief.", temperature: 9, maxTokens: 0.2, useTab: false, other: 1 })).toEqual({
      language: "pt-BR",
      sendKey: "mod-enter",
      systemPrompt: "Be brief.",
      temperature: 1.5,
      maxTokens: 1,
      useTab: false,
    });
    expect(cleanPreferences({ language: "xx", sendKey: "tab", temperature: Number.NaN, maxTokens: "9", useTab: "no" })).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps both of two changes saved at once", async () => {
    const held = chromeStorage();
    await Promise.all([savePreferences({ language: "es" }), savePreferences({ temperature: 0.2 })]);
    expect(held[PREFERENCES_KEY]).toMatchObject({ language: "es", temperature: 0.2 });
    expect(await loadPreferences()).toMatchObject({ language: "es", temperature: 0.2 });
  });
});

describe("the key that sends", () => {
  const press = (o: Partial<Parameters<typeof sendsMessage>[0]> = {}) => ({ key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, isComposing: false, ...o });
  it.each([
    ["enter", press(), true],
    ["enter", press({ shiftKey: true }), false],
    ["enter", press({ isComposing: true }), false],
    ["mod-enter", press(), false],
    ["mod-enter", press({ metaKey: true }), true],
    ["mod-enter", press({ ctrlKey: true }), true],
  ] as const)("%s: %j sends %s", (sendKey, e, sends) => {
    expect(sendsMessage(e, sendKey)).toBe(sends);
  });
});

describe("the language", () => {
  afterEach(() => useLanguage("en"));

  it("follows the choice, and the browser on auto", async () => {
    const say = translator("extension");
    vi.stubGlobal("navigator", { languages: ["fr-CA", "en"] });
    await useLanguage("es");
    expect(say("panel.send")).toBe("Enviar");
    await useLanguage("auto");
    expect(say("panel.send")).toBe("Envoyer");
  });
});

describe("exported chats", () => {
  it("are a backup the app imports, without tool steps", () => {
    const chat: Chat = {
      id: "c1",
      title: "Orders",
      model: "m",
      updated: 5,
      messages: [],
      items: [
        { kind: "user", text: "Check my order" },
        { kind: "step", step: { id: "s", name: "user_browser_read", args: {}, label: "Read", status: "done" } },
        { kind: "reply", text: "It shipped.", reasoning: "" },
      ],
    };
    const [back] = parseBackup(JSON.stringify(asConversations([chat])));
    expect(back).toMatchObject({ id: "c1", title: "Orders", updatedAt: 5 });
    expect(back.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "Check my order"],
      ["assistant", "It shipped."],
    ]);
  });
});
