// What a website plays on Linux reaches the loudspeaker (docs/product/desktop-core.md#the-engine-on-linux-and-windows): a page's tone goes
// through the built engine, which reaches no sound service, and the app's real window to PulseAudio, where this listens. A person's
// press starts it. It says how far what is heard lies behind the page's own clock, by marks in the tone.
//   pactl load-module module-null-sink sink_name=none && pactl set-default-sink none    # a loudspeaker that no one hears
//   (cd desktop && npm run build) && cargo build -p ngtr-native --example engine_sound
//   xvfb-run -a node crates/ngtr-native/examples/engine_sound.mjs <the program> [silent]    # silent: it was built without sound
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const [program, silent] = process.argv.slice(2);
if (!program) throw new Error("Which program?");
const root = path.resolve(import.meta.dirname, "../../../..");
const desktop = path.join(root, "desktop");
const engine = path.join(root, "app/browser/build/ngtr-browser/ngtr-browser");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const RATE = 48_000;
/** The tone is louder for a tenth of a second each time so many milliseconds went by. */
const APART = 2000;

// ── The loudspeaker ───────────────────────────────────────────────────────────────────────────────────────────────

/** What was heard, in pieces of 5 ms: how loud each side was, and how often it went up through zero. */
const LONG = RATE / 200;
const heard = [];
/** When the first of them was, in milliseconds. A piece can come late and never early, so the earliest is right. */
let began = Infinity;
process.on("exit", () => ear.kill());
const ear = spawn("parec", ["--device=none.monitor", "--format=float32le", `--rate=${RATE}`, "--channels=2", "--latency-msec=10", "--raw"], { stdio: ["ignore", "pipe", "inherit"] });
let rest = Buffer.alloc(0), samples = 0, last = [0, 0];
ear.stdout.on("data", (d) => {
  const now = Date.now();
  samples += d.length / 8;
  began = Math.min(began, now - (samples / RATE) * 1000);
  rest = Buffer.concat([rest, d]);
  let at = 0;
  for (; rest.length - at >= LONG * 8; at += LONG * 8) {
    const piece = { loud: [0, 0], ups: [0, 0] };
    for (let i = 0; i < LONG * 2; i++) {
      const [v, side] = [rest.readFloatLE(at + i * 4), i % 2];
      piece.loud[side] = Math.max(piece.loud[side], Math.abs(v));
      if (last[side] <= 0 && v > 0) piece.ups[side]++;
      last[side] = v;
    }
    heard.push(piece);
  }
  rest = rest.subarray(at);
});
const pieceAt = (time) => Math.max(0, Math.round((time - began) / 5));
const between = (from, to) => heard.slice(pieceAt(from), pieceAt(to));
const loudest = (pieces) => pieces.reduce((most, p) => Math.max(most, ...p.loud), 0);
/** The longest silence in it, in milliseconds. */
const gap = (pieces) => {
  let [most, now] = [0, 0];
  for (const p of pieces) most = Math.max(most, (now = Math.min(...p.loud) < 0.1 ? now + 5 : 0));
  return most;
};
/** When it got loud after this time, which is a mark. None when it didn't within `within`. */
const louder = (from, within) => {
  for (let i = Math.max(1, pieceAt(from)); i < Math.min(heard.length, pieceAt(from + within)); i++)
    if (loudest([heard[i]]) > 0.5 && loudest([heard[i - 1]]) < 0.5) return began + i * 5;
};

/** How late this listener is by itself: something played from here, without the app. */
async function itself() {
  for (let n = 0; !heard.length; n++) {
    if (n > 200 || ear.exitCode !== null) throw new Error("The loudspeaker can't be listened to.");
    await wait(50);
  }
  const play = spawn("pacat", ["--playback", "--device=none", "--format=float32le", `--rate=${RATE}`, "--channels=2", "--latency-msec=20", "--raw"], { stdio: ["pipe", "ignore", "inherit"] });
  // What is given before it is connected would all wait.
  await wait(1500);
  const from = Date.now();
  let given = 0, mark;
  while (Date.now() - from < 1500) {
    const more = Math.floor((Date.now() - from) * (RATE / 1000)) - given;
    const loud = Date.now() - from > 1000;
    if (loud) mark ??= Date.now();
    play.stdin.write(Buffer.from(new Float32Array(more * 2).fill(loud ? 0.8 : 0).buffer));
    given += more;
    await wait(10);
  }
  play.stdin.end();
  await new Promise((done) => play.on("close", done));
  return louder(mark - 100, 1000) - mark;
}

// ── The website, behind what plays the company's proxy ────────────────────────────────────────────────────────────

const PAGE = `<!doctype html><title>Radio</title><body style="margin: 0; height: 100vh; background: rgb(230 160 30)"><script>
fetch("/told?loaded"); for (const e of ["pointermove", "mousedown", "pointerup", "focus", "blur", "visibilitychange"]) addEventListener(e, (v) => fetch("/told?" + e + Math.round(v.clientX) + "," + Math.round(v.clientY)));
addEventListener("pointerdown", () => {
  const c = new AudioContext(), tone = c.createOscillator(), loud = c.createGain(), from = c.currentTime + 0.2, apart = ${APART / 1000};
  tone.frequency.value = 440;
  for (let n = 0; n < 100; n++) loud.gain.setValueAtTime(0.8, from + n * apart), loud.gain.setValueAtTime(0.25, from + n * apart + 0.1);
  tone.connect(loud).connect(c.destination);
  tone.start(from);
  let n = 0;
  setInterval(() => {
    // The page's own clock: which moment of the sound is heard now, by what Chromium says. Where it doesn't, how far it has made it.
    const out = c.getOutputTimestamp(), mark = from + n * apart;
    const [now, when] = out.contextTime > 0 ? [out.contextTime, out.performanceTime] : [c.currentTime, performance.now()];
    if (now < mark) return;
    fetch("/mark?" + (Date.now() - performance.now() + when - (now - mark) * 1000));
    n++;
  }, 10);
  setTimeout(() => fetch("/told?" + [c.state, c.currentTime, c.getOutputTimestamp().contextTime]), 2000);
  fetch("/told?pressed");
}, { once: true });
</script>`;
/** When the page's marks were, by its own clock. */
const marks = [];
/** What else it says, for when it fails. */
const words = []; let zero = Date.now();
const web = http.createServer((req, res) => {
  const [at, time] = req.url.split("?");
  if (at === "/mark") marks.push(Number(time));
  if (at === "/told") (words.push(time), process.stdout.write(`   ${Date.now() - zero} page: ${time}\n`));
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(at === "/" ? PAGE : "");
});
web.on("connect", (_req, s) => {
  s.on("error", () => undefined);
  s.write("HTTP/1.1 200 OK\r\n\r\n");
  web.emit("connection", s);
});
const port = await new Promise((done) => web.listen(0, "127.0.0.1", () => done(web.address().port)));

// ── The app ───────────────────────────────────────────────────────────────────────────────────────────────────────

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ngtr-sound-"));
const at = (name) => path.join(folder, name);
for (const f of ["home", "data", "project"]) fs.mkdirSync(at(f));
fs.writeFileSync(at("project/index.html"), "<title>mine</title>");
// The real host, beside a stand-in for the bundled web app, which the browser asks nothing.
for (const f of fs.readdirSync(path.join(desktop, "dist"))) if (/^app-host.*js$/.test(f)) fs.cpSync(path.join(desktop, "dist", f), at(`dist/${f}`));
fs.cpSync(path.join(desktop, "build/agent-host"), at("build/agent-host"), { recursive: true });
fs.mkdirSync(at("build/web"), { recursive: true });
fs.writeFileSync(at("build/web/server.js"), `require("node:http").createServer((_req, res) => res.end("{}")).listen(Number(process.env.PORT), "127.0.0.1");`);
fs.writeFileSync(at("package.json"), `{ "type": "commonjs" }`);
fs.writeFileSync(at("dist/package.json"), `{ "type": "module" }`);

const late = await itself();
if (!(Math.abs(late) < 50)) throw new Error(`The listener itself is ${late.toFixed()} ms behind.`);

if (silent) { spawn("openbox", [], { stdio: "ignore" }).unref(); await wait(1500); }
const app = spawn(program, [process.execPath, at("dist/app-host.js"), at("data"), at("project"), engine, `127.0.0.1:${port}`, "http://radio.example/"], {
  env: { ...process.env, HOME: at("home"), NEURALGTR_NATIVE_WEBSITES: "on", NEURALGTR_BROWSER_ENGINE: "on" },
  stdio: ["pipe", "pipe", "inherit"],
});
let said = "", ended = false;
app.stdout.on("data", (d) => (said += d));
app.stdin.on("error", () => undefined);
app.on("close", () => (ended = true));

const faults = [];
const holds = (what, yes) => (console.log(`${yes ? "yes" : "NO "}  ${what}`), yes || faults.push(what));
async function until(what, there, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; !there(); await wait(20)) if (ended || Date.now() > end) throw new Error(`It never came: ${what}`);
}
/** The panel does something, and has said so. */
async function does(op) {
  app.stdin.write(`${op}\n`);
  await until(op, () => new RegExp(`^${op}: `, "m").test(said));
  said = said.replace(`${op}: `, `${op} was: `);
  return Date.now();
}
const x = (...words) => execFileSync("xdotool", words, { encoding: "utf8" }).trim();
/** How far each mark since then is heard behind the page's clock. The newest may still be on its way. */
const behind = (from) => marks.filter((m) => m >= from && m < Date.now() - 1000).map((m) => ({ after: m - from, by: louder(m - 100, APART - 200) - m }));
const told = (name, all) => console.log(`${name}: ${all.map((d) => `${d.by.toFixed()} ms after ${(d.after / 1000).toFixed(1)} s`).join(", ")}`);

try {
  await until("the page", () => /^open: /m.test(said), 90);
  await wait(4000);
  const opened = Date.now();
  const id = x("search", "--onlyvisible", "--name", "NeuralGTR trial").split("\n")[0];
  const size = Object.fromEntries(x("getwindowgeometry", "--shell", id).split("\n").map((l) => l.split("=")));
  const there = [+size.X + Math.round(size.WIDTH * 0.85), +size.Y + Math.round(size.HEIGHT * 0.6)].map(String);
  const say = (w) => console.log(`${Date.now() - zero} ${w}`);
  let shot = 0;
  const look = () => (execFileSync("import", ["-window", "root", `${process.env.RUNNER_TEMP}/seen-${silent ? "b" : "a"}${++shot}.png`]), say(`picture ${shot}`));
  const press = async () => (say("press"), x("mousedown", "1"), await wait(100), x("mouseup", "1"), await wait(700));
  look();
  zero = Date.now();
  x("mousemove", ...there);
  const focus = () => say(`focus ${x("getwindowfocus", "-f")} of ${id}`);
  focus();
  if (!silent) {
    say("focus and escape at once"); x("windowfocus", "--sync", id, "key", "Escape");
    await wait(900); focus(); look();
    say("escape again"); x("key", "Escape"); await wait(900); look();
    await press(); await press();
  } else {
    say("escape, focus from the window manager"); x("key", "Escape");
    await wait(900); look();
    const other = spawn("xterm", ["-geometry", "20x5+0+0"], { stdio: "ignore" }); other.unref();
    await wait(2500); focus(); look();
    say("one press while another window has the keyboard"); await press(); focus(); look();
    await wait(1500); say("a second press"); await press();
  }
  await until("the page's own clock", () => marks.length > 0, 20);
  const start = marks[0];
  await until("eleven seconds of it", () => Date.now() > start + 11_500);
  const plays = between(start + 1000, start + 11_000);

  if (silent) {
    holds("the page's clock went on", marks.length >= 5);
    holds("without sound in the app nothing is heard", loudest(between(start - 1000, start + 11_000)) < 0.01);
    holds("without sound in the app nobody plays", JSON.parse(execFileSync("pactl", ["-f", "json", "list", "sink-inputs"], { encoding: "utf8" })).length === 0);
  } else {
    for (const side of [0, 1]) {
      const ups = plays.reduce((n, p) => n + p.ups[side], 0) / 10;
      holds(`440 waves a second at the ${side ? "right" : "left"}: ${ups}`, Math.abs(ups - 440) < 10);
    }
    holds(`no long gap in ten seconds: ${gap(plays)} ms`, gap(plays) <= 60);
    const list = (what) => JSON.parse(execFileSync("pactl", ["-f", "json", "list", what], { encoding: "utf8" })).map((c) => c.properties);
    const who = list("sink-inputs").map((p) => `${p["application.process.id"]} ${p["application.process.binary"]}`);
    holds(`only the app plays: ${who}`, who.length === 1 && who[0].startsWith(`${app.pid} `));
    const all = list("clients").map((p) => String(p["application.process.binary"] ?? p["application.name"]));
    holds(`the engine reaches no sound service: ${all}`, !all.some((c) => /ngtr-browser|chrom/i.test(c)));

    const first = behind(start);
    told("Behind the page's clock", first);
    // Held up for a second, as when the computer is busy.
    process.kill(app.pid, "SIGSTOP");
    await wait(1000);
    process.kill(app.pid, "SIGCONT");
    const free = Date.now();
    await wait(9500);
    const then = behind(free);
    told("After it was held up", then);
    const settled = [...first.filter((d) => d.after > 1500), ...then.filter((d) => d.after > 2000)];
    // A film's words may come this much after its picture before anybody minds.
    holds("it is never more than 0.15 seconds behind", settled.length > 4 && settled.every((d) => d.by < 150));

    const off = await does("mute");
    await wait(2500);
    holds("a muted page is heard no more", loudest(between(off + 500, off + 2400)) < 0.01);
    const on = await does("mute");
    await wait(5000);
    holds("it is heard again", gap(between(on + 1000, on + 4800)) <= 60);
    told("After it was muted", behind(on));
    const gone = await does("close");
    await wait(2500);
    holds("a closed page is heard no more", loudest(between(gone + 500, gone + 2400)) < 0.01);
  }
} catch (e) {
  faults.push(e.message);
  // What there was instead.
  if (process.env.NGTR_TRIAL_PICTURE) execFileSync("import", ["-window", "root", process.env.NGTR_TRIAL_PICTURE]);
}
app.stdin.write("end\n");
for (let n = 0; n < 500 && !ended; n++) await wait(20);
app.kill("SIGKILL");
ear.kill();
fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
if (faults.length || process.env.NGTR_TRIAL_TELL) console.log(`${said.slice(0, 12_000)}\nThe page: ${words.join("; ")}; ${marks.length} marks`);
if (faults.length) {
  console.error(faults.join("\n"));
  process.exit(1);
}
console.log(silent ? "Without sound the app plays nothing." : "What a website plays is heard, and nobody but the app plays it.");
process.exit(0);
