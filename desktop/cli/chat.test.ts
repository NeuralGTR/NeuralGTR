import { mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { chatBody, chatSystem, lastChat, saveChat, type SavedChat } from "./chat";

describe("ngtr chat", () => {
  it("asks with the app's chat prompt for a terminal, and searches on the server as the setting says", () => {
    const system = chatSystem("qwen4-35b-a3b", new Date("2026-12-07T12:00:00Z"));
    expect(system).toContain("qwen4-35b-a3b");
    // NeuralGTR's products, told from ngtr.
    expect(system).toMatch(/ngtr .*\(You are here\.\)/);
    expect(system).toContain("2026-12-07");
    expect(system).toContain("terminal");

    const turns = [
      { role: "user" as const, content: "What changed?", attachments: [{ id: "a", name: "notes.md", size: 5, kind: "text" as const, text: "hello", truncated: false }] },
      { role: "assistant" as const, content: "Nothing." },
    ];
    const body = chatBody("m", "SYS", turns, "auto", true);
    expect(body).toMatchObject({ model: "m", web_search: "auto", read_links: true });
    const messages = body.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant"]);
    // The attached file goes with the message it came with.
    expect(messages[1].content).toContain("hello");
    expect(chatBody("m", "SYS", turns, "off", true).web_search).toBe(false);
  });

  it("keeps chats privately, without attachments' contents, and finds the newest to go on with", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-chat-"));
    expect(lastChat(dir)).toBeNull();
    const chat = (id: string, updatedAt: number): SavedChat => ({
      id,
      title: id,
      model: "m",
      createdAt: 1,
      updatedAt,
      turns: [{ role: "user", content: "q", attachments: [{ id: "a", name: "secret.txt", size: 6, kind: "text", text: "secret", truncated: false }] }],
    });
    saveChat(dir, chat("old", 1));
    saveChat(dir, chat("new", 2));
    expect(lastChat(dir)?.id).toBe("new");
    const file = path.join(dir, "chats", "new.json");
    expect(readFileSync(file, "utf8")).not.toContain("secret\"");
    expect(lastChat(dir)?.turns[0].attachments?.[0].name).toBe("secret.txt");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
