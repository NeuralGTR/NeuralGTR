/**
 * The models that the Electron app downloaded, for the native one (docs/product/desktop-core.md#models): both use the same
 * file, which each app has under a name of its own, so nothing is downloaded or stored twice and deleting it in one app leaves
 * the other's. The list and the files are taken for what any program of the user's may have put there: checked, no link is
 * followed, and nothing that is here is replaced.
 */

import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, type BigIntStats } from "node:fs";
import path from "node:path";

import { cleanCustom, type CustomOptions } from "@/lib/models/local-custom";
import { repoIdOk } from "@/lib/models/local-catalog";

import { readGguf } from "./gguf.js";
import type { CustomModel, LocalModel } from "./local-core.js";
import { mlxFileOk, mlxFolder } from "./local-mlx-rules.js";
import { notAModel } from "./local-rules.js";

/** More than any list of models needs. */
const MAX_LIST = 16 * 1024 * 1024;
const MAX_MODELS = 1000;
const MAX_NAME = 200;
/** What `modelIdFromName` makes. */
const ID = /^[a-z0-9.-]{1,60}$/;
const SPLIT = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;
const MAX_PARTS = 500;

/** One of its models as its list has it, cleaned. */
export interface EarlierModel {
  /** Its id there, which the user's own models name their base by. */
  id: string;
  name: string;
  /** Empty when it is nowhere that this app looks. */
  path: string;
  /** In that app's own models folder, by its plain name; else it is used where it is. */
  file: string | null;
  engine?: "mlx";
  repo?: string;
  quant?: string;
  /** Plain names in the folder that the model is in. */
  draft?: string;
  encoder?: string;
  noEncoder?: boolean;
  blind?: boolean;
  slow?: boolean;
  app?: LocalModel["app"];
}
/** One of the user's own on top of another. Its instructions are text for the model, and there is nothing in it that runs. */
export interface EarlierOwn {
  id: string;
  name: string;
  base: string;
  system: string;
  options: CustomOptions;
  scale: number;
  /** A plain name in that app's `adapters`, null for one that isn't there, and what the user's file was called. */
  adapter?: { file: string | null; name: string };
}

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, most: number): string | null => {
  // eslint-disable-next-line no-control-regex -- a name with a line break or an escape in it isn't one
  const s = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, most) : "";
  return s || null;
};

/** Opens a file of the user's, never through a link, and never one that waits for somebody to write (a pipe). */
function openOwn(file: string): { fd: number; is: BigIntStats } | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  const is = fstatSync(fd, { bigint: true });
  if (is.isFile() && (!process.getuid || is.uid === BigInt(process.getuid()))) return { fd, is };
  closeSync(fd);
  return null;
}

/** A file of its data folder; null when there is none that can be read. */
function jsonIn(data: string, name: string): unknown {
  const it = openOwn(path.join(data, name));
  if (!it) return null;
  try {
    return it.is.size > MAX_LIST ? null : (JSON.parse(readFileSync(it.fd, "utf8")) as unknown);
  } catch {
    return null;
  } finally {
    closeSync(it.fd);
  }
}
function listIn(data: string, name: string): Fields[] | null {
  const v = jsonIn(data, name);
  return Array.isArray(v) ? v.slice(0, MAX_MODELS).filter(isFields) : null;
}
/** Its settings for all models, and the GPU engine it runs them on, neither checked. */
export const earlierSettings = (data: string): unknown => jsonIn(data, "local-settings.json");
export const earlierEngine = (data: string): unknown => jsonIn(data, path.join("engines", "use.json"));

/** The plain name of a file directly in `folder`, or null for any other. */
function nameIn(folder: string, file: unknown): string | null {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.relative(folder, path.dirname(path.resolve(file))) !== "") return null;
  const name = path.basename(file);
  // eslint-disable-next-line no-control-regex -- as above
  return name.length <= MAX_NAME && !name.startsWith(".") && !/[\\/:\u0000-\u001f]/.test(name) ? name : null;
}

const modelsIn = (data: string) => path.join(data, "models");
const adaptersIn = (data: string) => path.join(data, "adapters");

/** Its models with files of their own; null when its list can't be read. */
export function earlierModels(data: string): EarlierModel[] | null {
  const ids = new Set<string>();
  return (
    listIn(data, "local-models.json")?.flatMap((m) => {
      const name = text(m.name, MAX_NAME);
      // Asking for a file on another computer would sign the user in there (Windows).
      const at = typeof m.path === "string" && m.path.length <= 4096 && path.isAbsolute(m.path) && !/^[\\/]{2}/.test(m.path) ? m.path : "";
      if (!name || typeof m.id !== "string" || !ID.test(m.id) || ids.has(m.id)) return [];
      ids.add(m.id);
      const beside = (v: unknown) => (isFields(v) ? nameIn(path.dirname(at), v.path) : null);
      const on = (key: "noEncoder" | "blind" | "slow") => (m[key] === true ? { [key]: true } : {});
      const [draft, encoder] = [beside(m.draft), beside(m.encoder)];
      return [
        {
          id: m.id,
          name,
          path: at,
          file: m.managed === true ? nameIn(modelsIn(data), at) : null,
          ...(m.engine === "mlx" ? { engine: "mlx" as const } : {}),
          ...(repoIdOk(m.repo) ? { repo: m.repo } : {}),
          ...(typeof m.quant === "string" && /^[\w.-]{1,40}$/.test(m.quant) ? { quant: m.quant } : {}),
          ...(draft ? { draft } : {}),
          ...(encoder ? { encoder } : {}),
          ...on("noEncoder"),
          ...on("blind"),
          ...on("slow"),
          ...(m.app === "Ollama" || m.app === "LM Studio" ? { app: m.app } : {}),
        },
      ];
    }) ?? null
  );
}

/** The user's own there; `cannot` names those that aren't what they should be. */
export function earlierOwn(data: string): (EarlierOwn | { id: string; name: string; cannot: true })[] {
  return (listIn(data, "local-custom.json") ?? []).flatMap<EarlierOwn | { id: string; name: string; cannot: true }>((c) => {
    const name = text(c.name, MAX_NAME);
    if (!name || typeof c.id !== "string" || !ID.test(c.id)) return [];
    const own = cleanCustom(c);
    if (!own || typeof c.base !== "string") return [{ id: c.id, name, cannot: true as const }];
    const adapter = isFields(c.adapter) ? { file: nameIn(adaptersIn(data), c.adapter.path), name: text(c.adapter.name, MAX_NAME) ?? name } : null;
    return [{ ...own, id: c.id, base: c.base, ...(adapter ? { adapter } : {}) }];
  });
}

const same = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
const lookAt = (file: string) => lstatSync(file, { bigint: true, throwIfNoEntry: false });

/**
 * Gives the file at `from` the name `to` as well. True when it is the very file that was opened, also when an attempt before
 * this one did it; false when it can't be, and then nothing is left. Never over another file.
 */
export function linkFile(from: string, to: string): boolean {
  const it = openOwn(from);
  if (!it) return false;
  try {
    const had = lookAt(to);
    if (had) return same(had, it.is);
    linkSync(from, to);
    const made = lookAt(to);
    if (made && same(made, it.is)) return true;
    // The name led elsewhere by then.
    if (made) unlinkSync(to);
    return false;
  } catch (e) {
    // Another disk, one without such names (exFAT), or one that doesn't allow it.
    console.warn(`A model of the other app can't be used here: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  } finally {
    closeSync(it.fd);
  }
}

/** Every part of a model in one file or several, by the first one's name; null for a name that isn't a whole model's. */
function partsOf(first: string): string[] | null {
  if (!/\.gguf$/i.test(first)) return null;
  const split = SPLIT.exec(first);
  if (!split) return [first];
  const of = Number(split[3]);
  if (Number(split[2]) !== 1 || of < 1 || of > MAX_PARTS) return null;
  return Array.from({ length: of }, (_, i) => `${split[1]}-${String(i + 1).padStart(5, "0")}-of-${split[3]}${first.slice(-5)}`);
}

/** The name with a number in it, before what says that it is part of a whole. */
function numbered(name: string, n: number): string {
  if (n === 1) return name;
  const end = /(-\d{5}-of-\d{5})?\.(gguf|mlx)$/i.exec(name)!;
  return `${name.slice(0, end.index)}-${n}${end[0]}`;
}

/** The first of `name`, `name-2`, … under which nothing else is, for every part; the files themselves may be there already. */
function linkUnder(from: string, into: string, parts: string[]): string[] | null {
  for (let n = 1; n < 100; n++) {
    const to = parts.map((p) => path.join(into, numbered(p, n)));
    if (to.some((t, i) => taken(path.join(from, parts[i]), t))) continue;
    const before = to.map((t) => existsSync(t));
    if (to.every((t, i) => linkFile(path.join(from, parts[i]), t))) return to;
    // Whole or not at all.
    to.forEach((t, i) => !before[i] && rmSync(t, { force: true }));
    return null;
  }
  return null;
}
/** Another file is there. */
function taken(from: string, to: string): boolean {
  const had = lookAt(to);
  const it = had && lookAt(from);
  return !!had && !(it && same(had, it));
}

const sizeOf = (files: string[]) => files.reduce((n, f) => n + statSync(f).size, 0);
const isFolder = (at: string) => !!lstatSync(at, { throwIfNoEntry: false })?.isDirectory();

/** An MLX model's folder, file by file under another name until all of it is there. */
function linkFolder(from: string, into: string, name: string): { path: string; size: number } | null {
  const at = path.join(from, name);
  if (!/\.mlx$/i.test(name) || !isFolder(at)) return null;
  const files = readdirSync(at).filter(mlxFileOk);
  const half = path.join(into, `.${randomUUID()}.tmp`);
  mkdirSync(half, { recursive: true });
  try {
    if (!files.every((f) => linkFile(path.join(at, f), path.join(half, f)))) return null;
    const whole = mlxFolder(half);
    if (!whole) return null;
    let to: string;
    for (let n = 1; ; n++) if (!lookAt((to = path.join(into, numbered(name, n))))) break;
    renameSync(half, to);
    return { path: to, size: whole.size };
  } finally {
    rmSync(half, { recursive: true, force: true });
  }
}

export type Taken = Omit<LocalModel, "id">;

/** Whether it is a file of its own that another program may keep where it is: a GGUF model, or an MLX model's folder. */
function whereItIs(m: EarlierModel): Taken | null {
  const rest = { name: m.name, path: m.path, managed: false, ...(m.app ? { app: m.app } : {}), ...(m.slow ? { slow: true } : {}) };
  if (m.engine === "mlx") {
    const folder = isFolder(m.path) ? mlxFolder(m.path) : null;
    return folder && { ...rest, size: folder.size, engine: "mlx" };
  }
  const is = lstatSync(m.path, { throwIfNoEntry: false });
  if (!is?.isFile() || notAModel(m.path)) return null;
  const info = readGguf(m.path);
  const parts = partsOf(path.basename(m.path))?.map((p) => path.join(path.dirname(m.path), p)) ?? [m.path];
  if (!info || info.adapter || !parts.every((p) => existsSync(p))) return null;
  const beside = (key: "draft" | "encoder") => {
    const file = m[key] && path.join(path.dirname(m.path), m[key]);
    return file && lstatSync(file, { throwIfNoEntry: false })?.isFile() && readGguf(file) ? { [key]: { path: file, size: statSync(file).size } } : {};
  };
  return { ...rest, size: sizeOf(parts), ...beside("draft"), ...beside("encoder"), ...(m.blind ? { blind: true } : {}) };
}

/** Takes one over: its files get a name in `into`, this app's models folder, too; one kept elsewhere is used there. Null when it can't be. */
export function takeModel(data: string, m: EarlierModel, into: string): Taken | null {
  if (m.file === null) return whereItIs(m);
  const from = modelsIn(data);
  // The folder itself mustn't lead elsewhere either.
  if (!isFolder(from)) return null;
  mkdirSync(into, { recursive: true });
  const rest = { name: m.name, managed: true, ...(m.repo ? { repo: m.repo } : {}), ...(m.quant ? { quant: m.quant } : {}), ...(m.slow ? { slow: true } : {}) };
  if (m.engine === "mlx") {
    const made = linkFolder(from, into, m.file);
    return made && { ...rest, ...made, engine: "mlx" };
  }
  const parts = notAModel(m.file) ? null : partsOf(m.file);
  const files = parts && linkUnder(from, into, parts);
  if (!files) return null;
  const info = readGguf(files[0]);
  if (!info || info.adapter) {
    for (const f of files) rmSync(f, { force: true });
    return null;
  }
  // What goes with it is a help: without it the model still answers, and Settings can get it again.
  const beside = (name: string | undefined) => {
    const file = name && notAModel(name) ? linkUnder(from, into, partsOf(name) ?? [])?.[0] : undefined;
    return file && readGguf(file) ? { path: file, size: statSync(file).size } : undefined;
  };
  const [draft, encoder] = [beside(m.draft), beside(m.encoder)];
  return {
    ...rest,
    path: files[0],
    size: sizeOf(files),
    ...(draft ? { draft } : {}),
    ...(encoder ? { encoder } : {}),
    ...(m.noEncoder ? { noEncoder: true } : {}),
    ...(m.blind ? { blind: true } : {}),
  };
}

/** The adapter of one of the user's own models, under a new name in `into`. */
export function takeAdapter(data: string, a: NonNullable<EarlierOwn["adapter"]>, into: string, base: Pick<LocalModel, "path" | "engine">): CustomModel["adapter"] | null {
  if (!a.file || base.engine === "mlx" || !isFolder(adaptersIn(data))) return null;
  mkdirSync(into, { recursive: true });
  const to = path.join(into, `${randomUUID()}.gguf`);
  if (!linkFile(path.join(adaptersIn(data), a.file), to)) return null;
  const info = readGguf(to);
  if (info?.adapter === "lora" && info.arch === readGguf(base.path)?.arch) return { path: to, size: statSync(to).size, name: a.name };
  rmSync(to, { force: true });
  return null;
}

/** The file that says which model it is: itself, or the first weights of an MLX model's folder. */
function weightsOf(m: { path: string; engine?: string }): string {
  if (m.engine !== "mlx") return m.path;
  const first = isFolder(m.path) ? readdirSync(m.path).filter((f) => f.endsWith(".safetensors")).sort()[0] : undefined;
  return first ? path.join(m.path, first) : m.path;
}

/** Which file it is, on which disk; null when it isn't there. */
export function fileOf(m: { path: string; engine?: string }): string | null {
  const is = statSync(weightsOf(m), { bigint: true, throwIfNoEntry: false });
  return is ? `${is.dev}:${is.ino}` : null;
}

/** Whether deleting it here frees nothing, as the other app has the same file. */
export function sharedFile(m: Pick<LocalModel, "path" | "engine" | "managed">): boolean {
  return m.managed && (statSync(weightsOf(m), { throwIfNoEntry: false })?.nlink ?? 1) > 1;
}

/** One found there is named by this in the page's calls, which never have a path. */
export const foundId = (m: EarlierModel): string => createHash("sha256").update(`earlier:${m.id}:${m.path}`).digest("hex").slice(0, 16);

/** Its models that aren't here: of the same disk, or where they are. */
export function earlierFound(data: string, here: LocalModel[]): (EarlierModel & { size: number })[] {
  const models = earlierModels(data) ?? [];
  if (!models.length) return [];
  const have = new Set(here.map(fileOf));
  const own = isFolder(modelsIn(data));
  const disk = statSync(data, { bigint: true, throwIfNoEntry: false })?.dev;
  return models.flatMap((m) => {
    const file = fileOf(m);
    if (!file || have.has(file) || (m.file !== null && !(own && file.split(":")[0] === String(disk)))) return [];
    const parts = m.engine === "mlx" ? null : (partsOf(path.basename(m.path)) ?? [path.basename(m.path)]).map((p) => path.join(path.dirname(m.path), p));
    if (parts && !parts.every((p) => existsSync(p))) return [];
    const size = parts ? sizeOf(parts) : (mlxFolder(m.path)?.size ?? 0);
    return size ? [{ ...m, size }] : [];
  });
}
