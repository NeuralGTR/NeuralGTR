import { bind, comboOf, refusal, usedBy, type KeyPress, type OwnKeys, type Platform, type Refusal, type ShortcutId } from "@/lib/shortcuts";

/** Recording new keys for a shortcut (shortcuts-settings.tsx, docs/product/web.md#keyboard-shortcuts). */
export type Recorder =
  | { status: "idle" }
  | { status: "listening"; id: ShortcutId; refused: { combo: string; why: Refusal } | null }
  /** The keys belong to another action: the user says whether to take them. */
  | { status: "conflict"; id: ShortcutId; combo: string; other: ShortcutId };

export type RecorderEvent =
  | { type: "record"; id: ShortcutId }
  | { type: "pressed"; key: KeyPress }
  | { type: "take" }
  | { type: "cancel" };

/** `save` holds the keys to store, when the event settled on some. */
export function transition(s: Recorder, ev: RecorderEvent, own: OwnKeys, p: Platform): { state: Recorder; save?: OwnKeys } {
  switch (ev.type) {
    case "record":
      return { state: { status: "listening", id: ev.id, refused: null } };
    case "cancel":
      return { state: s.status === "idle" ? s : { status: "idle" } };
    case "take":
      return s.status === "conflict" ? { state: { status: "idle" }, save: bind(own, s.id, s.combo, p) } : { state: s };
    case "pressed": {
      if (s.status !== "listening") return { state: s };
      if (ev.key.key === "Escape") return { state: { status: "idle" } };
      const combo = comboOf(ev.key, p);
      // A modifier on its own: the rest of the keys are still to come.
      if (!combo) return { state: s };
      const why = refusal(s.id, combo, p);
      if (why) return { state: { ...s, refused: { combo, why } } };
      const other = usedBy(combo, own, p);
      if (other && other !== s.id) return { state: { status: "conflict", id: s.id, combo, other } };
      return { state: { status: "idle" }, save: bind(own, s.id, combo, p) };
    }
  }
}
