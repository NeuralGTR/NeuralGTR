/**
 * Screen control's setup on macOS (docs/product/desktop.md#screen-control): the two permissions it needs, as the app
 * window shows them. The main process opens it (`screen:setup`, when a screen tool finds one missing) and answers
 * `screen:permissions`; this is the page's side, pure so it is tested. Elsewhere nothing needs setting up.
 */
import { translator } from "@/lib/i18n/core";

export type Permission = "granted" | "missing" | "restart";
export type Pane = "accessibility" | "screen-recording";

export interface ScreenPermissions {
  needed: boolean;
  accessibility: Permission;
  screenRecording: Permission;
}

export type SetupState =
  | { status: "closed" }
  /** `opened`: panes the user went to (after Screen Recording, a restart is offered even before macOS reports it). */
  | { status: "open"; perms: ScreenPermissions | null; opened: readonly Pane[]; error: string | null }
  | { status: "restarting" };

export type SetupEvent =
  | { type: "show"; perms?: ScreenPermissions }
  | { type: "checked"; perms: ScreenPermissions }
  | { type: "failed"; error: string }
  | { type: "opened"; pane: Pane }
  | { type: "restart" }
  | { type: "close" };

export const CLOSED: SetupState = { status: "closed" };

export function transition(s: SetupState, e: SetupEvent): SetupState {
  switch (e.type) {
    case "show":
      if (s.status === "restarting") return s;
      if (s.status === "open") return e.perms ? { ...s, perms: e.perms, error: null } : s;
      return { status: "open", perms: e.perms ?? null, opened: [], error: null };
    case "checked":
      return s.status === "open" ? { ...s, perms: e.perms, error: null } : s;
    case "failed":
      return s.status === "open" || s.status === "restarting" ? { status: "open", perms: s.status === "open" ? s.perms : null, opened: s.status === "open" ? s.opened : [], error: e.error } : s;
    case "opened":
      return s.status === "open" && !s.opened.includes(e.pane) ? { ...s, opened: [...s.opened, e.pane], error: null } : s;
    case "restart":
      return s.status === "open" ? { status: "restarting" } : s;
    case "close":
      return s.status === "open" ? CLOSED : s;
  }
}

export type StepStatus = "done" | "todo" | "restart";

export interface Step {
  pane: Pane;
  title: string;
  why: string;
  status: StepStatus;
}

/** The two steps, in the order to do them, with where each one stands (null while the first check runs). */
export function steps(s: SetupState): Step[] {
  const t = translator("chat");
  const perms = s.status === "open" ? s.perms : null;
  const of = (p: Permission | undefined): StepStatus => (p === "granted" ? "done" : p === "restart" ? "restart" : "todo");
  return [
    { pane: "accessibility", title: t("screenSetupDialog.steps.accessibility"), why: t("screenSetupDialog.steps.accessibilityWhy"), status: of(perms?.accessibility) },
    { pane: "screen-recording", title: t("screenSetupDialog.steps.screenRecording"), why: t("screenSetupDialog.steps.screenRecordingWhy"), status: of(perms?.screenRecording) },
  ];
}

/** Everything is allowed and applied: screen control can be used. */
export const allSet = (s: SetupState) => s.status === "open" && !!s.perms && s.perms.accessibility === "granted" && s.perms.screenRecording === "granted";

/** Whether to offer a restart: macOS says one is needed, or the user went to Screen Recording and it isn't working yet. */
export function canRestart(s: SetupState): boolean {
  if (s.status !== "open" || !s.perms) return false;
  return s.perms.screenRecording === "restart" || (s.opened.includes("screen-recording") && s.perms.screenRecording !== "granted");
}

/** The main process's answer, checked where it enters. */
export function readPermissions(v: unknown): ScreenPermissions | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const perm = (x: unknown): x is Permission => x === "granted" || x === "missing" || x === "restart";
  if (typeof o.needed !== "boolean" || !perm(o.accessibility) || !perm(o.screenRecording)) return null;
  return { needed: o.needed, accessibility: o.accessibility, screenRecording: o.screenRecording };
}
