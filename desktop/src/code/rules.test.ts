import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  appContainerArgs,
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

describe("the Windows sandbox's arguments", () => {
  const home = "C:\\Users\\ana";
  const env = {
    SystemRoot: "C:\\Windows",
    ProgramFiles: "C:\\Program Files",
    PATH: [
      "C:\\Windows\\system32",
      "C:\\Program Files\\Git\\cmd",
      "C:\\Users\\ana\\AppData\\Roaming\\npm",
      '"C:\\Users\\ana\\.cargo\\bin"',
      "C:\\Users\\ana",
      "C:\\Users",
      "C:\\Users\\ana\\.ssh\\bin",
      "C:\\Users\\ana\\.aws",
      "D:\\tools",
      "relative\\bin",
      "",
      "c:\\users\\ana\\appdata\\roaming\\npm",
    ].join(";"),
  };
  it.each([
    [
      "a project's commands, offline",
      { write: ["C:\\p", "C:\\repo\\.git"], network: false, home },
      ["cmd.exe", "/d", "/s", "/c", "npm test"],
      ["--write", "C:\\p", "--write", "C:\\repo\\.git", "--read", "C:\\Users\\ana\\AppData\\Roaming\\npm", "--read", "C:\\Users\\ana\\.cargo\\bin", "--read", "D:\\tools", "--", "cmd.exe", "/d", "/s", "/c", "npm test"],
    ],
    [
      "with the network, and the program's own folder",
      { write: ["C:\\p"], network: true, home },
      ["C:\\Users\\ana\\go\\bin\\gopls.exe"],
      ["--network", "--write", "C:\\p", "--read", "C:\\Users\\ana\\AppData\\Roaming\\npm", "--read", "C:\\Users\\ana\\.cargo\\bin", "--read", "D:\\tools", "--read", "C:\\Users\\ana\\go\\bin", "--", "C:\\Users\\ana\\go\\bin\\gopls.exe"],
    ],
  ])("%s: never system folders, the home folder or above it, private paths or relative folders", (_, policy, argv, want) => {
    expect(appContainerArgs(policy, argv, env)).toEqual(want);
  });

  it("refuses a policy that may write anywhere", () => {
    expect(() => appContainerArgs({ write: "anywhere", network: true, home }, ["x"], env)).toThrow(/can't run a command that may write anywhere/);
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
    ["code:terminal-open", { project: "p" }, false],
    ["code:set-sandbox", { project: "p", on: false }, false],
    ["code:set-network", { project: "p", on: true }, false],
    ["code:add-project", {}, false],
    ["code:remove-project", { project: "p" }, false],
    ["code:reveal", { project: "p" }, false],
    ["code:skill-save", { project: "p" }, false],
    ["code:hooks-save-user", { hooks: [] }, false],
    ["code:mcp-save-user", { servers: [] }, false],
    ["computer:tool", { name: "run_command" }, false],
    ["code:abort", { callId: "x" }, false],
    ["account:sign-out", {}, false],
  ])("%s %j -> %s", (channel, arg, want) => {
    expect(remoteCallAllowed(channel, arg)).toBe(want);
  });
});
