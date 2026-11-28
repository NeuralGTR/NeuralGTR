// The link to the browser extension, over a real loopback WebSocket, driven the way the extension drives it
// (extension/src/background.ts connect): the handshake, a call and its result, and every refusal.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { codeKey, LINK_PATH, linkMac, randomNonce } from "@/lib/browser/link";

import { browserLink, type BrowserLink } from "./browser-link";

const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const PORTS = [47490, 47491];
let link: BrowserLink | null = null;

afterEach(async () => {
  await link?.close();
  link = null;
});

const start = (dir = mkdtempSync(path.join(tmpdir(), "ngtr-link-"))) => {
  link = browserLink({ dir, ports: PORTS, name: "NeuralGTR Desktop", client: "NeuralGTR Code" });
  return { link, dir };
};

/** A socket that queues what it receives, so a test can await the next message. */
async function open(port: number, origin = EXT) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${LINK_PATH}`, { headers: { origin } } as unknown as string[]);
  const inbox: unknown[] = [];
  const waiting: ((m: unknown) => void)[] = [];
  let closed = false;
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    const w = waiting.shift();
    if (w) w(m);
    else inbox.push(m);
  };
  const done = new Promise<void>((resolve) => {
    ws.onclose = () => {
      closed = true;
      while (waiting.length) waiting.shift()!({ type: "closed" });
      resolve();
    };
  });
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("refused"));
  });
  return {
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    next: () => (inbox.length ? Promise.resolve(inbox.shift()) : closed ? Promise.resolve({ type: "closed" }) : new Promise<unknown>((r) => waiting.push(r))) as Promise<Record<string, unknown>>,
    closed: done,
    close: () => ws.close(),
  };
}

/** The extension's side of the handshake with a secret (a pairing code or a token). */
async function handshake(port: number, secret: string, hi: { pair?: boolean; ids?: string[]; account?: boolean }) {
  const s = await open(port);
  const nonce = randomNonce();
  s.send({ type: "hi", nonce, ...hi });
  const proof = await s.next();
  if (proof.type !== "proof") return { s, proof, done: proof };
  expect(proof.mac).toBe(await linkMac(secret, "app", nonce, String(proof.nonce)));
  s.send({ type: "proof", mac: await linkMac(secret, "ext", nonce, String(proof.nonce)) });
  return { s, proof, done: await s.next() };
}

const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe("browser link", () => {
  it("pairs with the code, then reconnects with the token, and carries a call and its result", async () => {
    const { link: l, dir } = start();
    await until(() => l.status().port !== null);
    const port = l.status().port!;
    const { code } = l.pair().pairing!;

    const { s, done } = await handshake(port, codeKey(code), { pair: true });
    expect(done).toMatchObject({ type: "paired", name: "NeuralGTR Desktop" });
    expect(await s.next()).toMatchObject({ type: "hello", protocol: 1, client: "NeuralGTR Code" });
    expect(l.status().pairing).toBeUndefined();
    s.close();
    await s.closed;

    // A new app process in the same folder knows the browser by its token.
    await l.close();
    const again = start(dir).link;
    await until(() => again.status().port !== null);
    const { s: s2, done: ready } = await handshake(again.status().port!, String(done.token), { ids: ["other", String(done.id)] });
    expect(ready).toMatchObject({ type: "ready", id: done.id });
    expect(await s2.next()).toMatchObject({ type: "hello" });
    s2.send({ type: "welcome", protocol: 1, version: "0.1.0", browser: "Chrome" });
    await until(() => again.status().connected.length === 1);
    expect(again.status()).toMatchObject({ paired: 1, connected: [{ browser: "Chrome", version: "0.1.0" }] });

    const result = again.call("user_browser_tabs", { action: "list" }, undefined, { client: "NeuralGTR chat" });
    const call = await s2.next();
    expect(call).toMatchObject({ type: "call", tool: "user_browser_tabs", args: { action: "list" }, client: "NeuralGTR chat" });
    s2.send({ type: "result", id: call.id, ok: true, output: "- tab 4: Example", image: "javascript:alert(1)" });
    // Only a data:image URL passes as an image.
    expect(await result).toEqual({ ok: true, output: "- tab 4: Example" });

    // A stopped call is cancelled at the extension.
    const ac = new AbortController();
    const stopped = again.call("user_browser_wait", { tab: 4, ms: 5000 }, ac.signal);
    const waitCall = await s2.next();
    ac.abort();
    expect(await stopped).toEqual({ ok: false, output: "Stopped." });
    expect(await s2.next()).toEqual({ type: "cancel", id: waitCall.id });

    // The browser going away ends a call that waits.
    const pending = again.call("user_browser_snapshot", { tab: 4 });
    await s2.next();
    s2.close();
    expect((await pending).ok).toBe(false);
  });

  it("says how to connect when no browser is", async () => {
    const { link: l } = start();
    expect(await l.call("user_browser_tabs", {})).toMatchObject({ ok: false, output: expect.stringMatching(/isn't connected .*Settings → Code → Browser extension/) });
  });

  it.each([
    ["a web page's origin", "https://evil.test"],
    ["no extension id", "chrome-extension://"],
  ])("refuses %s", async (_why, origin) => {
    const { link: l } = start();
    await until(() => l.status().port !== null);
    await expect(open(l.status().port!, origin)).rejects.toThrow();
  });

  it("refuses a pairing when none is open, an unknown link, and a wrong code, which spends a try", async () => {
    const { link: l } = start();
    await until(() => l.status().port !== null);
    const port = l.status().port!;

    const notPairing = await handshake(port, "X", { pair: true });
    expect(notPairing.done).toEqual({ type: "no", reason: "This app is not waiting to pair." });

    const unknown = await handshake(port, "X", { ids: ["nope"] });
    expect(unknown.done).toMatchObject({ type: "no" });

    l.pair();
    for (let i = 0; i < 5; i++) {
      const s = await open(port);
      const nonce = randomNonce();
      s.send({ type: "hi", nonce, pair: true });
      const proof = await s.next();
      expect(proof.type).toBe("proof");
      s.send({ type: "proof", mac: await linkMac("WRONGCODE", "ext", nonce, String(proof.nonce)) });
      expect(await s.next()).toMatchObject({ type: "no", reason: expect.stringMatching(/doesn't match/) });
    }
    // Five wrong tries end the pairing.
    expect(l.status().pairing).toBeUndefined();
  });

  it("pairs a browser signed in to the same account with no code, and only while the app is signed in", async () => {
    const { link: l } = start();
    await until(() => l.status().port !== null);
    const port = l.status().port!;
    const KEY = "k".repeat(43);

    // Signed out: the account offer counts for nothing.
    expect((await handshake(port, KEY, { ids: [], account: true })).done).toMatchObject({ type: "no", reason: expect.stringMatching(/same NeuralGTR account/) });

    l.setAccountKey(KEY);
    expect(l.status().account).toBe(true);
    const { s, proof, done } = await handshake(port, KEY, { ids: ["old"], account: true });
    expect(proof.account).toBe(true);
    expect(done).toMatchObject({ type: "paired", name: "NeuralGTR Desktop" });
    expect(l.status().paired).toBe(1);
    s.close();
    await s.closed;

    // From then on the browser has its own token, which still works after the app signs out.
    l.setAccountKey(null);
    expect((await handshake(port, String(done.token), { ids: [String(done.id)], account: true })).done).toMatchObject({ type: "ready", id: done.id });

    // Another account's key: the app's proof doesn't match it, and the extension's proof fails at the app.
    l.setAccountKey(KEY);
    const other = await open(port);
    const nonce = randomNonce();
    other.send({ type: "hi", nonce, ids: [], account: true });
    const p2 = await other.next();
    expect(p2.mac).not.toBe(await linkMac("x".repeat(43), "app", nonce, String(p2.nonce)));
    other.send({ type: "proof", mac: await linkMac("x".repeat(43), "ext", nonce, String(p2.nonce)) });
    expect(await other.next()).toMatchObject({ type: "no", reason: expect.stringMatching(/different NeuralGTR account/) });
    expect(l.status().paired).toBe(1);
  });

  it("closes a socket that says anything but the handshake first", async () => {
    const { link: l } = start();
    await until(() => l.status().port !== null);
    const s = await open(l.status().port!);
    s.send({ type: "call", id: "1", tool: "user_browser_tabs", args: {} });
    expect(await s.next()).toEqual({ type: "closed" });
  });
});
