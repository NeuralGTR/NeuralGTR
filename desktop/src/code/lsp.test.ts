import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { Framer, diagnoseFile, diagnosticsNote, encodeMessage, pickLanguageServer, stopLanguageServers, transition, type Diagnostic, type LspEvent, type LspState } from "./lsp.js";

const project = (files: Record<string, string>) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-lsp a & b %PATH% "));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
    if (rel.includes(".bin/")) chmodSync(path.join(root, rel), 0o755);
  }
  return root;
};
const roots: string[] = [];
afterAll(async () => {
  stopLanguageServers();
  // Not rmSync: the servers are asked to end meanwhile, and Windows deletes no folder that one still runs in.
  for (const r of roots) await rm(r, { recursive: true, force: true, maxRetries: 10 });
});

describe("framing", () => {
  it("splits messages however the stream is cut", () => {
    const bytes = Buffer.concat([encodeMessage({ id: 1, result: "é" }), Buffer.from("Content-Length: 3\r\n\r\nnot"), encodeMessage({ method: "x" })]);
    for (const cut of [1, 7, 20, bytes.length - 1]) {
      const f = new Framer();
      expect([...f.push(bytes.subarray(0, cut)), ...f.push(bytes.subarray(cut))], `cut at ${cut}`).toEqual([{ id: 1, result: "é" }, { method: "x" }]);
    }
  });
});

const diag = (line: number, severity: number | undefined, message: string, code?: string): Diagnostic => ({ range: { start: { line, character: 4 } }, severity, message, code });

describe("diagnosticsNote", () => {
  it.each([
    ["no diagnostics", [], null],
    ["only hints and information", [diag(0, 3, "info"), diag(1, 4, "hint")], null],
    ["one error", [diag(11, 1, "Cannot find name 'x'.", "2304")], "[ts: 1 error in a.ts\n  12:5 error: Cannot find name 'x'. (2304)]"],
    ["errors before warnings, by line", [diag(5, 2, "unused"), diag(9, 1, "b"), diag(2, 1, "a\n  wrapped")], "[ts: 2 errors and 1 warning in a.ts\n  3:5 error: a wrapped\n  10:5 error: b\n  6:5 warning: unused]"],
    ["no severity counts as an error", [diag(0, undefined, "m")], "[ts: 1 error in a.ts\n  1:5 error: m]"],
  ])("%s", (_, diags, note) => expect(diagnosticsNote("ts", "a.ts", diags as Diagnostic[])).toBe(note));

  it("shows at most 20 and says how many more", () => {
    const note = diagnosticsNote("ts", "a.ts", Array.from({ length: 25 }, (_, i) => diag(i, 1, `e${i}`)))!;
    expect(note.split("\n").filter((l) => l.includes("error:"))).toHaveLength(20);
    expect(note).toContain("… 5 more");
  });
});

describe("lifecycle", () => {
  const starting: LspState = { status: "starting" };
  const ready: LspState = { status: "ready", pull: true };
  const failed: LspState = { status: "failed", error: "x" };
  const stopped: LspState = { status: "stopped" };
  it.each<[LspState, LspEvent, LspState]>([
    [starting, { type: "initialized", pull: true }, ready],
    [starting, { type: "exited", error: "boom" }, { status: "failed", error: "boom" }],
    [ready, { type: "exited", error: "boom" }, { status: "failed", error: "boom" }],
    [ready, { type: "initialized", pull: false }, ready],
    [failed, { type: "exited", error: "later" }, failed],
    [ready, { type: "stop" }, stopped],
    [stopped, { type: "initialized", pull: true }, stopped],
    [stopped, { type: "exited", error: "boom" }, stopped],
  ])("%j + %j", (s, e, next) => expect(transition(s, e)).toEqual(next));
});

describe("pickLanguageServer", () => {
  const bin = "node_modules/.bin/typescript-language-server";
  it.each([
    ["TypeScript in a package", { "package.json": "{}", [bin]: "" }, "src/a.tsx", "typescript-language-server", "typescriptreact"],
    ["JavaScript in a package", { "package.json": "{}", [bin]: "" }, "a.mjs", "typescript-language-server", "javascript"],
    ["TypeScript outside any package", { [bin]: "" }, "a.ts", null, null],
    ["a file no server checks", { "package.json": "{}", [bin]: "" }, "README.md", null, null],
    ["Rust outside a Cargo project", {}, "main.rs", null, null],
    ["Go outside a module", {}, "main.go", null, null],
  ])("%s", (_, files, rel, name, lang) => {
    const root = project(files as Record<string, string>);
    roots.push(root);
    const spec = pickLanguageServer(root, rel);
    expect(spec?.name ?? null).toBe(name);
    if (spec) {
      expect(spec.program).toBe(path.join(root, bin));
      expect(spec.languageId(path.extname(rel))).toBe(lang);
    }
  });
});

// A tiny language server: pushes one error per line that says BAD.
const FAKE = `#!${process.execPath}
let buf = Buffer.alloc(0);
const send = (m) => { const b = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...m })); process.stdout.write("Content-Length: " + b.length + "\\r\\n\\r\\n"); process.stdout.write(b); };
process.stdin.on("data", (c) => {
  buf = Buffer.concat([buf, c]);
  for (;;) {
    const end = buf.indexOf("\\r\\n\\r\\n"); if (end < 0) return;
    const len = Number(/Content-Length: (\\d+)/.exec(buf.subarray(0, end).toString())[1]);
    if (buf.length < end + 4 + len) return;
    const m = JSON.parse(buf.subarray(end + 4, end + 4 + len).toString()); buf = buf.subarray(end + 4 + len);
    if (m.method === "initialize") send({ id: m.id, result: { capabilities: {} } });
    if (m.method === "shutdown") send({ id: m.id, result: null });
    if (m.method === "exit") process.exit(0);
    if (m.method === "textDocument/didOpen" || m.method === "textDocument/didChange") {
      const text = m.params.textDocument.text ?? m.params.contentChanges[0].text;
      const diagnostics = text.split("\\n").flatMap((l, i) => l.includes("BAD") ? [{ range: { start: { line: i, character: l.indexOf("BAD") } }, severity: 1, message: "BAD is not allowed" }] : []);
      send({ method: "textDocument/publishDiagnostics", params: { uri: m.params.textDocument.uri, version: m.params.textDocument.version, diagnostics } });
    }
  }
});
`;

const WIN = process.platform === "win32";
/** The fake server as npm installs one: a link's stand-in on macOS and Linux, a `.cmd` beside a script on Windows. */
const installed = (script: string): Record<string, string> =>
  WIN
    ? { "node_modules/.bin/typescript-language-server.cmd": '@echo off\r\n"%_prog%"  "%dp0%\\..\\server.js" %*\r\n', "node_modules/server.js": script }
    : { "node_modules/.bin/typescript-language-server": script };

describe("diagnoseFile", () => {
  it("adds the server's errors after an edit and nothing once the file is clean", async () => {
    const root = project({ "package.json": "{}", ...installed(FAKE), "a.ts": "ok\nconst BAD = 1\n" });
    roots.push(root);
    const p = { root, network: false, id: "lsp-test" };
    const signal = new AbortController().signal;
    expect(await diagnoseFile(p, "a.ts", signal)).toBe("[typescript-language-server: 1 error in a.ts\n  2:7 error: BAD is not allowed]");
    writeFileSync(path.join(root, "a.ts"), "ok\n");
    expect(await diagnoseFile(p, "a.ts", signal)).toBeNull();
    expect(await diagnoseFile(p, "notes.txt", signal)).toBeNull();
  }, 15_000);

  it("says once why a server couldn't start, then leaves the file alone", async () => {
    const root = project({ "package.json": "{}", ...installed(`#!${process.execPath}\nprocess.exit(3)\n`), "a.ts": "x\n" });
    roots.push(root);
    const p = { root, network: false, id: "lsp-broken" };
    const signal = new AbortController().signal;
    expect(await diagnoseFile(p, "a.ts", signal)).toMatch(/^\[typescript-language-server didn't check this file: .*code 3/);
    expect(await diagnoseFile(p, "a.ts", signal)).toBeNull();
  }, 15_000);
});
