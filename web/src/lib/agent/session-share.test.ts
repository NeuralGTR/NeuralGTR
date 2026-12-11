import { describe, expect, it } from "vitest";

import type { AgentItem } from "./loop";
import type { CodeSession } from "./protocol";
import { cleanSharedSession, SESSION_SHARE_LIMITS, SHARE_FORMAT, shareSession, SharedSessionError } from "./session-share";

const ROOT = "/Users/ana/dev/shop";
const WORKTREE = `${ROOT}/.worktrees/fix`;

const items: AgentItem[] = [
  { kind: "user", id: "u1", text: `token=supersecret99, look at ${ROOT}/src/a.ts`, at: 1, command: `/review ${ROOT}/src` },
  { kind: "checkpoint", id: "c1", snapshot: "snap", at: 1, label: "before" },
  {
    kind: "assistant",
    id: "a1",
    text: "Done.",
    at: 2,
    reasoning: "read /Users/ana/.ssh/id_rsa? no",
    usage: { input: 10, output: 2 },
    cost: 0.1,
    calls: [{ id: "t1", name: "edit_file", arguments: JSON.stringify({ path: "src/a.ts", old_string: "a", new_string: "b" }) }],
  },
  {
    kind: "tool",
    id: "x1",
    callId: "t1",
    name: "edit_file",
    args: { path: "src/a.ts", old_string: "const a = 1;", new_string: "const a = 2;" },
    status: "done",
    output: "Edited src/a.ts.",
    edit: { path: "src/a.ts", before: "line1\nconst a = 1;\nconst key = 'sk-abcdefghijklmnopqrstuv';\n", after: "line1\nconst a = 2;\nconst key = 'sk-abcdefghijklmnopqrstuv';\n" },
  },
  {
    kind: "tool",
    id: "x2",
    callId: "t2",
    name: "write_computer_file",
    args: { path: "/Users/ana/.zshrc", content: "export X=1" },
    status: "done",
    output: "Wrote it.",
    edit: { path: "/Users/ana/.zshrc", before: "", after: "export X=1" },
  },
  { kind: "tool", id: "x3", callId: "t3", name: "run_command", args: { command: `cat ${WORKTREE}/.env` }, status: "done", output: "AWS=AKIAABCDEFGHIJKLMNOP", exitCode: 0, image: "data:image/png;base64,AAA", outputId: "o1" },
  { kind: "tool", id: "x4", callId: "t4", name: "task", args: { prompt: "look" }, status: "running", output: "", subagent: { id: "sub1", agent: "explore", branch: "ngtr/x" }, sub: [{ kind: "tool", id: "y1", callId: "s1", name: "read_file", args: { path: `${ROOT}/b.ts` }, status: "done", output: "secret file text" }] },
];

const session: CodeSession = { id: "s1", projectId: "p1", title: `Fix ${ROOT}/a.ts`, createdAt: 1, updatedAt: 5, items, todos: [], mode: "ask", model: "ext:conn9f3x:gpt-x" };

describe("shareSession: what a link carries", () => {
  const out = shareSession(session, { roots: [ROOT, WORKTREE], diffs: false });
  const text = JSON.stringify(out);

  it("leaves out secrets, home folders, command output, file contents, screenshots and checkpoints", () => {
    for (const leak of ["supersecret99", "/Users/ana", "AKIAABCDEFGHIJKLMNOP", "secret file text", "data:image", "const a = 1;", "export X=1", "snap", "conn9f3x", "sub1", "ngtr/x", "outputId", "usage", "cost"])
      expect(text).not.toContain(leak);
    expect(out.title).toBe("Fix <project>/a.ts");
    expect(out.items.find((i) => i.kind === "user")).toMatchObject({ command: "/review <project>/src" });
    expect(out.items.some((i) => i.kind === "checkpoint")).toBe(false);
    expect(out.model).toBe("gpt-x");
  });

  it("shows a running step as stopped: nothing runs in a link", () => {
    expect(out.items.find((i) => i.id === "x4")).toMatchObject({ status: "stopped" });
  });

  it("keeps which project files an edit changed, and nothing about files outside the project", () => {
    expect(out.changes).toEqual({ x1: [{ path: "src/a.ts", added: 1, removed: 1 }] });
  });

  it("with diffs, the changed lines go too, secrets redacted", () => {
    const d = shareSession(session, { roots: [ROOT], diffs: true });
    expect(d.diffs).toBe(true);
    expect(d.changes.x1[0].diff).toContain("-const a = 1;");
    expect(d.changes.x1[0].diff).toContain("+const a = 2;");
    expect(d.changes.x1[0].diff).not.toContain("sk-abcdefghijklmnopqrstuv");
    expect(d.changes.x2).toBeUndefined();
  });
});

describe("cleanSharedSession: the server's check", () => {
  it("accepts what the app makes and keeps it the same", () => {
    const made = shareSession(session, { roots: [ROOT], diffs: true });
    expect(cleanSharedSession(JSON.parse(JSON.stringify(made)))).toEqual(made);
  });

  it("strips again what a careless or old client sent unstripped", () => {
    const raw = { format: SHARE_FORMAT, title: "Fix /Users/ana/x", createdAt: 1, updatedAt: 2, model: "ext:c1abcdef:m", items, changes: {}, diffs: false };
    const text = JSON.stringify(cleanSharedSession(raw));
    for (const leak of ["supersecret99", "/Users/ana", "AKIAABCDEFGHIJKLMNOP", "secret file text", "data:image", "export X=1", "snap", "outputId"]) expect(text).not.toContain(leak);
  });

  it("drops diffs unless sharing them was chosen, and changes outside the project or for unknown steps", () => {
    const raw = {
      format: SHARE_FORMAT,
      items,
      diffs: false,
      changes: {
        x1: [{ path: "src/a.ts", added: 1, removed: 1, diff: "+password=hunter2222" }],
        x2: [{ path: "/etc/passwd", added: 1, removed: 0 }, { path: "~/notes.txt", added: 1, removed: 0 }, { path: "../up.txt", added: 1, removed: 0 }, { path: "C:\\x", added: 1, removed: 0 }],
        nope: [{ path: "src/b.ts", added: 1, removed: 0 }],
      },
    };
    expect(cleanSharedSession(raw).changes).toEqual({ x1: [{ path: "src/a.ts", added: 1, removed: 1 }] });
    const withDiffs = cleanSharedSession({ ...raw, diffs: true }).changes.x1[0];
    expect(withDiffs.diff).toBe("+password=[secret]");
  });

  it("keeps only the fields the share page shows", () => {
    const raw = { format: SHARE_FORMAT, items: [{ kind: "user", id: "u", text: "hi", at: 1, extra: "file text", attachments: [{ id: "f", name: "a.txt", size: 3, kind: "text", text: "contents", truncated: false }] }], changes: {}, diffs: false };
    const out = cleanSharedSession(raw);
    expect(JSON.stringify(out)).not.toContain("file text");
    expect(JSON.stringify(out)).not.toContain("contents");
  });

  it.each([
    ["not an object", "x"],
    ["another format", { format: "neuralgtr-code-session/v1", items: [] }],
    ["damaged items", { format: SHARE_FORMAT, items: [{ kind: "user" }] }],
    ["too large", { format: SHARE_FORMAT, items: [{ kind: "user", id: "u", text: "x".repeat(SESSION_SHARE_LIMITS.bytes), at: 1 }] }],
  ])("refuses %s", (_, raw) => {
    expect(() => cleanSharedSession(raw)).toThrow(SharedSessionError);
  });
});
