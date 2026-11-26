import type { Schedule } from "./schedules";

/**
 * The scheduled-chats list in the browser (docs/product/web.md#scheduled-chats): off (signed out, or the server
 * doesn't run them), loading the first time, ready, or failed (keeping the last list it had). A refresh while ready
 * stays ready; results of an older attempt are ignored.
 */

export interface Limits {
  schedules: number;
  runsPerDay: number;
}

export type SchedulesState =
  | { status: "off"; attempt: number }
  | { status: "loading"; attempt: number }
  | { status: "ready"; attempt: number; schedules: Schedule[]; limits: Limits }
  | {
      status: "failed";
      attempt: number;
      error: string;
      schedules: Schedule[];
      limits: Limits | null;
    };

export type SchedulesEvent =
  | { type: "load"; attempt: number }
  | { type: "loaded"; attempt: number; schedules: Schedule[]; limits: Limits }
  | { type: "unavailable"; attempt: number }
  | { type: "failed"; attempt: number; error: string }
  | { type: "signedOut" };

export const initialSchedules: SchedulesState = { status: "off", attempt: 0 };

export function transition(state: SchedulesState, event: SchedulesEvent): SchedulesState {
  switch (event.type) {
    case "signedOut":
      return state.status === "off" ? state : { status: "off", attempt: state.attempt };
    case "load":
      if (event.attempt <= state.attempt) return state;
      return state.status === "ready" ? { ...state, attempt: event.attempt } : { status: "loading", attempt: event.attempt };
    default:
      if (event.attempt !== state.attempt || state.status === "off") return state;
  }
  switch (event.type) {
    case "loaded":
      return {
        status: "ready",
        attempt: event.attempt,
        schedules: event.schedules,
        limits: event.limits,
      };
    case "unavailable":
      return { status: "off", attempt: event.attempt };
    case "failed":
      return {
        status: "failed",
        attempt: event.attempt,
        error: event.error,
        schedules: state.status === "ready" || state.status === "failed" ? state.schedules : [],
        limits: state.status === "ready" ? state.limits : state.status === "failed" ? state.limits : null,
      };
  }
}

/** Whether the app offers scheduled chats (the sidebar row): only once the server said it runs them. */
export const schedulesOffered = (s: SchedulesState) => s.status === "ready" || (s.status === "failed" && s.limits !== null);
/** The schedules to list. */
export const schedulesOf = (s: SchedulesState): Schedule[] => (s.status === "ready" || s.status === "failed" ? s.schedules : []);
