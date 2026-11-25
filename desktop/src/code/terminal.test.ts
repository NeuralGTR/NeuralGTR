import { describe, expect, it } from "vitest";

import { Terminal, parseOutput, type TerminalState } from "./terminal.js";

const RS = "\x1e";
const US = "\x1f";

describe("parseOutput", () => {
  it("separates text from end-of-command markers", () => {
    const r = parseOutput(`hello\n${RS}0${US}/tmp/x${RS}more`);
    expect(r).toEqual({ text: "hello\nmore", marks: [{ code: 0, cwd: "/tmp/x" }], rest: "" });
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
  it("runs lines, keeps the folder, feeds input to a running command and survives Ctrl+C", async () => {
    const cwd = (await import("node:os")).tmpdir();
    const t = new Terminal("/usr/bin/env", [], { cwd, env: { PATH: "/usr/bin:/bin" } }, () => undefined);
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
});
