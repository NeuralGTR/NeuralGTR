/**
 * The analytics switch's lifecycle (Settings → Your data, and the website's and docs' footers): what the switch shows
 * while a change is saved, and what it falls back to when saving fails. Pure; the hook `useAnalyticsChoice` drives it.
 */

export type ChoiceState =
  | { status: "ready"; on: boolean }
  | { status: "saving"; on: boolean; was: boolean; attempt: number }
  | { status: "failed"; on: boolean; attempt: number };

export type ChoiceEvent =
  | { type: "toggle"; on: boolean }
  | { type: "saved"; attempt: number; ok: boolean }
  /** The choice changed elsewhere (another tab, or the account's synced setting). */
  | { type: "external"; on: boolean };

export const initialChoice = (on: boolean): ChoiceState => ({ status: "ready", on });

export function transition(s: ChoiceState, e: ChoiceEvent): ChoiceState {
  switch (e.type) {
    case "toggle":
      if (s.status === "saving" || e.on === s.on) return s;
      return { status: "saving", on: e.on, was: s.on, attempt: (s.status === "failed" ? s.attempt : 0) + 1 };
    case "saved":
      if (s.status !== "saving" || e.attempt !== s.attempt) return s;
      return e.ok ? { status: "ready", on: s.on } : { status: "failed", on: s.was, attempt: s.attempt };
    case "external":
      if (s.status === "saving" || e.on === s.on) return s;
      return { status: "ready", on: e.on };
  }
}

/** What the switch needs: its position, whether it can be pressed, and whether to say saving failed. */
export const choiceView = (s: ChoiceState) => ({ on: s.on, busy: s.status === "saving", failed: s.status === "failed" });
