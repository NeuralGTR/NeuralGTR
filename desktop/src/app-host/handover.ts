/**
 * The native app's side of the handover from the Electron app (docs/product/desktop-core.md#from-the-electron-app): it waits for
 * the user's yes over there, keeps what comes, and starts its host again, which adds it before anything else reads the data.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { doorFolder, handoverOn, OPEN_MS } from "../handover/door.js";
import { HandoverError, type Failure, type Kind } from "../handover/format.js";
import { handedOver, keepHandedOver, mergeStaged, type Result } from "../handover/merge.js";
import { dropStaged, isBegun, staged } from "../handover/staging.js";
import { take } from "../handover/take.js";

/** Why it failed; `closed`: the app was closed before everything was here. */
type Why = Failure | "closed";
/** So many of a kind that have no name, or one by its name. */
type Skipped = { kind: Kind; why: string } & ({ name: string } | { count: number });

/** What the window draws (app/crates/ngtr-app/src/handover.rs). */
export type HandoverState =
  /** There is no Electron app on this computer. */
  | { status: "off" }
  /** `offer` until the user answered it once; `before` when something was copied already. */
  | { status: "ready"; offer: boolean; before: boolean }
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

const TELL_MS = 200;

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
  // A Flatpak doesn't see another app's data folder, so there it is offered to everyone.
  const here = (o.on ?? handoverOn()) && ((!!o.electronData && existsSync(o.electronData)) || existsSync("/.flatpak-info"));
  const answered = path.join(o.data, "handover-answered");
  const answer = () => {
    mkdirSync(o.data, { recursive: true });
    writeFileSync(answered, "");
  };
  const rest = (): HandoverState => {
    const was = handedOver(o.data);
    if (was && !was.seen) return { status: "done", result: shown(was.result) };
    return here ? { status: "ready", offer: !was && !existsSync(answered), before: !!was } : { status: "off" };
  };
  let state: HandoverState = o.failed ? { status: "failed", why: o.failed } : rest();
  let stop: AbortController | null = null;
  let told = 0;

  const is = (s: HandoverState) => {
    const often = s.status === "receiving" && state.status === "receiving" && s.kind === state.kind;
    state = s;
    if (often && Date.now() - told < TELL_MS) return;
    told = Date.now();
    o.notice("handover:state", s);
  };

  async function run(mine: AbortController): Promise<void> {
    try {
      await take(doorFolder(o.home), o.data, mine.signal, (p) => p.kind && !mine.signal.aborted && is({ status: "receiving", ...p, kind: p.kind }));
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
      is({ status: "failed", why: e instanceof HandoverError ? e.why : "other" });
    }
  }

  return {
    calls: {
      "handover:state": () => state,
      "handover:start": () => {
        if (!here || ["waiting", "receiving", "adding"].includes(state.status)) return state;
        answer();
        stop = new AbortController();
        is({ status: "waiting", until: Date.now() + OPEN_MS });
        void run(stop);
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
        if (state.status === "failed" && staged(o.data)) dropStaged(o.data);
        if (state.status === "done" || state.status === "failed") is(rest());
        return state;
      },
    },
  };
}
