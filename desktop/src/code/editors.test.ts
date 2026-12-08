import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { EDITORS, editorLaunch, findEditor, onPath } from "./editors";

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
    ["a .cmd on Windows, through cmd.exe, quoted whole", vscode, "C:\\VS Code\\bin\\code.cmd", "C:\\p q\\a.ts", 3, "win32", { args: ["/d", "/s", "/c", '""C:\\VS Code\\bin\\code.cmd" "--goto" "C:\\p q\\a.ts:3""'], verbatim: true }],
    ["an .exe on Windows, directly", zed, "C:\\Zed\\zed.exe", "C:\\p", null, "win32", { file: "C:\\Zed\\zed.exe", args: ["C:\\p"] }],
  ] as const)("%s", (_n, e, at, target, line, platform, want) => expect(editorLaunch(e, at, target, line, platform)).toMatchObject(want));
});
