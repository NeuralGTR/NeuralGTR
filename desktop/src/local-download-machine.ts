/**
 * A local model's download (docs/product/desktop.md#local-models), as a state machine (desktop/AGENTS.md#lifecycles):
 * one at a time, with progress, cancel and the error kept until the next one or a dismiss. local-models.ts is the
 * driver (the fetches, the files, the AbortController); the page only shows the state it is sent.
 */

export type DownloadState =
  | { status: "idle" }
  /** Reading the repository's file list and choosing what to get. */
  | { status: "preparing"; id: number; label: string }
  | { status: "downloading"; id: number; label: string; quant: string | null; done: number; total: number }
  | { status: "failed"; id: number; label: string; error: string };

export type DownloadEvent =
  | { type: "start"; id: number; label: string }
  | { type: "resolved"; id: number; label: string; quant: string | null; total: number }
  | { type: "progress"; id: number; done: number }
  | { type: "finished"; id: number }
  | { type: "failed"; id: number; error: string }
  | { type: "cancel" }
  | { type: "dismiss" };

export const IDLE: DownloadState = { status: "idle" };

/** A download is running (another one can't start, and Cancel shows). */
export const busy = (s: DownloadState) => s.status === "preparing" || s.status === "downloading";

const current = (s: DownloadState, id: number) => busy(s) && "id" in s && s.id === id;

export function transition(s: DownloadState, e: DownloadEvent): DownloadState {
  switch (e.type) {
    case "start":
      return busy(s) ? s : { status: "preparing", id: e.id, label: e.label };
    case "resolved":
      return current(s, e.id) ? { status: "downloading", id: e.id, label: e.label, quant: e.quant, done: 0, total: e.total } : s;
    case "progress":
      return current(s, e.id) && s.status === "downloading" ? { ...s, done: Math.min(e.done, s.total || e.done) } : s;
    case "finished":
      return current(s, e.id) ? IDLE : s;
    case "failed":
      return current(s, e.id) ? { status: "failed", id: e.id, label: (s as { label: string }).label, error: e.error } : s;
    case "cancel":
      return busy(s) ? IDLE : s;
    case "dismiss":
      return s.status === "failed" ? IDLE : s;
  }
}
