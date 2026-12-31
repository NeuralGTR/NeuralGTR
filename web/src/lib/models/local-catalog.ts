/**
 * The local models NeuralGTR recommends (docs/product/local-models.md#recommended-models), in one list the desktop app
 * ships with and the website serves at `<update feed>/local-models.json`, so an app learns about a newer model without
 * waiting for its own update. The app asks for the list with nothing about the computer in the request and judges what
 * fits on the computer itself (desktop/src/local-rules.ts `suggestions`).
 *
 * Pure: the list, and the check a downloaded list passes where it enters (`catalogFrom`).
 */

/** What a model got on the app scoreboard (docs/product/scoreboard.md#local-models), on a computer with the size this list gives it. */
export interface Score {
  date: string;
  code: { passed: number; of: number };
  chat: { passed: number; of: number };
}

export interface CatalogModel {
  /** Its Hugging Face repository, `owner/name`. */
  repo: string;
  name: string;
  /** Higher is better: the fitting model with the highest rank is the best one for a computer. */
  rank: number;
  /** The files the repository has, by quantization, in GB (10^9 bytes). */
  sizes: Record<string, number>;
  /**
   * GB of the smallest size that are read for each word, where that is less than all of it (a mixture of experts). What
   * decides the speed without a graphics card. From the file's header: all but the tables of words, and of the experts
   * the part that answers at once.
   */
  reads?: number;
  /** The day it joined the list, YYYY-MM-DD: what the app tells the user about once. */
  added: string;
  /** Measured on the scoreboard; missing where we haven't run it. */
  score?: Score;
}

export interface Catalog {
  /** The day the list last changed, YYYY-MM-DD: the app keeps whichever of its own and the served one is newer. */
  updated: string;
  models: CatalogModel[];
}

/**
 * Open models to recommend, small to large (all Apache-2.0; repositories and sizes checked 2026-12-10, `reads` 2026-12-31). A new model is a
 * row here with today's `added` and a new `updated`; the website serves it at once, the apps pick it up within a day.
 */
export const BUNDLED_CATALOG: Catalog = {
  updated: "2026-12-31",
  models: [
    { repo: "unsloth/Qwen3.5-2B-GGUF", name: "Qwen3.5 2B", rank: 1, sizes: { Q4_K_M: 1.28, Q8_0: 2.01 }, added: "2026-12-10" },
    {
      repo: "ggml-org/Qwen3.5-4B-GGUF",
      name: "Qwen3.5 4B",
      rank: 2,
      sizes: { Q4_K_M: 3.03, Q8_0: 4.48 },
      added: "2026-12-10",
      score: { date: "2026-12-10", code: { passed: 8, of: 12 }, chat: { passed: 12, of: 14 } },
    },
    { repo: "unsloth/Qwen3.5-9B-GGUF", name: "Qwen3.5 9B", rank: 4, sizes: { Q4_K_M: 5.68, Q8_0: 9.53 }, added: "2026-12-10" },
    { repo: "ggml-org/gemma-4-12B-it-GGUF", name: "Gemma 4 12B", rank: 3, sizes: { Q4_0: 7.22, Q8_0: 12.67 }, added: "2026-12-10" },
    { repo: "ggml-org/gpt-oss-20b-GGUF", name: "gpt-oss 20B", rank: 5, sizes: { MXFP4: 12.11 }, reads: 2.6, added: "2026-12-10" },
    { repo: "unsloth/Qwen3.8-27B-GGUF", name: "Qwen3.8 27B", rank: 6, sizes: { Q4_K_M: 16.56, Q8_0: 29.05 }, added: "2026-12-10" },
    { repo: "ggml-org/Qwen3.6-35B-A3B-GGUF", name: "Qwen3.6 35B A3B", rank: 7, sizes: { Q4_K_M: 20.54, Q8_0: 36.9 }, reads: 2.7, added: "2026-12-10" },
    { repo: "ggml-org/Qwen4-35B-A3B-GGUF", name: "Qwen4 35B A3B", rank: 8, sizes: { Q4_K_M: 32.9, Q8_0: 49 }, reads: 3.3, added: "2026-12-10" },
  ],
};

/** A Hugging Face repository id, `owner/name`, as the app downloads from (desktop/src/local-rules.ts). */
export function repoIdOk(repo: unknown): repo is string {
  return typeof repo === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(repo) && !repo.includes("..");
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const QUANT = /^[A-Za-z0-9_]{1,24}$/;
const MAX_MODELS = 40;

const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10_000;

function scoreFrom(v: unknown): Score | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Record<string, unknown>;
  const part = (p: unknown) => {
    const x = p as Record<string, unknown> | null;
    return x && typeof x === "object" && count(x.passed) && count(x.of) && x.passed <= x.of ? { passed: x.passed, of: x.of } : null;
  };
  const code = part(s.code);
  const chat = part(s.chat);
  return typeof s.date === "string" && DAY.test(s.date) && code && chat ? { date: s.date, code, chat } : undefined;
}

/**
 * A served list, checked where it enters the app: null unless it is a whole, sane list. Rows that aren't right are
 * dropped (a repository the app couldn't download from, no sizes, a name that isn't short text), and a list left empty
 * is refused, so a bad answer never empties the recommendations.
 */
export function catalogFrom(json: unknown): Catalog | null {
  if (!json || typeof json !== "object") return null;
  const c = json as Record<string, unknown>;
  if (typeof c.updated !== "string" || !DAY.test(c.updated) || !Array.isArray(c.models)) return null;
  const models: CatalogModel[] = [];
  for (const row of c.models.slice(0, MAX_MODELS)) {
    if (!row || typeof row !== "object") continue;
    const m = row as Record<string, unknown>;
    if (!repoIdOk(m.repo) || typeof m.name !== "string" || !m.name.trim() || m.name.length > 60 || /[\n\r<>]/.test(m.name)) continue;
    if (typeof m.rank !== "number" || !Number.isFinite(m.rank) || typeof m.added !== "string" || !DAY.test(m.added)) continue;
    if (!m.sizes || typeof m.sizes !== "object") continue;
    const sizes = Object.fromEntries(Object.entries(m.sizes as Record<string, unknown>).filter(([q, gb]) => QUANT.test(q) && typeof gb === "number" && gb > 0 && gb < 1000)) as Record<string, number>;
    if (!Object.keys(sizes).length || models.some((x) => x.repo === m.repo)) continue;
    const score = scoreFrom(m.score);
    const reads = typeof m.reads === "number" && m.reads > 0 && m.reads < 1000 ? m.reads : undefined;
    models.push({ repo: m.repo, name: m.name.trim(), rank: m.rank, sizes, ...(reads ? { reads } : {}), added: m.added, ...(score ? { score } : {}) });
  }
  return models.length ? { updated: c.updated, models } : null;
}

/** The newer of two lists by `updated` (the bundled one wins a tie, so an app update is never undone by an old copy). */
export const newerCatalog = (bundled: Catalog, other: Catalog | null): Catalog => (other && other.updated > bundled.updated ? other : bundled);

/**
 * The recommended model that would beat every recommended model already here (docs/product/local-models.md#a-better-setup):
 * the highest ranked one that fits and isn't downloaded, when it ranks above the best one downloaded. Null when nothing
 * here is on the list (the user's own models can't be compared) or nothing better fits.
 */
export function betterPick<S extends { repo: string; rank: number; recommended: boolean }>(have: readonly (string | undefined)[], catalog: Catalog, offered: readonly S[]): S | null {
  const rankOf = new Map(catalog.models.map((m) => [m.repo, m.rank]));
  const ranks = have.flatMap((r) => (r !== undefined && rankOf.has(r) ? [rankOf.get(r)!] : []));
  if (!ranks.length) return null;
  const best = Math.max(...ranks);
  const top = offered.filter((s) => s.recommended && !have.includes(s.repo)).sort((a, b) => b.rank - a.rank)[0];
  return top && top.rank > best ? top : null;
}

/**
 * Whether to tell the user, once, about a better model (desktop/src/local-catalog.ts): only one that a newer list just
 * brought (not on the list the app had before) and that the user hasn't been told about.
 */
export function worthTelling(before: Catalog, better: { repo: string } | null, told: readonly string[]): boolean {
  return !!better && !before.models.some((m) => m.repo === better.repo) && !told.includes(better.repo);
}
