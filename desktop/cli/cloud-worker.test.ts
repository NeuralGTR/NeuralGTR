import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { encodeInvitation } from "@/lib/cloud/protocol";

import { checkoutHead, takeInvitation, workerTools } from "./cloud-worker";

// The worker program's own parts (docs/product/cloud-coding.md#the-worker), on a real git checkout.

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), "ngtr-cloud-"));
  dirs.push(d);
  return d;
};

function checkout() {
  const dir = temp();
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { encoding: "utf8" });
  git("init", "-q");
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "app.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "first");
  return { dir, git };
}

describe("ngtr cloud-worker", () => {
  it("reads the invitation once and deletes its file, even when it isn't one", () => {
    const d = temp();
    const good = path.join(d, "invite");
    const invite = { v: 1 as const, run: "run_abcdefghijklmnop", session: "session_abcdefghij", origin: "https://neuralgtr.test", room: "abcdefghijklmnopqrstuv", key: "k".repeat(43), commit: "c".repeat(40), expiresAt: 1 };
    writeFileSync(good, encodeInvitation(invite));
    expect(takeInvitation(good)).toEqual(invite);
    expect(existsSync(good)).toBe(false);
    const bad = path.join(d, "bad");
    writeFileSync(bad, "not an invitation");
    expect(takeInvitation(bad)).toBeNull();
    expect(existsSync(bad)).toBe(false);
  });

  it("reports the checkout's commit, and none outside git", async () => {
    const { dir, git } = checkout();
    expect(await checkoutHead(dir)).toBe(git("rev-parse", "HEAD").trim());
    expect(await checkoutHead(temp())).toBe("");
  });

  it("runs its three tools in the checkout", async () => {
    const { dir } = checkout();
    writeFileSync(path.join(dir, "new.txt"), "x");
    const run = workerTools(dir);
    expect(await run("git_status", {})).toContain("new.txt");
    expect(await run("list_dir", { path: ".", depth: 2 })).toContain("app.ts");
    expect(await run("read_file", { path: "src/app.ts" })).toContain("export const a = 1;");
  });

  it("keeps reads inside the checkout, through symlinks too", async () => {
    const { dir } = checkout();
    const outside = temp();
    writeFileSync(path.join(outside, "secret"), "s");
    symlinkSync(outside, path.join(dir, "link"));
    await expect(workerTools(dir)("read_file", { path: "link/secret" })).rejects.toThrow();
  });
});
