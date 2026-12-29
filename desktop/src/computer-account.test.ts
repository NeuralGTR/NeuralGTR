import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const desktop = path.join(import.meta.dirname, "..");
const main = path.join(desktop, "dist", "main.js");

/** Who asked for what, and the account that came with it. */
interface Asked {
  url: string;
  account?: string;
}

// Windows takes a name of one word for one of the user's own network. Needs Electron itself and `node scripts/build-main.mjs`.
describe.runIf(process.platform === "win32" && existsSync(main))("the account of the user's computer", () => {
  const NEAR = "http://intranet/site";
  const FAR = "http://www.site.example/site";
  const PROXY = "http://www.site.example/through-the-proxy";
  const SESSIONS = 5;
  let asked: Asked[] = [];
  const data = mkdtempSync(path.join(os.tmpdir(), "neuralgtr-account-"));
  const server = http.createServer((q, s) => {
    const url = q.url ?? "";
    const way = url.startsWith(PROXY) ? "proxy" : "www";
    const account = q.headers[way === "proxy" ? "proxy-authorization" : "authorization"];
    asked.push({ url, account });
    if (way === "proxy" && account) return void s.writeHead(200, { "content-type": "text/html" }).end("in");
    s.writeHead(way === "proxy" ? 407 : 401, { [`${way}-authenticate`]: ["Negotiate", "NTLM"], "content-type": "text/html" }).end("no");
  });
  beforeAll(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
  afterAll(() => {
    server.closeAllConnections();
    server.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  async function open(main?: string): Promise<void> {
    asked = [];
    const electron = createRequire(import.meta.url)("electron") as string;
    const args = [`--user-data-dir=${path.join(data, main ? "app" : "bare")}`, path.join(desktop, "scripts", "sign-in-probe.mjs")];
    const PROBE = JSON.stringify({ proxy: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, addresses: [NEAR, FAR, PROXY], main });
    const said = await new Promise<string>((r) => {
      execFile(electron, args, { cwd: desktop, env: { ...process.env, PROBE } }, (e, out, err) => r(`${e ?? ""}\n${out}\n${err}`));
    });
    for (const a of [NEAR, FAR, PROXY]) expect(new Set(asked.filter((x) => x.url.startsWith(a)).map((x) => x.url)).size, `${a}\n${said}`).toBe(SESSIONS);
  }
  const given = (address: string) => new Set(asked.filter((a) => a.url.startsWith(address) && a.account).map((a) => a.url)).size;

  it("goes to no website from the app, and still to the user's own proxy", async () => {
    await open(main);
    expect([given(NEAR), given(FAR), given(PROXY) > 0]).toEqual([0, 0, true]);
  }, 120_000);

  it("would be seen here if it went to one", async () => {
    await open();
    expect(given(NEAR)).toBeGreaterThan(0);
  }, 120_000);
});
