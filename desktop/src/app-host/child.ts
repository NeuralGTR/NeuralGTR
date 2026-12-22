/**
 * Runs first in the processes the host starts (electron.ts `utilityProcess`): gives them the `process.parentPort` they
 * have under Electron, and ends them with the host, however it ends. Its own bundle, dist/app-host-child.cjs.
 */

type Listener = (e: { data: unknown }) => void;

const listeners: Listener[] = [];
let early: unknown[] = [];

process.on("message", (data) => {
  if (!listeners.length) return void early.push(data);
  for (const fn of listeners) fn({ data });
});
process.on("disconnect", () => process.exit());

Object.defineProperty(process, "parentPort", {
  value: {
    on(event: string, fn: Listener) {
      if (event !== "message") return;
      listeners.push(fn);
      const missed = early;
      early = [];
      for (const data of missed) fn({ data });
    },
    postMessage: (m: unknown) => void process.send?.(m),
  },
});
