import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { environmentFor, execFile, execFileSync, gitArgs, programFile, spawn, spawnSync, windowsLaunch, withoutShim } from "./start";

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

describe("Windows PowerShell started from PowerShell 7", () => {
  const env = { Path: "C:\\x", PSModulePath: "C:\\Program Files\\PowerShell\\7\\Modules" };

  it("isn't told of that one's modules, and no other program loses the variable", () => {
    for (const file of ["C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "PowerShell"]) expect(environmentFor(file, env, { ...env }), file).toEqual({ Path: "C:\\x" });
    for (const file of ["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "C:\\x\\not-powershell.exe", "node"]) expect(environmentFor(file, env, { ...env }), file).toBe(env);
  });

  it("keeps modules that were named for this start alone", () => {
    for (const inherited of [{}, { PSMODULEPATH: "C:\\others" }]) expect(environmentFor("powershell.exe", env, inherited)).toBe(env);
  });

  it.runIf(process.platform === "win32")("has the commands that the app asks it for", async () => {
    const root = path.join(process.env.ProgramFiles!, "PowerShell", "7", "Modules");
    const args = ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Windows.Forms; (Get-CimInstance Win32_OperatingSystem).Caption"];
    vi.stubEnv("PSModulePath", root);
    try {
      for (const env of [undefined, { ...process.env }]) expect(spawnSync("powershell", args, { env, encoding: "utf8", timeout: 60_000 }).stdout).toMatch(/Windows/);
      // As the app does: with a callback, and options that name no environment, or none at all.
      const said = await new Promise((resolve) => execFile("powershell.exe", args, (error, out) => resolve(error ?? out)));
      expect(said).toMatch(/Windows/);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 180_000);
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

describe("starting a .cmd on Windows", () => {
  it("runs an .exe as it is", () => {
    expect(windowsLaunch("C:\\x\\aider.exe", ["--model", "openai/m"], "cmd.exe")).toEqual({ file: "C:\\x\\aider.exe", args: ["--model", "openai/m"], verbatim: false });
  });

  it("quotes every argument and escapes cmd.exe's characters twice for npm's shims", () => {
    const r = windowsLaunch("C:\\npm\\codex.cmd", ["-c", 'model="a&b"'], "C:\\Windows\\cmd.exe");
    expect(r.file).toBe("C:\\Windows\\cmd.exe");
    expect(r.verbatim).toBe(true);
    expect(r.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    // The quote inside is escaped for the program (\"), and & and " can't end the command in either of cmd's passes.
    expect(r.args[3]).toBe('"C:\\npm\\codex.cmd ^^^"-c^^^" ^^^"model=\\^^^"a^^^&b\\^^^"^^^""');
  });

  it("escapes what cmd.exe reads in the program's path", () => {
    expect(windowsLaunch("C:\\a b & %PATH%=(c)\\x.cmd", [], "cmd.exe").args[3]).toBe('"C:\\a^ b^ ^&^ ^%PATH^%^=^(c^)\\x.cmd"');
  });
});

/** What npm 11 writes for an installed program. */
const shim = (script: string) =>
  ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "", 'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "", `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script}" %*`, ""].join("\r\n");

describe("a folder with a space, an & and a %", () => {
  let dir: string;
  const hard = ["a b", "&", "%PATH%", "^", 'say "hi"', "c:\\d\\", "x=1;y,z", "(!)"];
  const SAYS = "process.stdout.write(JSON.stringify(process.argv.slice(2)))";
  beforeEach(() => {
    dir = path.join(mkdtempSync(path.join(tmpdir(), "ngtr-hard-")), "a & b %PATH% 100%");
    mkdirSync(path.join(dir, "bin"), { recursive: true });
    writeFileSync(path.join(dir, "says.js"), SAYS);
  });
  afterEach(() => rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 5 }));

  it("npm's file for a program there is started as Node with its script", () => {
    const at = path.join(dir, "bin", "says.cmd");
    writeFileSync(at, shim("..\\says.js"));
    expect(withoutShim(at, ["--x"], { PATH: "", SystemRoot: "C:\\Windows" }).slice(1)).toEqual([path.join(dir, "says.js"), "--x"]);
    // One that also sets variables, one for a script that isn't there, and another program's own file stay as they are.
    for (const text of [`@SET A=1\r\n${shim("..\\says.js")}`, shim("..\\gone.js"), '@echo off\r\n"%~dp0..\\Code.exe" "%~dp0..\\cli.js" %*\r\n']) {
      writeFileSync(at, text);
      expect(withoutShim(at, ["--x"])).toEqual([at, "--x"]);
    }
  });

  it.runIf(process.platform === "win32")("gives a .cmd there each argument as it was, npm's and any other", async () => {
    const at = path.join(dir, "bin", "says.cmd");
    for (const text of [shim("..\\says.js"), `@echo off\r\n"${process.execPath}" "%~dp0..\\says.js" %*\r\n`]) {
      writeFileSync(at, text);
      expect(spawnSync(at, hard, { cwd: dir, encoding: "utf8" }).stdout, text).toBe(JSON.stringify(hard));
      expect((await promisify(execFile)(at, hard)).stdout, text).toBe(JSON.stringify(hard));
      expect(spawnSync(at, { cwd: dir, encoding: "utf8" }).stdout, text).toBe("[]");
    }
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
    // Told where to look, as it doesn't read quotes in PATH itself.
    ["where", [`${process.env.SystemRoot}\\System32:where.exe`]],
  ])("starts %s, also with a variable called Path and one with quotes", (name, args) => {
    const given = Object.entries(process.env).find(([k]) => k.toLowerCase() === "path")![1]!;
    const rest = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "path"));
    const quoted = given.split(";").filter(Boolean).map((d) => `"${d.replaceAll('"', "")}"`).join(";");
    for (const env of [undefined, { ...rest, PATH: given }, { ...rest, Path: given }, { ...rest, Path: quoted }]) {
      const r = spawnSync(name, args, { cwd: tmpdir(), env, timeout: 60_000 });
      expect([r.error, r.status], `${name} ${Object.keys(env ?? {}).find((k) => /^path$/i.test(k))}`).toEqual([undefined, 0]);
    }
  });

  it("starts npm.cmd without a shell", () => {
    expect(spawnSync("npm.cmd", ["--version"], { cwd: tmpdir(), encoding: "utf8", timeout: 60_000 }).stdout).toMatch(/^\d+\./);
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
