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

/** What giving an action these keys comes to: they can't be used, they are another action's, or they are its own now. */
export function settle(id: ShortcutId, combo: string, own: OwnKeys, p: Platform): { why: Refusal } | { other: ShortcutId } | { save: OwnKeys } {
  const why = refusal(id, combo, p);
  if (why) return { why };
  const other = usedBy(combo, own, p);
  return other && other !== id ? { other } : { save: bind(own, id, combo, p) };
}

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
      const r = settle(s.id, combo, own, p);
      if ("why" in r) return { state: { ...s, refused: { combo, why: r.why } } };
      if ("other" in r) return { state: { status: "conflict", id: s.id, combo, other: r.other } };
      return { state: { status: "idle" }, save: r.save };
    }
  }
}
