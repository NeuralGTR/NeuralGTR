// @vitest-environment node
import type dns from "node:dns";
import type { ReadStream } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { Readable } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { startWebProxy, type WebProxy } from "./web-proxy";

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

const listen = async (server: net.Server) => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  ends.push(() => new Promise((done) => server.close(done)));
  return (server.address() as net.AddressInfo).port;
};
const start = async (options: Parameters<typeof startWebProxy>[0] = {}) => {
  const proxy = await startWebProxy(options);
  ends.push(proxy.close);
  return proxy;
};
/** Sends raw text to the proxy and gives everything that comes back. */
const say = (proxy: WebProxy, text: string) =>
  new Promise<string>((done, fail) => {
    const s = net.connect(proxy.port, proxy.host, () => s.write(text));
    let all = "";
    s.on("data", (d) => (all += d));
    s.on("close", () => done(all));
    s.on("error", fail);
  });
const pass = (p: WebProxy) => `Proxy-Authorization: Basic ${Buffer.from(`${p.user}:${p.password}`).toString("base64")}\r\n`;
const connect = (p: WebProxy, to: string, auth = pass(p)) => say(p, `CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n${auth}\r\n`);
const get = (p: WebProxy, url: string, auth = pass(p)) => say(p, `GET ${url} HTTP/1.1\r\nHost: anything\r\nConnection: close\r\n${auth}\r\n`);
const code = (answer: string) => Number(/^HTTP\/1\.1 (\d+)/.exec(answer)?.[1]);

/** A server on this computer that must never hear anything. */
const guarded = async () => {
  let heard = 0;
  const port = await listen(net.createServer((s) => (heard++, s.destroy())));
  return { port, heard: () => heard };
};
/** The company's proxy, played by a server that keeps what it was asked and answers in the site's place. */
const company = async (status = 200, answer = "HTTP/1.1 200 OK\r\nX-Site: yes\r\nContent-Length: 5\r\n\r\nhello") => {
  const asked: { to?: string; auth?: string; got: string }[] = [];
  const server = http.createServer();
  server.on("connect", (req, socket) => {
    const one = { to: req.url, auth: req.headers["proxy-authorization"], got: "" };
    asked.push(one);
    socket.on("error", () => undefined);
    socket.write(`HTTP/1.1 ${status} Answer\r\n\r\n`);
    if (status !== 200) return void socket.end();
    socket.on("data", (d) => {
      one.got += d;
      socket.end(answer);
    });
  });
  const port = await listen(server);
  return { asked, url: new URL(`http://it:s%40fe@127.0.0.1:${port}`) };
};

describe("the way out for websites", () => {
  it("refuses who doesn't know its password, whatever they ask for", async () => {
    let looked = 0;
    const p = await start({ lookup: async () => (looked++, []) });
    for (const auth of ["", "Proxy-Authorization: Basic bmV1cmFsZ3RyOg==\r\n", pass(p).replace(p.user, "x").replace("Basic ", "Bearer ")]) {
      for (const answer of [await connect(p, "example.com:443", auth), await get(p, "http://example.com/", auth)]) {
        expect(code(answer)).toBe(407);
        expect(answer).toContain('Proxy-Authenticate: Basic realm="NeuralGTR"');
      }
    }
    expect(looked).toBe(0);
    expect((await start()).password).not.toBe(p.password);
  });

  it("reaches nothing on this computer or its network, by any way of writing it", async () => {
    const server = await guarded();
    const p = await start({ lookup: async (h) => ({ "all.example": ["93.184.215.14", "127.0.0.1"], "nas.example": ["192.168.1.4"], "six.example": ["fd00::1"] })[h] ?? [] });
    const hosts = ["127.0.0.1", "localhost", "app.localhost", "LOCALHOST.", "[::1]", "[::ffff:127.0.0.1]", "0.0.0.0", "10.0.0.1", "169.254.169.254", "[fe80::1]", "printer.local", "all.example", "nas.example", "six.example"];
    for (const host of hosts) {
      expect(code(await connect(p, `${host}:${server.port}`)), host).toBe(403);
      expect(code(await get(p, `http://${host}:${server.port}/`)), host).toBe(403);
    }
    // Addresses written as one number or in parts are read the way a browser reads them.
    for (const host of ["2130706433", "0x7f.1", "017700000001"]) expect(code(await get(p, `http://${host}:${server.port}/`)), host).toBe(403);
    expect(server.heard()).toBe(0);
  });

  it("reaches no network this computer is on, though its addresses are public", async () => {
    const at = (address: string, cidr: string, family: "IPv4" | "IPv6") => ({ address, cidr, family, internal: false, mac: "", netmask: "", scopeid: 0 }) as os.NetworkInterfaceInfo;
    const seen = vi.spyOn(os, "networkInterfaces").mockReturnValue({ en0: [at("2a01:db8:1:2::5", "2a01:db8:1:2::5/64", "IPv6"), at("93.10.1.7", "93.10.1.7/28", "IPv4")], utun0: [at("94.20.1.1", "94.20.1.1/0", "IPv4")] });
    ends.push(() => seen.mockRestore());
    const there = await company();
    const p = await start({ lookup: async (h) => (h === "me.example" ? ["93.184.215.14", "2a01:db8:1:2::5"] : ["93.184.215.14"]), upstream: () => there.url });
    for (const host of ["[2a01:db8:1:2::5]", "[2a01:db8:1:2::9]", "93.10.1.7", "93.10.1.1", "[::ffff:93.10.1.7]", "[::93.10.1.7]", "[64:ff9b::93.10.1.7]", "[64:ff9b::93.10.1.1]", "[2002:5d0a:107::1]", "94.20.1.1", "me.example"]) {
      expect(code(await connect(p, `${host}:3000`)), host).toBe(403);
      expect(code(await get(p, `http://${host}:3000/`)), host).toBe(403);
    }
    expect(there.asked).toEqual([]);
    for (const host of ["[2a01:db8:1:3::5]", "93.10.1.99", "94.20.1.2", "site.example"]) expect(code(await get(p, `http://${host}/`)), host).toBe(200);
  });

  it("knows this computer's own name without a lookup", async () => {
    const seen = vi.spyOn(os, "hostname").mockReturnValue("Workshop");
    ends.push(() => seen.mockRestore());
    const there = await company();
    const p = await start({ lookup: async () => [], upstream: () => there.url });
    for (const host of ["workshop", "WORKSHOP."]) expect(code(await connect(p, `${host}:3000`)), host).toBe(403);
    expect(there.asked).toEqual([]);
    expect(code(await get(p, "http://workshop.example/"))).toBe(200);
  });

  it("doesn't follow the system's own reading of an odd address", async () => {
    const server = await guarded();
    // No lookup of ours: what the system makes of these names is judged like any answer.
    const p = await start();
    for (const host of ["2130706433", "0x7f.1", "127.1"]) expect([403, 502], host).toContain(code(await connect(p, `${host}:${server.port}`)));
    expect(server.heard()).toBe(0);
  });

  it("judges the host of an encrypted connection as a browser reads it", async () => {
    const there = await company();
    const p = await start({ lookup: async () => [], upstream: () => there.url });
    for (const host of ["0177.0.0.1", "0x7f.1", "2130706433", "127.1", "LOCALHOST", "%6cocalhost"]) expect(code(await connect(p, `${host}:80`)), host).toBe(403);
    for (const host of ["localhost..", "a..b", ".localhost"]) {
      expect(code(await connect(p, `${host}:80`)), host).toBe(400);
      expect(code(await get(p, `http://${host}/`)), host).toBe(400);
    }
    expect(there.asked).toEqual([]);
  });

  it("goes on to a site's next address where the first doesn't answer, and to no other than those judged", async () => {
    const port = await listen(http.createServer((_q, s) => s.end("second")));
    // The site's two addresses are played by two of this computer's: nobody listens on the first.
    const plays: Record<string, string> = { "93.184.215.14": "127.0.0.2", "93.184.215.15": "127.0.0.1" };
    const real = net.connect as (...a: unknown[]) => net.Socket;
    const seen = vi.spyOn(net, "connect").mockImplementation(((...a: unknown[]) => {
      const o = a[0] as net.TcpNetConnectOpts;
      if (!o.lookup) return real(...a);
      const played: net.LookupFunction = (host, options, done) => o.lookup!(host, options, (e, all) => done(e, (all as dns.LookupAddress[]).map((x) => ({ ...x, address: plays[x.address] }))));
      return real({ ...o, lookup: played });
    }) as typeof net.connect);
    ends.push(() => seen.mockRestore());
    const p = await start({ lookup: async () => Object.keys(plays) });
    expect(await get(p, `http://site.example:${port}/`)).toContain("second");
  });

  it("looks a name up once in a while, a few at a time, and gives up on one that takes too long", async () => {
    let [busy, most, looks] = [0, 0, 0];
    const p = await start({
      lookup: async (host) => {
        looks++;
        most = Math.max(most, ++busy);
        await new Promise((done) => setTimeout(done, host === "slow.example" ? 60_000 : 20));
        busy--;
        return [];
      },
    });
    const names = Array.from({ length: 8 }, (_, i) => `n${i}.example`);
    await Promise.all([...names, ...names].map((n) => connect(p, `${n}:443`)));
    expect([looks, most]).toEqual([8, 2]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    ends.push(() => vi.useRealTimers());
    const slow = connect(p, "slow.example:443");
    await vi.waitFor(() => expect(looks).toBe(9), { interval: 5 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(code(await slow)).toBe(502);
  });

  it("refuses what isn't a request to a website", async () => {
    const p = await start({ lookup: async () => [] });
    for (const to of ["example.com", "example.com:0", "example.com:70000", "user@example.com:443", "example.com:443/x"]) expect(code(await connect(p, to)), to).toBe(400);
    // A page elsewhere that asks the proxy's own port, and schemes that aren't its to carry.
    for (const url of ["/", "/admin", "https://example.com/", "file:///etc/passwd", "http://me:pw@example.com/"]) expect(code(await get(p, url)), url).toBe(400);
  });

  it("carries an encrypted connection as it is, through the company's proxy with its own name and password", async () => {
    const there = await company();
    const p = await start({ lookup: async () => ["93.184.215.14"], upstream: () => there.url });
    const answer = await new Promise<string>((done) => {
      const s = net.connect(p.port, p.host, () => s.write(`CONNECT site.example:443 HTTP/1.1\r\n${pass(p)}\r\n`));
      let all = "";
      s.on("data", (d) => {
        all += d;
        if (all.endsWith("Established\r\n\r\n")) s.write("sealed bytes");
      });
      s.on("close", () => done(all));
    });
    expect(answer).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\nHTTP\/1\.1 200 OK/);
    expect(there.asked).toEqual([{ to: "site.example:443", auth: `Basic ${Buffer.from("it:s@fe").toString("base64")}`, got: "sealed bytes" }]);
  });

  it("carries a plain page without what is only for the proxy", async () => {
    const there = await company();
    const p = await start({ lookup: async () => [], upstream: () => there.url });
    const answer = await get(p, "http://site.example:8080/a?b=1");
    expect(code(answer)).toBe(200);
    expect(answer).toContain("X-Site: yes");
    expect(answer).toContain("hello");
    const [{ to, got }] = there.asked;
    expect(to).toBe("site.example:8080");
    expect(got).toMatch(/^GET \/a\?b=1 HTTP\/1\.1\r\n/);
    expect(got).toMatch(/\r\nhost: site\.example:8080\r\n/i);
    expect(got.toLowerCase()).not.toContain("proxy-");
    expect(got).not.toContain(p.password);
  });

  it("lets no site answer in the proxy's name", async () => {
    const asks = await company(200, 'HTTP/1.1 407 Who\r\nProxy-Authenticate: Basic realm="NeuralGTR"\r\nContent-Length: 0\r\n\r\n');
    const p = await start({ lookup: async () => [], upstream: () => asks.url });
    const answer = await get(p, "http://site.example/");
    expect(code(answer)).toBe(502);
    expect(answer).not.toContain("Proxy-Authenticate");
  });

  it("asks a company's proxy for nothing near either, and says when it refuses", async () => {
    const there = await company(403);
    const p = await start({ lookup: async (h) => (h === "nas.example" ? ["10.1.1.1"] : []), upstream: () => there.url });
    expect(code(await connect(p, "nas.example:443"))).toBe(403);
    expect(there.asked).toHaveLength(0);
    expect(code(await connect(p, "blocked.example:443"))).toBe(502);
  });

  it("refuses names that only a local network has, with a company's proxy and without, and passes on others it can't look up", async () => {
    const there = await company();
    let looks = 0;
    const lookup = async () => (looks++, []);
    const [through, straight] = [await start({ lookup, upstream: () => there.url }), await start({ lookup })];
    for (const p of [through, straight]) {
      for (const host of ["intranet", "intranet.", "INTRANET", "wiki.corp", "Wiki.Corp.", "nas.lan", os.hostname().split(".")[0]]) {
        expect(code(await connect(p, `${host}:443`)), host).toBe(403);
        expect(code(await get(p, `http://${host}/`)), host).toBe(403);
      }
    }
    expect([there.asked, looks]).toEqual([[], 0]);
    expect(code(await get(through, "http://only-the-proxy-knows.example/"))).toBe(200);
    expect(there.asked.map((a) => a.to)).toEqual(["only-the-proxy-knows.example:80"]);
  });

  it("answers when a site can't be found, and lets go of everything when it closes", async () => {
    const p = await start({ lookup: async () => Promise.reject(new Error("no such name")) });
    expect(code(await connect(p, "nowhere.example:443"))).toBe(502);
    const s = net.connect(p.port, p.host);
    await new Promise((done) => s.once("connect", done));
    const gone = new Promise((done) => s.once("close", done));
    s.on("error", () => undefined);
    await p.close();
    await gone;
  });
});

describe("the way out for the user's own pages", () => {
  const files = (host: string, at: string) => (host === "p-1.project.invalid" ? Promise.resolve(at === "/a.html" ? { kind: "text/html", size: 5, bytes: Readable.from([Buffer.from("words")]) as unknown as ReadStream } : null) : undefined);

  it("reaches this computer's servers, asking nobody where that is", async () => {
    const heard: string[] = [];
    const port = await listen(http.createServer((q, s) => (heard.push(`${q.headers.host} ${q.url}`), expect(q.headers["proxy-authorization"]).toBeUndefined(), s.end("mine"))));
    const there = await company();
    const looked: string[] = [];
    const p = await start({ own: files, lookup: async (h) => (looked.push(h), []), upstream: () => there.url });
    for (const host of ["127.0.0.1", "localhost", "app.localhost"]) expect(await get(p, `http://${host}:${port}/x`), host).toContain("mine");
    const socket = await listen(net.createServer((c) => c.end("through")));
    expect(await connect(p, `localhost:${socket}`)).toContain("through");
    expect(heard).toHaveLength(3);
    // Nor is the company's proxy, which couldn't reach it.
    expect([looked, there.asked]).toEqual([[], []]);
    expect(code(await get(p, `http://localhost:${port}/x`, ""))).toBe(407);
  });

  it("gives out the project's files for the page they are for, to be kept and used by nobody else", async () => {
    const p = await start({ own: files });
    const got = await get(p, "http://p-1.project.invalid/a.html");
    expect(code(got)).toBe(200);
    for (const line of ["words", "Cache-Control: no-store", "Cross-Origin-Resource-Policy: same-origin", "X-Content-Type-Options: nosniff"]) expect(got).toContain(line);
    expect(code(await get(p, "http://p-1.project.invalid/b.html"))).toBe(404);
    expect(code(await say(p, `POST http://p-1.project.invalid/a.html HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n${pass(p)}\r\n`))).toBe(405);
    expect(code(await get(p, "http://p-1.project.invalid/a.html", ""))).toBe(407);
    // Websites' has no such files, and doesn't reach the name either.
    expect(code(await get(await start({ lookup: async () => [] }), "http://p-1.project.invalid/a.html"))).toBe(502);
  });

  it("says why a server couldn't be reached, until it can", async () => {
    const server = http.createServer((_q, s) => s.writeHead(502).end("its own words"));
    const port = await listen(server);
    await new Promise((done) => server.close(done));
    const p = await start({ own: files, lookup: async () => [] });
    const url = `http://127.0.0.1:${port}/`;
    expect(code(await get(p, url))).toBe(502);
    expect(code(await get(p, "http://nobody.example/"))).toBe(502);
    expect([p.failed(url), p.failed("http://nobody.example/x"), p.failed("http://other.example/"), p.failed("nonsense")]).toEqual(["refused", "name", null, null]);
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    ends.push(() => new Promise((done) => server.close(done)));
    expect(await get(p, url)).toContain("its own words");
    expect(p.failed(url)).toBeNull();
    const web = await start();
    await get(web, url);
    expect(web.failed(url)).toBe("near");
  });
});
