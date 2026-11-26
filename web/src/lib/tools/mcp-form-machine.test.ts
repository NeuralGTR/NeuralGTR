import { describe, expect, it } from "vitest";

import { contentOf, readFormMessage, transition, type FormEvent, type FormState, type McpForm } from "./mcp-form-machine";

const form = (id: string): McpForm => ({
  id,
  server: "tracker",
  message: "Which project?",
  fields: [
    { name: "project", type: "string", title: "Project", description: "", required: true, options: ["web", "api"], labels: ["Web", "API"] },
    { name: "count", type: "integer", title: "Count", description: "", required: false, default: 3 },
    { name: "notify", type: "boolean", title: "Notify", description: "", required: false },
  ],
});
const run = (events: FormEvent[], s: FormState = { status: "idle" }) => events.reduce(transition, s);

describe("MCP input forms", () => {
  it("shows one form at a time, with its defaults, and the next after it is answered", () => {
    const s = run([
      { type: "received", form: form("a") },
      { type: "received", form: form("b") },
      { type: "edit", name: "project", value: "api" },
    ]);
    expect(s).toMatchObject({ status: "open", form: { id: "a" }, values: { project: "api", count: "3", notify: false } });
    const sending = transition(s, { type: "send", action: "accept" });
    expect(sending.status).toBe("sending");
    if (sending.status === "sending") expect(contentOf(sending.form, sending.values)).toEqual({ project: "api", count: 3, notify: false });
    expect(transition(sending, { type: "sent", id: "a" })).toMatchObject({ status: "open", form: { id: "b" } });
  });

  it("keeps what was typed when the answer is refused, and ignores stale results", () => {
    const s = run([{ type: "received", form: form("a") }, { type: "edit", name: "count", value: "x" }, { type: "send", action: "accept" }]);
    expect(transition(s, { type: "sent", id: "other" })).toBe(s);
    expect(transition(s, { type: "failed", id: "a", error: "Count must be a whole number." })).toMatchObject({ status: "open", values: { count: "x" }, error: "Count must be a whole number." });
  });

  it("drops a form the main process closed, shown or queued", () => {
    const s = run([{ type: "received", form: form("a") }, { type: "received", form: form("b") }]);
    expect(transition(s, { type: "closed", id: "b" })).toMatchObject({ status: "open", form: { id: "a" }, queue: [] });
    expect(transition(s, { type: "closed", id: "a" })).toMatchObject({ status: "open", form: { id: "b" } });
    expect(run([{ type: "closed", id: "a" }], run([{ type: "received", form: form("a") }]))).toEqual({ status: "idle" });
  });

  it("reads only the main process's two messages", () => {
    expect(readFormMessage({ id: "a", closed: true })).toEqual({ type: "closed", id: "a" });
    expect(readFormMessage({ id: "a", server: "s", message: "m", fields: [] })).toMatchObject({ type: "received" });
    expect(readFormMessage({ id: 1 })).toBeNull();
    expect(readFormMessage({ id: "a", server: "s" })).toBeNull();
  });
});
