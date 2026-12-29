import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { EDITORS, editorLaunch, findEditor, onPath, openInEditor } from "./editors";

const vscode = EDITORS.find((e) => e.id === "vscode")!;
const zed = EDITORS.find((e) => e.id === "zed")!;

describe("opening in your editor", () => {
  it("finds an editor's command on PATH, with Windows' endings", () => {
    const bin = mkdtempSync(path.join(os.tmpdir(), "editors-"));
    writeFileSync(path.join(bin, "code"), "#!/bin/sh\n");
    chmodSync(path.join(bin, "code"), 0o755);
    // Named as PATHEXT spells it: Windows ignores case, but the Linux runner's disk does not.
    writeFileSync(path.join(bin, "cursor.CMD"), "@echo off\n");
    expect(onPath("code", { PATH: bin }, "linux")).toBe(path.join(bin, "code"));
    expect(onPath("cursor", { PATH: bin, PATHEXT: ".EXE;.CMD" }, "win32")?.toLowerCase()).toBe(path.join(bin, "cursor.cmd").toLowerCase());
    expect(onPath("zed", { PATH: bin }, "linux")).toBeNull();
    expect(findEditor(vscode, "linux", { PATH: bin })).toBe(path.join(bin, "code"));
    // Xcode has no command: only its app bundle on macOS.
    expect(findEditor(EDITORS.find((e) => e.id === "xcode")!, "linux", { PATH: bin })).toBeNull();
  });

  it.each([
    ["macOS: the app, the path", vscode, "/Applications/Visual Studio Code.app", "/p/a.ts", 12, "darwin", { file: "open", args: ["-a", "/Applications/Visual Studio Code.app", "/p/a.ts"] }],
    ["a line where the editor takes one", vscode, "/usr/bin/code", "/p/a.ts", 12, "linux", { file: "/usr/bin/code", args: ["--goto", "/p/a.ts:12"] }],
    ["no line where it doesn't", zed, "/usr/bin/zed", "/p/a.ts", 12, "linux", { file: "/usr/bin/zed", args: ["/p/a.ts"] }],
    ["a folder", vscode, "/usr/bin/code", "/p", null, "linux", { file: "/usr/bin/code", args: ["/p"] }],
    ["a program on Windows", zed, "C:\\Zed\\zed.exe", "C:\\p", null, "win32", { file: "C:\\Zed\\zed.exe", args: ["C:\\p"] }],
  ] as const)("%s", (_n, e, at, target, line, platform, want) => expect(editorLaunch(e, at, target, line, platform)).toMatchObject(want));

  // On macOS the system's `open` starts the user's own app, so there only its arguments are looked at, above.
  it.skipIf(process.platform === "darwin")("starts the editor's command with the file and its line, whatever is in the path", async () => {
    const bin = path.join(mkdtempSync(path.join(os.tmpdir(), "editors-")), "My & editors");
    mkdirSync(bin);
    // A stand-in for VS Code's command, which writes down what it was given.
    const [said, script] = [path.join(bin, "said.json"), path.join(bin, "stand-in.mjs")];
    writeFileSync(script, `import { renameSync, writeFileSync } from "node:fs";\nconst to = ${JSON.stringify(said)};\nwriteFileSync(to + ".new", JSON.stringify(process.argv.slice(2)));\nrenameSync(to + ".new", to);\n`);
    if (process.platform === "win32") writeFileSync(path.join(bin, "code.cmd"), `@echo off\r\n"${process.execPath}" "%~dp0stand-in.mjs" %*\r\n`);
    else {
      writeFileSync(path.join(bin, "code"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      chmodSync(path.join(bin, "code"), 0o755);
    }
    vi.stubEnv("PATH", bin + path.delimiter + process.env.PATH);
    try {
      const file = path.join(bin, "it's 100% (new) & $HOME.ts");
      await openInEditor("vscode", file, 12);
      await vi.waitFor(() => expect(existsSync(said)).toBe(true), { timeout: 10_000 });
      expect(JSON.parse(readFileSync(said, "utf8"))).toEqual(["--goto", `${file}:12`]);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 15_000);
});
