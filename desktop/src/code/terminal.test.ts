import { afterAll, describe, expect, it, vi } from "vitest";

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { ServiceClient, serviceDir, useTerminalService } from "./terminal-service.js";
import {
  Terminal,
  closeTerminal,
  detachAllTerminals,
  openTerminal,
  parseOutput,
  ptyShell,
  readTerminalTool,
  setTerminalEmitter,
  terminalInput,
  terminalKeys,
  terminalResize,
  type TerminalState,
} from "./terminal.js";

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

// The terminal service itself (desktop/native/terminal), built by scripts/build-terminal.mjs; CI builds it first.
const service = path.resolve("build", "bin", "ngtr-terminal");

describe.skipIf(process.platform === "win32" || !existsSync(service))("a terminal in the terminal service", () => {
  // A temp folder of its own, so the test never reaches the service of an app running on this computer.
  vi.stubEnv("TMPDIR", mkdtempSync(path.join(os.tmpdir(), "svc-")));
  useTerminalService(service);
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "proj-")));
  const project = { id: `t${Date.now()}`, root, network: false };
  const seen: string[] = [];
  setTerminalEmitter((_id, added) => seen.push(added));
  afterAll(async () => {
    await closeTerminal(project.id);
    detachAllTerminals();
    vi.unstubAllEnvs();
  });

  // Opening one that runs gives how it is, as when its panel is shown again. A new shell would have none of what is waited for.
  const state = async (pred: (s: Awaited<ReturnType<typeof openTerminal>>) => boolean, ms = 10_000) => {
    const started = Date.now();
    for (;;) {
      const s = await openTerminal(project);
      if (pred(s)) return s;
      if (Date.now() - started > ms) throw new Error(`timed out: ${JSON.stringify(s)?.slice(-600)}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  };

  it("isn't started to close or read a terminal that was never opened", async () => {
    await closeTerminal(project.id);
    await expect(terminalInput(project.id, "ls")).rejects.toThrow(/No terminal/);
    expect(existsSync(serviceDir())).toBe(false);
  });

  it.runIf(process.platform === "darwin")("runs on macOS from an app that is signed as a whole, also after a part of it was cleaned away", async () => {
    const helper = () => {
      const beside = path.dirname(serviceDir());
      return path.join(beside, readdirSync(beside).find((n) => /^helper-[0-9a-f]{16}$/.test(n))!, "NeuralGTR Terminal.app");
    };
    const sound = () => execFileSync("/usr/bin/codesign", ["--verify", "--strict", helper()], { stdio: "pipe" });
    await openTerminal(project);
    sound();
    await closeTerminal(project.id);
    const info = JSON.parse(readFileSync(path.join(serviceDir(), "service.json"), "utf8")) as { pid: number };
    detachAllTerminals();
    process.kill(info.pid);
    rmSync(path.join(helper(), "Contents", "Info.plist"));
    await vi.waitFor(() => expect(() => process.kill(info.pid, 0)).toThrow(), 5000);
    await openTerminal(project);
    sound();
    await closeTerminal(project.id);
  }, 20_000);

  it("runs a real shell that reports its exit codes and folder, shows full-screen programs, and outlives the app", async () => {
    const opened = await openTerminal(project);
    expect(opened).toMatchObject({ pty: true, alive: true, network: false });
    await state((s) => !s.busy);

    await terminalInput(project.id, "echo hi-$((40+2)); false");
    let s = await state((s) => !s.busy && s.output.includes("hi-42"));
    expect(s.code).toBe(1);
    expect(s.cwd).toBe(root);
    await terminalInput(project.id, "cd /");
    await state((s) => !s.busy && s.cwd === "/");

    // A full-screen program: the panel and read_terminal get its screen, sized as the panel asked.
    await terminalResize(project.id, 60, 12);
    await terminalInput(project.id, "printf '\\033[?1049hFULL SCREEN'; read x; printf '\\033[?1049l'");
    s = await state((s) => !!s.screen?.lines.some((l) => l.includes("FULL SCREEN")));
    expect(s.screen).toMatchObject({ cols: 60, rows: 12 });
    expect((await readTerminalTool(project, {})).output).toContain("full-screen program");
    await terminalKeys(project.id, "\r");
    await state((s) => !s.screen && !s.busy);

    // The app quits and starts again: the shell is still there, with its output.
    detachAllTerminals();
    s = await state((s) => s.output.includes("hi-42"));
    expect(s).toMatchObject({ alive: true, cwd: "/", pty: true });
    expect(seen.join("")).toContain("hi-42");

    await closeTerminal(project.id);
    await expect(terminalInput(project.id, "ls")).rejects.toThrow(/No terminal/);
  });

  it("replaces a service from another build of the app once it has no open terminal, and keeps it while one runs", async () => {
    detachAllTerminals();
    // A folder of this test's own, beside the describe's (not inside it: a socket path has a short length limit), with
    // a service an older build started.
    vi.stubEnv("TMPDIR", mkdtempSync(path.join(path.dirname(os.tmpdir()), "svc-")));
    const info = () => {
      try {
        return JSON.parse(readFileSync(path.join(serviceDir(), "service.json"), "utf8")) as { pid: number; build: string; endpoint: string; token: string };
      } catch {
        return null;
      }
    };
    const until = async <T,>(f: () => T | null | undefined, ms = 10_000): Promise<T> => {
      const started = Date.now();
      for (;;) {
        const v = f();
        if (v) return v;
        if (Date.now() - started > ms) throw new Error("timed out");
        await new Promise((r) => setTimeout(r, 30));
      }
    };
    spawn(service, ["serve", "--dir", serviceDir(), "--build", "older"], { stdio: "ignore" }).unref();
    const older = await until(() => (info()?.build === "older" ? info() : null));
    const other = await ServiceClient.connect(older, () => undefined, () => undefined);
    const shell = ptyShell(process.platform, { PATH: "/usr/bin:/bin" });
    await other.call("open", { id: "busy", cwd: root, argv: shell.argv, env: shell.env, cols: 80, rows: 24, network: false });

    // A terminal is open in it: it stays, and this build uses it.
    await openTerminal(project);
    expect(info()).toMatchObject({ pid: older.pid, build: "older" });
    await closeTerminal(project.id);
    detachAllTerminals();

    // Nothing open any more: this build's service takes over and the older one ends.
    await other.call("close", { id: "busy" });
    other.close();
    await openTerminal(project);
    const now = info();
    expect(now?.build).toMatch(/^[0-9a-f]{16}$/);
    expect(now?.pid).not.toBe(older.pid);
    await until(() => {
      try {
        process.kill(older.pid, 0);
        return false;
      } catch {
        return true;
      }
    });
    await closeTerminal(project.id);
  }, 20_000);

  it("starts bash or PowerShell set up to print the exit code and folder marks", () => {
    const unix = ptyShell("linux", { PATH: "/bin" });
    expect(unix.argv).toEqual(["/bin/bash", "--noprofile", "--norc", "-i"]);
    expect(unix.env.PROMPT_COMMAND).toContain("133;D;%s");
    expect(unix.env.PATH).toBe("/bin");
    // Typed letters beyond ASCII arrive whole, whatever started the app.
    expect(unix.env.LC_CTYPE).toBe("C.UTF-8");
    expect(ptyShell("darwin", {}).env.LC_CTYPE).toBe("UTF-8");
    expect(ptyShell("darwin", { LANG: "de_DE.UTF-8" }).env.LC_CTYPE).toBeUndefined();
    const win = ptyShell("win32", { SystemRoot: "D:\\Win" });
    expect(win.argv[0]).toBe("D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(win.argv.at(-1)).toMatch(/function prompt .*133;D;\$c.*\]7;file:\/\/localhost\//);
  });
});
