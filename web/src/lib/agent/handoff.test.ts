import { describe, expect, it } from "vitest";

import type { Attachment, ChatMessage } from "@/types/chat";

import { CONTEXT_BUDGET, MAX_FILES, MESSAGE_CHARS, contextMessages, defaultGoal, handoffMessage, handoffResult, matchProject, normalizeHandoffCode, onHandoffRequest, requestHandoff, type HandoffRequest } from "./handoff";

let n = 0;
const msg = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `m${++n}`, role, content, ...extra });
const file = (name: string): Attachment => ({ id: name, name, size: 10, kind: "text", text: "data", truncated: false });

describe("the hand-off's first message", () => {
  const chat = {
    title: "Landing page",
    messages: [
      msg("user", "Build me a landing page for my bakery", { attachments: [file("menu.txt")] }),
      msg("assistant", "Here is a plan: hero, menu, map."),
      msg("user", "", { codeRun: { code: "web_search", output: "results", ok: true, tool: "web_search" } }),
      msg("assistant", ""),
      msg("user", "Use plain HTML and put it in site/"),
    ],
  };

  it("starts with the goal, then the chat's messages oldest first, without tool runs or empty replies, and takes their files", () => {
    const { text, attachments } = handoffMessage("Make the landing page in site/", chat, true);
    expect(text).toBe(
      [
        "Make the landing page in site/",
        'Context from the chat "Landing page":',
        "User [attached: menu.txt]: Build me a landing page for my bakery",
        "Assistant: Here is a plan: hero, menu, map.",
        "User: Use plain HTML and put it in site/",
      ].join("\n\n"),
    );
    expect(attachments.map((a) => a.name)).toEqual(["menu.txt"]);
  });

  it("is only the goal when the chat's messages are left out", () => {
    expect(handoffMessage("  Do it  ", chat, false)).toEqual({ text: "Do it", attachments: [] });
  });

  it("keeps the newest messages within the budget, cuts long ones, and says how many were left out", () => {
    const long = { title: "Long", messages: Array.from({ length: 30 }, (_, i) => msg(i % 2 ? "assistant" : "user", `${i} ${"x".repeat(MESSAGE_CHARS + 500)}`)) };
    const { kept, left } = contextMessages(long);
    expect(kept.at(-1)).toBe(long.messages.at(-1));
    expect(left + kept.length).toBe(30);
    const { text } = handoffMessage("Goal", long, true);
    expect(text).toContain(`(its latest messages; ${left} earlier left out)`);
    expect(text.length).toBeLessThan(CONTEXT_BUDGET + 1000);
    expect(text).toContain("x…");
  });

  it("takes at most MAX_FILES files, the newest, each once", () => {
    const many = { title: "Files", messages: Array.from({ length: 12 }, (_, i) => msg("user", `file ${i}`, { attachments: [file(`f${i}`), file("shared")] })) };
    const { attachments } = handoffMessage("Goal", many, true);
    expect(attachments).toHaveLength(MAX_FILES);
    expect(attachments.filter((a) => a.name === "shared")).toHaveLength(1);
    expect(attachments.at(-1)?.name).toBe("shared");
    expect(attachments.some((a) => a.name === "f11")).toBe(true);
    expect(attachments.some((a) => a.name === "f0")).toBe(false);
  });

  it("starts the menu's goal from the latest thing the user asked", () => {
    expect(defaultGoal(chat)).toBe("Use plain HTML and put it in site/");
    expect(defaultGoal({ title: "", messages: [] })).toBe("");
  });
});

describe("picking the project the model named", () => {
  const projects = [
    { id: "1", name: "site" },
    { id: "2", name: "website-old" },
    { id: "3", name: "api" },
  ];
  it("prefers an exact name, then the only one that contains it, and gives up when it isn't clear", () => {
    expect(matchProject(projects, "Site")?.id).toBe("1");
    expect(matchProject(projects, "ap")?.id).toBe("3");
    expect(matchProject(projects, "web")?.id).toBe("2");
    expect(matchProject(projects, "e")).toBeNull();
    expect(matchProject(projects, undefined)).toBeNull();
  });
});

describe("the request channel", () => {
  const req = (id: string): HandoffRequest => ({ id, goal: "g", chat: { title: "t", messages: [] }, via: "tool" });

  it("says Code is unavailable when no dialog is mounted (a browser)", async () => {
    expect(await requestHandoff(req("a"))).toEqual({ status: "unavailable" });
    expect(handoffResult({ status: "unavailable" }).ok).toBe(false);
  });

  it("resolves with the dialog's answer, and a stopped reply closes the dialog", async () => {
    const closed: string[] = [];
    const off = onHandoffRequest((r, done) => {
      if (r.id === "start") done({ status: "started", project: "site" });
      return () => closed.push(r.id);
    });
    expect(await requestHandoff(req("start"))).toEqual({ status: "started", project: "site" });
    const stop = new AbortController();
    const waiting = requestHandoff(req("stopped"), stop.signal);
    stop.abort();
    expect(await waiting).toEqual({ status: "cancelled" });
    expect(closed).toEqual(["stopped"]);
    off();
    expect(handoffResult({ status: "started", project: "site" }).output).toContain('in the project "site"');
  });
});

describe("hand-off codes as typed", () => {
  it.each([
    ["abcde-fghjk", "ABCDE-FGHJK"],
    ["ABCDEFGHJK", "ABCDE-FGHJK"],
    [" abcde fghjk ", "ABCDE-FGHJK"],
    ["0O1IL-23456", "00111-23456"],
    ["ABCDE-FGHJ", null],
    ["ABCDE-FGHJU", null],
    ["../../x", null],
  ])("%s → %s", (raw, code) => expect(normalizeHandoffCode(raw)).toBe(code));
});
