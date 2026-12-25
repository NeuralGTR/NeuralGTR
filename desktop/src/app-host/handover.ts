/**
 * What the native app takes over from the Electron app (docs/product/desktop-core.md#from-the-electron-app). It keeps what comes
 * and starts its host again, which adds it before anything else reads the data. With the whole handover on, the Electron app
 * gives everything after the user's yes over there; without it, the files of NeuralGTR Code are read from its folder.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { CODE_PROJECTS_FILE } from "../code/rules.js";
import { doorFolder, handoverOn, OPEN_MS } from "../handover/door.js";
import { filesData } from "../handover/files-data.js";
import { HandoverError, linesFrom, type Failure, type Kind, type Source } from "../handover/format.js";
import { handedOver, keepHandedOver, mergeStaged, type Result } from "../handover/merge.js";
import { dropStaged, isBegun, stage, staged, type Progress } from "../handover/staging.js";
import { take } from "../handover/take.js";

/** Why it failed; `closed`: the app was closed before everything was here. */
const WHYS = ["refused", "expired", "cut", "changed", "version", "full", "other", "closed"] as const satisfies readonly (Failure | "closed")[];
type Why = (typeof WHYS)[number];
/** So many of a kind that have no name, or one by its name. */
type Skipped = { kind: Kind; why: string } & ({ name: string } | { count: number });

/** What the window draws (app/crates/ngtr-app/src/handover.rs). */
export type HandoverState =
  /** There is no Electron app on this computer. */
  | { status: "off" }
  /** `offer` until the user answered it once; `before` when something was copied already; `code`: only NeuralGTR Code's files. */
  | { status: "ready"; offer: boolean; before: boolean; code: boolean }
  /** For the yes in the Electron app. */
  | { status: "waiting"; until: number }
  | { status: "receiving"; kind: Kind; items: number; of: number; bytes: number }
  /** It is all here. While a reply `waits` to be finished, it can still be stopped. */
  | { status: "adding"; waits: boolean }
  | { status: "done"; result: { added: Result["added"]; already: Result["already"]; skipped: Skipped[]; again: Result["again"] } }
  | { status: "failed"; why: Why };

function shown({ added, already, missed, again }: Result): Extract<HandoverState, { status: "done" }>["result"] {
  const named = missed.flatMap(({ kind, name, why }) => (name ? [{ kind, name, why }] : []));
  const rest = Map.groupBy(missed.filter((m) => !m.name), (m) => `${m.kind} ${m.why}`);
  return { added, already, skipped: [...named, ...[...rest.values()].map((all) => ({ kind: all[0].kind, why: all[0].why, count: all.length }))], again };
}

/** The first thing the host does with its data. A failure is told, and what came is tried again at the next start. */
export async function addHandedOver(data: string): Promise<Why | null> {
  try {
    const begun = isBegun(data);
    return (await mergeStaged(data)) || !begun ? null : "closed";
  } catch (e) {
    console.error("What the other app handed over couldn't be added:", e);
    const { why, code } = e as { why?: unknown; code?: unknown };
    return why === "full" || code === "ENOSPC" ? "full" : "other";
  }
}

/** NeuralGTR Code's projects, sessions, checkpoints and automations. Without its projects a session belongs nowhere, so those must be readable. */
async function codeOf(electronData: string): Promise<Source> {
  const all = await filesData(electronData, "code");
  if (all.missed.some((m) => m.name === CODE_PROJECTS_FILE)) throw new Error(`${CODE_PROJECTS_FILE} can't be read.`);
  return all;
}

/** Until 2026-12-25 a question at the first start copied Code's files; this is where its answer was kept. */
function answeredBefore(data: string): { copied: boolean } | null {
  try {
    return { copied: (JSON.parse(readFileSync(path.join(data, "carried-over.json"), "utf8")) as { copied?: unknown }).copied === true };
  } catch {
    return null;
  }
}

/** A copy that failed with nothing left to try again, kept until the user read it: the app may be closed before that. */
const failedFile = (data: string) => path.join(data, "handover-failed");
function failedBefore(data: string): Why | null {
  try {
    const why = readFileSync(failedFile(data), "utf8");
    return WHYS.find((w) => w === why) ?? null;
  } catch {
    return null;
  }
}
function keepFailed(data: string, why: Why | null): void {
  try {
    if (why) writeFileSync(failedFile(data), why);
    else rmSync(failedFile(data), { force: true });
  } catch (e) {
    // The window says it all the same, until the app is closed.
    console.error("That the copy failed couldn't be kept:", e);
  }
}

const TELL_MS = 200;

async function* stoppable(lines: AsyncIterable<string>, stop: AbortSignal): AsyncGenerator<string> {
  for await (const l of lines) {
    if (stop.aborted) throw new HandoverError("cut");
    yield l;
  }
}

export function openHandover(o: {
  data: string;
  electronData: string | null;
  home: string;
  failed: Why | null;
  on?: boolean;
  notice: (channel: string, data: unknown) => void;
  /** Whether a turn or a reply is running, which a new start would end. */
  busy: () => Promise<boolean>;
  restart: () => void;
}) {
  const code = !(o.on ?? handoverOn());
  const other = o.electronData && path.resolve(o.electronData) !== path.resolve(o.data) ? o.electronData : null;
  // A Flatpak doesn't see another app's data folder, so there the whole one is offered to everyone.
  const here = code ? !!other && existsSync(path.join(other, CODE_PROJECTS_FILE)) : (!!other && existsSync(other)) || existsSync("/.flatpak-info");
  const old = answeredBefore(o.data);
  // Who has projects here already isn't asked about Code's; Settings still has it.
  const settled = code && (!!old || existsSync(path.join(o.data, CODE_PROJECTS_FILE)));
  const answered = path.join(o.data, "handover-answered");
  const answer = () => {
    mkdirSync(o.data, { recursive: true });
    writeFileSync(answered, "");
  };
  const rest = (): HandoverState => {
    const was = handedOver(o.data);
    if (was && !was.seen) return { status: "done", result: shown(was.result) };
    return here ? { status: "ready", offer: !was && !settled && !existsSync(answered), before: !!was || !!old?.copied, code } : { status: "off" };
  };
  // What couldn't be added is tried again at each start, and says for itself how that went.
  if (o.failed === "closed") keepFailed(o.data, o.failed);
  const failed = o.failed ?? failedBefore(o.data);
  let state: HandoverState = failed ? { status: "failed", why: failed } : rest();
  let stop: AbortController | null = null;
  let told = 0;
  // One stopped may still be tidying the folder the next one writes to.
  let last: Promise<void> = Promise.resolve();

  const is = (s: HandoverState) => {
    const often = s.status === "receiving" && state.status === "receiving" && s.kind === state.kind;
    state = s;
    if (often && Date.now() - told < TELL_MS) return;
    told = Date.now();
    o.notice("handover:state", s);
  };

  async function run(mine: AbortController): Promise<void> {
    if (stop !== mine) return;
    try {
      const tell = (p: Progress) => {
        if (p.kind && !mine.signal.aborted) is({ status: "receiving", ...p, kind: p.kind });
      };
      if (code) await stage(o.data, stoppable(linesFrom(await codeOf(other!)), mine.signal), tell);
      else await take(doorFolder(o.home), o.data, mine.signal, tell);
      if (stop !== mine) return dropStaged(o.data);
      while (await o.busy()) {
        if (state.status !== "adding") is({ status: "adding", waits: true });
        await new Promise((r) => setTimeout(r, 1000));
        if (stop !== mine) return dropStaged(o.data);
      }
      is({ status: "adding", waits: false });
      o.restart();
    } catch (e) {
      if (stop !== mine) return;
      console.error("The other app's data wasn't copied:", e);
      const why = e instanceof HandoverError ? e.why : "other";
      keepFailed(o.data, why);
      is({ status: "failed", why });
    }
  }

  return {
    calls: {
      "handover:state": () => state,
      "handover:start": () => {
        if (!here || ["waiting", "receiving", "adding"].includes(state.status)) return state;
        answer();
        keepFailed(o.data, null);
        stop = new AbortController();
        is(code ? { status: "receiving", kind: "code", items: 0, of: 0, bytes: 0 } : { status: "waiting", until: Date.now() + OPEN_MS });
        const mine = stop;
        last = last.then(() => run(mine));
        return state;
      },
      /** "Not now": it isn't offered again by itself. */
      "handover:later": () => {
        answer();
        if (state.status === "ready") is(rest());
        return state;
      },
      /** Once it is being added it can't be stopped: that is short, and has no halfway. */
      "handover:stop": () => {
        if (state.status !== "waiting" && state.status !== "receiving" && !(state.status === "adding" && state.waits)) return state;
        stop?.abort();
        stop = null;
        is(rest());
        return state;
      },
      /** The result, or that it failed, was read. */
      "handover:seen": () => {
        const was = handedOver(o.data);
        if (state.status === "done" && was) keepHandedOver(o.data, { ...was, seen: true });
        if (state.status === "failed") {
          keepFailed(o.data, null);
          if (staged(o.data)) dropStaged(o.data);
        }
        if (state.status === "done" || state.status === "failed") is(rest());
        return state;
      },
    },
  };
}
