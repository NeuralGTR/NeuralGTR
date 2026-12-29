import { describe, expect, it } from "vitest";

import type { AgentItem } from "./loop";
import type { CodeSession } from "./protocol";
import { exportSession, importSession, redactSecrets, SESSION_FORMAT, SessionFileError } from "./session-export";

const ROOT = "/Users/ana/dev/shop";

const session = (items: AgentItem[]): CodeSession => ({
  id: "s1",
  projectId: "p1",
  title: "Fix login in /Users/ana/dev/shop",
  createdAt: 1,
  updatedAt: 2,
  items,
  todos: [{ content: "check /Users/ana/dev/shop/a.ts", status: "pending" }],
  mode: "auto-edit",
  model: "m#deep",
  workProjectId: "wt1",
  lead: "s0",
  automation: "a1",
  pluginContext: "ctx",
  claim: { ctx: {} as never, attempts: 1 },
});

const items: AgentItem[] = [
  {
    kind: "user",
    id: "u1",
    text: "my key is sk-abcdefghijklmnopqrstuv, look at /Users/ana/notes.txt",
    at: 1,
    attachments: [{ id: "f", name: "env.txt", size: 9, kind: "text", text: "API_KEY=abc123456", truncated: false }],
  },
  { kind: "checkpoint", id: "c1", snapshot: "snap", at: 1, label: "before" },
  { kind: "assistant", id: "a1", text: "Writing it.", at: 2, calls: [{ id: "t1", name: "write_file", arguments: JSON.stringify({ path: `${ROOT}/src/a.ts`, content: "const password = 'hunter22';" }) }] },
  {
    kind: "tool",
    id: "x1",
    callId: "t1",
    name: "write_file",
    args: { path: `${ROOT}/src/a.ts`, content: "const password = 'hunter22';" },
    status: "done",
    output: "Wrote src/a.ts",
    edit: { path: "src/a.ts", before: "", after: "const password = 'hunter22';" },
  },
  {
    kind: "tool",
    id: "x2",
    callId: "t2",
    name: "task",
    args: { prompt: "read it" },
    status: "running",
    output: "",
    sub: [{ kind: "tool", id: "y", callId: "t3", name: "read_file", args: { path: "a.ts" }, status: "done", output: "file text" }],
  },
];

describe("exportSession", () => {
  it("keeps the conversation but never this computer's state or checkpoints", () => {
    const f = exportSession(session(items), { strip: false, roots: [ROOT], now: 5 });
    expect(f.format).toBe(SESSION_FORMAT);
    expect(f.session).not.toHaveProperty("claim");
    expect(f.session).not.toHaveProperty("workProjectId");
    expect(f.session).not.toHaveProperty("lead");
    expect(f.session).not.toHaveProperty("automation");
    expect(f.session).not.toHaveProperty("pluginContext");
    expect(f.session.items.map((i) => i.kind)).toEqual(["user", "assistant", "tool", "tool"]);
    expect(JSON.stringify(f)).toContain("hunter22");
  });

  it("strip removes secrets, file contents and paths everywhere", () => {
    const text = JSON.stringify(exportSession(session(items), { strip: true, roots: [ROOT], now: 5 }));
    for (const gone of ["sk-abcdefghij", "hunter22", "abc123456", "file text", "/Users/ana", "Wrote src"]) expect(text).not.toContain(gone);
    expect(text).toContain("<project>/src/a.ts");
    expect(text).toContain("~/notes.txt");
    expect(text).toContain("env.txt");
  });

  it("strip replaces a worktree session's folders, the worktree's inside the project's whole", () => {
    const main = "/srv/shop";
    const wt = "/srv/shop/.neuralgtr/worktrees/fix-login";
    const s = { ...session([{ kind: "user", id: "u1", at: 1, text: `edit ${wt}/src/a.ts, not ${main}/src/a.ts` }]), title: "t", todos: [] };
    const out = exportSession(s, { strip: true, roots: [main, wt], now: 5 }).session.items[0];
    expect(out.kind === "user" && out.text).toBe("edit <project>/src/a.ts, not <project>/src/a.ts");
  });
});

describe("redactSecrets", () => {
  it("redacts common key shapes and keeps the name", () => {
    expect(redactSecrets("export OPENAI_API_KEY=abcd1234efgh")).toBe("export OPENAI_API_KEY=[secret]");
    expect(redactSecrets("Authorization: Bearer abcdefghijklmnopqrstu")).toBe("Authorization: Bearer [secret]");
    expect(redactSecrets("ghp_" + "a".repeat(36))).toBe("[secret]");
    expect(redactSecrets("https://bob:pa55word@git.example.com/x")).toBe("https://bob:[secret]@git.example.com/x");
    expect(redactSecrets("-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----")).toBe("[secret]");
    expect(redactSecrets("nothing here")).toBe("nothing here");
  });
});

describe("importSession", () => {
  it("round-trips into a new session in this project, with running steps stopped", () => {
    const file = JSON.stringify(exportSession(session(items), { strip: false, roots: [ROOT], now: 5 }));
    const s = importSession(file, "p9", 10);
    expect(s.id).not.toBe("s1");
    expect(s.projectId).toBe("p9");
    expect(s.updatedAt).toBe(10);
    expect(s.mode).toBe("auto-edit");
    expect(s.model).toBe("m#deep");
    expect(s.claim).toBeUndefined();
    expect(s.lead).toBeUndefined();
    const task = s.items.find((i) => i.kind === "tool" && i.name === "task");
    expect(task && task.kind === "tool" && task.status).toBe("stopped");
  });

  it("refuses files that aren't sessions", () => {
    expect(() => importSession("not json", "p", 1)).toThrow(SessionFileError);
    expect(() => importSession(JSON.stringify({ format: "other" }), "p", 1)).toThrow("isn't a NeuralGTR Code session");
    const bad = { format: SESSION_FORMAT, session: { items: [{ kind: "tool", id: "x" }] } };
    expect(() => importSession(JSON.stringify(bad), "p", 1)).toThrow("damaged");
  });
});
