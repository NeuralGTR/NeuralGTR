/** What a native client shows of scheduled chats and the canvas (protocol.ts), with the words and rules of their web components. */

import type { ModelInfo } from "@/lib/chat/api-client";
import { canvasExtension, isCode, QUICK_EDITS } from "@/lib/chat/canvas";
import { fileSlug } from "@/lib/chat/chat-export";
import { formatter } from "@/lib/i18n/core";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { deviceConnections } from "@/lib/models/device-providers";
import { describeCadence, weekdayName, zoneName } from "@/lib/schedules/schedules";
import { schedulesOf, type SchedulesState } from "@/lib/schedules/schedules-machine";
import type { Canvas } from "@/types/chat";

import type { CanvasView, SchedulesView } from "./protocol";

const runnable = new WeakMap<readonly ModelInfo[], string[]>();

/**
 * The models a schedule can use. Keys kept only on this device never reach the server outside a request, and the user's
 * computers are reached only from here (Local Anywhere), so neither's models can run on one.
 */
export function schedulable(models: readonly ModelInfo[]): string[] {
  let ids = runnable.get(models);
  if (!ids) {
    const device = new Set(deviceConnections().map((c) => c.id));
    ids = models.filter((m) => !m.research && !isAnywhereModel(m) && !(m.provider && device.has(m.provider.id))).map((m) => m.id);
    runnable.set(models, ids);
  }
  return ids;
}

export const NO_SCHEDULES: SchedulesView = { status: "off", schedules: [], models: [], tz: "", days: [] };

export function schedulesView(state: SchedulesState, models: readonly ModelInfo[]): SchedulesView {
  if (state.status === "off") return NO_SCHEDULES;
  const next = (at: number) =>
    formatter().dateTime(at, { weekday: "short", hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" });
  return {
    status: state.status,
    ...(state.status === "failed" ? { error: state.error } : {}),
    ...(state.status === "loading" ? {} : { limits: state.limits }),
    schedules: schedulesOf(state).map((s) => ({ ...s, often: describeCadence(s.cadence), next: s.nextRunAt ? next(s.nextRunAt) : null })),
    models: schedulable(models),
    tz: zoneName(),
    days: Array.from({ length: 7 }, (_, d) => weekdayName(d)),
  };
}

const quickEdits = (c: Pick<Canvas, "language">) => QUICK_EDITS[isCode(c) ? "code" : "text"];

/** What a quick edit asks the model for. */
export const quickInstruction = (c: Pick<Canvas, "language">, id: string) => quickEdits(c).find((q) => q.id === id)?.instruction;

export const canvasView = (c: Canvas): CanvasView => ({
  ...c,
  versions: c.versions.length,
  file: `${fileSlug(c.title)}.${canvasExtension(c.language)}`,
  quick: quickEdits(c).map((q) => q.id),
});
