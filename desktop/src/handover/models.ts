/**
 * The other app's local models, taken over with the rest (docs/product/desktop-core.md#models): both apps then have the same
 * files. What can't come is named, and nothing about them stops the rest.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

import { settingsFrom, type CustomModel, type LocalModel } from "../local-core.js";
import { choiceFrom } from "../local-engines-rules.js";
import { earlierEngine, earlierModels, earlierOwn, earlierSettings, fileOf, takeAdapter, takeModel } from "../local-earlier.js";
import { modelIdFromName } from "../local-rules.js";

import type { Again } from "./format.js";
import type { Run } from "./merge.js";

/** The app's own list as it is; one that can't be read isn't ours to replace. */
function own<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  const v: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(v)) throw new Error(`${path.basename(file)} isn't a list.`);
  return v as T[];
}
function keep(file: string, value: unknown): void {
  writeFileSync(`${file}.handover`, JSON.stringify(value, null, 2), { mode: 0o600, flush: true });
  renameSync(`${file}.handover`, file);
}

const ofModels = (a: Again) => ["model", "own", "engine", "mlx"].includes(a.what);

/** Adds them, and gives what is to be set up here: `sent` is what the other app named, for when its folder isn't seen from here. */
export function addModels(r: Pick<Run, "data" | "known" | "count">, electronData: string | null, sent: Again[]): Again[] {
  try {
    const models = electronData && path.resolve(electronData) !== path.resolve(r.data) ? earlierModels(electronData) : null;
    if (models) return [...sent.filter((a) => !ofModels(a)), ...take(r, electronData!, models)];
    const names = new Set([...own<LocalModel>(path.join(r.data, "local-models.json")), ...own<CustomModel>(path.join(r.data, "local-custom.json"))].map((m) => m.name));
    return sent.filter((a) => !ofModels(a) || !names.has(a.name));
  } catch (e) {
    console.error("The other app's local models couldn't be added:", e);
    return sent;
  }
}

function take(r: Pick<Run, "data" | "known" | "count">, from: string, models: NonNullable<ReturnType<typeof earlierModels>>): Again[] {
  const again: Again[] = [];
  const [listFile, ownFile] = [path.join(r.data, "local-models.json"), path.join(r.data, "local-custom.json")];
  const [list, mine] = [own<LocalModel>(listFile), own<CustomModel>(ownFile)];
  const ids = () => [...list, ...mine].map((m) => m.id);
  /** What each is called here, for the user's own on top of them. */
  const here = new Map<string, LocalModel>();
  let brought = false;
  let mlx = false;
  for (const m of models) {
    const id = `model/${m.id}`;
    const file = fileOf(m);
    const had = file === null ? undefined : (list.find((x) => existsSync(x.path) && fileOf(x) === file) ?? list.find((x) => m.repo && x.repo === m.repo && x.quant === m.quant && (x.engine ?? "llama") === (m.engine ?? "llama") && existsSync(x.path)));
    if (had) here.set(m.id, had);
    if (had || r.known("models", id)) {
      r.count("models", id, "already");
      continue;
    }
    const taken = takeModel(from, m, path.join(r.data, "models"));
    if (!taken) {
      again.push({ what: "model", name: m.name });
      continue;
    }
    const made: LocalModel = { id: ids().includes(m.id) ? modelIdFromName(m.id, ids()) : m.id, ...taken };
    list.push(made);
    // Before the next one: an app that is closed now finds in its list what it has.
    keep(listFile, list);
    here.set(m.id, made);
    brought = true;
    mlx ||= made.engine === "mlx";
    r.count("models", id, "added");
  }
  for (const c of earlierOwn(from)) {
    const id = `own/${c.id}`;
    const base = "cannot" in c ? undefined : here.get(c.base);
    if (r.known("models", id) || (base && mine.some((x) => x.id === c.id && x.name === c.name && x.base === base.id))) {
      r.count("models", id, "already");
      continue;
    }
    const adapter = base && !("cannot" in c) && c.adapter ? takeAdapter(from, c.adapter, path.join(r.data, "adapters"), base) : undefined;
    if ("cannot" in c || !base || adapter === null) {
      again.push({ what: "own", name: c.name });
      continue;
    }
    mine.push({ id: ids().includes(c.id) ? modelIdFromName(c.id, ids()) : c.id, name: c.name, base: base.id, system: c.system, options: c.options, scale: c.scale, ...(adapter ? { adapter } : {}) });
    keep(ownFile, mine);
    r.count("models", id, "added");
  }
  settings(r.data, from, here);
  // An engine is a program, which this app downloads and checks for itself.
  if (mlx && !existsSync(path.join(r.data, "mlx"))) again.push({ what: "mlx", name: "" });
  const engine = brought && !choiceFrom(ownJson(path.join(r.data, "engines", "use.json"))).use ? choiceFrom(earlierEngine(from)).use : null;
  if (engine) again.push({ what: "engine", name: engine.toUpperCase() });
  return again;
}

function ownJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** The settings for all models, while the user hasn't changed any here. Not its folder, and nothing that keeps conversations on the disk. */
function settings(data: string, from: string, here: Map<string, LocalModel>): void {
  const file = path.join(data, "local-settings.json");
  const theirs = earlierSettings(from);
  if (existsSync(file) || !theirs) return;
  const { idleMinutes, loadWhen, loadIn, context, speakWith, speakVoice, listenWith } = settingsFrom(theirs);
  const speaker = here.get(speakWith ?? "")?.id ?? null;
  keep(file, { idleMinutes, loadWhen, loadIn, context, speakWith: speaker, speakVoice: speaker && (speakVoice?.slice(0, 100) ?? null), listenWith: here.get(listenWith ?? "")?.id ?? null });
}

