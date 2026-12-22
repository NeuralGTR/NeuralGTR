/** The background host's folders: what may be looked at and opened. The connection to it is in src/code/elsewhere.test.ts. */
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import { createHost } from "@/lib/agent/host";

import { elsewhereHost, folderPath, lookIn, runDir } from "./elsewhere-host.js";
import { openFolders } from "./projects.js";

let tmp = "";
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "ngtr-host-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("choosing a folder", () => {
  it("lists folders only, by name", () => {
    for (const d of ["b", "a", ".hidden"]) mkdirSync(path.join(tmp, d));
    writeFileSync(path.join(tmp, "file"), "");
    symlinkSync(path.join(tmp, "a"), path.join(tmp, "link"), "dir");
    expect(lookIn("~", tmp)).toMatchObject({ path: tmp, home: tmp, folders: ["a", "b", "link"], more: false });
    expect(() => lookIn("missing", tmp)).toThrow("can't be opened");
  });
  it.each([
    ["", "/h"],
    ["~", "/h"],
    ["~/x", "/h/x"],
    ["x/../y", "/h/y"],
    ["/z", "/z"],
  ])("%s", (typed, want) => expect(folderPath(typed, "/h")).toBe(path.resolve(want)));
  it("refuses what isn't a path", () => {
    for (const bad of [null, 1, "a\0b", "x".repeat(5000)]) expect(() => folderPath(bad, "/h")).toThrow("That isn't a folder.");
  });
});

// A Unix socket; on Windows this side runs inside WSL.
describe.runIf(process.platform !== "win32")("the background host", () => {
  const sockets: Socket[] = [];
  afterEach(() => sockets.splice(0).forEach((s) => s.destroy()));

  async function client(at: string) {
    const s = connect(at);
    sockets.push(s);
    const lines: Record<string, unknown>[] = [];
    let text = "";
    s.on("data", (d) => {
      text += d.toString();
      const parts = text.split("\n");
      text = parts.pop()!;
      for (const p of parts) if (p.startsWith("{")) lines.push(JSON.parse(p) as Record<string, unknown>);
    });
    let id = 0;
    const ask = async (m: object) => {
      const mine = ++id;
      s.write(`${JSON.stringify({ ...m, id: mine })}\n`);
      return vi.waitFor(() => {
        const r = lines.find((l) => l.t === "reply" && l.id === mine);
        if (!r) throw new Error("no answer yet");
        return r;
      });
    };
    await vi.waitFor(() => expect(lines[0]?.t).toBe("hello"));
    return { s, lines, ask };
  }

  it("serves its folders, refuses what a paired device may not do, and is there once", async () => {
    const work = path.join(tmp, "work");
    mkdirSync(work);
    const folders = openFolders({ stateDir: tmp, sandbox: false, plugins: false, askPlugin: () => null, askMcp: () => null });
    const host = createHost({
      app: "ngtr",
      call: folders.call,
      complete: async () => {},
      webTool: async () => ({ output: "", ok: true }),
      describe: async (a) => a,
      settings: () => DEFAULT_CODE_SETTINGS,
      skillsOff: () => new Set(),
      rules: { read: () => [], write: () => {} },
      store: { loadAll: async () => [], put: async () => {}, delete: async () => {} },
    });
    const run = runDir(path.join(tmp, "ngtr.cjs"));
    expect(statSync(run).mode & 0o777).toBe(0o700);
    const o = { dir: tmp, run, host, folders, sandbox: false, models: async () => [], setup: [] };
    void elsewhereHost(o);
    await vi.waitFor(() => expect(statSync(path.join(run, "host")).mode & 0o777).toBe(0o600));
    await expect(elsewhereHost(o)).resolves.toBe(false);

    const c = await client(path.join(run, "host"));
    expect(c.lines[0]).toMatchObject({ protocol: "agent-protocol/v1", instance: expect.any(String) });
    expect(await c.ask({ t: "call", channel: "code:projects" })).toMatchObject({ ok: true, value: [] });
    expect(await c.ask({ t: "call", channel: "elsewhere:open", arg: { path: "/etc" } })).toMatchObject({ ok: false });
    const opened = (await c.ask({ t: "call", channel: "elsewhere:open", arg: { path: work } })) as { value: { id: string } };
    expect(await c.ask({ t: "call", channel: "code:projects" })).toMatchObject({ value: [{ root: work }] });
    // What a desktop app asks in its own dialog, and tools that change something.
    for (const [channel, arg] of [["computer:tool", {}], ["code:set-sandbox", {}], ["code:tool", { project: opened.value.id, name: "run_command", args: { command: "id" } }]] as const) expect(await c.ask({ t: "call", channel, arg })).toMatchObject({ ok: false });
    await c.ask({ t: "call", channel: "elsewhere:close", arg: { project: opened.value.id } });
    expect(await c.ask({ t: "call", channel: "code:projects" })).toMatchObject({ value: [] });
  });
});
