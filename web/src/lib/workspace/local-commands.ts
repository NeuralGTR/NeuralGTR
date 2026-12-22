/**
 * Models that run on this computer, for the native app's settings (commands.ts; docs/product/local-models.md). The
 * main process does the work (desktop/src/local-models.ts); what changed comes back as the `local` parts, never as an
 * answer, since its own answers carry the gateway's key.
 */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { addFoundModel, getAndStart, startLocalModel, type RepoFiles, type SearchResult } from "@/lib/models/local-models";

import type { Command } from "./commands";
import { bool, object, oneOf, optional, text, type Fields } from "./fields";
import type { LocalFound } from "./protocol";
import { made } from "./state";

const ENGINES = ["llama", "mlx"] as const;
const JOBS = ["chat", "speak", "listen", "embed"] as const;
/** Hugging Face can be slow; past this a search or a file list ends as failed instead of loading forever. */
const TIMEOUT = 25_000;

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(translator("localModels")("search.timeout"))), TIMEOUT)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const id = (a: Fields) => text(a.id, "id", 1000);
const engine = (a: Fields) => oneOf(a.engine ?? "llama", ENGINES, "engine");
/** Asks the main process, and keeps its answer here. */
const tell = async (channel: string, arg?: unknown): Promise<void> => void (await desktopCall(`local-models:${channel}`, arg));

export const localCommands: Record<string, Command> = {
  "local.search": async (a): Promise<LocalFound> => {
    const results = await inTime(desktopCall<SearchResult[]>("local-models:search", { query: text(a.query, "query", 100).trim(), engine: engine(a), job: oneOf(a.job ?? "chat", JOBS, "job") }));
    return results.map((r) => made(r, r.repo));
  },
  "local.files": (a) => inTime(desktopCall<RepoFiles>("local-models:files", { repo: text(a.repo, "repo", 300), engine: engine(a) })),
  /** Answers once it runs; a problem in the download itself shows as `localDownload`. */
  "local.get": async (a) => {
    const r = await getAndStart(text(a.repo, "repo", 300), optional(a.file, (f) => text(f, "file", 1000)), engine(a));
    if (r) throw new Error(r.started ? translator("localModels")("download.startFailed", { error: r.error }) : r.error);
  },
  /** Whether it was downloaded: not when it failed on the way or was cancelled. */
  "local.link": async (a) => ({ got: !!(await desktopCall<{ id: string | null }>("local-models:download", { url: text(a.url, "url", 4000).trim() })).id }),
  "local.cancel": () => tell("cancel-downloads"),
  "local.dismiss": () => tell("dismiss"),
  "local.use": (a) => addFoundModel(id(a)),
  "local.start": (a) => startLocalModel(id(a)),
  "local.stop": (a) => tell("stop", { id: id(a) }),
  "local.remove": (a) => tell("remove", { id: id(a) }),
  "local.speed": (a) => tell("speed", { id: id(a) }),
  "local.fast": (a) => tell("set-fast", { id: id(a), on: bool(a.on, "on") }),
  "local.images": (a) => tell("set-images", { id: id(a), on: bool(a.on, "on") }),
  "local.images.get": (a) => tell("get-images", { id: id(a) }),
  /** What changes; the main process checks each value. */
  "local.settings": (a) => tell("settings", object(a.change, "change")),
  /** The dialogs are the app's own. */
  "local.file": () => tell("add-file"),
  "local.folder": (a) => tell(({ choose: "choose-folder", default: "default-folder", show: "show-folder" } as const)[oneOf(a.do, ["choose", "default", "show"] as const, "do")]),
  "local.cache.clear": () => tell("clear-cache"),
  "local.mlx": (a) => tell(bool(a.on, "on") ? "install-mlx" : "remove-mlx"),
  /** `use` without a name goes back to the bundled engine. */
  "local.engine": (a) => tell(`${oneOf(a.do, ["install", "use", "remove"] as const, "do")}-engine`, { name: optional(a.name, (n) => text(n, "name", 40)) ?? null }),
  /** Started: how it goes comes as `localSetup`. */
  "local.setup": (a, { setup }) => {
    const { run, notNow, dismiss } = setup();
    const go = { start: () => void run(), notNow, close: dismiss }[oneOf(a.do, ["start", "notNow", "close"] as const, "do")];
    go();
  },
};
