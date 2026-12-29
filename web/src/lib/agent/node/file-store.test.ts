import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import type { Automation } from "../automations";
import { createHost, type HostEnv } from "../host";
import type { CodeSession } from "../protocol";
import { automationStore, fileStore, unreadLines, type Unread } from "./file-store";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-store-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const project = { id: "p1", name: "One", root: "/work/one", network: true, addedAt: 1 };
const session = (id: string, more: object = {}) => ({ id, projectId: "p1", title: id, items: [{ kind: "user", id: "u", text: "hi", at: 1 }], todos: [], createdAt: 1, updatedAt: 1, mode: "ask", ...more }) as unknown as CodeSession;
const automation = (id: string, more: object = {}) =>
  ({ id, name: id, prompt: "x", ctx: { project, model: "m", contextTokens: 8000, sandbox: true, platform: "linux" }, mode: "ask", schedule: { kind: "daily", time: "03:00", days: [] }, enabled: false, nextAt: null, createdAt: 1, lastRun: null, runs: { day: "", count: 0 }, ...more }) as unknown as Automation;

it("starts with every good session and automation, whatever else is in their files, and deletes nothing", async () => {
  const sessions = path.join(dir, "code-sessions");
  const store = fileStore(sessions, { unread: (u) => unread(u) });
  const claim = { ctx: automation("x").ctx, attempts: 0 };
  const heard: Unread[] = [];
  const unread = (u: Unread) => void heard.push(u);
  // What a file can't hold, a count that isn't a number, comes back as null.
  const uncounted = { kind: "assistant", id: "a", text: "yes", calls: [], at: 2, cost: NaN, usage: { input: 5, output: NaN } };
  await store.put(session("good", { items: [uncounted], claim, projectMap: { text: null, compaction: null } }));
  await fileStore(sessions, { log: true }).put(session("logged"));
  const bad = { item: { items: [null] }, day: { updatedAt: "secret words" }, local: { local: "yes" } };
  for (const [id, more] of Object.entries(bad)) writeFileSync(path.join(sessions, `${id}.json`), JSON.stringify(session(id, more)));
  writeFileSync(path.join(sessions, "log.log"), `${JSON.stringify({ t: "snapshot", at: 1, session: session("log", { items: [null] }) })}\n`);
  const file = path.join(dir, "code-automations.json");
  const odd = [null, "x", automation("runs", { runs: undefined }), automation("schedule", { schedule: { kind: "daily" } }), automation("ctx", { ctx: {} })];
  writeFileSync(file, JSON.stringify([...odd, automation("good")]));

  const host = createHost({ store, automations: automationStore(file, unread), settings: () => ({}), rules: { read: () => [] }, skillsOff: () => [], call: async () => null } as unknown as HostEnv);
  await host.load();
  const { loaded, sessions: shown, automations } = host.snapshot();
  expect([loaded, Object.keys(shown).sort(), automations.map((a) => a.id)]).toEqual([true, ["good", "logged"], ["good"]]);

  await host.handle({ type: "automation.delete", id: "good" });
  await expect.poll(() => JSON.parse(readFileSync(file, "utf8")) as unknown).toEqual(JSON.parse(JSON.stringify(odd)));
  expect(readdirSync(sessions).filter((f) => /^(item|day|local|log)\./.test(f))).toHaveLength(4);
  expect(shown.good.items).toEqual([{ kind: "assistant", id: "a", text: "yes", calls: [], at: 2 }]);

  const [ofSessions, ofAutomations] = heard;
  expect(ofSessions.left.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: "day", wrong: ["updatedAt"] },
    { id: "item", wrong: ["items[0]"] },
    { id: "local", wrong: ["local"] },
    { id: "log", wrong: ["items[0]"] },
  ]);
  expect(ofSessions).toMatchObject({ mended: [{ id: "good", wrong: ["items[0].usage.output", "items[0].cost"] }], where: sessions });
  expect(ofAutomations.left.map((l) => l.id)).toEqual(["without an id", "without an id", "runs", "schedule", "ctx"]);
  expect(unreadLines(ofSessions)).toContain("Code sessions: day couldn't be read: updatedAt");
  expect(heard.flatMap(unreadLines).join()).not.toContain("secret");
});

it("puts a list of automations aside that can't be read, so that the next save doesn't write over it", async () => {
  const file = path.join(dir, "code-automations.json");
  for (const words of ["{ half", '{"a":1}']) {
    writeFileSync(file, words);
    const heard: Unread[] = [];
    const store = automationStore(file, (u) => void heard.push(u));
    expect(await store.load()).toEqual([]);
    await store.save([automation("new")]);
    expect(readFileSync(heard[0].where, "utf8")).toBe(words);
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(1);
  }
  rmSync(file);
  expect(await automationStore(file, () => expect.unreachable()).load()).toEqual([]);
});
