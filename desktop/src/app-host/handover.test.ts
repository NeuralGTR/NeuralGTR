/** The native app's side as its window calls it; the Electron app's end is the real one, with a made-up source. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { automationStore, fileStore } from "@/lib/agent/node/file-store";
import type { CodeSession } from "@/lib/agent/protocol";

import { KEEP_MS, copyFolder, waitingCopy } from "../handover/copy-file";
import { doorFolder, openDoor } from "../handover/door";
import { jsonItem, linesFrom, type Source } from "../handover/format";
import { give } from "../handover/give";
import { handedOver } from "../handover/merge";
import { staged } from "../handover/staging";

import { ggufFile } from "../test/gguf-file";

import { addHandedOver, openHandover, type HandoverState } from "./handover";

const EARLIER = "https://neuralgtr.com/download/earlier";
let base: string, data: string, electronData: string, home: string;
const real = Object.getOwnPropertyDescriptor(process, "platform")!;
const system = (is: NodeJS.Platform) => void Object.defineProperty(process, "platform", { ...real, value: is });
let told: HandoverState[], restarts: number, busy: boolean;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-nh-"));
  [data, electronData, home] = ["native", "electron", "home"].map((n) => path.join(base, n));
  mkdirSync(electronData);
  [told, restarts, busy] = [[], 0, false];
  // On a Mac it comes in a file, below.
  if (process.platform === "darwin") system("linux");
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(process, "platform", real);
  rmSync(base, { recursive: true, force: true });
});

const open = (more: Partial<Parameters<typeof openHandover>[0]> = {}) => openHandover({ data, electronData, home, failed: null, notice: (_c, d) => void told.push(d as HandoverState), busy: async () => busy, restart: () => restarts++, ...more }).calls;
const source = (): Source => ({
  count: 1,
  missed: [],
  again: [{ what: "account", name: "" }],
  items: (async function* () {
    yield jsonItem("code", "project/p1", { id: "p1", name: "One", root: path.join(base, "one"), network: true, addedAt: 1 });
  })(),
});
const electronGives = async () => {
  const door = await openDoor(doorFolder(home));
  const { socket, lines } = await door.opened;
  await give(socket, lines, source(), new AbortController().signal);
};

it("brings the data over, waits for what is running, and shows the result until it was read", async () => {
  const app = open();
  expect(app["handover:state"]()).toEqual({ status: "ready", earlier: EARLIER, offer: true, before: false, code: false });
  busy = true;
  expect(app["handover:start"]()).toMatchObject({ status: "waiting" });
  await electronGives();
  await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "adding", waits: true }));
  expect(restarts).toBe(0);
  busy = false;
  await vi.waitFor(() => expect(restarts).toBe(1), 3000);
  // It is being added: that has no halfway.
  expect(app["handover:stop"]()).toEqual({ status: "adding", waits: false });
  expect(existsSync(path.join(data, "code-projects.json"))).toBe(false);

  expect(await addHandedOver(data)).toBeNull();
  const next = open();
  expect(next["handover:state"]()).toEqual({ status: "done", result: { added: [{ kind: "code", count: 1 }], already: [], skipped: [], again: [{ what: "account", name: "" }] } });
  expect(next["handover:seen"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: true, code: false });
  expect(open()["handover:state"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: true, code: false });
});

it("takes the local models with everything, and leaves them with only Code", async () => {
  const model = path.join(electronData, "models", "tiny.gguf");
  mkdirSync(path.dirname(model));
  writeFileSync(model, ggufFile({ "general.architecture": "llama" }, {}));
  writeFileSync(path.join(electronData, "local-models.json"), JSON.stringify([{ id: "tiny", name: "Tiny", path: model, size: 1, managed: true }]));
  writeFileSync(path.join(electronData, "code-projects.json"), "[]");
  const here = path.join(data, "models", "tiny.gguf");

  open()["handover:start"]({ code: true });
  await vi.waitFor(() => expect(restarts).toBe(1), 3000);
  expect(await addHandedOver(data, electronData)).toBeNull();
  expect(existsSync(here)).toBe(false);

  open()["handover:start"]();
  await electronGives();
  await vi.waitFor(() => expect(restarts).toBe(2), 3000);
  expect(await addHandedOver(data, electronData)).toBeNull();
  expect(statSync(here).ino).toBe(statSync(model).ino);
  expect(open()["handover:state"]()).toMatchObject({ status: "done", result: { added: [{ kind: "code", count: 1 }, { kind: "models", count: 1 }], again: [{ what: "account", name: "" }] } });
});

it("goes back to where it was when the user stops it", async () => {
  const app = open();
  app["handover:start"]();
  expect(app["handover:stop"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: false, code: false });
  await new Promise((r) => setTimeout(r, 50));
  expect(told.map((s) => s.status)).toEqual(["waiting", "ready"]);
});

it("can be stopped while a reply is written, and leaves nothing", async () => {
  const app = open();
  busy = true;
  app["handover:start"]();
  await electronGives();
  await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "adding", waits: true }));
  expect(app["handover:stop"]()).toMatchObject({ status: "ready" });
  await vi.waitFor(() => expect(staged(data)).toBeNull(), 3000);
  expect(restarts).toBe(0);
});

it("is offered by itself until the user answers it", () => {
  const app = open();
  expect(app["handover:later"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: false, code: false });
  expect(open()["handover:state"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: false, code: false });
});

it("says when the app was closed before everything was here", async () => {
  mkdirSync(path.join(data, "handover"), { recursive: true });
  writeFileSync(path.join(data, "handover", "0"), "half");
  expect(await addHandedOver(data)).toBe("closed");
  expect(existsSync(path.join(data, "handover"))).toBe(false);
  expect(await addHandedOver(data)).toBeNull();
});

it("says that a copy failed at every start, until the user read it or tries again", async () => {
  const app = open();
  app["handover:start"]();
  const door = await openDoor(doorFolder(home));
  // The Electron app is closed halfway.
  (await door.opened).socket.destroy();
  await vi.waitFor(() => expect(app["handover:state"]()).toMatchObject({ status: "failed" }));
  const failed = app["handover:state"]();
  expect(open()["handover:state"]()).toEqual(failed);
  const next = open();
  expect(next["handover:state"]()).toEqual(failed);
  expect(next["handover:seen"]()).toMatchObject({ status: "ready" });
  expect(open()["handover:state"]()).toMatchObject({ status: "ready" });

  // Closed before everything was here: the start that finds it tidies up, and the next one still says so.
  expect(open({ failed: "closed" })["handover:state"]()).toEqual({ status: "failed", why: "closed" });
  const later = open();
  expect(later["handover:state"]()).toEqual({ status: "failed", why: "closed" });
  later["handover:start"]();
  later["handover:stop"]();
  expect(open()["handover:state"]()).toMatchObject({ status: "ready" });
});

it("offers nothing without the Electron app's data", () => {
  const app = open({ electronData: path.join(base, "nowhere") });
  expect(app["handover:start"]()).toEqual({ status: "off" });
  expect(told).toEqual([]);
});

it("keeps what came when it can't be added, says so, and adds it at the next start", async () => {
  const app = open();
  app["handover:start"]();
  await electronGives();
  await vi.waitFor(() => expect(restarts).toBe(1));
  // A file of the app's own that it can't read isn't replaced.
  const projects = path.join(data, "code-projects.json");
  mkdirSync(projects);
  expect(await addHandedOver(data)).toBe("other");
  expect(open({ failed: "other" })["handover:state"]()).toEqual({ status: "failed", why: "other" });
  expect(staged(data)).not.toBeNull();
  expect(handedOver(data)).toBeNull();
  rmSync(projects, { recursive: true });
  expect(await addHandedOver(data)).toBeNull();
  // The failure of before is over with that.
  expect(open()["handover:state"]()).toMatchObject({ status: "done" });
  expect(JSON.parse(readFileSync(projects, "utf8"))).toMatchObject([{ id: "p1" }]);
});

describe("without the other app, NeuralGTR Code's files", () => {
  /** Its window asks for Code's files only. */
  const code = (more: Parameters<typeof open>[0] = {}) => {
    const app = open(more);
    return { ...app, "handover:start": () => app["handover:start"]({ code: true }) };
  };
  const put = (name: string, v: unknown) => {
    mkdirSync(path.dirname(path.join(electronData, name)), { recursive: true });
    writeFileSync(path.join(electronData, name), typeof v === "string" ? v : JSON.stringify(v));
  };
  const session = (id: string, more: object = {}) => ({ id, projectId: "p1", title: id, items: [{ kind: "user", id: "u1", text: "hi" }], todos: [], createdAt: 1, updatedAt: 1, mode: "ask", model: "m", ...more }) as unknown as CodeSession;
  const ctx = { project: { id: "p1" }, model: "m" };
  const GIT = `${"ab".repeat(12)}.git`;
  /** Every file with its content and time: what must stay as it is. */
  const all = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .sort()
      .map((f) => {
        const s = statSync(path.join(dir, f));
        return `${f} ${s.mtimeMs} ${s.isFile() ? createHash("sha256").update(readFileSync(path.join(dir, f))).digest("hex") : ""}`;
      });
  // Not with the store itself, whose search index stays open: Windows deletes no folder with an open file.
  const sessionsHere = () => readdirSync(path.join(data, "code-sessions")).map((f) => JSON.parse(readFileSync(path.join(data, "code-sessions", f), "utf8")) as CodeSession);
  const copied = async () => {
    const n = restarts;
    code()["handover:start"]();
    await vi.waitFor(() => expect(restarts).toBe(n + 1), 3000);
    expect(await addHandedOver(data)).toBeNull();
    return code()["handover:state"]() as Extract<HandoverState, { status: "done" }>;
  };

  beforeEach(async () => {
    put("code-projects.json", [{ id: "p1", name: "One", root: "/work/one", network: true, sandbox: true, addedAt: 1 }]);
    await fileStore(path.join(electronData, "code-sessions")).put(session("whole"));
    await fileStore(path.join(electronData, "code-sessions"), { log: true }).put(session("logged", { claim: { ctx, attempts: 0 }, redo: 2 }));
    put("code-sessions/logged.json", session("logged", { title: "older" }));
    put("code-automations.json", [{ id: "a1", name: "Nightly", prompt: "Test it", ctx, mode: "ask", schedule: { kind: "daily", time: "03:00", days: [] }, enabled: true, nextAt: 5, createdAt: 1, lastRun: null, runs: { day: "", count: 0 } }]);
    put(`snapshots/${GIT}/HEAD`, "ref: refs/heads/main");
    put(`snapshots/${GIT}/index.lock`, "");
    for (const secret of ["account.bin", "code-providers.bin", "mcp-auth.json", "mcp-servers.json", "remembered-approvals.json", "code-hooks-trust.json", "computer-id.txt"]) put(secret, "{}");
  });

  it("are read without changing them, run nothing twice, and bring no secret or permission", async () => {
    const before = all(electronData);
    expect(code()["handover:state"]()).toEqual({ status: "ready", earlier: EARLIER, offer: true, before: false, code: true });
    const done = await copied();
    // A project, two sessions and an automation; checkpoints belong to their session.
    expect(done.result).toEqual({ added: [{ kind: "code", count: 4 }], already: [], skipped: [], again: [] });
    const sessions = sessionsHere();
    expect(sessions.map((s) => s.title).sort()).toEqual(["logged", "whole"]);
    for (const s of sessions) expect([s.claim, s.redo, s.items.length]).toEqual([undefined, undefined, 1]);
    expect((await automationStore(path.join(data, "code-automations.json")).load()).map((a) => [a.id, a.enabled, a.nextAt])).toEqual([["a1", false, null]]);
    expect(readdirSync(path.join(data, "snapshots", GIT))).not.toContain("index.lock");
    expect(readFileSync(path.join(data, "snapshots", GIT, "HEAD"), "utf8")).toBe("ref: refs/heads/main");
    expect(readdirSync(data).filter((f) => !f.startsWith("handover") && !f.startsWith("handed")).sort()).toEqual(["code-automations.json", "code-projects.json", "code-sessions", "snapshots"]);
    expect(all(electronData)).toEqual(before);

    expect(code()["handover:seen"]()).toEqual({ status: "ready", earlier: EARLIER, offer: false, before: true, code: true });
    expect((await copied()).result.added).toEqual([]);
  });

  it("are named when they can't be read, and the rest is copied", async () => {
    put("code-sessions/broken.json", "{");
    const { result } = await copied();
    expect(JSON.stringify(result.skipped)).toContain("broken.json");
    expect(sessionsHere().length).toBe(2);
  });

  it("stay there when the projects can't be read, which is said", async () => {
    put("code-projects.json", "{");
    const app = code();
    app["handover:start"]();
    await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "failed", why: "other" }));
    expect([restarts, staged(data), existsSync(path.join(data, "code-projects.json"))]).toEqual([0, null, false]);
  });

  it("aren't offered where there are none, or from the app's own folder", () => {
    expect(code({ electronData: null })["handover:start"]()).toEqual({ status: "off" });
    expect(code({ data: electronData })["handover:start"]()).toEqual({ status: "off" });
    rmSync(path.join(electronData, "code-projects.json"));
    expect(code()["handover:start"]()).toMatchObject({ status: "ready", code: false });
    expect(told).toEqual([]);
  });

  it("can be stopped and started again at once", async () => {
    const app = code();
    app["handover:start"]();
    expect(app["handover:stop"]()).toMatchObject({ status: "ready", earlier: EARLIER, offer: false });
    app["handover:start"]();
    await vi.waitFor(() => expect(restarts).toBe(1), 3000);
    expect(staged(data)).not.toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("on a Mac, from the copy in a file", () => {
  const file = () => path.join(copyFolder(electronData), "copy");
  /** What the Electron app writes (its own part is tested in ../handover). */
  const write = async (more: Partial<Source> = {}) => {
    const lines: string[] = [];
    for await (const l of linesFrom({ ...source(), chats: 12, ...more })) lines.push(l);
    mkdirSync(copyFolder(electronData), { recursive: true, mode: 0o700 });
    rmSync(file(), { force: true });
    writeFileSync(file(), `${lines.join("\n")}\n`, { mode: 0o600 });
    return waitingCopy(electronData)!;
  };
  const none = { status: "ready", earlier: EARLIER, offer: true, before: false, code: false, file: null };
  beforeEach(() => system("darwin"));

  it("offers nothing to press until there is one, then says its day and how many chats, and asks again for a later one", async () => {
    vi.useFakeTimers({ now: Date.now() });
    const app = open();
    expect(app["handover:state"]()).toEqual(none);
    expect(app["handover:start"]()).toEqual(none);
    expect(app["handover:later"]()).toEqual({ ...none, offer: false });
    told = [];
    const copy = await write();
    const at = copy.at - new Date(copy.at).getTimezoneOffset() * 60_000;
    vi.advanceTimersByTime(3000);
    expect(told).toEqual([{ ...none, file: { at, chats: 12 } }]);
    expect(app["handover:later"]()).toMatchObject({ offer: false });
    vi.advanceTimersByTime(9000);
    expect(open()["handover:state"]()).toMatchObject({ offer: false, file: { chats: 12 } });
    await write({ chats: 13 });
    vi.advanceTimersByTime(3000);
    expect(app["handover:state"]()).toMatchObject({ offer: true, file: { chats: 13 } });
  });

  it("adds it on the user's word and deletes it only once it is added", async () => {
    await write();
    const app = open();
    app["handover:start"]();
    await vi.waitFor(() => expect(restarts).toBe(1));
    expect(existsSync(file())).toBe(true);
    expect(await addHandedOver(data)).toBeNull();
    expect(existsSync(file())).toBe(true);
    const next = open();
    expect(next["handover:state"]()).toMatchObject({ status: "done", result: { added: [{ kind: "code", count: 1 }] } });
    expect(existsSync(copyFolder(electronData))).toBe(false);
    expect(next["handover:seen"]()).toEqual({ ...none, offer: false, before: true });
  });

  it("keeps it when it couldn't be added, and a later one than was added", async () => {
    await write();
    open()["handover:start"]();
    await vi.waitFor(() => expect(restarts).toBe(1));
    mkdirSync(path.join(data, "code-projects.json"));
    expect(await addHandedOver(data)).toBe("other");
    open({ failed: "other" });
    expect(existsSync(file())).toBe(true);
    rmSync(path.join(data, "code-projects.json"), { recursive: true });
    const later = await write({ chats: 14 });
    expect(await addHandedOver(data)).toBeNull();
    open();
    expect(waitingCopy(electronData)).toEqual(later);
  });

  it("takes nothing from one that was cut or changed, and says so", async () => {
    await write();
    const whole = readFileSync(file(), "utf8");
    for (const [text, why] of [[whole.slice(0, -100), "cut"], [whole.replace('"last":true', '"last":false'), "changed"], ["", "cut"], ["not a copy\n", "changed"]] as const) {
      writeFileSync(file(), text);
      const app = open();
      app["handover:start"]();
      await vi.waitFor(() => expect(app["handover:state"]()).toEqual({ status: "failed", why }));
      expect([staged(data), restarts]).toEqual([null, 0]);
      app["handover:seen"]();
    }
  });

  it("goes when the user deletes it, and after a week", async () => {
    await write();
    expect(open()["handover:drop"]()).toEqual({ ...none });
    expect(existsSync(copyFolder(electronData))).toBe(false);
    await write();
    utimesSync(file(), new Date(Date.now() - KEEP_MS), new Date(Date.now() - KEEP_MS));
    expect(open()["handover:state"]()).toEqual(none);
    expect(existsSync(copyFolder(electronData))).toBe(false);
  });

  it("opens no way in, and brings Code's files alone without one", async () => {
    writeFileSync(path.join(electronData, "code-projects.json"), "[]");
    const app = open();
    expect(app["handover:start"]({ code: true })).toMatchObject({ status: "receiving", kind: "code" });
    await vi.waitFor(() => expect(restarts).toBe(1));
    expect(existsSync(doorFolder(home))).toBe(false);
  });
});
