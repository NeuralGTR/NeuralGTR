/**
 * What the chat says while a reply hasn't started (docs/product/web.md#waiting). The first seconds show
 * only the three dots; after that a short line says what is going on, so a slow start reads as
 * work in progress rather than "the app is slow". Our hosted GPU scales to zero after a quiet
 * spell (docs/operations/hosting.md), and its first reply then waits for the machine to start; but when our
 * model answered a moment ago the GPU is still on, and a slow start is the model reading a long
 * prompt (a zip, big files, a long chat), so it says that instead. A model on the person's own computer says the
 * computer is reading, never that a provider's servers are busy.
 */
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

const ACTIVE_KEY = "neuralgtr.model-active";

/** Notes that our model just answered (kept in the browser's storage, so other tabs and a reload know). */
export function markModelActive(now = Date.now()): void {
  try {
    window.localStorage.setItem(ACTIVE_KEY, String(now));
  } catch {
    // Storage blocked: the wait line falls back to timing alone.
  }
}

/** Whether our model answered within WARM_MS, so the GPU is on. */
export function modelWarm(now = Date.now()): boolean {
  try {
    const at = Number(window.localStorage.getItem(ACTIVE_KEY));
    return at > 0 && now - at >= 0 && now - at < WARM_MS;
  } catch {
    return false;
  }
}

export interface WaitContext {
  /** The external provider the reply comes from; unset for our own servers. */
  provider?: string;
  /** Our model answered a moment ago, so the GPU is on (`modelWarm`). */
  warm?: boolean;
  /** The message being answered has attachments (files, a zip, a folder). */
  files?: boolean;
}

export function waitStage(elapsedMs: number, { provider, warm, files }: WaitContext = {}): WaitStage | null {
  const t = translator("chat");
  if (elapsedMs < QUIET_MS) return null;
  if (provider) {
    if (elapsedMs < 20_000) return { title: t("waitStatus.waitingFor", { provider }) };
    // A model on this computer has no servers to be busy: it is reading a long prompt (a chat, tools, a page), which
    // takes long on a small or busy machine, most of all when other apps have pushed the model out of memory.
    if (isLocalLabel(provider))
      return elapsedMs < 60_000
        ? { title: t("waitStatus.localReading"), detail: t("waitStatus.localReadingDetail") }
        : { title: t("waitStatus.localSlow"), detail: t("waitStatus.localSlowDetail") };
    return { title: t("waitStatus.providerSlow", { provider }), detail: t("waitStatus.providerSlowDetail") };
  }
  if (warm) {
    if (elapsedMs < 45_000)
      return files ? { title: t("waitStatus.readingFiles"), detail: t("waitStatus.readingFilesDetail") } : { title: t("waitStatus.working") };
    return { title: t("waitStatus.slow"), detail: t("waitStatus.slowDetail") };
  }
  if (elapsedMs < 7_000) return files ? { title: t("waitStatus.readingFiles") } : { title: t("waitStatus.connecting") };
  if (elapsedMs < 30_000) return { title: t("waitStatus.startingGpu"), detail: t("waitStatus.startingGpuDetail") };
  if (elapsedMs < 75_000) return { title: t("waitStatus.loading"), detail: t("waitStatus.loadingDetail") };
  return { title: t("waitStatus.stillStarting"), detail: t("waitStatus.stillStartingDetail") };
}
