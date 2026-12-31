// The README's demo (docs/product/web.md#readme-images): NeuralGTR Desktop in use, as docs/images/demo.gif.
// Needs Rust and ffmpeg. No window opens and no model is called: the app's sample (app/crates/ngtr-app/examples/sample.rs)
// does the steps below with made-up chats and sessions, and saves what it draws as pictures that move.
//   node scripts/readme/demo.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "docs/images/demo.gif");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "neuralgtr-demo-"));

/** What the sample shows (NGTR_SAMPLE_CHATS; its Code sessions without one), and what is done there. */
const scenes = [
  // A chart from a model on this computer, and the models there are to choose from.
  { chats: "readme", steps: ["wait 0.5", "click #model", "wait 0.5", "key escape"] },
  // A Code session that fixed a bug, and what it changed.
  { steps: ["wait 0.5", "click #side-changes", "click #change-src/cart.ts", "wait 1"] },
  // Settings, Models.
  { chats: "readme", steps: ["click #to-settings", 'click "Models"', "wait 1.5"] },
];

try {
  const sample = ["run", "--quiet", "--locked", "-p", "ngtr-app", "--example", "sample", "--"];
  const clips = scenes.map(({ chats, steps }, i) => {
    const clip = path.join(folder, `${i}.png`);
    const { NGTR_SAMPLE_CHATS: _, ...env } = process.env;
    const args = ["--system-fonts", "--set", "size 1280x800, dark", "--clip", clip, ...steps.flatMap((s) => ["--do", s])];
    execFileSync("cargo", [...sample, ...args], { cwd: path.join(root, "app"), env: chats ? { ...env, NGTR_SAMPLE_CHATS: chats } : env, stdio: ["ignore", "ignore", "inherit"] });
    return clip;
  });
  const same = clips.map((_, i) => `[${i}]fps=12,scale=1000:-1:flags=lanczos,setsar=1,format=rgb24[s${i}]`).join(";");
  const all = clips.map((_, i) => `[s${i}]`).join("");
  const gif = `${same};${all}concat=n=${clips.length}[c];[c]split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...clips.flatMap((c) => ["-i", c]), "-filter_complex", gif, out]);
  console.log(`saved docs/images/demo.gif (${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
