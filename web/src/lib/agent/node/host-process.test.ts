import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { currentLocale, setCurrentLocale, translator } from "@/lib/i18n/core";

import type { CodeSession } from "../protocol";
import { fileStore } from "./file-store";
import { startHostProcess, type FromHost, type ToHost } from "./host-process";

const session = (id: string): CodeSession => ({ id, projectId: "p", title: "New session", createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask" });

describe("file store", () => {
  it("saves, loads and deletes sessions; skips files that aren't sessions; refuses ids that could be paths", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-store-"));
    const store = fileStore(dir);
    await store.put(session("abc"));
    await writeFile(path.join(dir, "junk.json"), "{not json");
    await writeFile(path.join(dir, "other.json"), JSON.stringify(session("mismatch")));
    expect((await store.loadAll()).map((s) => s.id)).toEqual(["abc"]);
    await expect(store.put(session("../evil"))).rejects.toThrow(/session id/);
    await store.delete("abc");
    expect((await readdir(dir)).filter((n) => n.startsWith("abc"))).toEqual([]);
  });
});

describe("host process", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setCurrentLocale("en");
  });

  it("speaks the language the app was last set to", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    const out: FromHost[] = [];
    let deliver: (e: { data: unknown }) => void = () => {};
    startHostProcess({ on: (_e, fn) => void (deliver = fn), postMessage: (m) => void out.push(m) });
    const send = (m: ToHost) => deliver({ data: m });
    send({ t: "language", locale: "ja" });
    send({ t: "language", locale: "de" });
    send({ t: "init", origin: "http://127.0.0.1:9", token: "secret", dir: await mkdtemp(path.join(os.tmpdir(), "ngtr-host-")), providers: null, phones: [] });
    await vi.waitFor(() => expect(currentLocale()).toBe("de"));
    await new Promise((done) => setTimeout(done, 20));
    send({ t: "pair", id: 1, relay: "https://relay.test", access: "watch", use: "models", guest: { name: "" } });
    await vi.waitFor(() => expect(out).toContainEqual({ t: "reply", id: 1, ok: false, error: translator("anywhere", "de")("errors.needName") }));
  });

  it("runs a command from the main process and sends the secret only to the app's own server", async () => {
    const seen: { url: string; secret: string | null; providers: string | null }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      seen.push({ url: String(input), secret: h.get("x-neuralgtr-desktop"), providers: h.get("x-neuralgtr-providers") });
      return new Response("{}");
    });
    const out: FromHost[] = [];
    let deliver: (e: { data: unknown }) => void = () => {};
    startHostProcess({ on: (_e, fn) => void (deliver = fn), postMessage: (m) => void out.push(m) });
    const send = (m: ToHost) => deliver({ data: m });
    const dir = await mkdtemp(path.join(os.tmpdir(), "ngtr-host-"));
    send({ t: "init", origin: "http://127.0.0.1:9", token: "secret", dir, providers: "conn", phones: [] });

    send({ t: "command", id: 1, cmd: { type: "session.create", session: session("s1") } });
    await vi.waitFor(() => expect(out.some((m) => m.t === "reply" && m.id === 1)).toBe(true));
    expect(out.some((m) => m.t === "event" && m.ev.type === "session.put")).toBe(true);

    await fetch("/api/models");
    await fetch("https://example.com/x");
    expect(seen).toEqual([
      { url: "http://127.0.0.1:9/api/models", secret: "secret", providers: "conn" },
      { url: "https://example.com/x", secret: null, providers: null },
    ]);

    send({ t: "snapshot", id: 2 });
    await vi.waitFor(() => expect(out.find((m) => m.t === "reply" && m.id === 2)).toBeTruthy());
    const snap = out.find((m) => m.t === "reply" && m.id === 2);
    expect(snap?.t === "reply" && snap.ok && Object.keys((snap.value as { sessions: object }).sessions)).toEqual(["s1"]);
  });

  it("answers the Help menu's troubleshooting: its state without titles, and a report", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    const out: FromHost[] = [];
    let deliver: (e: { data: unknown }) => void = () => {};
    startHostProcess({ on: (_e, fn) => void (deliver = fn), postMessage: (m) => void out.push(m) });
    const send = (m: ToHost) => deliver({ data: m });
    send({ t: "init", origin: "http://127.0.0.1:9", token: "secret", dir: await mkdtemp(path.join(os.tmpdir(), "ngtr-host-")), providers: null, phones: [] });
    send({ t: "command", id: 1, cmd: { type: "session.create", session: { ...session("s1"), title: "Secret project" } } });
    const reply = async (id: number) => {
      await vi.waitFor(() => expect(out.find((m) => m.t === "reply" && m.id === id)).toBeTruthy());
      const r = out.find((m) => m.t === "reply" && m.id === id) as Extract<FromHost, { t: "reply" }>;
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    await reply(1);

    send({ t: "diagnose", id: 2, ask: { what: "state" } });
    expect(await reply(2)).toMatchObject({ loaded: true, sessions: 1, running: [] });
    send({ t: "diagnose", id: 3, ask: { what: "report", app: "NeuralGTR Desktop", facts: { version: "1.2.3" }, log: "", titles: false } });
    const report = String(await reply(3));
    expect(report).toContain("# NeuralGTR Desktop bug report");
    expect(report).toContain('"sessions": 1');
    expect(report).not.toContain("Secret project");
  });
});
