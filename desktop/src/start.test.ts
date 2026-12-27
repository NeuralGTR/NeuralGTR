import { copyFileSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { execFile, execFileSync, gitArgs, programFile, spawn, spawnSync } from "./start";

describe("programs started by name (docs/operations/security.md)", () => {
  const files = ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\tools\\git.exe", "C:\\tools\\node.com", "C:\\tools\\node.exe", "project\\git.exe", ".\\git.exe", "git.exe", "\\git.exe"];
  const find = (name: string, PATH: string) => programFile(name, { Path: PATH, SystemRoot: "C:\\Windows" }, (f) => files.includes(f));

  it("on Windows are the first ones in PATH, by their full path", () => {
    expect(find("git", '"C:\\Program Files\\Git\\cmd";C:\\tools')).toBe("C:\\Program Files\\Git\\cmd\\git.exe");
    expect(find("git.exe", "C:\\none;C:\\tools\\")).toBe("C:\\tools\\git.exe");
    expect(find("node", "C:\\tools")).toBe("C:\\tools\\node.com");
    for (const PATH of ['"C:\\tools', 'C:\\tools"', "'C:\\tools'", ' "C:\\tools" ']) expect(find("git", PATH), PATH).toBe("C:\\tools\\git.exe");
  });

  it("on Windows are looked for in the PATH that the program gets, when an environment has it twice", () => {
    const env = { Path: "C:\\Program Files\\Git\\cmd", PATH: "C:\\tools" };
    expect(programFile("git", env, (f) => files.includes(f))).toBe("C:\\tools\\git.exe");
  });

  it("on Windows never come from a folder that PATH doesn't name in full", () => {
    for (const PATH of ["", ".", ";;", "project", "\\", "C:", ".\\;project"]) expect(find("git", PATH)).toBe("C:\\Windows\\System32\\git");
  });

  it("keep a path as it is", () => {
    for (const file of ["C:\\tools\\x.exe", "tools\\x.exe", "C:/tools/x"]) expect(find(file, "C:\\tools")).toBe(file);
  });
});

describe("git", () => {
  it("isn't started without its guards, whichever way", () => {
    for (const git of ["git", "git.exe", "GIT.EXE", "/usr/bin/git", "C:\\Git\\cmd\\git.exe"]) {
      expect(() => spawn(git, ["status"])).toThrow(/guards/);
      expect(() => spawnSync(git, ["status"])).toThrow(/guards/);
      expect(() => execFile(git, ["status"], () => undefined)).toThrow(/guards/);
      expect(() => execFileSync(git, ["status"])).toThrow(/guards/);
    }
    expect(() => spawnSync("git")).toThrow(/guards/);
    expect(() => promisify(execFile)("git", ["status"])).toThrow(/guards/);
  });

  it("starts with them, and what is given with it stays as it was", () => {
    expect(execFileSync("git", gitArgs(["config", "core.fsmonitor"]), { encoding: "utf8" }).trim()).toBe("false");
    const none = execFileSync("git", gitArgs(["config", "core.hooksPath"], { hooks: false }), { encoding: "utf8" }).trim();
    expect(none).toBe(path.join(process.execPath, "none"));
  });
});

describe("what is given and what comes back stay Node's own", () => {
  it("gives both outputs when awaited", async () => {
    const script = "process.stdout.write('out'); process.stderr.write('err')";
    expect(await promisify(execFile)(process.execPath, ["-e", script])).toEqual({ stdout: "out", stderr: "err" });
  });

  it("takes options behind arguments that were left out", () => {
    expect(spawnSync(process.execPath, undefined, { input: "process.stdout.write(process.env.NGTR_GIVEN)", env: { ...process.env, NGTR_GIVEN: "yes" }, encoding: "utf8" }).stdout).toBe("yes");
  });
});

describe.runIf(process.platform === "win32")("programs of an ordinary PATH", () => {
  it.each([
    ["git", gitArgs(["--version"])],
    ["git.exe", gitArgs(["--version"])],
    ["node", ["--version"]],
    ["cmd.exe", ["/d", "/c", "exit 0"]],
    ["powershell", ["-NoProfile", "-Command", "exit 0"]],
    ["pwsh", ["-NoProfile", "-Command", "exit 0"]],
    ["tar", ["--version"]],
    ["ssh", ["-V"]],
    ["where", ["git"]],
  ])("starts %s, also with a variable called Path and one with quotes", (name, args) => {
    const given = Object.entries(process.env).find(([k]) => k.toLowerCase() === "path")![1]!;
    const rest = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path"));
    const quoted = given.split(";").filter(Boolean).map((d) => `"${d.replaceAll('"', "")}"`).join(";");
    for (const env of [undefined, { ...rest, PATH: given }, { ...rest, Path: given }, { ...rest, Path: quoted }]) {
      const r = spawnSync(name, args, { cwd: tmpdir(), env, timeout: 60_000 });
      expect([r.error, r.status], `${name} ${Object.keys(env ?? {}).find((k) => /^path$/i.test(k))}`).toEqual([undefined, 0]);
    }
  });

  it.each(["npm", "npm.cmd", "npx"])("starts %s through a shell", (name) => {
    expect(spawnSync(name, ["--version"], { cwd: tmpdir(), shell: true, timeout: 60_000 }).status).toBe(0);
  });

  it("finds what is a link that can't be followed, as Store apps are", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ngtr-alias-"));
    try {
      symlinkSync(path.join(dir, "gone.exe"), path.join(dir, "alias.exe"), "file");
      expect(programFile("alias", { PATH: dir })).toBe(path.join(dir, "alias.exe"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.runIf(process.platform === "win32")("a program in the folder it would start in", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ngtr-start-"));
    copyFileSync(path.join(process.env.SystemRoot!, "System32", "whoami.exe"), path.join(dir, "ngtr-probe.exe"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

  it("isn't started by its name, with or without a shell, and is by its path", () => {
    for (const name of ["ngtr-probe", "ngtr-probe.exe"]) {
      expect(spawnSync(name, [], { cwd: dir }).error).toMatchObject({ code: "ENOENT" });
      expect(spawnSync(name, [], { cwd: dir, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH } }).error).toMatchObject({ code: "ENOENT" });
      expect(spawnSync(name, [], { cwd: dir, shell: true }).status).not.toBe(0);
    }
    expect(spawnSync(path.join(dir, "ngtr-probe.exe"), [], { cwd: dir }).status).toBe(0);
  });
});
