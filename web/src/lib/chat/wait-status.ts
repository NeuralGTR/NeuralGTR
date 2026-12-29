/**
 * What the chat says while a reply hasn't started (docs/product/web.md#waiting). The first seconds show
 * only the three dots; after that a short line says what is going on, so a slow start reads as
 * work in progress rather than "the app is slow". Our hosted GPU scales to zero after a quiet
 * spell (docs/operations/hosting.md), and its first reply then waits for the machine to start; but when our
 * model answered a moment ago the GPU is still on, and a slow start is the model reading a long
 * prompt (a zip, big files, a long chat), so it says that instead. A model on the person's own computer says how much of
 * the prompt it has read (a new Code session's is mostly the app's and the project's instructions), or that it is loading when it wasn't in use; never that a provider's servers are busy.
 */
import type { ReadProgress } from "@/lib/chat/sse";
import { isLocalLabel } from "@/lib/models/local-label";
import { translator } from "@/lib/i18n/core";

export interface WaitStage {
  title: string;
  detail?: string;
}

/** Below this many milliseconds the dots are enough. */
export const QUIET_MS = 2500;

/**
 * How long after our model last answered the GPU is surely still on: it stops 120 s after the
 * last request (SCALEDOWN in deploy/modal/gtr_gpu.py), less a margin.
 */
export const WARM_MS = 100_000;

/**
 * How long after a model on this computer answered it is surely still in memory: the app keeps it for longer than this
 * (Settings → Models, 5 minutes at the least).
 */
export const LOCAL_WARM_MS = 5 * 60_000 - 10_000;

const ACTIVE_KEY = "neuralgtr.model-active";
const keyOf = (local?: string) => (local ? `${ACTIVE_KEY}.${local}` : ACTIVE_KEY);

/** Notes that our model, or the `local` one (its label), just answered (kept in the browser's storage, so other tabs and a reload know). */
export function markModelActive(now = Date.now(), local?: string): void {
  try {
    window.localStorage.setItem(keyOf(local), String(now));
  } catch {
    // Storage blocked: the wait line falls back to timing alone.
  }
}

/** Whether our model answered within WARM_MS, so the GPU is on; or the `local` one, so it is loaded. */
export function modelWarm(now = Date.now(), local?: string): boolean {
  try {
    const at = Number(window.localStorage.getItem(keyOf(local)));
    return at > 0 && now - at >= 0 && now - at < (local ? LOCAL_WARM_MS : WARM_MS);
  } catch {
    return false;
  }
}

export interface WaitContext {
  /** The external provider the reply comes from; unset for our own servers. */
  provider?: string;
  /** The model answered a moment ago, so the GPU is on, or the local model loaded (`modelWarm`). */
  warm?: boolean;
  /** The message being answered has attachments (files, a zip, a folder). */
  files?: boolean;
  /** How much of the prompt a model on this computer has read (sse.ts `onProgress`). */
  reading?: ReadProgress;
}

/** A stage, and how many milliseconds into the wait it begins. */
export interface WaitStep extends WaitStage {
  after: number;
}

/** Every stage of a wait like this one, in order; before the first, the dots are enough. */
export function waitSteps({ provider, warm, files, reading }: WaitContext = {}): WaitStep[] {
  const t = translator("chat");
  const working = { after: QUIET_MS, title: t("waitStatus.working") };
  // A model on this computer has no servers to be busy. It loads when it wasn't in use, then reads what is new in the
  // prompt, which takes seconds to minutes on a laptop: how far it is comes from the engine itself.
  if (provider && isLocalLabel(provider)) {
    if (reading) {
      const share = Math.min(1, reading.done / reading.total);
      const long = reading.total > 3000 ? { detail: t("waitStatus.localReadingDetail") } : {};
      return [share < 1 ? { after: QUIET_MS, title: t("waitStatus.localReading", { share }), ...long } : working];
    }
    return [
      warm ? working : { after: QUIET_MS, title: t("waitStatus.localLoading"), detail: t("waitStatus.localLoadingDetail") },
      { after: 60_000, title: t("waitStatus.localSlow"), detail: t("waitStatus.localSlowDetail") },
    ];
  }
  // A provider's model is often still at work after 20 s (writing a long tool call, reading pictures, thinking it doesn't
  // stream), so only a much longer wait suggests its servers are busy.
  if (provider)
    return [
      { after: QUIET_MS, title: t("waitStatus.waitingFor", { provider }) },
      { after: 20_000, title: t("waitStatus.providerWorking", { provider }), detail: t("waitStatus.providerWorkingDetail") },
      { after: 90_000, title: t("waitStatus.providerSlow", { provider }), detail: t("waitStatus.providerSlowDetail") },
    ];
  if (warm)
    return [
      files ? { after: QUIET_MS, title: t("waitStatus.readingFiles"), detail: t("waitStatus.readingFilesDetail") } : working,
      { after: 45_000, title: t("waitStatus.slow"), detail: t("waitStatus.slowDetail") },
    ];
  return [
    { after: QUIET_MS, title: files ? t("waitStatus.readingFiles") : t("waitStatus.connecting") },
    { after: 7_000, title: t("waitStatus.startingGpu"), detail: t("waitStatus.startingGpuDetail") },
    { after: 30_000, title: t("waitStatus.loading"), detail: t("waitStatus.loadingDetail") },
    { after: 75_000, title: t("waitStatus.stillStarting"), detail: t("waitStatus.stillStartingDetail") },
  ];
}

export const waitStage = (elapsedMs: number, context?: WaitContext): WaitStage | null => waitSteps(context).findLast((s) => elapsedMs >= s.after) ?? null;
