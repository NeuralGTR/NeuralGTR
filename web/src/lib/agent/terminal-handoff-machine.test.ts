import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import type { HandoffRequest } from "./handoff";
import { canMake, payloadOf, terminalHandoffBusy, terminalHandoffError, transition, type TerminalHandoffState } from "./terminal-handoff-machine";

const msg = (role: "user" | "assistant", content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: content, role, content, ...extra }) as ChatMessage;
const req = (over: Partial<HandoffRequest> = {}): HandoffRequest => ({
  id: "r1",
  goal: "",
  via: "menu",
  chat: { title: "Site", messages: [msg("user", "How do I add dark mode?", { attachments: [{ id: "v", name: "demo.mp4", size: 1, kind: "video", text: "", truncated: false }, { id: "t", name: "a.css", size: 1, kind: "text", text: "body{}", truncated: false }] }), msg("assistant", "Use a class on html.")] },
  ...over,
});
const run = (events: Parameters<typeof transition>[1][], s: TerminalHandoffState = { status: "idle" }) => events.reduce(transition, s);

describe("continue in ngtr", () => {
  it("opens with the latest question as the goal, makes once, and shows the command", () => {
    const open = run([{ type: "open", req: req() }]);
    expect(open).toMatchObject({ status: "open", goal: "How do I add dark mode?", include: true });
    const making = transition(open, { type: "make", attempt: 1 });
    expect(terminalHandoffBusy(making)).toBe(true);
    expect(transition(making, { type: "make", attempt: 2 })).toBe(making);
    expect(transition(making, { type: "made", attempt: 1, code: "ABCDE-FGHJK", expiresAt: 9 })).toEqual({ status: "ready", req: req(), command: "ngtr --from-chat ABCDE-FGHJK", expiresAt: 9 });
  });

  it("an empty goal can't be made", () => {
    const s = run([{ type: "open", req: req() }, { type: "edit", goal: "  " }]);
    expect(canMake(s)).toBe(false);
    expect(transition(s, { type: "make", attempt: 1 })).toBe(s);
  });

  it("a failure goes back to the form with the error and the edits kept; a stale answer is ignored", () => {
    const making = run([{ type: "open", req: req() }, { type: "edit", goal: "Do it" }, { type: "make", attempt: 3 }]);
    expect(transition(making, { type: "made", attempt: 2, code: "X", expiresAt: 1 })).toBe(making);
    const failed = transition(making, { type: "failed", attempt: 3, error: "Sign in first." });
    expect(failed).toMatchObject({ status: "open", goal: "Do it" });
    expect(terminalHandoffError(failed)).toBe("Sign in first.");
    expect(transition(failed, { type: "made", attempt: 3, code: "X", expiresAt: 1 })).toBe(failed);
  });

  it("closing ends it from any phase; a stopped reply closes only its own request", () => {
    const open = run([{ type: "open", req: req() }]);
    expect(transition(open, { type: "close", id: "other" })).toBe(open);
    expect(transition(open, { type: "close", id: "r1" })).toEqual({ status: "idle" });
    expect(run([{ type: "make", attempt: 1 }, { type: "close" }], open)).toEqual({ status: "idle" });
  });

  it("the hand-off leaves videos behind and carries the chat's text files", () => {
    const making = run([{ type: "open", req: req() }, { type: "make", attempt: 1 }]);
    if (making.status !== "making") throw new Error("expected making");
    const p = payloadOf(making);
    expect(p.title).toBe("Site");
    expect(p.attachments.map((a) => a.name)).toEqual(["a.css"]);
    expect(p.text).toContain('Context from the chat "Site"');
    const without = run([{ type: "open", req: req() }, { type: "include", on: false }, { type: "make", attempt: 1 }]);
    if (without.status !== "making") throw new Error("expected making");
    expect(payloadOf(without)).toEqual({ title: "Site", text: "How do I add dark mode?", attachments: [] });
  });
});
