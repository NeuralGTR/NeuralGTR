import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  PRIVATE_HOME_PATHS,
  SCRATCH_DIR,
  ToolError,
  approvalText,
  bwrapArgs,
  openableUrl,
  remoteCallAllowed,
  canPreview,
  computerPath,
  computerPolicy,
  mcpPolicy,
  isPrivatePath,
  networkBlocked,
  clip,
  commandEnv,
  nextScratchName,
  numberLines,
  projectFolderAllowed,
  replaceExact,
  resolveInside,
  projectPolicy,
  seatbeltProfile,
  flatpakSpawnArgs,
  shellArgv,
  verbatimArgs,
  windowsSandboxArgs,
} from "./rules";

describe("opening files from Code", () => {
  it("opens pages, images, PDFs and text only", () => {
    for (const f of ["index.html", "a/B.HTM", "logo.svg", "shot.png", "doc.pdf", "notes.md", "log.txt"]) expect(canPreview(f)).toBe(true);
    for (const f of ["run.command", "x.sh", "App.app", "s.terminal", "main.py", "app.js", "Makefile", "x.html.command"]) expect(canPreview(f)).toBe(false);
  });
});

describe("paths", () => {
  const root = "/Users/me/proj";
  it("keeps tools inside the project", () => {
    expect(resolveInside(root, "src/a.ts")).toBe("/Users/me/proj/src/a.ts");
    expect(resolveInside(root, ".")).toBe(root);
    expect(resolveInside(root, "/Users/me/proj/x")).toBe("/Users/me/proj/x");
    expect(() => resolveInside(root, "../other/x")).toThrow(ToolError);
    expect(() => resolveInside(root, "/etc/passwd")).toThrow(ToolError);
    expect(() => resolveInside(root, "/Users/me/proj2/x")).toThrow(ToolError);
    expect(() => resolveInside(root, "a\0b")).toThrow(ToolError);
  });
  it("refuses the home folder, the disk and system folders as projects", () => {
    expect(projectFolderAllowed("/Users/me/proj", "/Users/me")).toBe(true);
    expect(projectFolderAllowed("/Users/me", "/Users/me")).toBe(false);
    expect(projectFolderAllowed("/", "/Users/me")).toBe(false);
    expect(projectFolderAllowed("/System/Library", "/Users/me")).toBe(false);
    expect(projectFolderAllowed("/usr/local/src", "/Users/me")).toBe(false);
  });
  it("names folder-less projects Untitled N, in an allowed folder the sandbox can read", () => {
    expect(nextScratchName([])).toBe("Untitled 1");
    expect(nextScratchName(["Untitled 1", "untitled 2", "notes"])).toBe("Untitled 3");
    const dir = `/Users/me/${SCRATCH_DIR}/Untitled 1`;
    expect(projectFolderAllowed(dir, "/Users/me")).toBe(true);
    expect(PRIVATE_HOME_PATHS.some((p) => SCRATCH_DIR === p || SCRATCH_DIR.startsWith(p + "/"))).toBe(false);
  });
});

describe("sandbox", () => {
  it("allows writes only in the project and temp, hides secrets, and blocks the network by default", () => {
    const p = seatbeltProfile(projectPolicy({ root: "/Users/me/proj", home: "/Users/me", tmp: ["/private/tmp"], network: false }));
    expect(p).toContain("(deny file-write*)");
    expect(p).toContain('(subpath "/Users/me/proj")');
    expect(p).toContain('(subpath "/private/tmp")');
    expect(p).toContain('(subpath "/Users/me/.ssh")');
    expect(p).toContain("(deny network*");
    for (const s of PRIVATE_HOME_PATHS) expect(p).toContain(path.join("/Users/me", s));
    const open = seatbeltProfile(projectPolicy({ root: "/Users/me/proj", home: "/Users/me", tmp: [], network: true }));
    expect(open).not.toContain("deny network");
  });
  it("hides both apps' data and what the app's web view keeps, under the names they are packaged with and those of 0.7.0", () => {
    const stage = readFileSync(new URL("../../../app/packaging/stage.mjs", import.meta.url), "utf8");
    const named = (what: string) => new RegExp(`^export const ${what} = "([^"]+)";$`, "m").exec(stage)![1];
    const [shown, own, program] = [named("NAME"), named("OWN"), named("PROGRAM")];
    const [, linuxId, id] = /^export const ID = process\.platform === "linux" \? "([^"]+)" : "([^"]+)";$/m.exec(stage)!;
    const home = path.resolve("/home/me");
    const hidden = [
      ...["NeuralGTR", own, "NeuralGTR Native"].flatMap((n) => [`Library/Application Support/${n}/chats.db`, `.config/${n}/chats.db`, `AppData/Roaming/${n}/chats.db`]),
      ...["WebKit", "HTTPStorages", "Caches"].map((d) => `Library/${d}/${id}/Cookies.binarycookies`),
      // On Linux and Windows the web view names its folder after the program.
      ...[program, "neuralgtr-native"].flatMap((n) => [`.local/share/${n}/web/00/cookies`, `AppData/Local/${n}/web/00/EBWebView/Default/Network/Cookies`]),
      ...["com.neuralgtr.desktop", linuxId, "com.neuralgtr.native"].map((app) => `.var/app/${app}/config/NeuralGTR/chats.db`),
    ];
    for (const p of hidden) expect(isPrivatePath(path.join(home, p), home), p).toBe(true);
    expect(isPrivatePath(path.join(home, ".neuralgtr/handover/door.json"), home)).toBe(true);
    // The installed program is no secret: the Windows sandbox grants whole folders, and none may hold one.
    expect(isPrivatePath(path.join(home, "AppData/Local/Programs", shown), home)).toBe(false);
  });
  it("gives bubblewrap the same policy: read-only system, the write folders on top, secrets covered, no network", () => {
    const home = "/home/me";
    const present: Record<string, "dir" | "file"> = { "/home/me/proj": "dir", "/tmp": "dir", "/home/me/.ssh": "dir", "/home/me/.netrc": "file", "/home/me/.npm": "dir" };
    const kind = (p: string) => present[p] ?? null;
    const at = (args: string[], ...seq: string[]) => args.findIndex((_, i) => seq.every((x, j) => args[i + j] === x));
    const cases = [
      { name: "project", policy: projectPolicy({ root: "/home/me/proj", home, tmp: ["/tmp", "/private/tmp"], network: false }), base: "--ro-bind", net: false, writable: ["/home/me/proj", "/tmp"] },
      { name: "project with network", policy: projectPolicy({ root: "/home/me/proj", home, tmp: [], network: true }), base: "--ro-bind", net: true, writable: ["/home/me/proj"] },
      { name: "mcp", policy: mcpPolicy({ root: "/home/me/proj", home, tmp: ["/tmp"] }), base: "--ro-bind", net: true, writable: ["/home/me/proj", "/tmp", "/home/me/.npm"] },
      { name: "computer", policy: computerPolicy(home), base: "--bind", net: true, writable: [] },
    ];
    for (const c of cases) {
      const args = bwrapArgs(c.policy, kind);
      expect(at(args, c.base, "/", "/"), c.name).toBeGreaterThanOrEqual(0);
      expect(args.includes("--unshare-net"), c.name).toBe(!c.net);
      for (const w of c.writable) expect(at(args, "--bind", w, w), `${c.name} ${w}`).toBeGreaterThan(at(args, c.base, "/", "/"));
      // Missing folders are left out (a bind of a missing path fails the whole command).
      expect(args, c.name).not.toContain("/private/tmp");
      // Secrets come last, so they win over a writable folder that holds them.
      const ssh = at(args, "--tmpfs", "/home/me/.ssh");
      expect(ssh, c.name).toBeGreaterThan(Math.max(...c.writable.map((w) => at(args, "--bind", w, w)), at(args, c.base, "/", "/")));
      expect(at(args, "--ro-bind", "/dev/null", "/home/me/.netrc"), c.name).toBeGreaterThan(0);
      expect(args, c.name).not.toContain("/home/me/.aws");
    }
  });
  it("escapes quotes in folder names", () => {
    expect(seatbeltProfile(projectPolicy({ root: '/a/"b', home: "/h", tmp: [], network: false }))).toContain('(subpath "/a/\\"b")');
  });
  it("gives commands no app secrets", () => {
    const env = commandEnv({ PATH: "/usr/bin", HOME: "/h", NEURALGTR_API_KEY: "secret", OPENAI_API_KEY: "k" }, "/p");
    expect(env.NEURALGTR_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.HOME).toBe("/h");
    expect(env.PATH.split(":")[0]).toBe("/usr/bin");
    expect(env.PATH).toContain("/opt/homebrew/bin");
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
  });
});

describe("sandbox on Windows", () => {
  const platform = process.platform;
  afterEach(() => Object.defineProperty(process, "platform", { value: platform }));
  const home = "C:\\Users\\me";
  const sys = "C:\\Windows";
  const flags = (args: string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));

  it("writes only the policy's folders, runs offline commands as the sandbox account, and has no write-anywhere sandbox", () => {
    const cases = [
      { name: "project", policy: projectPolicy({ root: "C:\\dev\\proj", home, tmp: [], network: false }), write: ["C:\\dev\\proj"], offline: true },
      { name: "worktree", policy: projectPolicy({ root: "C:\\wt", home, tmp: [], network: true, write: ["C:\\dev\\proj\\.git"] }), write: ["C:\\wt", "C:\\dev\\proj\\.git"], offline: false },
      { name: "mcp", policy: mcpPolicy({ root: "C:\\dev\\proj", home, tmp: [] }), write: ["C:\\dev\\proj", "C:\\Users\\me\\AppData\\Local\\npm-cache"], offline: false },
    ];
    for (const c of cases) {
      const args = windowsSandboxArgs(c.policy, "", sys);
      for (const w of c.write) expect(flags(args, "--write"), c.name).toContain(w);
      // Network off is the helper's --no-network (the sandbox account); there is no option that turns it on.
      expect(args.filter((a) => a.startsWith("--n")), c.name).toEqual(c.offline ? ["--no-network"] : []);
      expect(flags(args, "--read-file"), c.name).toEqual(["C:\\Users\\me\\.gitconfig"]);
    }
    expect(() => windowsSandboxArgs(computerPolicy(home), "", sys)).toThrow(ToolError);
  });

  it("lets commands read the tools on PATH, never the home folder, a drive, the system or a secret", () => {
    const pathEnv = [
      "C:\\Windows\\system32",
      "C:\\Program Files\\Git\\cmd",
      `"C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Python313\\Scripts"`,
      "C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Python313\\",
      "C:\\Users\\me\\.cargo\\bin",
      "C:\\Users\\me",
      "C:\\Users\\me\\bin",
      "D:\\",
      "D:\\tools",
      "C:\\Users\\me\\.ssh\\bin",
      "relative\\bin",
      "",
    ].join(";");
    const read = flags(windowsSandboxArgs(projectPolicy({ root: "C:\\p", home, tmp: [], network: false }), pathEnv, sys), "--read");
    expect(read).toEqual([
      "C:\\Program Files\\Git",
      "C:\\Users\\me\\AppData\\Local\\Programs\\Python\\Python313",
      // .cargo holds the registry credentials, so only its bin folder.
      "C:\\Users\\me\\.cargo\\bin",
      // ~/bin's folder above is the home folder itself.
      "C:\\Users\\me\\bin",
      "D:\\tools",
    ]);
  });

  it("runs shell commands in cmd.exe with the command passed as typed", () => {
    const cs = "C:\\Windows\\System32\\cmd.exe";
    const argv = shellArgv('echo "hi" && dir', "win32", cs);
    expect(argv).toEqual([cs, "/d", "/s", "/c", 'echo "hi" && dir']);
    expect(verbatimArgs(argv)).toEqual(["/d", "/s", "/c", '"echo "hi" && dir"']);
    expect(shellArgv("ls", "linux", cs)).toEqual(["/bin/bash", "-c", "ls"]);
  });

  it("gives Windows commands the system's variables and a Windows PATH, still without app secrets", () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    const env = commandEnv({ Path: "C:\\Windows;C:\\Git\\cmd", SystemRoot: "C:\\Windows", USERPROFILE: home, NEURALGTR_API_KEY: "secret", TEMP: "C:\\t" }, "C:\\p");
    expect(env.PATH).toBe("C:\\Windows;C:\\Git\\cmd");
    expect(env.SystemRoot).toBe("C:\\Windows");
    expect(env.USERPROFILE).toBe(home);
    expect(env.TEMP).toBe("C:\\t");
    expect(env.NEURALGTR_API_KEY).toBeUndefined();
    expect(env.TERM).toBeUndefined();
  });
});

describe("Flatpak", () => {
  it("runs programs on the computer with exactly the command's environment, ending with the app's side", () => {
    expect(flatpakSpawnArgs("git", ["status", "--short"], "/home/me/p", { PATH: "/usr/bin", CI: "1" })).toEqual([
      "--host",
      "--watch-bus",
      "--clear-env",
      "--directory=/home/me/p",
      "--env=PATH=/usr/bin",
      "--env=CI=1",
      "git",
      "status",
      "--short",
    ]);
  });
});

describe("text", () => {
  it("numbers lines and says where to read on", () => {
    expect(numberLines("a\nb\nc", 2, 1)).toBe("2\tb\n[1 more lines; read on with offset 3]");
    expect(numberLines("a\nb")).toBe("1\ta\n2\tb");
  });
  it("cuts long output, keeping both ends", () => {
    const out = clip("x".repeat(100) + "END", 50);
    expect(out.endsWith("END")).toBe(true);
    expect(out).toContain("characters cut");
    expect(clip("short", 50)).toBe("short");
  });
  it("replaces exact, unique text only", () => {
    expect(replaceExact("a b a", "b", "c")).toBe("a c a");
    expect(() => replaceExact("a b a", "a", "c")).toThrow(/2 times/);
    expect(replaceExact("a b a", "a", "c", true)).toBe("c b c");
    expect(() => replaceExact("abc", "x", "y")).toThrow(/not found/);
    expect(() => replaceExact("abc", "", "y")).toThrow(ToolError);
    // $ patterns in the new text are kept literally.
    expect(replaceExact("x", "x", "$&$1")).toBe("$&$1");
    // The same text on both sides is an edit already made: no change, not a failure (a missing one still fails).
    expect(replaceExact("a b a", "b", "b")).toBe("a b a");
    expect(replaceExact("a b a", "a", "a")).toBe("a b a");
    expect(() => replaceExact("abc", "x", "x")).toThrow(/not found/);
  });

  it("forgives the slips models make when the match is still unique", () => {
    const file = "function a() {\n    return 1;\n}\n\nfunction b() {\n    return 2;\n}\n";
    // Line numbers copied from read_file.
    expect(replaceExact(file, "2\t    return 1;", "2\t    return 10;")).toContain("    return 10;\n}\n\nfunction b");
    // Different indentation: the new text takes the file's.
    expect(replaceExact(file, "  return 2;\n}", "  return 20;\n}")).toBe(file.replace("    return 2;", "    return 20;"));
    // Trailing spaces and tabs vs spaces.
    expect(replaceExact(file, "function a() {   \n\treturn 1;", "function a() {\n    return 11;")).toContain("return 11;");
    // \n written as an escape.
    expect(replaceExact(file, "return 2;\\n}", "return 22;\\n}")).toContain("    return 22;\n}");
    // CRLF file, LF old_string.
    expect(replaceExact("a\r\nb\r\nc\r\n", "a\nb", "a\nB")).toBe("a\r\nB\r\nc\r\n");
    // Ambiguous loose matches are refused, not guessed.
    expect(() => replaceExact("  x = 1\n\tx = 1\n", "x = 1", "x = 2")).toThrow(/2 times/);
    expect(() => replaceExact("if (a) {\n  go();\n}\nif (a) {\n    go();\n}\n", "if (a) {\n go();", "if (b) {\n go();")).toThrow(/not found/);
  });

  it("shows the closest lines when nothing matches", () => {
    const file = "import x from 'y';\n\nexport function getPosts(dir) {\n  return read(dir);\n}\n";
    expect(() => replaceExact(file, "export function getPosts(folder) {", "z")).toThrow(/closest lines[\s\S]*3\texport function getPosts\(dir\)/);
  });
});

it("has a home folder to test against", () => expect(os.homedir()).toBeTruthy());

describe("network off", () => {
  it("names a failure the blocked network caused, not other failures", () => {
    expect(networkBlocked("curl -s https://registry.npmjs.org/react -o x; echo exit=$?", "exit=6\n[exit code 1]", true)).toBe(true);
    expect(networkBlocked("make", "fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", true)).toBe(true);
    expect(networkBlocked("npm view react version", "(no output)\n[timed out after 30 s]", true)).toBe(true);
    expect(networkBlocked("pip3 install requests", "NameResolutionError(...)", true)).toBe(true);
    expect(networkBlocked("npm test", "1 failing\n[exit code 1]", true)).toBe(false);
    expect(networkBlocked("grep -r 'https://' src", "[exit code 1]", true)).toBe(false);
    expect(networkBlocked("npx vitest run", "1 failed\n[exit code 1]", true)).toBe(false);
    expect(networkBlocked("curl https://x.org", "ok", false)).toBe(false);
  });
});

describe("computer access", () => {
  const home = "/Users/me";
  it("takes full paths and ~ only", () => {
    expect(computerPath("~", home)).toBe("/Users/me");
    expect(computerPath("~/Documents/a.txt", home)).toBe("/Users/me/Documents/a.txt");
    expect(computerPath("/tmp/../etc/hosts", home)).toBe("/etc/hosts");
    expect(() => computerPath("notes.txt", home)).toThrow(ToolError);
    expect(() => computerPath("", home)).toThrow(ToolError);
    expect(() => computerPath("/a\0b", home)).toThrow(ToolError);
  });

  it("never reaches keys and credentials", () => {
    expect(isPrivatePath("/Users/me/.ssh/id_ed25519", home)).toBe(true);
    expect(isPrivatePath("/Users/me/.ssh", home)).toBe(true);
    expect(isPrivatePath("/Users/me/Library/Application Support/NeuralGTR/x", home)).toBe(true);
    expect(isPrivatePath("/Users/me/.sshfoo", home)).toBe(false);
    expect(isPrivatePath("/Users/me/Documents/a.txt", home)).toBe(false);
  });

  it.skipIf(process.platform !== "darwin")("keeps sandboxed and computer commands from both apps' data, also from a copy that waits in it", () => {
    const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-home-")));
    try {
      const apps = path.join(base, "Library/Application Support");
      const copy = path.join(apps, "NeuralGTR", "handover-copy", "copy");
      const theirs = [copy, path.join(apps, "NeuralGTR", "chats"), path.join(apps, "NeuralGTR Native", "chats.db"), path.join(apps, "NeuralGTR Desktop", "chats.db")];
      const free = path.join(apps, "Other", "notes");
      for (const f of [...theirs, free]) {
        mkdirSync(path.dirname(f), { recursive: true });
        writeFileSync(f, "what is in it");
      }
      expect(theirs.map((f) => isPrivatePath(f, base))).toEqual([true, true, true, true]);
      for (const policy of [computerPolicy(base), projectPolicy({ root: path.join(base, "p"), home: base, tmp: [], network: false })]) {
        const said = (command: string) => spawnSync("/usr/bin/sandbox-exec", ["-p", seatbeltProfile(policy), "/bin/sh", "-c", command], { encoding: "utf8" }).stdout;
        expect(said(`cat "${free}"`)).toBe("what is in it");
        for (const f of theirs) expect(said(`cat "${f}"; ls "${path.dirname(f)}"; cp "${f}" "${base}/out" && cat "${base}/out"; ln "${f}" "${base}/link" && cat "${base}/link"`)).toBe("");
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("lets commands write and use the network, but not touch secrets", () => {
    const p = seatbeltProfile(computerPolicy(home));
    expect(p).toContain("(allow default)");
    expect(p).toContain('(deny file-read* file-write* (subpath "/Users/me/.ssh")');
    expect(p).not.toContain("network");
    expect(p).not.toContain("(deny file-write*)");
  });

  it("says exactly what will run", () => {
    expect(approvalText("run_terminal", { command: "brew install jq" }, "/Users/me").detail).toContain("brew install jq");
    expect(approvalText("write_computer_file", { content: "a\nb" }, "/Users/me/x.txt").detail).toContain("2 lines");
  });
});

describe("desktop extras", () => {
  it("opens only plain http(s) pages", () => {
    expect(openableUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(openableUrl("file:///etc/passwd")).toBeNull();
    expect(openableUrl("javascript:alert(1)")).toBeNull();
    expect(openableUrl("https://user:pw@example.com")).toBeNull();
    expect(openableUrl("not a url")).toBeNull();
  });
  it("says what each extra does in the dialog", () => {
    expect(approvalText("open_url", { url: "https://example.com" }, "").detail).toBe("https://example.com");
    expect(approvalText("take_screenshot", {}, "").message).toContain("screenshot");
    expect(approvalText("read_clipboard", {}, "").message).toContain("clipboard");
  });
});

describe("calls from a paired device with full access", () => {
  it.each([
    ["code:projects", undefined, true],
    ["code:worktree-merge", { project: "w1" }, true],
    ["code:tool", { project: "p", name: "git_diff", args: {} }, true],
    ["code:tool", { project: "p", name: "run_command", args: { command: "ls" } }, false],
    ["code:tool", { project: "p", name: "edit_file", args: {} }, false],
    ["code:tool", { project: "p" }, false],
    ["code:terminal-input", { project: "p", line: "ls" }, false],
    ["code:terminal-keys", { project: "p", data: "\r" }, false],
    ["code:terminal-resize", { project: "p", cols: 80, rows: 24 }, false],
    ["code:terminal-open", { project: "p" }, false],
    ["code:set-sandbox", { project: "p", on: false }, false],
    ["code:set-network", { project: "p", on: true }, false],
    ["code:add-project", {}, false],
    ["code:remove-project", { project: "p" }, false],
    ["code:reveal", { project: "p" }, false],
    ["code:skill-save", { project: "p" }, false],
    ["code:catalog-add", { url: "https://x.example/index.json" }, false],
    ["code:catalog-refresh", { url: "https://x.example/index.json" }, false],
    ["code:hooks-save-user", { hooks: [] }, false],
    ["code:mcp-save-user", { servers: [] }, false],
    ["code:mcp-place", { name: "github", place: "account-signin" }, false],
    ["computer:tool", { name: "run_command" }, false],
    ["code:abort", { callId: "x" }, false],
    ["account:set-feature", { feature: "sync", on: true }, false],
  ])("%s %j -> %s", (channel, arg, want) => {
    expect(remoteCallAllowed(channel, arg)).toBe(want);
  });
});
