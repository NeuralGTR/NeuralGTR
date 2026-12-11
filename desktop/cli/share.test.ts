import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";

import { shareCommand, type AccountService } from "./share";
import { plainText } from "./tui";

const tool = { id: "t1", kind: "tool", callId: "c1", name: "read_file", args: { path: "/work/app/src/a.ts" }, status: "done", output: "API_KEY=sk-abcdefghijklmnop1234" } as AgentItem;
const session: CodeSession = { id: "abcd1234", projectId: "local:/work/app", title: "Fix a.ts", createdAt: 0, updatedAt: 0, items: [{ id: "u1", kind: "user", text: "look at /work/app/src/a.ts" } as AgentItem, tool], todos: [], mode: "ask" };

/** The account service as ngtr calls it: each request recorded, answered by `answer` with a real Response. */
function service(answer: (method: string, path: string) => [number, unknown]) {
  const calls: { method: string; path: string; body: string | null }[] = [];
  const s: AccountService = {
    origin: "https://service.test",
    call: async (path, init) => {
      const method = init?.method ?? "GET";
      calls.push({ method, path, body: typeof init?.body === "string" ? init.body : null });
      const [status, body] = answer(method, path);
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    },
  };
  return { s, calls };
}

const text = (lines: Awaited<ReturnType<typeof shareCommand>>) => lines.map(plainText).join("\n");

describe("/share in ngtr", () => {
  it("publishes the stripped session and shows its link", async () => {
    const { s, calls } = service(() => [200, { link: "tok123" }]);
    const out = text(await shareCommand(s, session, ""));
    expect(out).toContain("https://service.test/share/tok123");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/shared-sessions"]);
    const body = calls[0].body ?? "";
    expect(JSON.parse(body)).toMatchObject({ source: "abcd1234" });
    // What leaves the computer is the app's stripped copy: no folder, no file contents, no secret.
    expect(body).not.toContain("/work/app");
    expect(body).not.toContain("sk-abcdefghijklmnop1234");
  });

  it("ends the link with /share off, and says when there was none", async () => {
    const { s, calls } = service((method) => (method === "GET" ? [200, { items: [{ id: "sh1" }] }] : [200, {}]));
    expect(text(await shareCommand(s, session, "off"))).toContain("no longer works");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/shared-sessions?source=abcd1234", "DELETE /api/shared-sessions/sh1"]);
    const none = service(() => [200, { items: [] }]);
    expect(text(await shareCommand(none.s, session, "off"))).toContain("has no link");
    expect(none.calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it.each<[string, boolean, CodeSession, string]>([
    ["signed out", false, session, ""],
    ["an empty session", true, { ...session, items: [] }, ""],
    ["unknown words", true, session, "everyone"],
  ])("sends nothing for %s", async (_, has, s, args) => {
    const { s: svc, calls } = service(() => [200, { link: "x" }]);
    const lines = await shareCommand(has ? svc : null, s, args);
    expect(lines[0][0].style).toBe("error");
    expect(calls).toEqual([]);
  });

  it("shows the service's own error in plain words", async () => {
    const { s } = service(() => [403, { error: "Sharing is off for this account." }]);
    expect(text(await shareCommand(s, session, "--diffs"))).toBe("Sharing is off for this account.");
  });
});
