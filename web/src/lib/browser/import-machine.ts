/**
 * Importing sign-ins from another browser, as Settings shows it (docs/product/code.md#importing-sign-ins). The main
 * process asks its own two questions and does the reading; the page only ever holds site names and counts. Each
 * request carries a run number, so an answer to one the user left is dropped.
 */

import type { ImportBlock, ImportLook, ImportResult } from "./state";

type Profiles = Extract<ImportLook, { status: "sites" }>["profiles"];

export type ImportState =
  | { step: "idle" }
  | { step: "looking"; run: number; browser: string }
  | { step: "picking"; browser: string; profiles: Profiles; profile: string; picked: string[] }
  | { step: "importing"; run: number; browser: string }
  | { step: "done"; browser: string; imported: number; skipped: number }
  | { step: "blocked"; browser: string; reason: ImportBlock }
  | { step: "failed"; error: string };

export type ImportEvent =
  | { type: "look"; browser: string; run: number }
  | { type: "looked"; run: number; found: ImportLook }
  | { type: "profile"; id: string }
  | { type: "toggle"; site: string; max: number }
  | { type: "import"; run: number }
  | { type: "imported"; run: number; result: ImportResult }
  | { type: "failed"; run: number; error: string }
  | { type: "close" };

export const IMPORT_IDLE: ImportState = { step: "idle" };
const busy = (s: ImportState, run: number) => (s.step === "looking" || s.step === "importing") && s.run === run;

export function importTransition(s: ImportState, e: ImportEvent): ImportState {
  switch (e.type) {
    case "look":
      return s.step === "looking" || s.step === "importing" ? s : { step: "looking", run: e.run, browser: e.browser };
    case "looked":
      if (s.step !== "looking" || s.run !== e.run) return s;
      if (e.found.status === "refused") return IMPORT_IDLE;
      if (e.found.status === "blocked") return { step: "blocked", browser: s.browser, reason: e.found.reason };
      return { step: "picking", browser: s.browser, profiles: e.found.profiles, profile: e.found.profiles[0]?.id ?? "", picked: [] };
    case "profile":
      // Another profile has its own sites: what was ticked in the last one doesn't carry over.
      return s.step === "picking" && s.profiles.some((p) => p.id === e.id) ? { ...s, profile: e.id, picked: [] } : s;
    case "toggle":
      if (s.step !== "picking") return s;
      if (s.picked.includes(e.site)) return { ...s, picked: s.picked.filter((x) => x !== e.site) };
      return s.picked.length < e.max ? { ...s, picked: [...s.picked, e.site] } : s;
    case "import":
      return s.step === "picking" && s.picked.length ? { step: "importing", run: e.run, browser: s.browser } : s;
    case "imported":
      if (s.step !== "importing" || s.run !== e.run) return s;
      if (e.result.status === "refused") return IMPORT_IDLE;
      if (e.result.status === "blocked") return { step: "blocked", browser: s.browser, reason: e.result.reason };
      return { step: "done", browser: s.browser, imported: e.result.imported, skipped: e.result.skipped };
    case "failed":
      return busy(s, e.run) ? { step: "failed", error: e.error } : s;
    case "close":
      return IMPORT_IDLE;
  }
}
