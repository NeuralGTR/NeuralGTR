// The browser engine, built on one machine for the packages made on others: `node app/packaging/engine-part.mjs <folder>` puts it, unsigned, into
// `<folder>/engine-<system>-<processor>.tar` and tells GitHub its SHA-256 (.github/workflows/engine-parts.yml). A package's script takes it
// (engine-files.mjs) when NGTR_ENGINE_PARTS names that folder and NGTR_ENGINE_SUMS has the hashes, as JSON; only the very file is taken.
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { layEngine } from "./engine-files.mjs";
import { out, run } from "./stage.mjs";

const keyOf = (arch) => `${process.platform}-${arch}`;

async function sum(file) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex");
}

/** Whether another machine made the engine for this run. */
export const handedOver = () => !!process.env.NGTR_ENGINE_PARTS;

/** Unpacks the engine for this processor into `to`, once it is the one that was built for this run. */
export async function takePart(arch, to) {
  const file = path.join(path.resolve(process.env.NGTR_ENGINE_PARTS), `engine-${keyOf(arch)}.tar`);
  const wanted = JSON.parse(process.env.NGTR_ENGINE_SUMS || "{}")[keyOf(arch)];
  if (!/^[0-9a-f]{64}$/.test(wanted ?? "")) throw new Error(`NGTR_ENGINE_SUMS has no hash of the engine for ${keyOf(arch)}.`);
  if (!existsSync(file)) throw new Error(`There is no ${file}.`);
  const is = await sum(file);
  if (is !== wanted) throw new Error(`${file} isn't the engine that this run built: ${is}, not ${wanted}.`);
  mkdirSync(to, { recursive: true });
  run("tar", ["-xf", file, "-C", to]);
}

async function make(folder) {
  mkdirSync(out, { recursive: true });
  mkdirSync(folder, { recursive: true });
  const laid = mkdtempSync(path.join(out, "engine-part-"));
  try {
    await layEngine(laid);
    const file = path.join(folder, `engine-${keyOf(process.arch)}.tar`);
    // Without what macOS keeps beside a file, which would come out as files of their own elsewhere.
    run("tar", ["-cf", file, "-C", laid, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    const line = `${keyOf(process.arch)}=${await sum(file)}\n`;
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line);
    process.stdout.write(line);
  } finally {
    rmSync(laid, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Say the folder to put it in.");
  if (handedOver()) throw new Error("NGTR_ENGINE_PARTS is set: this would only pack that one again.");
  await make(path.resolve(process.argv[2]));
}
