import { describe, expect, it } from "vitest";

import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { Terminal, parseOutput, type TerminalState } from "./terminal.js";

const RS = "\x1e";
const US = "\x1f";

describe("parseOutput", () => {
  it("separates text from end-of-command markers", () => {
    const r = parseOutput(`hello\n${RS}0${US}/tmp/x${RS}more`);
    expect(r).toEqual({ text: "hello\nmore", marks: [{ code: 0, cwd: "/tmp/x" }], rest: "" });
  });

  it("reads the start marker the shell writes before each line", () => {
    expect(parseOutput(`${RS}+${RS}$ ls\na\n${RS}0${US}/p${RS}`)).toEqual({ text: "$ ls\na\n", marks: [{ start: true }, { code: 0, cwd: "/p" }], rest: "" });
  });

  it("keeps an unfinished marker for the next chunk", () => {
    const a = parseOutput(`out${RS}2${US}/a`);
    expect(a.text).toBe("out");
    expect(a.marks).toEqual([]);
    const b = parseOutput(a.rest + `b${RS}`);
    expect(b.marks).toEqual([{ code: 2, cwd: "/ab" }]);
  });
});

/** Waits until the shell is idle (or ended) with `pred` true. */
function until(t: { state: TerminalState }, pred: (s: TerminalState) => boolean, ms = 5000) {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const tick = () => (pred(t.state) ? resolve() : Date.now() - started > ms ? reject(new Error(`timed out: ${JSON.stringify(t.state)}`)) : setTimeout(tick, 20));
    tick();
  });
}

describe.skipIf(process.platform === "win32")("Terminal", () => {
  const start = () => {
    const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "term-")), "t");
    const t = Terminal.start("/usr/bin/env", [], { cwd: os.tmpdir(), env: { PATH: "/usr/bin:/bin" }, dir, network: true }, () => undefined);
    return { t, dir };
  };

  it("runs lines, keeps the folder, feeds input to a running command and survives Ctrl+C", async () => {
    const { t } = start();
    try {
      await until(t, (s) => !s.busy);
      t.input("echo hi; false");
      await until(t, (s) => !s.busy && s.output.includes("hi"));
      expect(t.state.output).toContain("$ echo hi; false\nhi\n");
      expect(t.state.code).toBe(1);

      t.input("cd / && echo moved >&2");
      await until(t, (s) => !s.busy && s.cwd === "/");
      expect(t.state.output).toContain("moved");

      t.input("read x; echo got:$x");
      await until(t, (s) => s.busy);
      t.input("abc");
      await until(t, (s) => !s.busy && s.output.includes("got:abc"));

      t.input("sleep 30");
      await new Promise((r) => setTimeout(r, 200));
      t.interrupt();
      await until(t, (s) => !s.busy);
      expect(t.state.alive).toBe(true);
      expect(t.state.code).toBe(130);
    } finally {
      t.stop();
    }
    await until(t, (s) => !s.alive);
  });

  it("outlives the app: a new launch finds the shell, its output and a command still running", async () => {
    const { t, dir } = start();
    let back: Terminal | null = null;
    try {
      await until(t, (s) => !s.busy);
      t.input("cd / && echo before");
      await until(t, (s) => !s.busy && s.output.includes("before"));
      t.input("sleep 1; echo after");
      await until(t, (s) => s.busy);
      t.detach();

      back = Terminal.attach(dir, () => undefined);
      expect(back).not.toBeNull();
      await until(back!, (s) => s.output.includes("before") && s.busy);
      await until(back!, (s) => !s.busy && s.output.includes("after"));
      expect(back!.state.cwd).toBe("/");
      back!.input("echo again");
      await until(back!, (s) => s.output.includes("again\n"));
    } finally {
      (back ?? t).stop();
    }
    await until(back ?? t, (s) => !s.alive);
    // Gone for good: nothing to attach to.
    expect(Terminal.attach(dir, () => undefined)).toBeNull();
  });
});
