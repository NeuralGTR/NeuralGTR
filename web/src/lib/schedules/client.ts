import type { Schedule, ScheduleInput, ScheduleRun } from "./schedules";

/** Browser calls for scheduled chats (api/schedules). Each throws with the server's message on failure. */

export interface ScheduleList {
  enabled: true;
  schedules: Schedule[];
  runs: ScheduleRun[];
  limits: { schedules: number; runsPerDay: number };
}

async function call<T>(url: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** The schedules and the runs since `since` (ms); null when this server doesn't run scheduled chats. */
export async function fetchSchedules(since: number): Promise<ScheduleList | null> {
  const data = await call<ScheduleList | { enabled: false }>(`/api/schedules?since=${Math.floor(since)}`, { cache: "no-store" });
  return data.enabled ? data : null;
}

export const createSchedule = (input: ScheduleInput) =>
  call<{ schedule: Schedule }>("/api/schedules", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const pauseSchedule = (id: string, paused: boolean) =>
  call<{ schedule: Schedule }>(`/api/schedules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ paused }),
  });

export const runScheduleNow = (id: string) =>
  call<{ ok: true }>(`/api/schedules/${encodeURIComponent(id)}`, {
    method: "POST",
  });

export const deleteSchedule = (id: string) =>
  call<{ ok: true }>(`/api/schedules/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
