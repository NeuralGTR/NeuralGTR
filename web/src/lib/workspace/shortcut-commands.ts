/**
 * The keyboard shortcuts for a client that isn't a page (commands.ts; docs/product/web.md#keyboard-shortcuts): what has
 * which keys, and recording others. The rules are the page's own (lib/shortcuts.ts, shortcut-recorder-machine.ts).
 */

import { settle } from "@/components/chat/shortcut-recorder-machine";
import { currentPlatform } from "@/hooks/use-shortcuts";
import { translator } from "@/lib/i18n/core";
import { bind, keyLabels, keysFor, normalize, parseOwnKeys, reset, savedShortcuts, saveShortcuts, SHORTCUTS, shortcutsFor, type ShortcutId } from "@/lib/shortcuts";

import type { Command } from "./commands";
import { oneOf, optional, text, type Fields } from "./fields";
import type { ShortcutsView } from "./protocol";

const IDS = SHORTCUTS.map((s) => s.id);

const now = () => {
  const platform = currentPlatform();
  return { platform, own: parseOwnKeys(savedShortcuts(), platform) };
};

function shown(combo: string): string[] {
  const t = translator("shortcuts");
  return keyLabels(combo, currentPlatform(), { shift: t("keys.shift"), enter: t("keys.enter"), esc: t("keys.esc"), space: t("keys.space") });
}

let made: { of: string; view: ShortcutsView } | null = null;

/** The same object until the keys change. */
export function shortcutsView(): ShortcutsView {
  const of = savedShortcuts();
  if (made?.of === of) return made.view;
  const { platform, own } = now();
  const view: ShortcutsView = {
    mac: platform.mac,
    list: shortcutsFor(platform).map(({ id, also }) => {
      const keys = keysFor(id, own, platform);
      return { id, keys, also: own[id] === undefined ? (also ?? []).map((k) => normalize(k, platform) ?? k) : [], shown: keys ? shown(keys) : [], own: own[id] !== undefined };
    }),
  };
  made = { of, view };
  return view;
}

const id = (a: Fields): ShortcutId => oneOf(a.id, IDS, "id");

export const shortcutCommands: Record<string, Command> = {
  /**
   * Gives an action these keys, or none. Answers `{}` when it is done, `refused` with why the keys can't be used, or
   * `other`: whose they are, until `take` says to take them.
   */
  "shortcut.set": (a) => {
    const { platform, own } = now();
    const keys = optional(a.keys, (v) => text(v, "keys", 60));
    if (keys === undefined) return void saveShortcuts(bind(own, id(a), null, platform));
    const combo = normalize(keys, platform);
    if (!combo) throw new Error("Not a valid command: keys");
    const r = settle(id(a), combo, own, platform);
    if ("why" in r) return { refused: r.why, shown: shown(combo) };
    if ("other" in r && a.take !== true) return { other: r.other, shown: shown(combo) };
    return void saveShortcuts(bind(own, id(a), combo, platform));
  },
  /** Back to the default keys; `other` says who has them, and nothing changes. Without an id, all of them. */
  "shortcut.reset": (a) => {
    if (a.id === undefined) return void saveShortcuts({});
    const { platform, own } = now();
    const r = reset(own, id(a), platform);
    if ("usedBy" in r) return { other: r.usedBy as ShortcutId };
    return void saveShortcuts(r);
  },
};
