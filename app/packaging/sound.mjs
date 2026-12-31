// Whether what plays through ALSA in a package's surroundings reaches the desktop's sound service, as the app's sound has to on Linux:
//   dbus-run-session node app/packaging/sound.mjs <how Python is started where the package runs>
// such as `python3`, or `flatpak run --command=python3 com.neuralgtr.NeuralGTR`. It starts PipeWire, or PulseAudio where that is what is installed, with a
// loudspeaker that nobody hears, has press/tone.py play there, and listens. On a machine without a sound card, such as CI's, there is no other way to be heard.
// It needs pactl and parec. The app itself plays nothing here: its own part is tried in crates/ngtr-app.
import { execFile, spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const RATE = 48_000;

/** Waves a second in the loudest second of it, of the left side: 0 when all of it is quiet. */
export function pitch(raw) {
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 8)));
  const left = all.filter((_, i) => i % 2 === 0);
  let [best, waves] = [0.01, 0];
  for (let from = 0; from + RATE <= left.length; from += RATE / 10) {
    const second = left.subarray(from, from + RATE);
    const loud = Math.sqrt(second.reduce((sum, v) => sum + v * v, 0) / RATE);
    if (loud > best) [best, waves] = [loud, second.filter((v, i) => i && second[i - 1] < 0 && v >= 0).length];
  }
  return waves;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const has = (name) => spawnSync("sh", ["-c", `command -v ${name}`]).status === 0;

async function listens(command) {
  const env = { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? mkdtempSync(path.join(os.tmpdir(), "sound-")) };
  const pactl = (...words) => spawnSync("pactl", words, { env, encoding: "utf8", timeout: 10_000 });
  const service = has("pipewire-pulse") ? [["pipewire"], ["wireplumber"], ["pipewire-pulse"]] : [["pulseaudio", "-n", "--exit-idle-time=-1", "--load=module-native-protocol-unix"]];
  const running = [];
  let said = "";
  const start = ([program, ...words]) => {
    const child = spawn(program, words, { env });
    child.on("error", (e) => (said += `${e.message}\n`));
    child.stderr.on("data", (d) => (said += d));
    running.push(child);
    return child;
  };
  try {
    for (const program of service) start(program);
    for (let i = 0; pactl("info").status !== 0; i++) {
      if (i === 100) throw new Error("The sound service didn't come.");
      await wait(200);
    }
    for (const words of [["load-module", "module-null-sink", "sink_name=nobody"], ["set-default-sink", "nobody"]]) {
      // PipeWire answers before its session manager is there, and until then it has no loudspeaker to choose ("Not supported").
      let last;
      for (let i = 0; i < 50 && (last = pactl(...words)).status !== 0; i++) await wait(200);
      if (last.status !== 0) throw new Error(`pactl ${words[0]}: ${last.stderr}`);
    }
    const heard = [];
    start(["parec", "--device=nobody.monitor", "--format=float32le", `--rate=${RATE}`, "--channels=2", "--raw"]).stdout.on("data", (d) => heard.push(d));
    await wait(1000);
    const [program, ...words] = command;
    // Not spawnSync: parec's pipe has to be read all the while, or it is full after a fifth of a second.
    await promisify(execFile)(program, [...words, path.join(import.meta.dirname, "press", "tone.py")], { env, timeout: 60_000 }).catch((e) => {
      throw new Error(`Nothing could be played: ${e.message}${e.stdout ?? ""}`);
    });
    await wait(1000);
    const waves = pitch(Buffer.concat(heard));
    if (Math.abs(waves - 440) > 10) throw new Error(`440 waves a second were played, and ${waves} arrived.`);
    console.log(`What is played through ALSA arrives at ${service[0][0]}.`);
  } catch (e) {
    throw new Error(`${e.message}\n${said}`);
  } finally {
    for (const child of running) child.kill();
  }
}

if (process.argv[1] === import.meta.filename) {
  try {
    await listens(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
