// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { NetworkError, applyNetwork, describeNetwork, loadNetworkSettings, networkEnv, parseNetworkSettings, redactUrl, type NetworkSettings } from "./corporate";

describe("network settings", () => {
  it.each([
    ["nothing: the system's variables, the system store on", null, {}, { proxy: "system", noProxy: [], caFiles: [], systemCa: true, clientCert: null }],
    ["a bare host:port becomes an http proxy", { proxy: "proxy.corp:8080" }, {}, { proxy: "http://proxy.corp:8080" }],
    ["the environment wins over the file", { proxy: "http://a:1", noProxy: ["x"] }, { NEURALGTR_PROXY: "none", NEURALGTR_NO_PROXY: "a.corp, .b.corp" }, { proxy: "none", noProxy: ["a.corp", ".b.corp"] }],
    ["the system store can be turned off", { systemCa: false }, {}, { systemCa: false }],
    ["…also from the environment", { systemCa: true }, { NEURALGTR_SYSTEM_CA: "0" }, { systemCa: false }],
    ["a PKCS#12 client certificate with its passphrase", { clientCert: { pfx: "/c.p12", passphrase: "p" } }, {}, { clientCert: { pfx: "/c.p12", passphrase: "p" } }],
    ["PEM cert and key from the environment", null, { NEURALGTR_CLIENT_CERT: "/c.pem", NEURALGTR_CLIENT_KEY: "/k.pem" }, { clientCert: { cert: "/c.pem", key: "/k.pem" } }],
  ] as const)("%s", (_name, file, env, want) => {
    expect(parseNetworkSettings(file, env)).toMatchObject(want);
  });

  it.each([
    ["a SOCKS proxy", { proxy: "socks5://p:1080" }, {}],
    ["a proxy that isn't a URL", { proxy: "http://" }, {}],
    ["a cert without its key", { clientCert: { cert: "/c.pem" } }, {}],
    ["both a pfx and a PEM pair", { clientCert: { pfx: "/c.p12", cert: "/c.pem", key: "/k.pem" } }, {}],
  ] as const)("refuses %s rather than going around the proxy", (_name, file, env) => {
    expect(() => parseNetworkSettings(file, env)).toThrow(NetworkError);
  });

  it("goes to child processes as NEURALGTR_* variables and comes back the same", () => {
    const s: NetworkSettings = { proxy: "http://u:p@proxy:3128", noProxy: [".corp"], caFiles: ["/a.pem", "/b.pem"], systemCa: false, clientCert: { pfx: "/c.p12", passphrase: "x" } };
    expect(parseNetworkSettings(null, networkEnv(s))).toEqual(s);
  });

  it("never shows a proxy password or a passphrase", () => {
    expect(redactUrl("http://me:secret@proxy:3128")).toBe("http://***:***@proxy:3128");
    const text = describeNetwork({ proxy: "http://me:secret@proxy:3128", noProxy: [], caFiles: [], systemCa: true, clientCert: { pfx: "/c.p12", passphrase: "hunter2" } }, {}).join("\n");
    expect(text).not.toMatch(/secret|hunter2/);
    expect(text).toContain("with a passphrase");
  });

  it("reads ~/.neuralgtr/network.json; a missing file is fine, broken JSON is an error", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-net-"));
    expect(loadNetworkSettings({}, home).proxy).toBe("system");
    fs.mkdirSync(path.join(home, ".neuralgtr"));
    fs.writeFileSync(path.join(home, ".neuralgtr", "network.json"), '{"proxy":"http://p:1"}');
    expect(loadNetworkSettings({}, home).proxy).toBe("http://p:1");
    fs.writeFileSync(path.join(home, ".neuralgtr", "network.json"), "{nope");
    expect(() => loadNetworkSettings({}, home)).toThrow(NetworkError);
  });
});

/** A throwaway CA, a server certificate for localhost and a client certificate, made with openssl. */
function makeCerts(dir: string) {
  const run = (...a: string[]) => execFileSync("openssl", a, { cwd: dir, stdio: "ignore" });
  run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Test CA");
  run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=localhost");
  fs.writeFileSync(path.join(dir, "ext.cnf"), "subjectAltName=DNS:localhost,DNS:corp.test,IP:127.0.0.1");
  run("x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.pem", "-days", "2", "-extfile", "ext.cnf");
  run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "cli.key", "-out", "cli.csr", "-subj", "/CN=laptop-42");
  run("x509", "-req", "-in", "cli.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "cli.pem", "-days", "2");
  run("pkcs12", "-export", "-in", "cli.pem", "-inkey", "cli.key", "-out", "cli.p12", "-passout", "pass:secret");
}

describe("applying the settings to real traffic", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-certs-"));
  const f = (n: string) => path.join(dir, n);
  let server: https.Server;
  let proxy: http.Server;
  let serverPort = 0;
  let proxyPort = 0;
  const tunnels: string[] = [];
  let restore: (() => void) | null = null;

  beforeAll(async () => {
    makeCerts(dir);
    // A server that asks for a client certificate (it still answers without one, saying so).
    server = https.createServer({ key: fs.readFileSync(f("srv.key")), cert: fs.readFileSync(f("srv.pem")), ca: fs.readFileSync(f("ca.pem")), requestCert: true, rejectUnauthorized: false }, (req, res) => {
      const peer = (req.socket as import("node:tls").TLSSocket).getPeerCertificate();
      res.end(peer?.subject?.CN ? `hello ${peer.subject.CN}` : "hello stranger");
    });
    // A proxy that tunnels CONNECT to our server whatever host was asked, and notes each tunnel.
    proxy = http.createServer((_q, r) => r.writeHead(405).end());
    proxy.on("connect", (req, sock: net.Socket, head) => {
      tunnels.push(req.url ?? "");
      const up = net.connect(serverPort, "127.0.0.1", () => {
        sock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        up.write(head);
        up.pipe(sock).pipe(up);
      });
      up.on("error", () => sock.destroy());
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    serverPort = (server.address() as AddressInfo).port;
    proxyPort = (proxy.address() as AddressInfo).port;
  });

  afterEach(() => {
    restore?.();
    restore = null;
    tunnels.length = 0;
  });
  afterAll(() => {
    server.close();
    proxy.close();
  });

  const settings = (s: Partial<NetworkSettings>): NetworkSettings => ({ proxy: "none", noProxy: [], caFiles: [], systemCa: false, clientCert: null, ...s });
  const get = (url: string) => fetch(url).then((r) => r.text());

  it("doesn't trust the inspection CA until it is added, then does", async () => {
    await expect(get(`https://localhost:${serverPort}/`)).rejects.toThrow();
    restore = applyNetwork(settings({ caFiles: [f("ca.pem")] }), {});
    await expect(get(`https://localhost:${serverPort}/`)).resolves.toBe("hello stranger");
    restore();
    restore = null;
    // Put back: the CA isn't trusted any more.
    await expect(get(`https://localhost:${serverPort}/`)).rejects.toThrow();
  });

  it("offers the client certificate (PKCS#12 or PEM) to fetch and to https.request", async () => {
    restore = applyNetwork(settings({ caFiles: [f("ca.pem")], clientCert: { pfx: f("cli.p12"), passphrase: "secret" } }), {});
    await expect(get(`https://localhost:${serverPort}/`)).resolves.toBe("hello laptop-42");
    const viaHttps = await new Promise<string>((ok, no) =>
      https.get(`https://localhost:${serverPort}/`, (res) => {
        let b = "";
        res.on("data", (d) => (b += d));
        res.on("end", () => ok(b));
      }).on("error", no),
    );
    expect(viaHttps).toBe("hello laptop-42");
    restore();
    restore = applyNetwork(settings({ caFiles: [f("ca.pem")], clientCert: { cert: f("cli.pem"), key: f("cli.key") } }), {});
    await expect(get(`https://localhost:${serverPort}/`)).resolves.toBe("hello laptop-42");
  });

  it("sends traffic through the proxy, except loopback and the hosts that skip it", async () => {
    restore = applyNetwork(settings({ proxy: `http://127.0.0.1:${proxyPort}`, caFiles: [f("ca.pem")] }), {});
    // corp.test doesn't resolve: it only answers because the proxy carries it.
    await expect(get(`https://corp.test:${serverPort}/`)).resolves.toBe("hello stranger");
    expect(tunnels).toEqual([`corp.test:${serverPort}`]);
    await expect(get(`https://localhost:${serverPort}/`)).resolves.toBe("hello stranger");
    expect(tunnels).toHaveLength(1);
  });

  it("uses HTTPS_PROXY and NO_PROXY with the system setting", async () => {
    restore = applyNetwork(settings({ proxy: "system", caFiles: [f("ca.pem")] }), { HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, NO_PROXY: "skip.test" });
    await expect(get(`https://corp.test:${serverPort}/`)).resolves.toBe("hello stranger");
    expect(tunnels).toEqual([`corp.test:${serverPort}`]);
  });

  // Over HTTP/2 a model came at 1 MB/s where HTTP/1.1 gives 25.
  it.each([
    ["directly", {}, {}, "localhost"],
    ["with a client certificate", { clientCert: { pfx: "cli.p12", passphrase: "secret" } }, {}, "localhost"],
    ["through a proxy", { proxy: "system" }, { HTTPS_PROXY: "proxy" }, "corp.test"],
    ["with settings that change nothing", { proxy: "system" }, {}, "localhost"],
  ] as const)("fetches over HTTP/1.1 from a server that also speaks HTTP/2, %s", async (how, s, env, host) => {
    const both = http2.createSecureServer({ key: fs.readFileSync(f("srv.key")), cert: fs.readFileSync(f("srv.pem")), allowHTTP1: true }, (req, res) => void res.end(req.httpVersion));
    await new Promise<void>((r) => both.listen(0, "127.0.0.1", r));
    const port = (both.address() as AddressInfo).port;
    const trusted = tls.getCACertificates("default");
    const usual = serverPort;
    try {
      const plain = how === "with settings that change nothing";
      if (plain) tls.setDefaultCACertificates([...trusted, fs.readFileSync(f("ca.pem"), "utf8")]);
      serverPort = port;
      const client = "clientCert" in s ? { clientCert: { ...s.clientCert, pfx: f(s.clientCert.pfx) } } : {};
      restore = applyNetwork(settings({ ...s, ...client, caFiles: plain ? [] : [f("ca.pem")] }), "HTTPS_PROXY" in env ? { HTTPS_PROXY: `http://127.0.0.1:${proxyPort}` } : {});
      await expect(get(`https://${host}:${port}/`)).resolves.toBe("1.1");
    } finally {
      restore?.();
      restore = null;
      serverPort = usual;
      tls.setDefaultCACertificates(trusted);
      both.close();
    }
  });

  it("changes nothing when a file is missing or a passphrase is wrong", async () => {
    expect(() => applyNetwork(settings({ caFiles: [f("nope.pem")] }), {})).toThrow(/couldn't be read/);
    expect(() => applyNetwork(settings({ caFiles: [f("ca.pem")], clientCert: { pfx: f("cli.p12"), passphrase: "wrong" } }), {})).toThrow(/passphrase/);
    await expect(get(`https://localhost:${serverPort}/`)).rejects.toThrow();
  });
});
