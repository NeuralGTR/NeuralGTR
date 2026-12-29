/** The copy that waits in a file on a Mac: whose it is, how long it stays, and what can't be made to pass for it. */

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mac = process.platform === "darwin";
/** What the system's tool was asked. It is slow, so only one test uses the real one, on a Mac. */
const asked = vi.hoisted(() => ({ calls: [] as unknown[][], refuses: false, real: false }));
vi.mock("../start.js", async (real) => {
  const start = await real<typeof import("../start.js")>();
  const run = async (...a: unknown[]) => {
    asked.calls.push(a);
    if (asked.refuses) throw new Error("tmutil: no");
    return asked.real ? promisify(start.execFile)(...(a as [string, string[], object])) : { stdout: "", stderr: "" };
  };
  return { ...start, execFile: Object.assign(() => undefined, { [promisify.custom]: run }) };
});

const { KEEP_MS, copyFolder, deleteCopy, readCopy, sweepCopies, waitingCopy, writeCopy } = await import("./copy-file");
const { jsonItem } = await import("./format");
const { stage, staged } = await import("./staging");
type Source = import("./format").Source;

let base: string, electron: string, native: string, folder: string, file: string;
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "ngtr-cf-"));
  [electron, native] = [path.join(base, "electron"), path.join(base, "native")];
  mkdirSync(electron);
  folder = copyFolder(electron);
  file = path.join(folder, "copy");
  Object.assign(asked, { calls: [], refuses: false, real: false });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const source = (during: () => void = () => undefined): Source => ({
  count: 2,
  chats: 1,
  missed: [],
  again: [],
  items: (async function* () {
    yield jsonItem("chats", "a", { id: "a" });
    during();
    yield jsonItem("settings", "setup", {});
  })(),
});
const never = new AbortController().signal;
const write = (s = source(), stop = never) => writeCopy(electron, s, stop, () => undefined);
const mode = (at: string) => lstatSync(at).mode & 0o777;
const aged = (at: string, ms: number) => utimesSync(at, new Date(Date.now() - ms), new Date(Date.now() - ms));

describe.skipIf(process.platform === "win32")("the copy in a file", () => {
  it("is the user's alone, out of the backup before anything is in it, and has its name only once it is whole", async () => {
    let seen: unknown;
    const made = await write(source(() => (seen = { there: readdirSync(folder), folder: mode(folder), file: mode(path.join(folder, "copy.part")), waits: waitingCopy(electron), asked: asked.calls.length })));
    expect(seen).toEqual({ there: ["copy.part"], folder: 0o700, file: 0o600, waits: null, asked: 1 });
    expect([readdirSync(folder), mode(file)]).toEqual([["copy"], 0o600]);
    expect(asked.calls[0].slice(0, 2)).toEqual(["/usr/bin/tmutil", ["addexclusion", folder]]);
    expect(waitingCopy(electron)).toEqual(made);
    expect(made).toMatchObject({ chats: 1, at: lstatSync(file).mtimeMs });

    const { id, lines } = readCopy(electron);
    await stage(native, lines, () => undefined, { copy: id });
    expect(staged(native)).toMatchObject({ copy: made.id, items: [{ kind: "chats", id: "a" }, { kind: "settings", id: "setup" }] });
  });

  it.skipIf(!mac)("is left out by the Mac's own backup", { timeout: 70_000 }, async () => {
    asked.real = true;
    await write();
    expect(execFileSync("/usr/bin/xattr", [folder], { encoding: "utf8" })).toContain("com_apple_backup_excludeItem");
  });

  it("isn't written when the system won't leave it out of the backup", async () => {
    asked.refuses = true;
    await expect(write()).rejects.toThrow("tmutil");
    expect(readdirSync(electron)).toEqual([]);
  });

  it("leaves nothing when it is stopped or the disk is full", async () => {
    const stop = new AbortController();
    await expect(write(source(() => stop.abort()), stop.signal)).rejects.toMatchObject({ why: "cut" });
    // Also before anything was written: the system's tool isn't waited for.
    asked.real = mac;
    const early = new AbortController();
    const writing = write(source(), early.signal);
    early.abort();
    await expect(writing).rejects.toMatchObject({ why: "cut" });
    asked.real = false;
    const full = source(() => {
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    });
    await expect(write(full)).rejects.toMatchObject({ why: "full" });
    expect(readdirSync(electron)).toEqual([]);
  });

  it("never goes through a link, nor into a folder that others can open", async () => {
    const elsewhere = path.join(base, "elsewhere");
    mkdirSync(elsewhere, { mode: 0o700 });
    symlinkSync(elsewhere, folder);
    await expect(write()).rejects.toThrow();
    rmSync(folder);
    mkdirSync(folder, { mode: 0o755 });
    chmodSync(folder, 0o755);
    await expect(write()).rejects.toThrow();
    rmSync(folder, { recursive: true });
    // What lies where the half one goes is taken away, and what it leads to stays.
    const theirs = path.join(elsewhere, "theirs");
    writeFileSync(theirs, "theirs");
    mkdirSync(folder, { mode: 0o700 });
    symlinkSync(theirs, path.join(folder, "copy.part"));
    await write();
    expect([readFileSync(theirs, "utf8"), readdirSync(elsewhere)]).toEqual(["theirs", ["theirs"]]);
  });

  it("isn't taken when it is a link, has a second name, or others can open it", async () => {
    await write();
    const kept = path.join(base, "kept");
    const cases: [string, () => void, () => void][] = [
      ["readable by the group", () => chmodSync(file, 0o640), () => chmodSync(file, 0o600)],
      ["in a folder others can open", () => chmodSync(folder, 0o755), () => chmodSync(folder, 0o700)],
      ["with a second name", () => linkSync(file, kept), () => rmSync(kept)],
      ["a link", () => (renameSync(file, kept), symlinkSync(kept, file)), () => (rmSync(file), renameSync(kept, file))],
      ["a folder", () => (renameSync(file, kept), mkdirSync(file, { mode: 0o700 })), () => (rmSync(file, { recursive: true }), renameSync(kept, file))],
      ["behind a linked folder", () => (renameSync(folder, kept), symlinkSync(kept, folder)), () => (rmSync(folder), renameSync(kept, folder))],
    ];
    for (const [what, spoil, mend] of cases) {
      spoil();
      expect(waitingCopy(electron), what).toBeNull();
      expect(() => readCopy(electron), what).toThrow();
      mend();
      expect(waitingCopy(electron), `${what}, mended`).not.toBeNull();
    }
  });

  it("goes after a week, by the clock forward or back, and half ones when nobody writes them", async () => {
    await write();
    aged(file, KEEP_MS - 60_000);
    sweepCopies(electron);
    expect(waitingCopy(electron)).not.toBeNull();
    for (const age of [KEEP_MS, -KEEP_MS - 1000]) {
      await write();
      aged(file, age);
      expect(waitingCopy(electron)).toBeNull();
      sweepCopies(electron);
      expect(existsSync(folder)).toBe(false);
    }
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(path.join(folder, "copy.part"), "half");
    // The native app doesn't know whether the other one is writing.
    sweepCopies(electron);
    expect(readdirSync(folder)).toEqual(["copy.part"]);
    sweepCopies(electron, true);
    expect(existsSync(folder)).toBe(false);
  });

  it("is deleted as the copy it was, never a later one, and nothing outside its folder", async () => {
    const first = await write();
    aged(file, 5000);
    const second = waitingCopy(electron)!;
    deleteCopy(electron, first.id);
    expect(waitingCopy(electron)).toEqual(second);
    deleteCopy(electron, second.id);
    expect(existsSync(folder)).toBe(false);
    const elsewhere = path.join(base, "elsewhere");
    mkdirSync(elsewhere, { mode: 0o700 });
    writeFileSync(path.join(elsewhere, "copy"), "theirs");
    symlinkSync(elsewhere, folder);
    deleteCopy(electron);
    sweepCopies(electron, true);
    expect(readdirSync(elsewhere)).toEqual(["copy"]);
  });
});
