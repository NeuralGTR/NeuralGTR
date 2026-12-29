/**
 * Models that run on this computer, for the native app's settings (commands.ts; docs/product/local-models.md). The
 * main process does the work (desktop/src/local-models.ts); what changed comes back as the `local` parts, never as an
 * answer, since its own answers carry the gateway's key.
 */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import type { Decision } from "@/lib/models/local-jobs";
import type { AdapterInfo, CustomDraft } from "@/lib/models/local-custom";
import { addFoundModel, getAndStart, startLocalModel, type RepoFiles, type SearchResult } from "@/lib/models/local-models";

import type { Command } from "./commands";
import { MAX_AUDIO, bool, list, object, oneOf, optional, text, whole, type Fields } from "./fields";
import type { LocalApiKeys, LocalFound } from "./protocol";
import { apiKeys, made } from "./state";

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
  /** The file dialogs are the app's own, and an adapter goes by the token it got there, never by a path. */
  "local.custom.open": () => desktopCall<CustomDraft | null>("local-models:custom-open"),
  "local.custom.adapter": () => desktopCall<AdapterInfo | null>("local-models:custom-adapter"),
  /** One of the user's own: made without an `id`. The main process checks the fields. */
  "local.custom.save": (a) => tell("custom-save", object(a.model, "model")),
  "local.custom.share": (a) => tell("custom-share", { id: id(a) }),
  /** How it goes comes as `localImport`. */
  "local.import": (a) => {
    const quant = optional(a.quant, (q) => text(q, "quant", 20));
    const ways = {
      check: () => tell("import-check", { repo: text(a.repo, "repo", 300).trim(), quant }),
      folder: () => tell("import-check", { folder: true, quant }),
      quant: () => tell("import-quant", { quant }),
      start: () => tell("import-start"),
      cancel: () => tell("import-cancel"),
    };
    return ways[oneOf(a.do, ["check", "folder", "quant", "start", "cancel"] as const, "do")]();
  },
  /** Asks a decision model; nothing of it is kept. */
  "local.decide": (a) => desktopCall<Decision[]>("local-models:decide", { id: id(a), state: text(a.state, "state", 50_000), questions: list(a.questions, "questions", 20) }),
  /** **Try it** for a model that speaks: a WAV file. */
  "local.speak": (a) => desktopCall<Uint8Array>("local-models:speak", { id: id(a), text: text(a.text, "text", 5000), voice: optional(a.voice, (v) => text(v, "voice", 100)) }),
  /** The voices it has, once it runs. */
  "local.voices": (a) => desktopCall<string[]>("local-models:voices", { id: id(a) }),
  /** And for one that listens: a recording in Base64, a WAV, MP3 or FLAC file, as text. */
  "local.transcribe": (a) => desktopCall<string>("local-models:transcribe", { id: id(a), audio: new Uint8Array(Buffer.from(text(a.audio, "audio", MAX_AUDIO), "base64")) }),
  /** What changes; the main process checks each value. */
  "local.api": (a, { api }) => {
    const change = object(a.change, "change");
    return api().change({
      on: optional(change.on, (v) => bool(v, "on")),
      port: optional(change.port, (v) => whole(v, "port")),
      origins: optional(change.origins, (v) => list(v, "origins", 200).map(String)),
    });
  },
  "local.api.newKey": (_a, { api }) => api().newKey(),
  /** Only when the user asks to see or copy it. */
  "local.api.key": (_a, { api }): LocalApiKeys => {
    const now = api().api;
    return apiKeys(now?.url ?? "", now?.key ?? "");
  },
};
