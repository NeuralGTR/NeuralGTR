/**
 * Which local models are loaded (docs/product/local-models.md#loading-and-unloading), as a pure state machine
 * (web/AGENTS.md#lifecycles-are-state-machines); local-runner.ts is its driver. A request that names a model loads it, a
 * model nobody has asked for a while is unloaded, and models that aren't answering make room for one that is asked for.
 */

export type Run =
  /** The engine is starting and reading the weights. Requests wait for it. */
  | { status: "loading"; attempt: number; need: number; active: number; usedAt: number }
  | { status: "ready"; attempt: number; need: number; active: number; usedAt: number }
  /** Told to quit; its memory is free only once it has. */
  | { status: "stopping"; attempt: number; need: number };

/** The loaded models by id; one that isn't here isn't loaded. */
export type Runs = Readonly<Record<string, Run>>;

export type RunEvent =
  | { type: "load"; id: string; attempt: number; need: number; at: number }
  | { type: "ready"; id: string; attempt: number; at: number }
  /** A request for the model came in, or one ended. */
  | { type: "request"; id: string; at: number }
  | { type: "done"; id: string; attempt: number; at: number }
  | { type: "stop"; id: string }
  | { type: "exited"; id: string; attempt: number };

export const NONE: Runs = {};

export function transition(s: Runs, e: RunEvent): Runs {
  const run = s[e.id];
  const set = (r: Run): Runs => ({ ...s, [e.id]: r });
  switch (e.type) {
    case "load":
      return run ? s : set({ status: "loading", attempt: e.attempt, need: e.need, active: 0, usedAt: e.at });
    case "ready":
      return run?.status === "loading" && run.attempt === e.attempt ? set({ ...run, status: "ready", usedAt: e.at }) : s;
    case "request":
      return run && run.status !== "stopping" ? set({ ...run, active: run.active + 1, usedAt: e.at }) : s;
    case "done":
      return run && run.status !== "stopping" && run.attempt === e.attempt ? set({ ...run, active: Math.max(0, run.active - 1), usedAt: e.at }) : s;
    case "stop":
      return run && run.status !== "stopping" ? set({ status: "stopping", attempt: run.attempt, need: run.need }) : s;
    case "exited": {
      if (!run || run.attempt !== e.attempt) return s;
      return Object.fromEntries(Object.entries(s).filter(([id]) => id !== e.id));
    }
  }
}

/** Models nobody has asked for in `idleMs`; none when it is 0 (keep them loaded). */
export function idle(s: Runs, at: number, idleMs: number): string[] {
  if (!idleMs) return [];
  return Object.entries(s).flatMap(([id, r]) => (r.status === "ready" && !r.active && at - r.usedAt >= idleMs ? [id] : []));
}

/**
 * Which models to unload so that one needing `need` bytes fits `budget`: those not answering anything, the longest
 * unused first, and only as many as it takes. `busy` names the ones in the way that are answering: the new model then
 * can't load yet. One too big for the budget by itself loads once nothing else is loaded.
 */
export function makeRoom(s: Runs, need: number, budget: number): { stop: string[]; busy: string[] } {
  const live = Object.entries(s).flatMap(([id, r]) => (r.status === "stopping" ? [] : [{ id, ...r }]));
  let used = live.reduce((n, r) => n + r.need, 0);
  const stop: string[] = [];
  for (const r of live.filter((r) => !r.active).sort((a, b) => a.usedAt - b.usedAt)) {
    if (used + need <= budget) break;
    stop.push(r.id);
    used -= r.need;
  }
  const busy = used > 0 && used + need > budget ? live.filter((r) => r.active).map((r) => r.id) : [];
  return busy.length ? { stop: [], busy } : { stop, busy };
}

export const loaded = (s: Runs, id: string): boolean => s[id]?.status === "ready";
export const loading = (s: Runs, id: string): boolean => s[id]?.status === "loading";

/** A model is loading or answering: the app keeps the computer awake for it (desktop/src/keep-awake.ts). */
export const working = (s: Runs): boolean => Object.values(s).some((r) => r.status === "loading" || (r.status === "ready" && r.active > 0));
