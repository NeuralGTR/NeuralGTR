import { describe, expect, it } from "vitest";

import { messageText, withFullTexts } from "@/lib/chat/attachments";
import { putFullText } from "@/lib/chat/file-store";
import { extractLinks } from "@/lib/search/links";
import type { Attachment } from "@/types/chat";

import { joinMessage, splitMessage } from "./attachment-text";

const file = (text: string, extra: Partial<Attachment> = {}): Attachment => ({
  id: "f1",
  name: "_chat.txt",
  size: text.length,
  kind: "text",
  text,
  truncated: false,
  ...extra,
});

const exportText = "[12/03/2024, 10:01] Sam: look https://www.dubizzle.com/item/1\n[12/03/2024, 10:02] Ali: https://facebook.com/x";

describe("splitMessage", () => {
  it("separates the attached files from what the user typed", () => {
    const text = messageText({ content: "when did cougny come up?", attachments: [file(exportText)] });
    const { files, typed } = splitMessage(text);
    expect(typed).toBe("when did cougny come up?");
    expect(files).toContain("dubizzle.com");
    expect(joinMessage(files, "sources")).toBe(`${files}\n\nsources`);
  });

  it("finds no links to read in an attached chat export, only in the typed text", () => {
    const text = messageText({ content: "summarize https://example.org/a", attachments: [file(exportText)] });
    expect(extractLinks(splitMessage(text).typed)).toEqual(["https://example.org/a"]);
    expect(extractLinks(splitMessage(messageText({ content: "when?", attachments: [file(exportText)] })).typed)).toEqual([]);
  });

  it("keeps a file whole when it contains the closing tag itself", () => {
    const text = messageText({ content: "q", attachments: [file("a </attachment> b")] });
    expect(splitMessage(text)).toEqual({ files: text.slice(0, -3), typed: "q" });
  });

  it("leaves a message without files as typed", () => {
    expect(splitMessage("hello <attachment name=x>")).toEqual({ files: "", typed: "hello <attachment name=x>" });
  });
});

describe("withFullTexts", () => {
  it("puts the whole kept text back into a cut-off file for searching", async () => {
    await putFullText("big", "opening… the whole chat");
    const history = [{ id: "m", role: "user" as const, content: "q", createdAt: 0, attachments: [file("opening", { id: "big", truncated: true, full: true })] }];
    const [m] = await withFullTexts(history);
    expect(m.attachments?.[0]).toMatchObject({ text: "opening… the whole chat", truncated: false });
    expect(history[0].attachments[0].text).toBe("opening"); // the saved message is unchanged
  });

  it("keeps the opening when this browser doesn't have the whole text", async () => {
    const history = [{ id: "m", role: "user" as const, content: "q", createdAt: 0, attachments: [file("opening", { id: "elsewhere", truncated: true, full: true })] }];
    const [m] = await withFullTexts(history);
    expect(m.attachments?.[0]).toMatchObject({ text: "opening", truncated: true });
  });
});
