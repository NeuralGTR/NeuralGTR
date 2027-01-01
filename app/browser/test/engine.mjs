// Starts the built engine as the app does, and speaks with it: for engine.test.mjs.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { processes } from "./system.mjs";

const built = { darwin: "ngtr-browser.app/Contents/MacOS/ngtr-browser", linux: "ngtr-browser/ngtr-browser", win32: "ngtr-browser/ngtr-browser.exe" };
export const program = path.resolve(import.meta.dirname, "../build", built[process.platform]);
/** What the app gives it (crates/ngtr-engine). */
const environment = (folder) =>
  ({ linux: { HOME: folder, CHROME_LOG_FILE: "/dev/null/none" }, win32: { TEMP: folder, TMP: folder, SystemRoot: process.env.SystemRoot } })[process.platform] ?? {};
/** What still runs: nothing here ends by itself, and a test that failed never came to its end. */
const running = new Set();
/** The engines of the test that runs. */
export const engines = new Set();
const noted = (stop) => {
  const once = async () => running.delete(once) && (await stop());
  running.add(once);
  return once;
};
/** Has a server listen on this computer, and gives what ends it, with all that is connected: also what goes through a tunnel, which
 *  a server doesn't close by itself. */
export async function listen(server) {
  const all = new Set();
  // An engine that ends lets go of its connections as it likes.
  server.on("connection", (s) => (all.add(s), s.on("error", () => undefined), s.on("close", () => all.delete(s))));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return noted(() => (all.forEach((s) => s.destroy()), server.close()));
}
/** Ends all of it, or the test program would wait for it for ever. */
export const stopAll = async () => {
  for (const stop of [...running].reverse()) await stop();
};
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Waits until `ask` gives something, and says what was missing when it never does. */
export async function until(what, ask, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(30)) {
    const got = await ask();
    if (got) return got;
  }
  throw new Error(`Never came: ${what}`);
}

/** A way out that asks for a password and knows one website, `site.test`, also as `site.localhost`, which counts as
 *  safe enough to ask for a camera, another one, `other.localhost`,
 *  and one with a name of one word, as in a company's own network, `intranet`. It notes everything anyone asks it for. */
export async function startProxy(site) {
  const asked = [];
  const password = "p4ss-" + Math.random().toString(36).slice(2);
  const right = "Basic " + Buffer.from(`app:${password}`).toString("base64");
  const server = http.createServer((q, s) => {
    if (q.headers["proxy-authorization"] !== right) return s.writeHead(407, { "proxy-authenticate": 'Basic realm="ngtr"' }).end();
    asked.push(q.url);
    const url = new URL(q.url);
    if (!["site.test", "site.localhost", "below.site.localhost", "other.localhost", "intranet"].includes(url.hostname)) return s.writeHead(403).end("refused");
    site(url, s, q);
  });
  const ways = {};
  server.on("connect", (q, socket) => {
    asked.push(q.url);
    if (q.headers["proxy-authorization"] !== right) return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="ngtr"\r\ncontent-length: 0\r\n\r\n');
    if (!ways[q.url]) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    const there = net.connect(ways[q.url], "127.0.0.1", () => (socket.write("HTTP/1.1 200 OK\r\n\r\n"), there.pipe(socket).pipe(there)));
    for (const s of [there, socket]) s.on("error", () => (there.destroy(), socket.destroy()));
  });
  const stop = await listen(server);
  return { address: `127.0.0.1:${server.address().port}`, user: "app", password, asked, ways, stop };
}

/** A key and a certificate with these `limits`, as `openssl` writes them, signed by `by` or by itself. */
function certify(name, limits, by) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-certificate-"));
  const [key, ask, cert, ext] = ["key", "ask", "cert", "ext"].map((f) => path.join(folder, f));
  writeFileSync(ext, limits.join("\n"));
  const openssl = (...all) => execFileSync("openssl", all, { stdio: "ignore" });
  openssl("req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-pkeyopt", "ec_param_enc:named_curve", "-nodes", "-subj", `/CN=${name}`, "-keyout", key, "-out", ask);
  const serial = String(1 + Math.floor(Math.random() * 1e9));
  openssl("x509", "-req", "-sha256", "-in", ask, "-days", "2", "-set_serial", serial, "-extfile", ext, "-out", cert, ...(by ? ["-CA", by.cert, "-CAkey", by.key] : ["-signkey", key]));
  return { key, cert, gone: () => rmSync(folder, { recursive: true }) };
}

/** An authority made for one test, which only the engine is told of: `text` is what the app gives it. */
export function makeAuthority({ ca = "CA:TRUE", usage = "keyCertSign", limits = [], by } = {}) {
  const its = certify(`Made for a test ${Math.random()}`, [`basicConstraints=critical,${ca}`, `keyUsage=critical,${usage}`, "subjectKeyIdentifier=hash", ...limits], by);
  return { ...its, text: readFileSync(its.cert, "utf8").replace(/-----[^-]+-----|\s/g, "") };
}

/** A website with a certificate for `name`, signed by such an authority. Those `between` are sent along. */
export async function startSigned(proxy, authority, name, between = []) {
  const its = certify(name, [`subjectAltName=DNS:${name}`, "basicConstraints=critical,CA:FALSE", "extendedKeyUsage=serverAuth"], authority);
  const server = await startSecure(proxy, name, readFileSync(its.key), [its, ...between].map((c) => readFileSync(c.cert, "utf8")).join(""));
  its.gone();
  return server;
}

export async function startSecure(proxy, name, key, cert) {
  const got = [];
  const server = https.createServer({ key, cert }, (q, s) => (got.push(q.url), s.end("<title>got in</title><script>window.inside = 1</script>")));
  const stop = await listen(server);
  proxy.ways[`${name}:443`] = server.address().port;
  return { got, stop };
}

/** A website with a certificate that it made itself, as `name`. */
export async function startUnknown(proxy, name) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-certificate-"));
  const [key, cert] = [path.join(folder, "key"), path.join(folder, "cert")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${name}`, "-addext", `subjectAltName=DNS:${name}`, "-keyout", key, "-out", cert], { stdio: "ignore" });
  const server = await startSecure(proxy, name, readFileSync(key), readFileSync(cert));
  rmSync(folder, { recursive: true });
  return server;
}

/** A server on this computer that nobody may reach. */
export async function startTrap() {
  const reached = [];
  const server = net.createServer((s) => (reached.push(1), s.destroy()));
  const stop = await listen(server);
  return { port: server.address().port, reached, stop };
}

/** What is in a file. Windows lets nobody read one that Chromium locks, not even when it is empty, as those are. */
const held = (file) => (statSync(file).size ? readFileSync(file) : Buffer.alloc(0));

/** All files of a folder and those below it, while the engine uses them: the name and the bytes of each. When one went away meanwhile
 *  they are listed again, as it may have got another name. */
export const written = (folder) => {
  for (let tries = 1; ; tries++) {
    try {
      const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
      return files.map((file) => ({ file: path.relative(folder, file), bytes: held(file) }));
    } catch (e) {
      if (e.code !== "ENOENT" || tries === 20) throw e;
    }
  }
};

/** What the app says of an extension it was told yes to (`sumOf` in desktop/src/code/browser-extensions.ts). */
const sumOf = (folder) => {
  const hex = (of) => createHash("sha256").update(of).digest("hex");
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  const all = files.map((f) => [path.relative(folder, f).replaceAll(path.sep, "/"), hex(readFileSync(f))]).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return hex(all.map(([name, its]) => `${its} ${name}\0`).join(""));
};

/** Why `noMore` can't be tried on this Linux, or false. */
export const noRoom = () => {
  const rule = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
  return existsSync(rule) && readFileSync(rule, "utf8").trim() === "1" && "Ubuntu's rule lets the test make no room of its own";
};
/** For `inside`, on Linux: the engine is started where the system gives out no more of these. Where the test couldn't set that, it
 *  says so and nothing is started. */
export const noMore = (what) => ["unshare", "--user", "--map-root-user", "sh", "-c", `echo 0 > /proc/sys/user/${what} || exit 99; exec "$@"`, "sh"];

/** For `start` in the Flatpak: the engine in /opt, started outside of it as `outside` in crates/ngtr-system/src/locked.rs does. */
export const fromFlatpak = () => ({
  at: "/opt/neuralgtr-desktop-browser/ngtr-browser/ngtr-engine-starter",
  inside: ["/usr/bin/env", ...["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"].filter((n) => process.env[n]).map((n) => `${n}=${process.env[n]}`), "/usr/bin/flatpak-spawn", "--host", "--watch-bus"],
});

/** `inside`: a command that starts it. `at`: another copy of the engine. `sites`: what the app has of each site, kept as the app does it.
 *  `extensions`: their folders, or with what each had stored. */
export function start(proxy, { at = program, first, inside = [], args = [], pages = "web", downloads, certificates, cookies, languages, sites, extensions, heard: carry = () => undefined } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-browser-"));
  const [command, ...options] = [...inside, at, ...args];
  const child = spawn(command, options, { stdio: ["pipe", "pipe", "pipe"], cwd: folder, env: environment(folder), detached: process.platform !== "win32" });
  const began = Date.now(), times = [];
  const said = [], sounds = [], pictures = new Map(), answers = new Map(), events = [];
  let rest = Buffer.alloc(0), errors = "", id = 0, left;
  child.stderr.on("data", (d) => (errors += d));
  child.stdin.on("error", () => undefined);
  child.stdout.on("data", (d) => {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= 9 && rest.length >= 9 + rest.readUInt32LE(5)) {
      const [kind, page, body] = [String.fromCharCode(rest[0]), rest.readInt32LE(1), rest.subarray(9, 9 + rest.readUInt32LE(5))];
      rest = rest.subarray(9 + body.length);
      if (kind === "p") pictures.set(page, { width: body.readUInt32LE(0), height: body.readUInt32LE(4), rows: Buffer.from(body.subarray(8)), count: (pictures.get(page)?.count ?? 0) + 1 });
      else if (kind === "a") sounds.push({ page, rate: body.readUInt32LE(0), sides: body.readUInt32LE(4), samples: Array.from({ length: (body.length - 8) / 4 }, (_, i) => body.readFloatLE(8 + i * 4)) });
      else if (kind === "s") {
        const m = JSON.parse(body);
        said.push({ page, ...m });
        times.push(Date.now() - began);
        // Nobody hears a test. Whether a video has sound is asked of the page.
        if (m.said === "opened") tell({ mute: { page, on: true } });
        if (sites && m.said === "site") m.all ? sites.set(m.site, m.all) : sites.delete(m.site);
        if (sites && m.said === "site-less") sites.get(m.site)?.databases.length ? sites.set(m.site, { ...sites.get(m.site), local: [] }) : sites.delete(m.site);
        if (sites && m.said === "site-wanted") sites.wanted ? sites.wanted(m.site, tell) : tell({ site: { site: m.site, all: sites.get(m.site) } });
        carry({ page, said: m });
      } else {
        const m = JSON.parse(body);
        carry({ page, tools: m });
        if (answers.has(m.id)) answers.get(m.id)(m);
        else events.push({ page, ...m });
      }
    }
  });
  const ended = new Promise((done) => child.on("exit", (code) => ((left = existsSync(folder) ? readdirSync(folder, { recursive: true }) : []), rmSync(folder, { recursive: true, force: true, maxRetries: 5 }), done(code))));
  const tell = (order) => child.stdin.write(`${JSON.stringify(order)}\n`);
  tell(first ?? { pages, proxy: { address: proxy.address, user: proxy.user, password: proxy.password }, folder, downloads, certificates, cookies, languages, sites: !!sites, extensions: extensions?.map((e) => (typeof e === "string" ? { folder: e } : e)).map((e) => ({ ...e, sum: e.sum ?? sumOf(e.folder) })) });
  /** To start it has a minute, as the app gives it for its own pages (`BEGINS` in own_pages.rs). */
  const heard = (what, page) => until(`${what} of page ${page ?? "any"}`, () => said.find((s) => s.said === what && (page === undefined || s.page === page)), what === "ready" ? 60_000 : undefined);

  const tools = (page, method, params = {}) =>
    Promise.race([
      new Promise((done, fail) => {
        const mine = ++id;
        answers.set(mine, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
        tell({ tools: { page, message: { id: mine, method, params } } });
      }),
      wait(10_000).then(() => Promise.reject(new Error(`${method} never answered`))),
    ]);
  /** Runs beside the page's own scripts, as the app's do. */
  const run = async (page, expression) => {
    const { frameTree } = await tools(page, "Page.getFrameTree");
    const { executionContextId: contextId } = await tools(page, "Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "neuralgtr" });
    const r = await tools(page, "Runtime.evaluate", { contextId, expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  /** Runs as one of the page's own scripts: the engine lets nobody do that, so it is put in the page. */
  const js = async (page, expression) => {
    const script = `{ const me = document.currentScript, end = (k, v) => (me.dataset[k] = JSON.stringify(v) ?? "null");
      Promise.resolve().then(() => (${expression})).then((v) => end("ok", v), (e) => end("no", String(e))); }`;
    const { ok, no } = await run(
      page,
      `new Promise((done) => {
        const s = document.createElement("script");
        new MutationObserver(() => done({ ...s.dataset })).observe(s, { attributes: true });
        s.textContent = ${JSON.stringify(script)};
        document.documentElement.append(s);
      })`,
    );
    if (no) throw new Error(no);
    return JSON.parse(ok);
  };
  let asks = 0;
  async function open(url, size = { width: 400, height: 300, scale: 1 }, ms = undefined) {
    const ask = ++asks;
    tell({ open: { ask, size } });
    const { page } = await until("the page", () => said.find((s) => s.said === "opened" && s.ask === ask));
    if (url) {
      tell({ go: { page, url } });
      const gone = () => said.some((s) => s.page === page && s.said === "crashed");
      await until(url, () => {
        if (gone()) throw new Error(`${url} was stopped while it opened, or its process ended`);
        return js(page, `location.href === ${JSON.stringify(url)} && document.readyState === "complete"`).catch(() => false);
      }, ms);
      // Chromium passes over presses on a page that nobody has seen yet.
      await js(page, "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))).then(() => 1)");
    }
    return page;
  }
  const press = async (page, x, y) => {
    for (const type of ["mousePressed", "mouseReleased"]) await tools(page, "Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  /** The color at a pixel, as red, green, blue. */
  const color = (page, x, y) => {
    const p = pictures.get(page);
    if (!p || x >= p.width || y >= p.height) return undefined;
    const at = (y * p.width + x) * 4;
    return [p.rows[at + 2], p.rows[at + 1], p.rows[at]].join();
  };
  /** With all its processes, as the app does it: one that it holds would stay for good. */
  const kill = () => (process.platform === "win32" ? child.kill("SIGKILL") : process.kill(-child.pid, "SIGKILL"));
  /** It has as long as in the app (crates/ngtr-engine), which then ends it. */
  const stop = noted(async () => {
    tell("quit");
    if (await Promise.race([ended.then(() => false), wait(6000).then(() => true)])) {
      kill();
      await ended;
      throw new Error("The engine didn't end by itself.");
    }
  });
  /** What to know when a test failed. */
  const story = () => {
    const last = [...said.keys()].filter((i) => said[i].said !== "console" || said[i].level !== "info").slice(-40).map((i) => `${times[i]} ms ${JSON.stringify(said[i]).slice(0, 300)}`);
    const all = child.exitCode === null ? processes(child.pid).map((p) => `${p.pid} of ${p.parent}, ${p.doing ?? ""} ${Math.round(p.memory)} MB: ${p.command.slice(0, 200)}${p.command.includes("--extension-process") ? " (an extension's)" : ""}`) : [`It ended with ${child.exitCode}.`];
    return ["What the engine said last:", ...last, "Its errors:", errors.slice(-2000), "Its processes:", ...all].join("\n  ");
  };
  const its = { child, folder, said, sounds, began, times, pictures, events, tell, heard, tools, run, js, open, press, color, ended, stop, kill, story, errors: () => errors, left: () => left };
  engines.add(its);
  return its;
}
