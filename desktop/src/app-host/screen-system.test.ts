/**
 * Screen control's side of the native app: it is never used without the user seeing it, and it ends when the glow does. The
 * helper is a real process speaking `ngtr-input --screen`'s lines (its own side is tested in desktop/native/input).
 */

import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(os.tmpdir(), "ngtr-screens-"));
const helper = path.join(dir, "ngtr-input");
const log = path.join(dir, "log.jsonl");
const config = path.join(dir, "config.json");
vi.mock("../programs.js", () => ({ program: () => helper, inputEnv: () => ({}), bundleIdIn: () => undefined }));

const rect = { x: 0, y: 0, width: 100, height: 80 };
const facts = { screens: [{ id: 1, bounds: rect, work: rect }], recording: true, accessibility: false };
/** An op not named here fails; `before` is said ahead of an answer, `exit` ends the program instead. */
const answers = (c: Record<string, unknown>) => {
  // Put in place whole: the helper may be reading it for a call nobody waits for (`close`).
  writeFileSync(`${config}.new`, JSON.stringify(c));
  renameSync(`${config}.new`, config);
};
const asked = (): Record<string, unknown>[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

writeFileSync(
  helper,
  `#!${process.execPath}
const fs = require("fs");
if (process.argv[2] !== "--screen") process.exit(2);
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
  const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, "utf8"));
  const a = cfg[JSON.parse(line).op];
  if (a === "exit") process.exit(1);
  for (const e of a?.before ?? []) console.log(JSON.stringify({ event: e }));
  console.log(JSON.stringify(a ? { ok: true, ...a } : { ok: false, error: "no" }));
});
`,
);
chmodSync(helper, 0o755);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const display = { id: 1, bounds: rect, workArea: rect, scaleFactor: 1 };
let system: typeof import("./screen-system");
let heard: string[] = [];
const hear = (what: string) => void heard.push(what);

beforeEach(async () => {
  vi.resetModules();
  writeFileSync(log, "");
  heard = [];
  answers({ facts, overlay: { windows: [7, 8] }, "stop-key": {}, pointer: {} });
  system = await import("./screen-system");
});

describe.skipIf(process.platform === "win32")("screen control for the native app", () => {
  it("has no permission and no screen until the helper says so", async () => {
    answers({});
    await system.refresh();
    expect([system.recordingAllowed(), system.accessibilityAllowed(), system.displays()]).toEqual([false, false, []]);
    answers({ facts });
    await system.refresh();
    expect([system.recordingAllowed(), system.accessibilityAllowed(), system.displays()]).toEqual([true, false, [display]]);
  });

  it("shows and hears nothing before it runs, and its process counts as NeuralGTR", async () => {
    await expect(system.overlay.show(display, hear)).rejects.toThrow("isn't running");
    system.overlay.close();
    expect(system.ownPids()).toEqual([process.pid, process.ppid]);
    await system.refresh();
    expect(system.ownPids()).toEqual([process.pid, process.ppid, expect.any(Number)]);
  });

  it("ends screen control when the glow can't be shown, or stops being shown", async () => {
    await system.refresh();
    answers({ facts });
    await expect(system.overlay.show(display, hear)).rejects.toThrow("no");
    expect(heard).toEqual(["stop"]);
    system.overlay.close();
    answers({ facts, overlay: { windows: [7, 8] } });
    await system.overlay.show(display, hear);
    expect(system.overlay.ids()).toEqual([7, 8]);
    answers({ facts, overlay: "exit" });
    await expect(system.overlay.hide(true)).rejects.toThrow();
    expect(heard.slice(1)).toContain("stop");
    system.overlay.close();
    expect(system.overlay.ids()).toEqual([]);
  });

  it("takes the bar's buttons and Esc as they come, and nothing else", async () => {
    await system.refresh();
    answers({ facts, overlay: { windows: [], before: ["pause", "stop", "allow"] }, "stop-key": { before: ["stop"] } });
    await system.overlay.show(display, hear);
    await system.stopKey(() => hear("esc"));
    expect(heard).toEqual(["pause", "stop", "esc"]);
    await system.stopKey(null);
    expect(asked().filter((a) => a.op === "stop-key")).toEqual([{ op: "stop-key", on: true }, { op: "stop-key", on: false }]);
  });

  it("fails when Esc can't be taken", async () => {
    await system.refresh();
    answers({ facts });
    await expect(system.stopKey(() => undefined)).rejects.toThrow("no");
  });

  it("pictures only the window that is wanted", async () => {
    await system.refresh();
    answers({ facts, pictures: { pictures: [{ id: 42, width: 2, height: 1, jpeg: "/9j/" }] } });
    expect(await system.sources("window", { width: 10, height: 10 })).toEqual([]);
    expect(asked().some((a) => a.op === "pictures")).toBe(false);
    const [source] = await system.sources("window", { width: 10, height: 10 }, 42);
    expect([source.id, source.thumbnail.toJPEG(80)]).toEqual(["window:42:0", Buffer.from("/9j/", "base64")]);
    expect(asked().at(-1)).toEqual({ op: "pictures", width: 10, height: 10, window: 42 });
    answers({ facts });
    await expect(system.sources("screen", { width: 10, height: 10 })).rejects.toThrow("no");
  });
});
