/**
 * The questions to the native app: what an answer must look like, and that a missing or wrong one is a no. The examples
 * are recorded in app/fixtures/native.json, which the Rust side's test reads (app/crates/ngtr-protocol/tests), so the
 * two can't drift apart. After a change on purpose: `npx vitest run src/app-host/native.test.ts -u`, then `cargo test`
 * in app/.
 */

import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { BrowserWindow, dialog, safeStorage, session, shell } from "./electron";
import { answered, ask, askThrough, type AskMessage, type Questions } from "./native";
import { fromLine, toLine } from "./serve";

const rect = { x: 0, y: 25, width: 1440, height: 875 };
const screen = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, work: rect };

/** One of each, with an answer the app gives. */
const EXAMPLES: { [K in keyof Questions]: { arg: Questions[K]; value: unknown } } = {
  facts: { arg: {}, value: { screens: [screen], recording: true, accessibility: false, bundle: "com.example.app" } },
  "dialog.message": {
    arg: { type: "warning", title: "", message: "Run this command?", detail: "npm test", buttons: ["Run", "Don't run"], default: 1, cancel: 1, checkbox: { label: "Always", checked: false } },
    value: { button: 0, checked: true },
  },
  "dialog.open": { arg: { title: "Open project folder", message: "", button: "Open", folder: "", filters: [{ name: "Models", extensions: ["gguf"] }], folders: true, many: false }, value: { paths: ["/work/site"] } },
  "dialog.save": { arg: { title: "Export", path: "session.json", filters: [] }, value: { path: null } },
  "window.show": { arg: { session: "s1" }, value: null },
  "app.quit": { arg: { restart: true }, value: null },
  "open.url": { arg: { url: "https://example.com/" }, value: null },
  "open.path": { arg: { path: "/work/site/a.pdf" }, value: null },
  "open.reveal": { arg: { path: "/work/site/a.pdf" }, value: null },
  "clipboard.read": { arg: {}, value: { text: "copied" } },
  "clipboard.write": { arg: { text: "copied" }, value: null },
  notify: { arg: { title: "Done", body: "3 files changed", silent: false }, value: { clicked: true } },
  beep: { arg: {}, value: null },
  "awake.start": { arg: { id: 1, what: "system" }, value: null },
  "awake.stop": { arg: { id: 1 }, value: null },
  "keychain.available": { arg: {}, value: { available: true } },
  "keychain.seal": { arg: { text: "secret" }, value: { sealed: "c2VhbGVk" } },
  "keychain.open": { arg: { sealed: "c2VhbGVk" }, value: { text: "secret" } },
  "proxy.resolve": { arg: { url: "https://example.com/" }, value: { proxy: "PROXY proxy.example.com:8080; DIRECT" } },
  "screen.pictures": { arg: { of: "windows", width: 1280, height: 800 }, value: { pictures: [{ id: 42, name: "Notes", width: 640, height: 400, jpeg: "/9j/" }] } },
  "screen.overlay": { arg: { screen, paused: false, hidden: false }, value: { windows: [77] } },
  "picture.fit": { arg: { data: new Uint8Array([137, 80, 78, 71]), side: 1024 }, value: { jpeg: new Uint8Array([255, 216]) } },
  "pdf.draw": { arg: { data: new Uint8Array([37, 80, 68, 70]), pages: 20, side: 1600 }, value: { jpegs: [new Uint8Array([255, 216])] } },
  "screen.pointer": { arg: { x: 10.5, y: 20, click: true }, value: null },
  "screen.stop-key": { arg: { on: true }, value: null },
  "screen.ask-accessibility": { arg: {}, value: null },
};

let asked: AskMessage[] = [];
/** Answers every question with this message, as the line the app writes. */
const answerWith = (part: object) =>
  askThrough((m) => {
    asked.push(fromLine(toLine(m)) as AskMessage);
    answered(fromLine(toLine({ t: "answer", id: m.id, ...part } as never)));
  });

beforeEach(() => {
  asked = [];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

it("records one of each question for the Rust side", async () => {
  const rows = Object.entries(EXAMPLES).map(([what, { arg, value }]) => ({ ask: { t: "ask", id: 7, what, arg }, answer: { t: "answer", id: 7, ok: true, value } }));
  await expect(`[\n${rows.map((r) => toLine(r as never)).join(",\n")}\n]\n`).toMatchFileSnapshot(path.resolve(import.meta.dirname, "../../../app/fixtures/native.json"));
});

describe("an answer", () => {
  it.each(Object.keys(EXAMPLES) as (keyof Questions)[])("%s is taken as the app gives it", async (what) => {
    answerWith({ ok: true, value: EXAMPLES[what].value });
    await expect(ask(what, EXAMPLES[what].arg as never)).resolves.toBeDefined();
    expect(asked).toEqual([{ t: "ask", id: expect.any(Number), what, arg: EXAMPLES[what].arg }]);
  });

  it.each((Object.keys(EXAMPLES) as (keyof Questions)[]).filter((w) => EXAMPLES[w].value !== null).flatMap((w) => [null, {}, [], "yes"].map((v) => [w, v] as const)))("%s refuses %j", async (what, value) => {
    answerWith({ ok: true, value });
    await expect(ask(what, EXAMPLES[what].arg as never)).rejects.toThrow("makes no sense");
  });

  it("counts once, for the question it names", async () => {
    let id = 0;
    askThrough((m) => (id = m.id));
    const got = ask("clipboard.read", {});
    expect(answered({ t: "answer", id: id + 1, ok: true, value: { text: "another's" } })).toBe(true);
    expect(answered({ t: "answer", id, ok: true, value: { text: "first" } })).toBe(true);
    expect(answered({ t: "answer", id, ok: true, value: { text: "second" } })).toBe(true);
    expect(await got).toEqual({ text: "first" });
    expect(answered({ t: "call", id })).toBe(false);
  });
});

describe("a dialog without a clear yes is a no", () => {
  const question = { message: "Run?", buttons: ["Run", "Don't run"], cancelId: 1, checkboxLabel: "Always" };
  it.each([
    ["an error", { ok: false, error: "no window" }],
    ["nothing", { ok: true }],
    ["a button that isn't there", { ok: true, value: { button: 2, checked: true } }],
    ["a negative button", { ok: true, value: { button: -1, checked: true } }],
    ["half a button", { ok: true, value: { button: 0.5, checked: true } }],
    ["a button as text", { ok: true, value: { button: "0", checked: true } }],
    ["no button", { ok: true, value: { button: null, checked: true } }],
    ["no word on the checkbox", { ok: true, value: { button: 0 } }],
    ["ok as text", { ok: "true", value: { button: 0, checked: true } }],
  ])("%s", async (_name, answer) => {
    answerWith(answer);
    expect(await dialog.showMessageBox(question)).toEqual({ response: 1, checkboxChecked: false });
    // Without a cancel button it is none of the buttons, never the first.
    expect(await dialog.showMessageBox({ message: "Run?", buttons: ["Run"] })).toEqual({ response: -1, checkboxChecked: false });
  });

  it("takes a clear one, and a tick only where there is a box", async () => {
    answerWith({ ok: true, value: { button: 0, checked: true } });
    expect(await dialog.showMessageBox(BrowserWindow.fromWebContents(), question)).toEqual({ response: 0, checkboxChecked: true });
    expect(await dialog.showMessageBox({ ...question, checkboxLabel: undefined })).toEqual({ response: 0, checkboxChecked: false });
  });

  it("takes only full paths, and one where one was asked for", async () => {
    const full = path.resolve("/work/a");
    answerWith({ ok: true, value: { paths: ["../a", full, path.resolve("/work/b")] } });
    expect(await dialog.showOpenDialog({ properties: ["openDirectory"] })).toEqual({ canceled: false, filePaths: [full] });
    answerWith({ ok: true, value: { paths: ["a"] } });
    expect(await dialog.showOpenDialog({})).toEqual({ canceled: true, filePaths: [] });
    answerWith({ ok: true, value: { path: "b.json" } });
    expect(await dialog.showSaveDialog({})).toEqual({ canceled: true, filePath: "" });
  });
});

it("a keychain that doesn't answer keeps nothing, and a proxy that isn't known is none", async () => {
  answerWith({ ok: false });
  await expect(safeStorage.encryptStringAsync("secret")).rejects.toThrow();
  await expect(shell.openExternal("https://example.com/")).rejects.toThrow();
  expect(await shell.openPath("/x")).toBe("The app couldn't do that.");
  expect(await session.defaultSession.resolveProxy("https://example.com/")).toBe("DIRECT");
});
