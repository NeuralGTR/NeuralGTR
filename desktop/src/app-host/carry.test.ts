import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { automationStore, fileStore } from "@/lib/agent/node/file-store";
import type { CodeSession } from "@/lib/agent/protocol";

const said = vi.hoisted(() => ({ answer: 0, asked: [] as { type?: string; message: string; buttons?: string[] }[] }));
vi.mock("electron", () => import("./electron"));
vi.mock("./electron.js", async () => ({
  ...(await import("./electron")),
  dialog: { showMessageBox: async (o: (typeof said.asked)[number]) => (said.asked.push(o), { response: said.asked.length === 1 ? said.answer : 0, checkboxChecked: false }) },
}));
const { carry, offerToCarry } = await import("./carry");

let base: string, from: string, to: string;
const put = (name: string, v: unknown) => {
  mkdirSync(path.dirname(path.join(from, name)), { recursive: true });
  writeFileSync(path.join(from, name), typeof v === "string" ? v : JSON.stringify(v));
};
const got = (name: string) => JSON.parse(readFileSync(path.join(to, name), "utf8")) as never;
const session = (id: string, more: object = {}) => ({ id, projectId: "p1", title: id, items: [{ kind: "user", id: "u1", text: "hi" }], todos: [], createdAt: 1, updatedAt: 1, mode: "ask", model: "m", ...more }) as unknown as CodeSession;
const ctx = { project: { id: "p1" }, model: "m" };
const automation = { id: "a1", name: "Nightly", prompt: "Test it", ctx, mode: "ask", schedule: { type: "daily", time: "03:00" }, enabled: true, nextAt: 5, createdAt: 1, lastRun: null, runs: { day: "", count: 0 } };
const GIT = `${"ab".repeat(12)}.git`;

/** Every file with its content and time: what must stay as it is. */
const all = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .sort()
    .map((f) => {
      const s = statSync(path.join(dir, f));
      return `${f} ${s.mtimeMs} ${s.isFile() ? createHash("sha256").update(readFileSync(path.join(dir, f))).digest("hex") : ""}`;
    });

beforeEach(async () => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-carry-"));
  [from, to] = [path.join(base, "electron"), path.join(base, "native")];
  mkdirSync(to);
  Object.assign(said, { answer: 0, asked: [] });
  put("code-projects.json", [{ id: "p1", name: "One", root: "/work/one", network: true, sandbox: true, addedAt: 1 }]);
  await fileStore(path.join(from, "code-sessions")).put(session("whole"));
  await fileStore(path.join(from, "code-sessions"), { log: true }).put(session("logged", { claim: { ctx, attempts: 0 }, redo: 2 }));
  put("code-sessions/logged.json", session("logged", { title: "older" }));
  put("code-automations.json", [automation]);
  put(`snapshots/${GIT}/HEAD`, "ref: refs/heads/main");
  put(`snapshots/${GIT}/index.lock`, "");
  for (const secret of ["account.bin", "code-providers.bin", "mcp-auth.json", "remembered-approvals.json", "code-hooks-trust.json", "computer-id.txt"]) put(secret, "x");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("copying what the Electron app keeps for Code", () => {
  it("gives the app's own stores the sessions, checkpoints and automations, and runs nothing twice", async () => {
    const before = all(from);
    expect(await carry(from, to)).toEqual({ projects: 1, sessions: 2, automations: 1, failed: [] });
    const sessions = await fileStore(path.join(to, "code-sessions")).loadAll();
    expect(sessions.map((s) => s.title).sort()).toEqual(["logged", "whole"]);
    for (const s of sessions) expect([s.claim, s.redo, s.items.length]).toEqual([undefined, undefined, 1]);
    expect((await automationStore(path.join(to, "code-automations.json")).load()).map((a) => [a.id, a.enabled, a.nextAt])).toEqual([["a1", false, null]]);
    expect(got("code-projects.json")).toMatchObject([{ id: "p1", sandbox: true }]);
    expect(readdirSync(path.join(to, "snapshots", GIT))).toEqual(["HEAD"]);
    // Nothing that was sealed or allowed, and nothing touched over there.
    expect(readdirSync(to).sort()).toEqual(["code-automations.json", "code-projects.json", "code-sessions", "snapshots"]);
    expect(all(from)).toEqual(before);
  });

  it("names what can't be read and copies the rest", async () => {
    put("code-sessions/broken.json", "{");
    put("code-sessions/other.json", session("someone-else"));
    put("code-automations.json", "no");
    const { sessions, failed } = await carry(from, to);
    expect([sessions, failed.sort()]).toEqual([2, ["code-automations.json", "code-sessions/broken.json", "code-sessions/other.json"]]);
  });

  it("asks once, and only an app that hasn't begun", async () => {
    said.answer = 1;
    await offerToCarry(from, to);
    expect([said.asked.length, existsSync(path.join(to, "code-projects.json"))]).toEqual([1, false]);
    await offerToCarry(from, to);
    expect(said.asked.length).toBe(1);

    rmSync(path.join(to, "carried-over.json"));
    writeFileSync(path.join(to, "code-projects.json"), "[]");
    await offerToCarry(from, to);
    expect(said.asked.length).toBe(1);
  });

  it("asks again after no answer, and says so when something is missing", async () => {
    said.answer = -1;
    await offerToCarry(from, to);
    expect(readdirSync(to)).toEqual([]);
    Object.assign(said, { answer: 0, asked: [] });
    put("code-sessions/broken.json", "{");
    await offerToCarry(from, to);
    expect(said.asked.map((a) => a.type)).toEqual(["question", "warning"]);
    expect(said.asked[1].message).toContain("1 item");
  });

  it("copies nothing without the projects, says so, and asks again", async () => {
    put("code-projects.json", "{");
    await offerToCarry(from, to);
    expect(said.asked.map((a) => a.type)).toEqual(["question", "error"]);
    expect(readdirSync(to)).toEqual([]);
  });
});
